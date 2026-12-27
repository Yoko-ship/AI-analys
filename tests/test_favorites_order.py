"""The favourites list keeps the reader's own order, and a removal can be undone.

Runs against a real local PostgreSQL (TEST_POSTGRES_URL), like the other account tests.
"""
import pytest
from fastapi.testclient import TestClient

from tests.test_postgres_accounts import pg_store  # noqa: F401  (fixture)


@pytest.fixture
def reader(pg_store, monkeypatch):  # noqa: F811
    import api
    import web_auth
    user, token = pg_store.accounts.register_user("order@example.test", "example-pass-123")
    other, _ = pg_store.accounts.register_user("other@example.test", "example-pass-123")
    monkeypatch.setattr(web_auth, "web_auth_store", pg_store)
    for ticker in ("AAA", "BBB", "CCC", "DDD"):
        pg_store.favorites.toggle_favorite(user.id, ticker, f"{ticker} company")
        pg_store.favorites.toggle_favorite(other.id, ticker)
    client = TestClient(api.app, headers={"Authorization": f"Bearer {token}"})
    return client, pg_store.favorites, user.id, other.id


def order(client):
    return [item["ticker"] for item in client.get("/api/favorites").json()["favorites"]]


def test_the_dragged_order_is_saved_in_one_request_and_only_for_its_owner(reader):
    client, favorites, _, other = reader
    before = [item["ticker"] for item in favorites.list_favorites(other)]
    assert order(client) == ["DDD", "CCC", "BBB", "AAA"]
    response = client.post("/api/favorites/order", json={"tickers": ["bbb", "DDD", "AAA", "CCC"]})
    assert response.status_code == 200, response.text
    assert [item["ticker"] for item in response.json()["favorites"]] == ["BBB", "DDD", "AAA", "CCC"]
    assert order(client) == ["BBB", "DDD", "AAA", "CCC"]
    assert [item["ticker"] for item in favorites.list_favorites(other)] == before


def test_a_list_from_an_older_page_neither_loses_nor_adds_a_favourite(reader):
    # Another tab added a share meanwhile, and removed one this page still shows.
    client, favorites, user, _ = reader
    favorites.toggle_favorite(user, "DDD")
    favorites.toggle_favorite(user, "NEW")
    client.post("/api/favorites/order", json={"tickers": ["AAA", "DDD", "BBB", "AAA"]})
    assert order(client) == ["AAA", "BBB", "NEW", "CCC"]
    # A share starred after the reader set an order opens the list, as it always did.
    favorites.toggle_favorite(user, "LAST")
    assert order(client)[0] == "LAST"


def test_an_undone_removal_returns_with_its_alert_settings_and_its_place(reader):
    client, _, _, _ = reader
    client.post("/api/favorites/order", json={"tickers": ["AAA", "BBB", "CCC", "DDD"]})
    client.patch("/api/favorites/BBB", json={"price_alert_enabled": True, "price_alert_above": 120.5, "news_alert_enabled": False})
    kept = next(item for item in client.get("/api/favorites").json()["favorites"] if item["ticker"] == "BBB")
    assert client.post("/api/favorites/toggle", json={"ticker": "BBB"}).json()["favorited"] is False
    settings = {key: kept[key] for key in ("price_alert_enabled", "price_alert_above", "price_alert_below",
                                           "news_alert_enabled", "report_alert_enabled", "pattern_alert_enabled")}
    response = client.put("/api/favorites/BBB", json={**settings, "company_name": kept["company_name"],
                                                      "order": ["AAA", "BBB", "CCC", "DDD"]})
    assert response.status_code == 200, response.text
    assert order(client) == ["AAA", "BBB", "CCC", "DDD"]
    back = next(item for item in client.get("/api/favorites").json()["favorites"] if item["ticker"] == "BBB")
    assert {key: back[key] for key in (*settings, "company_name")} == {**settings, "company_name": "BBB company"}


def test_a_price_alert_adds_the_share_to_favourites_and_keeps_what_is_there(reader):
    client, _, _, _ = reader
    response = client.put("/api/favorites/eee", json={"price_alert_enabled": True, "price_alert_below": 90, "company_name": "Eee"})
    assert response.status_code == 200, response.text
    assert response.json()["favorite"]["ticker"] == "EEE"
    client.put("/api/favorites/AAA", json={"news_alert_enabled": False})
    client.put("/api/favorites/AAA", json={"price_alert_enabled": True, "price_alert_above": 10})
    kept = next(item for item in client.get("/api/favorites").json()["favorites"] if item["ticker"] == "AAA")
    assert (kept["news_alert_enabled"], kept["price_alert_above"], kept["company_name"]) == (False, 10.0, "AAA company")


def test_bad_requests_change_nothing(reader):
    client, _, _, _ = reader
    before = order(client)
    assert client.post("/api/favorites/order", json={"tickers": []}).status_code == 422
    assert client.post("/api/favorites/order", json={"tickers": ["X" * 41]}).status_code == 422
    assert client.put("/api/favorites/%20", json={"price_alert_enabled": True}).status_code == 400
    assert client.put("/api/favorites/" + "X" * 41, json={"price_alert_enabled": True}).status_code in (400, 422)
    assert client.put("/api/favorites/AAA", json={"price_alert_above": -1}).status_code == 422
    assert order(client) == before
