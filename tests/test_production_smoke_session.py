from datetime import datetime, timedelta, timezone

from test_postgres_accounts import pg_store  # noqa: F401


def test_smoke_session_is_free_short_lived_and_removable(pg_store):
    from scripts.production_smoke_session import issue, cleanup
    token = issue(pg_store)
    user = pg_store.sessions.get_user_by_token(token)
    assert user and user.tier == 'free'
    from identity.users import is_admin_email
    assert not is_admin_email(user.email) and not user.has_pro_access
    with pg_store.database.connect() as conn:
        row = conn.execute('SELECT expires_at FROM web_sessions WHERE user_id = %s', (user.id,)).fetchone()
    assert datetime.now(timezone.utc) < row['expires_at'] <= datetime.now(timezone.utc) + timedelta(minutes=15)
    cleanup(pg_store, token)
    assert pg_store.sessions.get_user_by_token(token) is None
    with pg_store.database.connect() as conn:
        assert not conn.execute('SELECT id FROM web_users WHERE id = %s', (user.id,)).fetchone()


def test_smoke_cleanup_cannot_remove_an_ordinary_account(pg_store):
    from scripts.production_smoke_session import cleanup
    user, token = pg_store.accounts.register_user('reader@example.test', 'cobalt-horizon-573', 'Reader')
    cleanup(pg_store, token)
    assert pg_store.sessions.get_user_by_token(token).id == user.id
