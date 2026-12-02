/**
 * Spreadsheet downloads (Excel .xlsx and CSV) for the CMS exports.
 *
 * Uses "write-excel-file", a small write-only library. It replaced SheetJS ("xlsx") from npm,
 * whose published version has unfixed high-severity advisories (prototype pollution, ReDoS).
 *
 * Security: CSV cells that start with = + - @ (or a tab / carriage return) are prefixed with an
 * apostrophe so that Excel shows them as text instead of running them as formulas
 * ("CSV / formula injection", OWASP). Report text comes from the public form, so this matters.
 * The .xlsx writer always stores strings as text, never as formulas.
 */
import writeXlsxFile from 'write-excel-file/universal';
import type { SheetData } from 'write-excel-file/universal';

export type CellValue = string | number | boolean | null | undefined;

export interface SheetSpec {
  /** Tab name (Excel allows at most 31 characters) */
  name: string;
  /** Rows of cells; with boldFirstRow the first row is the header */
  rows: CellValue[][];
  /** Column widths in characters */
  widths?: number[];
  /** Make the first row bold and keep it visible when scrolling (default true) */
  boldFirstRow?: boolean;
}

/** Turns a list of objects into a header row followed by one row per object. */
export function objectsToRows(objects: Record<string, CellValue>[]): CellValue[][] {
  if (!objects.length) return [];
  const headers = Object.keys(objects[0]);
  return [headers, ...objects.map((o) => headers.map((h) => o[h]))];
}

/** Neutralises a cell that Excel would otherwise treat as a formula (CSV only). */
export function safeCsvCell(value: CellValue): string {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Builds CSV text (UTF-8 with BOM so Excel shows accents and arrows correctly). */
export function buildCsv(rows: CellValue[][]): string {
  return '﻿' + rows.map((r) => r.map(safeCsvCell).join(',')).join('\r\n');
}

function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Downloads a CSV file. */
export function downloadCsv(fileName: string, rows: CellValue[][]) {
  saveBlob(new Blob([buildCsv(rows)], { type: 'text/csv;charset=utf-8' }), fileName);
}

function toSheetData(rows: CellValue[][], boldFirstRow: boolean): SheetData {
  return rows.map((row, r) =>
    row.map((v) => {
      if (v === null || v === undefined || v === '') return null;
      const value = typeof v === 'number' || typeof v === 'boolean' ? v : String(v);
      return r === 0 && boldFirstRow ? { value, fontWeight: 'bold' as const } : { value };
    })
  );
}

/** Downloads an .xlsx workbook with one or more sheets. */
export async function downloadXlsx(fileName: string, sheets: SheetSpec[]): Promise<void> {
  const blob = await writeXlsxFile(
    sheets.map((s) => {
      const bold = s.boldFirstRow !== false;
      return {
        data: toSheetData(s.rows, bold),
        sheet: s.name.slice(0, 31),
        columns: s.widths ? s.widths.map((width) => ({ width })) : undefined,
        stickyRowsCount: bold ? 1 : undefined
      };
    })
  ).toBlob();
  saveBlob(blob, fileName);
}
