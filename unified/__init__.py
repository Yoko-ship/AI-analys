"""One calculation of every indicator for every page (ТЗ «единый расчёт», 26.12.2026).

`periods` chooses the twelve months and says when a report is old, `metrics`
turns them into indicators, `status` says how a value may be shown, `checks`
are the auditor's rules over the result. Pure: rows in, rows out. Reading and
keeping live in `server.metrics`.
"""
