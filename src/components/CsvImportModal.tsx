import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  FileSpreadsheet,
  FileText,
  Loader2,
  RotateCcw,
  Table2,
  Upload,
  X,
} from 'lucide-react';
import { classifyMovement } from '../shared/classifier.ts';
import type { ClassificationRule, ParsedCsvRow, PersonProfile } from '../shared/types.ts';
import {
  detectHeaderRowAndMapping,
  extractRowsFromDocument,
  parseCsvDocument,
  readCsvFileText,
  type ColumnMapping,
  type ParsedCsvDocument,
} from '../lib/csvParser.ts';
import {
  buildExcelDocumentFromSheet,
  isExcelFile,
  parseExcelFile,
  type ExtractedExcelData,
} from '../lib/excelParser.ts';
import {
  buildPdfDocumentFromStartLine,
  parsePdfFile,
  type ExtractedPdfData,
} from '../lib/pdfParser.ts';
import { submitBankImport } from '../lib/api.ts';
import { formatDateEs, formatSignedCurrency } from '../lib/format.ts';

interface PendingFileEntry {
  id: string;
  doc: ParsedCsvDocument;
  pdfData?: ExtractedPdfData;
  excelData?: ExtractedExcelData;
  bankName: string;
  personId: string;
  mapping: ColumnMapping;
  showMapping: boolean;
  showTableStart: boolean;
}

interface CsvImportModalProps {
  open: boolean;
  people: PersonProfile[];
  defaultPersonId: string;
  rules: ClassificationRule[];
  currencySymbol: string;
  onClose: () => void;
  onImported: (summary: { files: number; added: number; duplicates: number }) => Promise<void>;
}

function isPdfFile(file: File): boolean {
  return file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
}

export const CsvImportModal: React.FC<CsvImportModalProps> = ({
  open,
  people,
  defaultPersonId,
  rules,
  currencySymbol,
  onClose,
  onImported,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [entries, setEntries] = useState<PendingFileEntry[]>([]);
  const [batchPersonId, setBatchPersonId] = useState<string>(defaultPersonId || people[0]?.id || 'person_1');
  const [isDragging, setIsDragging] = useState(false);
  const [isParsingFiles, setIsParsingFiles] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      const valid = people.some((p) => p.id === defaultPersonId) ? defaultPersonId : people[0]?.id || 'person_1';
      setBatchPersonId(valid);
    }
  }, [open, defaultPersonId, people]);

  const previewRowsByEntry = useMemo(() => {
    const map = new Map<string, ParsedCsvRow[]>();
    for (const entry of entries) {
      map.set(entry.id, extractRowsFromDocument(entry.doc, entry.mapping));
    }
    return map;
  }, [entries]);

  const totalParsedRows = useMemo(() => {
    let total = 0;
    for (const rows of previewRowsByEntry.values()) {
      total += rows.length;
    }
    return total;
  }, [previewRowsByEntry]);

  if (!open) return null;

  function handleSelectBatchPerson(nextPersonId: string) {
    setBatchPersonId(nextPersonId);
    setEntries((prev) => prev.map((e) => ({ ...e, personId: nextPersonId })));
  }

  async function handleFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setErrorMsg(null);
    setIsParsingFiles(true);

    const nextEntries: PendingFileEntry[] = [];
    const errors: string[] = [];

    try {
      for (const file of Array.from(fileList)) {
        try {
          if (isPdfFile(file)) {
            const { doc, pdfData } = await parsePdfFile(file);
            if (pdfData.lines.length === 0) {
              errors.push(
                `${file.name}: el PDF no contiene texto seleccionable (puede ser un documento escaneado como imagen).`,
              );
              continue;
            }
            const detectedRows = extractRowsFromDocument(doc, doc.mapping);
            nextEntries.push({
              id: `${file.name}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              doc,
              pdfData,
              bankName: doc.inferredBank,
              personId: batchPersonId,
              mapping: { ...doc.mapping },
              showMapping: false,
              showTableStart: detectedRows.length === 0,
            });
          } else if (isExcelFile(file)) {
            const { doc, excelData } = await parseExcelFile(file);
            if (excelData.sheets.length === 0) {
              errors.push(`${file.name}: el archivo Excel no contiene hojas con datos.`);
              continue;
            }
            const detectedRows = extractRowsFromDocument(doc, doc.mapping);
            nextEntries.push({
              id: `${file.name}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              doc,
              excelData,
              bankName: doc.inferredBank,
              personId: batchPersonId,
              mapping: { ...doc.mapping },
              showMapping: detectedRows.length === 0,
              showTableStart: false,
            });
          } else {
            const text = await readCsvFileText(file);
            const doc = parseCsvDocument(file.name, text);
            nextEntries.push({
              id: `${file.name}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              doc,
              bankName: doc.inferredBank,
              personId: batchPersonId,
              mapping: { ...doc.mapping },
              showMapping: false,
              showTableStart: false,
            });
          }
        } catch {
          errors.push(
            `No se pudo leer ${file.name}. Comprueba que es un archivo CSV, Excel o PDF válido.`,
          );
        }
      }

      if (nextEntries.length > 0) {
        setEntries((prev) => [...prev, ...nextEntries]);
      }
      if (errors.length > 0) {
        setErrorMsg(errors.join(' '));
      }
    } finally {
      setIsParsingFiles(false);
    }
  }

  function updateEntry(id: string, updater: (prev: PendingFileEntry) => PendingFileEntry) {
    setEntries((prev) => prev.map((e) => (e.id === id ? updater(e) : e)));
  }

  function handleChangePdfStartLine(entryId: string, startLineIndex: number) {
    updateEntry(entryId, (prev) => {
      if (!prev.pdfData) return prev;
      const rebuiltDoc = buildPdfDocumentFromStartLine(prev.pdfData, startLineIndex);
      return {
        ...prev,
        doc: rebuiltDoc,
        mapping: { ...rebuiltDoc.mapping },
      };
    });
  }

  function handleChangeExcelSheet(entryId: string, sheetIndex: number) {
    updateEntry(entryId, (prev) => {
      if (!prev.excelData) return prev;
      const rebuiltDoc = buildExcelDocumentFromSheet(prev.excelData, sheetIndex);
      return {
        ...prev,
        doc: rebuiltDoc,
        mapping: { ...rebuiltDoc.mapping },
      };
    });
  }

  function handleChangeHeaderRow(entryId: string, headerRowIndex: number) {
    updateEntry(entryId, (prev) => {
      const nextMapping = detectHeaderRowAndMapping(
        prev.doc.rawLines,
        prev.mapping.delimiter,
        headerRowIndex,
      );
      const nextHeaders = prev.doc.rawLines[nextMapping.headerRowIndex] || [];
      return {
        ...prev,
        doc: {
          ...prev.doc,
          headers: nextHeaders,
          mapping: nextMapping,
        },
        mapping: { ...nextMapping },
      };
    });
  }

  function removeEntry(id: string) {
    setEntries((prev) => prev.filter((e) => e.id !== id));
  }

  async function handleConfirmImport() {
    if (entries.length === 0 || totalParsedRows === 0) return;
    setIsSubmitting(true);
    setErrorMsg(null);

    try {
      let totalAdded = 0;
      let totalDuplicates = 0;
      let importedFiles = 0;

      for (const entry of entries) {
        const rows = previewRowsByEntry.get(entry.id) || [];
        if (rows.length === 0) continue;

        const res = await submitBankImport({
          fileName: entry.doc.fileName,
          bankName: entry.bankName.trim() || entry.doc.inferredBank,
          personId: entry.personId,
          rows,
        });
        totalAdded += res.addedCount;
        totalDuplicates += res.skippedDuplicates;
        importedFiles += 1;
      }

      setEntries([]);
      await onImported({ files: importedFiles, added: totalAdded, duplicates: totalDuplicates });
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al importar los extractos.');
    } finally {
      setIsSubmitting(false);
    }
  }

  function handleClose() {
    if (isSubmitting || isParsingFiles) return;
    setErrorMsg(null);
    onClose();
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 dark:bg-black/65"
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-modal-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div>
            <h2 id="import-modal-title" className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              Importar extractos bancarios (CSV, Excel o PDF)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Asigna cada archivo a su titular. Detectamos automáticamente la hoja, la tabla de movimientos y las columnas en Excel, CSV y PDF.
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="rounded-md p-2 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100 dark:focus-visible:outline-slate-200"
            aria-label="Cerrar ventana"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Default Owner Selector */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50/70 px-4 py-3 dark:border-slate-800 dark:bg-slate-800/70">
            <div>
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Titular predeterminado para esta carga
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                También podrás cambiar la persona archivo por archivo si subes los de ambos a la vez.
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1 rounded-md bg-slate-200/70 p-1 dark:bg-slate-950/70">
              {people.map((person) => {
                const active = batchPersonId === person.id;
                return (
                  <button
                    key={person.id}
                    type="button"
                    onClick={() => handleSelectBatchPerson(person.id)}
                    className={`inline-flex items-center gap-2 rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                    }`}
                  >
                    <span
                      className="h-2 w-2 rounded-xs shrink-0"
                      style={{ backgroundColor: person.color }}
                      aria-hidden="true"
                    />
                    {person.name}
                  </button>
                );
              })}
            </div>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              void handleFiles(e.dataTransfer.files);
            }}
            className={`flex flex-col items-center justify-center rounded-lg border border-dashed px-6 py-8 text-center transition-colors ${
              isDragging
                ? 'border-slate-900 bg-slate-100/80 dark:border-slate-400 dark:bg-slate-800/80'
                : 'border-slate-300 bg-slate-50/70 hover:border-slate-400 dark:border-slate-700 dark:bg-slate-950/50 dark:hover:border-slate-600'
            }`}
          >
            {isParsingFiles ? (
              <Loader2 className="h-6 w-6 animate-spin text-slate-500 dark:text-slate-400" />
            ) : (
              <Upload className="h-6 w-6 text-slate-500 dark:text-slate-400" />
            )}
            <p className="mt-3 text-sm font-medium text-slate-900 dark:text-slate-100">
              {isParsingFiles
                ? 'Analizando extracto y detectando la tabla de movimientos...'
                : 'Arrastra uno o varios archivos CSV, Excel (.xlsx/.xls) o PDF aquí'}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Lectura 100% local en tu navegador y guardado en tu servidor propio sin enviar archivos fuera.
            </p>
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.txt,.xls,.xlsx,.xlsm,.xlsb,.ods,.pdf,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.oasis.opendocument.spreadsheet,application/pdf"
              multiple
              className="hidden"
              onChange={(e) => {
                void handleFiles(e.target.files);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              disabled={isParsingFiles}
              onClick={() => fileInputRef.current?.click()}
              className="mt-4 rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-900 transition-colors hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
            >
              Seleccionar archivos CSV, Excel o PDF
            </button>
          </div>

          {errorMsg && (
            <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              {errorMsg}
            </div>
          )}

          {entries.length > 0 && (
            <div className="space-y-4">
              {entries.map((entry) => {
                const rows = previewRowsByEntry.get(entry.id) || [];
                const previewSlice = rows.slice(0, 5);
                const isPdf = entry.doc.sourceType === 'pdf';
                const isExcel = entry.doc.sourceType === 'excel';
                const startLine = entry.doc.pdfTableStartLine ?? 0;
                const startPage = entry.doc.pdfLines?.[startLine]?.page ?? 1;

                return (
                  <div
                    key={entry.id}
                    className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950/40"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
                      <div className="flex items-center gap-3 min-w-0">
                        {isPdf ? (
                          <FileText className="h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
                        ) : isExcel ? (
                          <FileSpreadsheet className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                        ) : (
                          <FileSpreadsheet className="h-4 w-4 shrink-0 text-slate-500 dark:text-slate-400" />
                        )}
                        <div className="min-w-0">
                          <div className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                            {entry.doc.fileName}
                          </div>
                          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                            <span className="font-mono-tabular">{rows.length} movimientos detectados</span>
                            <span aria-hidden="true">·</span>
                            {isPdf ? (
                              <span>
                                PDF ({entry.doc.pdfPageCount || 1}{' '}
                                {(entry.doc.pdfPageCount || 1) === 1 ? 'pág.' : 'págs.'}) · Tabla desde línea #
                                {startLine + 1} (Pág. {startPage})
                              </span>
                            ) : isExcel ? (
                              <span>
                                Excel · Hoja «{entry.doc.excelSheetName || 'Hoja 1'}» · Cabecera fila #
                                {entry.mapping.headerRowIndex + 1}
                              </span>
                            ) : (
                              <span>
                                Separador «{entry.mapping.delimiter === '\t' ? 'TAB' : entry.mapping.delimiter}»
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5">
                        {isExcel && entry.excelData && entry.excelData.sheets.length > 1 && (
                          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                            <span>Hoja</span>
                            <select
                              aria-label={`Hoja de ${entry.doc.fileName}`}
                              value={entry.doc.excelSheetIndex ?? 0}
                              onChange={(e) => handleChangeExcelSheet(entry.id, Number(e.target.value))}
                              className="max-w-36 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:focus:border-slate-400"
                            >
                              {entry.excelData.sheets.map((sheet, idx) => (
                                <option key={`${sheet.name}-${idx}`} value={idx}>
                                  {sheet.name} ({sheet.detectedRowsCount})
                                </option>
                              ))}
                            </select>
                          </label>
                        )}

                        <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                          <span>Titular</span>
                          <select
                            aria-label={`Titular de ${entry.doc.fileName}`}
                            value={entry.personId}
                            onChange={(e) =>
                              updateEntry(entry.id, (prev) => ({ ...prev, personId: e.target.value }))
                            }
                            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:focus:border-slate-400"
                          >
                            {people.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name}
                              </option>
                            ))}
                          </select>
                        </label>

                        <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                          <span>Banco</span>
                          <input
                            type="text"
                            value={entry.bankName}
                            onChange={(e) =>
                              updateEntry(entry.id, (prev) => ({ ...prev, bankName: e.target.value }))
                            }
                            className="w-28 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:focus:border-slate-400"
                          />
                        </label>

                        {isPdf && entry.pdfData && (
                          <button
                            type="button"
                            onClick={() =>
                              updateEntry(entry.id, (prev) => ({
                                ...prev,
                                showTableStart: !prev.showTableStart,
                              }))
                            }
                            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                              entry.showTableStart
                                ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-200 dark:bg-slate-100 dark:text-slate-900'
                                : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800'
                            }`}
                          >
                            <Table2 className="h-3.5 w-3.5" />
                            Inicio tabla
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() =>
                            updateEntry(entry.id, (prev) => ({ ...prev, showMapping: !prev.showMapping }))
                          }
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                        >
                          Columnas
                          {entry.showMapping ? (
                            <ChevronUp className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5" />
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => removeEntry(entry.id)}
                          className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-500 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                          aria-label={`Quitar ${entry.doc.fileName}`}
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    {/* PDF Table Start Inspector */}
                    {isPdf && entry.showTableStart && entry.pdfData && entry.doc.pdfLines && (
                      <div className="border-b border-slate-200 bg-slate-50/80 px-4 py-3 space-y-2.5 dark:border-slate-800 dark:bg-slate-950/60">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                              Línea de inicio de la tabla de movimientos
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              Pulsa la línea donde aparece la cabecera o el primer movimiento para ajustar la lectura del PDF.
                            </div>
                          </div>
                          {startLine !== entry.pdfData.detectedStartLine && (
                            <button
                              type="button"
                              onClick={() =>
                                handleChangePdfStartLine(entry.id, entry.pdfData!.detectedStartLine)
                              }
                              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                            >
                              <RotateCcw className="h-3 w-3" />
                              Auto (#{entry.pdfData.detectedStartLine + 1})
                            </button>
                          )}
                        </div>

                        <div className="max-h-48 overflow-y-auto rounded-md border border-slate-200 bg-white divide-y divide-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:divide-slate-800/80">
                          {entry.doc.pdfLines.slice(0, 80).map((line) => {
                            const isSelectedStart = line.index === startLine;
                            const isBeforeStart = line.index < startLine;
                            return (
                              <button
                                key={line.index}
                                type="button"
                                onClick={() => handleChangePdfStartLine(entry.id, line.index)}
                                className={`flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-[11px] font-mono transition-colors ${
                                  isSelectedStart
                                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                                    : isBeforeStart
                                      ? 'text-slate-400 hover:bg-slate-50 hover:text-slate-700 dark:text-slate-500 dark:hover:bg-slate-800/50 dark:hover:text-slate-300'
                                      : 'text-slate-700 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800/50'
                                }`}
                              >
                                <span className="w-8 shrink-0 opacity-65">#{line.index + 1}</span>
                                <span className="w-10 shrink-0 opacity-65">P.{line.page}</span>
                                <span className="min-w-0 flex-1 truncate">{line.text}</span>
                                {isSelectedStart ? (
                                  <span className="shrink-0 rounded bg-white/20 px-1.5 py-0.5 font-sans text-[10px] font-semibold dark:bg-slate-900/20">
                                    Inicio tabla
                                  </span>
                                ) : line.isHeaderCandidate ? (
                                  <span className="shrink-0 rounded bg-blue-50 px-1.5 py-0.5 font-sans text-[10px] font-medium text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
                                    Cabecera
                                  </span>
                                ) : line.isTransactionCandidate ? (
                                  <span className="shrink-0 rounded bg-emerald-50 px-1.5 py-0.5 font-sans text-[10px] font-medium text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                                    Movimiento
                                  </span>
                                ) : null}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {entry.showMapping && (
                      <div className="grid grid-cols-2 gap-3 border-b border-slate-200 bg-slate-50 px-4 py-3 sm:grid-cols-4 dark:border-slate-800 dark:bg-slate-950/60">
                        {!isPdf && entry.doc.rawLines.length > 1 && (
                          <label className="col-span-2 sm:col-span-4 text-xs text-slate-600 dark:text-slate-400">
                            <span className="block mb-1 font-medium">Fila de cabecera de la tabla</span>
                            <select
                              value={entry.mapping.headerRowIndex}
                              onChange={(e) => handleChangeHeaderRow(entry.id, Number(e.target.value))}
                              className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                            >
                              {entry.doc.rawLines.slice(0, 35).map((line, i) => {
                                const previewText = line
                                  .filter((c) => c.trim().length > 0)
                                  .join(' · ')
                                  .slice(0, 95);
                                return (
                                  <option key={i} value={i}>
                                    Fila #{i + 1}: {previewText || '(vacía)'}
                                  </option>
                                );
                              })}
                            </select>
                          </label>
                        )}

                        <label className="text-xs text-slate-600 dark:text-slate-400">
                          <span className="block mb-1 font-medium">Columna Fecha</span>
                          <select
                            value={entry.mapping.dateCol}
                            onChange={(e) => {
                              const val = Number(e.target.value);
                              updateEntry(entry.id, (prev) => ({
                                ...prev,
                                mapping: { ...prev.mapping, dateCol: val },
                              }));
                            }}
                            className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                          >
                            {entry.doc.headers.map((h, i) => (
                              <option key={i} value={i}>
                                {h || `Columna ${i + 1}`}
                              </option>
                            ))}
                          </select>
                        </label>

                        <label className="text-xs text-slate-600 dark:text-slate-400">
                          <span className="block mb-1 font-medium">Columna Concepto</span>
                          <select
                            value={entry.mapping.descCol}
                            onChange={(e) => {
                              const val = Number(e.target.value);
                              updateEntry(entry.id, (prev) => ({
                                ...prev,
                                mapping: { ...prev.mapping, descCol: val },
                              }));
                            }}
                            className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                          >
                            {entry.doc.headers.map((h, i) => (
                              <option key={i} value={i}>
                                {h || `Columna ${i + 1}`}
                              </option>
                            ))}
                          </select>
                        </label>

                        <label className="text-xs text-slate-600 dark:text-slate-400">
                          <span className="block mb-1 font-medium">Concepto adicional</span>
                          <select
                            value={entry.mapping.extraDescCol}
                            onChange={(e) => {
                              const val = Number(e.target.value);
                              updateEntry(entry.id, (prev) => ({
                                ...prev,
                                mapping: { ...prev.mapping, extraDescCol: val },
                              }));
                            }}
                            className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                          >
                            <option value={-1}>Ninguna</option>
                            {entry.doc.headers.map((h, i) => (
                              <option key={i} value={i}>
                                {h || `Columna ${i + 1}`}
                              </option>
                            ))}
                          </select>
                        </label>

                        <label className="text-xs text-slate-600 dark:text-slate-400">
                          <span className="block mb-1 font-medium">Modo de importe</span>
                          <select
                            value={entry.mapping.amountMode}
                            onChange={(e) => {
                              const mode = e.target.value === 'split' ? 'split' : 'single';
                              updateEntry(entry.id, (prev) => ({
                                ...prev,
                                mapping: { ...prev.mapping, amountMode: mode },
                              }));
                            }}
                            className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                          >
                            <option value="single">Columna única (+/-)</option>
                            <option value="split">Cargo y Abono separados</option>
                          </select>
                        </label>

                        {entry.mapping.amountMode === 'single' ? (
                          <label className="text-xs text-slate-600 dark:text-slate-400">
                            <span className="block mb-1 font-medium">Columna Importe</span>
                            <select
                              value={entry.mapping.amountCol}
                              onChange={(e) => {
                                const val = Number(e.target.value);
                                updateEntry(entry.id, (prev) => ({
                                  ...prev,
                                  mapping: { ...prev.mapping, amountCol: val },
                                }));
                              }}
                              className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                            >
                              {entry.doc.headers.map((h, i) => (
                                <option key={i} value={i}>
                                  {h || `Columna ${i + 1}`}
                                </option>
                              ))}
                            </select>
                          </label>
                        ) : (
                          <>
                            <label className="text-xs text-slate-600 dark:text-slate-400">
                              <span className="block mb-1 font-medium">Columna Cargo / Debe</span>
                              <select
                                value={entry.mapping.debitCol}
                                onChange={(e) => {
                                  const val = Number(e.target.value);
                                  updateEntry(entry.id, (prev) => ({
                                    ...prev,
                                    mapping: { ...prev.mapping, debitCol: val },
                                  }));
                                }}
                                className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                              >
                                {entry.doc.headers.map((h, i) => (
                                  <option key={i} value={i}>
                                    {h || `Columna ${i + 1}`}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <label className="text-xs text-slate-600 dark:text-slate-400">
                              <span className="block mb-1 font-medium">Columna Abono / Haber</span>
                              <select
                                value={entry.mapping.creditCol}
                                onChange={(e) => {
                                  const val = Number(e.target.value);
                                  updateEntry(entry.id, (prev) => ({
                                    ...prev,
                                    mapping: { ...prev.mapping, creditCol: val },
                                  }));
                                }}
                                className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                              >
                                {entry.doc.headers.map((h, i) => (
                                  <option key={i} value={i}>
                                    {h || `Columna ${i + 1}`}
                                  </option>
                                ))}
                              </select>
                            </label>
                          </>
                        )}
                      </div>
                    )}

                    {previewSlice.length > 0 ? (
                      <div className="overflow-x-auto">
                        <table className="w-full border-collapse text-left text-xs">
                          <thead>
                            <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500 dark:border-slate-800 dark:bg-slate-900/80 dark:text-slate-400">
                              <th className="px-4 py-2 font-medium">Fecha</th>
                              <th className="px-4 py-2 font-medium">Comercio / Concepto</th>
                              <th className="px-4 py-2 font-medium">Categoría automática</th>
                              <th className="px-4 py-2 font-medium text-right">Importe</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                            {previewSlice.map((row, idx) => {
                              const preview = classifyMovement(row.rawDescription, row.amount, rules);
                              return (
                                <tr key={`${row.fingerprint}-${idx}`} className="text-slate-700 dark:text-slate-300">
                                  <td className="px-4 py-2 font-mono-tabular whitespace-nowrap">
                                    {formatDateEs(row.date)}
                                  </td>
                                  <td className="px-4 py-2">
                                    <div className="font-medium text-slate-900 truncate max-w-xs dark:text-slate-100">
                                      {preview.merchant}
                                    </div>
                                    <div className="text-[11px] text-slate-400 truncate max-w-xs dark:text-slate-500">
                                      {row.rawDescription}
                                    </div>
                                  </td>
                                  <td className="px-4 py-2 text-slate-700 whitespace-nowrap dark:text-slate-300">
                                    {preview.category}
                                    {preview.matchedKeyword && (
                                      <span className="ml-1.5 text-[11px] text-slate-400 dark:text-slate-500">
                                        · {preview.matchedKeyword}
                                      </span>
                                    )}
                                  </td>
                                  <td
                                    className={`px-4 py-2 text-right font-mono-tabular whitespace-nowrap ${
                                      row.amount < 0
                                        ? 'text-slate-900 dark:text-slate-100'
                                        : 'text-emerald-700 dark:text-emerald-400'
                                    }`}
                                  >
                                    {formatSignedCurrency(row.amount, currencySymbol)}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                        {rows.length > 5 && (
                          <div className="border-t border-slate-100 px-4 py-2 text-[11px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
                            Mostrando 5 de {rows.length} movimientos detectados en este extracto.
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="px-4 py-4 text-xs text-amber-700 dark:text-amber-400">
                        {isPdf
                          ? 'No se han detectado filas con fecha e importe válidos desde la línea seleccionada. Pulsa «Inicio tabla» para elegir dónde empieza la tabla de movimientos o «Columnas» para ajustar el mapeo.'
                          : 'No se han detectado filas con fecha e importe válidos. Pulsa «Columnas» para ajustar el mapeo manualmente.'}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-6 py-4 dark:border-slate-800 dark:bg-slate-950/60">
          <div className="text-xs text-slate-500 font-mono-tabular dark:text-slate-400">
            {entries.length > 0
              ? `${entries.length} archivo(s) · ${totalParsedRows} movimientos listos para clasificar`
              : 'Ningún archivo seleccionado'}
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleClose}
              disabled={isSubmitting || isParsingFiles}
              className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => void handleConfirmImport()}
              disabled={isSubmitting || isParsingFiles || totalParsedRows === 0}
              className="inline-flex items-center gap-2 rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap shrink-0 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
            >
              <Check className="h-3.5 w-3.5" />
              {isSubmitting ? 'Importando...' : 'Importar y clasificar'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
