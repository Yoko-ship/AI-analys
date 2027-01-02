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

No collector reads this service yet. Choose what to load after the check has listed
the addresses on the live server.
