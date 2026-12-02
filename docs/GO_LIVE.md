# Go-live runbook: qsareport.zambia-airways.com

Follow in order. Tick each step; keep this page with the UAT sign-off.

## A. Before go-live day (on TEST)

- [ ] Latest `main` deployed to TEST with `npm run deploy:test`
- [ ] UAT: QSA staff submit and handle cases of each type end to end (Open, Confidential,
      Anonymous; with photos and a PDF), including review, move, archive, Excel sync, audit pack
- [ ] Power Automate (TEST): QSA receives one alert per case; the reporter receives one case-number
      e-mail; Excel gets one row per case (Get a row → Add a row "Run after: has failed")
- [ ] Microsoft licence confirmed for the premium "When an HTTP request is received" trigger
- [ ] UAT sign-off recorded (name, date)

## B. Create the LIVE Firebase project (owner: zambiaiarwaysltd@gmail.com)

1. Sign in to https://console.firebase.google.com as `zambiaiarwaysltd@gmail.com`; **Add project**
   (no Google Analytics needed). Stay on the free **Spark** plan.
2. Add a **Web app**; copy its config values into `.env.live` (from `.env.live.example`).
3. Put the project ID into `.firebaserc` under `"live"`, commit and push it (no secrets in it).
4. On your PC: `firebase login` with the owner account, then
   ```bash
   npm run setup:firebase -- --project <live-project-id> --email <first super admin> --password <temporary> --enable-2fa --action-url https://qsareport.zambia-airways.com
   ```
   Database location `africa-south1` (cannot be changed later).

## C. Domain

1. Firebase console (LIVE) → **Hosting** → **Add custom domain** → `qsareport.zambia-airways.com`.
2. Give the DNS records Firebase shows (TXT + A, or CNAME) to the team that manages
   **zambia-airways.com**. Wait until Firebase shows **Connected** and the certificate is issued.
3. **Authentication → Settings → Authorized domains**: add `qsareport.zambia-airways.com`.

## D. Power Automate (LIVE)

1. Copy the TEST flows to new LIVE flows (or export / import), pointing at the **live** Excel
   workbook and mailboxes.
2. Create a **new** token (never reuse the TEST one) and set it in the flows' token condition.
3. Paste the e-mail templates from `docs/email-templates/` (they link to the site via `siteUrl`,
   so no address changes are needed).
4. Put the LIVE flow URLs and token in `.env.live`. The deploy script refuses TEST values.

## E. Security (recommended)

- [ ] App Check with reCAPTCHA v3 for the live domain (docs/SECURITY.md section 4); enforce after
      a few days of metrics
- [ ] GitHub repository switched to **private**
- [ ] Firebase project owners kept to the minimum (Owner role only for named people)

## F. Deploy

```bash
git checkout main && git pull && npm install
npm run deploy:live
```

Type `DEPLOY LIVE` when asked. The script checks settings, runs tests, builds, verifies the
build targets the live project and publishes rules + site together.

## G. Smoke test on LIVE (10 minutes)

- [ ] https://qsareport.zambia-airways.com opens with a padlock and **no orange TEST strip**
- [ ] Submit one Anonymous hazard with a photo → case number shown; QSA alert arrives once
- [ ] CMS `/admin`: sign in with 2FA (authenticator entry "Zambia Airways QSA", without "(Test)")
- [ ] Open the case, save a review → "Saved ✓"; Case history shows it; Audit Log lists it
- [ ] Permanently delete the smoke-test case (Super Admin) with reason "Go-live smoke test"
- [ ] Audit Log → **Record review of this period**: "System go-live, audit trail started"

## H. After go-live

- Weekly: `npm run backup -- --project live` (docs/BACKUP_AND_RESTORE.md)
- Monthly: Audit Log review sign-off; Firestore usage check (free 1 GiB storage, 50k reads/day)
- Every change: TEST first, then the same commit to LIVE
