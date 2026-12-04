# Backup and restore

The free Firebase plan has no automatic backups, so QSA takes manual backups with a script.
(If billing is ever added, switch on Firestore scheduled backups as well.)

## Who and how often

- **Who:** the Firebase project owner (signed in with `firebase login`).
- **When:** weekly, and always before a release to LIVE or any bulk change.
- **Keep:** at least the last 8 weekly backups plus one per month for the retention period set in
  the QSA records procedure.

## Take a backup

```bash
npm run backup -- --project live          # or --project test
```

This writes `backups/zn-qsa-<project>-<date>.json.gz` with every collection, including the
evidence pictures, reporter identities and the audit log. One read per document counts towards
the free daily quota (50,000), so run it outside busy hours once the database is large.

**The file contains personal data.** Move it straight to the restricted QSA backup location
(e.g. a QSA-only SharePoint library), delete the local copy, and never e-mail or commit it
(`backups/` is ignored by git).

## Check a backup (dry run)

```bash
npm run restore -- --project live --file backups/<name>.json.gz --dry-run
```

Shows where the backup came from, when, by whom and how many documents it holds; writes nothing.
Do this once a quarter on TEST with a TEST backup to prove restores work (ISO 27001 A.8.13).

## Restore

```bash
npm run restore -- --project live --file backups/<name>.json.gz
```

- Puts back only documents that are **missing**; existing ones are left alone. Add
  `--overwrite` to replace existing documents with the backup's version (rarely needed).
- A backup can only be restored into the project it came from, so TEST data can never be
  restored into LIVE.
- You must type the project ID to confirm.
- Afterwards, record the restore in the CMS: Audit Log → **Record review of this period**, with
  a comment such as "Restored missing cases from backup of 2027-01-07".

Restored user accounts' sign-in details live in Firebase Authentication, not in this backup. If
a CMS user's login itself was deleted, add them again from the Accounts page.
