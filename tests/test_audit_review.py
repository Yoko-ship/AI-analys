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
