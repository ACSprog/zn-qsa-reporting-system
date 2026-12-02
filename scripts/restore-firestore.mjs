/**
 * Restores a backup made by npm run backup.
 *
 *   npm run restore -- --project live --file backups/zn-qsa-<project>-<date>.json.gz
 *
 * Safe by default:
 *   - Only documents that are MISSING are put back; nothing existing is changed.
 *     Add --overwrite to replace existing documents with the backup's version.
 *   - A backup can only be restored into the project it came from (so a TEST backup can never
 *     end up in LIVE). --allow-other-project overrides this, for a planned move only.
 *   - You must type the project ID to confirm. --dry-run shows what would happen.
 * Restoring is itself worth recording: add an entry with "Record review" in the Audit Log page.
 */
import { readFileSync } from 'fs';
import { gunzipSync } from 'zlib';
import { ok, step, SetupError, fail, parseArgs, ask, apiError } from './fb-cli.mjs';
import { connectFirestore, resolveProject } from './lib/connect.mjs';
import { importDatabase, validateBackup } from './lib/firestore-backup.mjs';

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const projectId = resolveProject((f) => readFileSync(f, 'utf8'), args.project);
  if (!projectId) fail('Say which database:  --project test   (or live)');
  if (typeof args.file !== 'string') fail('Say which backup:  --file backups/<name>.json.gz');

  const raw = readFileSync(args.file);
  const backup = JSON.parse((args.file.endsWith('.gz') ? gunzipSync(raw) : raw).toString('utf8'));
  validateBackup(backup);
  if (backup.projectId !== projectId && !args['allow-other-project']) {
    fail(`This backup is from "${backup.projectId}", not "${projectId}". Restoring across projects is blocked (it would mix test and live data).`);
  }

  console.log(`\nBackup : ${args.file}`);
  console.log(`  from ${backup.projectId}, made ${backup.createdAt} by ${backup.createdBy || 'unknown'}`);
  console.log(`  ${backup.documents.length} documents`, backup.counts);
  console.log(`Target : ${projectId}  (${args.overwrite ? 'OVERWRITE existing documents' : 'only put back missing documents'})`);
  if (args['dry-run']) {
    ok('Dry run: nothing was written.');
    return;
  }
  const answer = await ask(`\nType the project ID (${projectId}) to restore: `);
  if (answer !== projectId) fail('Cancelled. Nothing was written.');

  const { client, signedInAs } = await connectFirestore(projectId, typeof args.account === 'string' ? args.account : undefined);
  step(`Restoring as ${signedInAs}`);
  let res;
  try {
    res = await importDatabase(client, projectId, backup, {
      overwrite: !!args.overwrite,
      onProgress: (done, total) => process.stdout.write(`\r  ${done} / ${total}`)
    });
  } catch (e) {
    fail(`Restore failed: ${apiError(e)}`);
  }
  console.log('');
  ok(`${res.created} written, ${res.skippedExisting} already there (left unchanged), ${res.failed.length} failed.`);
  for (const f of res.failed.slice(0, 20)) console.log(`  ✘ ${f.path}: ${f.message}`);
}

main().catch((e) => {
  console.error(`\n\x1b[31m✘ ${e instanceof SetupError ? e.message : e?.message || e}\x1b[0m`);
  process.exitCode = 1;
});
