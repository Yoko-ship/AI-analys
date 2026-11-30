"""Create a short-lived, ordinary member for deployment verification."""
from datetime import datetime, timedelta, timezone
import sys
import uuid

from identity.credentials import _token_hash

MARKER = 'uzstock-production-smoke'


def issue(store):
    email = f'smoke-{uuid.uuid4().hex}@smoke.uzstock.invalid'
    with store.database.connect() as conn:
        row = conn.execute(
            """INSERT INTO web_users (email, full_name, password_hash, email_verified, tier)
               VALUES (%s, %s, '!', TRUE, 'free') RETURNING id""", (email, MARKER)).fetchone()
        token = store.sessions._issue_session(conn, row['id'], user_agent=MARKER)
        conn.execute('UPDATE web_sessions SET expires_at = %s WHERE token_hash = %s',
                     (datetime.now(timezone.utc) + timedelta(minutes=15), _token_hash(token)))
    return token


def cleanup(store, token):
    with store.database.connect() as conn:
        conn.execute(
            """DELETE FROM web_users WHERE full_name = %s AND password_hash = '!'
               AND email LIKE 'smoke-%%@smoke.uzstock.invalid'
               AND id IN (SELECT user_id FROM web_sessions WHERE token_hash = %s AND user_agent = %s)""",
            (MARKER, _token_hash(token), MARKER))


if __name__ == '__main__':
    from web_auth import web_auth_store
    if sys.argv[1:] == ['issue']:
        print(issue(web_auth_store))
    elif sys.argv[1:] == ['cleanup']:
        cleanup(web_auth_store, sys.stdin.read().strip())
    else:
        raise SystemExit('Usage: production_smoke_session {issue|cleanup}')
