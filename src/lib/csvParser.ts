import type { ParsedCsvRow } from '../shared/types.ts';

export interface ColumnMapping {
  headerRowIndex: number;
  delimiter: string;
  dateCol: number;
  descCol: number;
  extraDescCol: number; // -1 if none
  amountMode: 'single' | 'split';
  amountCol: number;
  debitCol: number;
  creditCol: number;
  currencyCol: number; // -1 if none
}

export interface PdfLineSummary {
  index: number;
  page: number;
  text: string;
  isHeaderCandidate: boolean;
  isTransactionCandidate: boolean;
}

export interface ParsedCsvDocument {
  fileName: string;
  inferredBank: string;
  rawLines: string[][];
  headers: string[];
  mapping: ColumnMapping;
  sourceType?: 'csv' | 'excel' | 'pdf';
  excelSheetName?: string;
  excelSheetNames?: string[];
  excelSheetIndex?: number;
  pdfPageCount?: number;
  pdfTableStartLine?: number;
  pdfLines?: PdfLineSummary[];
}

export async function readCsvFileText(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const utf8 = new TextDecoder('utf-8', { fatal: false }).decode(buffer);
  if (utf8.includes('\uFFFD')) {
    return new TextDecoder('windows-1252').decode(buffer);
  }
  return utf8.replace(/^\uFEFF/, '');
}

function splitCsvLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function detectDelimiter(text: string): string {
  const sampleLines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .slice(0, 25);

  const candidates = [';', ',', '\t', '|'];
  let best = ';';
  let bestScore = -1;

  for (const delim of candidates) {
    const counts = sampleLines.map((line) => splitCsvLine(line, delim).length);
    const multiColLines = counts.filter((c) => c >= 3);
    if (multiColLines.length === 0) continue;
    const freq = new Map<number, number>();
    for (const c of multiColLines) {
      freq.set(c, (freq.get(c) || 0) + 1);
    }
    const maxConsistency = Math.max(...freq.values());
    const score = maxConsistency * 10 + multiColLines.length;
    if (score > bestScore) {
      bestScore = score;
      best = delim;
    }
  }

  return best;
}

export function normalizeHeader(h: string): string {
  return h
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function findColumnIndex(headers: string[], patterns: RegExp[], exclude?: number[]): number {
  for (const rx of patterns) {
    const idx = headers.findIndex((h, i) => !(exclude || []).includes(i) && rx.test(normalizeHeader(h)));
    if (idx !== -1) return idx;
  }
  return -1;
}

export function detectHeaderRowAndMapping(
  rawLines: string[][],
  delimiter: string,
  forcedHeaderRowIndex?: number,
): ColumnMapping {
  let bestRow = 0;

  if (
    typeof forcedHeaderRowIndex === 'number' &&
    forcedHeaderRowIndex >= 0 &&
    forcedHeaderRowIndex < rawLines.length
  ) {
    bestRow = forcedHeaderRowIndex;
  } else {
    let bestScore = -1;
    const limit = Math.min(rawLines.length, 50);
    for (let i = 0; i < limit; i++) {
      const row = rawLines[i];
      const nonEmptyCount = row.filter((c) => c.trim().length > 0).length;
      if (nonEmptyCount < 3) continue;
      const norm = row.map(normalizeHeader);
      let score = 0;
      if (norm.some((c) => /^(fecha|f\.?\s*oper|f\.?\s*cont|date|started date|booking date|fecha valor)/.test(c))) {
        score += 3;
      }
      if (norm.some((c) => /(concepto|descrip|movimiento|detalle|operacion|description|merchant|payee|asunto)/.test(c))) {
        score += 3;
      }
      if (norm.some((c) => /(importe|cantidad|amount|monto|cargo|abono|debe|haber|euros)/.test(c))) {
        score += 3;
      }
      if (score > bestScore) {
        bestScore = score;
        bestRow = i;
      }
    }
  }

  const headers = rawLines[bestRow] || [];

  const dateCol = Math.max(
    0,
    findColumnIndex(headers, [
      /^fecha\s*oper/,
      /^f\.?\s*oper/,
      /^fecha\s*contable/,
      /^f\.?\s*cont/,
      /^fecha$/,
      /^completed date/,
      /^started date/,
      /^booking date/,
      /^date$/,
      /fecha/,
      /date/,
    ]),
  );

  const descCol = Math.max(
    0,
    findColumnIndex(
      headers,
      [
        /^concepto$/,
        /^descripcion$/,
        /^description$/,
        /^movimiento$/,
        /^detalle$/,
        /^operacion$/,
        /concepto/,
        /descrip/,
        /merchant/,
        /payee/,
        /movimiento/,
        /asunto/,
      ],
      [dateCol],
    ),
  );

  const extraDescCol = findColumnIndex(
    headers,
    [/mas datos/, /observaciones/, /ampliacion/, /notas/, /memo/, /reference/, /referencia/, /comentario/],
    [dateCol, descCol],
  );

  const amountCol = findColumnIndex(
    headers,
    [/^importe$/, /^amount$/, /^cantidad$/, /^monto$/, /importe/, /amount/, /euros/],
    [dateCol, descCol, extraDescCol],
  );

  const debitCol = findColumnIndex(
    headers,
    [/^cargo$/, /^debe$/, /^gasto$/, /^debit$/, /cargo/, /debe/, /salida/],
    [dateCol, descCol, extraDescCol],
  );

  const creditCol = findColumnIndex(
    headers,
    [/^abono$/, /^haber$/, /^ingreso$/, /^credit$/, /abono/, /haber/, /entrada/],
    [dateCol, descCol, extraDescCol, debitCol],
  );

  const currencyCol = findColumnIndex(headers, [/^divisa$/, /^moneda$/, /^currency$/, /divisa/, /moneda/]);

  const useSplit = amountCol === -1 && debitCol !== -1 && creditCol !== -1;

  let resolvedAmountCol = amountCol;
  if (resolvedAmountCol === -1) {
    const nonSaldoIdx = headers.findIndex(
      (h, idx) =>
        idx !== dateCol &&
        idx !== descCol &&
        idx !== extraDescCol &&
        idx !== currencyCol &&
        h.trim().length > 0 &&
        !/(saldo|balance|fecha|date|valor|divisa|moneda)/.test(normalizeHeader(h)),
    );
    resolvedAmountCol =
      nonSaldoIdx !== -1 ? nonSaldoIdx : Math.min(Math.max(0, headers.length - 1), Math.max(0, descCol + 1));
  }

  return {
    headerRowIndex: bestRow,
    delimiter,
    dateCol,
    descCol,
    extraDescCol,
    amountMode: useSplit ? 'split' : 'single',
    amountCol: resolvedAmountCol,
    debitCol: debitCol !== -1 ? debitCol : 0,
    creditCol: creditCol !== -1 ? creditCol : 0,
    currencyCol,
  };
}

export function inferBankName(fileName: string, text: string): string {
  const combined = `${fileName} ${text.slice(0, 600)}`.toLowerCase();
  if (combined.includes('bbva')) return 'BBVA';
  if (combined.includes('santander')) return 'Santander';
  if (combined.includes('caixabank') || combined.includes('lacaixa')) return 'CaixaBank';
  if (combined.includes('sabadell')) return 'Banco Sabadell';
  if (combined.includes('openbank')) return 'Openbank';
  if (combined.includes('bankinter')) return 'Bankinter';
  if (combined.includes('revolut')) return 'Revolut';
  if (combined.includes('n26')) return 'N26';
  if (combined.includes('wise')) return 'Wise';
  if (combined.includes('ing ') || combined.includes('ing_direct') || combined.includes('ing-')) return 'ING';
  if (combined.includes('unicaja')) return 'Unicaja';
  if (combined.includes('ibercaja')) return 'Ibercaja';
  if (combined.includes('abanca')) return 'Abanca';
  return fileName.replace(/\.[^.]+$/, '').slice(0, 32) || 'Mi Banco';
}

export function parseCsvDocument(fileName: string, text: string): ParsedCsvDocument {
  const delimiter = detectDelimiter(text);
  const rawLines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => splitCsvLine(line, delimiter));

  const mapping = detectHeaderRowAndMapping(rawLines, delimiter);
  const headers = rawLines[mapping.headerRowIndex] || [];

  return {
    fileName,
    inferredBank: inferBankName(fileName, text),
    rawLines,
    headers,
    mapping,
    sourceType: 'csv',
  };
}

const MONTH_TOKEN_MAP: Record<string, number> = {
  ene: 1,
  enero: 1,
  jan: 1,
  january: 1,
  feb: 2,
  febrero: 2,
  february: 2,
  mar: 3,
  marzo: 3,
  march: 3,
  abr: 4,
  abril: 4,
  apr: 4,
  april: 4,
  may: 5,
  mayo: 5,
  jun: 6,
  junio: 6,
  june: 6,
  jul: 7,
  julio: 7,
  july: 7,
  ago: 8,
  agosto: 8,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  septiembre: 9,
  september: 9,
  oct: 10,
  octubre: 10,
  october: 10,
  nov: 11,
  noviembre: 11,
  november: 11,
  dic: 12,
  diciembre: 12,
  dec: 12,
  december: 12,
};

export function parseDateToIso(raw: string, fallbackYear?: number): string | null {
  const cleaned = raw.trim().replace(/^["']|["']$/g, '');
  if (!cleaned) return null;

  // YYYY-MM-DD or YYYY/MM/DD (with optional time)
  const isoMatch = cleaned.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:\s|T|$)/);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    const year = Number(y);
    const month = Number(m);
    const day = Number(d);
    if (year >= 1990 && year <= 2100 && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  // DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY
  const euMatch = cleaned.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})(?:\s|T|$)/);
  if (euMatch) {
    const [, d, m, yRaw] = euMatch;
    const year = yRaw.length === 2 ? 2000 + Number(yRaw) : Number(yRaw);
    const month = Number(m);
    const day = Number(d);
    if (year >= 1990 && year <= 2100 && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  // DD MMM YYYY or DD de MMM de YYYY (e.g. "28 nov 2026", "5 ene. 26")
  const textMatch = cleaned
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .match(/^(\d{1,2})(?:\s+de)?\s+([a-z]{3,10})\.?(?:\s+(?:de\s+)?(\d{2,4}))?(?:\s|$)/);
  if (textMatch) {
    const [, dStr, monStr, yStr] = textMatch;
    const month = MONTH_TOKEN_MAP[monStr];
    const day = Number(dStr);
    const year = yStr ? (yStr.length === 2 ? 2000 + Number(yStr) : Number(yStr)) : fallbackYear;
    if (month && year && year >= 1990 && year <= 2100 && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  // Short DD/MM or DD-MM when fallbackYear is known (common in bank PDFs)
  if (fallbackYear && fallbackYear >= 1990 && fallbackYear <= 2100) {
    const shortMatch = cleaned.match(/^(\d{1,2})[-/.](\d{1,2})(?:\s|$)/);
    if (shortMatch) {
      const [, d, m] = shortMatch;
      const day = Number(d);
      const month = Number(m);
      if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
        return `${fallbackYear}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      }
    }
  }

  return null;
}

export function parseLocalizedAmount(raw: string): number | null {
  if (!raw) return null;
  let cleaned = raw
    .trim()
    .replace(/[€$£\s\u00A0]/g, '')
    .replace(/EUR|USD|GBP/gi, '')
    .trim();

  if (!cleaned) return null;

  let negative = false;
  if (cleaned.startsWith('(') && cleaned.endsWith(')')) {
    negative = true;
    cleaned = cleaned.slice(1, -1);
  }
  if (cleaned.startsWith('-') || cleaned.startsWith('−') || cleaned.startsWith('–')) {
    negative = true;
    cleaned = cleaned.slice(1);
  } else if (cleaned.endsWith('-') || cleaned.endsWith('−')) {
    negative = true;
    cleaned = cleaned.slice(0, -1);
  } else if (cleaned.startsWith('+')) {
    cleaned = cleaned.slice(1);
  } else if (cleaned.endsWith('+')) {
    cleaned = cleaned.slice(0, -1);
  }

  cleaned = cleaned.replace(/[^0-9.,]/g, '');
  if (!cleaned) return null;

  const lastComma = cleaned.lastIndexOf(',');
  const lastDot = cleaned.lastIndexOf('.');

  let normalized = cleaned;
  if (lastComma !== -1 && lastDot !== -1) {
    // Whichever appears last is the decimal separator
    if (lastComma > lastDot) {
      normalized = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      normalized = cleaned.replace(/,/g, '');
    }
  } else if (lastComma !== -1) {
    const decimals = cleaned.length - lastComma - 1;
    // If exactly 3 digits after comma and there are multiple commas or leading digits look like thousands
    if (decimals === 3 && cleaned.indexOf(',') !== lastComma) {
      normalized = cleaned.replace(/,/g, '');
    } else {
      normalized = cleaned.replace(',', '.');
    }
  } else if (lastDot !== -1) {
    const dotCount = (cleaned.match(/\./g) || []).length;
    if (dotCount > 1) {
      normalized = cleaned.replace(/\./g, '');
    }
  }

  const num = Number(normalized);
  if (!Number.isFinite(num)) return null;
  return negative ? -Math.abs(num) : num;
}

export function quickHash(input: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(h2 >>> 0).toString(16).padStart(8, '0')}${(h1 >>> 0).toString(16).padStart(8, '0')}`;
}

export function extractRowsFromDocument(doc: ParsedCsvDocument, overrideMapping?: ColumnMapping): ParsedCsvRow[] {
  const m = overrideMapping || doc.mapping;
  const rows: ParsedCsvRow[] = [];

  for (let i = m.headerRowIndex + 1; i < doc.rawLines.length; i++) {
    const cells = doc.rawLines[i];
    if (!cells || cells.length < 2) continue;

    const date = parseDateToIso(cells[m.dateCol] || '');
    if (!date) continue;

    const mainDesc = (cells[m.descCol] || '').trim();
    const extraDesc = m.extraDescCol >= 0 ? (cells[m.extraDescCol] || '').trim() : '';
    const rawDescription = extraDesc && extraDesc !== mainDesc ? `${mainDesc} · ${extraDesc}` : mainDesc;
    if (!rawDescription) continue;

    let amount: number | null = null;
    if (m.amountMode === 'split') {
      const debitVal = parseLocalizedAmount(cells[m.debitCol] || '');
      const creditVal = parseLocalizedAmount(cells[m.creditCol] || '');
      if (debitVal !== null && debitVal !== 0) {
        amount = -Math.abs(debitVal);
      } else if (creditVal !== null && creditVal !== 0) {
        amount = Math.abs(creditVal);
      }
    } else {
      amount = parseLocalizedAmount(cells[m.amountCol] || '');
    }

    if (amount === null || amount === 0) continue;

    const currency = m.currencyCol >= 0 && cells[m.currencyCol] ? cells[m.currencyCol].toUpperCase().slice(0, 6) : 'EUR';

    const fingerprint = quickHash(`${date}|${amount.toFixed(2)}|${rawDescription}|${i}`);

    rows.push({
      date,
      rawDescription: rawDescription.slice(0, 400),
      amount: Math.round(amount * 100) / 100,
      currency,
      fingerprint,
    });
  }

  return rows;
}
