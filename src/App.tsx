import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  FileSpreadsheet,
  FolderTree,
  Home,
  ListOrdered,
  LogOut,
  Menu,
  Settings,
  Shield,
  SlidersHorizontal,
  Upload,
  User,
  X,
} from 'lucide-react';
import {
  createCategoryApi,
  createCategoryGroupApi,
  createClassificationRule,
  createPersonProfile,
  fetchAuthStatus,
  fetchHouseholdsApi,
  fetchLedgerState,
  logoutApi,
  patchCategoryApi,
  patchCategoryGroupApi,
  patchClassificationRule,
  patchPersonProfile,
  patchSettings,
  patchTransaction,
  reassignImportBatchPerson,
  reclassifyAll,
  registerUnauthorizedHandler,
  removeCategoryApi,
  removeCategoryGroupApi,
  removeClassificationRule,
  removeImportBatch,
  resetDefaultCategoriesApi,
  resetSystemRules,
  setActiveWorkspaceHeader,
  setAuthToken,
  submitBankImport,
  wipeAllImports,
  type AuthSessionResponse,
  type AuthStatusResponse,
} from './lib/api.ts';
import { extractRowsFromDocument, parseCsvDocument } from './lib/csvParser.ts';
import { isYearPeriod } from './lib/format.ts';
import { SAMPLE_BANK_STATEMENTS } from './lib/sampleCsvs.ts';
import { normalizeTextForMatch } from './shared/classifier.ts';
import {
  FALLBACK_INCOME_CATEGORY,
  type AppSettings,
  type BankImport,
  type CategoryGroup,
  type CategoryItem,
  type CategoryKind,
  type ClassificationRule,
  type ExpenseCategory,
  type PersonProfile,
  type PublicUser,
  type RuleAppliesTo,
  type RuleMatchType,
  type ThemePreference,
  type Transaction,
  type WorkspaceSummary,
} from './shared/types.ts';
import { AdminUsersView } from './components/AdminUsersView.tsx';
import { AuthGateView } from './components/AuthGateView.tsx';
import { CategoriesManagerView } from './components/CategoriesManagerView.tsx';
import { CsvImportModal } from './components/CsvImportModal.tsx';
import { HouseholdsView } from './components/HouseholdsView.tsx';
import { ImportsHistoryView } from './components/ImportsHistoryView.tsx';
import { MonthlySummaryView } from './components/MonthlySummaryView.tsx';
import { RulesManagerView, type RuleDraft } from './components/RulesManagerView.tsx';
import { SettingsView } from './components/SettingsView.tsx';
import { TransactionsLedgerView } from './components/TransactionsLedgerView.tsx';

type NavTab =
  | 'resumen'
  | 'movimientos'
  | 'categorias'
  | 'reglas'
  | 'extractos'
  | 'hogares'
  | 'usuarios'
  | 'ajustes';

interface NavItem {
  id: NavTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  adminOnly?: boolean;
}

const ALL_NAV_ITEMS: NavItem[] = [
  { id: 'resumen', label: 'Resumen', icon: BarChart3 },
  { id: 'movimientos', label: 'Movimientos', icon: ListOrdered },
  { id: 'categorias', label: 'Categorías', icon: FolderTree },
  { id: 'reglas', label: 'Reglas de clasificación', icon: SlidersHorizontal },
  { id: 'extractos', label: 'Extractos', icon: FileSpreadsheet },
  { id: 'hogares', label: 'Hogares', icon: Home },
  { id: 'usuarios', label: 'Usuarios', icon: Shield, adminOnly: true },
  { id: 'ajustes', label: 'Ajustes', icon: Settings },
];

const THEME_STORAGE_KEY = 'villaluz-theme';

function readInitialTheme(): ThemePreference {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
  } catch {
    // Ignore storage errors
  }
  return 'light';
}

function pickPreferredWorkspaceId(workspaces: WorkspaceSummary[]): string {
  const householdWithTx = workspaces.find((w) => w.type === 'household' && w.transactionCount > 0);
  if (householdWithTx) return householdWithTx.id;
  const firstHousehold = workspaces.find((w) => w.type === 'household');
  if (firstHousehold) return firstHousehold.id;
  const personal = workspaces.find((w) => w.type === 'personal');
  if (personal) return personal.id;
  return workspaces[0]?.id || '';
}

const SHORT_CONNECTORS = new Set([
  'A',
  'AL',
  'CON',
  'DA',
  'DE',
  'DEL',
  'E',
  'EL',
  'EN',
  'LA',
  'LAS',
  'LO',
  'LOS',
  'O',
  'POR',
  'SAN',
  'Y',
]);

function suggestKeywordFromTx(tx: Transaction): string {
  const normalizedRaw = normalizeTextForMatch(tx.rawDescription || tx.merchant);
  if (!normalizedRaw) return tx.merchant.toUpperCase().slice(0, 24);

  const prefixPatterns = [
    /^COMPRA\s+TARJ(?:ETA)?\.?\s*(?:\d{4}[*\sX]+\d{4})?\s*/,
    /^PAGO\s+(?:CON\s+)?TARJETA\s*(?:\d{4}[*\sX]+\d{4})?\s*/,
    /^PAGO\s+MOVIL\s+/,
    /^ADEUDO\s+(?:SEPA|DIRECTO|RECIBO)?\s*/,
    /^RECIBO\s+(?:DOMICILIADO)?\s*/,
    /^CARGO\s+(?:POR|TARJETA)?\s*/,
    /^TRANSFERENCIA\s+(?:A\s+FAVOR\s+DE|DE|EMITIDA|RECIBIDA)?\s*/,
    /^ABONO\s+(?:DE)?\s*/,
    /^ORDEN\s+DE\s+/,
  ];

  let segment = normalizedRaw;
  for (const rx of prefixPatterns) {
    segment = segment.replace(rx, '');
  }

  const primaryClause = segment.split(/\s*[·|;,]\s*/)[0]?.trim() || segment;
  const withoutCorp =
    primaryClause
      .split(/\s+(?:S\.?A\.?U?\.?|S\.?L\.?U?\.?|B\.?V\.?|INC\.?|LTD\.?)\b/)[0]
      ?.trim() || primaryClause;

  const words = withoutCorp.split(/\s+/).filter((w) => w.length > 0);
  const picked: string[] = [];
  let substantiveCount = 0;

  for (const word of words) {
    if (substantiveCount >= 1 && (/^\d+$/.test(word) || /\*{2,}/.test(word))) {
      break;
    }
    picked.push(word);
    if (word.length >= 3 && !SHORT_CONNECTORS.has(word) && !/^\d+$/.test(word)) {
      substantiveCount += 1;
    }
    if (substantiveCount >= 2 || picked.length >= 4) break;
  }

  while (picked.length > 1 && SHORT_CONNECTORS.has(picked[picked.length - 1])) {
    picked.pop();
  }

  const candidate = picked.join(' ').trim();
  if (candidate.length >= 3 && normalizedRaw.includes(candidate)) {
    return candidate;
  }

  const fallback = withoutCorp.slice(0, 28).trim() || normalizedRaw.slice(0, 28).trim();
  return normalizedRaw.includes(fallback) ? fallback : normalizedRaw.slice(0, 28).trim();
}

export default function App() {
  // Authentication & Workspace state
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [currentUser, setCurrentUser] = useState<PublicUser | null>(null);
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>('');

  // Navigation & Modal state
  const [activeTab, setActiveTab] = useState<NavTab>('resumen');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importDefaultPersonId, setImportDefaultPersonId] = useState<string>('');

  // Active Workspace Ledger state
  const [people, setPeople] = useState<PersonProfile[]>([]);
  const [categoryGroups, setCategoryGroups] = useState<CategoryGroup[]>([]);
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [imports, setImports] = useState<BankImport[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [rules, setRules] = useState<ClassificationRule[]>([]);
  const [settings, setSettings] = useState<AppSettings>(() => ({
    excludeTransfersFromSpending: true,
    currencySymbol: '€',
    theme: readInitialTheme(),
  }));
  const [storagePath, setStoragePath] = useState('data/cuentas-villaluz-ledger.json');

  const [isLoading, setIsLoading] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);

  const [selectedPerson, setSelectedPerson] = useState<string>('ALL');
  const [selectedMonth, setSelectedMonth] = useState<string>('ALL');
  const [selectedBank, setSelectedBank] = useState<string>('ALL');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');

  const [ruleDraftToOpen, setRuleDraftToOpen] = useState<RuleDraft | null>(null);

  // Apply light/dark theme class to <html> and persist locally for zero-flash startup
  useEffect(() => {
    const applyTheme = () => {
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      const shouldBeDark =
        settings.theme === 'dark' || (settings.theme === 'system' && prefersDark);
      document.documentElement.classList.toggle('dark', shouldBeDark);
    };

    applyTheme();
    try {
      localStorage.setItem(THEME_STORAGE_KEY, settings.theme);
    } catch {
      // Ignore storage errors
    }

    if (settings.theme !== 'system') return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    media.addEventListener('change', applyTheme);
    return () => media.removeEventListener('change', applyTheme);
  }, [settings.theme]);

  const refreshAuthStatus = useCallback(async () => {
    try {
      const status = await fetchAuthStatus();
      setAuthStatus(status);
    } catch {
      setAuthStatus(null);
    } finally {
      setAuthLoading(false);
    }
  }, []);

  const clearClientSession = useCallback(() => {
    setAuthToken(null);
    setActiveWorkspaceHeader(null);
    setCurrentUser(null);
    setWorkspaces([]);
    setActiveWorkspaceId('');
    setPeople([]);
    setCategoryGroups([]);
    setCategories([]);
    setImports([]);
    setTransactions([]);
    setRules([]);
    setSelectedPerson('ALL');
    setSelectedMonth('ALL');
    setSelectedBank('ALL');
    setSelectedCategory('ALL');
    setRuleDraftToOpen(null);
    setActiveTab('resumen');
    setMobileMenuOpen(false);
    setErrorBanner(null);
    setStatusBanner(null);
  }, []);

  useEffect(() => {
    void refreshAuthStatus();
    registerUnauthorizedHandler(() => {
      clearClientSession();
      void refreshAuthStatus();
    });
    return () => registerUnauthorizedHandler(null);
  }, [clearClientSession, refreshAuthStatus]);

  const loadState = useCallback(async (workspaceIdOverride?: string) => {
    setIsLoading(true);
    try {
      const data = await fetchLedgerState(workspaceIdOverride);
      setWorkspaces(data.workspaces);
      setActiveWorkspaceId(data.workspace.id);
      setActiveWorkspaceHeader(data.workspace.id);
      setPeople(data.people);
      setCategoryGroups(data.categoryGroups || []);
      setCategories(data.categories || []);
      setImports(data.imports);
      setTransactions(data.transactions);
      setRules(data.rules);
      setSettings({
        excludeTransfersFromSpending: data.settings.excludeTransfersFromSpending,
        currencySymbol: data.settings.currencySymbol,
        theme: data.settings.theme || 'light',
      });
      setStoragePath(data.storagePath);

      const months = Array.from(new Set(data.transactions.map((t) => t.month))).sort((a, b) =>
        b.localeCompare(a),
      );
      const years = new Set(months.map((m) => m.slice(0, 4)));
      setSelectedMonth((prev) => {
        if (prev === 'ALL') return months[0] || 'ALL';
        if (isYearPeriod(prev) && years.has(prev.slice(5))) return prev;
        if (months.includes(prev)) return prev;
        return months[0] || 'ALL';
      });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'No se pudo conectar con el servidor local.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  const handleAuthenticated = useCallback(
    (session: AuthSessionResponse) => {
      setAuthToken(session.token);
      setCurrentUser(session.user);
      setWorkspaces(session.workspaces);
      setErrorBanner(null);
      setStatusBanner(null);

      if (!session.user.mustChangePassword) {
        const wsId = pickPreferredWorkspaceId(session.workspaces);
        setActiveWorkspaceId(wsId);
        setActiveWorkspaceHeader(wsId || null);
        void loadState(wsId || undefined);
      }
    },
    [loadState],
  );

  const handlePasswordChanged = useCallback(
    (user: PublicUser, nextWorkspaces: WorkspaceSummary[]) => {
      setCurrentUser(user);
      setWorkspaces(nextWorkspaces);
      const wsId = pickPreferredWorkspaceId(nextWorkspaces);
      setActiveWorkspaceId(wsId);
      setActiveWorkspaceHeader(wsId || null);
      void loadState(wsId || undefined);
    },
    [loadState],
  );

  const handleLogout = useCallback(async () => {
    try {
      await logoutApi();
    } catch {
      // Ignore logout network error
    }
    clearClientSession();
    await refreshAuthStatus();
  }, [clearClientSession, refreshAuthStatus]);

  const handleSelectWorkspace = useCallback(
    (workspaceId: string) => {
      setActiveWorkspaceId(workspaceId);
      setActiveWorkspaceHeader(workspaceId);
      setSelectedPerson('ALL');
      setSelectedMonth('ALL');
      setSelectedBank('ALL');
      setSelectedCategory('ALL');
      setRuleDraftToOpen(null);
      setErrorBanner(null);
      setStatusBanner(null);
      void loadState(workspaceId);
    },
    [loadState],
  );

  const handleWorkspacesUpdated = useCallback(
    (nextWorkspaces: WorkspaceSummary[], switchToId?: string) => {
      setWorkspaces(nextWorkspaces);
      if (switchToId) {
        handleSelectWorkspace(switchToId);
        return;
      }
      if (activeWorkspaceId && nextWorkspaces.some((w) => w.id === activeWorkspaceId)) {
        void loadState(activeWorkspaceId);
      } else {
        const fallback = pickPreferredWorkspaceId(nextWorkspaces);
        if (fallback) handleSelectWorkspace(fallback);
      }
    },
    [activeWorkspaceId, handleSelectWorkspace, loadState],
  );

  const handleRefreshWorkspaces = useCallback(async () => {
    try {
      const res = await fetchHouseholdsApi();
      setWorkspaces(res.workspaces);
    } catch {
      // Ignore refresh errors
    }
  }, []);

  const navItems = useMemo(() => {
    return ALL_NAV_ITEMS.filter((item) => !item.adminOnly || currentUser?.role === 'admin');
  }, [currentUser?.role]);

  const activeWorkspace = useMemo(() => {
    return workspaces.find((w) => w.id === activeWorkspaceId) || workspaces[0] || null;
  }, [workspaces, activeWorkspaceId]);

  const households = useMemo(() => {
    return workspaces.filter((w) => w.type === 'household');
  }, [workspaces]);

  const availableMonths = useMemo(() => {
    return Array.from(new Set(transactions.map((t) => t.month))).sort((a, b) => b.localeCompare(a));
  }, [transactions]);

  const availableBanks = useMemo(() => {
    return Array.from(new Set(transactions.map((t) => t.bankName))).sort((a, b) => a.localeCompare(b));
  }, [transactions]);

  function openImportModal(personId?: string) {
    const targetPerson =
      personId ||
      (selectedPerson !== 'ALL' ? selectedPerson : people[0]?.id || '');
    setImportDefaultPersonId(targetPerson);
    setImportModalOpen(true);
  }

  async function handleImported(summary: { files: number; added: number; duplicates: number }) {
    await loadState(activeWorkspaceId || undefined);
    const dupText = summary.duplicates > 0 ? ` (${summary.duplicates} duplicados omitidos)` : '';
    setStatusBanner(`Importación completada: ${summary.added} movimientos clasificados${dupText}.`);
  }

  async function handleLoadSampleCsvs() {
    setErrorBanner(null);
    try {
      let totalAdded = 0;
      let totalDups = 0;
      const p1 = people[0]?.id || '';
      const p2 = people[1]?.id || p1;

      for (let i = 0; i < SAMPLE_BANK_STATEMENTS.length; i++) {
        const sample = SAMPLE_BANK_STATEMENTS[i];
        const doc = parseCsvDocument(sample.fileName, sample.csvContent);
        const rows = extractRowsFromDocument(doc);
        const res = await submitBankImport({
          fileName: sample.fileName,
          bankName: sample.bankName,
          personId: i === 0 ? p1 : p2,
          rows,
        });
        totalAdded += res.addedCount;
        totalDups += res.skippedDuplicates;
      }
      await loadState(activeWorkspaceId || undefined);
      setStatusBanner(
        totalAdded > 0
          ? `Cargados ${totalAdded} movimientos de ejemplo en «${activeWorkspace?.name || 'espacio activo'}».`
          : `Los extractos de ejemplo ya estaban cargados (${totalDups} duplicados omitidos).`,
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'No se pudieron cargar los extractos de ejemplo.');
    }
  }

  async function handleRenamePerson(personId: string, name: string) {
    setErrorBanner(null);
    try {
      const { person } = await patchPersonProfile(personId, { name });
      setPeople((prev) => prev.map((p) => (p.id === person.id ? person : p)));
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Error al actualizar el nombre.');
    }
  }

  async function handleAddPerson(name: string) {
    setErrorBanner(null);
    try {
      const { person } = await createPersonProfile({ name });
      setPeople((prev) => [...prev, person]);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Error al añadir el titular.');
    }
  }

  async function handleReassignImportPerson(importId: string, personId: string) {
    setErrorBanner(null);
    try {
      await reassignImportBatchPerson(importId, personId);
      await loadState(activeWorkspaceId || undefined);
      setStatusBanner('Titular del extracto actualizado.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Error al reasignar el extracto.');
    }
  }

  async function handleUpdateTxCategory(tx: Transaction, nextCategory: ExpenseCategory) {
    setErrorBanner(null);
    try {
      const { transaction: updated } = await patchTransaction(tx.id, { category: nextCategory });
      setTransactions((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Error al actualizar la categoría.');
    }
  }

  async function handleUpdateTxPerson(tx: Transaction, nextPersonId: string) {
    setErrorBanner(null);
    try {
      const { transaction: updated } = await patchTransaction(tx.id, { personId: nextPersonId });
      setTransactions((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Error al cambiar el titular.');
    }
  }

  function handleOpenRuleFromTx(tx: Transaction, preferredCategory?: ExpenseCategory) {
    const suggestedKeyword = suggestKeywordFromTx(tx);
    const rawCandidateCategory =
      preferredCategory || (tx.amount < 0 ? tx.category : FALLBACK_INCOME_CATEGORY);
    const validCategory = categories.some((c) => c.name === rawCandidateCategory)
      ? rawCandidateCategory
      : tx.amount < 0
        ? categories.find((c) => c.kind === 'expense')?.name || rawCandidateCategory
        : FALLBACK_INCOME_CATEGORY;

    setRuleDraftToOpen({
      name: tx.merchant || suggestedKeyword,
      keywordsText: suggestedKeyword,
      matchType: 'contains',
      appliesTo: tx.amount < 0 ? 'expense' : 'income',
      category: validCategory,
      cleanMerchant: tx.merchant,
      isRecurring: tx.isRecurring,
      priority: 115,
      sampleRawDescription: tx.rawDescription,
      sampleAmount: tx.amount,
    });
    setActiveTab('reglas');
  }

  async function handleCreateCategoryGroup(payload: {
    name: string;
    color?: string;
    kind?: CategoryKind;
  }) {
    const { group } = await createCategoryGroupApi(payload);
    setCategoryGroups((prev) => [...prev, group]);
  }

  async function handleUpdateCategoryGroup(
    id: string,
    patch: { name?: string; color?: string; kind?: CategoryKind },
  ) {
    const { group } = await patchCategoryGroupApi(id, patch);
    setCategoryGroups((prev) => prev.map((g) => (g.id === group.id ? group : g)));
  }

  async function handleDeleteCategoryGroup(id: string, moveToGroupId?: string) {
    await removeCategoryGroupApi(id, moveToGroupId);
    await loadState(activeWorkspaceId || undefined);
  }

  async function handleCreateCategory(payload: {
    name: string;
    groupId: string;
    color?: string;
    kind?: CategoryKind;
  }) {
    const { category } = await createCategoryApi(payload);
    setCategories((prev) => [...prev, category]);
  }

  async function handleUpdateCategory(
    id: string,
    patch: { name?: string; groupId?: string; color?: string; kind?: CategoryKind },
  ) {
    await patchCategoryApi(id, patch);
    await loadState(activeWorkspaceId || undefined);
  }

  async function handleDeleteCategory(id: string, replacementCategory?: string) {
    await removeCategoryApi(id, replacementCategory);
    await loadState(activeWorkspaceId || undefined);
  }

  async function handleResetDefaultCategories() {
    const res = await resetDefaultCategoriesApi();
    setCategoryGroups(res.categoryGroups);
    setCategories(res.categories);
  }

  async function handleCreateRule(payload: {
    name: string;
    keywords: string[];
    matchType: RuleMatchType;
    appliesTo: RuleAppliesTo;
    category: ExpenseCategory;
    cleanMerchant?: string;
    isRecurring: boolean;
    priority: number;
    applyToExisting: boolean;
  }): Promise<number> {
    const res = await createClassificationRule(payload);
    await loadState(activeWorkspaceId || undefined);
    return res.reclassifiedCount;
  }

  async function handleUpdateRule(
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
  ) {
    const { rule } = await patchClassificationRule(id, patch);
    setRules((prev) => prev.map((r) => (r.id === rule.id ? rule : r)));
  }

  async function handleDeleteRule(id: string) {
    await removeClassificationRule(id);
    setRules((prev) => prev.filter((r) => r.id !== id));
  }

  async function handleReclassifyAll(preserveManual: boolean): Promise<number> {
    const res = await reclassifyAll(preserveManual);
    await loadState(activeWorkspaceId || undefined);
    return res.updatedCount;
  }

  async function handleResetRules() {
    const res = await resetSystemRules();
    setRules(res.rules);
  }

  async function handleDeleteImport(id: string) {
    await removeImportBatch(id);
    await loadState(activeWorkspaceId || undefined);
    setStatusBanner('Extracto eliminado del servidor.');
  }

  async function handleWipeAll() {
    await wipeAllImports();
    await loadState(activeWorkspaceId || undefined);
    setSelectedPerson('ALL');
    setSelectedMonth('ALL');
    setSelectedBank('ALL');
    setSelectedCategory('ALL');
    setStatusBanner('Se han borrado todos los extractos del espacio activo.');
  }

  async function handleUpdateSettings(patch: Partial<AppSettings>) {
    const prevSettings = settings;
    setSettings((prev) => ({ ...prev, ...patch }));
    try {
      const res = await patchSettings(patch);
      setSettings(res.settings);
    } catch (err) {
      setSettings(prevSettings);
      setErrorBanner(err instanceof Error ? err.message : 'Error al guardar los ajustes.');
    }
  }

  // Loading initial auth status
  if (authLoading) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center">
        <div className="text-xs text-slate-500 dark:text-slate-400">Cargando Cuentas Villaluz...</div>
      </div>
    );
  }

  // Auth Gate (initial activation, login, or forced password change)
  if (!currentUser || currentUser.mustChangePassword) {
    return (
      <AuthGateView
        authStatus={authStatus}
        pendingPasswordUser={currentUser?.mustChangePassword ? currentUser : null}
        onAuthenticated={handleAuthenticated}
        onPasswordChanged={handlePasswordChanged}
        onLogout={handleLogout}
      />
    );
  }

  const activeNavLabel = navItems.find((n) => n.id === activeTab)?.label || 'Resumen mensual';

  const workspaceSwitcher = (
    <div className="border-b border-slate-200 px-3 py-3 dark:border-slate-800">
      <label
        htmlFor="workspace-switcher-select"
        className="mb-1.5 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500"
      >
        <span>Espacio activo</span>
        <span className="inline-flex items-center gap-1 font-normal normal-case text-slate-500 dark:text-slate-400">
          {activeWorkspace?.type === 'household' ? (
            <>
              <Home className="h-3 w-3" />
              Hogar
            </>
          ) : (
            <>
              <User className="h-3 w-3" />
              Privado
            </>
          )}
        </span>
      </label>
      <select
        id="workspace-switcher-select"
        value={activeWorkspaceId}
        onChange={(e) => handleSelectWorkspace(e.target.value)}
        className="w-full rounded-md border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs font-medium text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:border-slate-400"
      >
        {workspaces.map((ws) => (
          <option key={ws.id} value={ws.id}>
            {ws.type === 'personal' ? `Privado · ${ws.name}` : `Hogar · ${ws.name}`}
          </option>
        ))}
      </select>
    </div>
  );

  const userFooter = (
    <div className="border-t border-slate-200 px-3 py-3 dark:border-slate-800">
      <div className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="h-2.5 w-2.5 rounded-xs shrink-0"
            style={{ backgroundColor: currentUser.color }}
          />
          <div className="min-w-0">
            <div className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
              {currentUser.displayName}
            </div>
            <div className="truncate font-mono text-[10px] text-slate-500 dark:text-slate-400">
              @{currentUser.username}
              {currentUser.role === 'admin' ? ' · Admin' : ''}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void handleLogout()}
          className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          title="Cerrar sesión"
          aria-label="Cerrar sesión"
        >
          <LogOut className="h-4 w-4" />
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100 flex flex-col lg:flex-row">
      {/* Desktop Sidebar (240px) */}
      <aside className="hidden lg:flex lg:w-60 lg:shrink-0 lg:flex-col lg:border-r lg:border-slate-200 lg:bg-white dark:lg:border-slate-800 dark:lg:bg-slate-900">
        <div className="flex h-16 items-center border-b border-slate-200 px-6 dark:border-slate-800">
          <a
            href="#resumen"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('resumen');
            }}
            className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0"
          >
            Cuentas Villaluz
          </a>
        </div>

        {workspaceSwitcher}

        <nav className="flex-1 space-y-1 px-3 py-4" aria-label="Navegación principal">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (item.id !== 'reglas') setRuleDraftToOpen(null);
                  setActiveTab(item.id);
                }}
                className={`flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {userFooter}
      </aside>

      {/* Mobile Drawer Navigation */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-900/40 dark:bg-black/60"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-50 flex w-64 flex-col bg-white border-r border-slate-200 dark:bg-slate-900 dark:border-slate-800">
            <div className="flex h-14 items-center justify-between border-b border-slate-200 px-5 dark:border-slate-800">
              <span className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
                Cuentas Villaluz
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded p-1.5 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
                aria-label="Cerrar menú"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {workspaceSwitcher}
            <nav className="flex-1 space-y-1 p-3">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      if (item.id !== 'reglas') setRuleDraftToOpen(null);
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            {userFooter}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar Contract */}
        <header className="flex h-16 items-center justify-between gap-8 border-b border-slate-200 bg-white px-4 sm:px-6 lg:px-8 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-md p-2 text-slate-600 hover:bg-slate-100 lg:hidden dark:text-slate-300 dark:hover:bg-slate-800"
              aria-label="Abrir navegación"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="truncate font-medium text-slate-500 dark:text-slate-400">
                {activeWorkspace?.name || 'Cuentas Villaluz'}
              </span>
              <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                /
              </span>
              <span className="truncate font-medium text-slate-900 dark:text-slate-100">
                {activeNavLabel}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => openImportModal()}
              className="inline-flex items-center gap-2 rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white whitespace-nowrap shrink-0"
            >
              <Upload className="h-3.5 w-3.5" />
              Importar CSV / Excel / PDF
            </button>
          </div>
        </header>

        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-6xl space-y-5">
            {errorBanner && (
              <div className="flex items-center justify-between rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
                <span>{errorBanner}</span>
                <button
                  type="button"
                  onClick={() => setErrorBanner(null)}
                  className="text-red-500 hover:text-red-800 dark:text-red-400 dark:hover:text-red-200"
                  aria-label="Cerrar error"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}

            {statusBanner && (
              <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-4 py-3 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
                <span>{statusBanner}</span>
                <button
                  type="button"
                  onClick={() => setStatusBanner(null)}
                  className="text-slate-400 hover:text-slate-700 dark:text-slate-500 dark:hover:text-slate-200"
                  aria-label="Cerrar aviso"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}

            {activeTab === 'resumen' && (
              <MonthlySummaryView
                people={people}
                categoryGroups={categoryGroups}
                categories={categories}
                transactions={transactions}
                settings={settings}
                selectedPerson={selectedPerson}
                selectedMonth={selectedMonth}
                selectedBank={selectedBank}
                availableMonths={availableMonths}
                availableBanks={availableBanks}
                isLoading={isLoading}
                onSelectPerson={setSelectedPerson}
                onRenamePerson={handleRenamePerson}
                onSelectMonth={setSelectedMonth}
                onSelectBank={setSelectedBank}
                onToggleExcludeTransfers={(next) =>
                  void handleUpdateSettings({ excludeTransfersFromSpending: next })
                }
                onOpenImport={(personId) => openImportModal(personId)}
                onLoadSampleCsvs={handleLoadSampleCsvs}
                onDrillDownCategory={(category) => {
                  setSelectedCategory(category);
                  setActiveTab('movimientos');
                }}
                onDrillDownGroup={(groupId) => {
                  setSelectedCategory(`GROUP:${groupId}`);
                  setActiveTab('movimientos');
                }}
                onQuickCreateRule={(tx) => handleOpenRuleFromTx(tx)}
              />
            )}

            {activeTab === 'movimientos' && (
              <TransactionsLedgerView
                people={people}
                categoryGroups={categoryGroups}
                categories={categories}
                transactions={transactions}
                currencySymbol={settings.currencySymbol}
                availableMonths={availableMonths}
                availableBanks={availableBanks}
                selectedPerson={selectedPerson}
                selectedMonth={selectedMonth}
                selectedBank={selectedBank}
                selectedCategory={selectedCategory}
                onSelectPerson={setSelectedPerson}
                onSelectMonth={setSelectedMonth}
                onSelectBank={setSelectedBank}
                onSelectCategory={setSelectedCategory}
                onUpdateCategory={handleUpdateTxCategory}
                onUpdatePerson={handleUpdateTxPerson}
                onCreateRuleFromTx={handleOpenRuleFromTx}
                onOpenImport={() => openImportModal()}
              />
            )}

            {activeTab === 'categorias' && (
              <CategoriesManagerView
                categoryGroups={categoryGroups}
                categories={categories}
                transactions={transactions}
                rules={rules}
                onCreateGroup={handleCreateCategoryGroup}
                onUpdateGroup={handleUpdateCategoryGroup}
                onDeleteGroup={handleDeleteCategoryGroup}
                onCreateCategory={handleCreateCategory}
                onUpdateCategory={handleUpdateCategory}
                onDeleteCategory={handleDeleteCategory}
                onResetDefaults={handleResetDefaultCategories}
              />
            )}

            {activeTab === 'reglas' && (
              <RulesManagerView
                rules={rules}
                categoryGroups={categoryGroups}
                categories={categories}
                draftToOpen={ruleDraftToOpen}
                onClearDraftToOpen={() => setRuleDraftToOpen(null)}
                onCreateRule={handleCreateRule}
                onUpdateRule={handleUpdateRule}
                onDeleteRule={handleDeleteRule}
                onReclassifyAll={handleReclassifyAll}
                onResetDefaults={handleResetRules}
              />
            )}

            {activeTab === 'extractos' && (
              <ImportsHistoryView
                people={people}
                imports={imports}
                storagePath={storagePath}
                onRenamePerson={handleRenamePerson}
                onAddPerson={handleAddPerson}
                onReassignImportPerson={handleReassignImportPerson}
                onDeleteImport={handleDeleteImport}
                onWipeAll={handleWipeAll}
                onOpenImport={() => openImportModal()}
              />
            )}

            {activeTab === 'hogares' && (
              <HouseholdsView
                currentUser={currentUser}
                workspaces={workspaces}
                activeWorkspaceId={activeWorkspaceId}
                onSelectWorkspace={handleSelectWorkspace}
                onWorkspacesUpdated={handleWorkspacesUpdated}
              />
            )}

            {activeTab === 'usuarios' && currentUser.role === 'admin' && (
              <AdminUsersView
                currentUser={currentUser}
                households={households}
                onRefreshWorkspaces={handleRefreshWorkspaces}
              />
            )}

            {activeTab === 'ajustes' && (
              <SettingsView
                currentUser={currentUser}
                settings={settings}
                storagePath={storagePath}
                onUpdateSettings={handleUpdateSettings}
              />
            )}
          </div>
        </main>
      </div>

      <CsvImportModal
        open={importModalOpen}
        people={people}
        defaultPersonId={importDefaultPersonId}
        rules={rules}
        currencySymbol={settings.currencySymbol}
        onClose={() => setImportModalOpen(false)}
        onImported={handleImported}
      />
    </div>
  );
}
