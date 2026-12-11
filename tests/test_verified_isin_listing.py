"""A share whose OpenInfo card lists no security still gets its verified exchange ISIN.

ABKZ (Andijon biokimyo zavodi, OpenInfo org 78): the card's info_rfb carries
no isin_codes, the securities catalog held no ISIN and the STK screener omits
it, so the listing row was stored with no ISIN, no price and no trade date,
while uzse.uz shows UZ7047650005 last traded on 20.05.2025 at 6 100. The pair
is verified in company_catalog.VERIFIED_SECURITY_ISSUERS.
"""
from __future__ import annotations

import pytest

import listings_collector as lc


class _Response:
    def __init__(self, payload):
        self._payload = payload

    def raise_for_status(self) -> None:
        return None

    def json(self):
        return self._payload


class _Session:
    def get(self, *_args, **_kwargs):
        # An issuer card that names the company but lists no exchange security.
        return _Response({"full_name_text": '"Andijon biokimyo zavodi" aksiyadorlik jamiyati',
                          "info_rfb": {"isin_codes": []}})


def _collect(monkeypatch, ticker):
    monkeypatch.setattr(lc, "_make_session", _Session)
    monkeypatch.setattr(lc, "_org_ids", lambda: {ticker: "78"})
    monkeypatch.setattr(lc, "_known_equities", lambda: {})
    monkeypatch.setattr(lc, "_uzse_screener_isins", lambda _session: {})
    monkeypatch.setattr(lc, "_last_conclusion", lambda *_args, **_kwargs: None)
    monkeypatch.setattr(lc, "_uzse_share_count", lambda *_args, **_kwargs: None)
    monkeypatch.setattr(lc, "_uzse_equity", lambda _session, isin: {
        "shares": 5_905_427, "price": 6_100, "date": "20.05.2025", "nominal": 4_076,
    } if isin == "UZ7047650005" else None)
    monkeypatch.setattr(lc, "_filed_charters", lambda *_args, **_kwargs: [], raising=False)
    rows = lc.collect_listing_rows()
    return next(row for row in rows if row["ticker"] == ticker)


def test_a_verified_isin_reaches_a_listing_row_whose_card_lists_no_security(monkeypatch) -> None:
    row = _collect(monkeypatch, "ABKZ")
    assert row["isin"] == "UZ7047650005"
    assert row["last_price"] == 6_100
    assert row["last_trade_date"] == "2025-05-20"
    assert row["shares_outstanding"] == 5_905_427


def test_an_unverified_ticker_with_an_empty_card_still_has_no_isin(monkeypatch) -> None:
    row = _collect(monkeypatch, "ZZQX")
    assert row["isin"] is None and row["last_price"] is None and row["last_trade_date"] is None


@pytest.mark.parametrize(("ticker", "isin"), [("ABKZ", "UZ7047650005"), ("BIOK", "UZ7025870005"),
                                              ("OTNGK", "UZ7010190005")])
def test_the_verified_isin_is_the_single_pair_for_that_ticker(ticker, isin) -> None:
    assert lc._verified_isin(ticker) == isin
    assert lc._verified_isin("ZZQX") is None
