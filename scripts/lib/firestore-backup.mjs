/**
 * Backup / restore core for the Firestore database (used by scripts/backup-firestore.mjs and
 * scripts/restore-firestore.mjs). Works on the free Spark plan: it reads and writes through the
 * Firestore REST API with the project owner's Google sign-in (Firebase CLI), so no paid
 * "managed export" is needed.
 *
 * The functions take a small HTTP client ({ get, post }) so they can be tested without a network.
 */

export const BACKUP_FORMAT = 'zn-qsa-backup-v1';

const docsRoot = (projectId) => `/projects/${projectId}/databases/(default)/documents`;

/** Lists the sub-collection IDs of a document (or of the database root when docPath is ''). */
async function listCollectionIds(client, projectId, docPath) {
  const ids = [];
  let pageToken;
  do {
    const url = docPath ? `${docsRoot(projectId)}/${docPath}:listCollectionIds` : `${docsRoot(projectId)}:listCollectionIds`;
    const res = await client.post(url, { pageSize: 100, ...(pageToken ? { pageToken } : {}) });
    ids.push(...(res.body?.collectionIds || []));
    pageToken = res.body?.nextPageToken;
  } while (pageToken);
  return ids;
}

/** Every document in one collection (all pages). */
async function listDocuments(client, projectId, collectionPath) {
  const docs = [];
  let pageToken;
  do {
    const res = await client.get(`${docsRoot(projectId)}/${collectionPath}`, {
      queryParams: { pageSize: 300, ...(pageToken ? { pageToken } : {}) }
    });
    docs.push(...(res.body?.documents || []));
    pageToken = res.body?.nextPageToken;
  } while (pageToken);
  return docs;
}

/** Turns "projects/p/databases/(default)/documents/hazard/HZ-1" into "hazard/HZ-1". */
export function relativePath(fullName) {
  const marker = '/documents/';
  return fullName.slice(fullName.indexOf(marker) + marker.length);
}

/**
 * Reads the whole database, including sub-collections (e.g. evidence under each report).
 * Returns the backup object; onProgress(collectionPath, count) is called as it goes.
 */
export async function exportDatabase(client, projectId, onProgress = () => {}) {
  const documents = [];
  const counts = {};

  async function walk(collectionPath) {
    const docs = await listDocuments(client, projectId, collectionPath);
    const top = collectionPath.split('/')[0];
    counts[top] = (counts[top] || 0) + docs.length;
    onProgress(collectionPath, docs.length);
    for (const d of docs) {
      const p = relativePath(d.name);
      documents.push({ path: p, fields: d.fields || {} });
      for (const sub of await listCollectionIds(client, projectId, p)) await walk(`${p}/${sub}`);
    }
  }

  for (const id of await listCollectionIds(client, projectId, '')) await walk(id);
  return { format: BACKUP_FORMAT, projectId, createdAt: new Date().toISOString(), counts, documents };
}

/** Checks a backup file's shape before anything is written. */
export function validateBackup(backup) {
  if (!backup || backup.format !== BACKUP_FORMAT) throw new Error('This is not a backup made by npm run backup.');
  if (!Array.isArray(backup.documents)) throw new Error('The backup has no documents list.');
  for (const d of backup.documents) {
    if (typeof d.path !== 'string' || d.path.split('/').length % 2 !== 0 || typeof d.fields !== 'object') {
      throw new Error(`Malformed entry in backup: ${JSON.stringify(d).slice(0, 120)}`);
    }
  }
}

/**
 * Writes the backup's documents back. By default only documents that no longer exist are
 * created (nothing is overwritten); with overwrite=true every document is replaced.
 * Uses batchWrite (each write succeeds or fails on its own), 400 writes per request.
 * Returns { created, skippedExisting, failed: [{path, message}] }.
 */
export async function importDatabase(client, projectId, backup, { overwrite = false, onProgress = () => {} } = {}) {
  validateBackup(backup);
  const result = { created: 0, skippedExisting: 0, failed: [] };
  const base = `projects/${projectId}/databases/(default)/documents`;
  for (let i = 0; i < backup.documents.length; i += 400) {
    const chunk = backup.documents.slice(i, i + 400);
    const writes = chunk.map((d) => ({
      update: { name: `${base}/${d.path}`, fields: d.fields },
      ...(overwrite ? {} : { currentDocument: { exists: false } })
    }));
    const res = await client.post(`/${base}:batchWrite`, { writes });
    const statuses = res.body?.status || [];
    chunk.forEach((d, j) => {
      const s = statuses[j] || {};
      if (!s.code) result.created++;
      // 9 = FAILED_PRECONDITION / 6 = ALREADY_EXISTS: the document is already there
      else if (!overwrite && (s.code === 9 || s.code === 6)) result.skippedExisting++;
      else result.failed.push({ path: d.path, message: s.message || `code ${s.code}` });
    });
    onProgress(Math.min(i + 400, backup.documents.length), backup.documents.length);
  }
  return result;
}
