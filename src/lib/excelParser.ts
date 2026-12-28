import * as XLSX from 'xlsx';
import {
  detectHeaderRowAndMapping,
  extractRowsFromDocument,
  inferBankName,
  parseDateToIso,
  type ParsedCsvDocument,
} from './csvParser.ts';

export interface ExtractedExcelSheet {
  name: string;
  rawLines: string[][];
  detectedRowsCount: number;
}

export interface ExtractedExcelData {
  fileName: string;
  inferredBank: string;
  sheets: ExtractedExcelSheet[];
  defaultSheetIndex: number;
}

const EXCEL_EXT_RX = /\.(xlsx|xls|xlsm|xlsb|ods)$/i;
const EXCEL_MIME_TYPES = new Set([
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'application/vnd.ms-excel.sheet.macroenabled.12',
  'application/vnd.ms-excel.sheet.binary.macroenabled.12',
  'application/vnd.oasis.opendocument.spreadsheet',
]);

export function isExcelFile(file: File): boolean {
  return EXCEL_EXT_RX.test(file.name) || EXCEL_MIME_TYPES.has(file.type.toLowerCase());
}

function formatDateParts(year: number, month: number, day: number): string | null {
  if (year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function getSsf(): typeof XLSX.SSF | undefined {
  const mod = XLSX as unknown as { SSF?: typeof XLSX.SSF; default?: { SSF?: typeof XLSX.SSF } };
  return mod.SSF ?? mod.default?.SSF;
}

const DATE_LIKE_TEXT_RX = /^\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}(?:\s|$)/;

function excelSerialToIso(serial: number, date1904: boolean): string | null {
  if (!Number.isFinite(serial) || serial < 25000 || serial > 80000) return null;
  const ssf = getSsf();
  if (ssf?.parse_date_code) {
    const parsed = ssf.parse_date_code(serial, { date1904 });
    if (parsed) {
      return formatDateParts(parsed.y, parsed.m, parsed.d);
    }
  }
  const epochOffset = date1904 ? 24107 : 25569;
  const utcMs = Math.round((serial - epochOffset) * 86_400_000) + 30_000;
  const d = new Date(utcMs);
  return formatDateParts(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

function formatExcelCell(cell: XLSX.CellObject | undefined, date1904: boolean): string {
  if (!cell || cell.v === undefined || cell.v === null) return '';

  if (cell.t === 'd' && cell.v instanceof Date && !Number.isNaN(cell.v.getTime())) {
    // 30s tolerance prevents 23:59:59.999Z floating-point drift without shifting late-evening timestamps
    const adjusted = new Date(cell.v.getTime() + 30_000);
    return (
      formatDateParts(adjusted.getUTCFullYear(), adjusted.getUTCMonth() + 1, adjusted.getUTCDate()) || ''
    );
  }

  if (cell.t === 'n' && typeof cell.v === 'number') {
    const ssf = getSsf();
    const fmt = typeof cell.z === 'string' ? cell.z : '';
    const isDateFormatted = fmt && ssf?.is_date ? ssf.is_date(fmt) : false;
    const displayLooksLikeDate = typeof cell.w === 'string' && DATE_LIKE_TEXT_RX.test(cell.w.trim());

    if (isDateFormatted || displayLooksLikeDate) {
      const iso = excelSerialToIso(cell.v, date1904);
      if (iso) return iso;
    }

    // Fallback: formatted display text looks like a textual date (e.g. "28 nov 2026")
    if (cell.w && cell.v >= 25000 && cell.v <= 80000) {
      const isoFromFormatted = parseDateToIso(cell.w);
      if (isoFromFormatted) return isoFromFormatted;
    }

    // Preserve exact numeric value with dot decimal separator so parseLocalizedAmount never misinterprets locale
    return Number.isFinite(cell.v) ? String(cell.v) : '';
  }

  if (cell.t === 'b') {
    return cell.v ? 'TRUE' : 'FALSE';
  }

  if (typeof cell.v === 'string') {
    return cell.v.replace(/\s+/g, ' ').trim();
  }

  return typeof cell.w === 'string' ? cell.w.replace(/\s+/g, ' ').trim() : '';
}

function extractSheetRows(sheet: XLSX.WorkSheet, date1904: boolean): string[][] {
  const ref = sheet['!ref'];
  if (!ref) return [];

  const range = XLSX.utils.decode_range(ref);
  const maxRows = Math.min(range.e.r, range.s.r + 25000);
  const maxCols = Math.min(range.e.c, range.s.c + 60);

  const rows: string[][] = [];

  for (let r = range.s.r; r <= maxRows; r++) {
    const row: string[] = [];
    let lastNonEmpty = -1;

    for (let c = range.s.c; c <= maxCols; c++) {
      const addr = XLSX.utils.encode_cell({ r, c });
      const val = formatExcelCell(sheet[addr] as XLSX.CellObject | undefined, date1904);
      row.push(val);
      if (val.length > 0) {
        lastNonEmpty = row.length - 1;
      }
    }

    if (lastNonEmpty >= 0) {
      rows.push(row.slice(0, lastNonEmpty + 1));
    }
  }

  return rows;
}

export function buildExcelDocumentFromSheet(
  excelData: ExtractedExcelData,
  sheetIndex: number,
  forcedHeaderRowIndex?: number,
): ParsedCsvDocument {
  const clampedIdx = Math.max(0, Math.min(sheetIndex, Math.max(0, excelData.sheets.length - 1)));
  const sheet = excelData.sheets[clampedIdx];
  const rawLines = sheet?.rawLines || [];
  const mapping = detectHeaderRowAndMapping(rawLines, 'Excel', forcedHeaderRowIndex);
  const headers = rawLines[mapping.headerRowIndex] || [];

  return {
    fileName: excelData.fileName,
    inferredBank: excelData.inferredBank,
    rawLines,
    headers,
    mapping,
    sourceType: 'excel',
    excelSheetName: sheet?.name || 'Hoja 1',
    excelSheetNames: excelData.sheets.map((s) => s.name),
    excelSheetIndex: clampedIdx,
  };
}

export async function parseExcelFile(file: File): Promise<{
  doc: ParsedCsvDocument;
  excelData: ExtractedExcelData;
}> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, {
    type: 'array',
    cellDates: true,
    cellNF: true,
    cellText: true,
  });

  const date1904 = Boolean(workbook.Workbook?.WBProps?.date1904);
  const sheets: ExtractedExcelSheet[] = [];
  const bankSampleParts: string[] = [];

  for (const name of workbook.SheetNames) {
    const ws = workbook.Sheets[name];
    if (!ws) continue;
    const rawLines = extractSheetRows(ws, date1904);
    if (rawLines.length === 0) continue;

    if (bankSampleParts.length < 2) {
      bankSampleParts.push(
        rawLines
          .slice(0, 15)
          .map((r) => r.join(' '))
          .join(' '),
      );
    }

    const mapping = detectHeaderRowAndMapping(rawLines, 'Excel');
    const tempDoc: ParsedCsvDocument = {
      fileName: file.name,
      inferredBank: '',
      rawLines,
      headers: rawLines[mapping.headerRowIndex] || [],
      mapping,
      sourceType: 'excel',
    };
    const detectedRowsCount = extractRowsFromDocument(tempDoc).length;

    sheets.push({
      name,
      rawLines,
      detectedRowsCount,
    });
  }

  let defaultSheetIndex = 0;
  let bestCount = -1;
  for (let i = 0; i < sheets.length; i++) {
    if (sheets[i].detectedRowsCount > bestCount) {
      bestCount = sheets[i].detectedRowsCount;
      defaultSheetIndex = i;
    }
  }

  const inferredBank = inferBankName(file.name, bankSampleParts.join(' '));
  const excelData: ExtractedExcelData = {
    fileName: file.name,
    inferredBank,
    sheets,
    defaultSheetIndex,
  };

  const doc = buildExcelDocumentFromSheet(excelData, defaultSheetIndex);
  return { doc, excelData };
}
