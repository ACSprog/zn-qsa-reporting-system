// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { actionLabel, changeRows, describeChanges } from '../../src/lib/audit';
import { buildCasePackHtml } from '../../src/lib/casePack';
import { APP_ENV, AUTHENTICATOR_ISSUER } from '../../src/config/env';

describe('audit trail helpers', () => {
  it('turns before/after details into readable rows', () => {
    const d = { before_status: 'New', after_status: 'Under review', before_notes: '', after_notes: 'Checked', reason: 'x' };
    expect(changeRows(d)).toEqual([
      { field: 'Status', before: 'New', after: 'Under review' },
      { field: 'Notes', before: '(blank)', after: 'Checked' }
    ]);
    expect(describeChanges(d).other).toBe('Reason: x');
  });

  it('labels known actions and passes unknown ones through', () => {
    expect(actionLabel('case.identity-viewed')).toBe('Viewed reporter identity');
    expect(actionLabel('something.new')).toBe('something.new');
  });
});

describe('case audit pack', () => {
  const evil = '<img src=x onerror=alert(1)><script>alert(2)</script>';
  const report: any = {
    reportId: 'HAZ-20261202-ABCDE',
    form: 'hazard',
    reporting: 'Confidential',
    status: 'Under review',
    notes: evil,
    location: evil,
    whatIsHazard: evil,
    createdAt: new Date('2026-12-02T08:00:00Z'),
    evidenceCount: 0,
    // identity fields must never appear, even if present on the object
    name: 'Secret Person',
    contact: '0977000000'
  };
  const history: any[] = [
    {
      id: '1', at: new Date('2026-12-02T09:00:00Z'), actorUid: 'u', actorEmail: 'o@zn.test', actorRole: 'Officer',
      action: 'case.review', outcome: 'success', device: 'Chrome', targetType: 'case', targetId: report.reportId,
      summary: evil, details: { before_notes: '', after_notes: evil }
    }
  ];
  const html = buildCasePackHtml(report, history, 'super@zn.test', 'Super Admin');

  it('escapes reporter-supplied text (no script can run in the pack)', () => {
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('<script>alert');
    expect(html).toContain('&lt;script&gt;');
  });

  it('never includes the reporter identity', () => {
    expect(html).not.toContain('Secret Person');
    expect(html).not.toContain('0977000000');
    expect(html).toContain('Withheld from this pack');
  });

  it('includes the case number, history and server-time statement', () => {
    expect(html).toContain('HAZ-20261202-ABCDE');
    expect(html).toContain('Updated status / notes');
    expect(html).toContain('2026-12-02 09:00:00 UTC');
    expect(html).toContain('A.8.15');
  });
});

describe('environment', () => {
  it('defaults to TEST when VITE_APP_ENV is not "live"; same authenticator name everywhere', () => {
    expect(APP_ENV).toBe('test');
    expect(AUTHENTICATOR_ISSUER).toBe('Zambia Airways QSA');
  });
});
