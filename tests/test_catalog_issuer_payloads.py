"""The issuer page's browser tests read what the server really sends.

tests/fixtures/catalog_issuer_payloads.json holds the /view, /compare,
/quarters, /dividends and issuer-registry answers for the real issuers of
catalog_issuers.json, built by the server code itself; the banks' CBU tables
are the real ones of cbu_bank_tables.json (1 January 2025 and 2026 only, so a
nine-month period has none yet). The insurer UZAS is
drawn on the enterprise page but kept out of the peer pack, so the five
issuers' peer groups stay as the browser tests count them. This test fails when
the server's answer changes and the fixture was not rebuilt:

    PYTHONPATH=. python tests/test_catalog_issuer_payloads.py --write
"""
import json
import sys
from datetime import date
from pathlib import Path
from unittest import mock

FIXTURES = Path(__file__).parent / 'fixtures'
OUT = FIXTURES / 'catalog_issuer_payloads.json'
TODAY = date(2026, 12, 19)
# Companies of e2e/catalog-issuer.spec.js and its screener answer.
SECTORS = {'ABKZ': 'manufacturing', 'CBSK': 'construction', 'AGMKP': 'mining', 'HMKB': 'finance', 'SQBN': 'finance', 'UZAS': 'finance'}
PEERS = ('ABKZ', 'CBSK', 'AGMKP', 'HMKB', 'SQBN')
SCREENER = {'rows': [{'ticker': t, 'sector': s, 'pe': 7.5, 'pb': 0.9, 'ep': 13.3, 'dy': 4, 'roe': 12, 'price': 1000, 'market_date': '2026-12-18'}
                     for t, s in SECTORS.items()]}
# Registered shares by class (config/share_registry.json, uzse.uz); the other issuers have
# no count here, so their page shows no EPS.
SHARES = {'HMKB': (125_289_246_000, 4_040_550_000), 'SQBN': (243_258_522_516, 370_000_000), 'AGMKP': (708_620_381, 8_998_232)}
DIVIDENDS = [{'decision_date': '2026-06-20', 'ordinary_amount': 120, 'ordinary_start': '2026-07-01', 'ordinary_end': '2026-08-20'},
             {'decision_date': '2024-06-14', 'ordinary_amount': 95},
             {'decision_date': '2023-06-10', 'ordinary_amount': 0}]


def _rate(day):
    """A made-up CBU dollar rate that rises over time (the real one needs the network)."""
    day = date.fromisoformat(str(day))
    return 8000 + (day.year - 2020) * 900 + day.month * 10


def build():
    from server import http
    from catalogue import snapshots, switches
    from server.catalog import filing_checks, issuer_lines, issuer_service as svc, issuer_twelve, issuer_view, peer_pack, usd_rates
    from server.metrics import base as unified, deductions
    from server.terminal import cbu
    stored = json.loads((FIXTURES / 'cbu_bank_tables.json').read_text(encoding='utf-8'))['tables']
    tables = {(x['kind'], x['period']): x['payload'] for x in stored}
    issuers = json.loads((FIXTURES / 'catalog_issuers.json').read_text(encoding='utf-8'))
    issuers.pop('_source', None)

    def columns(ticker, freq='annual', view='full', **kw):
        f = issuers[ticker]
        if freq != 'annual':
            # «Кварталы» are recorded for one issuer; the others filed none in the fixture.
            q = f.get('quarters') or {}
            name = 'interim' if freq == 'interim' else 'quarter_full' if view == 'full' else 'quarter'
            f = {'kind': f['kind'], **q.get(name, {'columns': [], 'lines': {}})}
        return {'template': f['kind'], 'columns': [{'key': k} for k in f['columns']],
                'rows': [{'id': line, 'cells': {k: {'value': x} for k, x in zip(f['columns'], values)}} for line, values in f['lines'].items()]}

    twelve = json.loads((FIXTURES / 'catalog_issuer_twelve.json').read_text(encoding='utf-8'))
    pack = {'version': 'fixture', 'issuers': {t: {**f, 'name': t, 'sector': SECTORS[t], 'tickers': [t], 'twelve': twelve[t]['read']}
                        for t, f in issuers.items() if t in PEERS}}
    # The issuers' own filings as stored, for the errors the page shows (§6);
    # recorded for HMKB, the others' are not in the fixture.
    filings = json.loads((FIXTURES / 'issuer_filing_arithmetic.json').read_text(encoding='utf-8'))

    def docs(ticker):
        return [{'period_end': f['period_end'], 'rows': [
            {'source_form': form, 'source_code': code, 'raw_label': label, 'current': {'value': cv, 'quality': cq},
             'previous': None if pq is None else {'value': pv, 'quality': pq}} for form, code, label, cv, cq, pv, pq in f['rows']]}
            for key, f in filings.items() if key.startswith(f'{ticker}_')]

    market = svc.market_map(SCREENER)
    with mock.patch.object(peer_pack, 'load_columns', columns), mock.patch.object(peer_pack, 'build', lambda: pack), \
            mock.patch.object(peer_pack, 'fingerprint', lambda: 'fixture'), mock.patch.object(usd_rates, 'usd_rate', _rate), \
            mock.patch.object(usd_rates, 'today', lambda: TODAY), mock.patch.object(issuer_view, '_today', lambda: TODAY), \
            mock.patch.object(cbu, 'tables', lambda kinds, days: {k: v for k, v in tables.items() if k[0] in kinds and k[1] in days}), \
            mock.patch.object(cbu, 'stamp', lambda kinds: 'fixture'), mock.patch.object(filing_checks, 'issuer_docs', docs), \
            mock.patch.object(issuer_lines, '_company_series', lambda ticker: {}), \
            mock.patch.object(switches, 'unified', lambda: True), mock.patch.object(unified, 'today', lambda: TODAY), \
            mock.patch.object(deductions, 'of', lambda *a: None), \
            mock.patch.object(issuer_twelve, 'read', lambda ticker, *a, **kw: twelve[ticker]['read']), \
            mock.patch.object(svc, '_market_row', lambda ticker: twelve[ticker]['row']), \
            mock.patch.object(snapshots, 'get_all_financials', lambda *a, **kw: {t: twelve[t]['row'] for t in issuers}), \
            mock.patch.object(svc, 'share_classes', lambda ticker: [{'ticker': ticker, 'shares_outstanding': n} for n in SHARES.get(ticker, ())]):
        svc.clear()
        unified.clear()
        out = {'view': {'UZS': {t: svc.statement(t) for t in issuers}, 'USD': {'ABKZ': svc.statement('ABKZ', 'USD')}},
               'compare': {'UZS': {t: svc.compare(t, 'UZS', market, 'fixture') for t in issuers}, 'USD': {'ABKZ': svc.compare('ABKZ', 'USD', market, 'fixture')}},
               'quarters': {'UZS': {t: svc.quarters(t) for t in issuers if issuers[t].get('quarters')},
                            'USD': {'CBSK': svc.quarters('CBSK', 'USD')}},
               'registry': {'ok': True, 'rows': svc.registry()},
               'dividends': {'ABKZ': svc.dividends('ABKZ', DIVIDENDS, market['ABKZ'], {'value': 17.13, 'period': '2026-10'}, today=TODAY)}}
        svc.clear()
        unified.clear()
    return json.loads(json.dumps(http._json_safe(out)))


def test_browser_fixture_is_what_the_server_sends_now():
    assert OUT.exists(), 'build it: PYTHONPATH=. python tests/test_catalog_issuer_payloads.py --write'
    assert json.loads(OUT.read_text(encoding='utf-8')) == build(), 'rebuild: PYTHONPATH=. python tests/test_catalog_issuer_payloads.py --write'


if __name__ == '__main__' and '--write' in sys.argv:
    OUT.write_text(json.dumps(build(), ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print(OUT, OUT.stat().st_size)
