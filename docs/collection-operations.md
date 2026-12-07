# Collector operations

Open **Admin → System → Collectors** (`/admin/streams`).

Each collector shows its latest observed attempt, result, next scheduled run,
publication receipts and any scheduling problem. Open **Details** for the failed
stage, sanitized journal excerpt, earlier runs and exact server commands.
The data freshness table is separate: an old data row does not prove a failed run.

## Run a collector by hand

Sign in as an administrator and press **Run now**.
The request first appears as **Queued**, then **Start accepted**; completion is
reported separately. The server checks for requests about every 30 seconds.
Refreshing this page or clicking twice does not submit a duplicate active request.

Alternatively, in an authenticated shell on the existing production server:

```sh
sudo systemctl start --no-block uzstock-quotes-catchup.service
sudo systemctl status uzstock-quotes-catchup.service --no-pager
sudo journalctl --no-pager -n 200 _SYSTEMD_UNIT=uzstock-quotes-catchup.service + UNIT=uzstock-quotes-catchup.service + SYSLOG_IDENTIFIER=uzstock-quotes-catchup
```

Use the commands in that collector's Details for another service. These run the
same job and options as its scheduled run. They do not perform an arbitrary
historical backfill or bypass source rate limits.

The allowlist contains 10 jobs: full financial collection, quotes,
intraday bars, filings, bank history, financial document ingestion, bank FX,
Central Bank publications, corporate disclosures and news.

The single **Quotes** job runs at 09:30 daily and at 16:10, 18:00, 21:30 and
23:30 Monday–Saturday (Tashkent time). It keeps the existing
`uzstock-quotes-catchup` service name. The former `quotes-1610` and `quotes-2130`
timers are retired; their observed history remains available in this job's
Details. Existing queued requests use the single worker sequentially. Old API
job identifiers remain aliases, so saved API requests use the same worker.

Each Quotes run also banks **off-listing («Вне листинга», market SMS)**
sessions from openinfo (`collectors/openinfo/otc.py`): the OTC screener's day,
plus today and the last four days rebuilt from the OTC trade feed. They land in
`catalog_otc_sessions` only, never in the listed quotes, and are shown to
administrators on the market board's «Вне листинга» tab (`/api/market/otc`).
`--no-otc` skips the step; `--otc-only` runs only it. History is a one-off
`--backfill-otc YYYY-MM-DD` (CI input `backfill_otc_since`; the feed goes back
to 2016). A day whose trades cannot be read completely is skipped and listed,
never banked short; run the backfill again to retry it.

Financial collection reuses the history loader's completed periods only while
the report sources, parser version and saved financial values all still match.
New or changed filings, partial parses and lost data remain eligible. The full
collector continues publishing saved rows, including retries of failed uploads.
Bank history skips verified issuers only after a successful prior publication;
otherwise its existing repair rotation remains in place. Catalog discovery and
document processing continue independently.

To force a particular bank's repair, run this inside the deployed application
environment (with the usual data volume and credentials):

```sh
python collector_financials.py --bank-history-only --bank-history-ticker HMKB
```

This bypasses reuse and the weekly rotation. The scheduled service and **Run now**
use the due-only repair mode; a no-change receipt explains when nothing is due.

## Read the result

The card explains the recorded cause, what is known about saved data, and the
next action in the selected interface language. Details name affected tables,
months, companies and report periods. **Technical details** contains the raw
message, logs and server commands. An exit code alone never establishes a cause:
when the retained evidence is insufficient, the card says so explicitly.

Existing history is explained on read, without rerunning collectors. Recognized
legacy result records (CBU monthly summaries and acknowledged publication logs)
can establish partial success; ordinary log messages cannot. Missing tables are
reported as not found, not as proof the publisher has never released them.
CBU runs now record each saved dataset and failed source separately, retaining
the detailed format-validation error for the next investigation.

- **Completed** means the process exited successfully. Check **Publication**:
  acknowledged writes can include existing, unchanged records.
- **No change** requires an explicit source/collector receipt saying why nothing
  needed publication, such as an already published trading session.
- **Partial / Failed** includes recorded source or publication errors. Service
  timeouts, memory limits and signals are reported even if Python never logged an error.
- **Not observed / No confirmed write** means evidence is missing. Do not infer
  that updates arrived.
- **Start unconfirmed** means dispatch may have reached systemd but its confirmation
  was lost. Inspect the service and journal before clearing the request. Clearing
  does not stop a service. An uncertain start is never automatically repeated.
- An offline monitor disables Run now. Disabled/inactive timers and an observed
  missed schedule appear independently of the last process result.

Queued requests expire after 15 minutes. The database retains the last 50 observed
invocations per service (the panel initially lists 10) and 90 days of finished manual
requests. Logs are bounded excerpts; use journalctl for the complete retained log.
Earlier observed publication failures survive subsequent journal-tail updates.
History starts with deployment/observation, not retroactively for every past run.

## Management disclosures for every company

The **Corporate disclosures** job also discovers Openinfo form 8 history for every
issuer in the company and market-security catalogs, independently of the recent news feed.
Market-only securities use the existing exact ticker/ISIN issuer index; there is
also an exact, unambiguous company-name match within the market directory to
reuse a known issuer for another share class. There is no fuzzy name matching,
and an otherwise unresolved security can match an exact registered company name
in the Openinfo index. Company-page reads do not contact Openinfo. Ordinary
and preferred shares share one issuer check. It runs at most once per issuer per
day, processes 100 issuers per invocation, and rechecks cached documents after
seven days. New filings are discovered on each eligible run. The latest complete
executive roster and subsequent changes are kept separately from supervisory and
audit bodies. The decision-making body alone does not identify the affected body.

Use **Run now** for **Corporate disclosures** to process eligible issuers. To
bypass the daily check for an immediate retry, with the normal application
environment and catalog data mounted, run these commands:

```sh
python -m governance_collection --ticker HMKB --force
python -m governance_collection --force
```

`--force` bypasses the daily schedule, while preserving the document cache so a
bounded archive scan can resume immediately. `--max-documents 100` raises the
default 30 new-document budget per issuer. It does not bypass source pacing,
retries or the circuit breaker. To run the full scheduled job:

```sh
python corporate_event_backfill.py --limit 40 --days 120
```

For an operational release from GitHub Actions, manually run **CI** on the **API**
branch with **backfill_governance** enabled. The collection starts only after the
tested image is deployed and its revision matches the server checkout. A release
commit containing `[backfill-governance]` requests the same post-release collection.

Each issuer emits a JSON receipt with tickers, `checked_at`, `last_success_at`,
`state`, `reason`, and imported/examined counts. A failed receipt adds `stage`
(`listing` or `detail`). The persisted receipt is exposed in
`GET /api/company/{ticker}/shareholders` under `management.collection`; archived
people are retained if an update fails. Source failures cause a nonzero job exit.

| Reason | Meaning / action |
| --- | --- |
| `EXECUTIVE_ROSTER_FOUND` | A dated executive roster was found; newer changes are also retained. |
| `NO_FORM8_DISCLOSURES` | Openinfo returned no form 8 disclosures for this issuer. |
| `NO_EXECUTIVE_ROSTER` | Available history was checked, but contains no identifiable full executive roster; another disclosed body or partial changes may still be shown. |
| `MISSING_ISSUER_ID` | Match the catalog company to the correct Openinfo issuer before collecting. |
| `NOT_COLLECTED` | This issuer has not yet been checked by the new collector. |
| `ARCHIVE_LIMIT_REACHED` | The bounded scan is partial; rerun to resume cached history or raise `--max-documents`. |
| `HTTP_<status>`, `TIMEOUT`, `CONNECTION_ERROR` | The source request failed; inspect the stage and rerun after service recovery. |
| `SOURCE_PAUSED` | The shared Openinfo circuit breaker is open; remaining issuers wait for the next run. |
| `ISSUER_MISMATCH`, `WRONG_DISCLOSURE_TYPE`, `DISCLOSURE_ID_MISMATCH` | Source identity did not match the requested company/form/document; no unverified document is published. |
| `INVALID_SOURCE_RESPONSE`, `PAGINATION_STALLED` | Unexpected source structure or repeated pagination; inspect the source response before changing the parser. |

The result also lists `missing_identity` tickers, remaining issuers, failures and
partial scans. A successful process does not imply every company published a
roster. Dates and source links on the company page describe the underlying
disclosure, not a guarantee that the roster is current today.

## Deployment and recovery

The existing CI release installs `uzstock-collection-monitor.service` and its
30-second timer on the same production host. It uses standard-library Python,
the existing ignored application environment file and the loopback API. The web
container receives no Docker socket or general command-execution capability.
The host service explicitly uses `--api-url http://127.0.0.1:8001`: port 8000 is
inside the container. Deployment tests check this address against Docker's host
port mapping, and each release starts the monitor and requires a new persisted
report from every collector before reporting success.
For an explicit end-to-end dispatch check, manually run CI on API with
`verify_collection_run` enabled (or use `[verify-collections]` in a release commit).
It queues exactly one bank FX collection, waits up to ten minutes for the monitor
to dispatch it and record its completion, and requires a publication receipt.
The server records this request with actor ID 0. Browser requests record the
signed-in administrator’s ID. Ordinary releases only
check monitoring and do not submit an extra collection.
CI still builds and tests one image, publishes it by digest and uses the matching
server checkout; no second server build is introduced.

The host keeps a private, fsynced dispatch outbox in
`/var/lib/uzstock-collections`. Replaying an outbox entry only acknowledges the
existing dispatch; it never executes it again. API requests and observations are
durable in the catalog database. Machine observation endpoints use the existing
administrator push secret. Browser mutations require a signed-in administrator.

If monitoring is offline, inspect its own service before restarting it:

```sh
sudo systemctl status uzstock-collection-monitor.service uzstock-collection-monitor.timer --no-pager
sudo journalctl -u uzstock-collection-monitor.service -n 100 --no-pager
sudo systemctl start uzstock-collection-monitor.service
sudo systemctl enable --now uzstock-collection-monitor.timer
```

Do not copy connection details or credentials into tracked configuration or logs.
No external email/Telegram notification is enabled by this feature.
