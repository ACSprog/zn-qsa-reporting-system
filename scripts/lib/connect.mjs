/**
 * Signs in to Google APIs with the Firebase CLI's account (firebase login) and returns a
 * Firestore REST client for one project. Used by the backup and restore scripts.
 */
import { fail, loadFirebaseTools } from '../fb-cli.mjs';

/** Signs in with the Firebase CLI account and returns a Firestore REST client for the project. */
export async function connectFirestore(projectId, accountEmail) {
  const fbt = loadFirebaseTools();
  let account;
  try {
    account = fbt.auth.selectAccount(accountEmail, process.cwd());
  } catch (e) {
    fail(e.message);
  }
  if (!account?.user?.email) fail('You are not signed in to the Firebase CLI. Run:  firebase login');
  try {
    await fbt.requireAuth({ user: account.user, tokens: account.tokens, projectRoot: process.cwd(), project: projectId });
  } catch (e) {
    fail(`Could not use the signed-in account: ${e.message}\nTry: firebase login --reauth`);
  }
  const api = new fbt.apiv2.Client({ urlPrefix: 'https://firestore.googleapis.com', apiVersion: 'v1' });
  const headers = { headers: { 'x-goog-user-project': projectId } };
  return {
    signedInAs: account.user.email,
    client: {
      get: (p, opts = {}) => api.get(p, { ...headers, ...opts }),
      post: (p, body, opts = {}) => api.post(p, body, { ...headers, ...opts })
    }
  };
}

/** Resolves "test" / "live" (aliases in .firebaserc) or a raw project ID. */
export function resolveProject(readFile, value) {
  if (!value || value === true) return '';
  try {
    const rc = JSON.parse(readFile('.firebaserc'));
    const alias = rc.projects?.[value];
    if (alias && !alias.startsWith('REPLACE')) return alias;
  } catch {
    /* no .firebaserc */
  }
  return value;
}
