import React, { useState } from 'react';
import { Check, FileSpreadsheet, FileText, Plus, Trash2, Upload } from 'lucide-react';
import type { BankImport, PersonProfile } from '../shared/types.ts';
import { formatDateEs } from '../lib/format.ts';

interface ImportsHistoryViewProps {
  people: PersonProfile[];
  imports: BankImport[];
  storagePath: string;
  onRenamePerson: (id: string, name: string) => Promise<void>;
  onAddPerson: (name: string) => Promise<void>;
  onReassignImportPerson: (importId: string, personId: string) => Promise<void>;
  onDeleteImport: (id: string) => Promise<void>;
  onWipeAll: () => Promise<void>;
  onOpenImport: () => void;
}

export const ImportsHistoryView: React.FC<ImportsHistoryViewProps> = ({
  people,
  imports,
  storagePath,
  onRenamePerson,
  onAddPerson,
  onReassignImportPerson,
  onDeleteImport,
  onWipeAll,
  onOpenImport,
}) => {
  const [confirmWipe, setConfirmWipe] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [personDrafts, setPersonDrafts] = useState<Record<string, string>>({});
  const [newPersonName, setNewPersonName] = useState('');
  const [savedId, setSavedId] = useState<string | null>(null);

  async function handleDelete(id: string) {
    setBusyId(id);
    try {
      await onDeleteImport(id);
    } finally {
      setBusyId(null);
    }
  }

  async function handleWipe() {
    setBusyId('ALL');
    try {
      await onWipeAll();
      setConfirmWipe(false);
    } finally {
      setBusyId(null);
    }
  }

  async function handleSavePersonName(person: PersonProfile) {
    const draft = (personDrafts[person.id] ?? person.name).trim();
    if (!draft || draft === person.name) return;
    setBusyId(person.id);
    try {
      await onRenamePerson(person.id, draft);
      setSavedId(person.id);
      setTimeout(() => setSavedId((cur) => (cur === person.id ? null : cur)), 1500);
    } finally {
      setBusyId(null);
    }
  }

  async function handleCreatePerson(e: React.FormEvent) {
    e.preventDefault();
    if (!newPersonName.trim()) return;
    setBusyId('NEW_PERSON');
    try {
      await onAddPerson(newPersonName.trim());
      setNewPersonName('');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-5">
      {/* Storage & Global Actions */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Almacenamiento en tu servidor propio</h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Todos tus extractos, titulares y movimientos clasificados se guardan exclusivamente en{' '}
            <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-800 dark:bg-slate-800 dark:text-slate-200">
              {storagePath || 'data/cuentas-villaluz-ledger.json'}
            </code>
            . Ningún servicio externo recibe ni gestiona tus datos bancarios.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {imports.length > 0 && !confirmWipe && (
            <button
              type="button"
              onClick={() => setConfirmWipe(true)}
              className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-red-700 hover:bg-red-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-900 dark:text-red-400 dark:hover:bg-red-950/50"
            >
              Borrar todos los extractos
            </button>
          )}
          {confirmWipe && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busyId === 'ALL'}
                onClick={() => void handleWipe()}
                className="rounded-md bg-red-600 px-3 py-2 text-xs font-medium text-white hover:bg-red-700 whitespace-nowrap shrink-0 dark:bg-red-600 dark:hover:bg-red-500"
              >
                Confirmar borrado total
              </button>
              <button
                type="button"
                onClick={() => setConfirmWipe(false)}
                className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Cancelar
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={onOpenImport}
            className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
          >
            <Upload className="h-3.5 w-3.5" />
            Importar CSV / Excel / PDF
          </button>
        </div>
      </div>

      {/* People / Titulares Management */}
      <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-4 dark:border-slate-800 dark:bg-slate-900">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Titulares configurados</h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Personaliza los nombres de las personas para distinguir fácilmente los extractos de cada uno y consultar el gasto total conjunto.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {people.map((person) => {
            const draftVal = personDrafts[person.id] ?? person.name;
            const changed = draftVal.trim().length > 0 && draftVal.trim() !== person.name;
            return (
              <div
                key={person.id}
                className="flex items-center gap-2 rounded-md border border-slate-200 bg-slate-50/50 p-2.5 dark:border-slate-800 dark:bg-slate-950/60"
              >
                <span
                  className="h-3 w-3 rounded-xs shrink-0"
                  style={{ backgroundColor: person.color }}
                  aria-hidden="true"
                />
                <input
                  type="text"
                  aria-label={`Nombre de ${person.name}`}
                  value={draftVal}
                  onChange={(e) =>
                    setPersonDrafts((prev) => ({ ...prev, [person.id]: e.target.value }))
                  }
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleSavePersonName(person);
                    }
                  }}
                  className="min-w-0 flex-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:focus:border-slate-400"
                />
                <button
                  type="button"
                  disabled={!changed || busyId === person.id}
                  onClick={() => void handleSavePersonName(person)}
                  className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  {savedId === person.id ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-700 dark:text-emerald-400" />
                      Guardado
                    </>
                  ) : (
                    'Guardar'
                  )}
                </button>
              </div>
            );
          })}

          {people.length < 5 && (
            <form
              onSubmit={(e) => void handleCreatePerson(e)}
              className="flex items-center gap-2 rounded-md border border-dashed border-slate-300 bg-white p-2.5 dark:border-slate-700 dark:bg-slate-950/40"
            >
              <input
                type="text"
                value={newPersonName}
                onChange={(e) => setNewPersonName(e.target.value)}
                placeholder="Añadir otro titular..."
                className="min-w-0 flex-1 rounded border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-slate-400"
              />
              <button
                type="submit"
                disabled={!newPersonName.trim() || busyId === 'NEW_PERSON'}
                className="inline-flex items-center gap-1 rounded bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap shrink-0 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
              >
                <Plus className="h-3 w-3" />
                Añadir
              </button>
            </form>
          )}
        </div>
      </section>

      {/* Imported Batches Table */}
      <div className="overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        {imports.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-sm font-medium text-slate-900 dark:text-slate-100">Aún no has importado ningún extracto</p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Sube un archivo CSV, Excel o PDF de cualquiera de los titulares para empezar a clasificar los gastos.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                  <th className="px-4 py-2.5 font-medium">Archivo</th>
                  <th className="px-4 py-2.5 font-medium">Titular</th>
                  <th className="px-4 py-2.5 font-medium">Banco</th>
                  <th className="px-4 py-2.5 font-medium">Rango de fechas</th>
                  <th className="px-4 py-2.5 font-medium text-right">Importados</th>
                  <th className="px-4 py-2.5 font-medium text-right">Duplicados omitidos</th>
                  <th className="px-4 py-2.5 font-medium text-right">Fecha de carga</th>
                  <th className="px-4 py-2.5 font-medium text-right">Eliminar</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {imports.map((imp) => (
                  <tr key={imp.id} className="hover:bg-slate-50/75 dark:hover:bg-slate-800/50">
                    <td className="px-4 py-3 font-medium text-slate-900 dark:text-slate-100">
                      <div className="flex items-center gap-2">
                        {imp.fileName.toLowerCase().endsWith('.pdf') ? (
                          <FileText className="h-4 w-4 text-red-500 shrink-0 dark:text-red-400" />
                        ) : (
                          <FileSpreadsheet className="h-4 w-4 text-slate-400 shrink-0 dark:text-slate-500" />
                        )}
                        <span className="truncate max-w-xs">{imp.fileName}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <select
                        aria-label={`Titular de ${imp.fileName}`}
                        value={imp.personId}
                        disabled={busyId === imp.id}
                        onChange={async (e) => {
                          setBusyId(imp.id);
                          try {
                            await onReassignImportPerson(imp.id, e.target.value);
                          } finally {
                            setBusyId(null);
                          }
                        }}
                        className="rounded border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:focus:border-slate-400"
                      >
                        {people.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-4 py-3 text-slate-700 whitespace-nowrap dark:text-slate-300">{imp.bankName}</td>
                    <td className="px-4 py-3 font-mono-tabular text-slate-600 whitespace-nowrap dark:text-slate-400">
                      {formatDateEs(imp.dateRangeStart)} — {formatDateEs(imp.dateRangeEnd)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-tabular font-semibold text-slate-900 whitespace-nowrap dark:text-slate-100">
                      {imp.rowCount}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-tabular text-slate-500 whitespace-nowrap dark:text-slate-400">
                      {imp.skippedDuplicates}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-tabular text-slate-500 whitespace-nowrap dark:text-slate-400">
                      {formatDateEs(imp.createdAt.slice(0, 10))}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        disabled={busyId === imp.id}
                        onClick={() => void handleDelete(imp.id)}
                        className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-700 disabled:opacity-40 dark:text-slate-500 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                        aria-label={`Eliminar lote ${imp.fileName}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
