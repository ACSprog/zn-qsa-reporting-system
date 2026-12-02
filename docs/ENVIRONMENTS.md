# Test and live environments

The system runs as two completely separate copies. They share the code, nothing else.

| | TEST | LIVE |
|---|---|---|
| Purpose | Trying changes, training, UAT | Real safety reports |
| Firebase project | `zn-qsa-reporting-system-test` | Created at go-live by `zambiaiarwaysltd@gmail.com` |
| Address | https://zn-qsa-reporting-system-test.web.app | https://qsareport.zambia-airways.com |
| Settings file (on your PC only) | `.env.test` | `.env.live` |
| `.firebaserc` alias | `test` | `live` |
| Database, users, audit log | Its own | Its own, starts empty |
| Power Automate flows and token | Test flows, test Excel | Live flows, live Excel, a **new** token |
| Look | Orange "TEST SYSTEM" strip on every page; authenticator entry "Zambia Airways QSA (Test)" | No strip; authenticator entry "Zambia Airways QSA" |

Because the databases are separate, nothing done on TEST (cases, users, audit entries) can
appear on LIVE.

## One-time setup on your PC

```bash
cp .env.test.example .env.test      # then paste the TEST values (your current .env.local)
cp .env.live.example .env.live      # fill in at go-live with the LIVE values
```

Put the live project ID in `.firebaserc` under `"live"` when the live project exists.
The settings files are ignored by git and must never be committed.

## Publishing (manual)

```bash
git checkout main && git pull
npm install
npm run deploy:test        # publish to TEST
npm run deploy:live        # publish to LIVE (after it has been checked on TEST)
```

`scripts/deploy.mjs` refuses to publish when anything looks wrong:

- the settings file is missing, is for the other environment, or points at a different Firebase
  project than `.firebaserc`;
- LIVE would reuse a TEST flow URL or token;
- the type check or automated tests fail;
- the built site does not contain the intended project, or mentions the other one;
- LIVE only: you are not on a clean, committed `main`, or you don't type `DEPLOY LIVE`.

It always publishes the database rules and the site together, because the audit trail and the
evidence checks need both.

## Rule of thumb

Every change goes to TEST first, is checked there, then goes to LIVE unchanged (same commit).
