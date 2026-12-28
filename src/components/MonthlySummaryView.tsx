import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  Pencil,
  SlidersHorizontal,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import {
  TRANSFERS_CATEGORY_NAME,
  type AppSettings,
  type CategoryGroup,
  type CategoryItem,
  type ExpenseCategory,
  type PersonProfile,
  type Transaction,
} from '../shared/types.ts';
import {
  extractYearFromPeriod,
  formatCurrency,
  formatDateEs,
  formatMonthLabel,
  formatMonthShort,
  formatPeriodLabel,
  groupMonthsByYear,
  isYearPeriod,
  matchesPeriod,
} from '../lib/format.ts';

interface MonthlySummaryViewProps {
  people: PersonProfile[];
  categoryGroups: CategoryGroup[];
  categories: CategoryItem[];
  transactions: Transaction[];
  settings: AppSettings;
  selectedPerson: string;
  selectedMonth: string;
  selectedBank: string;
  availableMonths: string[];
  availableBanks: string[];
  isLoading: boolean;
  onSelectPerson: (personId: string) => void;
  onRenamePerson: (personId: string, nextName: string) => Promise<void>;
  onSelectMonth: (month: string) => void;
  onSelectBank: (bank: string) => void;
  onToggleExcludeTransfers: (next: boolean) => void;
  onOpenImport: (personId?: string) => void;
  onLoadSampleCsvs: () => Promise<void>;
  onDrillDownCategory: (category: ExpenseCategory) => void;
  onDrillDownGroup: (groupId: string) => void;
  onQuickCreateRule: (tx: Transaction) => void;
}

function formatAxisTick(value: number, symbol: string): string {
  if (value <= 0) return `0 ${symbol}`;
  if (value >= 1000) {
    const k = value / 1000;
    const formatted =
      k >= 10 ? Math.round(k).toString() : k.toFixed(1).replace('.', ',').replace(/,0$/, '');
    return `${formatted}k ${symbol}`;
  }
  return `${Math.round(value)} ${symbol}`;
}

export const MonthlySummaryView: React.FC<MonthlySummaryViewProps> = ({
  people,
  categoryGroups,
  categories,
  transactions,
  settings,
  selectedPerson,
  selectedMonth,
  selectedBank,
  availableMonths,
  availableBanks,
  isLoading,
  onSelectPerson,
  onRenamePerson,
  onSelectMonth,
  onSelectBank,
  onToggleExcludeTransfers,
  onOpenImport,
  onLoadSampleCsvs,
  onDrillDownCategory,
  onDrillDownGroup,
  onQuickCreateRule,
}) => {
  const [editingPersonId, setEditingPersonId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [breakdownMode, setBreakdownMode] = useState<'grouped' | 'flat'>('grouped');
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [chartMode, setChartMode] = useState<'monthly' | 'yearly'>('monthly');
  const chartScrollRef = useRef<HTMLDivElement | null>(null);

  const monthsByYear = useMemo(() => groupMonthsByYear(availableMonths), [availableMonths]);
  const selectedYearMode = isYearPeriod(selectedMonth);
  const activeYear = extractYearFromPeriod(selectedMonth);

  const personById = useMemo(() => {
    const map = new Map<string, PersonProfile>();
    for (const p of people) map.set(p.id, p);
    return map;
  }, [people]);

  const groupById = useMemo(() => {
    const map = new Map<string, CategoryGroup>();
    for (const g of categoryGroups) map.set(g.id, g);
    return map;
  }, [categoryGroups]);

  const categoryByName = useMemo(() => {
    const map = new Map<string, CategoryItem>();
    for (const c of categories) map.set(c.name, c);
    return map;
  }, [categories]);

  const transferCategoryNames = useMemo(() => {
    const set = new Set<string>([TRANSFERS_CATEGORY_NAME]);
    for (const c of categories) {
      if (c.kind === 'transfer') set.add(c.name);
    }
    return set;
  }, [categories]);

  const monthAndBankTx = useMemo(() => {
    return transactions.filter((t) => {
      if (!matchesPeriod(t.month, selectedMonth)) return false;
      if (selectedBank !== 'ALL' && t.bankName !== selectedBank) return false;
      return true;
    });
  }, [transactions, selectedMonth, selectedBank]);

  const personComparison = useMemo(() => {
    const stats = people.map((person) => ({
      person,
      expenses: 0,
      income: 0,
      count: 0,
    }));
    const statMap = new Map(stats.map((s) => [s.person.id, s]));

    for (const tx of monthAndBankTx) {
      const bucket = statMap.get(tx.personId) || stats[0];
      if (!bucket) continue;
      bucket.count += 1;

      const isTransfer = transferCategoryNames.has(tx.category);
      if (settings.excludeTransfersFromSpending && isTransfer) continue;

      if (tx.amount < 0) bucket.expenses += Math.abs(tx.amount);
      else if (tx.amount > 0) bucket.income += tx.amount;
    }

    const totalCombinedExpenses = stats.reduce((acc, s) => acc + s.expenses, 0);
    const totalCombinedIncome = stats.reduce((acc, s) => acc + s.income, 0);

    return {
      rows: stats.map((s) => ({
        ...s,
        net: s.income - s.expenses,
        sharePct: totalCombinedExpenses > 0 ? (s.expenses / totalCombinedExpenses) * 100 : 0,
      })),
      totalCombinedExpenses,
      totalCombinedIncome,
    };
  }, [people, monthAndBankTx, settings.excludeTransfersFromSpending, transferCategoryNames]);

  const scopedHistoryTx = useMemo(() => {
    return transactions.filter((t) => {
      if (selectedPerson !== 'ALL' && t.personId !== selectedPerson) return false;
      if (selectedBank !== 'ALL' && t.bankName !== selectedBank) return false;
      return true;
    });
  }, [transactions, selectedPerson, selectedBank]);

  const activeTx = useMemo(() => {
    if (selectedMonth === 'ALL') return scopedHistoryTx;
    return scopedHistoryTx.filter((t) => matchesPeriod(t.month, selectedMonth));
  }, [scopedHistoryTx, selectedMonth]);

  const metrics = useMemo(() => {
    let expenses = 0;
    let income = 0;
    let classifiedByRuleOrManual = 0;
    let recurringExpenses = 0;

    const categoryTotals = new Map<
      ExpenseCategory,
      { total: number; count: number; byPerson: Record<string, number> }
    >();

    const merchantTotals = new Map<
      string,
      { merchant: string; total: number; count: number; category: ExpenseCategory }
    >();

    for (const tx of activeTx) {
      if (tx.classificationSource !== 'sin_regla') {
        classifiedByRuleOrManual += 1;
      }

      const isTransfer = transferCategoryNames.has(tx.category);

      if (tx.amount < 0) {
        if (settings.excludeTransfersFromSpending && isTransfer) {
          continue;
        }
        const abs = Math.abs(tx.amount);
        expenses += abs;
        if (tx.isRecurring) recurringExpenses += abs;

        const bucket = categoryTotals.get(tx.category) || { total: 0, count: 0, byPerson: {} };
        bucket.total += abs;
        bucket.count += 1;
        bucket.byPerson[tx.personId] = (bucket.byPerson[tx.personId] || 0) + abs;
        categoryTotals.set(tx.category, bucket);

        const mKey = tx.merchant.toLowerCase();
        const mBucket = merchantTotals.get(mKey) || {
          merchant: tx.merchant,
          total: 0,
          count: 0,
          category: tx.category,
        };
        mBucket.total += abs;
        mBucket.count += 1;
        merchantTotals.set(mKey, mBucket);
      } else if (tx.amount > 0) {
        if (settings.excludeTransfersFromSpending && isTransfer) {
          continue;
        }
        income += tx.amount;
      }
    }

    const breakdown = Array.from(categoryTotals.entries())
      .filter(([, val]) => val.total > 0)
      .map(([category, val]) => {
        const catObj = categoryByName.get(category);
        const groupObj = catObj ? groupById.get(catObj.groupId) : undefined;
        return {
          category,
          groupId: groupObj?.id || 'grp_otros',
          groupName: groupObj?.name || 'Otros gastos',
          total: val.total,
          count: val.count,
          byPerson: val.byPerson,
          percent: expenses > 0 ? (val.total / expenses) * 100 : 0,
          color: catObj?.color || groupObj?.color || '#64748B',
        };
      })
      .sort((a, b) => b.total - a.total);

    const groupMap = new Map<
      string,
      {
        groupId: string;
        groupName: string;
        color: string;
        total: number;
        count: number;
        byPerson: Record<string, number>;
        children: typeof breakdown;
      }
    >();

    for (const item of breakdown) {
      const grp = groupById.get(item.groupId);
      const existing = groupMap.get(item.groupId) || {
        groupId: item.groupId,
        groupName: grp?.name || item.groupName,
        color: grp?.color || item.color,
        total: 0,
        count: 0,
        byPerson: {},
        children: [],
      };
      existing.total += item.total;
      existing.count += item.count;
      for (const [pId, amt] of Object.entries(item.byPerson)) {
        existing.byPerson[pId] = (existing.byPerson[pId] || 0) + amt;
      }
      existing.children.push(item);
      groupMap.set(item.groupId, existing);
    }

    const groupedBreakdown = Array.from(groupMap.values())
      .map((g) => ({
        ...g,
        percent: expenses > 0 ? (g.total / expenses) * 100 : 0,
        children: g.children.sort((a, b) => b.total - a.total),
      }))
      .sort((a, b) => b.total - a.total);

    const topMerchants = Array.from(merchantTotals.values())
      .sort((a, b) => b.total - a.total)
      .slice(0, 6);

    const unclassified = activeTx.filter(
      (tx) => tx.classificationSource === 'sin_regla' && tx.amount < 0,
    );

    const distinctMonthsInActive = new Set(activeTx.map((t) => t.month)).size;
    const avgMonthlyExpenses =
      distinctMonthsInActive > 1 ? expenses / distinctMonthsInActive : null;

    let prevPeriodDeltaPct: number | null = null;
    let prevPeriodLabel = 'frente al mes anterior';

    if (selectedYearMode && activeYear) {
      const prevYear = String(Number(activeYear) - 1);
      let prevExpenses = 0;
      for (const tx of scopedHistoryTx) {
        if (!tx.month.startsWith(`${prevYear}-`) || tx.amount >= 0) continue;
        if (settings.excludeTransfersFromSpending && transferCategoryNames.has(tx.category))
          continue;
        prevExpenses += Math.abs(tx.amount);
      }
      if (prevExpenses > 0) {
        prevPeriodDeltaPct = ((expenses - prevExpenses) / prevExpenses) * 100;
        prevPeriodLabel = `frente a ${prevYear}`;
      }
    } else if (selectedMonth !== 'ALL') {
      const idx = availableMonths.indexOf(selectedMonth);
      const prevMonth =
        idx >= 0 && idx + 1 < availableMonths.length ? availableMonths[idx + 1] : null;
      if (prevMonth) {
        let prevExpenses = 0;
        for (const tx of scopedHistoryTx) {
          if (tx.month !== prevMonth || tx.amount >= 0) continue;
          if (settings.excludeTransfersFromSpending && transferCategoryNames.has(tx.category))
            continue;
          prevExpenses += Math.abs(tx.amount);
        }
        if (prevExpenses > 0) {
          prevPeriodDeltaPct = ((expenses - prevExpenses) / prevExpenses) * 100;
          prevPeriodLabel = 'frente al mes anterior';
        }
      }
    }

    return {
      expenses,
      income,
      net: income - expenses,
      classifiedByRuleOrManual,
      totalMovements: activeTx.length,
      recurringExpenses,
      distinctMonthsInActive,
      avgMonthlyExpenses,
      breakdown,
      groupedBreakdown,
      topMerchants,
      unclassified,
      prevPeriodDeltaPct,
      prevPeriodLabel,
    };
  }, [
    activeTx,
    availableMonths,
    scopedHistoryTx,
    selectedMonth,
    selectedYearMode,
    activeYear,
    settings.excludeTransfersFromSpending,
    transferCategoryNames,
    categoryByName,
    groupById,
  ]);

  const monthlySeries = useMemo(() => {
    const map = new Map<string, { month: string; expenses: number; income: number }>();
    for (const tx of scopedHistoryTx) {
      if (settings.excludeTransfersFromSpending && transferCategoryNames.has(tx.category)) continue;
      const entry = map.get(tx.month) || { month: tx.month, expenses: 0, income: 0 };
      if (tx.amount < 0) entry.expenses += Math.abs(tx.amount);
      else if (tx.amount > 0) entry.income += tx.amount;
      map.set(tx.month, entry);
    }
    return Array.from(map.values()).sort((a, b) => a.month.localeCompare(b.month));
  }, [scopedHistoryTx, settings.excludeTransfersFromSpending, transferCategoryNames]);

  const visibleMonthlySeries = useMemo(() => {
    if (selectedYearMode && activeYear) {
      return monthlySeries.filter((pt) => pt.month.startsWith(`${activeYear}-`));
    }
    return monthlySeries;
  }, [monthlySeries, selectedYearMode, activeYear]);

  const yearlySeries = useMemo(() => {
    const map = new Map<string, { year: string; expenses: number; income: number; monthCount: number }>();
    for (const pt of monthlySeries) {
      const year = pt.month.slice(0, 4);
      const entry = map.get(year) || { year, expenses: 0, income: 0, monthCount: 0 };
      entry.expenses += pt.expenses;
      entry.income += pt.income;
      entry.monthCount += 1;
      map.set(year, entry);
    }
    return Array.from(map.values()).sort((a, b) => a.year.localeCompare(b.year));
  }, [monthlySeries]);

  const effectiveChartMode = yearlySeries.length > 1 ? chartMode : 'monthly';

  useEffect(() => {
    const el = chartScrollRef.current;
    if (!el || effectiveChartMode !== 'monthly' || visibleMonthlySeries.length <= 12) return;
    el.scrollLeft = el.scrollWidth;
  }, [visibleMonthlySeries.length, effectiveChartMode, selectedPerson, selectedBank]);

  const maxChartVal = useMemo(() => {
    let max = 100;
    const series = effectiveChartMode === 'yearly' ? yearlySeries : visibleMonthlySeries;
    for (const item of series) {
      if (item.expenses > max) max = item.expenses;
      if (item.income > max) max = item.income;
    }
    return max;
  }, [effectiveChartMode, yearlySeries, visibleMonthlySeries]);

  async function savePersonName(personId: string) {
    if (editingName.trim()) {
      await onRenamePerson(personId, editingName.trim());
    }
    setEditingPersonId(null);
  }

  function toggleGroupExpanded(groupId: string) {
    setExpandedGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  }

  if (isLoading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-24 rounded-lg border border-slate-200 bg-white p-5 animate-pulse dark:border-slate-800 dark:bg-slate-900"
            />
          ))}
        </div>
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="h-72 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-7 animate-pulse dark:border-slate-800 dark:bg-slate-900" />
          <div className="h-72 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-5 animate-pulse dark:border-slate-800 dark:bg-slate-900" />
        </div>
      </div>
    );
  }

  if (transactions.length === 0) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-10 text-center dark:border-slate-800 dark:bg-slate-900">
        <div className="mx-auto max-w-lg">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Controla los gastos de ambos desde un único lugar
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
            Una misma persona puede subir los extractos CSV, Excel o PDF de los dos titulares. Cuentas Villaluz clasifica cada movimiento automáticamente y te muestra el gasto individual de cada uno y el total conjunto, guardando todo en tu servidor propio.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => onOpenImport()}
              className="inline-flex items-center gap-2 rounded-md bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white whitespace-nowrap shrink-0"
            >
              <Upload className="h-4 w-4" />
              Importar CSV / Excel / PDF
            </button>
            <button
              type="button"
              onClick={() => void onLoadSampleCsvs()}
              className="inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
            >
              <Sparkles className="h-4 w-4 text-slate-500 dark:text-slate-400" />
              Cargar ejemplo (Ale + Fer)
            </button>
          </div>
        </div>
      </div>
    );
  }

  const coveragePct =
    metrics.totalMovements > 0
      ? Math.round((metrics.classifiedByRuleOrManual / metrics.totalMovements) * 100)
      : 0;

  const activePersonObj = selectedPerson === 'ALL' ? null : personById.get(selectedPerson) || null;

  return (
    <div className="space-y-6">
      {/* Workspace Toolbar with Person Segmented Switcher */}
      <div className="flex flex-col gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
              {formatPeriodLabel(selectedMonth)}
              {activePersonObj ? ` · ${activePersonObj.name}` : ' · Total conjunto'}
            </h1>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span>{metrics.totalMovements} movimientos</span>
              {metrics.distinctMonthsInActive > 1 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{metrics.distinctMonthsInActive} meses</span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span>{selectedBank === 'ALL' ? 'Todos los bancos' : selectedBank}</span>
              {settings.excludeTransfersFromSpending && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Traspasos y Bizum excluidos del gasto</span>
                </>
              )}
            </div>
          </div>

          {/* Person Segmented Control */}
          <div className="flex flex-wrap items-center gap-1 rounded-md bg-slate-200/70 p-1 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => onSelectPerson('ALL')}
              className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                selectedPerson === 'ALL'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              Total conjunto
            </button>
            {people.map((person) => {
              const isSelected = selectedPerson === person.id;
              return (
                <button
                  key={person.id}
                  type="button"
                  onClick={() => onSelectPerson(person.id)}
                  className={`inline-flex items-center gap-2 rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    isSelected
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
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

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {/* Quick Full-Year Selector */}
            {monthsByYear.length > 0 && (
              <div
                className="flex flex-wrap items-center gap-1 rounded-md bg-slate-200/70 p-0.5 dark:bg-slate-800"
                role="group"
                aria-label="Selección rápida por año"
              >
                {monthsByYear.map(({ year }) => {
                  const isFullYearSelected = selectedMonth === `YEAR:${year}`;
                  const isMonthInYear = !isFullYearSelected && activeYear === year;
                  return (
                    <button
                      key={year}
                      type="button"
                      onClick={() => onSelectMonth(`YEAR:${year}`)}
                      title={`Estudiar el año ${year} completo`}
                      className={`rounded px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        isFullYearSelected
                          ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                          : isMonthInYear
                            ? 'text-slate-900 underline decoration-slate-400 underline-offset-4 dark:text-slate-100'
                            : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                      }`}
                    >
                      Año {year}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => onSelectMonth('ALL')}
                  className={`rounded px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    selectedMonth === 'ALL'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                  }`}
                >
                  Todo
                </button>
              </div>
            )}

            <select
              aria-label="Seleccionar periodo"
              value={selectedMonth}
              onChange={(e) => onSelectMonth(e.target.value)}
              className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:focus:border-slate-400"
            >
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
              <option value="ALL">Todos los periodos</option>
            </select>

            <select
              aria-label="Filtrar por banco"
              value={selectedBank}
              onChange={(e) => onSelectBank(e.target.value)}
              className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:focus:border-slate-400"
            >
              <option value="ALL">Todos los bancos</option>
              {availableBanks.map((bank) => (
                <option key={bank} value={bank}>
                  {bank}
                </option>
              ))}
            </select>

            <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap shrink-0">
              <input
                type="checkbox"
                checked={settings.excludeTransfersFromSpending}
                onChange={(e) => onToggleExcludeTransfers(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900 focus:ring-slate-900 dark:border-slate-700 dark:bg-slate-800"
              />
              Ocultar traspasos y Bizum
            </label>
          </div>
        </div>
      </div>

      {/* Per-Person & Combined Comparison Strip */}
      <section className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Gasto por persona y total conjunto
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Comparativa del periodo seleccionado. Haz clic en una persona para filtrar o edita su nombre directamente.
            </p>
          </div>
          <div className="text-xs font-mono-tabular text-slate-600 dark:text-slate-400">
            Total conjunto:{' '}
            <strong className="font-semibold text-slate-900 dark:text-slate-100">
              {formatCurrency(personComparison.totalCombinedExpenses, settings.currencySymbol)}
            </strong>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
          {personComparison.rows.map((row) => {
            const isSelected = selectedPerson === row.person.id;
            const isEditing = editingPersonId === row.person.id;
            return (
              <div
                key={row.person.id}
                className={`rounded-md border p-4 transition-colors ${
                  isSelected
                    ? 'border-slate-900 bg-slate-50/70 dark:border-slate-200 dark:bg-slate-800/70'
                    : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  {isEditing ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void savePersonName(row.person.id);
                      }}
                      className="flex flex-1 items-center gap-1.5"
                    >
                      <input
                        type="text"
                        autoFocus
                        value={editingName}
                        onChange={(e) => setEditingName(e.target.value)}
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-slate-400"
                      />
                      <button
                        type="submit"
                        className="rounded p-1 text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950"
                        aria-label="Guardar nombre"
                      >
                        <Check className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingPersonId(null)}
                        className="rounded p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                        aria-label="Cancelar"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </form>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => onSelectPerson(isSelected ? 'ALL' : row.person.id)}
                        className="flex items-center gap-2 text-left min-w-0"
                      >
                        <span
                          className="h-2.5 w-2.5 rounded-xs shrink-0"
                          style={{ backgroundColor: row.person.color }}
                          aria-hidden="true"
                        />
                        <span className="truncate text-sm font-semibold text-slate-900 hover:underline dark:text-slate-100">
                          {row.person.name}
                        </span>
                      </button>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingPersonId(row.person.id);
                            setEditingName(row.person.name);
                          }}
                          className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                          aria-label={`Renombrar a ${row.person.name}`}
                          title="Cambiar nombre"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenImport(row.person.id)}
                          className="rounded px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100 whitespace-nowrap"
                        >
                          + Extracto
                        </button>
                      </div>
                    </>
                  )}
                </div>

                <div className="mt-3 flex items-baseline justify-between gap-2">
                  <span className="text-xl font-semibold text-slate-900 dark:text-slate-100 font-mono-tabular">
                    {formatCurrency(row.expenses, settings.currencySymbol)}
                  </span>
                  <span className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                    {row.sharePct.toFixed(1)}% del total
                  </span>
                </div>

                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-xs bg-slate-100 dark:bg-slate-800">
                  <div
                    className="h-full transition-all duration-200"
                    style={{
                      width: `${Math.max(row.sharePct, row.expenses > 0 ? 2 : 0)}%`,
                      backgroundColor: row.person.color,
                    }}
                  />
                </div>

                <div className="mt-2.5 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular">
                  <span>Ingresos: {formatCurrency(row.income, settings.currencySymbol)}</span>
                  <span>{row.count} mov.</span>
                </div>
              </div>
            );
          })}

          {/* Combined Household Total Card */}
          <div
            className={`rounded-md border p-4 transition-colors ${
              selectedPerson === 'ALL'
                ? 'border-slate-900 bg-slate-50/70 dark:border-slate-200 dark:bg-slate-800/70'
                : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700'
            }`}
          >
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => onSelectPerson('ALL')}
                className="text-sm font-semibold text-slate-900 hover:underline text-left dark:text-slate-100"
              >
                Total conjunto
              </button>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">Suma de ambos</span>
            </div>

            <div className="mt-3 flex items-baseline justify-between gap-2">
              <span className="text-xl font-semibold text-slate-900 dark:text-slate-100 font-mono-tabular">
                {formatCurrency(personComparison.totalCombinedExpenses, settings.currencySymbol)}
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">100%</span>
            </div>

            <div className="mt-2 flex h-1.5 w-full overflow-hidden rounded-xs bg-slate-100 dark:bg-slate-800">
              {personComparison.rows.map((row) => (
                <div
                  key={row.person.id}
                  style={{
                    width: `${row.sharePct}%`,
                    backgroundColor: row.person.color,
                  }}
                />
              ))}
            </div>

            <div className="mt-2.5 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular">
              <span>
                Ingresos: {formatCurrency(personComparison.totalCombinedIncome, settings.currencySymbol)}
              </span>
              <span>{monthAndBankTx.length} mov.</span>
            </div>
          </div>
        </div>
      </section>

      {/* 4-Column KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Gasto {activePersonObj ? `de ${activePersonObj.name}` : 'total'}
          </div>
          <div className="mt-2 text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100 font-mono-tabular">
            {formatCurrency(metrics.expenses, settings.currencySymbol)}
          </div>
          <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            {metrics.prevPeriodDeltaPct !== null ? (
              <span
                className={
                  metrics.prevPeriodDeltaPct > 0
                    ? 'text-red-700 dark:text-red-400'
                    : 'text-emerald-700 dark:text-emerald-400'
                }
              >
                {metrics.prevPeriodDeltaPct > 0 ? '+' : ''}
                {metrics.prevPeriodDeltaPct.toFixed(1)}% {metrics.prevPeriodLabel}
              </span>
            ) : metrics.avgMonthlyExpenses !== null ? (
              <span className="font-mono-tabular">
                Media mensual: {formatCurrency(metrics.avgMonthlyExpenses, settings.currencySymbol)}
              </span>
            ) : (
              <span>
                Gasto recurrente: {formatCurrency(metrics.recurringExpenses, settings.currencySymbol)}
              </span>
            )}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Ingresos</div>
          <div className="mt-2 text-2xl font-semibold tracking-tight text-emerald-700 dark:text-emerald-400 font-mono-tabular">
            {formatCurrency(metrics.income, settings.currencySymbol)}
          </div>
          <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            Nóminas, abonos y devoluciones
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Balance neto</div>
          <div
            className={`mt-2 text-2xl font-semibold tracking-tight font-mono-tabular ${
              metrics.net >= 0
                ? 'text-slate-900 dark:text-slate-100'
                : 'text-red-700 dark:text-red-400'
            }`}
          >
            {metrics.net >= 0 ? '+' : ''}
            {formatCurrency(metrics.net, settings.currencySymbol)}
          </div>
          <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            {metrics.net >= 0 ? 'Superávit del periodo' : 'Déficit del periodo'}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Cobertura automática</div>
          <div className="mt-2 text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100 font-mono-tabular">
            {coveragePct}%
          </div>
          <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
            {metrics.classifiedByRuleOrManual} de {metrics.totalMovements} movimientos clasificados
          </div>
        </div>
      </div>

      {/* 2-Column Analytics Split */}
      <div
        className={`grid grid-cols-1 gap-6 lg:grid-cols-12 ${
          breakdownMode === 'flat' && metrics.breakdown.length > 10
            ? 'lg:items-start'
            : 'items-stretch'
        }`}
      >
        {/* Category Breakdown (Grouped by Parent Block or Flat Subcategories) */}
        <section className="flex min-w-0 flex-col rounded-lg border border-slate-200 bg-white p-5 lg:col-span-7 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3 dark:border-slate-800">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Desglose por categoría
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                {breakdownMode === 'grouped'
                  ? 'Agrupado por bloque padre. Pulsa un bloque para desplegar sus subcategorías.'
                  : 'Haz clic en una subcategoría para ver sus movimientos en detalle.'}
              </p>
            </div>

            <div className="flex items-center gap-1 rounded-md bg-slate-100 p-0.5 dark:bg-slate-800 shrink-0">
              <button
                type="button"
                onClick={() => setBreakdownMode('grouped')}
                className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                  breakdownMode === 'grouped'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                Por bloque ({metrics.groupedBreakdown.length})
              </button>
              <button
                type="button"
                onClick={() => setBreakdownMode('flat')}
                className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                  breakdownMode === 'flat'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                Subcategorías ({metrics.breakdown.length})
              </button>
            </div>
          </div>

          {metrics.breakdown.length === 0 ? (
            <div className="flex flex-1 items-center justify-center py-12 text-xs text-slate-500 dark:text-slate-400">
              No hay gastos registrados en el periodo seleccionado.
            </div>
          ) : breakdownMode === 'grouped' ? (
            <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
              {metrics.groupedBreakdown.map((group) => {
                const hasMultipleChildren =
                  group.children.length > 1 ||
                  (group.children.length === 1 && group.children[0].category !== group.groupName);
                const isExpanded = Boolean(expandedGroups[group.groupId]);

                return (
                  <div key={group.groupId} className="py-3">
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          if (hasMultipleChildren) {
                            toggleGroupExpanded(group.groupId);
                          } else {
                            onDrillDownGroup(group.groupId);
                          }
                        }}
                        className="group flex flex-1 items-center gap-2 min-w-0 text-left"
                      >
                        {hasMultipleChildren ? (
                          isExpanded ? (
                            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-slate-500" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-slate-500" />
                          )
                        ) : (
                          <span className="w-3.5 shrink-0" aria-hidden="true" />
                        )}
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-xs"
                          style={{ backgroundColor: group.color }}
                          aria-hidden="true"
                        />
                        <span className="truncate text-sm font-semibold text-slate-900 group-hover:underline dark:text-slate-100">
                          {group.groupName}
                        </span>
                        <span className="text-xs text-slate-400 dark:text-slate-500 font-mono-tabular shrink-0">
                          {group.count} mov.
                        </span>
                      </button>

                      <div className="flex items-center gap-3 shrink-0 font-mono-tabular">
                        <button
                          type="button"
                          onClick={() => onDrillDownGroup(group.groupId)}
                          className="hidden sm:inline-block rounded px-1.5 py-0.5 text-[11px] font-sans font-medium text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-500 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                          title={`Ver todos los movimientos de ${group.groupName}`}
                        >
                          Ver
                        </button>
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          {group.percent.toFixed(1)}%
                        </span>
                        <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 w-24 text-right">
                          {formatCurrency(group.total, settings.currencySymbol)}
                        </span>
                      </div>
                    </div>

                    {selectedPerson === 'ALL' && people.length > 1 && (
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular pl-6">
                        {people.map((p) => {
                          const val = group.byPerson[p.id] || 0;
                          if (val <= 0) return null;
                          return (
                            <span key={p.id}>
                              {p.name}: {formatCurrency(val, settings.currencySymbol)}
                            </span>
                          );
                        })}
                      </div>
                    )}

                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-xs bg-slate-100 dark:bg-slate-800">
                      <div
                        className="h-full transition-all duration-200"
                        style={{
                          width: `${Math.max(group.percent, 1.5)}%`,
                          backgroundColor: group.color,
                        }}
                      />
                    </div>

                    {/* Expanded Subcategories */}
                    {hasMultipleChildren && isExpanded && (
                      <div className="mt-3 ml-2 border-l-2 border-slate-200 pl-3 space-y-1.5 dark:border-slate-800">
                        {group.children.map((child) => (
                          <button
                            key={child.category}
                            type="button"
                            onClick={() => onDrillDownCategory(child.category)}
                            className="group flex w-full flex-col gap-1.5 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/60"
                          >
                            <div className="flex items-center justify-between gap-3">
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className="h-2 w-2 shrink-0 rounded-xs"
                                  style={{ backgroundColor: child.color }}
                                  aria-hidden="true"
                                />
                                <span className="truncate text-xs font-medium text-slate-700 group-hover:text-slate-900 group-hover:underline dark:text-slate-300 dark:group-hover:text-slate-100">
                                  {child.category}
                                </span>
                                <span className="text-[11px] text-slate-400 dark:text-slate-500 font-mono-tabular shrink-0">
                                  {child.count} mov.
                                </span>
                              </div>

                              <div className="flex items-center gap-3 shrink-0 font-mono-tabular">
                                <span className="text-[11px] text-slate-400 dark:text-slate-500">
                                  {child.percent.toFixed(1)}%
                                </span>
                                <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 w-24 text-right">
                                  {formatCurrency(child.total, settings.currencySymbol)}
                                </span>
                              </div>
                            </div>

                            <div className="h-1 w-full overflow-hidden rounded-xs bg-slate-100 dark:bg-slate-800">
                              <div
                                className="h-full"
                                style={{
                                  width: `${Math.max((child.total / group.total) * 100, 2)}%`,
                                  backgroundColor: child.color,
                                }}
                              />
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
              {metrics.breakdown.map((item) => (
                <button
                  key={item.category}
                  type="button"
                  onClick={() => onDrillDownCategory(item.category)}
                  className="group flex w-full flex-col gap-2 py-3 text-left transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-800/50 px-2 -mx-2 rounded-md"
                >
                  <div className="flex items-center justify-between gap-4">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-xs"
                        style={{ backgroundColor: item.color }}
                        aria-hidden="true"
                      />
                      <span className="truncate text-sm font-medium text-slate-900 group-hover:underline dark:text-slate-100">
                        {item.category}
                      </span>
                      <span className="hidden sm:inline text-[11px] text-slate-400 dark:text-slate-500 shrink-0">
                        {item.groupName}
                      </span>
                      <span className="text-xs text-slate-400 dark:text-slate-500 font-mono-tabular shrink-0">
                        {item.count} mov.
                      </span>
                    </div>

                    <div className="flex items-center gap-3 shrink-0 font-mono-tabular">
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        {item.percent.toFixed(1)}%
                      </span>
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 w-24 text-right">
                        {formatCurrency(item.total, settings.currencySymbol)}
                      </span>
                    </div>
                  </div>

                  {selectedPerson === 'ALL' && people.length > 1 && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular pl-5">
                      {people.map((p) => {
                        const val = item.byPerson[p.id] || 0;
                        if (val <= 0) return null;
                        return (
                          <span key={p.id}>
                            {p.name}: {formatCurrency(val, settings.currencySymbol)}
                          </span>
                        );
                      })}
                    </div>
                  )}

                  <div className="h-1.5 w-full overflow-hidden rounded-xs bg-slate-100 dark:bg-slate-800">
                    <div
                      className="h-full transition-all duration-200"
                      style={{
                        width: `${Math.max(item.percent, 1.5)}%`,
                        backgroundColor: item.color,
                      }}
                    />
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* Monthly Evolution & Top Merchants */}
        <section
          className={`flex min-w-0 flex-col gap-6 overflow-hidden rounded-lg border border-slate-200 bg-white p-5 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900 ${
            breakdownMode === 'flat' && metrics.breakdown.length > 10 ? 'lg:sticky lg:top-6' : ''
          }`}
        >
          <div className="flex flex-1 min-w-0 flex-col">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {effectiveChartMode === 'yearly'
                    ? 'Evolución anual'
                    : selectedYearMode && activeYear
                      ? `Evolución mensual · ${activeYear}`
                      : 'Evolución mensual'}
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  {effectiveChartMode === 'yearly'
                    ? 'Pulsa un año para estudiar ese ejercicio completo'
                    : 'Ingresos frente a gastos por mes'}
                </p>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                {yearlySeries.length > 1 && (
                  <div className="flex items-center gap-0.5 rounded-md bg-slate-100 p-0.5 dark:bg-slate-800">
                    <button
                      type="button"
                      onClick={() => setChartMode('monthly')}
                      className={`rounded px-2 py-0.5 text-[11px] font-medium transition-colors ${
                        effectiveChartMode === 'monthly'
                          ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                      }`}
                    >
                      Meses
                    </button>
                    <button
                      type="button"
                      onClick={() => setChartMode('yearly')}
                      className={`rounded px-2 py-0.5 text-[11px] font-medium transition-colors ${
                        effectiveChartMode === 'yearly'
                          ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                      }`}
                    >
                      Años
                    </button>
                  </div>
                )}
                <div className="flex items-center gap-2.5 text-[11px] text-slate-500 dark:text-slate-400">
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-xs bg-emerald-600 dark:bg-emerald-500" aria-hidden="true" />
                    Ing.
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-xs bg-slate-800 dark:bg-slate-300" aria-hidden="true" />
                    Gas.
                  </span>
                </div>
              </div>
            </div>

            {effectiveChartMode === 'yearly' ? (
              <div className="mt-4 flex flex-1 min-h-[220px] w-full min-w-0 items-stretch gap-2">
                <div
                  className="hidden sm:flex flex-col justify-between pb-7 text-right text-[10px] font-mono-tabular text-slate-400 dark:text-slate-500 shrink-0 select-none"
                  aria-hidden="true"
                >
                  <span>{formatAxisTick(maxChartVal, settings.currencySymbol)}</span>
                  <span>{formatAxisTick(maxChartVal / 2, settings.currencySymbol)}</span>
                  <span>0</span>
                </div>

                <div className="relative flex flex-1 min-w-0 flex-col">
                  <div
                    className="pointer-events-none absolute inset-x-0 top-0 bottom-7 flex flex-col justify-between"
                    aria-hidden="true"
                  >
                    <div className="border-t border-dashed border-slate-200/80 dark:border-slate-800" />
                    <div className="border-t border-dashed border-slate-200/80 dark:border-slate-800" />
                    <div className="border-b border-slate-200 dark:border-slate-700" />
                  </div>

                  <div className="relative z-10 grid flex-1 w-full min-w-0 grid-flow-col auto-cols-fr items-stretch gap-2 sm:gap-3 px-1">
                    {yearlySeries.map((pt) => {
                      const incPct = maxChartVal > 0 ? (pt.income / maxChartVal) * 100 : 0;
                      const expPct = maxChartVal > 0 ? (pt.expenses / maxChartVal) * 100 : 0;
                      const isSelected = selectedMonth === `YEAR:${pt.year}`;
                      return (
                        <button
                          key={pt.year}
                          type="button"
                          onClick={() => onSelectMonth(`YEAR:${pt.year}`)}
                          title={`Año ${pt.year} (${pt.monthCount} meses) · Ingresos: ${formatCurrency(pt.income, settings.currencySymbol)} · Gastos: ${formatCurrency(pt.expenses, settings.currencySymbol)}`}
                          className={`flex min-w-0 flex-col items-center rounded-md px-1 pt-1 transition-colors ${
                            isSelected
                              ? 'bg-slate-100/90 dark:bg-slate-800/80'
                              : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
                          }`}
                        >
                          <div className="relative flex-1 w-full">
                            <div className="absolute inset-0 mx-auto flex w-full max-w-[56px] items-end justify-center gap-1.5">
                              <div
                                className="flex-1 max-w-6 rounded-t-xs bg-emerald-600/85 dark:bg-emerald-500/85 transition-all duration-200"
                                style={{ height: `${pt.income > 0 ? Math.max(incPct, 2.5) : 0}%` }}
                              />
                              <div
                                className="flex-1 max-w-6 rounded-t-xs bg-slate-800 dark:bg-slate-300 transition-all duration-200"
                                style={{ height: `${pt.expenses > 0 ? Math.max(expPct, 2.5) : 0}%` }}
                              />
                            </div>
                          </div>
                          <span
                            className={`mt-1 flex h-6 items-center justify-center text-[11px] font-mono-tabular shrink-0 ${
                              isSelected
                                ? 'font-semibold text-slate-900 dark:text-slate-100'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {pt.year}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : (
              (() => {
                const isDense = visibleMonthlySeries.length >= 7;
                const hasScroll = visibleMonthlySeries.length > 12;
                return (
                  <div className="mt-4 flex flex-1 min-h-[220px] w-full min-w-0 items-stretch gap-2">
                    <div
                      className="hidden sm:flex flex-col justify-between pb-7 text-right text-[10px] font-mono-tabular text-slate-400 dark:text-slate-500 shrink-0 select-none"
                      aria-hidden="true"
                    >
                      <span>{formatAxisTick(maxChartVal, settings.currencySymbol)}</span>
                      <span>{formatAxisTick(maxChartVal / 2, settings.currencySymbol)}</span>
                      <span>0</span>
                    </div>

                    <div className="relative flex flex-1 min-w-0 flex-col">
                      <div
                        className="pointer-events-none absolute inset-x-0 top-0 bottom-7 flex flex-col justify-between"
                        aria-hidden="true"
                      >
                        <div className="border-t border-dashed border-slate-200/80 dark:border-slate-800" />
                        <div className="border-t border-dashed border-slate-200/80 dark:border-slate-800" />
                        <div className="border-b border-slate-200 dark:border-slate-700" />
                      </div>

                      <div
                        ref={chartScrollRef}
                        className={
                          hasScroll
                            ? 'relative z-10 flex flex-1 w-full min-w-0 overflow-x-auto pb-1'
                            : 'relative z-10 flex flex-1 w-full min-w-0'
                        }
                      >
                        <div
                          className={
                            hasScroll
                              ? 'flex w-max min-w-full flex-1 items-stretch gap-1'
                              : `grid w-full min-w-0 flex-1 grid-flow-col auto-cols-fr items-stretch ${
                                  isDense ? 'gap-0.5 sm:gap-1' : 'gap-2 sm:gap-3 px-1'
                                }`
                          }
                        >
                          {visibleMonthlySeries.map((pt) => {
                            const incPct = maxChartVal > 0 ? (pt.income / maxChartVal) * 100 : 0;
                            const expPct = maxChartVal > 0 ? (pt.expenses / maxChartVal) * 100 : 0;
                            const isSelected = pt.month === selectedMonth;
                            const [shortMon, shortYr] = formatMonthShort(pt.month).split(' ');
                            return (
                              <button
                                key={pt.month}
                                type="button"
                                onClick={() => onSelectMonth(pt.month)}
                                title={`${formatMonthLabel(pt.month)} · Ingresos: ${formatCurrency(pt.income, settings.currencySymbol)} · Gastos: ${formatCurrency(pt.expenses, settings.currencySymbol)}`}
                                className={`flex min-w-0 flex-col items-center rounded-md pt-1 transition-colors ${
                                  hasScroll ? 'flex-1 min-w-8 sm:min-w-9 shrink-0 px-0.5' : isDense ? 'px-0.5' : 'px-1'
                                } ${
                                  isSelected
                                    ? 'bg-slate-100/90 dark:bg-slate-800/80'
                                    : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
                                }`}
                              >
                                <div className="relative flex-1 w-full">
                                  <div
                                    className={`absolute inset-0 mx-auto flex w-full items-end justify-center ${
                                      isDense ? 'max-w-[24px] gap-[3px]' : 'max-w-[44px] gap-1.5'
                                    }`}
                                  >
                                    <div
                                      className="flex-1 max-w-5 rounded-t-xs bg-emerald-600/85 dark:bg-emerald-500/85 transition-all duration-200"
                                      style={{ height: `${pt.income > 0 ? Math.max(incPct, 2.5) : 0}%` }}
                                    />
                                    <div
                                      className="flex-1 max-w-5 rounded-t-xs bg-slate-800 dark:bg-slate-300 transition-all duration-200"
                                      style={{ height: `${pt.expenses > 0 ? Math.max(expPct, 2.5) : 0}%` }}
                                    />
                                  </div>
                                </div>
                                {isDense ? (
                                  <span
                                    className={`mt-1 flex h-6 flex-col items-center justify-center leading-none font-mono-tabular shrink-0 ${
                                      isSelected
                                        ? 'font-semibold text-slate-900 dark:text-slate-100'
                                        : 'text-slate-500 dark:text-slate-400'
                                    }`}
                                  >
                                    <span className="text-[9px] tracking-tighter">{shortMon}</span>
                                    {!selectedYearMode && shortYr && (
                                      <span className="mt-0.5 text-[8px] opacity-75">{shortYr}</span>
                                    )}
                                  </span>
                                ) : (
                                  <span
                                    className={`mt-1 flex h-6 max-w-full items-center justify-center truncate text-[10px] font-mono-tabular shrink-0 ${
                                      isSelected
                                        ? 'font-semibold text-slate-900 dark:text-slate-100'
                                        : 'text-slate-500 dark:text-slate-400'
                                    }`}
                                  >
                                    {selectedYearMode ? shortMon : formatMonthShort(pt.month)}
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })()
            )}
          </div>

          <div className="shrink-0">
            <h3 className="text-xs font-semibold text-slate-700 border-b border-slate-100 pb-2 dark:text-slate-300 dark:border-slate-800">
              Principales comercios del periodo
            </h3>
            {metrics.topMerchants.length === 0 ? (
              <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">Sin comercios registrados.</p>
            ) : (
              <div className="mt-2 divide-y divide-slate-100 dark:divide-slate-800">
                {metrics.topMerchants.map((m) => (
                  <div key={m.merchant} className="flex items-center justify-between py-2 text-xs">
                    <div className="min-w-0 pr-3">
                      <div className="truncate font-medium text-slate-900 dark:text-slate-100">
                        {m.merchant}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {m.category} · {m.count} {m.count === 1 ? 'cargo' : 'cargos'}
                      </div>
                    </div>
                    <span className="font-mono-tabular font-semibold text-slate-900 dark:text-slate-100 shrink-0">
                      {formatCurrency(m.total, settings.currencySymbol)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Unclassified Movements Callout */}
      {metrics.unclassified.length > 0 && (
        <section className="rounded-lg border border-amber-200 bg-white p-5 dark:border-amber-900/60 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-3 dark:border-slate-800">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Movimientos sin regla ({metrics.unclassified.length})
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Estos cargos no coincidieron con ninguna palabra clave. Crea una regla rápida para clasificarlos automáticamente a partir de ahora.
              </p>
            </div>
          </div>
          <div className="mt-2 divide-y divide-slate-100 dark:divide-slate-800">
            {metrics.unclassified.slice(0, 6).map((tx) => {
              const owner = personById.get(tx.personId);
              return (
                <div key={tx.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-xs">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-mono-tabular text-slate-400 dark:text-slate-500">
                        {formatDateEs(tx.date)}
                      </span>
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                      <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                        {tx.merchant}
                      </span>
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                      <span className="text-slate-500 dark:text-slate-400">{owner?.name || 'Titular'}</span>
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                      <span className="text-slate-500 dark:text-slate-400">{tx.bankName}</span>
                    </div>
                    <div className="mt-0.5 truncate text-[11px] text-slate-400 dark:text-slate-500">
                      {tx.rawDescription}
                    </div>
                  </div>
                  <div className="flex items-center gap-4 shrink-0">
                    <span className="font-mono-tabular font-semibold text-slate-900 dark:text-slate-100">
                      {formatCurrency(Math.abs(tx.amount), settings.currencySymbol)}
                    </span>
                    <button
                      type="button"
                      onClick={() => onQuickCreateRule(tx)}
                      className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
                    >
                      <SlidersHorizontal className="h-3 w-3" />
                      Crear regla
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};
