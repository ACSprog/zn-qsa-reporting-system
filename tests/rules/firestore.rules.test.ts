/**
 * Security-rules tests: run against the Firestore emulator with the real firestore.rules.
 *
 *   npm run test:rules        (needs Java; the GitHub Actions pipeline runs it on every change)
 *
 * They prove the controls the audit and malware documents rely on: who can read and change what,
 * that case changes can't skip the audit trail, that audit entries can't be edited or deleted,
 * and that only clean JPEG evidence can be stored.
 */
import { readFileSync } from 'fs';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  RulesTestEnvironment
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  Firestore
} from 'firebase/firestore';

let env: RulesTestEnvironment;

const JPEG = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==';
const EXE_AS_BASE64 = 'TVqQAAMAAAAEAAAA//8AALgAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAAA==';

const USERS = {
  viewer: { uid: 'u-viewer', email: 'viewer@zn.test', role: 'viewer' },
  officer: { uid: 'u-officer', email: 'officer@zn.test', role: 'officer' },
  manager: { uid: 'u-manager', email: 'manager@zn.test', role: 'manager' },
  superadmin: { uid: 'u-super', email: 'super@zn.test', role: 'superadmin' }
} as const;
type Who = keyof typeof USERS;

/** Firestore as a signed-in CMS user (fresh session, no 2FA needed because 2FA is not required). */
function as(who: Who): Firestore {
  const u = USERS[who];
  return env
    .authenticatedContext(u.uid, { email: u.email, auth_time: Math.floor(Date.now() / 1000) - 60 })
    .firestore() as unknown as Firestore;
}
const publicDb = () => env.unauthenticatedContext().firestore() as unknown as Firestore;

function newReport(reportId: string, extra: Record<string, unknown> = {}) {
  return {
    reportId,
    reporting: 'Anonymous',
    status: 'New',
    deleted: false,
    evidenceCount: 0,
    location: 'KKIA',
    createdAt: serverTimestamp(),
    ...extra
  };
}

function auditEntry(who: Who, targetId: string, extra: Record<string, unknown> = {}) {
  const u = USERS[who];
  return {
    at: serverTimestamp(),
    actorUid: u.uid,
    actorEmail: u.email,
    actorRole: u.role,
    action: 'case.review',
    outcome: 'success',
    device: 'Chrome on Windows',
    targetType: 'case',
    targetId,
    summary: 'test',
    details: {},
    ...extra
  };
}

/** A case change together with its audit entry, the way the CMS does it. */
async function auditedUpdate(db: Firestore, form: string, reportId: string, changes: Record<string, unknown>, auditTarget = reportId) {
  const batch = writeBatch(db);
  const ref = doc(collection(db, 'auditLog'));
  batch.set(ref, auditEntry('officer', auditTarget));
  batch.update(doc(db, form, reportId), { ...changes, auditRef: ref.id });
  return batch.commit();
}

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-zn-qsa-rules',
    firestore: { rules: readFileSync('firestore.rules', 'utf8') }
  });
});

afterAll(async () => {
  await env?.cleanup();
});

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    for (const u of Object.values(USERS)) {
      await db.doc(`admins/${u.uid}`).set({ enabled: true, email: u.email, role: u.role });
    }
    await db.doc('settings/security').set({ require2fa: false });
    await db.doc('hazard/HAZ-20261202-EXIST').set({
      reportId: 'HAZ-20261202-EXIST', reporting: 'Anonymous', status: 'New', deleted: false, evidenceCount: 0, createdAt: new Date()
    });
    await db.doc('auditLog/case-entry').set({ ...auditEntry('officer', 'HAZ-20261202-EXIST'), at: new Date() });
    await db.doc('auditLog/account-entry').set({ ...auditEntry('superadmin', 'someone@zn.test'), targetType: 'account', action: 'account.role-changed', at: new Date() });
  });
});

// ---------------------------------------------------------------------------------------------
describe('public reporting form', () => {
  it('anyone can submit a new report', async () => {
    await assertSucceeds(setDoc(doc(publicDb(), 'hazard', 'HAZ-20261202-NEW1'), newReport('HAZ-20261202-NEW1')));
  });

  it('the public cannot read reports', async () => {
    await assertFails(getDoc(doc(publicDb(), 'hazard', 'HAZ-20261202-EXIST')));
  });

  it('a new report cannot carry a pre-approved status change', async () => {
    await assertFails(
      setDoc(doc(publicDb(), 'hazard', 'HAZ-20261202-SNEAK'), newReport('HAZ-20261202-SNEAK', { reviewRequest: { status: 'approved' } }))
    );
  });

  it('identity fields can never be stored on the report itself', async () => {
    await assertFails(setDoc(doc(publicDb(), 'hazard', 'HAZ-20261202-NEW2'), newReport('HAZ-20261202-NEW2', { name: 'X' })));
  });

  it('a report with a clean JPEG picture is accepted', async () => {
    const db = publicDb();
    const b = writeBatch(db);
    b.set(doc(db, 'hazard', 'HAZ-20261202-PIC'), newReport('HAZ-20261202-PIC', { evidenceCount: 1 }));
    b.set(doc(db, 'hazard', 'HAZ-20261202-PIC', 'evidence', '1'), {
      name: 'evidence-1.jpg', contentType: 'image/jpeg', size: 300, data: JPEG, order: 1, createdAt: serverTimestamp()
    });
    await assertSucceeds(b.commit());
  });
});

// ---------------------------------------------------------------------------------------------
describe('malware protection (evidence)', () => {
  async function submitWithEvidence(id: string, evidence: Record<string, unknown>) {
    const db = publicDb();
    const b = writeBatch(db);
    b.set(doc(db, 'hazard', id), newReport(id, { evidenceCount: 1 }));
    b.set(doc(db, 'hazard', id, 'evidence', '1'), {
      name: 'evidence-1.jpg', contentType: 'image/jpeg', size: 300, data: JPEG, order: 1, createdAt: serverTimestamp(), ...evidence
    });
    return b.commit();
  }

  it('refuses PDFs (only converted pictures are stored)', async () => {
    await assertFails(submitWithEvidence('HAZ-20261202-PDF', { contentType: 'application/pdf', data: 'JVBERi0xLjcK' }));
  });

  it('refuses a disguised file labelled as a JPEG', async () => {
    await assertFails(submitWithEvidence('HAZ-20261202-EXE', { data: EXE_AS_BASE64 }));
  });

  it('refuses data that is not base64 after the JPEG signature', async () => {
    await assertFails(submitWithEvidence('HAZ-20261202-BAD', { data: '/9j/<script>alert(1)</script>' }));
  });

  it('refuses adding pictures to an existing case later', async () => {
    await assertFails(
      setDoc(doc(publicDb(), 'hazard', 'HAZ-20261202-EXIST', 'evidence', '1'), {
        name: 'evidence-1.jpg', contentType: 'image/jpeg', size: 300, data: JPEG, order: 1, createdAt: serverTimestamp()
      })
    );
  });

  it('refuses more pictures than the report declares', async () => {
    const db = publicDb();
    const b = writeBatch(db);
    b.set(doc(db, 'hazard', 'HAZ-20261202-CNT'), newReport('HAZ-20261202-CNT', { evidenceCount: 1 }));
    b.set(doc(db, 'hazard', 'HAZ-20261202-CNT', 'evidence', '2'), {
      name: 'evidence-2.jpg', contentType: 'image/jpeg', size: 300, data: JPEG, order: 2, createdAt: serverTimestamp()
    });
    await assertFails(b.commit());
  });
});

// ---------------------------------------------------------------------------------------------
describe('reporter identities', () => {
  const identity = (id: string, reporting = 'Named') => ({
    name: 'A Reporter', department: 'Ops', position: 'FO', contact: '0970000000', reporting, reportId: id, createdAt: serverTimestamp()
  });

  it('are stored together with a new Open/Confidential report', async () => {
    const db = publicDb();
    const b = writeBatch(db);
    b.set(doc(db, 'hazard', 'HAZ-20261202-NAMED'), newReport('HAZ-20261202-NAMED', { reporting: 'Named' }));
    b.set(doc(db, 'identities', 'HAZ-20261202-NAMED'), identity('HAZ-20261202-NAMED'));
    await assertSucceeds(b.commit());
  });

  it('must include a contact (phone or email)', async () => {
    const db = publicDb();
    const b = writeBatch(db);
    b.set(doc(db, 'hazard', 'HAZ-20261202-NOCON'), newReport('HAZ-20261202-NOCON', { reporting: 'Named' }));
    b.set(doc(db, 'identities', 'HAZ-20261202-NOCON'), { ...identity('HAZ-20261202-NOCON'), contact: '' });
    await assertFails(b.commit());
  });

  it('can never be attached to an existing (e.g. anonymous) case', async () => {
    await assertFails(setDoc(doc(publicDb(), 'identities', 'HAZ-20261202-EXIST'), identity('HAZ-20261202-EXIST')));
  });

  it('must match the report reporting mode', async () => {
    const db = publicDb();
    const b = writeBatch(db);
    b.set(doc(db, 'hazard', 'HAZ-20261202-MIX'), newReport('HAZ-20261202-MIX', { reporting: 'Anonymous' }));
    b.set(doc(db, 'identities', 'HAZ-20261202-MIX'), identity('HAZ-20261202-MIX', 'Named'));
    await assertFails(b.commit());
  });

  it('Officers cannot read identities; Managers can', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().doc('identities/HAZ-20261202-EXIST').set({ name: 'X', reporting: 'Named', reportId: 'HAZ-20261202-EXIST' });
    });
    await assertFails(getDoc(doc(as('officer'), 'identities', 'HAZ-20261202-EXIST')));
    await assertSucceeds(getDoc(doc(as('manager'), 'identities', 'HAZ-20261202-EXIST')));
  });
});

// ---------------------------------------------------------------------------------------------
describe('case changes always carry an audit entry', () => {
  it('Manager: status + notes with the audit entry succeeds', async () => {
    const db = as('manager');
    const batch = writeBatch(db);
    const ref = doc(collection(db, 'auditLog'));
    batch.set(ref, auditEntry('manager', 'HAZ-20261202-EXIST'));
    batch.update(doc(db, 'hazard', 'HAZ-20261202-EXIST'), { status: 'Under review', notes: 'Checked', auditRef: ref.id });
    await assertSucceeds(batch.commit());
  });

  it('Manager: the same change WITHOUT an audit entry is refused', async () => {
    await assertFails(updateDoc(doc(as('manager'), 'hazard', 'HAZ-20261202-EXIST'), { status: 'Under review', notes: 'x' }));
  });

  it('reusing an older audit entry is refused', async () => {
    await assertFails(
      updateDoc(doc(as('manager'), 'hazard', 'HAZ-20261202-EXIST'), { status: 'Closed', notes: '', auditRef: 'case-entry' })
    );
  });

  it('an audit entry about a different case is refused', async () => {
    await assertFails(auditedUpdate(as('officer'), 'hazard', 'HAZ-20261202-EXIST', { reviewRequest: proposal('officer') }, 'HAZ-OTHER'));
  });

  it('Viewers cannot change cases', async () => {
    const db = as('viewer');
    const batch = writeBatch(db);
    const ref = doc(collection(db, 'auditLog'));
    batch.set(ref, auditEntry('viewer', 'HAZ-20261202-EXIST'));
    batch.update(doc(db, 'hazard', 'HAZ-20261202-EXIST'), { status: 'Closed', notes: '', auditRef: ref.id });
    await assertFails(batch.commit());
  });

  it('Super Admin archive works within the rules lookup budget', async () => {
    const db = as('superadmin');
    const batch = writeBatch(db);
    const ref = doc(collection(db, 'auditLog'));
    batch.set(ref, { ...auditEntry('superadmin', 'HAZ-20261202-EXIST'), action: 'case.archived' });
    batch.update(doc(db, 'hazard', 'HAZ-20261202-EXIST'), { deleted: true, status: 'New', auditRef: ref.id });
    await assertSucceeds(batch.commit());
  });
});

// ---------------------------------------------------------------------------------------------
function proposal(who: Who, extra: Record<string, unknown> = {}) {
  return {
    status: 'pending', requestedBy: USERS[who].uid, requestedByEmail: USERS[who].email, requestedAt: serverTimestamp(),
    proposedStatus: 'Under review', proposedNotes: 'Proposed by officer', ...extra
  };
}

describe('approvals: Officers propose, Managers decide', () => {
  it('an Officer can NOT change status or notes directly, even with an audit entry', async () => {
    await assertFails(auditedUpdate(as('officer'), 'hazard', 'HAZ-20261202-EXIST', { status: 'Under review', notes: 'Checked' }));
  });

  it('an Officer can propose a status / notes change', async () => {
    await assertSucceeds(auditedUpdate(as('officer'), 'hazard', 'HAZ-20261202-EXIST', { reviewRequest: proposal('officer') }));
  });

  it('a proposal cannot change the case at the same time', async () => {
    await assertFails(
      auditedUpdate(as('officer'), 'hazard', 'HAZ-20261202-EXIST', { reviewRequest: proposal('officer'), status: 'Closed' })
    );
  });

  it('a proposal must be in the Officer’s own name and a valid status', async () => {
    await assertFails(auditedUpdate(as('officer'), 'hazard', 'HAZ-20261202-EXIST', { reviewRequest: proposal('manager') }));
    await assertFails(auditedUpdate(as('officer'), 'hazard', 'HAZ-20261202-EXIST', { reviewRequest: proposal('officer', { proposedStatus: 'Done' }) }));
  });

  it('only one proposal can wait at a time', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().doc('hazard/HAZ-20261202-EXIST').update({ reviewRequest: { status: 'pending', requestedBy: 'x' } });
    });
    await assertFails(auditedUpdate(as('officer'), 'hazard', 'HAZ-20261202-EXIST', { reviewRequest: proposal('officer') }));
  });

  it('a Manager approves: the proposed status and notes are applied', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().doc('hazard/HAZ-20261202-EXIST').update({
        reviewRequest: { status: 'pending', requestedBy: USERS.officer.uid, proposedStatus: 'Closed', proposedNotes: 'Done' }
      });
    });
    const db = as('manager');
    const batch = writeBatch(db);
    const ref = doc(collection(db, 'auditLog'));
    batch.set(ref, { ...auditEntry('manager', 'HAZ-20261202-EXIST'), action: 'case.review-approved' });
    batch.update(doc(db, 'hazard', 'HAZ-20261202-EXIST'), {
      status: 'Closed', notes: 'Done', auditRef: ref.id,
      reviewRequest: { status: 'approved', requestedBy: USERS.officer.uid, proposedStatus: 'Closed', proposedNotes: 'Done', decidedBy: USERS.manager.uid }
    });
    await assertSucceeds(batch.commit());
  });

  it('a Viewer can not propose changes', async () => {
    const db = as('viewer');
    const batch = writeBatch(db);
    const ref = doc(collection(db, 'auditLog'));
    batch.set(ref, auditEntry('viewer', 'HAZ-20261202-EXIST'));
    batch.update(doc(db, 'hazard', 'HAZ-20261202-EXIST'), { reviewRequest: proposal('viewer'), auditRef: ref.id });
    await assertFails(batch.commit());
  });

  it('an Officer can ask for a case to be archived (deletion request)', async () => {
    await assertSucceeds(
      auditedUpdate(as('officer'), 'hazard', 'HAZ-20261202-EXIST', {
        deletionRequest: { status: 'pending', requestedBy: USERS.officer.uid, requestedByEmail: USERS.officer.email, requestedAt: serverTimestamp(), reason: 'Duplicate' }
      })
    );
  });
});

// ---------------------------------------------------------------------------------------------
describe('audit log', () => {
  it('a CMS user can add an entry in their own name', async () => {
    await assertSucceeds(setDoc(doc(as('officer'), 'auditLog', 'e1'), auditEntry('officer', 'x')));
  });

  it('nobody can write an entry in someone else’s name', async () => {
    await assertFails(setDoc(doc(as('officer'), 'auditLog', 'e2'), auditEntry('manager', 'x')));
  });

  it('the time must be the server time', async () => {
    await assertFails(setDoc(doc(as('officer'), 'auditLog', 'e3'), { ...auditEntry('officer', 'x'), at: new Date('2020-01-01') }));
  });

  it('a failed sign-in can be recorded without signing in', async () => {
    await assertSucceeds(
      setDoc(doc(publicDb(), 'auditLog', 'e4'), {
        ...auditEntry('officer', 'x@zn.test'),
        actorUid: '', actorRole: '', actorEmail: 'x@zn.test', action: 'session.sign-in-failed', outcome: 'failure', targetType: 'session', details: { reason: 'wrong password' }
      })
    );
  });

  it('nothing else can be recorded without signing in', async () => {
    await assertFails(setDoc(doc(publicDb(), 'auditLog', 'e5'), { ...auditEntry('officer', 'x'), actorUid: '', actorRole: '' }));
  });

  it('entries can never be edited or deleted, not even by a Super Admin', async () => {
    await assertFails(updateDoc(doc(as('superadmin'), 'auditLog', 'case-entry'), { summary: 'changed' }));
    await assertFails(deleteDoc(doc(as('superadmin'), 'auditLog', 'case-entry')));
  });

  it('Managers read case history only; Super Admins read everything; Officers nothing', async () => {
    await assertSucceeds(getDoc(doc(as('manager'), 'auditLog', 'case-entry')));
    await assertFails(getDoc(doc(as('manager'), 'auditLog', 'account-entry')));
    await assertSucceeds(getDoc(doc(as('superadmin'), 'auditLog', 'account-entry')));
    await assertFails(getDoc(doc(as('officer'), 'auditLog', 'case-entry')));
  });

  it('a Manager’s case-history query works, a full-log query is refused', async () => {
    const db = as('manager');
    await assertSucceeds(
      getDocs(query(collection(db, 'auditLog'), where('targetType', '==', 'case'), where('targetId', '==', 'HAZ-20261202-EXIST')))
    );
    await assertFails(getDocs(collection(db, 'auditLog')));
  });
});

// ---------------------------------------------------------------------------------------------
describe('permanent deletion', () => {
  it('needs the deletion record first, and a Super Admin', async () => {
    await assertFails(deleteDoc(doc(as('superadmin'), 'hazard', 'HAZ-20261202-EXIST')));
    await assertSucceeds(
      setDoc(doc(as('superadmin'), 'caseDeletions', 'HAZ-20261202-EXIST'), {
        reportId: 'HAZ-20261202-EXIST', form: 'hazard', deletedBy: USERS.superadmin.uid, deletedByEmail: USERS.superadmin.email, deletedAt: serverTimestamp(), reason: 'Duplicate'
      })
    );
    await assertFails(deleteDoc(doc(as('manager'), 'hazard', 'HAZ-20261202-EXIST')));
    await assertSucceeds(deleteDoc(doc(as('superadmin'), 'hazard', 'HAZ-20261202-EXIST')));
  });

  it('deletion records can never be changed', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().doc('caseDeletions/X').set({ reportId: 'X', reason: 'r' });
    });
    await assertFails(updateDoc(doc(as('superadmin'), 'caseDeletions', 'X'), { reason: 'other' }));
    await assertFails(deleteDoc(doc(as('superadmin'), 'caseDeletions', 'X')));
  });
});

// ---------------------------------------------------------------------------------------------
describe('accounts', () => {
  it('a blocked user loses access', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().doc(`admins/${USERS.officer.uid}`).update({ enabled: false });
    });
    await assertFails(getDoc(doc(as('officer'), 'hazard', 'HAZ-20261202-EXIST')));
  });

  it('a user locked after 5 wrong passwords loses access', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().doc(`signInLocks/${USERS.officer.email}`).set({ locked: true, failures: 5 });
    });
    await assertFails(getDoc(doc(as('officer'), 'hazard', 'HAZ-20261202-EXIST')));
  });

  it('when 2FA is required, a session without the code is refused', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().doc('settings/security').set({ require2fa: true });
    });
    await assertFails(getDoc(doc(as('officer'), 'hazard', 'HAZ-20261202-EXIST')));
    const with2fa = env
      .authenticatedContext(USERS.officer.uid, {
        email: USERS.officer.email,
        auth_time: Math.floor(Date.now() / 1000) - 60,
        firebase: { sign_in_provider: 'password', sign_in_second_factor: 'totp' } as any
      })
      .firestore() as unknown as Firestore;
    await assertSucceeds(getDoc(doc(with2fa, 'hazard', 'HAZ-20261202-EXIST')));
  });

  it('a session older than 12 hours is refused', async () => {
    const old = env
      .authenticatedContext(USERS.officer.uid, { email: USERS.officer.email, auth_time: Math.floor(Date.now() / 1000) - 13 * 3600 })
      .firestore() as unknown as Firestore;
    await assertFails(getDoc(doc(old, 'hazard', 'HAZ-20261202-EXIST')));
  });

  it('nobody can make themselves a Super Admin', async () => {
    await assertFails(updateDoc(doc(as('manager'), 'admins', USERS.manager.uid), { role: 'superadmin' }));
  });
});
