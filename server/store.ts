import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { classifyMovement, normalizeTextForMatch } from '../src/shared/classifier.ts';
import {
  CATEGORY_COLOR_PALETTE,
  DEFAULT_CATEGORIES,
  DEFAULT_CATEGORY_GROUPS,
  LEGACY_CATEGORY_MAP,
} from '../src/shared/defaultCategories.ts';
import { DEFAULT_RULES } from '../src/shared/defaultRules.ts';
import {
  FALLBACK_EXPENSE_CATEGORY,
  type AppSettings,
  type BankImport,
  type CategoryGroup,
  type CategoryItem,
  type CategoryKind,
  type ClassificationRule,
  type ExpenseCategory,
  type LedgerDatabase,
  type ParsedCsvRow,
  type PersonProfile,
  type RuleAppliesTo,
  type RuleMatchType,
  type Transaction,
} from '../src/shared/types.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const LEGACY_DB_PATH = path.join(DATA_DIR, 'cuadra-ledger.json');
const DB_PATH = path.join(DATA_DIR, 'cuentas-villaluz-ledger.json');
const DB_TMP_PATH = path.join(DATA_DIR, 'cuentas-villaluz-ledger.json.tmp');

const HEX_COLOR_RX = /^#[0-9A-Fa-f]{6}$/;

function createDefaultPeople(): PersonProfile[] {
  const now = '2026-01-01T00:00:00.000Z';
  return [
    { id: 'person_1', name: 'Ale', color: '#2563EB', createdAt: now },
    { id: 'person_2', name: 'Fer', color: '#0D9488', createdAt: now },
  ];
}

function createInitialDb(): LedgerDatabase {
  return {
    version: 3,
    people: createDefaultPeople(),
    categoryGroups: structuredClone(DEFAULT_CATEGORY_GROUPS),
    categories: structuredClone(DEFAULT_CATEGORIES),
    imports: [],
    transactions: [],
    rules: structuredClone(DEFAULT_RULES),
    settings: {
      excludeTransfersFromSpending: true,
      currencySymbol: '€',
      theme: 'light',
    },
  };
}

let writeQueue: Promise<void> = Promise.resolve();

function ensureStorageDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function writeDatabaseAtomic(db: LedgerDatabase): void {
  ensureStorageDir();
  fs.writeFileSync(DB_TMP_PATH, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(DB_TMP_PATH, DB_PATH);
}

export function readDatabase(): LedgerDatabase {
  ensureStorageDir();
  if (!fs.existsSync(DB_PATH)) {
    if (fs.existsSync(LEGACY_DB_PATH)) {
      fs.copyFileSync(LEGACY_DB_PATH, DB_TMP_PATH);
      fs.renameSync(DB_TMP_PATH, DB_PATH);
    } else {
      const initial = createInitialDb();
      writeDatabaseAtomic(initial);
      return initial;
    }
  }

  try {
    const raw = fs.readFileSync(DB_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<LedgerDatabase>;
    const people =
      Array.isArray(parsed.people) && parsed.people.length > 0
        ? parsed.people
        : createDefaultPeople();
    const fallbackPersonId = people[0].id;

    const needsV3Migration =
      typeof parsed.version !== 'number' ||
      parsed.version < 3 ||
      !Array.isArray(parsed.categoryGroups) ||
      parsed.categoryGroups.length === 0 ||
      !Array.isArray(parsed.categories) ||
      parsed.categories.length === 0;

    const categoryGroups: CategoryGroup[] =
      Array.isArray(parsed.categoryGroups) && parsed.categoryGroups.length > 0
        ? parsed.categoryGroups
        : structuredClone(DEFAULT_CATEGORY_GROUPS);

    const categories: CategoryItem[] =
      Array.isArray(parsed.categories) && parsed.categories.length > 0
        ? parsed.categories
        : structuredClone(DEFAULT_CATEGORIES);

    // Ensure fallback group & category always exist
    if (!categoryGroups.some((g) => g.id === 'grp_otros')) {
      categoryGroups.push({
        id: 'grp_otros',
        name: 'Otros gastos',
        color: '#64748B',
        kind: 'expense',
        isSystem: true,
      });
    }
    if (!categories.some((c) => c.name === FALLBACK_EXPENSE_CATEGORY)) {
      categories.push({
        id: 'cat_otros',
        name: FALLBACK_EXPENSE_CATEGORY,
        groupId: 'grp_otros',
        color: '#64748B',
        kind: 'expense',
        isSystem: true,
      });
    }

    let rules: ClassificationRule[] =
      Array.isArray(parsed.rules) && parsed.rules.length > 0
        ? parsed.rules
        : structuredClone(DEFAULT_RULES);

    if (needsV3Migration) {
      const customRules = rules
        .filter((r) => !r.isSystem)
        .map((r) => ({
          ...r,
          category: LEGACY_CATEGORY_MAP[r.category] || r.category,
        }));
      rules = [...customRules, ...structuredClone(DEFAULT_RULES)];
    }

    const imports = Array.isArray(parsed.imports)
      ? parsed.imports.map((imp) => ({
          ...imp,
          personId: imp.personId || fallbackPersonId,
        }))
      : [];

    const validCatNames = new Set(categories.map((c) => c.name));
    const transactions: Transaction[] = Array.isArray(parsed.transactions)
      ? parsed.transactions.map((tx) => {
          const baseTx: Transaction = {
            ...tx,
            personId: tx.personId || fallbackPersonId,
          };
          if (needsV3Migration) {
            if (baseTx.classificationSource === 'manual') {
              const mapped = LEGACY_CATEGORY_MAP[baseTx.category] || baseTx.category;
              return {
                ...baseTx,
                category: validCatNames.has(mapped) ? mapped : FALLBACK_EXPENSE_CATEGORY,
              };
            }
            const next = classifyMovement(baseTx.rawDescription, baseTx.amount, rules);
            return {
              ...baseTx,
              category: next.category,
              merchant: next.merchant,
              classificationSource: next.classificationSource,
              matchedRuleId: next.matchedRuleId,
              matchedRuleName: next.matchedRuleName,
              matchedKeyword: next.matchedKeyword,
              isRecurring: next.isRecurring,
            };
          }
          return baseTx;
        })
      : [];

    const db: LedgerDatabase = {
      version: 3,
      people,
      categoryGroups,
      categories,
      imports,
      transactions,
      rules,
      settings: {
        excludeTransfersFromSpending: parsed.settings?.excludeTransfersFromSpending ?? true,
        currencySymbol: parsed.settings?.currencySymbol || '€',
        theme:
          parsed.settings?.theme === 'dark' ||
          parsed.settings?.theme === 'system' ||
          parsed.settings?.theme === 'light'
            ? parsed.settings.theme
            : 'light',
      },
    };

    if (needsV3Migration) {
      writeDatabaseAtomic(db);
    }

    return db;
  } catch {
    const backupPath = `${DB_PATH}.corrupt-${Date.now()}`;
    if (fs.existsSync(DB_PATH)) {
      fs.copyFileSync(DB_PATH, backupPath);
    }
    const fresh = createInitialDb();
    writeDatabaseAtomic(fresh);
    return fresh;
  }
}

async function withWriteLock<T>(mutator: (db: LedgerDatabase) => T): Promise<T> {
  let result!: T;
  const task = writeQueue.then(() => {
    const db = readDatabase();
    result = mutator(db);
    writeDatabaseAtomic(db);
  });
  writeQueue = task.then(
    () => undefined,
    () => undefined,
  );
  await task;
  return result;
}

export function isValidCategory(value: unknown): value is ExpenseCategory {
  if (typeof value !== 'string' || !value.trim()) return false;
  const db = readDatabase();
  return db.categories.some((c) => c.name === value);
}

function normalizeKind(kind: unknown, fallback: CategoryKind = 'expense'): CategoryKind {
  return kind === 'income' || kind === 'transfer' || kind === 'expense' ? kind : fallback;
}

export async function createCategoryGroup(input: {
  name: string;
  color?: string;
  kind?: CategoryKind;
}): Promise<CategoryGroup> {
  const cleanName = input.name.trim().slice(0, 60);
  if (!cleanName) {
    throw new Error('El nombre del bloque padre es obligatorio.');
  }
  return withWriteLock((db) => {
    const norm = normalizeTextForMatch(cleanName);
    if (db.categoryGroups.some((g) => normalizeTextForMatch(g.name) === norm)) {
      throw new Error('Ya existe un bloque con ese nombre.');
    }
    const color =
      input.color && HEX_COLOR_RX.test(input.color.trim())
        ? input.color.trim()
        : CATEGORY_COLOR_PALETTE[db.categoryGroups.length % CATEGORY_COLOR_PALETTE.length];
    const group: CategoryGroup = {
      id: `grp_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
      name: cleanName,
      color,
      kind: normalizeKind(input.kind, 'expense'),
      isSystem: false,
    };
    const othersIdx = db.categoryGroups.findIndex((g) => g.id === 'grp_otros');
    if (othersIdx >= 0) {
      db.categoryGroups.splice(othersIdx, 0, group);
    } else {
      db.categoryGroups.push(group);
    }
    return group;
  });
}

export async function updateCategoryGroup(
  id: string,
  patch: { name?: string; color?: string; kind?: CategoryKind },
): Promise<CategoryGroup | null> {
  return withWriteLock((db) => {
    const group = db.categoryGroups.find((g) => g.id === id);
    if (!group) return null;

    if (typeof patch.name === 'string' && patch.name.trim()) {
      const nextName = patch.name.trim().slice(0, 60);
      const norm = normalizeTextForMatch(nextName);
      if (db.categoryGroups.some((g) => g.id !== id && normalizeTextForMatch(g.name) === norm)) {
        throw new Error('Ya existe otro bloque con ese nombre.');
      }
      group.name = nextName;
    }
    if (typeof patch.color === 'string' && HEX_COLOR_RX.test(patch.color.trim())) {
      group.color = patch.color.trim();
    }
    if (patch.kind !== undefined) {
      group.kind = normalizeKind(patch.kind, group.kind);
    }
    return group;
  });
}

export async function deleteCategoryGroup(
  id: string,
  moveToGroupId?: string,
): Promise<{ ok: boolean; movedCategories: number }> {
  if (id === 'grp_otros') {
    throw new Error('No se puede eliminar el bloque «Otros gastos».');
  }
  return withWriteLock((db) => {
    const idx = db.categoryGroups.findIndex((g) => g.id === id);
    if (idx === -1) return { ok: false, movedCategories: 0 };

    const targetGroup =
      db.categoryGroups.find((g) => g.id === moveToGroupId && g.id !== id) ||
      db.categoryGroups.find((g) => g.id === 'grp_otros') ||
      db.categoryGroups.find((g) => g.id !== id);

    if (!targetGroup) {
      throw new Error('Debe existir al menos un bloque de categorías.');
    }

    let movedCategories = 0;
    for (const cat of db.categories) {
      if (cat.groupId === id) {
        cat.groupId = targetGroup.id;
        movedCategories += 1;
      }
    }
    db.categoryGroups.splice(idx, 1);
    return { ok: true, movedCategories };
  });
}

export async function createCategory(input: {
  name: string;
  groupId: string;
  color?: string;
  kind?: CategoryKind;
}): Promise<CategoryItem> {
  const cleanName = input.name.trim().slice(0, 70);
  if (!cleanName) {
    throw new Error('El nombre de la categoría es obligatorio.');
  }
  return withWriteLock((db) => {
    const group = db.categoryGroups.find((g) => g.id === input.groupId);
    if (!group) {
      throw new Error('El bloque padre seleccionado no existe.');
    }
    const norm = normalizeTextForMatch(cleanName);
    if (db.categories.some((c) => normalizeTextForMatch(c.name) === norm)) {
      throw new Error('Ya existe una categoría con ese nombre.');
    }
    const color =
      input.color && HEX_COLOR_RX.test(input.color.trim()) ? input.color.trim() : group.color;
    const item: CategoryItem = {
      id: `cat_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
      name: cleanName,
      groupId: group.id,
      color,
      kind: normalizeKind(input.kind, group.kind),
      isSystem: false,
    };
    db.categories.push(item);
    return item;
  });
}

export async function updateCategory(
  id: string,
  patch: { name?: string; groupId?: string; color?: string; kind?: CategoryKind },
): Promise<{ category: CategoryItem | null; updatedTransactions: number; updatedRules: number }> {
  return withWriteLock((db) => {
    const cat = db.categories.find((c) => c.id === id);
    if (!cat) return { category: null, updatedTransactions: 0, updatedRules: 0 };

    const oldName = cat.name;
    let updatedTransactions = 0;
    let updatedRules = 0;

    if (typeof patch.name === 'string' && patch.name.trim()) {
      const nextName = patch.name.trim().slice(0, 70);
      if (oldName === FALLBACK_EXPENSE_CATEGORY && nextName !== FALLBACK_EXPENSE_CATEGORY) {
        throw new Error('La categoría «Otros gastos» no se puede renombrar.');
      }
      const norm = normalizeTextForMatch(nextName);
      if (db.categories.some((c) => c.id !== id && normalizeTextForMatch(c.name) === norm)) {
        throw new Error('Ya existe otra categoría con ese nombre.');
      }
      if (nextName !== oldName) {
        cat.name = nextName;
        const now = new Date().toISOString();
        for (const tx of db.transactions) {
          if (tx.category === oldName) {
            tx.category = nextName;
            tx.updatedAt = now;
            updatedTransactions += 1;
          }
        }
        for (const rule of db.rules) {
          if (rule.category === oldName) {
            rule.category = nextName;
            rule.updatedAt = now;
            updatedRules += 1;
          }
        }
      }
    }

    if (typeof patch.groupId === 'string' && db.categoryGroups.some((g) => g.id === patch.groupId)) {
      cat.groupId = patch.groupId;
    }
    if (typeof patch.color === 'string' && HEX_COLOR_RX.test(patch.color.trim())) {
      cat.color = patch.color.trim();
    }
    if (patch.kind !== undefined) {
      cat.kind = normalizeKind(patch.kind, cat.kind);
    }

    return { category: cat, updatedTransactions, updatedRules };
  });
}

export async function deleteCategory(
  id: string,
  replacementCategory?: string,
): Promise<{ ok: boolean; reassignedTransactions: number; reassignedRules: number }> {
  return withWriteLock((db) => {
    const idx = db.categories.findIndex((c) => c.id === id);
    if (idx === -1) return { ok: false, reassignedTransactions: 0, reassignedRules: 0 };

    const target = db.categories[idx];
    if (target.name === FALLBACK_EXPENSE_CATEGORY) {
      throw new Error('No se puede eliminar la categoría comodín «Otros gastos».');
    }

    const fallback =
      replacementCategory &&
      replacementCategory !== target.name &&
      db.categories.some((c) => c.name === replacementCategory)
        ? replacementCategory
        : FALLBACK_EXPENSE_CATEGORY;

    const now = new Date().toISOString();
    let reassignedTransactions = 0;
    let reassignedRules = 0;

    for (const tx of db.transactions) {
      if (tx.category === target.name) {
        tx.category = fallback;
        tx.updatedAt = now;
        reassignedTransactions += 1;
      }
    }
    for (const rule of db.rules) {
      if (rule.category === target.name) {
        rule.category = fallback;
        rule.updatedAt = now;
        reassignedRules += 1;
      }
    }

    db.categories.splice(idx, 1);
    return { ok: true, reassignedTransactions, reassignedRules };
  });
}

export async function resetDefaultCategories(): Promise<{
  categoryGroups: CategoryGroup[];
  categories: CategoryItem[];
}> {
  return withWriteLock((db) => {
    const existingGroupIds = new Set(db.categoryGroups.map((g) => g.id));
    for (const g of DEFAULT_CATEGORY_GROUPS) {
      if (!existingGroupIds.has(g.id)) {
        db.categoryGroups.push(structuredClone(g));
      }
    }
    const existingCatNames = new Set(db.categories.map((c) => normalizeTextForMatch(c.name)));
    for (const c of DEFAULT_CATEGORIES) {
      if (!existingCatNames.has(normalizeTextForMatch(c.name))) {
        db.categories.push(structuredClone(c));
      }
    }
    return { categoryGroups: db.categoryGroups, categories: db.categories };
  });
}

export async function updatePerson(
  id: string,
  patch: { name?: string; color?: string },
): Promise<PersonProfile | null> {
  return withWriteLock((db) => {
    const person = db.people.find((p) => p.id === id);
    if (!person) return null;
    if (typeof patch.name === 'string' && patch.name.trim().length > 0) {
      person.name = patch.name.trim().slice(0, 60);
    }
    if (typeof patch.color === 'string' && HEX_COLOR_RX.test(patch.color.trim())) {
      person.color = patch.color.trim();
    }
    return person;
  });
}

export async function createPerson(input: { name: string; color?: string }): Promise<PersonProfile> {
  return withWriteLock((db) => {
    const palette = ['#2563EB', '#0D9488', '#D97706', '#7C3AED', '#DC2626'];
    const person: PersonProfile = {
      id: `person_${crypto.randomUUID().replace(/-/g, '').slice(0, 8)}`,
      name: input.name.trim().slice(0, 60) || `Persona ${db.people.length + 1}`,
      color:
        input.color && HEX_COLOR_RX.test(input.color.trim())
          ? input.color.trim()
          : palette[db.people.length % palette.length],
      createdAt: new Date().toISOString(),
    };
    db.people.push(person);
    return person;
  });
}

export async function importBankRows(params: {
  fileName: string;
  bankName: string;
  personId?: string;
  rows: ParsedCsvRow[];
}): Promise<{
  importRecord: BankImport;
  addedCount: number;
  skippedDuplicates: number;
  addedTransactions: Transaction[];
}> {
  const fileName = params.fileName.trim().slice(0, 180) || 'extracto.csv';
  const bankName = params.bankName.trim().slice(0, 80) || 'Banco';

  return withWriteLock((db) => {
    const now = new Date().toISOString();
    const importId = `imp_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const validPerson = db.people.find((p) => p.id === params.personId) || db.people[0];
    const personId = validPerson.id;

    const existingFingerprints = new Set(db.transactions.map((t) => t.fingerprint));
    const addedTransactions: Transaction[] = [];
    let skippedDuplicates = 0;

    let minDate = '';
    let maxDate = '';

    for (const row of params.rows) {
      if (!row || typeof row.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)) {
        continue;
      }
      if (typeof row.amount !== 'number' || !Number.isFinite(row.amount)) {
        continue;
      }
      const rawDescription = String(row.rawDescription || '').trim().slice(0, 400);
      if (!rawDescription) {
        continue;
      }

      const bankKey = bankName.toLowerCase();
      const fingerprint =
        row.fingerprint && typeof row.fingerprint === 'string'
          ? `${personId}:${bankKey}:${row.fingerprint}`.slice(0, 128)
          : crypto
              .createHash('sha256')
              .update(`${personId}|${bankKey}|${row.date}|${row.amount.toFixed(2)}|${rawDescription}`)
              .digest('hex')
              .slice(0, 32);

      if (existingFingerprints.has(fingerprint)) {
        skippedDuplicates += 1;
        continue;
      }
      existingFingerprints.add(fingerprint);

      const classified = classifyMovement(rawDescription, row.amount, db.rules);
      const tx: Transaction = {
        id: `tx_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
        importId,
        personId,
        date: row.date,
        month: row.date.slice(0, 7),
        rawDescription,
        merchant: classified.merchant,
        amount: Math.round(row.amount * 100) / 100,
        currency: (row.currency || 'EUR').slice(0, 6),
        bankName,
        category: classified.category,
        classificationSource: classified.classificationSource,
        matchedRuleId: classified.matchedRuleId,
        matchedRuleName: classified.matchedRuleName,
        matchedKeyword: classified.matchedKeyword,
        isRecurring: classified.isRecurring,
        fingerprint,
        createdAt: now,
        updatedAt: now,
      };

      addedTransactions.push(tx);
      if (!minDate || row.date < minDate) minDate = row.date;
      if (!maxDate || row.date > maxDate) maxDate = row.date;
    }

    const importRecord: BankImport = {
      id: importId,
      personId,
      fileName,
      bankName,
      rowCount: addedTransactions.length,
      skippedDuplicates,
      dateRangeStart: minDate || now.slice(0, 10),
      dateRangeEnd: maxDate || now.slice(0, 10),
      createdAt: now,
    };

    if (addedTransactions.length > 0) {
      db.imports.unshift(importRecord);
      db.transactions.push(...addedTransactions);
      db.transactions.sort((a, b) => b.date.localeCompare(a.date));
    }

    return {
      importRecord,
      addedCount: addedTransactions.length,
      skippedDuplicates,
      addedTransactions,
    };
  });
}

export async function reassignImportPerson(
  importId: string,
  personId: string,
): Promise<{ importRecord: BankImport | null; updatedTransactions: number }> {
  return withWriteLock((db) => {
    const personExists = db.people.some((p) => p.id === personId);
    if (!personExists) return { importRecord: null, updatedTransactions: 0 };
    const imp = db.imports.find((i) => i.id === importId);
    if (!imp) return { importRecord: null, updatedTransactions: 0 };

    imp.personId = personId;
    let updatedTransactions = 0;
    const now = new Date().toISOString();
    for (const tx of db.transactions) {
      if (tx.importId === importId) {
        tx.personId = personId;
        tx.updatedAt = now;
        updatedTransactions += 1;
      }
    }
    return { importRecord: imp, updatedTransactions };
  });
}

export async function deleteImportBatch(importId: string): Promise<{ removedTransactions: number }> {
  return withWriteLock((db) => {
    const before = db.transactions.length;
    db.imports = db.imports.filter((imp) => imp.id !== importId);
    db.transactions = db.transactions.filter((tx) => tx.importId !== importId);
    return { removedTransactions: before - db.transactions.length };
  });
}

export async function updateTransaction(
  id: string,
  patch: {
    category?: ExpenseCategory;
    merchant?: string;
    isRecurring?: boolean;
    personId?: string;
  },
): Promise<Transaction | null> {
  return withWriteLock((db) => {
    const tx = db.transactions.find((item) => item.id === id);
    if (!tx) return null;

    if (patch.category && db.categories.some((c) => c.name === patch.category)) {
      tx.category = patch.category;
      tx.classificationSource = 'manual';
      tx.matchedRuleId = undefined;
      tx.matchedRuleName = undefined;
      tx.matchedKeyword = undefined;
    }
    if (typeof patch.merchant === 'string' && patch.merchant.trim().length > 0) {
      tx.merchant = patch.merchant.trim().slice(0, 140);
    }
    if (typeof patch.isRecurring === 'boolean') {
      tx.isRecurring = patch.isRecurring;
    }
    if (typeof patch.personId === 'string' && db.people.some((p) => p.id === patch.personId)) {
      tx.personId = patch.personId;
    }
    tx.updatedAt = new Date().toISOString();
    return tx;
  });
}

export async function reclassifyAllTransactions(preserveManual: boolean): Promise<{ updatedCount: number }> {
  return withWriteLock((db) => {
    const now = new Date().toISOString();
    let updatedCount = 0;

    for (const tx of db.transactions) {
      if (preserveManual && tx.classificationSource === 'manual') {
        continue;
      }
      const next = classifyMovement(tx.rawDescription, tx.amount, db.rules);
      const changed =
        tx.category !== next.category ||
        tx.classificationSource !== next.classificationSource ||
        tx.matchedRuleId !== next.matchedRuleId ||
        tx.matchedKeyword !== next.matchedKeyword ||
        tx.isRecurring !== next.isRecurring ||
        tx.merchant !== next.merchant;

      if (changed) {
        tx.category = next.category;
        tx.merchant = next.merchant;
        tx.classificationSource = next.classificationSource;
        tx.matchedRuleId = next.matchedRuleId;
        tx.matchedRuleName = next.matchedRuleName;
        tx.matchedKeyword = next.matchedKeyword;
        tx.isRecurring = next.isRecurring;
        tx.updatedAt = now;
        updatedCount += 1;
      }
    }

    return { updatedCount };
  });
}

export async function createRule(input: {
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
  return withWriteLock((db) => {
    const now = new Date().toISOString();
    const keywords = input.keywords
      .map((k) => k.trim())
      .filter((k) => k.length > 0)
      .slice(0, 40);

    const rule: ClassificationRule = {
      id: `rule_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
      name: input.name.trim().slice(0, 100) || keywords[0] || 'Regla personalizada',
      keywords,
      matchType: input.matchType,
      appliesTo: input.appliesTo,
      category: input.category,
      cleanMerchant: input.cleanMerchant?.trim().slice(0, 120) || undefined,
      isRecurring: Boolean(input.isRecurring),
      priority: typeof input.priority === 'number' && Number.isFinite(input.priority) ? input.priority : 110,
      enabled: true,
      isSystem: false,
      createdAt: now,
      updatedAt: now,
    };

    db.rules.unshift(rule);

    let reclassifiedCount = 0;
    if (input.applyToExisting !== false) {
      for (const tx of db.transactions) {
        if (tx.classificationSource === 'manual') continue;
        const next = classifyMovement(tx.rawDescription, tx.amount, db.rules);
        if (
          tx.category !== next.category ||
          tx.classificationSource !== next.classificationSource ||
          tx.matchedRuleId !== next.matchedRuleId ||
          tx.matchedKeyword !== next.matchedKeyword ||
          tx.isRecurring !== next.isRecurring ||
          tx.merchant !== next.merchant
        ) {
          tx.category = next.category;
          tx.merchant = next.merchant;
          tx.classificationSource = next.classificationSource;
          tx.matchedRuleId = next.matchedRuleId;
          tx.matchedRuleName = next.matchedRuleName;
          tx.matchedKeyword = next.matchedKeyword;
          tx.isRecurring = next.isRecurring;
          tx.updatedAt = now;
          reclassifiedCount += 1;
        }
      }
    }

    return { rule, reclassifiedCount };
  });
}

export async function updateRule(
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
): Promise<ClassificationRule | null> {
  return withWriteLock((db) => {
    const rule = db.rules.find((r) => r.id === id);
    if (!rule) return null;

    if (typeof patch.name === 'string' && patch.name.trim()) {
      rule.name = patch.name.trim().slice(0, 100);
    }
    if (Array.isArray(patch.keywords)) {
      const cleaned = patch.keywords.map((k) => k.trim()).filter((k) => k.length > 0).slice(0, 60);
      if (cleaned.length > 0) rule.keywords = cleaned;
    }
    if (patch.matchType === 'contains' || patch.matchType === 'exact' || patch.matchType === 'regex') {
      rule.matchType = patch.matchType;
    }
    if (patch.appliesTo === 'all' || patch.appliesTo === 'expense' || patch.appliesTo === 'income') {
      rule.appliesTo = patch.appliesTo;
    }
    if (patch.category && db.categories.some((c) => c.name === patch.category)) {
      rule.category = patch.category;
    }
    if (typeof patch.cleanMerchant === 'string') {
      rule.cleanMerchant = patch.cleanMerchant.trim().slice(0, 120) || undefined;
    }
    if (typeof patch.isRecurring === 'boolean') {
      rule.isRecurring = patch.isRecurring;
    }
    if (typeof patch.priority === 'number' && Number.isFinite(patch.priority)) {
      rule.priority = Math.max(1, Math.min(999, Math.round(patch.priority)));
    }
    if (typeof patch.enabled === 'boolean') {
      rule.enabled = patch.enabled;
    }
    rule.updatedAt = new Date().toISOString();
    return rule;
  });
}

export async function deleteRule(id: string): Promise<boolean> {
  return withWriteLock((db) => {
    const before = db.rules.length;
    db.rules = db.rules.filter((r) => r.id !== id);
    return db.rules.length < before;
  });
}

export async function resetDefaultRules(): Promise<ClassificationRule[]> {
  return withWriteLock((db) => {
    const customRules = db.rules.filter((r) => !r.isSystem);
    db.rules = [...customRules, ...structuredClone(DEFAULT_RULES)];
    return db.rules;
  });
}

export async function updateSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
  return withWriteLock((db) => {
    if (typeof patch.excludeTransfersFromSpending === 'boolean') {
      db.settings.excludeTransfersFromSpending = patch.excludeTransfersFromSpending;
    }
    if (typeof patch.currencySymbol === 'string' && patch.currencySymbol.trim().length > 0) {
      db.settings.currencySymbol = patch.currencySymbol.trim().slice(0, 4);
    }
    if (patch.theme === 'light' || patch.theme === 'dark' || patch.theme === 'system') {
      db.settings.theme = patch.theme;
    }
    return db.settings;
  });
}

export async function clearImportedData(): Promise<void> {
  return withWriteLock((db) => {
    db.imports = [];
    db.transactions = [];
  });
}

export function getStorageRelativePath(): string {
  return path.relative(process.cwd(), DB_PATH);
}
