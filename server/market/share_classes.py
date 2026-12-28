"""A company's share class as every page that sums the classes reads it."""
from __future__ import annotations

from server.market.dates import _iso_trade_date
from server.terminal.analytics import number


def class_row(ticker, security, listing, quotes):
    """One share class with its newest stored price, its registry count and
    the evidence whether it trades. Every page that sums a company's classes
    reads this row: the comparison built its own without that evidence, and
    an untraded preferred class (UZALP) left it no market value at all."""
    from server.market.board import _listing_to_stock
    listing = listing or {}
    row = {**security, **listing, "ticker": ticker}
    if listing:
        # The market board supplies the registry provenance and inactivity
        # evidence. Raw stored rows alone have neither, so an untraded
        # preferred class would incorrectly block the entire issuer's cap.
        row.update(_listing_to_stock(row))
    security_day = _iso_trade_date(security.get('last_trade_date'))
    listing_day = _iso_trade_date(row.get('last_trade_date'))
    if security_day and (not listing_day or security_day > listing_day) and number(security.get('last_price')) is not None:
        # An undated/older registry row is not evidence that a known
        # catalog trade never happened. Keep the newer price and date.
        row.update(last_price=security['last_price'], last_trade_date=security_day,
                   market_cap=security.get('market_cap'), market_cap_source=security.get('market_cap_source'))
    quote = (quotes or {}).get(str(row.get("isin") or "").upper()) or {}
    quote_day, row_day = _iso_trade_date(quote.get("trade_date")), _iso_trade_date(row.get("last_trade_date"))
    if quote_day and (not row_day or quote_day >= row_day) and number(quote.get("close_price")) is not None:
        row.update(last_price=quote["close_price"], last_trade_date=quote_day,
                   market_cap=quote.get('market_cap'), market_cap_source='openinfo_quote')
        if number(quote.get('shares_outstanding')) is not None and quote['shares_outstanding']>0:
            row['shares_outstanding']=quote['shares_outstanding']
    return row
