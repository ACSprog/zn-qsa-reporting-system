import { describe, expect, it } from 'vitest';
import { buildCsv, objectsToRows, safeCsvCell } from '../../src/lib/spreadsheet';

describe('CSV export (formula injection protection)', () => {
  it.each(['=HYPERLINK("http://evil")', '+cmd|calc', '-2+3', '@SUM(A1)', '\tx', '\rx'])('neutralises %s', (v) => {
    expect(safeCsvCell(v).replace(/^"/, '')).toMatch(/^'/);
  });

  it('leaves normal text and numbers alone', () => {
    expect(safeCsvCell('Ramp at KKIA')).toBe('Ramp at KKIA');
    expect(safeCsvCell(42)).toBe('42');
    expect(safeCsvCell(null)).toBe('');
  });

  it('quotes commas, quotes and new lines', () => {
    expect(safeCsvCell('a,b')).toBe('"a,b"');
    expect(safeCsvCell('say "hi"')).toBe('"say ""hi"""');
    expect(safeCsvCell('line1\nline2')).toBe('"line1\nline2"');
  });

  it('builds a UTF-8 CSV with a BOM and CRLF rows', () => {
    const csv = buildCsv([['A', 'B'], ['1', '=2']]);
    expect(csv.startsWith('﻿')).toBe(true);
    expect(csv).toBe("﻿A,B\r\n1,'=2");
  });

  it('turns objects into a header row plus value rows', () => {
    expect(objectsToRows([{ a: 1, b: 'x' }, { a: 2, b: 'y' }])).toEqual([['a', 'b'], [1, 'x'], [2, 'y']]);
    expect(objectsToRows([])).toEqual([]);
  });
});
