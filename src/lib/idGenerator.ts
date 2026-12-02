/**
 * Case numbers and small report helpers: generates case numbers such as HAZ-20261202-K7Q2M,
 * blanks identity fields for anonymous reports, and picks the category shown in lists.
 */
import { FormType, ReportingType } from '../types';
import { FORMS_META } from '../config/fields';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** New case number: <prefix>-<YYYYMMDD>-<5 random characters>, e.g. HAZ-20261202-K7Q2M. */
export function generateReportId(form: FormType, dateObj: Date = new Date()): string {
  const prefix = FORMS_META[form]?.prefix || 'SAF';
  
  const yyyy = dateObj.getFullYear();
  const mm = String(dateObj.getMonth() + 1).padStart(2, '0');
  const dd = String(dateObj.getDate()).padStart(2, '0');
  const dateStr = `${yyyy}${mm}${dd}`;

  // Cryptographically random part: 32 letters/digits (no 0/O/1/I to avoid misreading).
  // 256 is a multiple of 32, so taking each byte modulo 32 has no bias.
  const randomBytes = new Uint8Array(5);
  globalThis.crypto.getRandomValues(randomBytes);
  let randomPart = '';
  for (let i = 0; i < 5; i++) randomPart += ALPHABET[randomBytes[i] % ALPHABET.length];

  return `${prefix}-${dateStr}-${randomPart}`;
}

/**
 * Ensures reporter identity fields are completely blanked out when reporting is Anonymous.
 */
export function stripIdentityIfAnonymous<T extends Record<string, any>>(
  data: T,
  reporting: ReportingType
): T {
  if (reporting === 'Anonymous') {
    return {
      ...data,
      name: '',
      department: '',
      position: '',
      contact: ''
    };
  }
  return data;
}

/**
 * Extracts standard routing category based on Section 4:
 * hazardCategory for Hazard, incidentType for Incident, concernCategory for Concern, '' for Accident.
 */
export function getCategoryForForm(form: FormType, data: Record<string, any>): string {
  switch (form) {
    case 'hazard':
      return data.hazardCategory || '';
    case 'occurrence':
      return [data.occurrenceType, data.incidentType].filter(Boolean).join(': ');
    case 'incident':
      return data.incidentType || '';
    case 'concern':
      return data.concernCategory || '';
    case 'accident':
      return '';
    default:
      return '';
  }
}
