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
    assert switches.every() == {'valuation': 'hidden', 'metrics': 'new', 'warnings': 'off', 'catalog': 'open'}
    switches.put('metrics', 'old')
    switches.put('valuation', 'shown')
    assert not switches.unified() and switches.valuation_shown()


def test_an_unknown_switch_or_value_is_refused(store):
    for name, value in (('metrics', 'both'), ('colour', 'red'), ('catalog', 'members'), ('warnings', 'some')):
        with pytest.raises(ValueError):
            switches.put(name, value)
    assert store == {}


def test_a_stored_value_nobody_offers_means_the_default(store):
    store['switch:metrics'] = 'sideways'
    assert switches.unified()


def test_a_switch_is_a_decision_every_cache_is_rebuilt_for():
    assert any(table == 'catalog_state' and 'switch:' in where for table, _, where in version._REVIEW_TABLES)


def test_the_pages_are_told_of_the_warnings(store):
    from server.terminal import routes
    assert routes.api_site_switches()['warnings'] is False
    assert routes.api_admin_switch('warnings', 'on')['switches']['warnings'] == 'on'
    assert routes.api_site_switches()['warnings'] is True


def test_the_catalogue_is_open_until_the_owner_closes_it(store):
    from server.terminal import routes
    assert routes.api_site_switches()['catalog'] == 'open'
    assert routes.api_admin_switch('catalog', 'admins')['switches']['catalog'] == 'admins'
    assert routes.api_site_switches()['catalog'] == 'admins'


def test_who_may_open_the_catalogue_drops_no_kept_answer(monkeypatch, tmp_path):
    """It changes no figure, unlike the other two (`version.reviews`)."""
    monkeypatch.setenv('CATALOG_DB_PATH', str(tmp_path / 'catalog.db'))
    before = version.reviews()
    switches.put('catalog', 'admins')
    assert switches.get('catalog') == 'admins' and version.reviews() == before
    switches.put('metrics', 'old')
    after_metrics = version.reviews()
    switches.put('valuation', 'shown')
    after_valuation = version.reviews()
    switches.put('warnings', 'on')
    assert len({before, after_metrics, after_valuation, version.reviews()}) == 4
