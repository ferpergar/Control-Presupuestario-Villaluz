import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  detectHeaderRowAndMapping,
  extractRowsFromDocument,
  inferBankName,
  normalizeHeader,
  parseDateToIso,
  parseLocalizedAmount,
  type ColumnMapping,
  type ParsedCsvDocument,
  type PdfLineSummary,
} from './csvParser.ts';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface RawPdfTextItem {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  page: number;
}

export interface PdfSegment {
  text: string;
  x: number;
  endX: number;
}

export interface PdfVisualLine {
  index: number;
  page: number;
  y: number;
  segments: PdfSegment[];
  fullText: string;
}

export interface ExtractedPdfData {
  fileName: string;
  pageCount: number;
  lines: PdfVisualLine[];
  inferredBank: string;
  fallbackYear?: number;
  detectedStartLine: number;
  lineSummaries: PdfLineSummary[];
}

const DATE_HEADER_RX = /(^|\b)(fecha|f\.?\s*oper|f\.?\s*valor|f\.?\s*cont|f\.?\s*op|date|booking|started)(\b|$)/;
const DESC_HEADER_RX = /(^|\b)(concepto|descrip|movimiento|detalle|operacion|asunto|comercio|description|merchant|payee)(\b|$)/;
const AMOUNT_HEADER_RX = /(^|\b)(importe|cantidad|monto|cargo|abono|debe|haber|euros|eur|amount|debit|credit|saldo|balance)(\b|$)/;

const NOISE_LINE_RX =
  /^(pagina\s+\d+|pag\.?\s*\d+|page\s+\d+|saldo\s+(anterior|inicial|final|actual|disponible|contable)|suma\s+y\s+sigue|total\s+(movimientos|ingresos|gastos|cargos|abonos|periodo)|resumen\s+de\s+movimientos|iban\b|titular(es)?\b|n[ºo°]\s*de\s*cuenta|codigo\s+bic|swift\b|entidad\b|oficina\b|extracto\s+de\s+cuenta|documento\s+informativo|registro\s+mercantil|inscrita\s+en\s+el\s+registro)/i;

const MONETARY_TOKEN_RX =
  /(?:^|\s)([+-−–]?(?:\d{1,3}(?:[.\s]\d{3})+|\d+)[,.]\d{2}[+-−]?|\((?:\d{1,3}(?:[.\s]\d{3})+|\d+)[,.]\d{2}\))(?:\s*(?:€|EUR|USD|GBP|\$|£))?(?=$|\s)/g;

const LEADING_DATE_RX =
  /^(\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}|\d{1,2}(?:\s+de)?\s+(?:ene|feb|mar|abr|may|jun|jul|ago|sep|sept|oct|nov|dic|jan|apr|aug|dec)[a-z]*\.?(?:\s+(?:de\s+)?\d{2,4})?|\d{1,2}[-/.]\d{1,2})\b/i;

function scoreHeaderLine(line: PdfVisualLine): number {
  const normFull = normalizeHeader(line.fullText);
  if (!normFull || normFull.length > 160) return 0;

  let hasDate = false;
  let hasDesc = false;
  let hasAmount = false;

  for (const seg of line.segments) {
    const n = normalizeHeader(seg.text);
    if (DATE_HEADER_RX.test(n)) hasDate = true;
    if (DESC_HEADER_RX.test(n)) hasDesc = true;
    if (AMOUNT_HEADER_RX.test(n)) hasAmount = true;
  }

  // Fallback check on full line text in case PDF merged header words closely
  if (!hasDate && DATE_HEADER_RX.test(normFull)) hasDate = true;
  if (!hasDesc && DESC_HEADER_RX.test(normFull)) hasDesc = true;
  if (!hasAmount && AMOUNT_HEADER_RX.test(normFull)) hasAmount = true;

  let score = 0;
  if (hasDate) score += 1;
  if (hasDesc) score += 1;
  if (hasAmount) score += 1;

  // Penalize lines that already contain actual monetary amounts or dates (those are data/summary lines, not headers)
  if (/\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}/.test(line.fullText)) score -= 2;
  if (extractMonetaryTokens(line.fullText).length > 0) score -= 2;

  return Math.max(0, score);
}

interface MonetaryMatch {
  raw: string;
  value: number;
  startIndex: number;
  endIndex: number;
}

function extractMonetaryTokens(text: string): MonetaryMatch[] {
  const matches: MonetaryMatch[] = [];
  MONETARY_TOKEN_RX.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = MONETARY_TOKEN_RX.exec(text)) !== null) {
    const raw = m[1];
    const val = parseLocalizedAmount(raw);
    if (val !== null) {
      const fullMatchStart = m.index + (m[0].startsWith(' ') ? 1 : 0);
      matches.push({
        raw,
        value: val,
        startIndex: fullMatchStart,
        endIndex: m.index + m[0].length,
      });
    }
  }
  return matches;
}

function isNoiseLine(text: string): boolean {
  const norm = normalizeHeader(text);
  if (!norm) return true;
  if (NOISE_LINE_RX.test(norm)) return true;
  if (/^[-_=·•\s]{4,}$/.test(text.trim())) return true;
  return false;
}

function isTransactionCandidateLine(line: PdfVisualLine, fallbackYear?: number): boolean {
  const trimmed = line.fullText.trim();
  if (!trimmed || isNoiseLine(trimmed)) return false;

  const dateMatch = trimmed.match(LEADING_DATE_RX);
  if (!dateMatch) return false;

  const iso = parseDateToIso(dateMatch[1], fallbackYear);
  if (!iso) return false;

  const amounts = extractMonetaryTokens(trimmed.slice(dateMatch[0].length));
  return amounts.length > 0;
}

function inferStatementYear(lines: PdfVisualLine[]): number | undefined {
  const sample = lines.slice(0, 60).map((l) => l.fullText).join(' ');
  const fullDateYears = Array.from(sample.matchAll(/\b\d{1,2}[-/.]\d{1,2}[-/.](20\d{2})\b/g)).map((m) =>
    Number(m[1]),
  );
  if (fullDateYears.length > 0) {
    // Most frequent year found in full dates
    const freq = new Map<number, number>();
    for (const y of fullDateYears) freq.set(y, (freq.get(y) || 0) + 1);
    return Array.from(freq.entries()).sort((a, b) => b[1] - a[1])[0][0];
  }
  const standaloneYear = sample.match(/\b(20[1-3]\d)\b/);
  if (standaloneYear) return Number(standaloneYear[1]);
  return new Date().getFullYear();
}

function detectPdfTableStart(lines: PdfVisualLine[], fallbackYear?: number): number {
  let bestHeaderIdx = -1;
  let bestHeaderScore = -1;

  for (let i = 0; i < lines.length; i++) {
    const hScore = scoreHeaderLine(lines[i]);
    if (hScore < 2) continue;

    // Count how many transaction-like lines appear within the next 15 lines
    let nearbyTx = 0;
    const lookAhead = Math.min(lines.length, i + 16);
    for (let j = i + 1; j < lookAhead; j++) {
      if (isTransactionCandidateLine(lines[j], fallbackYear)) {
        nearbyTx += 1;
      }
    }

    if (nearbyTx > 0) {
      // Strongly prefer the earliest strong header that immediately precedes real transactions
      const totalScore = hScore * 20 + Math.min(nearbyTx, 8) * 5 - Math.floor(i / 40);
      if (totalScore > bestHeaderScore) {
        bestHeaderScore = totalScore;
        bestHeaderIdx = i;
      }
    }
  }

  if (bestHeaderIdx !== -1) return bestHeaderIdx;

  // Fallback: first line that looks like a transaction row
  const firstTxIdx = lines.findIndex((l) => isTransactionCandidateLine(l, fallbackYear));
  if (firstTxIdx !== -1) return firstTxIdx;

  // Fallback: any header-like line even without strict lookahead
  const anyHeaderIdx = lines.findIndex((l) => scoreHeaderLine(l) >= 2);
  return anyHeaderIdx !== -1 ? anyHeaderIdx : 0;
}

function groupPageItemsIntoLines(items: RawPdfTextItem[], page: number, startIndex: number): PdfVisualLine[] {
  if (items.length === 0) return [];

  // Sort primarily by Y descending (top of page first), then X ascending
  const sorted = [...items].sort((a, b) => {
    if (Math.abs(b.y - a.y) > 2) return b.y - a.y;
    return a.x - b.x;
  });

  const clusters: RawPdfTextItem[][] = [];
  for (const item of sorted) {
    const tol = Math.max(2.5, Math.min(6, item.height * 0.45));
    const existing = clusters.find((c) => Math.abs(c[0].y - item.y) <= tol);
    if (existing) {
      existing.push(item);
    } else {
      clusters.push([item]);
    }
  }

  // Sort clusters top-to-bottom by average Y
  clusters.sort((a, b) => {
    const avgA = a.reduce((acc, it) => acc + it.y, 0) / a.length;
    const avgB = b.reduce((acc, it) => acc + it.y, 0) / b.length;
    return avgB - avgA;
  });

  const result: PdfVisualLine[] = [];
  let idx = startIndex;

  for (const cluster of clusters) {
    cluster.sort((a, b) => a.x - b.x);
    const avgHeight = cluster.reduce((acc, it) => acc + it.height, 0) / cluster.length || 10;
    const mergeGap = Math.max(5, avgHeight * 0.65);

    const segments: PdfSegment[] = [];
    for (const item of cluster) {
      const piece = item.text.replace(/\s+/g, ' ').trim();
      if (!piece) continue;
      const itemEndX = item.x + Math.max(item.width, piece.length * avgHeight * 0.42);
      const prev = segments[segments.length - 1];
      if (prev && item.x - prev.endX <= mergeGap) {
        const needsSpace = item.x - prev.endX > Math.max(1.2, avgHeight * 0.14);
        prev.text = needsSpace ? `${prev.text} ${piece}` : `${prev.text}${piece}`;
        prev.endX = Math.max(prev.endX, itemEndX);
      } else {
        segments.push({ text: piece, x: item.x, endX: itemEndX });
      }
    }

    if (segments.length === 0) continue;
    const avgY = cluster.reduce((acc, it) => acc + it.y, 0) / cluster.length;
    result.push({
      index: idx++,
      page,
      y: avgY,
      segments,
      fullText: segments.map((s) => s.text).join('  '),
    });
  }

  return result;
}

export async function extractPdfData(file: File): Promise<ExtractedPdfData> {
  const buffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
  const pdf = await loadingTask.promise;

  const allLines: PdfVisualLine[] = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const textContent = await page.getTextContent();
    const rawItems: RawPdfTextItem[] = [];

    for (const raw of textContent.items) {
      if (!('str' in raw)) continue;
      const str = raw.str;
      if (!str || !str.trim()) continue;
      const transform = raw.transform || [1, 0, 0, 1, 0, 0];
      const height = Math.hypot(transform[2], transform[3]) || Math.abs(transform[0]) || 10;
      rawItems.push({
        text: str,
        x: transform[4] || 0,
        y: transform[5] || 0,
        width: raw.width || 0,
        height,
        page: p,
      });
    }

    const pageLines = groupPageItemsIntoLines(rawItems, p, allLines.length);
    allLines.push(...pageLines);
  }

  const fallbackYear = inferStatementYear(allLines);
  const fullSampleText = allLines.slice(0, 40).map((l) => l.fullText).join(' ');
  const inferredBank = inferBankName(file.name, fullSampleText);
  const detectedStartLine = detectPdfTableStart(allLines, fallbackYear);

  const lineSummaries: PdfLineSummary[] = allLines.map((l) => ({
    index: l.index,
    page: l.page,
    text: l.fullText,
    isHeaderCandidate: scoreHeaderLine(l) >= 2,
    isTransactionCandidate: isTransactionCandidateLine(l, fallbackYear),
  }));

  return {
    fileName: file.name,
    pageCount: pdf.numPages,
    lines: allLines,
    inferredBank,
    fallbackYear,
    detectedStartLine,
    lineSummaries,
  };
}

function isNumericHeaderLabel(label: string): boolean {
  const n = normalizeHeader(label);
  return /(importe|cantidad|monto|cargo|abono|debe|haber|saldo|balance|amount|debit|credit|euros|eur)/.test(n);
}

function buildTableFromHeaderColumns(
  lines: PdfVisualLine[],
  headerLineIndex: number,
  fallbackYear?: number,
): { rawLines: string[][]; mapping: ColumnMapping } | null {
  const headerLine = lines[headerLineIndex];
  if (!headerLine || headerLine.segments.length < 3) return null;

  const colDefs = headerLine.segments.map((seg) => ({
    label: seg.text.trim(),
    x: seg.x,
    endX: seg.endX,
    centerX: (seg.x + seg.endX) / 2,
    isNumeric: isNumericHeaderLabel(seg.text),
  }));

  const headerSignature = normalizeHeader(headerLine.fullText);
  const rows: string[][] = [colDefs.map((c) => c.label)];
  const mapping = detectHeaderRowAndMapping(rows, 'PDF');

  const dateColIdx = mapping.dateCol;
  const descColIdx = mapping.descCol;

  const assignSegmentToCol = (seg: PdfSegment): number => {
    const segCenter = (seg.x + seg.endX) / 2;
    const isMoney = extractMonetaryTokens(seg.text).length > 0 && !parseDateToIso(seg.text, fallbackYear);

    // If this segment is a monetary value, prefer numeric columns matching by right-edge or center proximity
    if (isMoney) {
      const numericIndices = colDefs.map((c, i) => (c.isNumeric ? i : -1)).filter((i) => i >= 0);
      if (numericIndices.length > 0) {
        let bestIdx = numericIndices[0];
        let bestDist = Infinity;
        for (const i of numericIndices) {
          const dist = Math.min(
            Math.abs(seg.endX - colDefs[i].endX),
            Math.abs(segCenter - colDefs[i].centerX),
          );
          if (dist < bestDist) {
            bestDist = dist;
            bestIdx = i;
          }
        }
        return bestIdx;
      }
    }

    // Standard boundary assignment using midpoints between column starts
    for (let i = 0; i < colDefs.length; i++) {
      const next = colDefs[i + 1];
      if (!next) return i;
      const boundary = colDefs[i].isNumeric
        ? (colDefs[i].endX + next.x) / 2
        : (colDefs[i].x + next.x) / 2;
      // If segment starts clearly before next column start, assign to current column
      if (seg.x < next.x - 10 && (seg.x < boundary || i === descColIdx)) {
        return i;
      }
    }
    return colDefs.length - 1;
  };

  for (let i = headerLineIndex + 1; i < lines.length; i++) {
    const line = lines[i];
    const normFull = normalizeHeader(line.fullText);

    // Skip repeated table headers on subsequent pages and page footers/totals
    if (normFull === headerSignature || scoreHeaderLine(line) >= 2 || isNoiseLine(line.fullText)) {
      continue;
    }

    const cells = new Array<string>(colDefs.length).fill('');
    for (const seg of line.segments) {
      const colIdx = assignSegmentToCol(seg);
      cells[colIdx] = cells[colIdx] ? `${cells[colIdx]} ${seg.text}` : seg.text;
    }

    // Normalize date cell using fallbackYear if needed
    const dateIso = parseDateToIso(cells[dateColIdx] || '', fallbackYear);
    if (dateIso) {
      cells[dateColIdx] = dateIso;
      rows.push(cells);
    } else if (rows.length > 1) {
      // Multi-line description continuation: no date and no monetary amounts on this line
      const hasAmounts = extractMonetaryTokens(line.fullText).length > 0;
      const continuationText = (cells[descColIdx] || line.fullText).trim();
      if (!hasAmounts && continuationText && continuationText.length <= 120) {
        const prevRow = rows[rows.length - 1];
        prevRow[descColIdx] = prevRow[descColIdx]
          ? `${prevRow[descColIdx]} ${continuationText}`
          : continuationText;
      }
    }
  }

  // Re-evaluate mapping strictly against the header row (index 0)
  const finalMapping = detectHeaderRowAndMapping([rows[0]], 'PDF');
  // Never pick a "Saldo" / "Balance" column as amountCol if another amount column exists
  if (finalMapping.amountMode === 'single') {
    const chosenHeader = normalizeHeader(rows[0][finalMapping.amountCol] || '');
    if (/(saldo|balance)/.test(chosenHeader)) {
      const betterIdx = rows[0].findIndex((h) => /(importe|amount|cantidad|monto|euros|eur)/.test(normalizeHeader(h)));
      if (betterIdx !== -1) finalMapping.amountCol = betterIdx;
    }
  }

  const testDoc: ParsedCsvDocument = {
    fileName: 'tmp.pdf',
    inferredBank: '',
    rawLines: rows,
    headers: rows[0],
    mapping: finalMapping,
  };
  const extracted = extractRowsFromDocument(testDoc);
  if (extracted.length === 0) return null;

  return { rawLines: rows, mapping: finalMapping };
}

function buildTableFromPatternLines(
  lines: PdfVisualLine[],
  startLineIndex: number,
  fallbackYear?: number,
): { rawLines: string[][]; mapping: ColumnMapping } {
  const startIsHeader = lines[startLineIndex] ? scoreHeaderLine(lines[startLineIndex]) >= 2 : false;
  const headerNorm = startIsHeader ? normalizeHeader(lines[startLineIndex].fullText) : '';
  const hasBalanceHint = startIsHeader && /(saldo|balance)/.test(headerNorm);

  const dataRows: { date: string; desc: string; amount: string; balance: string }[] = [];

  for (let i = startIsHeader ? startLineIndex + 1 : startLineIndex; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.fullText.trim();
    if (!trimmed || isNoiseLine(trimmed) || scoreHeaderLine(line) >= 2) continue;

    const dateMatch = trimmed.match(LEADING_DATE_RX);
    const dateIso = dateMatch ? parseDateToIso(dateMatch[1], fallbackYear) : null;

    if (dateMatch && dateIso) {
      let rest = trimmed.slice(dateMatch[0].length).trim();

      // Skip optional second date (Fecha valor) right after Fecha operación
      const secondDate = rest.match(LEADING_DATE_RX);
      if (secondDate && parseDateToIso(secondDate[1], fallbackYear)) {
        rest = rest.slice(secondDate[0].length).trim();
      }

      const amounts = extractMonetaryTokens(rest);
      if (amounts.length === 0) continue;

      let chosenAmount: MonetaryMatch;
      let chosenBalance = '';
      if (amounts.length >= 2) {
        // Bank PDFs almost universally put [Importe] [Saldo] on the right
        chosenAmount = amounts[amounts.length - 2];
        chosenBalance = amounts[amounts.length - 1].raw;
      } else {
        chosenAmount = amounts[0];
      }

      const desc = rest
        .slice(0, chosenAmount.startIndex)
        .replace(/\s{2,}/g, ' ')
        .trim();

      dataRows.push({
        date: dateIso,
        desc: desc || 'Movimiento bancario',
        amount: chosenAmount.raw,
        balance: chosenBalance,
      });
    } else if (dataRows.length > 0) {
      // Continuation line for multi-line descriptions
      const amounts = extractMonetaryTokens(trimmed);
      if (amounts.length === 0 && trimmed.length <= 120) {
        const prev = dataRows[dataRows.length - 1];
        prev.desc = `${prev.desc} ${trimmed.replace(/\s{2,}/g, ' ')}`.trim();
      }
    }
  }

  const includeBalanceCol = hasBalanceHint || dataRows.some((r) => r.balance.length > 0);
  const headers = includeBalanceCol
    ? ['Fecha', 'Concepto', 'Importe', 'Saldo']
    : ['Fecha', 'Concepto', 'Importe'];

  const rawLines: string[][] = [
    headers,
    ...dataRows.map((r) =>
      includeBalanceCol ? [r.date, r.desc, r.amount, r.balance] : [r.date, r.desc, r.amount],
    ),
  ];

  const mapping: ColumnMapping = {
    headerRowIndex: 0,
    delimiter: 'PDF',
    dateCol: 0,
    descCol: 1,
    extraDescCol: -1,
    amountMode: 'single',
    amountCol: 2,
    debitCol: 2,
    creditCol: 2,
    currencyCol: -1,
  };

  return { rawLines, mapping };
}

export function buildPdfDocumentFromStartLine(
  pdfData: ExtractedPdfData,
  startLineIndex: number,
): ParsedCsvDocument {
  const clampedStart = Math.max(0, Math.min(startLineIndex, Math.max(0, pdfData.lines.length - 1)));
  const startLine = pdfData.lines[clampedStart];
  const looksLikeHeader = startLine ? scoreHeaderLine(startLine) >= 2 : false;

  // Try coordinate-based column alignment first when starting on a detected header row
  let result = looksLikeHeader
    ? buildTableFromHeaderColumns(pdfData.lines, clampedStart, pdfData.fallbackYear)
    : null;

  // Compare with pattern-based extraction and pick whichever extracts cleaner/more transactions
  const patternResult = buildTableFromPatternLines(pdfData.lines, clampedStart, pdfData.fallbackYear);

  if (!result) {
    result = patternResult;
  } else {
    const coordCount = result.rawLines.length - 1;
    const patternCount = patternResult.rawLines.length - 1;
    // If coordinate alignment missed a significant chunk of rows (e.g. misaligned columns), prefer pattern parser
    if (patternCount > coordCount * 1.25 && patternCount >= 2) {
      result = patternResult;
    }
  }

  return {
    fileName: pdfData.fileName,
    inferredBank: pdfData.inferredBank,
    rawLines: result.rawLines,
    headers: result.rawLines[0] || ['Fecha', 'Concepto', 'Importe'],
    mapping: result.mapping,
    sourceType: 'pdf',
    pdfPageCount: pdfData.pageCount,
    pdfTableStartLine: clampedStart,
    pdfLines: pdfData.lineSummaries,
  };
}

export async function parsePdfFile(file: File): Promise<{
  doc: ParsedCsvDocument;
  pdfData: ExtractedPdfData;
}> {
  const pdfData = await extractPdfData(file);
  const doc = buildPdfDocumentFromStartLine(pdfData, pdfData.detectedStartLine);
  return { doc, pdfData };
}
