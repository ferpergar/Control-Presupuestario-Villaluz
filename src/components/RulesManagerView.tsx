import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Pencil, Plus, RefreshCw, RotateCcw, Search, Trash2, X } from 'lucide-react';
import { classifyMovement } from '../shared/classifier.ts';
import {
  FALLBACK_EXPENSE_CATEGORY,
  type CategoryGroup,
  type CategoryItem,
  type ClassificationRule,
  type ExpenseCategory,
  type RuleAppliesTo,
  type RuleMatchType,
} from '../shared/types.ts';

export interface RuleDraft {
  editingId?: string;
  name: string;
  keywordsText: string;
  matchType: RuleMatchType;
  appliesTo: RuleAppliesTo;
  category: ExpenseCategory;
  cleanMerchant: string;
  isRecurring: boolean;
  priority: number;
  sampleRawDescription?: string;
  sampleAmount?: number;
}

interface RulesManagerViewProps {
  rules: ClassificationRule[];
  categoryGroups: CategoryGroup[];
  categories: CategoryItem[];
  draftToOpen: RuleDraft | null;
  onClearDraftToOpen: () => void;
  onCreateRule: (payload: {
    name: string;
    keywords: string[];
    matchType: RuleMatchType;
    appliesTo: RuleAppliesTo;
    category: ExpenseCategory;
    cleanMerchant?: string;
    isRecurring: boolean;
    priority: number;
    applyToExisting: boolean;
  }) => Promise<number>;
  onUpdateRule: (
    id: string,
    patch: Partial<{
      name: string;
      keywords: string[];
      matchType: RuleMatchType;
      appliesTo: RuleAppliesTo;
      category: ExpenseCategory;
      cleanMerchant: string;
      isRecurring: boolean;
      priority: number;
      enabled: boolean;
    }>,
  ) => Promise<void>;
  onDeleteRule: (id: string) => Promise<void>;
  onReclassifyAll: (preserveManual: boolean) => Promise<number>;
  onResetDefaults: () => Promise<void>;
}

const EMPTY_DRAFT: RuleDraft = {
  name: '',
  keywordsText: '',
  matchType: 'contains',
  appliesTo: 'expense',
  category: FALLBACK_EXPENSE_CATEGORY,
  cleanMerchant: '',
  isRecurring: false,
  priority: 110,
};

export const RulesManagerView: React.FC<RulesManagerViewProps> = ({
  rules,
  categoryGroups,
  categories,
  draftToOpen,
  onClearDraftToOpen,
  onCreateRule,
  onUpdateRule,
  onDeleteRule,
  onReclassifyAll,
  onResetDefaults,
}) => {
  const [search, setSearch] = useState('');
  const [testConcept, setTestConcept] = useState('COMPRA TARJ. 4921****1234 MERCADONA S.A. MADRID');
  const [testAmountSign, setTestAmountSign] = useState<'expense' | 'income'>('expense');
  const [modalDraft, setModalDraft] = useState<RuleDraft | null>(null);
  const [applyToExisting, setApplyToExisting] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);

  useEffect(() => {
    if (draftToOpen) {
      setModalDraft({ ...draftToOpen });
      setApplyToExisting(true);
      setModalError(null);
      onClearDraftToOpen();
    }
  }, [draftToOpen, onClearDraftToOpen]);

  const activeDraft = modalDraft;

  const sampleMatchCheck = useMemo(() => {
    if (!activeDraft?.sampleRawDescription) return null;
    const keywords = activeDraft.keywordsText
      .split(/[\n,;]+/)
      .map((k) => k.trim())
      .filter((k) => k.length > 0);
    if (keywords.length === 0) return { matched: false, keyword: undefined };

    const tempRule: ClassificationRule = {
      id: '__preview__',
      name: activeDraft.name || 'Vista previa',
      keywords,
      matchType: activeDraft.matchType,
      appliesTo: activeDraft.appliesTo,
      category: activeDraft.category,
      cleanMerchant: activeDraft.cleanMerchant || undefined,
      isRecurring: activeDraft.isRecurring,
      priority: activeDraft.priority,
      enabled: true,
      isSystem: false,
      createdAt: '',
      updatedAt: '',
    };
    const res = classifyMovement(
      activeDraft.sampleRawDescription,
      activeDraft.sampleAmount ?? -10,
      [tempRule],
    );
    return {
      matched: res.matchedRuleId === '__preview__',
      keyword: res.matchedKeyword,
    };
  }, [activeDraft]);

  const sortedRules = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...rules]
      .filter((r) => {
        if (!q) return true;
        return (
          r.name.toLowerCase().includes(q) ||
          r.category.toLowerCase().includes(q) ||
          r.keywords.some((k) => k.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => {
        if (b.priority !== a.priority) return b.priority - a.priority;
        if (a.isSystem !== b.isSystem) return a.isSystem ? 1 : -1;
        return a.name.localeCompare(b.name);
      });
  }, [rules, search]);

  const testResult = useMemo(() => {
    if (!testConcept.trim()) return null;
    return classifyMovement(testConcept, testAmountSign === 'expense' ? -25 : 500, rules);
  }, [testConcept, testAmountSign, rules]);

  function openNewRuleModal() {
    onClearDraftToOpen();
    setModalError(null);
    setModalDraft({ ...EMPTY_DRAFT });
  }

  function openEditModal(rule: ClassificationRule) {
    onClearDraftToOpen();
    setModalError(null);
    setModalDraft({
      editingId: rule.id,
      name: rule.name,
      keywordsText: rule.keywords.join(', '),
      matchType: rule.matchType,
      appliesTo: rule.appliesTo,
      category: rule.category,
      cleanMerchant: rule.cleanMerchant || '',
      isRecurring: rule.isRecurring,
      priority: rule.priority,
    });
  }

  function closeModal() {
    onClearDraftToOpen();
    setModalError(null);
    setModalDraft(null);
  }

  async function handleSaveDraft(e: React.FormEvent) {
    e.preventDefault();
    if (!activeDraft) return;
    setModalError(null);
    const keywords = activeDraft.keywordsText
      .split(/[\n,;]+/)
      .map((k) => k.trim())
      .filter((k) => k.length > 0);
    if (keywords.length === 0) {
      setModalError('Debes escribir al menos una palabra clave válida.');
      return;
    }

    setBusy(true);
    try {
      if (activeDraft.editingId) {
        await onUpdateRule(activeDraft.editingId, {
          name: activeDraft.name.trim() || keywords[0],
          keywords,
          matchType: activeDraft.matchType,
          appliesTo: activeDraft.appliesTo,
          category: activeDraft.category,
          cleanMerchant: activeDraft.cleanMerchant.trim(),
          isRecurring: activeDraft.isRecurring,
          priority: activeDraft.priority,
        });
        setNotice('Regla actualizada. Pulsa «Reclasificar movimientos» si quieres aplicarla al histórico.');
      } else {
        const count = await onCreateRule({
          name: activeDraft.name.trim() || keywords[0],
          keywords,
          matchType: activeDraft.matchType,
          appliesTo: activeDraft.appliesTo,
          category: activeDraft.category,
          cleanMerchant: activeDraft.cleanMerchant.trim() || undefined,
          isRecurring: activeDraft.isRecurring,
          priority: activeDraft.priority,
          applyToExisting,
        });
        setNotice(
          count > 0
            ? `Regla guardada y aplicada a ${count} movimiento(s) existente(s).`
            : 'Regla guardada en tu servidor.',
        );
      }
      closeModal();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'No se pudo guardar la regla.');
    } finally {
      setBusy(false);
    }
  }

  async function handleReclassify() {
    setBusy(true);
    try {
      const updated = await onReclassifyAll(true);
      setNotice(`Motor ejecutado: ${updated} movimiento(s) actualizado(s) (se respetaron los cambios manuales).`);
    } finally {
      setBusy(false);
    }
  }

  async function handleReset() {
    setBusy(true);
    try {
      await onResetDefaults();
      setNotice('Reglas predefinidas restauradas.');
    } finally {
      setBusy(false);
    }
  }

  function updateDraftField<K extends keyof RuleDraft>(key: K, val: RuleDraft[K]) {
    setModalError(null);
    setModalDraft((prev) => (prev ? { ...prev, [key]: val } : prev));
  }

  return (
    <div className="space-y-5">
      {/* Live Concept Tester */}
      <section className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Probador de palabras clave</h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Escribe un concepto bancario tal como aparece en tu CSV para verificar qué regla lo clasifica.
            </p>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-3">
          <input
            type="text"
            value={testConcept}
            onChange={(e) => setTestConcept(e.target.value)}
            placeholder="Ej: ADEUDO SEPA IBERDROLA CLIENTES..."
            className="flex-1 min-w-[240px] rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-slate-400"
          />
          <select
            aria-label="Tipo de movimiento de prueba"
            value={testAmountSign}
            onChange={(e) => setTestAmountSign(e.target.value as 'expense' | 'income')}
            className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-slate-400"
          >
            <option value="expense">Importe negativo (Gasto)</option>
            <option value="income">Importe positivo (Ingreso)</option>
          </select>
        </div>

        {testResult && (
          <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3 text-xs text-slate-700 dark:border-slate-800 dark:text-slate-300">
            <span>
              Categoría asignada: <strong className="font-semibold text-slate-900 dark:text-slate-100">{testResult.category}</strong>
            </span>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
            <span>
              Comercio limpio: <strong className="font-semibold text-slate-900 dark:text-slate-100">{testResult.merchant}</strong>
            </span>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
            {testResult.matchedKeyword ? (
              <span>
                Regla: <strong className="font-medium text-slate-900 dark:text-slate-100">{testResult.matchedRuleName}</strong> (palabra clave{' '}
                <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-800 dark:bg-slate-800 dark:text-slate-200">{testResult.matchedKeyword}</code>)
              </span>
            ) : (
              <span className="font-medium text-amber-700 dark:text-amber-400">Sin coincidencia (cae en categoría por defecto)</span>
            )}
          </div>
        )}
      </section>

      {notice && (
        <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-slate-400 hover:text-slate-700 dark:text-slate-500 dark:hover:text-slate-200">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Rules Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full sm:w-80">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filtrar reglas o palabras clave..."
            className="w-full rounded-md border border-slate-300 bg-white py-2 pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-slate-400"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleReset()}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Restablecer base
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleReclassify()}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Reclasificar movimientos
          </button>
          <button
            type="button"
            onClick={openNewRuleModal}
            className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
          >
            <Plus className="h-3.5 w-3.5" />
            Nueva regla
          </button>
        </div>
      </div>

      {/* Rules Table */}
      <div className="overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                <th className="px-4 py-2.5 font-medium whitespace-nowrap">Activa</th>
                <th className="px-4 py-2.5 font-medium">Regla y palabras clave</th>
                <th className="px-4 py-2.5 font-medium whitespace-nowrap">Categoría</th>
                <th className="px-4 py-2.5 font-medium whitespace-nowrap">Alcance</th>
                <th className="px-4 py-2.5 font-medium text-right whitespace-nowrap">Prioridad</th>
                <th className="px-4 py-2.5 font-medium text-right whitespace-nowrap">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {sortedRules.map((rule) => (
                <tr key={rule.id} className={!rule.enabled ? 'opacity-55' : 'hover:bg-slate-50/75 dark:hover:bg-slate-800/50'}>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <input
                      type="checkbox"
                      aria-label={`Activar regla ${rule.name}`}
                      checked={rule.enabled}
                      onChange={(e) => void onUpdateRule(rule.id, { enabled: e.target.checked })}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900 focus:ring-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
                    />
                  </td>
                  <td className="px-4 py-3 max-w-lg">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">{rule.name}</span>
                      <span className="text-[11px] text-slate-400 dark:text-slate-500">
                        · {rule.isSystem ? 'Predefinida' : 'Personalizada'}
                      </span>
                      {rule.isRecurring && (
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">· Recurrente</span>
                      )}
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-slate-500 line-clamp-2 dark:text-slate-400">
                      {rule.keywords.join(', ')}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-slate-800 whitespace-nowrap dark:text-slate-200">{rule.category}</td>
                  <td className="px-4 py-3 text-slate-500 whitespace-nowrap dark:text-slate-400">
                    {rule.appliesTo === 'expense'
                      ? 'Solo gastos'
                      : rule.appliesTo === 'income'
                        ? 'Solo ingresos'
                        : 'Todos'}
                    <span className="mx-1 text-slate-300 dark:text-slate-700">·</span>
                    {rule.matchType === 'exact'
                      ? 'Exacto'
                      : rule.matchType === 'regex'
                        ? 'Regex'
                        : 'Contiene'}
                  </td>
                  <td className="px-4 py-3 text-right font-mono-tabular text-slate-600 whitespace-nowrap dark:text-slate-400">
                    {rule.priority}
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openEditModal(rule)}
                        className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                        aria-label={`Editar ${rule.name}`}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDeleteRule(rule.id)}
                        className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-700 dark:text-slate-500 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                        aria-label={`Eliminar ${rule.name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create / Edit Rule Modal */}
      {activeDraft && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 dark:bg-black/65"
          role="dialog"
          aria-modal="true"
          aria-labelledby="rule-modal-title"
        >
          <form
            onSubmit={(e) => void handleSaveDraft(e)}
            className="w-full max-w-lg rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
              <h3 id="rule-modal-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {activeDraft.editingId ? 'Editar regla de clasificación' : 'Nueva regla por palabras clave'}
              </h3>
              <button
                type="button"
                onClick={closeModal}
                className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-500 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4 p-6 text-xs">
              {modalError && (
                <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
                  {modalError}
                </div>
              )}

              <div>
                <label className="block font-medium text-slate-700 mb-1 dark:text-slate-300">Nombre de la regla</label>
                <input
                  type="text"
                  required
                  value={activeDraft.name}
                  onChange={(e) => updateDraftField('name', e.target.value)}
                  placeholder="Ej: Supermercado del barrio"
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-slate-400"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1 dark:text-slate-300">
                  Palabras clave (separadas por comas)
                </label>
                <textarea
                  rows={3}
                  required
                  value={activeDraft.keywordsText}
                  onChange={(e) => updateDraftField('keywordsText', e.target.value)}
                  placeholder="MERCADONA, CONSUM, SUPERMERCADO"
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-slate-400"
                />
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  No distingue mayúsculas ni tildes. Si cualquiera de las palabras clave aparece en el concepto, se aplicará esta regla.
                </p>

                {activeDraft.sampleRawDescription && sampleMatchCheck && (
                  <div
                    className={`mt-2 flex items-start gap-2 rounded-md border px-3 py-2 text-[11px] ${
                      sampleMatchCheck.matched
                        ? 'border-emerald-200 bg-emerald-50/70 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300'
                        : 'border-amber-200 bg-amber-50/80 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300'
                    }`}
                  >
                    {sampleMatchCheck.matched ? (
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="font-medium">
                        {sampleMatchCheck.matched
                          ? 'Coincide con el movimiento original'
                          : 'No coincide con el concepto original (ajusta la palabra clave)'}
                      </div>
                      <div className="mt-0.5 truncate font-mono opacity-80" title={activeDraft.sampleRawDescription}>
                        {activeDraft.sampleRawDescription}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block font-medium text-slate-700 mb-1 dark:text-slate-300">Categoría destino</label>
                  <select
                    value={activeDraft.category}
                    onChange={(e) => updateDraftField('category', e.target.value as ExpenseCategory)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-slate-400"
                  >
                    {categoryGroups.map((group) => {
                      const groupCats = categories.filter((c) => c.groupId === group.id);
                      if (groupCats.length === 0) return null;
                      return (
                        <optgroup key={group.id} label={group.name}>
                          {groupCats.map((cat) => (
                            <option key={cat.id} value={cat.name}>
                              {cat.name}
                            </option>
                          ))}
                        </optgroup>
                      );
                    })}
                    {!categories.some((c) => c.name === activeDraft.category) && (
                      <option value={activeDraft.category}>{activeDraft.category}</option>
                    )}
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1 dark:text-slate-300">Comercio normalizado (opcional)</label>
                  <input
                    type="text"
                    value={activeDraft.cleanMerchant}
                    onChange={(e) => updateDraftField('cleanMerchant', e.target.value)}
                    placeholder="Ej: Mercadona"
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-slate-400"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1 dark:text-slate-300">Coincidencia</label>
                  <select
                    value={activeDraft.matchType}
                    onChange={(e) => updateDraftField('matchType', e.target.value as RuleMatchType)}
                    className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-slate-400"
                  >
                    <option value="contains">Contiene</option>
                    <option value="exact">Exacta</option>
                    <option value="regex">Regex</option>
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1 dark:text-slate-300">Aplicar a</label>
                  <select
                    value={activeDraft.appliesTo}
                    onChange={(e) => updateDraftField('appliesTo', e.target.value as RuleAppliesTo)}
                    className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-slate-400"
                  >
                    <option value="expense">Solo gastos</option>
                    <option value="income">Solo ingresos</option>
                    <option value="all">Todos</option>
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1 dark:text-slate-300">Prioridad</label>
                  <input
                    type="number"
                    min={1}
                    max={999}
                    value={activeDraft.priority}
                    onChange={(e) => updateDraftField('priority', Number(e.target.value) || 100)}
                    className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 font-mono-tabular text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-slate-400"
                  />
                </div>
              </div>

              <div className="space-y-2 pt-1">
                <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={activeDraft.isRecurring}
                    onChange={(e) => updateDraftField('isRecurring', e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
                  />
                  Marcar coincidencias como gasto o ingreso recurrente
                </label>

                {!activeDraft.editingId && (
                  <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={applyToExisting}
                      onChange={(e) => setApplyToExisting(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
                    />
                    Aplicar inmediatamente a los movimientos ya importados
                  </label>
                )}
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 border-t border-slate-200 bg-slate-50 px-6 py-4 dark:border-slate-800 dark:bg-slate-950/60">
              <button
                type="button"
                onClick={closeModal}
                className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-40 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
              >
                {busy ? 'Guardando...' : 'Guardar regla'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
