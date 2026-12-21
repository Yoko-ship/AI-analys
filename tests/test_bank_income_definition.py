"""One definition of a bank's non-interest and total income for every page.

The catalogue netted currency dealing (4б − 5б) while the company page's
«Совокупные доходы» stayed gross, 1л + 4е (problem report 20.12.2026, item
1.3): HMKB 2024 read 11 941 bn on the company page and 7 640 bn in the
catalogue. Both now call `financial_columns.bank_income`.
"""
from decimal import Decimal

import pytest

from financial_columns import bank_income


def test_a_net_gain_on_currency_dealing_stays_in_noninterest_income():
    # Shaped on HMKB 2024 (Openinfo 360): 4б 6 155 bn of gains against 5б 5 497 bn of losses.
    net = bank_income.fx_net(ni=7_586_895_570, ne=6_826_946_536, gain=6_155_438_451, loss=5_496_941_603)
    assert net == {'NI': 7_586_895_570 - 5_496_941_603, 'NE': 6_826_946_536 - 5_496_941_603,
                   'FX': 6_155_438_451 - 5_496_941_603}


def test_a_net_loss_on_currency_dealing_is_an_expense():
    net = bank_income.fx_net(ni=100, ne=80, gain=10, loss=30)
    assert net == {'NI': 90, 'NE': 70, 'FX': -20}
    # Income less expense is what the form gives either way.
    assert net['NI'] - net['NE'] == 100 - 80


@pytest.mark.parametrize('args', [dict(ni=100, ne=80, gain=None, loss=5), dict(ni=100, ne=80, gain=120, loss=5),
                                  dict(ni=None, ne=80, gain=10, loss=5), dict(ni=100, ne=80, gain=10, loss=90)])
def test_without_usable_currency_lines_the_totals_stand_as_filed(args):
    assert bank_income.fx_net(**args) == {'NI': args['ni'], 'NE': args['ne'], 'FX': None}


def test_total_income_is_interest_plus_the_netted_noninterest_income():
    assert bank_income.total_income(interest=Decimal(50), ni=Decimal(100), ne=Decimal(80),
                                     gain=Decimal(10), loss=Decimal(4)) == Decimal(50 + 100 - 4)
    assert bank_income.total_income(interest=None, ni=100, ne=80, gain=10, loss=4) is None


def test_the_catalogue_reads_the_shared_definition(monkeypatch):
    from server.catalog import issuer_model

    seen = []
    monkeypatch.setattr(bank_income, 'fx_net', lambda **kw: seen.append(kw) or {'NI': 1, 'NE': 2, 'FX': 3})

    class Co:
        def g(self, code, i):
            return {'NI': 100, 'NE': 80, 'FXI': 10, 'FXE': 4}[code]

    assert issuer_model.bank_nonint(Co(), 0) == {'NI': 1, 'NE': 2, 'FX': 3}
    assert seen == [{'ni': 100, 'ne': 80, 'gain': 10, 'loss': 4}]


def test_the_statement_columns_carry_the_shared_total_income_for_the_margin_chart(monkeypatch, tmp_path):
    # The income dashboard's net margin divided by the gross 1л + 4е; it reads
    # the total struck here instead, so no page keeps its own formula.
    import json
    from pathlib import Path
    from catalogue.storage import get_catalog_conn
    from financial_columns import bank_history, service, source_store
    monkeypatch.setenv('CATALOG_DB_PATH', str(tmp_path / 'catalog.db'))
    with get_catalog_conn() as conn:
        conn.execute("INSERT INTO catalog_companies(ticker,company_name,org_id) VALUES ('ALKB','Aloqabank','alkb')")
    book = json.loads(Path('tests/fixtures/openinfo/alkb_2025_complete_rows.json').read_text(encoding='utf-8'))
    source_store.record_nsbu(ticker='ALKB', issuer_id='alkb', year=2025, quarter=0, template='bank',
                             data={'ok': True, 'income': book, 'balance': book},
                             urls={'excel_url': book['source_url'], 'published_at': '2026-06-26'})
    payload = service.load('ALKB', view='template', include_sources=False, include_ratios=False, from_year=2025)
    total = next(r for r in payload['income_flow_rows'] if r['metric_id'] == 'total_income')
    assert total['source_form'] == 'DERIVED' and total['kind'] == 'flow' and total['unit'] == 'UZS_thousand'
    assert total['cells']['2025']['value'] == '5023700533'
    assert total['cells']['2025']['value'] == bank_history.cells('ALKB', 'alkb', 'bank', ['2025'])['2025']['total_income']['value']
    # A figure for the chart, not another row of the statement.
    assert not [r for r in payload['rows'] if r['metric_id'] == 'total_income']


def _record_bank(ticker, issuer_id, name, year, quarter):
    import json
    from pathlib import Path
    from financial_columns import source_store
    book = json.loads(Path('tests/fixtures/openinfo', name).read_text(encoding='utf-8'))
    source_store.record_nsbu(ticker=ticker, issuer_id=issuer_id, year=year, quarter=quarter, template='bank',
                             data={'ok': True, 'income': book, 'balance': book},
                             urls={'excel_url': book['source_url'], 'published_at': '2026-10-20'})


def _filed(issuer_id, end, code):
    from financial_columns import source_store
    doc = source_store.read(issuer_id, standard='NSBU', scope='separate', period_end=end)[0]
    row = next(r for r in doc['rows'] if r['source_form'] == 'BANK_PL' and r['source_code'] == code)
    return Decimal(row['current']['value']) / 1000  # the catalogue draws millions


def test_the_catalogue_nets_currency_dealing_in_the_year_to_date_column(monkeypatch, tmp_path):
    # Every bank opens on «9 мес.»: HMKB's read 8 963 bn of total income with
    # currency dealing gross, because the column the catalogue takes it from
    # (the statement template) left out 5б, the losses (review of 21.12.2026).
    from catalogue.storage import get_catalog_conn
    from server.catalog import issuer_model, issuer_service
    monkeypatch.setenv('CATALOG_DB_PATH', str(tmp_path / 'catalog.db'))
    with get_catalog_conn() as conn:
        conn.execute("INSERT INTO catalog_companies(ticker,company_name,org_id) VALUES ('SQBN','Uzsanoatqurilishbank','sqbn')")
    _record_bank('SQBN', 'sqbn', 'sqbn_2025_bank_form.json', 2025, 0)
    _record_bank('SQBN', 'sqbn', 'sqbn_2026q3_bank_form.json', 2026, 3)
    co, kind = issuer_service.own_issuer('SQBN')
    assert kind == 'bank'
    for key in ('2025', 'asof:2026-09-30'):
        i = co.grid['keys'].index(key)
        end = '2025-12-31' if key == '2025' else '2026-09-30'
        gain, loss = _filed('sqbn', end, '4б'), _filed('sqbn', end, '5б')
        assert gain > 0 and loss > 0
        assert (key, co.g('FXE', i)) == (key, pytest.approx(float(loss)))
        netted = issuer_model.bank_nonint(co, i)
        assert netted['FX'] == pytest.approx(float(gain - loss))
        assert netted['NI'] == pytest.approx(float(_filed('sqbn', end, '4е') - gain + max(gain - loss, 0)))
