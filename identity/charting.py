"""What a member keeps for the charts and the backtest: drawings, indicators, strategies.

A revision counts the changes of a set. A device that sends an older one has not
seen what another did, and is refused instead of overwriting it.
"""
from __future__ import annotations

import json

MAX_STRATEGIES = 50
MAX_DRAWN = 500    # securities one account keeps drawings for


class Changed(ValueError):
    """Changed on another device since it was read."""


class NameTaken(ValueError):
    pass


def _strategy(row):
    return {'id': str(row['id']), 'name': row['name'], 'strategy': row['strategy'], 'result': row['result'], 'revision': row['revision'],
            'created_at': row['created_at'].isoformat(), 'updated_at': row['updated_at'].isoformat()}


_FIELDS = 'id, name, strategy, result, revision, created_at, updated_at'


def _own(conn, user_id):
    """One account's writes take turns, so two devices cannot pass a limit together."""
    if not conn.execute('SELECT id FROM web_users WHERE id = %s FOR UPDATE', (user_id,)).fetchone():
        raise ValueError('Account not found')


class Charting:
    def __init__(self, database):
        self.database = database

    # ---- drawings

    def drawings(self, user_id, ticker):
        with self.database.connect() as conn:
            row = conn.execute('SELECT items, revision FROM web_chart_drawings WHERE user_id = %s AND ticker = %s', (user_id, ticker)).fetchone()
        return {'items': row['items'], 'revision': row['revision']} if row else {'items': [], 'revision': 0}

    def draw(self, user_id, ticker, items, revision):
        with self.database.connect() as conn:
            _own(conn, user_id)
            row = conn.execute('SELECT revision FROM web_chart_drawings WHERE user_id = %s AND ticker = %s', (user_id, ticker)).fetchone()
            if (row['revision'] if row else 0) != (revision or 0):
                raise Changed('These drawings were changed on another device')
            if not row and conn.execute('SELECT COUNT(*) AS n FROM web_chart_drawings WHERE user_id = %s', (user_id,)).fetchone()['n'] >= MAX_DRAWN:
                raise ValueError(f'Drawings are kept for up to {MAX_DRAWN} securities')
            # The row stays when the last drawing goes: its revision tells other devices so.
            saved = conn.execute('''INSERT INTO web_chart_drawings (user_id, ticker, items, revision) VALUES (%s, %s, %s::jsonb, 1)
                ON CONFLICT (user_id, ticker) DO UPDATE SET items = EXCLUDED.items, revision = web_chart_drawings.revision + 1, updated_at = NOW()
                RETURNING items, revision''', (user_id, ticker, json.dumps(items))).fetchone()
        return {'items': saved['items'], 'revision': saved['revision']}

    # ---- the set of indicators

    def indicators(self, user_id):
        with self.database.connect() as conn:
            row = conn.execute('SELECT indicators FROM web_chart_settings WHERE user_id = %s', (user_id,)).fetchone()
        return row['indicators'] if row else []

    def set_indicators(self, user_id, indicators):
        with self.database.connect() as conn:
            conn.execute('''INSERT INTO web_chart_settings (user_id, indicators) VALUES (%s, %s::jsonb)
                ON CONFLICT (user_id) DO UPDATE SET indicators = EXCLUDED.indicators, updated_at = NOW()''', (user_id, json.dumps(indicators)))
        return indicators

    # ---- strategies

    def strategies(self, user_id):
        with self.database.connect() as conn:
            rows = conn.execute(f'SELECT {_FIELDS} FROM web_backtest_strategies WHERE user_id = %s ORDER BY id DESC', (user_id,)).fetchall()
        return [_strategy(row) for row in rows]

    def save_strategy(self, user_id, name, strategy, result):
        """A new one, or the one of this name with new rules."""
        with self.database.connect() as conn:
            _own(conn, user_id)
            values = json.dumps(strategy), json.dumps(result) if result else None
            row = conn.execute(f'''UPDATE web_backtest_strategies SET name = %s, strategy = %s::jsonb, result = %s::jsonb,
                revision = revision + 1, updated_at = NOW() WHERE user_id = %s AND name_key = %s RETURNING {_FIELDS}''',
                (name, *values, user_id, name.casefold())).fetchone()
            if not row:
                if conn.execute('SELECT COUNT(*) AS n FROM web_backtest_strategies WHERE user_id = %s', (user_id,)).fetchone()['n'] >= MAX_STRATEGIES:
                    raise ValueError(f'Up to {MAX_STRATEGIES} strategies are kept; delete one before saving another')
                row = conn.execute(f'''INSERT INTO web_backtest_strategies (user_id, name, name_key, strategy, result)
                    VALUES (%s, %s, %s, %s::jsonb, %s::jsonb) RETURNING {_FIELDS}''', (user_id, name, name.casefold(), *values)).fetchone()
        return _strategy(row)

    def change_strategy(self, user_id, strategy_id, changes, revision=None):
        """`changes`: any of name, strategy, result. None when there is no such strategy."""
        with self.database.connect() as conn:
            _own(conn, user_id)
            row = conn.execute(f'SELECT {_FIELDS} FROM web_backtest_strategies WHERE id = %s AND user_id = %s', (strategy_id, user_id)).fetchone()
            if not row:
                return None
            if revision is not None and revision != row['revision']:
                raise Changed('This strategy was changed on another device')
            new = {**{key: row[key] for key in ('name', 'strategy', 'result')}, **changes}
            if conn.execute('SELECT 1 FROM web_backtest_strategies WHERE user_id = %s AND name_key = %s AND id <> %s',
                            (user_id, new['name'].casefold(), strategy_id)).fetchone():
                raise NameTaken('There is a strategy with this name already')
            row = conn.execute(f'''UPDATE web_backtest_strategies SET name = %s, name_key = %s, strategy = %s::jsonb, result = %s::jsonb,
                revision = revision + 1, updated_at = NOW() WHERE id = %s AND user_id = %s RETURNING {_FIELDS}''',
                (new['name'], new['name'].casefold(), json.dumps(new['strategy']), json.dumps(new['result']) if new['result'] else None,
                 strategy_id, user_id)).fetchone()
        return _strategy(row)

    def delete_strategy(self, user_id, strategy_id):
        with self.database.connect() as conn:
            return conn.execute('DELETE FROM web_backtest_strategies WHERE id = %s AND user_id = %s', (strategy_id, user_id)).rowcount > 0

    def export(self, user_id):
        with self.database.connect() as conn:
            rows = conn.execute('SELECT ticker, items FROM web_chart_drawings WHERE user_id = %s ORDER BY ticker', (user_id,)).fetchall()
        return {'drawings': {row['ticker']: row['items'] for row in rows}, 'indicators': self.indicators(user_id),
                'strategies': self.strategies(user_id)}
