"""Local render contract: real motion, narration, readable captions and exports."""
import json
import shutil
import subprocess
import sys

import pytest

from video_worker.process import run


@pytest.mark.parametrize('platform,flags', [('win32', 0x08000000), ('linux', 0)])
def test_background_processes_use_no_console_window(monkeypatch, platform, flags):
    from video_worker import process
    from types import SimpleNamespace
    monkeypatch.setattr(process, 'platform', platform)
    monkeypatch.setattr(subprocess, 'CREATE_NO_WINDOW', 0x08000000, raising=False)
    calls = []
    monkeypatch.setattr(subprocess, 'run', lambda *args, **kwargs: calls.append(kwargs) or SimpleNamespace(returncode=0))
    process.run(['ffprobe', 'video.mp4'], capture_output=True, timeout=10)
    assert calls == [{'capture_output': True, 'timeout': 10, 'creationflags': flags}]


@pytest.mark.skipif(sys.platform != 'win32', reason='Windows console behavior')
def test_hidden_child_has_no_windows_console():
    from video_worker.process import run
    result = run([sys.executable, '-c', 'import ctypes; print(ctypes.windll.kernel32.GetConsoleWindow())'],
                 capture_output=True, check=True, timeout=10)
    assert result.stdout.strip() == b'0'


def test_captions_preserve_text_and_cannot_inject_ass_commands():
    from video_worker.render import caption_events
    text = r"Откройте UZStock. {\\pos(0,0)} Выберите новости и прочитайте материал на сайте."
    events = caption_events(text, 9)
    assert events and events[-1][1] == pytest.approx(9)
    assert all(len(line) <= 90 for _, _, line in events)
    assert "{" not in " ".join(line for _, _, line in events)
    assert "UZStock" in " ".join(line for _, _, line in events)


@pytest.mark.skipif(not shutil.which("ffmpeg") or not shutil.which("ffprobe"), reason="Requires local media tools")
def test_render_encodes_full_duration_with_motion_and_audible_narration(tmp_path, monkeypatch):
    from video_worker.render import render_scene
    audio, footage = tmp_path / "voice.wav", tmp_path / "site.mp4"
    run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=220:duration=4.01",
                    str(audio)], check=True)
    run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=900x1000:rate=30:duration=4",
                    "-c:v", "libx264", "-preset", "ultrafast", str(footage)], check=True)
    output = render_scene({"headline": "Как читать новости?", "narration": "Откройте UZStock и выберите интересующий вас материал."},
                          audio, footage, tmp_path, 1, 3)
    result = run(["ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", str(output)],
                            capture_output=True, check=True)
    data = json.loads(result.stdout)
    assert float(data["format"]["duration"]) == pytest.approx(145 / 30, abs=.01)
    video = next(row for row in data["streams"] if row["codec_type"] == "video")
    assert (video["width"], video["height"], video["avg_frame_rate"]) == (1080, 1920, "30/1")
    assert any(row["codec_type"] == "audio" and row["codec_name"] == "aac" for row in data["streams"])
    from PIL import Image
    import numpy as np
    frame = tmp_path / 'monitor.png'
    run(['ffmpeg', '-y', '-v', 'error', '-ss', '2', '-i', str(output), '-frames:v', '1', str(frame)], check=True)
    pixels = np.asarray(Image.open(frame).convert('RGB'))
    red = (pixels[:, :, 0] > 180) & (pixels[:, :, 1] < 60) & (pixels[:, :, 2] < 60)
    red[:400] = False
    y, x = np.where(red)
    assert len(x) > 2000
    assert (x.max() - x.min()) / (y.max() - y.min()) > 1.5, 'Website footage must fit a landscape monitor'
    assert y.max() < 1250, 'The monitor stand and caption area must stay clear of footage'
    from video_worker import render
    from marketing.video_files import inspect_video
    monkeypatch.setattr(render, 'render_scene', lambda *args: output)
    joined = render.assemble({'scenes': [{}, {}, {}]}, tmp_path, lambda stage: None)
    assert inspect_video(joined)['fps'] == 30


def test_ducking_follows_the_voice_samples_with_fixed_attack_and_release():
    # The ducking is computed from samples so the mix ends where the picture
    # ends on every ffmpeg build: CI's 6.1 left the last half second silent
    # with the sidechaincompress/amix/alimiter graph.
    import numpy as np
    from video_worker import render

    rate = render.BED_RATE
    t = np.arange(9 * rate) / rate
    voice = (0.18 * np.sin(2 * np.pi * 220 * t) * ((t >= 1) & (t < 3))).astype(np.float32)
    gain = render.duck_gain(np.stack([voice, voice], axis=1))
    assert gain.shape == (len(t),) and gain.dtype == np.float32
    at = lambda second: float(gain[int(second * rate)])
    assert at(0.5) == pytest.approx(1, abs=1e-3), 'No ducking before the voice'
    assert at(1.1) < .5 and at(2.5) < .5, 'The music ducks within a tenth of a second under speech'
    assert at(4.5) > .95 and at(8.9) > .99, 'The music comes back within about a second and a half'
    assert np.all((gain > 0) & (gain <= 1))


def test_final_mix_is_computed_from_samples_and_only_muxed_by_ffmpeg(tmp_path, monkeypatch):
    import numpy as np
    from types import SimpleNamespace
    from video_worker import render

    rate = render.BED_RATE
    seconds = 4.0
    t = np.arange(int(seconds * rate)) / rate
    voice = np.repeat((0.18 * np.sin(2 * np.pi * 220 * t) * ((t >= 1) & (t < 2))).astype('<f4'), 2)
    music = np.repeat((0.1 * np.sin(2 * np.pi * 880 * t[:rate])).astype('<f4'), 2)
    calls, written = [], {}

    def fake(args, **kw):
        calls.append(list(args))
        if args[-1] == 'pipe:1':
            return SimpleNamespace(stdout=music.tobytes() if 'loudnorm' in ' '.join(args) else voice.tobytes())
        audio = next(a for a in args if str(a).endswith('.f32'))
        written['mix'] = np.frombuffer(Path(audio).read_bytes(), '<f4').reshape(-1, 2)
        return SimpleNamespace(stdout=b'')

    from pathlib import Path
    monkeypatch.setattr(render, 'command', fake)
    monkeypatch.setattr(render, 'duration', lambda path: seconds)
    soundtrack = tmp_path / 'music.wav'
    soundtrack.write_bytes(b'x')
    render.mix_soundtrack(tmp_path / 'narration.mp4', soundtrack, tmp_path / 'mixed.mp4')
    assert not any('-filter_complex' in args or '-stream_loop' in args for args in calls)
    mix = written['mix']
    assert mix.shape == (int(seconds * rate), 2)
    rms = lambda a, b: float(np.sqrt(np.mean(mix[int(a * rate):int(b * rate)] ** 2)))
    assert rms(3.0, 3.4) > .02, 'Music plays after the voice, up to the final fade'
    assert rms(seconds - .05, seconds) < rms(3.0, 3.4) * .3, 'and fades out at the very end'
    assert np.max(np.abs(mix)) <= .95


def test_music_bed_lays_samples_end_to_end_whatever_the_build_does_with_timestamp_gaps(tmp_path, monkeypatch):
    # A soundtrack whose timestamps jump (1 s of music, a 3 s jump, 1 s more)
    # decodes to 2 s on one ffmpeg build and to 5 s with 3 s of inserted
    # digital silence on another (CI's 6.1). Tiled, the padded clip left the
    # video silent from 7 s on. The bed must follow the soundtrack's samples:
    # timestamps are renumbered before any filter, and silence a decoder
    # inserted (an exact-zero run) is not part of the music.
    import numpy as np
    from types import SimpleNamespace
    from video_worker import render

    rate = render.BED_RATE
    tone = (0.1 * np.sin(2 * np.pi * 880 * np.arange(rate) / rate)).astype('<f4')
    padded = np.concatenate([tone, np.zeros(3 * rate, '<f4'), tone])
    decoded = np.repeat(padded, 2).tobytes()
    calls = []
    monkeypatch.setattr(render, 'command', lambda args, **kw: calls.append(list(args)) or SimpleNamespace(stdout=decoded))
    music = tmp_path / 'music.mka'
    music.write_bytes(b'x')
    bed = render.music_bed(music, 9.0)
    assert bed.shape == (9 * rate, 2)
    filters = calls[0][calls[0].index('-af') + 1]
    assert filters.startswith('asetpts=N/SR/TB,'), 'Timestamps are renumbered before any filter can pad a gap'
    level = lambda start: float(np.sqrt(np.mean(bed[int(start * rate):int((start + .5) * rate)] ** 2)))
    for second in (1, 2, 3, 4, 5, 6, 7, 7.9):
        assert level(second) > .05, f'The bed must play at {second}s'
    assert level(8.4) > .02, 'The bed is still audible as the final fade runs'
    # A soundtrack that is all silence still yields a bed of the right length.
    decoded = np.zeros(2 * rate * 2, '<f4').tobytes()
    assert render.music_bed(music, 9.0).shape == (9 * rate, 2)


@pytest.mark.skipif(not shutil.which('ffmpeg') or not shutil.which('ffprobe'), reason='Requires local media tools')
def test_music_bed_is_built_from_one_finite_decode_to_the_exact_sample(tmp_path, monkeypatch):
    # CI's ffmpeg 6.1 sometimes left the last half second of a mix silent: the
    # bed was an endless looped input behind loudnorm's 3 s lookahead, and
    # where it stopped depended on ffmpeg's scheduling. The bed is now looped,
    # trimmed and faded by sample count from one finite decode, and the final
    # mix reads only finite inputs.
    import numpy as np
    from video_worker import render

    source, music, output = tmp_path / 'narration.mp4', tmp_path / 'music.wav', tmp_path / 'mixed.mp4'
    render.command(['ffmpeg', '-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=size=160x284:rate=30:duration=9',
                    '-f', 'lavfi', '-i', r'aevalsrc=0.18*sin(2*PI*220*t)*between(t\,1\,3):s=48000:d=9',
                    '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-ac', '2', str(source)])
    render.command(['ffmpeg', '-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=880:duration=2', str(music)])
    calls, original = [], render.command
    monkeypatch.setattr(render, 'command', lambda args, **kw: calls.append(list(args)) or original(args, **kw))
    render.mix_soundtrack(source, music, output)
    assert not any('-stream_loop' in args for args in calls), 'No endless input may decide where the music ends'

    bed = render.music_bed(music, 9.0)
    assert bed.shape == (9 * 48000, 2) and bed.dtype == np.float32
    level = lambda start: float(np.sqrt(np.mean(bed[int(start * 48000):int((start + .1) * 48000)] ** 2)))
    assert level(0) < level(1) * .5, 'The bed fades in'
    assert level(4.5) == pytest.approx(level(1), rel=.15), 'The bed keeps looping at an even level'
    assert level(8.4) == pytest.approx(level(4.5) * .55, rel=.2), 'The fade-out starts one second before the end'
    assert np.max(np.abs(bed[-48:])) < .01, 'The bed ends faded out, not cut'
    with pytest.raises(FileNotFoundError):
        render.music_bed(tmp_path / 'missing.wav', 9.0)


@pytest.mark.skipif(not shutil.which('ffmpeg') or not shutil.which('ffprobe'), reason='Requires local media tools')
def test_soundtrack_continues_through_pauses_ducks_under_speech_and_preserves_video(tmp_path):
    import hashlib
    import numpy as np
    from video_worker.render import command, duration, mix_soundtrack

    source, music, output = (tmp_path / name for name in ('narration.mp4', 'music.wav', 'mixed.mp4'))
    command(['ffmpeg', '-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=size=160x284:rate=30:duration=9',
             '-f', 'lavfi', '-i', r'aevalsrc=0.18*sin(2*PI*220*t)*(between(t\,1\,3)+between(t\,6\,8)):s=48000:d=9',
             '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-ac', '2', str(source)])
    command(['ffmpeg', '-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=880:duration=2', str(music)])
    before = hashlib.sha256(source.read_bytes()).hexdigest()
    mix_soundtrack(source, music, output)
    assert hashlib.sha256(source.read_bytes()).hexdigest() == before
    assert duration(output) == pytest.approx(duration(source), abs=.03)

    def decode(path):
        return np.frombuffer(command(['ffmpeg', '-v', 'error', '-i', str(path), '-vn', '-ac', '1',
                                      '-ar', '48000', '-f', 'f32le', 'pipe:1']).stdout, dtype='<f4')

    dry, mixed = decode(source), decode(output)

    def amplitude(samples, start, frequency):
        window = samples[int(start * 48000):int((start + .5) * 48000)]
        return abs(np.sum(window * np.exp(-2j * np.pi * frequency * np.arange(len(window)) / 48000))) * 2 / len(window)

    quiet_music = amplitude(mixed, 4, 880)
    assert quiet_music > .005, 'The music must continue after its first loop and during narration pauses'
    assert amplitude(mixed, 2, 880) < quiet_music * .5, 'Music must duck under narration'
    assert amplitude(mixed, 6.8, 880) < quiet_music * .5, 'Ducking must also work after music loops'
    assert amplitude(mixed, 2, 220) == pytest.approx(amplitude(dry, 2, 220), rel=.05)
    assert np.max(np.abs(mixed)) < .98
    assert np.sqrt(np.mean(mixed[-2400:] ** 2)) < np.sqrt(np.mean(mixed[-24000:-21600] ** 2)) * .3
    for path in (source, output):
        stream = json.loads(command(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_streams', '-of', 'json', str(path)]).stdout)['streams'][0]
        assert (stream['width'], stream['height'], stream['avg_frame_rate']) == (160, 284, '30/1')
    with pytest.raises(FileNotFoundError):
        mix_soundtrack(source, tmp_path / 'missing.wav', tmp_path / 'invalid.mp4')
    assert not (tmp_path / 'invalid.mp4').exists()


@pytest.mark.skipif(not shutil.which('ffmpeg') or not shutil.which('ffprobe'), reason='Requires local media tools')
def test_soundtrack_outlasts_narration_that_ends_before_the_picture(tmp_path):
    # The voice and its ducking detector may end before the music bed has been
    # processed (the narration stops early, or the bed's loudness lookahead
    # lags behind). Neither may end the mix: the music plays to the final fade.
    import numpy as np
    from video_worker.render import command, mix_soundtrack

    source, music, output = tmp_path / 'narration.mp4', tmp_path / 'music.wav', tmp_path / 'mixed.mp4'
    command(['ffmpeg', '-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=size=160x284:rate=30:duration=9',
             '-f', 'lavfi', '-i', r'aevalsrc=0.18*sin(2*PI*220*t)*between(t\,1\,3):s=48000:d=5',
             '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-ac', '2', str(source)])
    command(['ffmpeg', '-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=880:duration=2', str(music)])
    mix_soundtrack(source, music, output)
    mixed = np.frombuffer(command(['ffmpeg', '-v', 'error', '-i', str(output), '-vn', '-ac', '1', '-ar', '48000',
                                   '-f', 'f32le', 'pipe:1']).stdout, dtype='<f4')
    assert len(mixed) / 48000 == pytest.approx(9, abs=.05), 'The soundtrack must run as long as the picture'

    def amplitude(start, frequency=880):
        window = mixed[int(start * 48000):int((start + .5) * 48000)]
        return abs(np.sum(window * np.exp(-2j * np.pi * frequency * np.arange(len(window)) / 48000))) * 2 / len(window)

    assert amplitude(7) > .005, 'Music must keep playing after the narration audio stops'
    assert amplitude(8.4) > .002, 'Music must still be fading, not cut, just before the end'
    assert np.sqrt(np.mean(mixed[-2400:] ** 2)) < np.sqrt(np.mean(mixed[-24000:-21600] ** 2)) * .3


@pytest.mark.skipif(not shutil.which('ffmpeg') or not shutil.which('ffprobe'), reason='Requires local media tools')
def test_soundtrack_plays_to_the_final_fade_when_its_timestamps_jump(tmp_path):
    # The bed's trim and fade follow the samples played, not source timestamps.
    # A soundtrack whose timestamps jump (joined files) or a filter that shifts
    # them must not leave the end of the video silent.
    import numpy as np
    from video_worker.render import command, mix_soundtrack

    source, music, output = tmp_path / 'narration.mp4', tmp_path / 'music.mka', tmp_path / 'mixed.mp4'
    command(['ffmpeg', '-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=size=160x284:rate=30:duration=9',
             '-f', 'lavfi', '-i', r'aevalsrc=0.18*sin(2*PI*220*t)*between(t\,1\,3):s=48000:d=9',
             '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-ac', '2', str(source)])
    command(['ffmpeg', '-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=880:duration=2:sample_rate=48000',
             '-af', r'asetpts=PTS+if(gte(T\,1)\,3/TB\,0)', '-c:a', 'pcm_s16le', str(music)])
    mix_soundtrack(source, music, output)
    mixed = np.frombuffer(command(['ffmpeg', '-v', 'error', '-i', str(output), '-vn', '-ac', '1',
                                   '-ar', '48000', '-f', 'f32le', 'pipe:1']).stdout, dtype='<f4')

    def rms(start, end):
        return float(np.sqrt(np.mean(mixed[int(start * 48000):int(end * 48000)] ** 2)))

    for second in (4, 5, 6, 7):
        assert rms(second, second + .5) > .005, f'The music must keep playing at {second}s'
    assert rms(8.4, 8.5) > .005, 'The music must still be audible as the final fade begins'
    assert rms(8.95, 9) < rms(8.4, 8.5) * .3


def test_saved_voice_profile_is_selected_by_config_and_verified_before_loading(tmp_path):
    from video_worker.voice_profile import read_profile
    import hashlib
    voice = tmp_path / 'iapetus'
    voice.mkdir()
    (voice / 'reference.wav').write_bytes(b'approved sample')
    (voice / 'voice-prompt.pt').write_bytes(b'approved prompt')
    info = {'voice_id': 'uzstock-iapetus-v1', 'reference_sha256': hashlib.sha256(b'approved sample').hexdigest(),
            'prompt_sha256': hashlib.sha256(b'approved prompt').hexdigest(), 'ref_text': 'Approved transcript'}
    (voice / 'voice-prompt.json').write_text(json.dumps(info))
    assert read_profile(voice)['voice_id'] == 'uzstock-iapetus-v1'
    (voice / 'voice-prompt.pt').write_bytes(b'changed')
    with pytest.raises(ValueError):
        read_profile(voice)


def test_worker_reports_an_old_or_invalid_storyboard_instead_of_abandoning_its_lease(tmp_path):
    from video_worker.worker import Worker
    worker = Worker.__new__(Worker)
    worker.config = {'output_directory': str(tmp_path)}
    calls = []
    worker.post = lambda path, **kwargs: calls.append(path)
    worker.render({'id': 'old-project', 'lease_token': 'lease', 'storyboard': {'scenes': []}})
    assert calls == ['/old-project/fail']
