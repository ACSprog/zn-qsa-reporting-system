import { describe, expect, it } from 'vitest';
import { FORMS_META, getFormFields, isFieldVisible } from '../../src/config/fields';
import { EXCEL_TABLE_FOR_FORM, buildExcelRow, getExcelHeadersForForm } from '../../src/config/excelMapping';
import { generateReportId, stripIdentityIfAnonymous } from '../../src/lib/idGenerator';
import { effectiveForm, occurrenceKind, reportingLabel } from '../../src/lib/display';
import { ACTIVE_FORMS } from '../../src/types';

describe('case numbers', () => {
  it.each(ACTIVE_FORMS)('%s numbers start with the form prefix and the date', (form) => {
    const id = generateReportId(form, new Date(2026, 11, 2));
    expect(id).toMatch(new RegExp(`^${FORMS_META[form].prefix}-20261202-[A-HJ-NP-Z2-9]{5}$`));
  });

  it('are random', () => {
    const ids = new Set(Array.from({ length: 500 }, () => generateReportId('hazard')));
    expect(ids.size).toBe(500);
  });

  it('match the prefixes the security rules expect (HAZ, IA, SC)', () => {
    expect(ACTIVE_FORMS.map((f) => FORMS_META[f].prefix)).toEqual(['HAZ', 'IA', 'SC']);
  });
});

describe('anonymous reports', () => {
  it('blank every identity field', () => {
    const out = stripIdentityIfAnonymous({ name: 'X', department: 'D', position: 'P', contact: 'C', location: 'L' }, 'Anonymous');
    expect([out.name, out.department, out.position, out.contact]).toEqual(['', '', '', '']);
    expect(out.location).toBe('L');
  });

  it('keep the identity for Open and Confidential reports', () => {
    expect(stripIdentityIfAnonymous({ name: 'X' }, 'Confidential').name).toBe('X');
  });
});

describe('form definitions', () => {
  it.each(ACTIVE_FORMS)('%s does not ask flight / aircraft details (removed by QSA review)', (form) => {
    expect(FORMS_META[form].askFlightDetails).toBe(false);
  });

  it('the Accident / Incident form no longer asks "incident or accident?"', () => {
    const visible = getFormFields('occurrence').filter((f) => isFieldVisible(f, {}));
    expect(visible.find((f) => f.key === 'occurrenceType')).toBeUndefined();
  });

  it('retired fields are never shown', () => {
    for (const form of ACTIVE_FORMS) {
      for (const f of getFormFields(form)) if ((f as any).retired) expect(isFieldVisible(f, {})).toBe(false);
    }
  });
});

describe('Excel mapping (Power Automate)', () => {
  it('every active form writes to its own table', () => {
    expect(EXCEL_TABLE_FOR_FORM.hazard).toBe('tblHazard');
    expect(EXCEL_TABLE_FOR_FORM.occurrence).toBe('tblOccurrence');
    expect(EXCEL_TABLE_FOR_FORM.concern).toBe('tblConcern');
  });

  it.each(ACTIVE_FORMS)('%s rows have a Report ID and one value per header', (form) => {
    const row = buildExcelRow(form, { reportId: 'X-1', location: 'KKIA' });
    expect(row['Report ID']).toBe('X-1');
    expect(Object.keys(row)).toEqual(getExcelHeadersForForm(form).map((h) => h.header));
    for (const v of Object.values(row)) expect(typeof v).toBe('string');
  });

  it('the removed "Incident or Accident" column is gone', () => {
    expect(getExcelHeadersForForm('occurrence').map((h) => h.header)).not.toContain('Incident or Accident');
  });
});

describe('display helpers', () => {
  it('a moved case shows under its new type', () => {
    expect(effectiveForm({ form: 'hazard', reclassifiedTo: 'concern' } as any)).toBe('concern');
    expect(effectiveForm({ form: 'hazard' } as any)).toBe('hazard');
  });

  it('new Accident / Incident cases have no sub-kind; old ones keep theirs', () => {
    expect(occurrenceKind({ form: 'occurrence' } as any)).toBeNull();
    expect(occurrenceKind({ form: 'occurrence', occurrenceType: 'Accident' } as any)).toBe('Accident');
    expect(occurrenceKind({ form: 'accident' } as any)).toBe('Accident');
  });

  it('"Named" is shown as "Open"', () => {
    expect(reportingLabel('Named')).toBe('Open');
  });
});
