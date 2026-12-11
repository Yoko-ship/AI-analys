"""Vertical website films with recorded motion, narration and phrase captions."""
import json
import math
from pathlib import Path
import re

from . import monitor
from .process import run


def command(args, *, cwd=None, timeout=300):
    result = run(args, cwd=cwd, capture_output=True, timeout=timeout)
    if result.returncode:
        raise RuntimeError(result.stderr.decode("utf-8", errors="replace")[-2500:])
    return result


def duration(path):
    result = command(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "json", str(path)])
    return float(json.loads(result.stdout)["format"]["duration"])


def caption_events(text, seconds):
    words = re.sub(r"[{}\\\r\n]", " ", text).split()
    groups, group = [], []
    for word in words:
        if group and (len(" ".join([*group, word])) > 58 or len(group) >= 8):
            groups.append(" ".join(group)); group = []
        group.append(word)
    if group:
        groups.append(" ".join(group))
    total = sum(len(value) for value in groups)
    at, events = 0., []
    for value in groups:
        end = at + seconds * len(value) / total
        events.append((at, end, value))
        at = end
    return events


def _stamp(seconds):
    centiseconds = round(seconds * 100)
    return f"{centiseconds // 360000}:{centiseconds // 6000 % 60:02}:{centiseconds // 100 % 60:02}.{centiseconds % 100:02}"


def render_scene(scene, audio, footage, folder, index, count):
    folder = Path(folder).resolve()
    speech_seconds = duration(audio)
    hold = scene.get('hold_seconds', .8)
    # Whole-frame scene lengths keep stream-copy joins at a constant 30 fps.
    seconds = math.ceil((speech_seconds + hold) * 30) / 30
    if not 2 <= seconds <= 40:
        raise ValueError("Narration scene duration is outside its useful range")
    mode = monitor.scene_mode(scene, index, count)
    base = monitor.stage(scene['headline'], mode)
    background = folder / f"background-{index}.png"
    base.save(background)
    captions = folder / f"captions-{index}.ass"
    header = """[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 0
[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Manrope,42,&H00F3F4E9,&H00F3F4E9,&H00030705,&H00030705,0,0,0,0,100,100,0,0,1,2,0,2,100,100,210,1
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    events = caption_events(scene["narration"], speech_seconds)
    captions.write_text(header + "\n".join(f"Dialogue: 0,{_stamp(start)},{_stamp(end)},Default,,0,0,0,,{{\\fad(90,90)}}{line}"
                                          for start, end, line in events), encoding="utf-8")
    output = folder / f"scene-{index}.mp4"
    inputs = ['-loop', '1', '-framerate', '30', '-i', str(background)]
    if mode in {'screen', 'phone'}:
        x, y, width, height = monitor.PHONE if mode == 'phone' else monitor.SCREEN
        inputs += ['-stream_loop', '-1', '-i', str(footage), '-i', str(audio)]
        filters = (f'[1:v]scale={width}:{height}:force_original_aspect_ratio=increase,crop={width}:{height},setsar=1[site];'
                   f'[0:v][site]overlay={x}:{y}:shortest=1[stage];[stage]')
        audio_index = '2:a'
    else:
        inputs += ['-i', str(audio)]
        filters = '[0:v]'
        audio_index = '1:a'
    filters += ("zoompan=z='1+0.008*sin(on/100)':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=1:s=1080x1920:fps=30,"
                f"ass={captions.name},fade=t=in:d=0.2,fade=t=out:st={seconds - .2}:d=0.2,fps=30[v]")
    command(["ffmpeg", "-y", "-v", "error", *inputs, "-filter_complex_threads", "2",
             "-filter_complex", filters, "-map", "[v]", "-map", audio_index, "-af", f"apad=pad_dur={hold},loudnorm=I=-16:TP=-1.5:LRA=11",
             "-t", str(seconds), "-c:v", "libx264", "-preset", "fast", "-crf", "21", "-threads", "2", "-pix_fmt", "yuv420p",
             "-c:a", "aac", "-ar", "48000", "-ac", "2", "-b:a", "192k", "-movflags", "+faststart", str(output)], cwd=folder)
    return output


def assemble(storyboard, folder, progress):
    folder = Path(folder).resolve()
    scenes = storyboard["scenes"]
    clips = []
    for index, scene in enumerate(scenes):
        progress("encoding")
        clips.append(render_scene(scene, folder / f"voice-{index}.wav", folder / f"site-{index}.webm", folder, index, len(scenes)))
    manifest = folder / "clips.txt"
    manifest.write_text("\n".join(f"file '{path.name}'" for path in clips), encoding="utf-8")
    narration = folder / "narration.mp4"
    command(["ffmpeg", "-y", "-v", "error", "-f", "concat", "-safe", "1", "-i", str(manifest), "-c", "copy",
             "-movflags", "+faststart", str(narration)], cwd=folder)
    output = folder / "uzstock-video.mp4"
    mix_soundtrack(narration, Path(__file__).parent / 'assets' / 'monitor-music.flac', output)
    return output


BED_RATE = 48000
# A decoder that pads a timestamp gap writes exact zeros; music, even quiet,
# does not hold exact zero for a quarter of a second.
GAP_SECONDS = .25


def _without_inserted_silence(clip, longest):
    """``clip`` with every run of exact-zero frames longer than ``longest`` removed.

    A clip that is silence throughout is returned unchanged.
    """
    import numpy as np
    silent = ~np.any(clip != 0, axis=1)
    edges = np.flatnonzero(np.diff(np.concatenate([[0], silent.astype(np.int8), [0]])))
    keep = np.ones(len(clip), dtype=bool)
    for start, stop in zip(edges[::2], edges[1::2]):
        if stop - start > longest:
            keep[start:stop] = False
    return clip[keep] if keep.any() else clip


def music_bed(music, seconds):
    """The soundtrack as stereo float32 samples covering exactly ``seconds``.

    One finite decode, loudness-normalised, then looped, trimmed and faded by
    sample count. An endless looped input (``-stream_loop -1``) behind
    loudnorm's 3 s lookahead ended wherever ffmpeg's scheduling left it: on
    CI's ffmpeg 6.1 the last half second of a video was sometimes silent.

    A soundtrack whose timestamps jump is laid end to end by its samples. Some
    builds (CI's 6.1) pad such a gap with digital silence, and the padded clip,
    tiled, left the video silent for seconds. So timestamps are renumbered from
    the sample count before any filter, and any run of exact-zero samples
    longer than GAP_SECONDS (silence a decoder inserted, not music) is dropped.
    """
    import numpy as np
    if not Path(music).is_file():
        raise FileNotFoundError('The configured soundtrack is missing')
    raw = command(['ffmpeg', '-v', 'error', '-i', str(music), '-vn', '-af',
                   f'asetpts=N/SR/TB,loudnorm=I=-25:TP=-3:LRA=11,aresample={BED_RATE},asetpts=N/SR/TB',
                   '-ac', '2', '-ar', str(BED_RATE), '-f', 'f32le', 'pipe:1']).stdout
    clip = np.frombuffer(raw, dtype='<f4')
    clip = clip[:len(clip) - len(clip) % 2].reshape(-1, 2)
    if not len(clip):
        raise RuntimeError('The configured soundtrack has no audio')
    clip = _without_inserted_silence(clip, int(GAP_SECONDS * BED_RATE))
    total = int(round(seconds * BED_RATE))
    bed = np.tile(clip, (math.ceil(total / len(clip)), 1))[:total].astype(np.float32)
    fade_in, fade_out = min(total, int(.3 * BED_RATE)), min(total, BED_RATE)
    bed[:fade_in] *= np.linspace(0, 1, fade_in, endpoint=False, dtype=np.float32)[:, None]
    bed[total - fade_out:] *= np.linspace(1, 0, fade_out, dtype=np.float32)[:, None]
    return bed


def mix_soundtrack(narration, music, output):
    import tempfile
    if not Path(music).is_file():
        raise FileNotFoundError('The configured soundtrack is missing')
    seconds = duration(narration)
    output = Path(output)
    # Mix after scene joins so music keeps playing through cuts and speech pauses.
    # Every input is finite: the bed is built to the picture's exact length
    # (music_bed), the voice is padded to it and the ducking detector without
    # end, so neither sidechaincompress nor amix can end the mix before the bed.
    with tempfile.TemporaryDirectory(dir=output.parent) as folder:
        bed = Path(folder) / 'bed.f32'
        bed.write_bytes(music_bed(music, seconds).tobytes())
        filters = (
            f'[0:a]apad=whole_dur={seconds},asplit=2[voice][detector];'
            '[detector]apad[sidechain];'
            '[1:a][sidechain]sidechaincompress=threshold=0.02:ratio=6:attack=25:release=500[ducked];'
            '[voice][ducked]amix=inputs=2:duration=longest:normalize=0,'
            'alimiter=limit=0.95:level=false:latency=true[audio]'
        )
        command(['ffmpeg', '-y', '-v', 'error', '-i', str(narration),
                 '-f', 'f32le', '-ar', str(BED_RATE), '-ac', '2', '-i', str(bed),
                 '-filter_complex_threads', '1', '-filter_complex', filters, '-map', '0:v:0', '-map', '[audio]',
                 '-c:v', 'copy', '-c:a', 'aac', '-ar', '48000', '-ac', '2', '-b:a', '192k',
                 '-t', str(seconds), '-movflags', '+faststart', str(output)])
