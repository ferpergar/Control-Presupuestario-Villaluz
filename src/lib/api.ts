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
  PublicUser,
  RuleAppliesTo,
  RuleMatchType,
  Transaction,
  UserRole,
  WorkspaceSummary,
} from '../shared/types.ts';

export interface AuthStatusResponse {
  needsAdminSetup: boolean;
  adminUsername: string;
  adminUsesEnvOneTimePassword: boolean;
}

export interface AuthSessionResponse {
  token: string;
  expiresAt: number;
  user: PublicUser;
  workspaces: WorkspaceSummary[];
}

export interface AdminUserRow extends PublicUser {
  householdCount: number;
  personalTransactionCount: number;
}

export interface ServerStateResponse {
  workspace: WorkspaceSummary;
  workspaces: WorkspaceSummary[];
  people: PersonProfile[];
  categoryGroups: CategoryGroup[];
  categories: CategoryItem[];
  imports: BankImport[];
  transactions: Transaction[];
  rules: ClassificationRule[];
  settings: AppSettings;
  storagePath: string;
}

// Held strictly in JS memory (never persisted in localStorage/sessionStorage)
let inMemoryAuthToken: string | null = null;
let inMemoryWorkspaceId: string | null = null;
let unauthorizedHandler: (() => void) | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryAuthToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryAuthToken;
}

export function setActiveWorkspaceHeader(workspaceId: string | null): void {
  inMemoryWorkspaceId = workspaceId;
}

export function registerUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

async function requestJson<T>(
  url: string,
  init?: RequestInit & { skipAuthHandling?: boolean },
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init?.headers as Record<string, string>) || {}),
  };

  if (inMemoryAuthToken) {
    headers['Authorization'] = `Bearer ${inMemoryAuthToken}`;
  }
  if (inMemoryWorkspaceId) {
    headers['X-Workspace-Id'] = inMemoryWorkspaceId;
  }

  const res = await fetch(url, {
    ...init,
    headers,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && !init?.skipAuthHandling) {
      inMemoryAuthToken = null;
      unauthorizedHandler?.();
    }
    throw new Error(typeof data?.error === 'string' ? data.error : `Error HTTP ${res.status}`);
  }
  return data as T;
}

// ---------------- AUTH ----------------

export function fetchAuthStatus(): Promise<AuthStatusResponse> {
  return requestJson<AuthStatusResponse>('/api/auth/status', { skipAuthHandling: true });
}

export function bootstrapAdminApi(newPassword: string): Promise<AuthSessionResponse> {
  return requestJson<AuthSessionResponse>('/api/auth/bootstrap-admin', {
    method: 'POST',
    body: JSON.stringify({ newPassword }),
    skipAuthHandling: true,
  });
}

export function loginApi(username: string, password: string): Promise<AuthSessionResponse> {
  return requestJson<AuthSessionResponse>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
    skipAuthHandling: true,
  });
}

export function logoutApi(): Promise<{ ok: boolean }> {
  return requestJson<{ ok: boolean }>('/api/auth/logout', {
    method: 'POST',
    skipAuthHandling: true,
  });
}

export function changePasswordApi(payload: {
  currentPassword?: string;
  newPassword: string;
}): Promise<{ user: PublicUser; workspaces: WorkspaceSummary[] }> {
  return requestJson('/api/auth/change-password', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

// ---------------- HOUSEHOLDS ("HOGARES") ----------------

export function fetchHouseholdsApi(): Promise<{ workspaces: WorkspaceSummary[] }> {
  return requestJson('/api/households');
}

export function createHouseholdApi(payload: {
  name: string;
  copyRulesFromWorkspaceId?: string;
}): Promise<{ workspace: WorkspaceSummary; workspaces: WorkspaceSummary[] }> {
  return requestJson('/api/households', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function joinHouseholdApi(
  inviteCode: string,
): Promise<{ workspace: WorkspaceSummary; workspaces: WorkspaceSummary[] }> {
  return requestJson('/api/households/join', {
    method: 'POST',
    body: JSON.stringify({ inviteCode }),
  });
}

export function updateHouseholdApi(
  id: string,
  patch: { name?: string; regenerateInviteCode?: boolean },
): Promise<{ workspace: WorkspaceSummary; workspaces: WorkspaceSummary[] }> {
  return requestJson(`/api/households/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export function addHouseholdMemberApi(
  householdId: string,
  username: string,
): Promise<{ workspace: WorkspaceSummary; workspaces: WorkspaceSummary[] }> {
  return requestJson(`/api/households/${encodeURIComponent(householdId)}/members`, {
    method: 'POST',
    body: JSON.stringify({ username }),
  });
}

export function removeHouseholdMemberApi(
  householdId: string,
  userId: string,
): Promise<{ removed: boolean; workspace?: WorkspaceSummary; workspaces: WorkspaceSummary[] }> {
  return requestJson(
    `/api/households/${encodeURIComponent(householdId)}/members/${encodeURIComponent(userId)}`,
    {
      method: 'DELETE',
    },
  );
}

export function deleteHouseholdApi(
  householdId: string,
): Promise<{ ok: boolean; workspaces: WorkspaceSummary[] }> {
  return requestJson(`/api/households/${encodeURIComponent(householdId)}`, {
    method: 'DELETE',
  });
}

// ---------------- ADMIN USERS ----------------

export function fetchAdminUsersApi(): Promise<{ users: AdminUserRow[] }> {
  return requestJson('/api/admin/users');
}

export function createAdminUserApi(payload: {
  username: string;
  displayName?: string;
  role?: UserRole;
  temporaryPassword?: string;
  color?: string;
  addToHouseholdId?: string;
}): Promise<{ user: PublicUser; oneTimePassword: string }> {
  return requestJson('/api/admin/users', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateAdminUserApi(
  id: string,
  patch: { displayName?: string; role?: UserRole; active?: boolean; color?: string },
): Promise<{ user: PublicUser }> {
  return requestJson(`/api/admin/users/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export function resetAdminUserPasswordApi(
  id: string,
  temporaryPassword?: string,
): Promise<{ user: PublicUser; oneTimePassword: string }> {
  return requestJson(`/api/admin/users/${encodeURIComponent(id)}/reset-password`, {
    method: 'POST',
    body: JSON.stringify({ temporaryPassword }),
  });
}

export function deleteAdminUserApi(id: string): Promise<{ ok: boolean }> {
  return requestJson(`/api/admin/users/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

// ---------------- LEDGER (ACTIVE WORKSPACE) ----------------

export function fetchLedgerState(workspaceId?: string): Promise<ServerStateResponse> {
  const qs = workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : '';
  return requestJson<ServerStateResponse>(`/api/state${qs}`);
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
