"""Reviewed, dated share disclosures, independent of accounting-standard money.

This records share counts and class rights with their primary sources. A closing count
does not establish a weighted average. ``ordinary_only`` certifies that all
participating equity was ordinary throughout the stated period, not merely that
one ordinary instrument was found on today's exchange board.
"""
from copy import deepcopy
from datetime import date, datetime, timezone, timedelta
from decimal import Decimal, InvalidOperation
from functools import lru_cache
import hashlib
import json
from pathlib import Path
import re
from urllib.parse import urlparse

import dbx
from catalogue.storage import get_catalog_conn


FIELDS = {'issuer_id', 'ticker', 'period_start', 'period_end', 'scope', 'source_url',
          'source_standard', 'ordinary_shares', 'weighted_average_shares',
          'ordinary_only', 'ordinary_only_at_end', 'source_lines', 'unit', 'isin', 'share_intervals', 'capital_changes',
          'closing_share_capital_thousand', 'preferred_liquidation', 'class_capital_thousand', 'preferred_profit_allocation',
          'count_caveat'}
REVIEWED = Path(__file__).resolve().parents[1] / 'config' / 'reviewed_share_disclosures.json'
KEY_COLUMNS = 'issuer_id,ticker,period_end,scope'


def _share_history(data, start, end):
    """An effective date starts an interval. A split factor restates earlier shares."""
    history = data['share_intervals']
    evidence = data['source_lines'].get('share_intervals')
    if not isinstance(history, list) or not history or not isinstance(evidence, str) or not evidence.strip():
        raise ValueError('A dated, reviewed share history is required')
    until = end + timedelta(days=1)
    factor, weighted = Decimal(1), Decimal(0)
    closing = None
    for entry in reversed(history):
        if not isinstance(entry, dict) or set(entry) - {'from', 'issued', 'treasury', 'restatement_factor'}:
            raise ValueError('Invalid share interval')
        try:
            since = date.fromisoformat(entry['from'])
            issued, treasury, split = (Decimal(str(v)) for v in (entry['issued'], entry['treasury'], entry.get('restatement_factor', 1)))
            if (not all(v.is_finite() for v in (issued, treasury, split)) or not start <= since < until
                    or split <= 0 or not 0 <= treasury <= issued or any(x != x.to_integral_value() for x in (issued, treasury))):
                raise ValueError('Invalid share interval')
        except (KeyError, TypeError, InvalidOperation) as exc:
            raise ValueError('Invalid share interval') from exc
        outstanding = issued - treasury
        if closing is None:
            closing = outstanding
        weighted += outstanding * factor * (until - since).days
        factor *= split
        until = since
    if until != start:
        raise ValueError('Share history must cover the full reporting period')
    for key, count in [('ordinary_shares', closing), ('weighted_average_shares', weighted / ((end - start).days + 1))]:
        if key in data and Decimal(str(data[key])) != count:
            raise ValueError('Share history conflicts with disclosed count')
        data[key] = str(count)
        data['source_lines'][key] = evidence


def _class_amounts(data, field, required):
    """Read the named amounts together and require the evidence for their meaning."""
    amounts = data[field]
    evidence = data['source_lines'].get(field)
    if not isinstance(amounts, dict) or set(amounts) != set(required) or not isinstance(evidence, str) or not evidence.strip():
        raise ValueError(f'{field} requires documented class amounts')
    try:
        values = tuple(Decimal(str(amounts[k])) for k in required)
    except InvalidOperation as exc:
        raise ValueError(f'Invalid {field}') from exc
    if not all(v.is_finite() for v in values):
        raise ValueError(f'Invalid {field}')
    return values


def _validate(value):
    if not isinstance(value, dict) or set(value) - FIELDS:
        raise ValueError('Share disclosure contains unsupported fields')
    data = deepcopy(value)
    if not str(data.get('issuer_id') or '').strip() or not str(data.get('ticker') or '').strip():
        raise ValueError('Issuer identity is required')
    data['issuer_id'], data['ticker'] = str(data['issuer_id']), data['ticker'].strip().upper()
    start, end = date.fromisoformat(data['period_start']), date.fromisoformat(data['period_end'])
    if start > end or data.get('scope') not in {'separate', 'consolidated'}:
        raise ValueError('Invalid disclosure period or scope')
    data['period_start'], data['period_end'] = start.isoformat(), end.isoformat()
    source = urlparse(data.get('source_url') or '')
    if source.scheme != 'https' or not source.hostname or source.username or source.password:
        raise ValueError('A public source URL is required')
    if data.get('unit') != 'shares' or data.get('source_standard') not in {'NSBU', 'MSFO'}:
        raise ValueError('Share counts must use shares, with their source standard identified')
    lines = data.get('source_lines')
    if not isinstance(lines, dict):
        raise ValueError('Source lines are required')
    for event in data.get('capital_changes', []):
        if (not isinstance(event, dict) or event.get('kind') not in {'cash_issue', 'buyback', 'treasury_reissue'}
                or date.fromisoformat(event['date']) <= end or not str(event.get('source_url', '')).startswith('https://')):
            raise ValueError('Expected a dated post-balance change with a source')
    if 'share_intervals' in data:
        _share_history(data, start, end)
    if 'isin' in data and not re.fullmatch(r'[A-Z]{2}[A-Z0-9]{9}[0-9]', str(data['isin'])):
        raise ValueError('Invalid issue ISIN')
    for key in ('ordinary_shares', 'weighted_average_shares'):
        if key not in data:
            continue
        try:
            number = Decimal(str(data[key]))
        except (ValueError, InvalidOperation):
            raise ValueError('Invalid share count') from None
        if not number.is_finite() or number <= 0 or (key == 'ordinary_shares' and number != number.to_integral_value()):
            raise ValueError('Invalid share count')
        if not isinstance(lines.get(key), str) or not lines[key].strip():
            raise ValueError('Each count needs a source line')
        data[key] = str(number)
    if not any(k in data for k in ('ordinary_shares', 'weighted_average_shares')):
        raise ValueError('At least one disclosed share count is required')
    if 'closing_share_capital_thousand' in data:
        capital = Decimal(str(data['closing_share_capital_thousand']))
        if not capital.is_finite() or capital <= 0 or 'ordinary_shares' not in data:
            raise ValueError('A charter count requires positive corroborating share capital')
    for field in ('ordinary_only', 'ordinary_only_at_end'):
        if type(data.get(field, False)) is not bool:
            raise ValueError('Ordinary-share rights must be explicit')
        if data.get(field) and not (isinstance(lines.get(field), str) and lines[field].strip()):
            raise ValueError('Ordinary-only equity requires source evidence')
    if 'preferred_liquidation' in data or 'preferred_profit_allocation' in data:
        if (not data.get('ordinary_shares') or data.get('ordinary_only') or data.get('ordinary_only_at_end')
                or not (data.get('class_capital_thousand') or data.get('closing_share_capital_thousand'))):
            raise ValueError('Preferred rights require a mixed class count corroborated by filed capital')
    if 'preferred_liquidation' in data:
        count, price = _class_amounts(data, 'preferred_liquidation', ('outstanding_shares', 'uzs_per_share'))
        if count <= 0 or count != count.to_integral_value() or price <= 0:
            raise ValueError('Invalid preferred liquidation terms')
    if 'class_capital_thousand' in data:
        ordinary, preferred = _class_amounts(data, 'class_capital_thousand',
                                             ('ordinary_share_capital', 'preferred_share_capital'))
        ordinary_only = data.get('ordinary_only') or data.get('ordinary_only_at_end', False)
        if ordinary <= 0 or preferred < 0 or (preferred == 0 and not ordinary_only):
            raise ValueError('Invalid reported class capital')
    if 'preferred_profit_allocation' in data:
        _, allocation = _class_amounts(data, 'preferred_profit_allocation', ('net_profit_thousand', 'preferred_thousand'))
        if allocation < 0:
            raise ValueError('Invalid preferred profit allocation')
    if 'count_caveat' in data:
        # A reviewed note shown beside per-share values when the issuer's own
        # documents disagree on the share count. It never changes a number.
        caveat = data['count_caveat']
        if (not isinstance(caveat, dict) or set(caveat) != {'ru', 'uz', 'en'}
                or not all(isinstance(v, str) and v.strip() for v in caveat.values())
                or not isinstance(lines.get('count_caveat'), str) or not lines['count_caveat'].strip()):
            raise ValueError('A share-count caveat needs ru, uz and en text and source evidence')
    return data


def record(disclosure, *, actor, reason, replace=False):
    data = _validate(disclosure)
    if not actor.strip() or not reason.strip():
        raise ValueError('A reviewer and review reason are required')
    payload = json.dumps(data, ensure_ascii=False, sort_keys=True)
    version = hashlib.sha256(payload.encode()).hexdigest()
    key = (data['issuer_id'], data['ticker'], data['period_end'], data['scope'])
    reviewed = _reviewed(REVIEWED).get(key) if replace else None
    c = get_catalog_conn()
    try:
        c.executescript('''
            CREATE TABLE IF NOT EXISTS share_disclosure_versions (
                id TEXT PRIMARY KEY, payload_json TEXT NOT NULL, actor TEXT NOT NULL,
                reason TEXT NOT NULL, reviewed_at TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS share_disclosure_heads (
                issuer_id TEXT NOT NULL, ticker TEXT NOT NULL, period_end TEXT NOT NULL,
                scope TEXT NOT NULL, version_id TEXT NOT NULL,
                PRIMARY KEY (issuer_id,ticker,period_end,scope));
            CREATE TABLE IF NOT EXISTS share_disclosure_resolutions (
                version_id TEXT NOT NULL, reviewed_version_id TEXT NOT NULL,
                actor TEXT NOT NULL, reason TEXT NOT NULL, reviewed_at TEXT NOT NULL,
                PRIMARY KEY (version_id,reviewed_version_id));
        ''')
        with c:
            stamp = datetime.now(timezone.utc).isoformat()
            c.execute('INSERT INTO share_disclosure_versions VALUES (?,?,?,?,?) ON CONFLICT(id) DO NOTHING',
                      (version, payload, actor, reason, stamp))
            updated = c.execute(
                f'INSERT INTO share_disclosure_heads ({KEY_COLUMNS},version_id) VALUES (?,?,?,?,?) '
                f'ON CONFLICT({KEY_COLUMNS}) DO UPDATE SET version_id=excluded.version_id '
                'WHERE share_disclosure_heads.version_id=excluded.version_id OR ?=1',
                (*key, version, int(replace)),
            )
            if not updated.rowcount:
                raise ValueError('Conflicting share disclosure: explicit replace is required')
            if reviewed:
                c.execute('INSERT INTO share_disclosure_resolutions VALUES (?,?,?,?,?) '
                          'ON CONFLICT(version_id,reviewed_version_id) DO NOTHING',
                          (version, reviewed[1], actor, reason, stamp))
        return version
    finally:
        c.close()


@lru_cache(maxsize=1)
def _reviewed(path):
    records = {}
    for value in json.loads(path.read_text(encoding='utf-8')):
        data = _validate(value)
        key = (data['issuer_id'], data['ticker'], data['period_end'], data['scope'])
        if key in records:
            raise ValueError('Duplicate reviewed share disclosure')
        digest = hashlib.sha256(json.dumps(data, ensure_ascii=False, sort_keys=True).encode()).hexdigest()
        records[key] = (data, digest)
    return records


def _conflicts(stored, reviewed):
    def closing_rights(data):
        if 'preferred_liquidation' in data:
            return False
        if 'ordinary_only_at_end' in data:
            return data['ordinary_only_at_end']
        if data.get('ordinary_only') is True:
            return True

    closing = (closing_rights(stored), closing_rights(reviewed))
    if None not in closing and closing[0] != closing[1]:
        return True
    common_terms = {'preferred_liquidation', 'class_capital_thousand'} & stored.keys() & reviewed.keys()
    if stored['period_start'] == reviewed['period_start'] and 'preferred_profit_allocation' in stored and 'preferred_profit_allocation' in reviewed:
        common_terms.add('preferred_profit_allocation')
    for field in common_terms:
        if any(Decimal(str(v)) != Decimal(str(reviewed[field][key])) for key, v in stored[field].items()):
            return True
    if all('ordinary_shares' in data for data in (stored, reviewed)):
        if Decimal(stored['ordinary_shares']) != Decimal(reviewed['ordinary_shares']):
            return True
    # Records share an end date. A true assertion covers shorter periods;
    # a false one only states that the rights differed somewhere in its period.
    for wider, shorter in ((stored, reviewed), (reviewed, stored)):
        if (wider['period_start'] <= shorter['period_start']
                and wider.get('ordinary_only') is True and shorter.get('ordinary_only') is False):
            return True
    return (stored['period_start'] == reviewed['period_start']
            and all('weighted_average_shares' in data for data in (stored, reviewed))
            and Decimal(stored['weighted_average_shares']) != Decimal(reviewed['weighted_average_shares']))


def _has_eps_basis(data):
    # Quarterly and annual income in this pipeline is year-to-date.
    return ((data.get('ordinary_only') is True or 'preferred_profit_allocation' in data) and 'weighted_average_shares' in data
            and data['period_start'] == f"{data['period_end'][:4]}-01-01")


def filing_keys():
    keys = set(_reviewed(REVIEWED))
    c = get_catalog_conn()
    try:
        if 'share_disclosure_heads' in dbx.tables(c):
            keys.update(tuple(r[k] for k in ('issuer_id','ticker','period_end','scope'))
                        for r in c.execute('SELECT issuer_id,ticker,period_end,scope FROM share_disclosure_heads'))
        return keys
    finally:
        c.close()


def prior_dates(issuer_id, ticker, end, scope):
    """Dates with independently reviewed share evidence, including imported Form 5s."""
    issuer_id, ticker = str(issuer_id), ticker.upper()
    dates = {day for org, symbol, day, perimeter in _reviewed(REVIEWED)
             if (org, symbol, perimeter) == (issuer_id, ticker, scope) and day < end}
    c = get_catalog_conn()
    try:
        if 'share_disclosure_heads' in dbx.tables(c):
            rows = c.execute('SELECT period_end FROM share_disclosure_heads '
                             'WHERE issuer_id=? AND ticker=? AND scope=? AND period_end<?',
                             (issuer_id, ticker, scope, end))
            dates.update(r['period_end'] for r in rows)
    finally:
        c.close()
    return dates


def read(issuer_id, ticker, end, scope, *, include_reviewed=True):
    key = (str(issuer_id), ticker.upper(), end, scope)
    reviewed = _reviewed(REVIEWED).get(key) if include_reviewed else None
    c = get_catalog_conn()
    try:
        row = None
        tables = dbx.tables(c)
        if 'share_disclosure_heads' in tables:
            row = c.execute('SELECT v.* FROM share_disclosure_heads h JOIN share_disclosure_versions v ON v.id=h.version_id '
                            'WHERE h.issuer_id=? AND h.ticker=? AND h.period_end=? AND h.scope=?', key).fetchone()
        resolved = bool(row and reviewed and 'share_disclosure_resolutions' in tables and c.execute(
            'SELECT 1 FROM share_disclosure_resolutions WHERE version_id=? AND reviewed_version_id=?',
            (row['id'], reviewed[1])).fetchone())
    finally:
        c.close()
    return _settled(key, row, reviewed, resolved)


def at_year_ends(scope='separate'):
    """{(issuer_id, ticker, year): disclosure} of every issuer's 31 December, as `read` gives each, in one reading."""
    chosen = lambda key: key[3] == scope and key[2].endswith('-12-31')
    reviewed = {key: found for key, found in _reviewed(REVIEWED).items() if chosen(key)}
    rows, resolved = {}, set()
    c = get_catalog_conn()
    try:
        tables = dbx.tables(c)
        if 'share_disclosure_heads' in tables:
            for row in c.execute('SELECT h.issuer_id, h.ticker, h.period_end, h.scope, v.id, v.payload_json FROM share_disclosure_heads h '
                                 'JOIN share_disclosure_versions v ON v.id=h.version_id WHERE h.scope=?', (scope,)):
                key = tuple(row[k] for k in ('issuer_id', 'ticker', 'period_end', 'scope'))
                if chosen(key):
                    rows[key] = row
        if 'share_disclosure_resolutions' in tables:
            resolved = {(r['version_id'], r['reviewed_version_id']) for r in c.execute('SELECT version_id, reviewed_version_id FROM share_disclosure_resolutions')}
    finally:
        c.close()
    out = {}
    for key in rows.keys() | reviewed.keys():
        row, known = rows.get(key), reviewed.get(key)
        found = _settled(key, row, known, bool(row and known and (row['id'], known[1]) in resolved))
        if found:
            out[(key[0], key[1], int(key[2][:4]))] = found
    return out


def _settled(key, row, reviewed, resolved):
    """What stands of the stored disclosure and the reviewed one of the same day."""
    if row:
        data, version = _validate(json.loads(row['payload_json'])), row['id']
        if (data['issuer_id'], data['ticker'], data['period_end'], data['scope']) != key:
            return None
        if reviewed and not resolved:
            if _conflicts(data, reviewed[0]):
                return None
            # Keep a complete EPS basis and its source intact when an
            # attachment can only corroborate point-in-time shares.
            richer_rights = 'preferred_liquidation' in reviewed[0] and 'preferred_liquidation' not in data
            if not _has_eps_basis(data) and (_has_eps_basis(reviewed[0]) or richer_rights):
                data, version = deepcopy(reviewed)
    elif reviewed:
        data, version = deepcopy(reviewed)
    else:
        return None
    if (data.get('ordinary_only') or data.get('ordinary_only_at_end')) and data.get('class_capital_thousand'):
        if Decimal(str(data['class_capital_thousand']['preferred_share_capital'])) > 0:
            return None
    return {**data, 'source_version': version, 'verification_status': 'verified'}

def form5_basis(workbook, *, ticker, issuer_id, tin, period_end):
    """Extract point-in-time share counts from a dated NSBU equity statement."""
    from datetime import timedelta
    from financial_ingestion.statements import START_MONTHS
    from .nsbu import cell

    if not re.fullmatch(r'\d{9}', str(tin)):
        return None
    end = date.fromisoformat(period_end)
    dates = {end, end + timedelta(days=1)}
    date_pattern = re.compile(r'^\s*на\s+(\d{1,2})\s+(' + '|'.join(START_MONTHS) + r')\s+(20\d{2})\b', re.I | re.M)
    codes = {'131', '150', '151', '152'}
    matches = []
    for sheet in workbook.get('sheets', []):
        rows = [entry['cells'] for entry in sheet.get('source_rows', [])]
        header = '\n'.join(str(cell or '') for row in rows[:16] for cell in row)
        if '0710005' not in header or not re.search(r'(?<!\d)' + str(tin) + r'(?!\d)', header):
            continue
        stamps = set()
        for day, month, year in date_pattern.findall(header):
            try:
                stamps.add(date(int(year), START_MONTHS[month.lower()], int(day)))
            except ValueError:
                continue
        if not stamps or not stamps <= dates:
            continue
        amounts = {}
        for row in rows:
            if len(row) < 9 or str(row[1]).strip() not in codes:
                continue
            code = str(row[1]).strip()
            # The reference rows put share counts in the total column.
            if code in amounts:
                amounts = {}
                break
            amount = cell(row[8])['value']
            number = Decimal(amount) if amount is not None else None
            amounts[code] = number if number is not None and number >= 0 and number == number.to_integral_value() else None
        ordinary, preferred, total = (amounts.get(code) for code in ('152', '151', '150'))
        if ordinary is None or ordinary <= 0 or preferred is None or total != ordinary + preferred:
            continue
        only = preferred == 0 and amounts.get('131') == 0
        lines = {'ordinary_shares': 'Form 5, lines 150–152: shares outstanding by class'}
        if only:
            lines['ordinary_only_at_end'] = 'Form 5, lines 131 and 150–152: no preferred shares issued or outstanding'
        matches.append({'issuer_id': str(issuer_id), 'ticker': ticker, 'scope': 'separate',
                        'period_start': f'{end.year}-01-01', 'period_end': period_end,
                        'unit': 'shares', 'source_url': workbook['source_url'], 'source_standard': 'NSBU',
                        'ordinary_shares': str(ordinary), 'ordinary_only_at_end': only, 'source_lines': lines})
    return matches[0] if matches and all(basis == matches[0] for basis in matches) else None

def filing_key(excel_url):
    from urllib.parse import parse_qs
    source = urlparse(excel_url or '')
    if (source.scheme, source.netloc, source.path) != (
        'https', 'new-api.openinfo.uz', '/api/v2/reports/export-excel/',
    ):
        return None
    query = parse_qs(source.query)
    report_type = (query.get('report_type') or [''])[0]
    org_type = (query.get('org_type') or [''])[0]
    report_id = (query.get('report_id') or [''])[0]
    if report_type not in {'annual', 'quarter'} or not re.fullmatch(r'[a-z_]+', org_type) or not report_id.isdigit():
        return None
    return org_type, report_type, report_id


def collect_form5(session, *, ticker, issuer_id, period_end, excel_url):
    """Import a supplement attached to the same official OpenInfo filing."""
    from collectors.openinfo.transport import _json_get
    from catalogue.history import _parse_workbook_uncached

    key = filing_key(excel_url)
    if not key or not str(issuer_id or '').isdigit():
        return False
    org_type, report_type, report_id = key
    if read(issuer_id, ticker, period_end, 'separate', include_reviewed=False):
        return False
    detail = _json_get(session, f'/reports/{org_type}/{report_type}/{report_id}/')
    if str((detail.get('organization') or {}).get('id')) != str(issuer_id) or str(detail.get('id')) != report_id:
        return False
    attachment = urlparse(detail.get('int_report') or '')
    if (attachment.scheme != 'https' or attachment.netloc != 'openinfo.uz' or attachment.query or attachment.fragment
            or not re.fullmatch(r'/media/int_report/[A-Za-z0-9_-]+\.xlsx', attachment.path)):
        return False
    url = attachment.geturl()
    workbook = _parse_workbook_uncached(session, url)
    basis = form5_basis({**workbook, 'source_url': url}, ticker=ticker, issuer_id=issuer_id,
                        tin=detail.get('organization_inn'), period_end=period_end)
    if not basis:
        return False
    try:
        record(basis, actor='openinfo-form5', reason='Matched issuer, reporting date and issued share classes')
    except ValueError:
        # A concurrently reviewed source keeps its precedence over this import.
        if not read(issuer_id, ticker, period_end, 'separate', include_reviewed=False):
            raise
        return False
    return read(issuer_id, ticker, period_end, 'separate') is not None
