"""The owner's switches: hidden valuation and the way back to the old calculation."""
import pytest

from catalogue import switches, version


@pytest.fixture
def store(monkeypatch, tmp_path):
    import catalogue.storage as storage
    monkeypatch.setattr(storage, 'CATALOG_DB', tmp_path / 'catalog.db', raising=False)
    kept = {}
    monkeypatch.setattr('catalogue.filings.get_state', kept.get)
    monkeypatch.setattr('catalogue.filings.set_state', kept.__setitem__)
    return kept


def test_valuation_is_hidden_and_the_new_calculation_shown_until_moved(store):
    assert switches.every() == {'valuation': 'hidden', 'metrics': 'new'}
    switches.put('metrics', 'old')
    switches.put('valuation', 'shown')
    assert not switches.unified() and switches.valuation_shown()


def test_an_unknown_switch_or_value_is_refused(store):
    for name, value in (('metrics', 'both'), ('colour', 'red')):
        with pytest.raises(ValueError):
            switches.put(name, value)
    assert store == {}


def test_a_stored_value_nobody_offers_means_the_default(store):
    store['switch:metrics'] = 'sideways'
    assert switches.unified()


def test_a_switch_is_a_decision_every_cache_is_rebuilt_for():
    assert any(table == 'catalog_state' and 'switch:' in where for table, _, where in version._REVIEW_TABLES)
