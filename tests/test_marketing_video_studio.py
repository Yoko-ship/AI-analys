"""Independent video projects, durable handoffs and a narrowly scoped PC worker."""
from datetime import timedelta

import pytest

from marketing import store
from marketing.errors import MarketingError
from test_marketing_core import OWNER, NOW, isolated  # noqa: F401


def storyboard():
    return {"title": "Знакомство с UZStock", "scenes": [
        {"headline": "С чего начать?", "narration": "Хотите разобраться в рынке Узбекистана? Начните со знакомства с UZStock.", "page": "home"},
        {"headline": "Читайте новости", "narration": "Откройте новости на сайте. Выберите материал и прочитайте его целиком.", "page": "news"},
        {"headline": "Откройте UZStock", "narration": "Загляните на сайт UZStock и познакомьтесь с его разделами. Начните с темы, которая вам интересна.", "page": "home"},
    ]}


class Director:
    def complete_json(self, system, user, **kwargs):
        assert "Telegram" in system and "UZStock" in user
        return storyboard()


def project():
    from marketing import video_studio
    return video_studio.create(OWNER, {"brief": "PR-ролик о сайте UZStock и разделе новостей"})


def completed_video(monkeypatch, tmp_path, at=NOW):
    from marketing import video_studio as v, video_files
    item = project()
    v.run_one(Director(), at)
    claimed = v.claim(at)
    source = tmp_path / 'completed.mp4'
    source.write_bytes(b'completed video export')
    monkeypatch.setattr(video_files, 'inspect_video', lambda _: {'duration_seconds': 32})
    return video_files.finish(item['id'], claimed['lease_token'], source, at)


def test_owner_can_delete_a_completed_video_without_leaving_its_file(monkeypatch, tmp_path):
    from marketing import video_files, video_studio as v
    item = completed_video(monkeypatch, tmp_path)
    target = video_files.path(item)
    for actor, version in [({'role': 'viewer'}, item['version']), (OWNER, item['version'] - 1)]:
        with pytest.raises(MarketingError):
            video_files.delete(actor, item['id'], version, NOW)
        assert target.exists()
    removed = video_files.delete(OWNER, item['id'], item['version'], NOW)
    assert removed['status'] == 'deleted' and not target.exists()
    assert video_files.delete(OWNER, item['id'], item['version'], NOW) == removed
    with store.connection() as c:
        assert v.list_projects(c, NOW) == []
        assert store.history(c, 'video_project', item['id'])[-1]['action'] == 'video_deleted'
    with pytest.raises(MarketingError):
        video_files.read(removed)
    pending = project()
    with pytest.raises(MarketingError):
        video_files.delete(OWNER, pending['id'], pending['version'], NOW)


@pytest.mark.parametrize('legacy', [False, True])
def test_videos_expire_at_48_hours_after_completion_not_queue_time_or_later_edits(monkeypatch, tmp_path, legacy):
    from marketing import video_files, video_studio as v
    item = completed_video(monkeypatch, tmp_path)
    with store.connection(write=True) as c:
        if legacy:
            item.pop('completed_at', None)
            monkeypatch.setattr(store, 'now', lambda: NOW.isoformat())
        else:
            assert item['completed_at'] == NOW.isoformat()
            monkeypatch.setattr(store, 'now', lambda: (NOW + timedelta(days=1)).isoformat())
        item = store.put(c, 'video_project', item, actor=OWNER, action='metadata', expected_version=item['version'])
    expiry = NOW + timedelta(days=2)
    assert v.public(item)['expires_at'] == expiry.isoformat()
    assert video_files.read(item, now=expiry - timedelta(microseconds=1)) == b'completed video export'
    with pytest.raises(MarketingError):
        video_files.read(item, now=expiry)
    target = video_files.path(item)
    younger = completed_video(monkeypatch, tmp_path, at=NOW + timedelta(minutes=5))
    unrelated = target.with_name('social-post.mp4')
    unrelated.write_bytes(b'keep social media assets')
    pending = project()
    assert video_files.expire(expiry - timedelta(microseconds=1)) == 0
    assert video_files.expire(expiry) == 1
    assert not target.exists()
    assert video_files.path(younger).exists() and unrelated.exists()
    assert video_files.expire(expiry) == 0
    with store.connection() as c:
        assert {row['id'] for row in v.list_projects(c, expiry)} == {younger['id'], pending['id']}


def test_server_retention_runs_even_when_processing_is_paused_and_other_work_fails(monkeypatch, tmp_path):
    from marketing import video_files, worker
    item = completed_video(monkeypatch, tmp_path)
    with store.connection(write=True) as c:
        store.put(c, 'settings', {'id': 'pause', 'processing': True}, actor=OWNER, action='pause', expected_version=0)
    def unavailable(_):
        raise RuntimeError('Unrelated worker failure')
    monkeypatch.setattr(worker.agents, 'recover', unavailable)
    with pytest.raises(RuntimeError, match='Unrelated'):
        worker.tick(now=NOW + timedelta(days=2))
    assert not video_files.path(item).exists()


def test_retention_retries_failed_file_removal_and_continues_with_other_exports(monkeypatch, tmp_path):
    from pathlib import Path
    from marketing import video_files
    first = completed_video(monkeypatch, tmp_path)
    second = completed_video(monkeypatch, tmp_path)
    blocked = video_files.path(first)
    unlink = Path.unlink
    def fail_one(path, **kwargs):
        if path == blocked:
            raise PermissionError('File temporarily unavailable')
        return unlink(path, **kwargs)
    monkeypatch.setattr(Path, 'unlink', fail_one)
    assert video_files.expire(NOW + timedelta(days=2)) == 1
    assert blocked.exists() and not video_files.path(second).exists()
    monkeypatch.setattr(Path, 'unlink', unlink)
    assert video_files.expire(NOW + timedelta(days=2)) == 1
    assert not blocked.exists()


@pytest.mark.parametrize('name', ['../outside.mp4', 'social-post.mp4'])
def test_deletion_never_unlinks_an_unrelated_file(monkeypatch, tmp_path, name):
    from marketing import video_files, media
    item = completed_video(monkeypatch, tmp_path)
    unrelated = media.directory() / name
    unrelated.write_bytes(b'keep')
    with store.connection(write=True) as c:
        item = store.put(c, 'video_project', {**item, 'file_name': name}, actor=OWNER, action='bad_metadata', expected_version=item['version'])
    with pytest.raises(MarketingError):
        video_files.delete(OWNER, item['id'], item['version'], NOW)
    assert unrelated.read_bytes() == b'keep'


def test_video_agent_needs_only_a_brief_and_never_creates_a_social_post():
    from marketing import video_studio as v
    item = project()
    assert item["status"] == "queued_script"
    assert v.run_one(Director(), NOW)
    with store.connection() as c:
        saved = store.get(c, "video_project", item["id"])
        assert saved["status"] == "queued_render"
        expected = storyboard()
        for scene in expected['scenes']:
            scene.update(visual='screen', hold_seconds=.8)
        assert saved["storyboard"] == expected
        for kind in ("account", "candidate", "delivery", "evidence"):
            assert store.list_items(c, kind) == []


@pytest.mark.parametrize('page', ['https://internal.example/admin', 'catalog'])
def test_invalid_model_output_is_retryable_and_never_sent_to_renderer(page):
    from marketing import video_studio as v
    item = project()
    class BadDirector:
        def complete_json(self, *args, **kwargs):
            value = storyboard()
            value["scenes"][1]["page"] = page
            return value
    v.run_one(BadDirector(), NOW)
    with store.connection() as c:
        failed = store.get(c, "video_project", item["id"])
        assert failed["status"] == "error" and "internal.example" not in str(failed)
    assert v.claim(NOW) is None
    v.retry(OWNER, item["id"], failed["version"])
    assert v.run_one(Director(), NOW)


def test_claims_are_exclusive_and_expired_workers_cannot_overwrite_new_work():
    from marketing import video_studio as v
    item = project()
    v.run_one(Director(), NOW)
    first = v.claim(NOW)
    assert first["id"] == item["id"] and first["lease_token"]
    assert v.claim(NOW) is None
    later = NOW + timedelta(minutes=7)
    second = v.claim(later)
    assert second["id"] == first["id"] and second["lease_token"] != first["lease_token"]
    with pytest.raises(MarketingError):
        v.progress(item["id"], first["lease_token"], "capturing", later)
    assert v.progress(item["id"], second["lease_token"], "capturing", later)["stage"] == "capturing"
    with store.connection(write=True) as c:
        store.put(c, "settings", {"id": "pause", "processing": True}, actor=OWNER, action="pause", expected_version=0)
    assert v.claim(later + timedelta(hours=2)) is None


def test_cancel_invalidates_the_render_lease_and_public_view_hides_it():
    from marketing import video_studio as v
    item = project()
    v.run_one(Director(), NOW)
    claimed = v.claim(NOW)
    assert "lease_token" not in v.public(claimed)
    v.cancel(OWNER, item["id"], claimed["version"])
    with pytest.raises(MarketingError):
        v.progress(item["id"], claimed["lease_token"], "encoding", NOW)


def test_video_worker_token_cannot_access_admin_and_bad_tokens_cannot_claim(monkeypatch):
    from fastapi.testclient import TestClient
    import api
    monkeypatch.setenv("MARKETING_VIDEO_WORKER_TOKEN", "test-worker-secret-" + "x" * 40)
    client = TestClient(api.app)
    path = "/api/marketing-video-worker/claim"
    assert client.post(path).status_code == 401
    assert client.post(path, headers={"Authorization": "Bearer wrong"}).status_code == 401
    headers = {"Authorization": "Bearer test-worker-secret-" + "x" * 40}
    assert client.post(path, headers=headers).status_code == 200
    assert client.get("/api/admin/ai-marketing/workspace", headers=headers).status_code in (401, 403, 503)
    for prefix in ('/api', '/api/v2'):
        assert client.request('DELETE', prefix + '/admin/ai-marketing/videos/video-test',
                              headers=headers, json={'expected_version': 1}).status_code in (401, 403, 503)


def test_storyboard_cannot_be_changed_after_claim_and_viewer_cannot_start():
    from marketing import video_studio as v
    with pytest.raises(MarketingError):
        v.create({"role": "viewer"}, {"brief": "Ролик о сайте UZStock"})
    item = project()
    with pytest.raises(MarketingError):
        v.cancel(OWNER, item["id"], 0)


def test_retry_rewrites_a_saved_storyboard_with_a_now_private_page():
    from marketing import video_studio as v
    item = project()
    old = storyboard()
    old['scenes'][1]['page'] = 'catalog'
    with store.connection(write=True) as c:
        failed = v._save(c, item, status='error', storyboard=old)
    retried = v.retry(OWNER, item['id'], failed['version'])
    assert retried['status'] == 'queued_script'
    assert retried['storyboard'] is None


def test_video_upload_requires_narration_and_keeps_cancelled_work_private(monkeypatch, tmp_path):
    from marketing import video_studio as v, video_files
    item = project()
    v.run_one(Director(), NOW)
    claimed = v.claim(NOW)
    source = tmp_path / "upload.mp4"
    source.write_bytes(b"synthetic video file")
    def reject(_path):
        raise ValueError("Missing narration")
    monkeypatch.setattr(video_files, "inspect_video", reject)
    with pytest.raises(MarketingError):
        video_files.finish(item["id"], claimed["lease_token"], source, NOW)
    with store.connection() as c:
        assert store.get(c, "video_project", item["id"])["status"] == "rendering"
    monkeypatch.setattr(video_files, "inspect_video", lambda path: {"duration_seconds": 32, "width": 1080, "height": 1920})
    ready = video_files.finish(item["id"], claimed["lease_token"], source, NOW)
    assert ready["status"] == "complete"
    assert video_files.read(ready, now=NOW) == b"synthetic video file"
    video_files.path(ready).write_bytes(b"corrupted")
    with pytest.raises(MarketingError):
        video_files.read(ready, now=NOW)


def test_video_upload_chunks_resume_without_duplication_or_crossing_leases(tmp_path):
    from marketing import video_studio as v, video_files
    item = project()
    v.run_one(Director(), NOW)
    claimed = v.claim(NOW)
    token = claimed["lease_token"]
    assert video_files.append(item["id"], token, 0, b"first", NOW) == 5
    assert video_files.append(item["id"], token, 0, b"first", NOW) == 5
    with pytest.raises(MarketingError):
        video_files.append(item["id"], token, 0, b"other", NOW)
    with pytest.raises(MarketingError):
        video_files.append(item["id"], token, 6, b"gap", NOW)
    assert video_files.append(item["id"], token, 5, b"second", NOW) == 11
    assert video_files.upload_path(item["id"], token).read_bytes() == b"firstsecond"
    with pytest.raises(MarketingError):
        video_files.append(item["id"], token, 11, b"x" * 512001, NOW)


def test_claim_pins_the_actual_voice_and_template_on_the_job():
    from marketing import video_studio as v
    item = project()
    v.run_one(Director(), NOW)
    profile = {'voice': 'uzstock-iapetus-v1', 'template': 'monitor-v1'}
    claimed = v.claim(NOW, profile=profile)
    assert claimed['render_profile'] == profile
    v.progress(item['id'], claimed['lease_token'], 'narration', NOW + timedelta(seconds=60))
    with store.connection() as c:
        assert v.worker_status(c, NOW + timedelta(seconds=60))['voice'] == profile['voice']


def test_storyboard_supports_phone_scenes_and_bounded_visual_pauses():
    from marketing.video_contract import Storyboard
    from pydantic import ValidationError
    value = storyboard()
    value['scenes'][1].update(visual='phone', hold_seconds=2)
    parsed = Storyboard.model_validate(value)
    assert parsed.scenes[1].visual == 'phone'
    assert parsed.scenes[1].hold_seconds == 2
    for invalid in ({'visual': 'shell'}, {'hold_seconds': -1}, {'hold_seconds': 20}):
        broken = storyboard()
        broken['scenes'][1].update(invalid)
        with pytest.raises(ValidationError):
            Storyboard.model_validate(broken)


def test_server_validation_limits_decode_threads(monkeypatch, tmp_path):
    from marketing import video_files
    import json
    from types import SimpleNamespace
    source = tmp_path / 'upload.mp4'
    source.write_bytes(b'0000ftyp' + b'x' * 100)
    info = {'format': {'duration': '30'}, 'streams': [
        {'codec_type': 'video', 'codec_name': 'h264', 'pix_fmt': 'yuv420p', 'width': 1080,
         'height': 1920, 'avg_frame_rate': '30/1'},
        {'codec_type': 'audio', 'codec_name': 'aac', 'sample_rate': '48000', 'duration': '30'}]}
    calls = []
    def run(args, **kwargs):
        calls.append(args)
        return SimpleNamespace(stdout=json.dumps(info).encode())
    monkeypatch.setattr(video_files.subprocess, 'run', run)
    assert video_files.inspect_video(source)['duration_seconds'] == 30
    decode = calls[1]
    assert decode[decode.index('-threads'):decode.index('-threads') + 2] == ['-threads', '1']
    assert decode.index('-threads') < decode.index('-i'), 'Limit decoder concurrency on the server'
