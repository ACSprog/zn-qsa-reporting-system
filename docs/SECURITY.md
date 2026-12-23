# Security overview

How the Zambia Airways QSA Safety Reporting System is protected, mapped to ISO/IEC 27001:2022
Annex A where it helps an auditor. The audit trail is described separately in
[AUDIT_TRAIL.md](AUDIT_TRAIL.md).

## 1. Architecture and trust boundaries

| Part | Runs where | Trusted? |
|---|---|---|
| Website (React) | Reporter's / staff member's browser | **No.** Everything it sends is checked again by the database rules |
| Firestore security rules (`firestore.rules`) | Google Cloud | **Yes.** The real access control |
| Firebase Authentication (+ TOTP 2FA) | Google Cloud | Yes |
| Power Automate flows (e-mail, Excel) | Microsoft 365 | Yes, protected by a shared token |
| Firebase Hosting (static files + security headers) | Google Cloud | Yes |

There is no server code: on the free Spark plan nothing runs server-side except Google's own
services, which keeps the attack surface small.

## 2. Controls

| Area | Control | ISO 27001 |
|---|---|---|
| Access | 4 levels (Viewer, Officer, Manager, Super Admin) enforced by the database rules; Super Admin changes need the other Super Admin's confirmation (two-person rule) | A.5.15, A.5.18, A.8.2, A.8.3 |
| Authentication | Password policy, authenticator-app 2FA (per person or for everyone), lock after 5 wrong passwords (unlocked by a Manager's password reset), 15-minute idle and 8-hour maximum session, sessions over 12 h refused by the rules | A.5.17, A.8.5 |
| Confidential reporting | Reporter identity stored apart from the report, readable only by Managers; never attached to an anonymous or existing case (rules); never in exports to auditors, audit packs or the audit log | A.5.34, ICAO Annex 19 |
| Malware | Photos and PDF pages converted to clean JPEG pictures in the browser (PDF.js, no scripts); only JPEG data with a real JPEG signature accepted by the rules; evidence only in the same save as its new report; older PDFs flagged in the CMS | A.8.7 |
| Logging | Append-only audit trail; case changes can't skip it (rules); review sign-off | A.8.15, A.8.16, A.8.17 |
| Web security headers | Content Security Policy (scripts from the site only), HSTS, `frame-ancestors 'none'` / X-Frame-Options DENY, nosniff, Referrer-Policy, Permissions-Policy, Cross-Origin-Opener-Policy | A.8.23, A.8.26 |
| Output safety | All text escaped by React; audit packs HTML-escaped; CSV exports neutralise `= + - @` (formula injection) | A.8.28 |
| Abuse of the public form | Size limits in the rules; optional App Check (reCAPTCHA v3), see section 4 | A.8.6, A.8.20 |
| Secrets | No secrets in the code or its history (gitleaks in CI); settings files never committed; the Firebase web key is public by design and protected by the rules | A.8.4, A.8.24 |
| Environments | TEST and LIVE fully separate; guarded deploy script refuses mixed settings | A.8.31, A.8.32 |
| Backups | Manual backup / restore scripts; restore can't cross projects | A.8.13 |
| Secure development | CI on every change: dependency audit, type check, unit tests, rules tests on the emulator, browser end-to-end and CSP tests, secret scan, CodeQL; Dependabot weekly | A.8.25, A.8.28, A.8.29 |

## 3. DevSecOps pipeline (`.github/workflows`)

| Check | Tool | Blocks the change if |
|---|---|---|
| Dependency vulnerabilities | `npm audit --audit-level=high` | any high or critical advisory |
| Types | TypeScript | any type error |
| Unit tests (50) | Vitest | any failure |
| Security-rules tests (34) | Firestore emulator + `@firebase/rules-unit-testing` | any rule allows / refuses the wrong thing |
| End-to-end | Chrome via Playwright | the report → CMS → audit journey breaks |
| Security headers | Built site served with the Firebase headers | any Content Security Policy violation |
| Secrets | gitleaks over the full git history | any secret found |
| SAST | GitHub CodeQL (`security-extended`), weekly and per change | (findings appear under Security → Code scanning) |
| New dependencies | GitHub dependency review (public repository) | a new dependency with a high advisory |

Deployment is **not** automated: `npm run deploy:test` / `deploy:live` re-runs the type check and
tests locally, then publishes rules and site together (see [ENVIRONMENTS.md](ENVIRONMENTS.md)).

## 4. Recommended before go-live: App Check

App Check makes Firebase accept requests only from the real website, which stops scripts from
flooding the public form (the free daily write quota is 20,000). It is free with reCAPTCHA v3.

1. Create a reCAPTCHA **v3** key at https://www.google.com/recaptcha/admin for
   `qsareporting.zambia-airways.com` (and a separate one for the test site).
2. Firebase console → **App Check** → register the web app with the reCAPTCHA v3 *secret* key.
3. Put the *site* key in `.env.live` as `VITE_RECAPTCHA_SITE_KEY` and deploy.
4. Watch **App Check → Metrics** for a few days; when almost all requests are "verified",
   press **Enforce** for Cloud Firestore and Authentication.

## 5. Accepted risks (declare to the auditor)

| Risk | Why accepted / mitigation |
|---|---|
| Anyone who knows a CMS user's e-mail can lock that account with 5 wrong passwords | Requested behaviour (lock until a Manager resets). App Check limits scripted attempts; Managers can unlock immediately |
| Anyone can create a Firebase login (needed because the CMS creates logins from the browser) | A login alone gives no access: every CMS permission needs an `admins` record created by a Manager |
| No IP addresses in the audit log | No server on the free plan; device is recorded instead |
| Project owners can bypass the rules from the Google console | Keep owners to a minimum; Google keeps its own Admin Activity log |
| Google Fonts are loaded from Google | Fonts only; allowed by the CSP. Can be self-hosted later |

## 6. Reporting a security problem

Report suspected vulnerabilities to the QSA department (qsa@zambiaairways.co.zm, +260 211 431 511)
and Zambia Airways IT, not in a public GitHub issue.
