"""Local render contract: real motion, narration, readable captions and exports."""
import json
import shutil
import subprocess
import sys

import pytest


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
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=220:duration=4.01",
                    str(audio)], check=True)
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=900x1000:rate=30:duration=4",
                    "-c:v", "libx264", "-preset", "ultrafast", str(footage)], check=True)
    output = render_scene({"headline": "Как читать новости?", "narration": "Откройте UZStock и выберите интересующий вас материал."},
                          audio, footage, tmp_path, 1, 3)
    result = subprocess.run(["ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", str(output)],
                            capture_output=True, check=True)
    data = json.loads(result.stdout)
    assert float(data["format"]["duration"]) == pytest.approx(145 / 30, abs=.01)
    video = next(row for row in data["streams"] if row["codec_type"] == "video")
    assert (video["width"], video["height"], video["avg_frame_rate"]) == (1080, 1920, "30/1")
    assert any(row["codec_type"] == "audio" and row["codec_name"] == "aac" for row in data["streams"])
    from PIL import Image
    import numpy as np
    frame = tmp_path / 'monitor.png'
    subprocess.run(['ffmpeg', '-y', '-v', 'error', '-ss', '2', '-i', str(output), '-frames:v', '1', str(frame)], check=True)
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
