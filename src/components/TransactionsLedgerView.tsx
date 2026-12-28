import React, { useMemo, useState } from 'react';
import { Download, Search, SlidersHorizontal, X } from 'lucide-react';
import {
  type CategoryGroup,
  type CategoryItem,
  type ExpenseCategory,
  type PersonProfile,
  type Transaction,
} from '../shared/types.ts';
import {
  formatDateEs,
  formatMonthLabel,
  formatSignedCurrency,
  groupMonthsByYear,
  isYearPeriod,
  matchesPeriod,
} from '../lib/format.ts';

interface TransactionsLedgerViewProps {
  people: PersonProfile[];
  categoryGroups: CategoryGroup[];
  categories: CategoryItem[];
  transactions: Transaction[];
  currencySymbol: string;
  availableMonths: string[];
  availableBanks: string[];
  selectedPerson: string;
  selectedMonth: string;
  selectedBank: string;
  selectedCategory: string;
  onSelectPerson: (personId: string) => void;
  onSelectMonth: (month: string) => void;
  onSelectBank: (bank: string) => void;
  onSelectCategory: (cat: string) => void;
  onUpdateCategory: (tx: Transaction, nextCategory: ExpenseCategory) => Promise<void>;
  onUpdatePerson: (tx: Transaction, nextPersonId: string) => Promise<void>;
  onCreateRuleFromTx: (tx: Transaction, preferredCategory?: ExpenseCategory) => void;
  onOpenImport: () => void;
}

export const TransactionsLedgerView: React.FC<TransactionsLedgerViewProps> = ({
  people,
  categoryGroups,
  categories,
  transactions,
  currencySymbol,
  availableMonths,
  availableBanks,
  selectedPerson,
  selectedMonth,
  selectedBank,
  selectedCategory,
  onSelectPerson,
  onSelectMonth,
  onSelectBank,
  onSelectCategory,
  onUpdateCategory,
  onUpdatePerson,
  onCreateRuleFromTx,
  onOpenImport,
}) => {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'expense' | 'income' | 'unclassified'>('all');
  const [sortBy, setSortBy] = useState<'date_desc' | 'date_asc' | 'amount_asc' | 'amount_desc'>('date_desc');
  const [recentRuleSuggestion, setRecentRuleSuggestion] = useState<{
    tx: Transaction;
    category: ExpenseCategory;
  } | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);

  const personById = useMemo(() => {
    const map = new Map<string, PersonProfile>();
    for (const p of people) map.set(p.id, p);
    return map;
  }, [people]);

  const monthsByYear = useMemo(() => groupMonthsByYear(availableMonths), [availableMonths]);

  const categoryNamesByGroupId = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const cat of categories) {
      const set = map.get(cat.groupId) || new Set<string>();
      set.add(cat.name);
      map.set(cat.groupId, set);
    }
    return map;
  }, [categories]);

  const groupedCategoryOptions = useMemo(() => {
    return categoryGroups
      .map((group) => ({
        group,
        items: categories.filter((c) => c.groupId === group.id),
      }))
      .filter((entry) => entry.items.length > 0);
  }, [categoryGroups, categories]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const isGroupFilter = selectedCategory.startsWith('GROUP:');
    const targetGroupCats = isGroupFilter
      ? categoryNamesByGroupId.get(selectedCategory.slice(6))
      : null;

    const list = transactions.filter((tx) => {
      if (selectedPerson !== 'ALL' && tx.personId !== selectedPerson) return false;
      if (!matchesPeriod(tx.month, selectedMonth)) return false;
      if (selectedBank !== 'ALL' && tx.bankName !== selectedBank) return false;
      if (selectedCategory !== 'ALL') {
        if (isGroupFilter) {
          if (!targetGroupCats || !targetGroupCats.has(tx.category)) return false;
        } else if (tx.category !== selectedCategory) {
          return false;
        }
      }

      if (typeFilter === 'expense' && tx.amount >= 0) return false;
      if (typeFilter === 'income' && tx.amount <= 0) return false;
      if (typeFilter === 'unclassified' && tx.classificationSource !== 'sin_regla') return false;

      if (q) {
        const personName = personById.get(tx.personId)?.name || '';
        const hay =
          `${tx.merchant} ${tx.rawDescription} ${tx.category} ${tx.bankName} ${personName} ${tx.matchedKeyword || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      if (sortBy === 'date_asc') return a.date.localeCompare(b.date);
      if (sortBy === 'amount_asc') return a.amount - b.amount;
      if (sortBy === 'amount_desc') return b.amount - a.amount;
      return b.date.localeCompare(a.date);
    });

    return list;
  }, [
    transactions,
    selectedPerson,
    selectedMonth,
    selectedBank,
    selectedCategory,
    categoryNamesByGroupId,
    typeFilter,
    search,
    sortBy,
    personById,
  ]);

  const filteredSummary = useMemo(() => {
    let totalExp = 0;
    let totalInc = 0;
    for (const tx of filtered) {
      if (tx.amount < 0) totalExp += Math.abs(tx.amount);
      else totalInc += tx.amount;
    }
    return { totalExp, totalInc };
  }, [filtered]);

  async function handleCategoryChange(tx: Transaction, nextCat: ExpenseCategory) {
    if (tx.category === nextCat) return;
    setSavingId(tx.id);
    try {
      await onUpdateCategory(tx, nextCat);
      setRecentRuleSuggestion({ tx, category: nextCat });
    } finally {
      setSavingId(null);
    }
  }

  async function handlePersonChange(tx: Transaction, nextPersonId: string) {
    if (tx.personId === nextPersonId) return;
    setSavingId(tx.id);
    try {
      await onUpdatePerson(tx, nextPersonId);
    } finally {
      setSavingId(null);
    }
  }

  function handleExportCsv() {
    const headers = [
      'Fecha',
      'Titular',
      'Banco',
      'Comercio',
      'Concepto original',
      'Categoria',
      'Origen',
      'Palabra clave',
      'Importe',
      'Divisa',
    ];
    const escapeCell = (val: string) => `"${val.replace(/"/g, '""')}"`;
    const lines = [
      headers.join(';'),
      ...filtered.map((tx) =>
        [
          tx.date,
          personById.get(tx.personId)?.name || '',
          tx.bankName,
          tx.merchant,
          tx.rawDescription,
          tx.category,
          tx.classificationSource,
          tx.matchedKeyword || '',
          tx.amount.toFixed(2).replace('.', ','),
          tx.currency,
        ]
          .map((c) => escapeCell(String(c)))
          .join(';'),
      ),
    ];

    const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const periodSlug =
      selectedMonth === 'ALL'
        ? 'completo'
        : isYearPeriod(selectedMonth)
          ? `anio_${selectedMonth.slice(5)}`
          : selectedMonth;
    a.download = `cuentas_villaluz_movimientos_${periodSlug}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-4">
      {/* Filter Toolbar */}
      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por comercio, concepto, titular o palabra clave..."
              className="w-full rounded-md border border-slate-300 bg-white py-2 pl-9 pr-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-slate-400"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                aria-label="Limpiar búsqueda"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Titular"
              value={selectedPerson}
              onChange={(e) => onSelectPerson(e.target.value)}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs font-medium text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-slate-400"
            >
              <option value="ALL">Todos (Total conjunto)</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Periodo"
              value={selectedMonth}
              onChange={(e) => onSelectMonth(e.target.value)}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-slate-400"
            >
              <option value="ALL">Todos los periodos</option>
              {monthsByYear.map(({ year, months }) => (
                <optgroup key={year} label={`Año ${year}`}>
                  <option value={`YEAR:${year}`}>
                    Año {year} completo ({months.length} {months.length === 1 ? 'mes' : 'meses'})
                  </option>
                  {months.map((m) => (
                    <option key={m} value={m}>
                      {formatMonthLabel(m)}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>

            <select
              aria-label="Banco"
              value={selectedBank}
              onChange={(e) => onSelectBank(e.target.value)}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-slate-400"
            >
              <option value="ALL">Todos los bancos</option>
              {availableBanks.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>

            <select
              aria-label="Categoría"
              value={selectedCategory}
              onChange={(e) => onSelectCategory(e.target.value)}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-slate-400"
            >
              <option value="ALL">Todas las categorías</option>
              <optgroup label="Bloques padre">
                {categoryGroups.map((g) => (
                  <option key={g.id} value={`GROUP:${g.id}`}>
                    Bloque · {g.name}
                  </option>
                ))}
              </optgroup>
              {groupedCategoryOptions.map(({ group, items }) => (
                <optgroup key={group.id} label={group.name}>
                  {items.map((cat) => (
                    <option key={cat.id} value={cat.name}>
                      {cat.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>

            <select
              aria-label="Ordenar por"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-slate-400"
            >
              <option value="date_desc">Más recientes</option>
              <option value="date_asc">Más antiguos</option>
              <option value="amount_asc">Mayor gasto primero</option>
              <option value="amount_desc">Mayor ingreso primero</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3 dark:border-slate-800">
          <div className="flex items-center gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-800">
            {(
              [
                { id: 'all', label: 'Todos' },
                { id: 'expense', label: 'Gastos' },
                { id: 'income', label: 'Ingresos' },
                { id: 'unclassified', label: 'Sin regla' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setTypeFilter(tab.id)}
                className={`rounded px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  typeFilter === tab.id
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 dark:text-slate-400">
            <span className="font-mono-tabular">
              {filtered.length} movimientos · Gastos:{' '}
              <strong className="font-semibold text-slate-900 dark:text-slate-100">
                {formatSignedCurrency(-filteredSummary.totalExp, currencySymbol)}
              </strong>{' '}
              · Ingresos:{' '}
              <strong className="font-semibold text-emerald-700 dark:text-emerald-400">
                {formatSignedCurrency(filteredSummary.totalInc, currencySymbol)}
              </strong>
            </span>
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={filtered.length === 0}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              Exportar CSV
            </button>
          </div>
        </div>
      </div>

      {/* Inline Rule Suggestion Banner */}
      {recentRuleSuggestion && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-300 bg-slate-50 px-4 py-3 text-xs dark:border-slate-700 dark:bg-slate-900">
          <div className="text-slate-700 dark:text-slate-300">
            Has cambiado{' '}
            <strong className="font-semibold text-slate-900 dark:text-slate-100">
              {recentRuleSuggestion.tx.merchant}
            </strong>{' '}
            a{' '}
            <strong className="font-semibold text-slate-900 dark:text-slate-100">
              {recentRuleSuggestion.category}
            </strong>
            . ¿Quieres crear una regla automática por palabra clave para futuros extractos?
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                onCreateRuleFromTx(recentRuleSuggestion.tx, recentRuleSuggestion.category);
                setRecentRuleSuggestion(null);
              }}
              className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white whitespace-nowrap shrink-0"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Crear regla automática
            </button>
            <button
              type="button"
              onClick={() => setRecentRuleSuggestion(null)}
              className="rounded-md p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              aria-label="Descartar sugerencia"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* High-Density Ledger Table */}
      <div className="overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        {filtered.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
              No hay movimientos que coincidan con los filtros
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Ajusta el buscador o importa un nuevo extracto CSV, Excel o PDF.
            </p>
            {transactions.length === 0 && (
              <button
                type="button"
                onClick={onOpenImport}
                className="mt-4 rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white"
              >
                Importar extracto
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-800/70 dark:text-slate-400">
                  <th className="px-4 py-2.5 font-medium whitespace-nowrap">Fecha</th>
                  <th className="px-4 py-2.5 font-medium whitespace-nowrap">Titular</th>
                  <th className="px-4 py-2.5 font-medium">Comercio y concepto</th>
                  <th className="px-4 py-2.5 font-medium whitespace-nowrap">Banco</th>
                  <th className="px-4 py-2.5 font-medium whitespace-nowrap">Categoría</th>
                  <th className="px-4 py-2.5 font-medium whitespace-nowrap">Clasificación</th>
                  <th className="px-4 py-2.5 font-medium text-right whitespace-nowrap">Importe</th>
                  <th className="px-3 py-2.5 font-medium text-right whitespace-nowrap">Regla</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filtered.map((tx) => (
                  <tr key={tx.id} className="hover:bg-slate-50/75 dark:hover:bg-slate-800/40 transition-colors">
                    <td className="px-4 py-2.5 font-mono-tabular text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {formatDateEs(tx.date)}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <select
                        aria-label={`Titular de ${tx.merchant}`}
                        value={tx.personId}
                        disabled={savingId === tx.id}
                        onChange={(e) => void handlePersonChange(tx, e.target.value)}
                        className="rounded border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800 focus:border-slate-900 focus:outline-none hover:border-slate-300 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:border-slate-600 dark:focus:border-slate-400"
                      >
                        {people.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-4 py-2.5 max-w-md">
                      <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                        {tx.merchant}
                      </div>
                      <div
                        className="text-[11px] text-slate-400 dark:text-slate-500 truncate"
                        title={tx.rawDescription}
                      >
                        {tx.rawDescription}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {tx.bankName}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <select
                        aria-label={`Categoría de ${tx.merchant}`}
                        value={tx.category}
                        disabled={savingId === tx.id}
                        onChange={(e) => void handleCategoryChange(tx, e.target.value as ExpenseCategory)}
                        className="rounded border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900 focus:border-slate-900 focus:outline-none hover:border-slate-300 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:hover:border-slate-600 dark:focus:border-slate-400"
                      >
                        {groupedCategoryOptions.map(({ group, items }) => (
                          <optgroup key={group.id} label={group.name}>
                            {items.map((cat) => (
                              <option key={cat.id} value={cat.name}>
                                {cat.name}
                              </option>
                            ))}
                          </optgroup>
                        ))}
                        {!categories.some((c) => c.name === tx.category) && (
                          <option value={tx.category}>{tx.category}</option>
                        )}
                      </select>
                    </td>
                    <td className="px-4 py-2.5 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {tx.classificationSource === 'regla' && (
                        <span>
                          Regla{tx.matchedKeyword ? ` · ${tx.matchedKeyword}` : ''}
                        </span>
                      )}
                      {tx.classificationSource === 'manual' && <span>Manual</span>}
                      {tx.classificationSource === 'sin_regla' && (
                        <span className="text-amber-700 dark:text-amber-400 font-medium">Sin regla</span>
                      )}
                    </td>
                    <td
                      className={`px-4 py-2.5 text-right font-mono-tabular font-semibold whitespace-nowrap ${
                        tx.amount < 0
                          ? 'text-slate-900 dark:text-slate-100'
                          : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      {formatSignedCurrency(tx.amount, currencySymbol)}
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onCreateRuleFromTx(tx)}
                        title="Crear regla a partir de este concepto"
                        className="rounded px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                      >
                        + Regla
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
