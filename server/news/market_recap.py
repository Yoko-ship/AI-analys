"""Copy-ready market recap from the exchange's dated auction quotes."""
import math
import re

from catalogue import market_store
from delisted import is_delisted_isin
from heatmap import day_change
from server.market.dates import _iso_trade_date
from server.settings import BOARD_DENYLIST


def _number(value, places=2):
    return f"{value:,.{places}f}".rstrip("0").rstrip(".").replace(",", " ").replace(".", ",")


def _percent(change):
    if abs(change) < 0.005:
        return "<0,01%" if change > 0 else ">−0,01%"
    return ("+" if change > 0 else "−") + _number(abs(change)) + "%"


def _mover_line(row, change, lang):
    ticker = row["ticker"]
    name = str(row.get("name") or "").strip()
    quoted = re.search(r'[<«"]([^>»"]+)[>»"]', name)
    label = quoted.group(1) if quoted else name
    identity = f"{label} ({ticker})" if label and label != ticker else ticker
    if row.get("share_type") == "preferred":
        identity += " · прив." if lang == "ru" else " · imtiyozli"
    quantity = row.get("quantity")
    if quantity and quantity > 0:
        unit = ("акция" if quantity == 1 else "шт.") if lang == "ru" else "dona"
        activity = f"{_number(quantity)} {unit}"
    else:
        unit = "сум" if lang == "ru" else "so‘m"
        activity = f"{_number(row['turnover'])} {unit}"
    return f"{identity}  {_percent(change)} · {activity}"


def market_recap(site_url, localized):
    day = market_store.latest_session_date()
    if not day:
        return None
    session = day.isoformat()
    moves = []
    for row in market_store.get_all_quotes().values():
        if (row.get("market") != "STK" or not row.get("ticker") or row["ticker"] in BOARD_DENYLIST
                or is_delisted_isin(row["isin"]) or _iso_trade_date(row.get("trade_date")) != session):
            continue
        if (row.get("turnover") or 0) <= 0 and (row.get("quantity") or 0) <= 0:
            continue
        last = row.get("close_price")
        base_day = _iso_trade_date(row.get("prev_close_date"))
        if not last or last <= 0 or (base_day and base_day >= session):
            continue
        pct = day_change(last, row.get("prev_close"))
        if pct is not None and math.isfinite(pct):
            moves.append((row, pct))
    if not moves:
        return None

    # Break equal moves by turnover, including exchange-limit ties whose float
    # representations differ in the last decimal place.
    def leaders(direction):
        group = [(row, pct) for row, pct in moves if direction * pct > 0]
        return sorted(group, key=lambda pair: (
            -round(direction * pair[1], 10), -(pair[0].get("turnover") or 0), pair[0]["ticker"],
        ))

    up, down = leaders(1), leaders(-1)
    flat = len(moves) - len(up) - len(down)
    idea = {"id": f"market-{session}", "published_at": session, "source": "UZStock",
            "url": f"{site_url}/market"}
    lead = " · ".join(f"{row['ticker']} {_percent(pct)}" for row, pct in up[:1] + down[:1])
    for lang in ("ru", "uz"):
        ru = lang == "ru"
        title = "Акции на Ташкентской бирже" if ru else "Toshkent birjasida aksiyalar"
        breadth = (f"Выросли: {len(up)} · Снизились: {len(down)} · Без изменений: {flat}"
                   if ru else f"Ko‘tarildi: {len(up)} · Pasaydi: {len(down)} · O‘zgarmadi: {flat}")
        heading = f"{lead}\n{title} · {session}" if lead else f"{title} · {session}"
        parts = [heading, breadth]
        for group, heading in ((up, "Лидеры роста" if ru else "Eng ko‘p ko‘tarilganlar"),
                               (down, "Лидеры снижения" if ru else "Eng ko‘p pasayganlar")):
            if group:
                parts.append("\n".join([heading, *[_mover_line(r, pct, lang) for r, pct in group[:3]]]))
        link = f"{site_url}{localized('/market', lang)}?utm_source=telegram&utm_medium=social&utm_campaign=market-{session}-{lang}"
        parts.append(("Все котировки" if ru else "Barcha kotirovkalar") + "\n" + link)
        idea[lang] = {"text": "\n\n".join(parts),
                      "reason": ("Изменение к предыдущему закрытию и объём торгов по каждой акции."
                                 if ru else "Har bir aksiya bo‘yicha oldingi yopilish narxiga nisbatan o‘zgarish va savdo hajmi.")}
    return idea
