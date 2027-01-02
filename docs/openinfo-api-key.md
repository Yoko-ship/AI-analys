# The Openinfo API key

`reports-api-v2.openinfo.uz` is Openinfo's keyed service. The key is private. It
belongs only in the server's settings as `OPENINFO_API_KEY`, never in code, tests,
documents or messages. Restart the services after adding it.

- `collectors/openinfo/reports_api.py` is the only client. It sends the key as
  `X-API-Key` to that exact https host, checks the certificate, and does not follow
  redirects.
- 401 and 403 from this host describe the key. They do not pause the collectors,
  which use the keyless `new-api.openinfo.uz`. 429 still does.
- `python openinfo_probe.py` and `GET /api/admin/source` (`probe.reports_api`)
  report whether the key is configured, whether it is accepted, and which addresses
  the service describes. `accepted: yes` means one address refused a request
  without the key and answered with it; anything less is `unknown`. No admin screen
  shows this answer yet.

## What reads it

`collectors/openinfo/official.py`. Without a key, or when this service fails, every
reader below uses the keyless service as before.

| Data | Order | Why |
|---|---|---|
| New reports (`reports_watch.recent_filings`) | keyed, then keyless | Filters by publication date; also lists audit opinions |
| Meeting notices (`meetings.fetch_calendar`) | keyed, then keyless | Same 420 notices over 200 days on 2027-01-02 |
| Material facts, list | keyless, then keyed | Only the keyless list has the fact's general number; the keyed one needs a request per type (~56) |
| Material facts, contents | keyless, then keyed | The keyless one serves procurement decisions (№46) without contents |

Add it to `/root/uzstock/app/.env` only. Each worker run copies that file to `worker.env`; the web app reads it when its container is recreated, which a release does.

Known limits of the keyed service, checked 2027-01-02:

- An empty list still names a next page. Stop by `count`, not by `next`.
- Reports carry no figures, only file names. Workbooks are at `https://openinfo.uz/media/`.
- Fact 37 sends the share type and the buyback reason as codes; they are left out.
- Some old facts answer 404 (`16/286`, `16/11386`, `27/1293`).
- `/v1/market/*` answers 403 until Openinfo enables market data for the key.
- A pause after repeated 403/429 from the keyless host stops this host too.
