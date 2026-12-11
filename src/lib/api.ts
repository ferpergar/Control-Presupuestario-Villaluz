import type {
  AppSettings,
  BankImport,
  CategoryGroup,
  CategoryItem,
  CategoryKind,
  ClassificationRule,
  ExpenseCategory,
  ParsedCsvRow,
  PersonProfile,
  RuleAppliesTo,
  RuleMatchType,
  Transaction,
} from '../shared/types.ts';

export interface ServerStateResponse {
  people: PersonProfile[];
  categoryGroups: CategoryGroup[];
  categories: CategoryItem[];
  imports: BankImport[];
  transactions: Transaction[];
  rules: ClassificationRule[];
  settings: AppSettings;
  storagePath: string;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
    ...init,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(typeof data?.error === 'string' ? data.error : `Error HTTP ${res.status}`);
  }
  return data as T;
}

export function fetchLedgerState(): Promise<ServerStateResponse> {
  return requestJson<ServerStateResponse>('/api/state');
}

export function createCategoryGroupApi(payload: {
  name: string;
  color?: string;
  kind?: CategoryKind;
}): Promise<{ group: CategoryGroup }> {
  return requestJson('/api/category-groups', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function patchCategoryGroupApi(
  id: string,
  patch: { name?: string; color?: string; kind?: CategoryKind },
): Promise<{ group: CategoryGroup }> {
  return requestJson(`/api/category-groups/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export function removeCategoryGroupApi(
  id: string,
  moveToGroupId?: string,
): Promise<{ ok: boolean; movedCategories: number }> {
  return requestJson(`/api/category-groups/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    body: JSON.stringify({ moveToGroupId }),
  });
}

export function createCategoryApi(payload: {
  name: string;
  groupId: string;
  color?: string;
  kind?: CategoryKind;
}): Promise<{ category: CategoryItem }> {
  return requestJson('/api/categories', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function patchCategoryApi(
  id: string,
  patch: { name?: string; groupId?: string; color?: string; kind?: CategoryKind },
): Promise<{ category: CategoryItem; updatedTransactions: number; updatedRules: number }> {
  return requestJson(`/api/categories/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export function removeCategoryApi(
  id: string,
  replacementCategory?: string,
): Promise<{ ok: boolean; reassignedTransactions: number; reassignedRules: number }> {
  return requestJson(`/api/categories/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    body: JSON.stringify({ replacementCategory }),
  });
}

export function resetDefaultCategoriesApi(): Promise<{
  categoryGroups: CategoryGroup[];
  categories: CategoryItem[];
}> {
  return requestJson('/api/categories/reset', {
    method: 'POST',
  });
}

export function createPersonProfile(payload: {
  name: string;
  color?: string;
}): Promise<{ person: PersonProfile }> {
  return requestJson('/api/people', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function patchPersonProfile(
  id: string,
  patch: { name?: string; color?: string },
): Promise<{ person: PersonProfile }> {
  return requestJson(`/api/people/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export function submitBankImport(payload: {
  fileName: string;
  bankName: string;
  personId: string;
  rows: ParsedCsvRow[];
}): Promise<{
  importRecord: BankImport;
  addedCount: number;
  skippedDuplicates: number;
  addedTransactions: Transaction[];
}> {
  return requestJson('/api/imports', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function reassignImportBatchPerson(
  importId: string,
  personId: string,
): Promise<{ importRecord: BankImport; updatedTransactions: number }> {
  return requestJson(`/api/imports/${encodeURIComponent(importId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ personId }),
  });
}

export function removeImportBatch(importId: string): Promise<{ removedTransactions: number }> {
  return requestJson(`/api/imports/${encodeURIComponent(importId)}`, {
    method: 'DELETE',
  });
}

export function patchTransaction(
  id: string,
  patch: {
    category?: ExpenseCategory;
    merchant?: string;
    isRecurring?: boolean;
    personId?: string;
  },
): Promise<{ transaction: Transaction }> {
  return requestJson(`/api/transactions/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export function reclassifyAll(preserveManual = true): Promise<{ updatedCount: number }> {
  return requestJson('/api/transactions/reclassify', {
    method: 'POST',
    body: JSON.stringify({ preserveManual }),
  });
}

export function createClassificationRule(payload: {
  name: string;
  keywords: string[];
  matchType: RuleMatchType;
  appliesTo: RuleAppliesTo;
  category: ExpenseCategory;
  cleanMerchant?: string;
  isRecurring?: boolean;
  priority?: number;
  applyToExisting?: boolean;
}): Promise<{ rule: ClassificationRule; reclassifiedCount: number }> {
  return requestJson('/api/rules', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function patchClassificationRule(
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
): Promise<{ rule: ClassificationRule }> {
  return requestJson(`/api/rules/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export function removeClassificationRule(id: string): Promise<{ ok: boolean }> {
  return requestJson(`/api/rules/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function resetSystemRules(): Promise<{ rules: ClassificationRule[] }> {
  return requestJson('/api/rules/reset', {
    method: 'POST',
  });
}

export function patchSettings(patch: Partial<AppSettings>): Promise<{ settings: AppSettings }> {
  return requestJson('/api/settings', {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export function wipeAllImports(): Promise<{ ok: boolean }> {
  return requestJson('/api/data', {
    method: 'DELETE',
  });
}
