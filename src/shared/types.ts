export type CategoryKind = 'expense' | 'income' | 'transfer';

export interface CategoryGroup {
  id: string;
  name: string;
  color: string;
  kind: CategoryKind;
  isSystem: boolean;
}

export interface CategoryItem {
  id: string;
  name: string;
  groupId: string;
  color: string;
  kind: CategoryKind;
  isSystem: boolean;
}

export type ExpenseCategory = string;

export const FALLBACK_EXPENSE_CATEGORY = 'Otros gastos';
export const FALLBACK_INCOME_CATEGORY = 'Devoluciones, intereses y otros ingresos';
export const TRANSFERS_CATEGORY_NAME = 'Transferencias y Bizum';

export type RuleMatchType = 'contains' | 'exact' | 'regex';
export type RuleAppliesTo = 'all' | 'expense' | 'income';
export type ClassificationSource = 'regla' | 'manual' | 'sin_regla';

export interface ClassificationRule {
  id: string;
  name: string;
  keywords: string[];
  matchType: RuleMatchType;
  appliesTo: RuleAppliesTo;
  category: ExpenseCategory;
  cleanMerchant?: string;
  isRecurring: boolean;
  priority: number;
  enabled: boolean;
  isSystem: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ParsedCsvRow {
  date: string; // YYYY-MM-DD
  rawDescription: string;
  amount: number; // negative for expense, positive for income
  currency: string;
  fingerprint: string;
}

export interface PersonProfile {
  id: string;
  name: string;
  color: string;
  createdAt: string;
}

export interface Transaction {
  id: string;
  importId: string;
  personId: string;
  date: string; // YYYY-MM-DD
  month: string; // YYYY-MM
  rawDescription: string;
  merchant: string;
  amount: number;
  currency: string;
  bankName: string;
  category: ExpenseCategory;
  classificationSource: ClassificationSource;
  matchedRuleId?: string;
  matchedRuleName?: string;
  matchedKeyword?: string;
  isRecurring: boolean;
  fingerprint: string;
  createdAt: string;
  updatedAt: string;
}

export interface BankImport {
  id: string;
  personId: string;
  fileName: string;
  bankName: string;
  rowCount: number;
  skippedDuplicates: number;
  dateRangeStart: string;
  dateRangeEnd: string;
  createdAt: string;
}

export type ThemePreference = 'light' | 'dark' | 'system';

export interface AppSettings {
  excludeTransfersFromSpending: boolean;
  currencySymbol: string;
  theme: ThemePreference;
}

export interface LedgerDatabase {
  version: number;
  people: PersonProfile[];
  categoryGroups: CategoryGroup[];
  categories: CategoryItem[];
  imports: BankImport[];
  transactions: Transaction[];
  rules: ClassificationRule[];
  settings: AppSettings;
}
