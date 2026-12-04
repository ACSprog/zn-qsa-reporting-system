/**
 * CMS account management (Managers only).
 *
 * Works on the free Spark plan: everything runs in the browser.
 * - New users get a temporary password, e-mailed from the company Outlook mailbox through a
 *   Power Automate flow (VITE_FLOW_URL_ACCOUNTS), and must change it at first sign-in.
 *   Without that flow, Firebase's own "set your password" e-mail is sent instead.
 * - Setting another person's password later, or deleting logins, needs the Admin SDK on a
 *   server (Cloud Functions, Blaze plan), so existing users are reset by e-mailed link.
 * - New logins are created through a second, isolated Firebase Auth instance so the
 *   signed-in Manager is not logged out.
 */
import { initializeApp, deleteApp } from 'firebase/app';
import {
  initializeAuth,
  inMemoryPersistence,
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  signOut,
  EmailAuthProvider,
  reauthenticateWithCredential,
  updatePassword
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  writeBatch,
  setDoc,
  updateDoc,
  deleteField,
  deleteDoc,
  serverTimestamp
} from 'firebase/firestore';
import { getFirebaseHandles, usingEmulators, tempPasswordFingerprint, sendPasswordLinkEmail, currentActor } from './firebase';
import { CmsRole, PendingAdminAction } from '../types';
import { logAudit } from './audit';
import { APP_ENV, siteUrl } from '../config/env';

export const ROLE_INFO: Record<CmsRole, { label: string; description: string }> = {
  viewer: { label: 'Viewer', description: 'Can view reports only.' },
  officer: {
    label: 'Officer',
    description: 'Can view reports and propose status / notes changes and deletions; a Manager or Super Admin approves them.'
  },
  manager: {
    label: 'Manager',
    description: 'Approves deletions, archives/restores reports, sees reporter identities, manages Viewers and Officers.'
  },
  superadmin: {
    label: 'Super Admin',
    description: 'Everything a Manager can do, plus creating, promoting, blocking and removing Managers and Super Admins.'
  }
};

export const ALL_ROLES: CmsRole[] = ['viewer', 'officer', 'manager', 'superadmin'];

/** Levels a user with `myRole` may give to others. */
export function assignableRoles(myRole: CmsRole | null): CmsRole[] {
  if (myRole === 'superadmin') return ALL_ROLES;
  if (myRole === 'manager') return ['viewer', 'officer'];
  return [];
}

/** Whether `myRole` may change, block or remove `target` (never yourself; checked separately). */
export function canManageAccount(myRole: CmsRole | null, target: CmsAccount): boolean {
  if (myRole === 'superadmin') return true;
  if (myRole === 'manager') return (target.role === 'viewer' || target.role === 'officer') && !target.legacyManager;
  return false;
}

export interface CmsAccount {
  uid: string;
  email: string;
  name: string;
  role: CmsRole;
  /** Has an admins/{uid} doc (CMS access) */
  hasAccess: boolean;
  /** Older setups mark Managers with a qsaAdmins/{uid} doc */
  legacyManager: boolean;
  mustChangePassword: boolean;
  /** enabled == false: can't use the CMS until unblocked */
  blocked: boolean;
  /** Super Admins only: a change another Super Admin asked them to confirm */
  pendingAction?: PendingAdminAction;
  /** Per-person 2FA setting from a Super Admin: 'on', 'off', or undefined = follow everyone */
  twoFactor?: 'on' | 'off';
  /** They use an authenticator app (recorded at their last sign-in) */
  twoFactorEnrolled?: boolean;
  /** Locked after 5 wrong passwords (a password reset email from a Manager unlocks it) */
  locked?: boolean;
  /** Wrong passwords since their last successful sign-in */
  failedAttempts?: number;
}

export interface AddAccountInput {
  email: string;
  name?: string;
  role: CmsRole;
  /** Use an existing Firebase login instead of creating one */
  existingUid?: string;
}

export interface AddAccountResult {
  uid: string;
  createdLogin: boolean;
  /** Only when a new login was created; show it to the Manager as a fallback */
  tempPassword?: string;
  /** How the user was notified */
  emailVia: 'outlook' | 'firebase' | 'none';
  emailError?: string;
  preview?: boolean;
}

// ---------- preview (no Firebase) mock ----------
const previewAccounts = new Map<string, CmsAccount>([
  [
    'admin-demo-user',
    {
      uid: 'admin-demo-user',
      email: 'admin@zambiaairways.co.zm',
      name: 'Demo Admin',
      role: 'superadmin',
      hasAccess: true,
      legacyManager: false,
      mustChangePassword: false,
      blocked: false
    }
  ]
]);

function friendlyError(e: any): string {
  const code: string = e?.code || '';
  const map: Record<string, string> = {
    'auth/email-already-in-use':
      'This email already has a login. Copy its UID from Firebase console → Authentication → Users and paste it into "Existing login UID".',
    'auth/invalid-email': 'That email address is not valid.',
    'auth/operation-not-allowed': 'Email/Password sign-in is not turned on for this Firebase project.',
    'auth/wrong-password': 'The current password is incorrect.',
    'auth/invalid-credential': 'The current password is incorrect.',
    'auth/weak-password': 'The new password must be at least 6 characters.',
    'auth/too-many-requests': 'Too many attempts. Wait a few minutes and try again.',
    'auth/requires-recent-login': 'Please sign out and sign in again, then retry.',
    'permission-denied':
      'Permission denied. Managers can only manage Viewers and Officers, Super Admins can manage everyone, nobody can change their own account, and the latest firestore.rules must be deployed.'
  };
  return map[code] || e?.message || 'Something went wrong.';
}

/** Readable temporary password: no look-alike characters (0/O, 1/l/I). */
export function generateTempPassword(): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnpqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%*?';
  const all = upper + lower + digits;
  const pick = (set: string, n: number) => {
    const bytes = new Uint8Array(n);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => set[b % set.length]).join('');
  };
  const chars = (pick(upper, 2) + pick(lower, 2) + pick(digits, 2) + pick(symbols, 1) + pick(all, 5)).split('');
  // shuffle
  const bytes = new Uint8Array(chars.length);
  crypto.getRandomValues(bytes);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = bytes[i] % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

/**
 * Sends the welcome e-mail through the company Outlook mailbox (Power Automate).
 * Returns false if no accounts flow is configured. Fire-and-forget: the browser can't
 * read the flow's response (no-cors), so delivery can't be confirmed here.
 */
function sendWelcomeEmailViaFlow(payload: {
  email: string;
  name: string;
  role: CmsRole;
  tempPassword: string;
  invitedBy: string;
}): boolean {
  const flowUrl = import.meta.env.VITE_FLOW_URL_ACCOUNTS;
  if (!flowUrl) return false;
  const body = {
    token: import.meta.env.VITE_FLOW_TOKEN || '',
    type: 'account-invite',
    email: payload.email,
    name: payload.name,
    role: payload.role,
    roleLabel: ROLE_INFO[payload.role].label,
    roleDescription: ROLE_INFO[payload.role].description,
    tempPassword: payload.tempPassword,
    loginUrl: `${siteUrl()}/admin`,
    environment: APP_ENV,
    invitedBy: payload.invitedBy
  };
  fetch(flowUrl, {
    method: 'POST',
    mode: 'no-cors',
    headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify(body)
  }).catch(() => undefined);
  return true;
}

/** True when the Power Automate flow for welcome e-mails is set up. */
export function isWelcomeFlowConfigured(): boolean {
  return Boolean(import.meta.env.VITE_FLOW_URL_ACCOUNTS);
}

/** All CMS users. */
export async function listCmsAccounts(): Promise<CmsAccount[]> {
  const { db } = getFirebaseHandles();
  if (!db) return Array.from(previewAccounts.values()).map((a) => ({ ...a }));

  try {
    const [adminSnap, qsaSnap] = await Promise.all([
      getDocs(collection(db, 'admins')),
      getDocs(collection(db, 'qsaAdmins'))
    ]);
    const byUid = new Map<string, CmsAccount>();
    adminSnap.forEach((d) => {
      const data = d.data() || {};
      const role = ALL_ROLES.includes(data.role) ? (data.role as CmsRole) : 'officer';
      byUid.set(d.id, {
        uid: d.id,
        email: data.email || '',
        name: data.name || '',
        role,
        hasAccess: true,
        legacyManager: false,
        mustChangePassword: data.mustChangePassword === true,
        blocked: data.enabled === false,
        pendingAction: data.pendingAction || undefined,
        twoFactor: data.twoFactor === 'on' || data.twoFactor === 'off' ? data.twoFactor : undefined,
        twoFactorEnrolled: data.twoFactorEnrolled === true
      });
    });
    qsaSnap.forEach((d) => {
      const data = d.data() || {};
      const cur = byUid.get(d.id) || {
        uid: d.id,
        email: '',
        name: '',
        role: 'manager' as CmsRole,
        hasAccess: false,
        legacyManager: true,
        mustChangePassword: false,
        blocked: false
      };
      cur.legacyManager = true;
      if (cur.role !== 'superadmin') cur.role = 'manager';
      cur.email = cur.email || data.email || '';
      cur.name = cur.name || data.name || '';
      byUid.set(d.id, cur);
    });
    // Wrong-password counters (needs the latest firestore.rules; skipped if not deployed yet)
    try {
      const locks = new Map<string, { failures: number; locked: boolean }>();
      (await getDocs(collection(db, 'signInLocks'))).forEach((d) => {
        const data = d.data() || {};
        locks.set(d.id, { failures: Number(data.failures) || 0, locked: data.locked === true });
      });
      byUid.forEach((acc) => {
        const l = acc.email ? locks.get(acc.email.toLowerCase()) : undefined;
        if (l) {
          acc.locked = l.locked;
          acc.failedAttempts = l.failures;
        }
      });
    } catch {
      /* older rules */
    }
    return Array.from(byUid.values()).sort((a, b) => (a.email || a.uid).localeCompare(b.email || b.uid));
  } catch (e) {
    throw new Error(friendlyError(e));
  }
}

/**
 * Adds a CMS user: creates their login with a temporary password (unless an existing UID
 * is given), grants the chosen level, and e-mails them their login details.
 */
async function addCmsAccountImpl(input: AddAccountInput, invitedByEmail: string): Promise<AddAccountResult> {
  const email = input.email.trim().toLowerCase();
  const name = (input.name || '').trim();
  if (!email.includes('@')) throw new Error('Enter a valid email address.');

  const { db, auth, firebaseConfig } = getFirebaseHandles();

  if (!db || !auth) {
    const uid = input.existingUid?.trim() || 'preview-' + Math.random().toString(36).slice(2, 9);
    const tempPassword = input.existingUid ? undefined : generateTempPassword();
    previewAccounts.set(uid, {
      uid,
      email,
      name,
      role: input.role,
      hasAccess: true,
      legacyManager: false,
      mustChangePassword: Boolean(tempPassword),
      blocked: false
    });
    return { uid, createdLogin: !input.existingUid, tempPassword, emailVia: 'none', preview: true };
  }

  let uid = input.existingUid?.trim() || '';
  let tempPassword: string | undefined;

  if (!uid) {
    tempPassword = generateTempPassword();
    // Isolated Auth instance: creating a user would otherwise sign the Manager out
    const secondaryApp = initializeApp(firebaseConfig, `account-admin-${Date.now()}`);
    try {
      const secondaryAuth = initializeAuth(secondaryApp, { persistence: inMemoryPersistence });
      if (usingEmulators) {
        connectAuthEmulator(secondaryAuth, `http://${window.location.hostname}:9099`, { disableWarnings: true });
      }
      const cred = await createUserWithEmailAndPassword(secondaryAuth, email, tempPassword);
      uid = cred.user.uid;
      await signOut(secondaryAuth);
    } catch (e) {
      throw new Error(friendlyError(e));
    } finally {
      await deleteApp(secondaryApp).catch(() => undefined);
    }
  }
  const createdLogin = Boolean(tempPassword);

  try {
    const roleDoc: Record<string, any> = {
      enabled: true,
      email,
      role: input.role,
      mustChangePassword: createdLogin,
      createdAt: serverTimestamp(),
      createdBy: invitedByEmail
    };
    if (name) roleDoc.name = name;
    // Lets the CMS notice, at their next sign-in, that they already chose their own password
    // (e.g. through the e-mailed reset link) without ever storing the temporary password itself
    if (tempPassword) roleDoc.tempPasswordHash = await tempPasswordFingerprint(uid, tempPassword);
    await setDoc(doc(db, 'admins', uid), roleDoc);
  } catch (e) {
    const msg = friendlyError(e);
    throw new Error(
      createdLogin
        ? `${msg} (The login ${email} was created but has no CMS access yet; add it again using UID ${uid}.)`
        : msg
    );
  }

  // Tell the user
  if (sendWelcomeEmailViaFlow({ email, name, role: input.role, tempPassword: tempPassword || '', invitedBy: invitedByEmail })) {
    return { uid, createdLogin, tempPassword, emailVia: 'outlook' };
  }
  if (!createdLogin) {
    return { uid, createdLogin, emailVia: 'none' };
  }
  try {
    await sendPasswordLinkEmail(email);
    return { uid, createdLogin, tempPassword, emailVia: 'firebase' };
  } catch (e) {
    return { uid, createdLogin, tempPassword, emailVia: 'none', emailError: friendlyError(e) };
  }
}

/** Change a user's privilege level. */
async function setAccountRoleImpl(account: CmsAccount, role: CmsRole): Promise<void> {
  const { db } = getFirebaseHandles();
  if (!db) {
    const cur = previewAccounts.get(account.uid);
    if (cur) cur.role = role;
    return;
  }
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'admins', account.uid), { enabled: !account.blocked, email: account.email || '', role }, { merge: true });
    // Old-style Manager marker would otherwise keep them a Manager
    if (account.legacyManager && role !== 'manager') batch.delete(doc(db, 'qsaAdmins', account.uid));
    await batch.commit();
  } catch (e) {
    throw new Error(friendlyError(e));
  }
}

/** Block (access stops immediately, user stays in the list) or unblock. */
async function setAccountBlockedImpl(account: CmsAccount, blocked: boolean): Promise<void> {
  const { db } = getFirebaseHandles();
  if (!db) {
    const cur = previewAccounts.get(account.uid);
    if (cur) cur.blocked = blocked;
    return;
  }
  try {
    if (account.role === 'superadmin') {
      // Only the 'enabled' field may change on a Super Admin's record (unblocking)
      await updateDoc(doc(db, 'admins', account.uid), { enabled: !blocked });
    } else {
      await setDoc(
        doc(db, 'admins', account.uid),
        { enabled: !blocked, email: account.email || '', role: account.role },
        { merge: true }
      );
    }
  } catch (e) {
    throw new Error(friendlyError(e));
  }
}

/** Super Admin: start ('on') or stop ('off') two-step sign-in for one user. */
async function setAccountTwoFactorImpl(account: CmsAccount, mode: 'on' | 'off'): Promise<void> {
  const { db, firebaseConfig } = getFirebaseHandles();
  if (!db) {
    const cur = previewAccounts.get(account.uid);
    if (cur) cur.twoFactor = mode;
    return;
  }
  try {
    if (account.role === 'superadmin') {
      // Only this field may change on another Super Admin's record
      await updateDoc(doc(db, 'admins', account.uid), { twoFactor: mode });
    } else {
      // Older records may lack enabled/email/role, which the rules require on every save
      await setDoc(
        doc(db, 'admins', account.uid),
        { twoFactor: mode, enabled: !account.blocked, email: account.email || '', role: account.role },
        { merge: true }
      );
    }
  } catch (e: any) {
    if (e?.code === 'permission-denied') {
      throw new Error(
        `Permission denied. Only Super Admins can start or stop 2FA, and not on their own account. If you are a Super Admin, the latest security rules are not published yet. In the project folder run:  firebase deploy --only firestore:rules --project ${firebaseConfig?.projectId || '<project-id>'}`
      );
    }
    throw new Error(friendlyError(e));
  }
}

/**
 * Removes all CMS access. The Firebase login itself remains (deleting logins needs a
 * server), but it can no longer open the CMS or read reports.
 */
async function removeCmsAccountImpl(account: CmsAccount): Promise<void> {
  const { db } = getFirebaseHandles();
  if (!db) {
    previewAccounts.delete(account.uid);
    return;
  }
  try {
    const batch = writeBatch(db);
    if (account.legacyManager) batch.delete(doc(db, 'qsaAdmins', account.uid));
    batch.delete(doc(db, 'admins', account.uid));
    await batch.commit();
  } catch (e) {
    throw new Error(friendlyError(e));
  }
}

/**
 * E-mails the user a link to choose a new password. Also unlocks the account if it was
 * locked after too many wrong passwords. Returns true if it was locked.
 */
async function sendAccountPasswordResetImpl(email: string): Promise<boolean> {
  const { auth, db } = getFirebaseHandles();
  if (!auth) return false; // preview mode
  let wasLocked = false;
  if (db) {
    const ref = doc(db, 'signInLocks', email.trim().toLowerCase());
    try {
      const snap = await getDoc(ref);
      if (snap.exists()) {
        wasLocked = snap.data()?.locked === true;
        await deleteDoc(ref);
      }
    } catch (e) {
      if (wasLocked) throw new Error(`Could not unlock the account: ${friendlyError(e)}`);
    }
  }
  try {
    await sendPasswordLinkEmail(email);
  } catch (e) {
    throw new Error(friendlyError(e));
  }
  return wasLocked;
}

/** Changes the signed-in user's own password and clears any "must change" flag. */
async function changeOwnPasswordImpl(currentPassword: string, newPassword: string): Promise<void> {
  if (newPassword.length < 8) throw new Error('Use at least 8 characters for the new password.');
  if (newPassword === currentPassword) throw new Error('The new password must be different from the current one.');
  const { auth, db } = getFirebaseHandles();
  if (!auth || !db) return; // preview mode
  const user = auth.currentUser;
  if (!user || !user.email) throw new Error('You are not signed in.');
  try {
    await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, currentPassword));
    await updatePassword(user, newPassword);
  } catch (e) {
    throw new Error(friendlyError(e));
  }
  try {
    await updateDoc(doc(db, 'admins', user.uid), { mustChangePassword: false, tempPasswordHash: deleteField() });
  } catch {
    // Flag may not exist (older accounts) or the user has no admins doc; the password is changed either way
  }
}

/**
 * Sets a new password for the user who has just signed in through an e-mailed link
 * (no current password needed: the link itself proved they own the mailbox).
 */
async function setOwnPasswordAfterEmailLinkImpl(newPassword: string): Promise<void> {
  if (newPassword.length < 8) throw new Error('Use at least 8 characters for the new password.');
  const { auth, db } = getFirebaseHandles();
  const user = auth?.currentUser;
  if (!user) throw new Error('The link sign-in has ended. Open the link from the email again, or ask for a new one.');
  try {
    await updatePassword(user, newPassword);
  } catch (e) {
    throw new Error(friendlyError(e));
  }
  if (db) {
    try {
      // Don't let a slow/offline database hold up the screen: the password is already changed
      await Promise.race([
        updateDoc(doc(db, 'admins', user.uid), { mustChangePassword: false, tempPasswordHash: deleteField() }),
        new Promise((resolve) => setTimeout(resolve, 6000))
      ]);
    } catch {
      // No admins doc / flag: the password is changed either way
    }
  }
}

/** Clears the signed-in user's "must change password" flag without changing the password. */
export async function clearMustChangePassword(): Promise<void> {
  const { auth, db } = getFirebaseHandles();
  if (!auth?.currentUser || !db) return;
  try {
    await updateDoc(doc(db, 'admins', auth.currentUser.uid), { mustChangePassword: false, tempPasswordHash: deleteField() });
  } catch (e) {
    throw new Error(friendlyError(e));
  }
}

// ---------- Super Admin security controls ----------

/** Whether 2FA is currently required for every CMS user. */
export async function getRequire2fa(): Promise<boolean> {
  const { db } = getFirebaseHandles();
  if (!db) return previewRequire2fa;
  const snap = await getDoc(doc(db, 'settings', 'security'));
  return snap.exists() && snap.data()?.require2fa === true;
}

let previewRequire2fa = false;

/** Super Admin: switch the 2FA requirement on or off. */
async function setRequire2faImpl(value: boolean, byEmail: string): Promise<void> {
  const { db, auth } = getFirebaseHandles();
  if (!db || !auth) {
    previewRequire2fa = value;
    return;
  }
  if (value) {
    const token = await auth.currentUser?.getIdTokenResult();
    if (!token?.signInSecondFactor) {
      throw new Error(
        'Set up 2FA on your own account first (My Account), then sign out and back in with your code. This proves authenticator codes work before everyone is required to use them.'
      );
    }
  }
  try {
    await setDoc(doc(db, 'settings', 'security'), { require2fa: value, updatedBy: byEmail, updatedAt: serverTimestamp() });
  } catch (e) {
    throw new Error(friendlyError(e));
  }
}

/**
 * The command the project owner runs to remove someone's lost authenticator (free plan).
 * Includes this site's Firebase project, so it is right for test and live alike.
 */
export function reset2faCommand(email: string): string {
  const projectId = getFirebaseHandles().firebaseConfig.projectId;
  return `npm run reset-2fa -- --email ${email}${projectId ? ` --project ${projectId}` : ''}`;
}

// ---------- Two-person rule for Super Admin accounts ----------

/** Changes to another Super Admin go through their confirmation. */
export function needsConfirmation(target: CmsAccount): boolean {
  return target.role === 'superadmin';
}

/** Plain-language description of a two-person-rule request, e.g. "remove your access". */
export function describePendingAction(pa: PendingAdminAction, whose: 'your' | 'their' = 'their'): string {
  if (pa.type === 'remove') return `remove ${whose} Super Admin account`;
  if (pa.type === 'block') return `block ${whose} account`;
  return `change ${whose} level to ${ROLE_INFO[pa.newRole || 'manager'].label}`;
}

/** Super Admin: ask another Super Admin to confirm removing / blocking / demoting them. */
async function requestSuperAdminActionImpl(
  target: CmsAccount,
  type: PendingAdminAction['type'],
  newRole: CmsRole | undefined,
  me: { uid: string; email: string }
): Promise<void> {
  const { db } = getFirebaseHandles();
  const pendingAction: Record<string, any> = {
    type,
    requestedBy: me.uid,
    requestedByEmail: me.email,
    requestedAt: db ? serverTimestamp() : new Date().toISOString()
  };
  if (type === 'role') pendingAction.newRole = newRole;
  if (!db) {
    const cur = previewAccounts.get(target.uid);
    if (cur) cur.pendingAction = pendingAction as PendingAdminAction;
    return;
  }
  try {
    await updateDoc(doc(db, 'admins', target.uid), { pendingAction });
  } catch (e: any) {
    throw new Error(
      e?.code === 'permission-denied'
        ? 'Permission denied. Another Super Admin may already have a request waiting for this person, or the latest firestore.rules are not deployed.'
        : friendlyError(e)
    );
  }
}

/** Super Admin: withdraw your own request. */
async function cancelSuperAdminActionImpl(target: CmsAccount): Promise<void> {
  const { db } = getFirebaseHandles();
  if (!db) {
    const cur = previewAccounts.get(target.uid);
    if (cur) delete cur.pendingAction;
    return;
  }
  try {
    await updateDoc(doc(db, 'admins', target.uid), { pendingAction: deleteField() });
  } catch (e) {
    throw new Error(friendlyError(e));
  }
}

/** The Super Admin concerned: approve or decline a request about their own account. */
async function answerMyPendingActionImpl(pa: PendingAdminAction, approve: boolean): Promise<void> {
  const { db, auth } = getFirebaseHandles();
  const uid = auth?.currentUser?.uid;
  if (!db || !uid) return; // preview mode
  const ref = doc(db, 'admins', uid);
  try {
    if (!approve) {
      await updateDoc(ref, { pendingAction: deleteField() });
      return;
    }
    const batch = writeBatch(db);
    // Old-style Manager marker would otherwise keep Manager access after a removal or step down
    if (pa.type !== 'block') batch.delete(doc(db, 'qsaAdmins', uid));
    if (pa.type === 'remove') batch.delete(ref);
    else if (pa.type === 'block') batch.update(ref, { enabled: false, pendingAction: deleteField() });
    else batch.update(ref, { role: pa.newRole, pendingAction: deleteField() });
    await batch.commit();
  } catch (e) {
    throw new Error(friendlyError(e));
  }
}

// ---------------------------------------------------------------------------------------------
// Audit trail: every account action is recorded (ISO 27001 A.8.15: use of privileged rights).
// A failed attempt is recorded too, then the error is passed on to the screen as before.
// ---------------------------------------------------------------------------------------------

async function audited<T>(
  action: string,
  targetId: string,
  summary: string,
  details: Record<string, any>,
  run: () => Promise<T>
): Promise<T> {
  try {
    const result = await run();
    await logAudit(action, 'account', targetId, summary, details);
    return result;
  } catch (e: any) {
    await logAudit(action, 'account', targetId, `FAILED: ${summary}`, { ...details, error: e?.message || String(e) }, { outcome: 'failure' });
    throw e;
  }
}

const who = (a: { email?: string; uid: string }) => a.email || a.uid;
const roleLabel = (r?: CmsRole) => (r ? ROLE_INFO[r]?.label || r : '');

/** Adds a CMS user (new login with a temporary password, or an existing login) and e-mails them. */
export function addCmsAccount(input: AddAccountInput, invitedByEmail: string): Promise<AddAccountResult> {
  const email = input.email.trim().toLowerCase();
  return audited('account.added', email, `Added ${email} as ${roleLabel(input.role)}`, { after_role: roleLabel(input.role), newLogin: !input.existingUid }, () =>
    addCmsAccountImpl(input, invitedByEmail)
  );
}

/** Changes a user's level (Viewer, Officer, Manager, Super Admin). */
export function setAccountRole(account: CmsAccount, role: CmsRole): Promise<void> {
  return audited(
    'account.role-changed',
    who(account),
    `Changed ${who(account)} from ${roleLabel(account.role)} to ${roleLabel(role)}`,
    { before_role: roleLabel(account.role), after_role: roleLabel(role) },
    () => setAccountRoleImpl(account, role)
  );
}

/** Blocks or unblocks a user's access. */
export function setAccountBlocked(account: CmsAccount, blocked: boolean): Promise<void> {
  return audited(blocked ? 'account.blocked' : 'account.unblocked', who(account), `${blocked ? 'Blocked' : 'Unblocked'} ${who(account)}`, {}, () =>
    setAccountBlockedImpl(account, blocked)
  );
}

/** Super Admin: requires (on) or exempts (off) one user from authenticator-app 2FA. */
export function setAccountTwoFactor(account: CmsAccount, mode: 'on' | 'off'): Promise<void> {
  return audited(mode === 'on' ? 'account.2fa-on' : 'account.2fa-off', who(account), `${mode === 'on' ? 'Started' : 'Stopped'} 2FA for ${who(account)}`, {}, () =>
    setAccountTwoFactorImpl(account, mode)
  );
}

/** Removes a user's CMS access (their login is deleted if it was created by the CMS). */
export function removeCmsAccount(account: CmsAccount): Promise<void> {
  return audited('account.removed', who(account), `Removed CMS access for ${who(account)} (${roleLabel(account.role)})`, { before_role: roleLabel(account.role) }, () =>
    removeCmsAccountImpl(account)
  );
}

/** Sends a password reset mail; also unlocks an account locked after 5 wrong passwords. Returns true if it was locked. */
export async function sendAccountPasswordReset(email: string): Promise<boolean> {
  const target = email.trim().toLowerCase();
  const wasLocked = await audited('account.password-reset-sent', target, `Sent a password reset mail to ${target}`, {}, () =>
    sendAccountPasswordResetImpl(email)
  );
  if (wasLocked) await logAudit('account.unlocked', 'account', target, `Unlocked ${target} (locked after 5 wrong passwords)`);
  return wasLocked;
}

/** The signed-in user changes their own password (needs the current one). */
export function changeOwnPassword(currentPassword: string, newPassword: string): Promise<void> {
  return audited('session.password-changed', currentActor()?.email || 'self', 'Changed own password', {}, () => changeOwnPasswordImpl(currentPassword, newPassword));
}

/** Sets a new password after signing in with the e-mailed reset link. */
export async function setOwnPasswordAfterEmailLink(newPassword: string): Promise<void> {
  await setOwnPasswordAfterEmailLinkImpl(newPassword);
  await logAudit('session.password-changed', 'session', currentActor()?.email || 'self', 'Set a new password from the e-mailed link');
}

/** Switches 2FA on for everyone (from the CMS it can only be switched on). */
export function setRequire2fa(value: boolean, byEmail: string): Promise<void> {
  return audited('settings.require-2fa', 'settings/security', value ? 'Switched 2FA on for everyone' : 'Switched 2FA off for everyone', { after_require2fa: value ? 'On' : 'Off' }, () =>
    setRequire2faImpl(value, byEmail)
  );
}

/** Two-person rule: asks another Super Admin to confirm their removal, blocking or level change. */
export function requestSuperAdminAction(
  target: CmsAccount,
  type: PendingAdminAction['type'],
  newRole: CmsRole | undefined,
  me: { uid: string; email: string }
): Promise<void> {
  const what = describePendingAction({ type, newRole } as PendingAdminAction);
  return audited('account.request-sent', who(target), `Asked ${who(target)} to confirm: ${what}`, { request: what }, () =>
    requestSuperAdminActionImpl(target, type, newRole, me)
  );
}

/** Withdraws a two-person-rule request you made. */
export function cancelSuperAdminAction(target: CmsAccount): Promise<void> {
  return audited('account.request-answered', who(target), `Withdrew the confirmation request for ${who(target)}`, { answer: 'Withdrawn' }, () =>
    cancelSuperAdminActionImpl(target)
  );
}

/** Approves or declines a two-person-rule request about your own account. */
export async function answerMyPendingAction(pa: PendingAdminAction, approve: boolean): Promise<void> {
  const what = describePendingAction(pa, 'your');
  const requester = pa.requestedByEmail || '';
  // Log first: approving a removal or block ends this user's own access
  await logAudit('account.request-answered', 'account', currentActor()?.email || 'self', `${approve ? 'Approved' : 'Declined'} request from ${requester}: ${what}`, {
    answer: approve ? 'Approved' : 'Declined',
    requestedBy: requester
  });
  await answerMyPendingActionImpl(pa, approve);
}
