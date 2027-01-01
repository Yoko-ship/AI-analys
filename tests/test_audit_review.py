"""The owner's decisions about the auditor's findings (server.audit.review)."""
import pytest

from audit import store
from audit.checks import Finding
from financial_columns import line_fixes
from server.audit import review


@pytest.fixture
def catalog(tmp_path, monkeypatch):
    # APP_DATA_DIR is read once, at import: only this keeps the rows out of data/.
    monkeypatch.setenv('CATALOG_DB_PATH', str(tmp_path / 'catalog.db'))
    monkeypatch.setenv('DATABASE_BACKEND', 'sqlite')
    from catalogue.storage import get_catalog_conn
    get_catalog_conn().close()
    return tmp_path


def record(*findings):
    run = store.start_run('test')
    store.record(run, findings)
    store.finish_run(run, status='ok', instruments=1, rules_run=1, counts={}, duration_ms=1)


PROPOSAL = [{'line': 'F1:400', 'label': 'Активы', 'filed': 13860612300., 'says': 138606123., 'value': 138606123.},
            {'line': 'F1:010', 'label': 'ОС', 'filed': 11466983100., 'says': 114669831., 'value': 114669831.}]


def shifted():
    return Finding('FIN-21', 'строки больше в 100 раз', 'CBSK', 'close:2021A', 1., 100., 100.,
                   {'period': '2021A', 'label': '2021', 'proposal': PROPOSAL, 'culprit': 'issuer', 'reports': ['2022-03-31']})


def gap(period, message='ноль'):
    return Finding('FIN-14', message, 'BRBN', f'zero:BANK_BS:17:{period}', None, 0., None, {'period': period})


def filing(value='13860612300'):
    return {'period_end': '2021-12-31', 'rows': [{'source_form': 'F1', 'source_code': '400', 'current': {'value': value, 'raw_value': value, 'quality': 'valid'}},
                                                 {'source_form': 'F1', 'source_code': '770', 'current': {'value': '38823840.7', 'quality': 'valid'}}]}


def test_the_registry_is_one_row_per_issuer_and_rule(catalog):
    record(shifted(), *(gap(f'{y}A') for y in range(2022, 2026)))
    items = review.registry()['items']
    assert [(r['ticker'], r['rule'], r['count'], r['action']) for r in items] == [('CBSK', 'FIN-21', 1, 'apply'), ('BRBN', 'FIN-14', 4, 'mark_gap')]
    assert items[1]['periods'] == ['2022A', '2023A', '2024A', '2025A'] and items[0]['lines'] == 2


def test_nothing_changes_until_a_person_applies_it_and_a_line_at_a_time_is_enough(catalog):
    record(shifted())
    docs = [filing()]
    assert line_fixes.applied('ticker:CBSK', docs) is docs
    finding = review.findings('CBSK', 'FIN-21')[0]
    assert review.apply(finding['id'], 'owner', ['F1:400']) == {'applied': ['F1:400'], 'left': ['F1:010']}
    fixed = line_fixes.applied('ticker:CBSK', docs)[0]['rows']
    assert fixed[0]['current']['value'] == '138606123' and fixed[0]['current']['filed_value'] == '13860612300'
    assert fixed[1] is docs[0]['rows'][1] and docs[0]['rows'][0]['current']['value'] == '13860612300'   # the stored filing is as filed
    assert review.findings('CBSK', 'FIN-21')                       # a line is left
    review.apply(finding['id'], 'owner')
    assert review.findings('CBSK', 'FIN-21') == []
    assert [(c['ticker'], c['year'], c['lines'], c['by']) for c in review.corrections()] == [('CBSK', '2021', 2, 'owner')]


def test_a_refiled_report_is_read_as_it_is(catalog):
    record(shifted())
    review.apply(review.findings('CBSK', 'FIN-21')[0]['id'], 'owner')
    assert line_fixes.applied('ticker:CBSK', [filing('138606123')])[0]['rows'][0]['current']['value'] == '138606123'
    assert line_fixes.applied('ticker:CBSK', [filing('140000000')])[0]['rows'][0]['current']['value'] == '140000000'


def test_a_correction_can_be_taken_back(catalog):
    record(shifted())
    review.apply(review.findings('CBSK', 'FIN-21')[0]['id'], 'owner')
    assert review.undo('CBSK', '2021', 'owner') == {'undone': ['F1:010', 'F1:400']}
    docs = [filing()]
    assert line_fixes.applied('ticker:CBSK', docs)[0]['rows'][0]['current']['value'] == '13860612300' and review.corrections() == []
    with pytest.raises(review.ReviewError):
        review.undo('CBSK', '2021', 'owner')


def test_a_rejected_finding_stays_rejected_until_it_says_something_else(catalog):
    record(gap('2025A'))
    review.reject(review.findings('BRBN', 'FIN-14')[0]['id'], 'owner', 'так и есть')
    record(gap('2025A'))
    assert review.findings('BRBN', 'FIN-14') == []
    record(gap('2025A', 'другая сумма'))
    assert len(review.findings('BRBN', 'FIN-14')) == 1


def test_what_cannot_be_applied_is_said(catalog):
    record(gap('2025A'))
    with pytest.raises(review.ReviewError, match='нет предлагаемых'):
        review.apply(review.findings('BRBN', 'FIN-14')[0]['id'], 'owner')
    with pytest.raises(review.ReviewError, match='закрыта'):
        review.apply(999, 'owner')


def test_the_summary_says_what_was_read_and_what_moved_since_the_run_before(catalog):
    from catalogue import filings
    filings.set_state(review.CHECKED_KEY, '{"issuers": 71, "periods": 12, "cells": 23361}')
    assert review.registry()['summary'] == {'issuers': 71, 'periods': 12, 'cells': 23361}  # no runs yet
    record(shifted(), gap('2022A'))
    run = store.start_run('test')
    store.record(run, [shifted(), gap('2023A'), gap('2024A')])
    store.resolve_missing(run, {store.fingerprint(f.rule_code, f.ticker, f.metric) for f in (shifted(), gap('2023A'), gap('2024A'))})
    store.finish_run(run, status='ok', instruments=1, rules_run=1, counts={}, duration_ms=1)
    got = review.registry()['summary']
    assert got['fixed'] == 1 and got['new'] >= 2 and got['reloaded'] == 0


def test_runs_begun_within_one_second_keep_their_order(catalog, monkeypatch):
    """Times are kept to the second: the run before was taken for the latest, and what was fixed since it was lost."""
    monkeypatch.setattr(store, '_now', lambda: '2027-01-01T10:00:00+00:00')
    record(shifted(), gap('2022A'))
    runs = [store.start_run('test') for _ in range(6)]
    store.resolve_missing(runs[-1], {store.fingerprint(f.rule_code, f.ticker, f.metric) for f in (shifted(),)})
    monkeypatch.setattr(store, '_now', lambda: '2027-01-01T10:00:01+00:00')
    store.finish_run(runs[-1], status='ok', instruments=1, rules_run=1, counts={}, duration_ms=1)
    assert [r['id'] for r in store.list_runs(6)] == runs[::-1]
    assert store.latest_run()['id'] == runs[-1]
    assert review.registry()['summary']['fixed'] == 1


def test_the_finding_keeps_the_lines_the_reports_agree_with():
    from audit import filed_lines

    def doc(end, *rows):
        return {'period_end': end, 'rows': [{'source_form': 'F1', 'source_code': code, 'raw_label': code,
                                             'current': {'value': now, 'raw_value': now, 'quality': 'valid'},
                                             'previous': {'value': before, 'quality': 'valid'}} for code, now, before in rows]}
    off = [(f'{n:03}', 100 * n, 0) for n in range(1, 15)]
    docs = [doc('2021-12-31', *off, ('770', 38, 0))] + [doc(end, *[(code, 0, v / 100) for code, v, _ in off], ('770', 0, 38)) for end in ('2022-03-31', '2022-06-30')]
    [found] = filed_lines.year_closes(docs)
    assert found['factor'] == 100 and [k['line'] for k in found['kept']] == ['F1:770']


@pytest.mark.parametrize('raw, name', [
    ('17. Срочные депозиты\t', 'Срочные депозиты'), ('е. Итого беспроцентных доходов        ', 'Итого беспроцентных доходов'), ('5 а. Инвестиции\t', 'Инвестиции'),
    ('I бўлим бўйича жами  (сатр. 012+022)\nИтого по разделу I  (стр. 012+022)', 'Итого по разделу I'), ('ИТОГО АКТИВОВ', 'Итого активов'),
    ('Долгосрочные инвестиции, всего (стр.040+050), в том числе:', 'Долгосрочные инвестиции, всего'), ('Сумма износа (0200)', 'Сумма износа (0200)'), (None, '')])
def test_a_line_is_named_in_one_row_of_russian(raw, name):
    from audit import filed_lines
    assert filed_lines.line_name(raw) == name


def test_totals_come_first_in_a_finding(catalog):
    record(Finding('FIN-21', 'строки больше в 100 раз', 'CBSK', 'close:2021A', 1., 100., 100., {'period': '2021A', 'label': '2021', 'proposal': PROPOSAL[::-1]}))
    [found] = review.findings('CBSK', 'FIN-21')
    assert [p['line'] for p in found['input']['proposal']] == ['F1:400', 'F1:010']


def test_a_run_keeps_what_it_read_and_survives_failing_to(catalog, monkeypatch):
    import json
    from server.audit import jobs, statements
    found = {'CBSK': {'cells': 40, 'closes': []}}
    monkeypatch.setattr(statements, 'collect', lambda: found)
    monkeypatch.setattr(statements, 'checked', lambda f: {'issuers': len(f), 'periods': 1, 'cells': 40})
    assert jobs._statements() == found
    assert json.loads(review.filings.get_state(review.CHECKED_KEY)) == {'issuers': 1, 'periods': 1, 'cells': 40}

    def refuse(*_):
        raise OSError('disk full')
    monkeypatch.setattr(jobs.filings, 'set_state', refuse)
    assert jobs._statements() == found


def test_a_number_of_lines_agrees_with_its_noun():
    from audit.checks import _rows
    assert [_rows(n) for n in (1, 11, 24, 25, 112)] == ['1 строка отличается', '11 строк отличаются', '24 строки отличаются', '25 строк отличаются', '112 строк отличаются']
    assert _rows(24, '') == '24 строки'

def hiding():
    return Finding('FIN-01', 'баланс не сходится', 'KVTS', 'balance:2026Q3', 1., 2., 50., {'period': '2026Q3', 'withholds': {'fields': ['pb', 'roe'], 'tickers': ['KVTS']}})


def test_a_rejection_can_be_taken_back_and_says_what_it_would_show(catalog):
    """A rejected blocking finding publishes what it hid; back in the registry, it hides it again."""
    record(hiding())
    [found] = review.findings('KVTS', 'FIN-01')
    assert found['hides'] == ['pb', 'roe'] and store.blocking_index() == {'KVTS': {'pb', 'roe'}} and review.rejected() == []
    review.reject(found['id'], 'owner', 'опечатка в отчёте')
    assert store.blocking_index() == {}
    assert [(r['ticker'], r['rule'], r['hides'], r['note']) for r in review.rejected()] == [('KVTS', 'FIN-01', ['pb', 'roe'], 'owner: опечатка в отчёте')]
    review.restore(found['id'], 'owner')
    assert store.blocking_index() == {'KVTS': {'pb', 'roe'}} and review.rejected() == [] and len(review.findings('KVTS', 'FIN-01')) == 1
    with pytest.raises(review.ReviewError, match='нет среди отклонённых'):
        review.restore(found['id'], 'owner')


def test_an_applied_line_is_not_offered_again(catalog):
    record(shifted())
    review.apply(review.findings('CBSK', 'FIN-21')[0]['id'], 'owner', ['F1:400'])
    assert [p['line'] for p in review.findings('CBSK', 'FIN-21')[0]['input']['proposal']] == ['F1:010']
    assert review.registry()['items'][0]['lines'] == 1


def test_two_lines_of_one_name_are_told_apart(catalog):
    rows = [{**PROPOSAL[0], 'line': line, 'label': label} for line, label in (('F1:480', 'Итого по разделу I'), ('F1:130', 'Итого по разделу I'), ('F1:050', 'Прочее'), ('F1:060', 'Прочее'))]
    record(Finding('FIN-21', 'x', 'CBSK', 'close:2021A', 1., 100., 100., {'period': '2021A', 'label': '2021', 'proposal': rows}))
    labels = [p['label'] for p in review.findings('CBSK', 'FIN-21')[0]['input']['proposal']]
    assert sorted(labels) == ['Итого по разделу I', 'Прочее (стр. 050)', 'Прочее (стр. 060)', 'Собственный капитал, итог раздела']


def test_a_line_left_as_filed_is_told_apart_from_a_corrected_one_of_its_name(catalog):
    offered, kept = ({**PROPOSAL[0], 'line': line, 'label': 'Прочее'} for line in ('F1:050', 'F1:060'))
    record(Finding('FIN-21', 'x', 'CBSK', 'close:2021A', 1., 100., 100., {'period': '2021A', 'label': '2021', 'proposal': [offered], 'kept': [kept]}))
    given = review.findings('CBSK', 'FIN-21')[0]['input']
    assert [given['proposal'][0]['label'], given['kept'][0]['label']] == ['Прочее (стр. 050)', 'Прочее (стр. 060)']


# ------------------------------------------- the registry in the owner's order (ТЗ §3, §4)
def F(rule, ticker, subject, period=None, message='x', expected=None, actual=None, severity='warning', **given):
    return Finding(rule, message, ticker, subject, expected, actual, None, {**({'period': period} if period else {}), **given})


def closes(year, filed, says):
    return F('FIN-23', 'AGMK', f'close:{year}A', f'{year}A', 'итоги отличаются', says / 1e3, filed / 1e3, lines=[{'line': 'F1:400', 'label': 'Всего активов', 'filed': filed, 'says': says}])


@pytest.fixture
def latest(monkeypatch):
    monkeypatch.setattr(review, '_latest', lambda: {'KVTS': ('2026Q3', '2025A'), 'BRBN': ('2026Q3', '2025A'), 'CBSK': ('2026Q3', '2025A')})


def test_reports_come_apart_from_directories_and_the_market(catalog, latest):
    record(gap('2025A'), F('MKT-11', 'UZTL', 'sector'), F('CAT-06', 'KVTS', 'shares'), F('CALC-04', 'BRBN', 'one_off'))
    assert {(r['rule'], r['tab']) for r in review.registry()['items']} == {('FIN-14', 'reports'), ('CALC-04', 'reports'), ('MKT-11', 'market'), ('CAT-06', 'market')}


def test_one_error_of_the_site_over_many_papers_is_one_row(catalog, latest):
    bonds = [f'BOND{i}' for i in range(33)]
    record(*(F('BND-12', t, 'basis', message=f'базис не указан: {t}') for t in bonds), F('BND-04', 'BOND1', 'face'))
    rows = {r['rule']: r for r in review.registry()['items']}
    assert len(rows) == 2 and rows['BND-12']['ticker'] is None and [m['ticker'] for m in rows['BND-12']['members']] == sorted(bonds)
    assert rows['BND-12']['kind'] == 'bond' and rows['BND-04']['ticker'] == 'BOND1' and rows['BND-04']['members'] == []


def test_one_cause_is_one_entry_with_what_follows_from_it_inside(catalog, latest):
    """CBSK 2021: the year is a hundred times too large; that its balance does not close and its lines stand out is the same error."""
    record(shifted(), F('FIN-01', 'CBSK', 'balance:2021A', '2021A', 'баланс не сходится'), F('FIN-06', 'CBSK', 'scale:2021A', '2021A', 'отличается в 20 раз'),
           F('FIN-01', 'CBSK', 'balance:2019A', '2019A', 'баланс не сходится'))
    found = review.registry()
    [cause, other] = found['items']
    assert (cause['rule'], [c['message'] for c in cause['inside']]) == ('FIN-21', ['баланс не сходится', 'отличается в 20 раз'])
    assert (other['rule'], other['periods'], other['count']) == ('FIN-01', ['2019A'], 1), 'another year is another cause'
    # Its own findings are still there to be decided.
    assert {f['input']['period'] for f in review.findings('CBSK', 'FIN-01')} == {'2021A', '2019A'}


def test_the_last_report_first_then_what_touches_the_figures_shown_then_old_years(catalog, latest):
    record(gap('2022A'), F('FIN-15', 'KVTS', 'pretax:2026Q3', '2026Q3'), F('FIN-15', 'CBSK', 'pretax:2025A', '2025A'), F('CALC-01', 'BRBN', 'same:pe', metric='pe'))
    assert [(r['ticker'], r['place']) for r in review.registry()['items']] == [('KVTS', 'last'), ('BRBN', 'shown'), ('CBSK', 'shown'), ('BRBN', 'old')]


def test_a_year_close_is_judged_by_the_size_of_the_difference(catalog, latest):
    record(closes(2021, 100_050., 100_000.), closes(2022, 100_600., 100_000.), closes(2023, 103_000., 100_000.))
    found = review.registry()
    assert [(r['rule'], r['periods']) for r in found['items']] == [('FIN-23', ['2023A'])]
    assert [(r['ticker'], r['periods']) for r in found['small']] == [('AGMK', ['2022A'])], 'below 0,1 % is not even listed'
    facts = next(f for f in review.findings('AGMK', 'FIN-23') if f['input']['period'] == '2023A')['facts']
    assert (facts['line'], facts['held'], facts['expected'], facts['unit']) == ('Всего активов', 103., 100., 'mln')
    assert facts['difference'] == {'amount': 3., 'percent': 3.}


def test_an_entry_names_its_line_what_is_held_what_is_expected_and_what_it_touches(catalog, latest):
    record(F('FIN-01', 'KVTS', 'balance:2026Q3', '2026Q3', 'баланс не сходится', 518., 400., assets=518., sides=400.),
           F('FIN-01', 'KVTS', 'balance:2019A', '2019A', 'баланс не сходится', 5., 4., assets=5., sides=4.),
           F('FIN-28', 'BRBN', 'alike:2020A', '2020A', 'похоже, один отчёт загружен дважды'))
    now, old = [next(f for f in review.findings('KVTS', 'FIN-01') if f['input']['period'] == p)['facts'] for p in ('2026Q3', '2019A')]
    assert (now['line'], now['held'], now['expected'], now['difference']['amount']) == ('Всего активов', 518., 400., 118.)
    assert 'P/B' in now['touches'] and old['touches'] == []
    [twice] = [r for r in review.registry()['items'] if r['rule'] == 'FIN-28']
    assert twice['action'] == 'reload'
    facts = review.findings('BRBN', 'FIN-28')[0]['facts']
    assert facts['held'] is None and facts['expected'] is None and facts['difference'] is None


def test_the_record_of_a_rejection_says_who_when_and_why(catalog):
    record(gap('2025A'))
    review.reject(review.findings('BRBN', 'FIN-14')[0]['id'], 'owner@example.test', 'так и есть')
    [row] = review.rejected()
    assert row['by'] == 'owner@example.test' and row['reason'] == 'так и есть' and row['at'][:2] == '20'
