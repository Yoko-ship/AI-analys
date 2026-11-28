"""Verify narrated MP4 exports before marking an independent project complete."""
from fractions import Fraction
from datetime import datetime, timezone
import hashlib
import json
import logging
from pathlib import Path
import re
import shutil
import subprocess

from . import media, store as s, video_studio as studio
from .errors import MarketingError, require_owner

MAX_BYTES = 80_000_000
log = logging.getLogger(__name__)


def upload_path(identifier, token):
    return media.directory() / (s.digest([identifier, token]) + ".upload.mp4")


def append(identifier, token, offset, chunk, now):
    if not 0 < len(chunk) <= 512000 or offset < 0 or offset + len(chunk) > MAX_BYTES:
        raise MarketingError("INVALID_VIDEO_CHUNK", "Invalid upload chunk", 413)
    with s.connection(write=True) as c:
        studio.leased(c, identifier, token, now)
        target = upload_path(identifier, token)
        size = target.stat().st_size if target.exists() else 0
        if offset < size and offset + len(chunk) <= size:
            with target.open("rb") as stream:
                stream.seek(offset)
                if stream.read(len(chunk)) == chunk:
                    return size
        if offset != size:
            raise MarketingError("VIDEO_UPLOAD_OFFSET", "Upload offset changed")
        with target.open("ab") as output:
            output.write(chunk)
        return size + len(chunk)


def inspect_video(path):
    with path.open('rb') as stream:
        header = stream.read(8)
    if not 0 < path.stat().st_size <= MAX_BYTES or header[4:8] != b"ftyp":
        raise ValueError("Invalid MP4")
    result = subprocess.run(["ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", str(path)],
                            check=True, capture_output=True, timeout=30)
    info = json.loads(result.stdout)
    video = [row for row in info["streams"] if row["codec_type"] == "video"]
    audio = [row for row in info["streams"] if row["codec_type"] == "audio"]
    if len(video) != 1 or len(audio) != 1 or len(info["streams"]) != 2:
        raise ValueError("Video and narration required")
    v, a = video[0], audio[0]
    duration = float(info["format"]["duration"])
    if (v["codec_name"] != "h264" or v["pix_fmt"] != "yuv420p" or v["width"] != 1080 or v["height"] != 1920
            or Fraction(v["avg_frame_rate"]) != 30 or a["codec_name"] != "aac" or int(a["sample_rate"]) != 48000
            or not 8 <= duration <= 120 or abs(float(a["duration"]) - duration) > 1):
        raise ValueError("Unsupported export format")
    subprocess.run(["ffmpeg", "-v", "error", "-xerror", "-threads", "1", "-i", str(path),
                    "-threads", "1", "-filter_threads", "1", "-f", "null", "-"],
                   check=True, capture_output=True, timeout=120)
    return {"duration_seconds": duration, "width": 1080, "height": 1920, "fps": 30}


def path(item):
    name = item.get("file_name", "")
    root = media.directory()
    if not re.fullmatch(r'video_export_[0-9a-f]{32}\.mp4', name) or (root / name).resolve().parent != root:
        raise MarketingError("VIDEO_UNAVAILABLE", "Файл видео недоступен.", 404)
    return root / name


def finish(identifier, token, uploaded, now):
    with s.connection() as c:
        studio.leased(c, identifier, token, now)
    try:
        metadata = inspect_video(uploaded)
    except Exception:
        raise MarketingError("INVALID_VIDEO", "MP4 не прошёл проверку изображения, звука или длительности.", 422) from None
    name = s.uid("video_export") + ".mp4"
    destination = media.directory() / name
    shutil.copyfile(uploaded, destination)
    try:
        with destination.open('rb') as stream:
            digest = hashlib.file_digest(stream, 'sha256').hexdigest()
        with s.connection(write=True) as c:
            item = studio.leased(c, identifier, token, now)
            return studio._save(c, item, status="complete", stage="complete", lease_token=None,
                                completed_at=now.isoformat(), file_name=name, sha256=digest,
                                metadata={**metadata, **item.get('render_profile', {})})
    except Exception:
        destination.unlink(missing_ok=True)
        raise


def read(item, *, now=None):
    now = now or datetime.now(timezone.utc)
    try:
        target = path(item)
        if item["status"] == "complete" and studio.expiry(item) > now and 0 < target.stat().st_size <= MAX_BYTES:
            raw = target.read_bytes()
            if hashlib.sha256(raw).hexdigest() == item["sha256"]:
                return raw
    except OSError:
        pass
    raise MarketingError("VIDEO_UNAVAILABLE", "Файл видео недоступен или повреждён.", 404)


def delete(actor, identifier, version, now):
    require_owner(actor)
    with s.connection(write=True) as c:
        item = s.get(c, 'video_project', identifier)
        if item['status'] == 'deleted':
            return item
        if item['version'] != version:
            raise MarketingError('VERSION_CONFLICT', 'Видеопроект изменился. Обновите страницу.')
        if item['status'] != 'complete':
            raise MarketingError('VIDEO_NOT_COMPLETE', 'Удаление доступно для готового видео.')
        return _remove(c, item, actor, 'video_deleted', now)


def expire(now):
    removed = 0
    with s.connection(write=True) as c:
        for item in s.list_items(c, 'video_project', status='complete'):
            if studio.expiry(item) > now:
                continue
            try:
                _remove(c, item, studio.AGENT, 'video_expired', now)
                removed += 1
            except (OSError, MarketingError):
                log.warning('Could not remove expired video %s; will retry', item['id'])
    return removed


def _remove(c, item, actor, action, now):
    # Keep the record eligible for retry if file removal fails.
    path(item).unlink(missing_ok=True)
    return s.put(c, 'video_project', {**item, 'status': 'deleted', 'deleted_at': now.isoformat()},
                 actor=actor, action=action, expected_version=item['version'])
