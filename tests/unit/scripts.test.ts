import { describe, expect, it } from 'vitest';
import { exportDatabase, importDatabase, relativePath, validateBackup } from '../../scripts/lib/firestore-backup.mjs';

/** In-memory stand-in for the Firestore REST API */
function fakeFirestore(initial: Record<string, any>) {
  const store = new Map<string, any>(Object.entries(initial));
  const base = '/projects/p/databases/(default)/documents';
  const childrenOf = (parent: string) =>
    [...new Set([...store.keys()].filter((k) => (parent ? k.startsWith(parent + '/') : true)).map((k) => k.slice(parent ? parent.length + 1 : 0).split('/')[0]))];
  return {
    store,
    client: {
      async get(path: string) {
        const col = path.slice(base.length + 1);
        const docs = [...store.keys()]
          .filter((k) => k.startsWith(col + '/') && k.split('/').length === col.split('/').length + 1)
          .map((k) => ({ name: `projects/p/databases/(default)/documents/${k}`, fields: store.get(k) }));
        return { body: { documents: docs } };
      },
      async post(path: string, body: any) {
        if (path.endsWith(':listCollectionIds')) {
          const parent = path.slice(base.length).replace(/:listCollectionIds$/, '').replace(/^\//, '');
          return { body: { collectionIds: childrenOf(parent) } };
        }
        if (path.endsWith(':batchWrite')) {
          const status = body.writes.map((w: any) => {
            const key = relativePath(w.update.name);
            if (w.currentDocument?.exists === false && store.has(key)) return { code: 9, message: 'exists' };
            store.set(key, w.update.fields);
            return {};
          });
          return { body: { status } };
        }
        throw new Error('unexpected ' + path);
      }
    }
  };
}

describe('backup and restore', () => {
  const data = {
    'hazard/HAZ-1': { status: { stringValue: 'New' } },
    'hazard/HAZ-1/evidence/1': { data: { stringValue: '/9j/' } },
    'auditLog/a1': { action: { stringValue: 'case.review' } }
  };

  it('exports every document including sub-collections', async () => {
    const { client } = fakeFirestore(data);
    const backup = await exportDatabase(client, 'p');
    expect(backup.documents.map((d: any) => d.path).sort()).toEqual(Object.keys(data).sort());
    expect(backup.counts).toEqual({ hazard: 2, auditLog: 1 });
    expect(() => validateBackup(backup)).not.toThrow();
  });

  it('restores only missing documents unless told to overwrite', async () => {
    const { client } = fakeFirestore(data);
    const backup = await exportDatabase(client, 'p');
    const target = fakeFirestore({ 'hazard/HAZ-1': { status: { stringValue: 'Closed' } } });
    const res = await importDatabase(target.client, 'p', backup);
    expect(res).toEqual({ created: 2, skippedExisting: 1, failed: [] });
    expect(target.store.get('hazard/HAZ-1')).toEqual({ status: { stringValue: 'Closed' } });

    const res2 = await importDatabase(target.client, 'p', backup, { overwrite: true });
    expect(res2.created).toBe(3);
    expect(target.store.get('hazard/HAZ-1')).toEqual({ status: { stringValue: 'New' } });
  });

  it('rejects files that are not backups', () => {
    expect(() => validateBackup({ format: 'other' })).toThrow();
    expect(() => validateBackup({ format: 'zn-qsa-backup-v1', documents: [{ path: 'odd', fields: {} }] })).toThrow();
  });
});
