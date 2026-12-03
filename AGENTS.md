# Telegram worker on the Mac

In this project, “check Telegram” or “check the worker” refers to the local
UZStock Telegram watcher. macOS launches it through
`~/Library/LaunchAgents/com.uzstock.telegram-watcher.plist`.

- The installed worker, `watcher.py`, lives in
  `~/Library/Application Support/UZStock Telegram Watcher/`. To check its
  connection and current job, run `venv/bin/python mac_service.py status` from
  that directory. For a missed command, also check the `paused` field in
  `watcher-state.json` and the sender of the Telegram message.
- The editable worker and its tests live in `~/Downloads/UZStock-Mac-Watcher-fixed/`.
  Run `.venv/bin/python -m pytest -q` there. The worker uses its own application
  checkout at `~/.local/share/uzstock-watcher/checkout/` for product tasks.
- In the default command mode, the approved contact sends `/task` in the
  product chat. The owner sends `/start` or `/stop` in Telegram Saved Messages.

# Verify missing or incorrect data on Openinfo.uz

Whenever a user reports missing, stale, or incorrect UZStock data, check
Openinfo.uz directly before diagnosing the issue, changing a value, or replying
with a conclusion. This applies to requests from the owner and from Telegram,
including screenshots and follow-ups.

Match the issuer, security or share class, field, units, and date or reporting
period. For prices, changes, and trade dates, check the exact ISIN in Openinfo's
trade history or daily closes. For financial figures, check the original filing
and line item. For a calculated figure, verify its source inputs and reproduce
the calculation. Compare the result with what UZStock displays.

State what Openinfo reports, the source date or reporting period, and what the
comparison establishes. Identify the record so the user can verify it. If the
lookup fails or the available records cover only part of the request, state
what remains unverified. An unavailable or incomplete source cannot establish
a zero value or the absence of a trade or filing.

# Deployment target

This project is deployed to the `uzstock.uz` server, not Railway.

The SSH connection details are private and live only in the local, git-ignored
`.env` file (see `.env.example`):

- `DEPLOY_SSH_HOST`
- `DEPLOY_SSH_PORT`
- `DEPLOY_SSH_USER`

Never write the host address, port, user, passwords or keys into tracked files.

Before a production deployment, inspect the active application directory and
service manager on this host. Do not use Railway deployment or recovery tools.

Application pushes to `API` start the production release without a pull request.
GitHub Actions builds one image and runs the focused Chromium UI checks against
that image's frontend assets before deploying it. The server pulls the image by
its immutable GHCR digest. Do not add a second server-side build. The image
revision and server checkout must match the released commit. Registry
credentials are short-lived and removed after the pull.

Compare changes with the revision of the running image, not merely the previous
push: an earlier failed application release may still need deployment. Tests,
documentation, and CI testing-rule changes alone do not restart production.
Manual workflow runs force a release, including operational backfill requests.

Keep Docker base-image digests pinned and update them deliberately for maintenance.
When updating Playwright, match the release browser container to `package-lock.json`.

# Tests first

Write the test before the code. For a bug, first add a test that reproduces it
with the real case (the ticker, filing or value that went wrong) and run it to
see it fail; for a feature, first write a test that states the expected
behaviour. Only then change the code, and finish when that test and the full
suite (`.venv/bin/python -m pytest -q`) pass.

A test that never failed proves nothing: if the fix is already in place, check
the test against the unfixed code before relying on it.

Before adding a test, look for existing coverage of the same behavior and extend
it where appropriate. Keep distinct real regressions and boundary cases, but do
not copy the same inputs and assertions into another module. For mocked I/O,
simulate pacing and retry clocks instead of sleeping in real time, and assert
the requested delays. Run targeted development checks before a full suite when
tests are part of the task.

# Browser checks during feature implementation

Run browser tests for the feature being implemented before declaring it done,
not automatically on push or pull request. For a UI feature or bug, first add
or update the relevant Playwright regression and observe it fail against the
unimplemented or unfixed behavior. After the change, build the current frontend
and run the relevant spec files:

```sh
npm run build
npm run test:e2e -- e2e/<feature>.spec.js
```

Replace the placeholder with actual spec paths; pass multiple paths when shared
components affect more than one feature. Rebuild before each browser check after
changing frontend code, because Playwright tests the built app. Install Chromium
with `npx playwright install chromium` once if it is missing (on Linux, use
`npx playwright install --with-deps chromium` for its system dependencies).

Report which feature specs ran and their results when finishing the work. The
full browser suite remains available manually with `npm run test:e2e` after a
build. Only the focused release browser specs run as a deployment gate.

# Fix the cause, not the case

When fixing something, fix the general cause so the same kind of problem cannot
come back, not just the one instance that was reported. Ask why the case slipped
through and change the rule, check or data flow that let it through, so that
every future case of the same shape is handled too. Avoid hardcoding the
reported ticker, filing, source or value as a special case. Where the fix rests
on a threshold or heuristic, check it against real data, both the cases it
should catch and the ones it must not, and cover both with tests.
