"""Statements cannot be read or revalidated after the reader signs out."""
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

import api
from conftest import sign_in
from server.company import financials


@pytest.mark.parametrize("prefix", ["/api", "/api/v2"])
@pytest.mark.parametrize("resource", ["financials", "financials/passport?period=2025&field=net_profit"])
def test_financial_responses_require_authentication_after_logout(monkeypatch, prefix, resource):
    async def payload(*args):
        return {"ticker": "TEST", "period": "2025", "value": 120}

    monkeypatch.setattr(financials, "financial_series", payload)
    monkeypatch.setattr(financials, "financial_passport", payload)
    path = f"{prefix}/company/TEST/{resource}"
    client = TestClient(api.app)
    anonymous = client.get(path)
    assert anonymous.status_code == 401
    with monkeypatch.context() as signed_in:
        sign_in(signed_in, SimpleNamespace(id=1))
        response = client.get(path)
        assert response.status_code == 200
        assert response.json()["value"] == 120
        assert 'no-store' in response.headers['cache-control']
    logged_out = client.get(path)
    assert logged_out.status_code == 401
    if resource == "financials":
        assert client.get(path, headers={"If-None-Match": response.headers["etag"]}).status_code == 401


def test_deliberately_public_configuration_remains_cacheable():
    client = TestClient(api.app)
    response = client.get("/api/config")
    assert response.status_code == 200
    assert "public" in response.headers["cache-control"]
    assert client.get("/api/config", headers={"If-None-Match": response.headers["etag"]}).status_code == 304
