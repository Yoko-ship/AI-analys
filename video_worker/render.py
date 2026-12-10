"""Vertical website films with recorded motion, narration and phrase captions."""
import json
import tempfile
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


def render_bed(music, seconds, path):
    """The music bed as a file of exactly ``seconds``: looped, loudness-normalised, trimmed and faded.

    Its only input is the looping soundtrack, so it ends where its trim ends and nowhere else. The
    bed's own timestamps come from its sample count, so a soundtrack whose timestamps jump, or an
    ffmpeg build whose filters shift them, cannot end the music early or misplace the fades.
    """
    command(['ffmpeg', '-y', '-v', 'error', '-stream_loop', '-1', '-i', str(music), '-vn', '-af',
             'loudnorm=I=-25:TP=-3:LRA=11,aresample=48000,asetpts=N/SR/TB,'
             f'atrim=duration={seconds},afade=t=in:d=0.3,afade=t=out:st={max(0, seconds - 1)}:d=1',
             '-ac', '2', '-c:a', 'pcm_s16le', str(path)])
    rendered = duration(path)
    if abs(rendered - seconds) > 0.05:
        raise RuntimeError(f'The music bed rendered {rendered:.2f} s of the {seconds:.2f} s it must cover')
    return path


def mix_soundtrack(narration, music, output):
    if not Path(music).is_file():
        raise FileNotFoundError('The configured soundtrack is missing')
    seconds = duration(narration)
    output = Path(output)
    # Mix after scene joins so music keeps playing through cuts and speech pauses. The bed is
    # rendered first: an endless input inside this mix ended wherever ffmpeg's thread timing left
    # it, which on some builds dropped the music's last half second. Here every input is a finite
    # file. The voice is padded to the picture and the ducking detector without end, so neither
    # can end the mix before the bed does.
    with tempfile.TemporaryDirectory(dir=output.parent) as folder:
        bed = render_bed(music, seconds, Path(folder) / 'bed.wav')
        filters = (
            f'[0:a]apad=whole_dur={seconds},asplit=2[voice][detector];'
            '[detector]apad[sidechain];'
            '[1:a][sidechain]sidechaincompress=threshold=0.02:ratio=6:attack=25:release=500[ducked];'
            '[voice][ducked]amix=inputs=2:duration=longest:normalize=0,'
            'alimiter=limit=0.95:level=false:latency=true[audio]'
        )
        command(['ffmpeg', '-y', '-v', 'error', '-i', str(narration), '-i', str(bed),
                 '-filter_complex_threads', '1', '-filter_complex', filters, '-map', '0:v:0', '-map', '[audio]',
                 '-c:v', 'copy', '-c:a', 'aac', '-ar', '48000', '-ac', '2', '-b:a', '192k',
                 '-t', str(seconds), '-movflags', '+faststart', str(output)])
