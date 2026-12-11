import {
  FALLBACK_EXPENSE_CATEGORY,
  FALLBACK_INCOME_CATEGORY,
  type ClassificationRule,
  type ClassificationSource,
  type ExpenseCategory,
} from './types.ts';

export interface ClassificationResult {
  category: ExpenseCategory;
  merchant: string;
  classificationSource: ClassificationSource;
  matchedRuleId?: string;
  matchedRuleName?: string;
  matchedKeyword?: string;
  isRecurring: boolean;
}

export function normalizeTextForMatch(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeMerchantName(rawDescription: string): string {
  let cleaned = rawDescription.trim();

  // Remove common Spanish bank movement prefixes
  const prefixPatterns = [
    /^COMPRA\s+TARJ(?:ETA)?\.?\s*(?:\d{4}[*\sxX]+\d{4})?\s*/i,
    /^PAGO\s+(?:CON\s+)?TARJETA\s*(?:\d{4}[*\sxX]+\d{4})?\s*/i,
    /^PAGO\s+MOVIL\s+/i,
    /^ADEUDO\s+(?:SEPA|DIRECTO|RECIBO)?\s*/i,
    /^RECIBO\s+(?:DOMICILIADO)?\s*/i,
    /^CARGO\s+(?:POR|TARJETA)?\s*/i,
    /^TRANSFERENCIA\s+(?:A\s+FAVOR\s+DE|DE|EMITIDA|RECIBIDA)?\s*/i,
    /^ABONO\s+(?:DE)?\s*/i,
    /^ORDEN\s+DE\s+/i,
  ];

  for (const rx of prefixPatterns) {
    cleaned = cleaned.replace(rx, '');
  }

  // Strip masked card fragments and trailing corporate suffixes
  cleaned = cleaned
    .replace(/\b\d{4}[*xX]{4,}\d{4}\b/g, '')
    .replace(/\b(?:S\.A\.U\.|S\.L\.U\.|S\.A\.|S\.L\.|B\.V\.|INC\.|LTD\.?)\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (!cleaned) {
    cleaned = rawDescription.trim();
  }

  // Convert ALL CAPS bank descriptions into readable Title Case
  const lettersOnly = cleaned.replace(/[^a-zA-ZÁÉÍÓÚÜÑáéíóúüñ]/g, '');
  const isMostlyUpper =
    lettersOnly.length > 2 &&
    cleaned === cleaned.toUpperCase();

  if (isMostlyUpper) {
    cleaned = cleaned
      .toLowerCase()
      .replace(/(^|\s|[-/·])([a-záéíóúüñ])/g, (_, sep: string, ch: string) => sep + ch.toUpperCase());
  }

  return cleaned.slice(0, 120);
}

function matchKeyword(
  normalizedDesc: string,
  rawDesc: string,
  keyword: string,
  matchType: ClassificationRule['matchType'],
): boolean {
  const trimmedKeyword = keyword.trim();
  if (!trimmedKeyword) return false;

  if (matchType === 'regex') {
    try {
      const rx = new RegExp(trimmedKeyword, 'i');
      return rx.test(rawDesc) || rx.test(normalizedDesc);
    } catch {
      return false;
    }
  }

  const normalizedKey = normalizeTextForMatch(trimmedKeyword);
  if (!normalizedKey) return false;

  if (matchType === 'exact') {
    return normalizedDesc === normalizedKey;
  }

  // 'contains': pad spaces if keyword explicitly requested leading/trailing space boundary
  const paddedDesc = ` ${normalizedDesc} `;
  if (trimmedKeyword.startsWith(' ') || trimmedKeyword.endsWith(' ')) {
    const paddedKey = `${trimmedKeyword.startsWith(' ') ? ' ' : ''}${normalizedKey}${trimmedKeyword.endsWith(' ') ? ' ' : ''}`;
    return paddedDesc.includes(paddedKey);
  }

  return normalizedDesc.includes(normalizedKey);
}

export function classifyMovement(
  rawDescription: string,
  amount: number,
  rules: ClassificationRule[],
): ClassificationResult {
  const normalizedDesc = normalizeTextForMatch(rawDescription);
  const isExpense = amount < 0;
  const isIncome = amount > 0;

  const activeRules = [...rules]
    .filter((r) => r.enabled)
    .sort((a, b) => {
      // Custom user rules beat system rules at equal priority
      if (b.priority !== a.priority) return b.priority - a.priority;
      if (a.isSystem !== b.isSystem) return a.isSystem ? 1 : -1;
      return a.name.localeCompare(b.name);
    });

  for (const rule of activeRules) {
    if (rule.appliesTo === 'expense' && !isExpense) continue;
    if (rule.appliesTo === 'income' && !isIncome) continue;

    for (const kw of rule.keywords) {
      if (matchKeyword(normalizedDesc, rawDescription, kw, rule.matchType)) {
        return {
          category: rule.category,
          merchant: rule.cleanMerchant?.trim() || normalizeMerchantName(rawDescription),
          classificationSource: 'regla',
          matchedRuleId: rule.id,
          matchedRuleName: rule.name,
          matchedKeyword: kw.trim(),
          isRecurring: rule.isRecurring,
        };
      }
    }
  }

  // Fallback by sign if no keyword rule matched
  if (isIncome) {
    return {
      category: FALLBACK_INCOME_CATEGORY,
      merchant: normalizeMerchantName(rawDescription),
      classificationSource: 'sin_regla',
      isRecurring: false,
    };
  }

  return {
    category: FALLBACK_EXPENSE_CATEGORY,
    merchant: normalizeMerchantName(rawDescription),
    classificationSource: 'sin_regla',
    isRecurring: false,
  };
}
