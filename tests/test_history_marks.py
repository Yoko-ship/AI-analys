"""A company's own past years are held to the marks of ТЗ §5: UTHK had negative
equity in 2023 (D/E −30.89 read as its best year) and hardly any in 2024 (ROE 374)."""
import pytest

from server.catalog import issuer_compare as cmp, issuer_model as m

YEARS = ['2022', '2023', '2024', '2025']
#                      2022 is sound, 2023 below zero, 2024 just above it
EQUITY, ASSETS, PROFIT = [40.0, -3.3, 11.0, 30.0], [100.0] * 4, [8.0, 4.0, 14.4, 17.6]


def uthk(unified=True, equity=EQUITY):
    co = m.issuer('UTHK', 'industry', YEARS, {'F1:400': ASSETS, 'F1:480': equity, 'F1:770': [a - e for a, e in zip(ASSETS, equity)],
                                              'F2:010': [300.0] * 4, 'F2:270': PROFIT})
    co.twelve = {'metrics': {}, 'base': {'end': '2025-12-31'}} if unified else None
    return co


def test_a_past_years_debt_to_equity_stays_as_it_was():
    """ТЗ «Как не сломать»: debt to equity and every column of 2020-2025 do not change."""
    co = uthk()
    i = co.grid['index']['2023']
    assert co.g('F1480', i) < 0 and m.history(co)[i]['de'] == pytest.approx(co.g('F1770', i) / co.g('F1480', i))


def test_a_percentage_past_300_is_neither_a_usual_level_nor_a_rank():
    co = uthk()
    i = co.grid['index']['2024']
    raw = m.history(co)[i]['roe']
    assert raw == pytest.approx(14.4 / 3.85 * 100)
    assert cmp.judged_history(co)[i]['roe'] is None and cmp.judged_history(co)[i]['roa'] == pytest.approx(14.4)
    me = cmp._counted(co, m.history(co)[i], i, None)
    assert me['roe'] is None and me['marks']['roe']['status'] == 'incomparable' and me['marks']['roe']['computed'] == raw
    assert m.history(co)[i]['roe'] == raw, 'the shared history is not edited'


def test_sound_years_and_the_old_calculation_are_left_alone():
    sound = uthk(equity=[40.0, 41.0, 42.0, 43.0])
    assert cmp.judged_history(sound) == m.history(sound)
    assert cmp._counted(sound, m.history(sound)[-2], sound.grid['n'] - 2, None) is m.history(sound)[-2]
    assert cmp.judged_history(uthk(unified=False))[uthk().grid['index']['2024']]['roe'] > 300
