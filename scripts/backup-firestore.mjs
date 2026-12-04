/**
 * Manual backup of the whole database to one compressed file.
 *
 *   npm run backup -- --project test        (or --project live, or a project ID)
 *
 * Writes backups/zn-qsa-<project>-<date>.json.gz. The file contains EVERYTHING, including
 * reporters' identities and the audit log, so store it only in a restricted location
 * (e.g. a QSA-only SharePoint library) and never e-mail it or commit it (backups/ is git-ignored).
 * Reads count towards the free daily quota (one read per document).
 * Run by the project owner (firebase login with the owner's Google account).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'fs';
import path from 'path';
import { gzipSync } from 'zlib';
import { ok, step, SetupError, fail, parseArgs, apiError } from './fb-cli.mjs';
import { connectFirestore, resolveProject } from './lib/connect.mjs';
import { exportDatabase } from './lib/firestore-backup.mjs';

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const projectId = resolveProject((f) => readFileSync(f, 'utf8'), args.project);
  if (!projectId) fail('Say which database:  npm run backup -- --project test   (or live)');

  const { client, signedInAs } = await connectFirestore(projectId, typeof args.account === 'string' ? args.account : undefined);
  step(`Backing up ${projectId} as ${signedInAs}`);
  let backup;
  try {
    backup = await exportDatabase(client, projectId, (col, n) => console.log(`  ${col.padEnd(40)} ${n}`));
  } catch (e) {
    fail(`Backup failed: ${apiError(e)}`);
  }
  backup.createdBy = signedInAs;

  const dir = path.join(process.cwd(), 'backups');
  mkdirSync(dir, { recursive: true });
  const stamp = backup.createdAt.replace(/[:]/g, '-').slice(0, 19);
  const file = path.join(dir, `zn-qsa-${projectId}-${stamp}.json.gz`);
  writeFileSync(file, gzipSync(JSON.stringify(backup)), { mode: 0o600 });
  ok(`${backup.documents.length} documents saved to ${path.relative(process.cwd(), file)}`);
  console.log('  Per collection:', backup.counts);
  console.log('\n  This file holds reporters\' personal data. Move it to the restricted QSA backup location.');
}

main().catch((e) => {
  console.error(`\n\x1b[31m✘ ${e instanceof SetupError ? e.message : e?.message || e}\x1b[0m`);
  process.exitCode = 1;
});
