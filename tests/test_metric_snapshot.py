"""The «было / стало» file counts what the reader sees change."""
from scripts import metric_snapshot as s


def test_a_figure_of_an_old_report_is_still_on_the_page():
    marks = {'de': {'value': 0.24, 'status': 'old_report'}, 'pe': {'value': 9.0, 'status': 'report_error'}}
    assert s._on_screen({'de': None, 'marks': marks}, 'de') == (0.24, 'old_report')
    assert s._on_screen({'pe': None, 'marks': marks}, 'pe') == (None, 'report_error')
    assert s._on_screen({'pb': 1.2}, 'pb') == (1.2, None)


def test_the_market_may_change_for_an_old_report_alone():
    assert s.allowed('market', 'pb', '', 'old_report')
    assert not s.allowed('market', 'pb', '', 'report_error') and not s.allowed('market', 'pb', '')
    assert not s.allowed('catalog-industry', 'as', '2020', 'old_report')
