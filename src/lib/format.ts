const MONTH_NAMES_ES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

export function formatCurrency(amount: number, currencySymbol = '€'): string {
  const abs = Math.abs(amount);
  const formatted = new Intl.NumberFormat('es-ES', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(abs);
  const sign = amount < 0 ? '-' : '';
  return `${sign}${formatted} ${currencySymbol}`;
}

export function formatSignedCurrency(amount: number, currencySymbol = '€'): string {
  const abs = Math.abs(amount);
  const formatted = new Intl.NumberFormat('es-ES', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(abs);
  if (amount > 0) return `+${formatted} ${currencySymbol}`;
  if (amount < 0) return `-${formatted} ${currencySymbol}`;
  return `0,00 ${currencySymbol}`;
}

export function formatMonthLabel(monthKey: string): string {
  const [year, month] = monthKey.split('-');
  const idx = Number(month) - 1;
  if (!year || Number.isNaN(idx) || idx < 0 || idx > 11) return monthKey;
  return `${MONTH_NAMES_ES[idx]} ${year}`;
}

export function formatMonthShort(monthKey: string): string {
  const [year, month] = monthKey.split('-');
  const idx = Number(month) - 1;
  if (!year || Number.isNaN(idx) || idx < 0 || idx > 11) return monthKey;
  return `${MONTH_NAMES_ES[idx].slice(0, 3)} ${year.slice(2)}`;
}

export function formatDateEs(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split('-');
  return `${d}/${m}/${y}`;
}

export function isYearPeriod(period: string): boolean {
  return /^YEAR:\d{4}$/.test(period);
}

export function extractYearFromPeriod(period: string): string | null {
  if (isYearPeriod(period)) return period.slice(5);
  if (/^\d{4}-\d{2}$/.test(period)) return period.slice(0, 4);
  return null;
}

export function matchesPeriod(txMonth: string, period: string): boolean {
  if (period === 'ALL') return true;
  if (isYearPeriod(period)) {
    return txMonth.startsWith(`${period.slice(5)}-`);
  }
  return txMonth === period;
}

export function formatPeriodLabel(period: string): string {
  if (period === 'ALL') return 'Resumen acumulado';
  if (isYearPeriod(period)) return `Año ${period.slice(5)}`;
  return formatMonthLabel(period);
}

export interface YearMonthGroup {
  year: string;
  months: string[];
}

export function groupMonthsByYear(availableMonths: string[]): YearMonthGroup[] {
  const byYear = new Map<string, string[]>();
  for (const m of availableMonths) {
    const year = m.slice(0, 4);
    if (!/^\d{4}$/.test(year)) continue;
    const list = byYear.get(year) || [];
    list.push(m);
    byYear.set(year, list);
  }
  return Array.from(byYear.entries())
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([year, months]) => ({
      year,
      months: [...months].sort((a, b) => b.localeCompare(a)),
    }));
}

