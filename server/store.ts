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
  type LedgerWorkspace,
  type ParsedCsvRow,
  type PersonProfile,
  type PublicUser,
  type RuleAppliesTo,
  type RuleMatchType,
  type StoredUser,
  type Transaction,
  type UserRole,
  type WorkspaceMemberInfo,
  type WorkspaceSummary,
} from '../src/shared/types.ts';
import {
  ADMIN_USERNAME,
  ADMIN_USER_ID,
  generateInviteCode,
  generateOneTimePassword,
  getEnvAdminInitialPassword,
  hashPassword,
  revokeAllUserSessions,
  toPublicUser,
  validatePasswordStrength,
  validateUsername,
  verifyEnvAdminPassword,
  verifyPassword,
} from './auth.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const LEGACY_DB_PATH = path.join(DATA_DIR, 'cuadra-ledger.json');
const DB_PATH = path.join(DATA_DIR, 'cuentas-villaluz-ledger.json');
const DB_TMP_PATH = path.join(DATA_DIR, 'cuentas-villaluz-ledger.json.tmp');

const HEX_COLOR_RX = /^#[0-9A-Fa-f]{6}$/;
const PERSON_PALETTE = ['#2563EB', '#0D9488', '#D97706', '#7C3AED', '#DC2626', '#059669', '#EA580C'];

export class StoreError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

interface LegacyLedgerV3 {
  version?: number;
  people?: PersonProfile[];
  categoryGroups?: CategoryGroup[];
  categories?: CategoryItem[];
  imports?: BankImport[];
  transactions?: Transaction[];
  rules?: ClassificationRule[];
  settings?: Partial<AppSettings>;
}

function createDefaultAdminUser(now: string): StoredUser {
  return {
    id: ADMIN_USER_ID,
    username: ADMIN_USERNAME,
    displayName: ADMIN_USERNAME,
    color: '#2563EB',
    role: 'admin',
    passwordHash: null,
    mustChangePassword: true,
    initialPasswordUsed: false,
    active: true,
    createdAt: now,
    updatedAt: now,
  };
}

function createPersonalWorkspace(user: StoredUser, now: string): LedgerWorkspace {
  return {
    id: `ws_personal_${user.id}`,
    name: 'Espacio personal',
    type: 'personal',
    ownerUserId: user.id,
    memberUserIds: [user.id],
    createdAt: now,
    updatedAt: now,
    people: [
      {
        id: `person_${user.id}`,
        name: user.displayName,
        color: user.color,
        userId: user.id,
        createdAt: now,
      },
    ],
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

function createDefaultHouseholdWorkspace(
  owner: StoredUser,
  now: string,
  migrated?: {
    people: PersonProfile[];
    categoryGroups: CategoryGroup[];
    categories: CategoryItem[];
    imports: BankImport[];
    transactions: Transaction[];
    rules: ClassificationRule[];
    settings: AppSettings;
  },
): LedgerWorkspace {
  return {
    id: 'ws_hogar_villaluz',
    name: 'Hogar Villaluz',
    type: 'household',
    ownerUserId: owner.id,
    memberUserIds: [owner.id],
    inviteCode: generateInviteCode(),
    createdAt: now,
    updatedAt: now,
    people: migrated?.people || [
      { id: 'person_1', name: 'Ale', color: '#2563EB', createdAt: now },
      { id: 'person_2', name: 'Fer', color: '#0D9488', userId: owner.id, createdAt: now },
    ],
    categoryGroups: migrated?.categoryGroups || structuredClone(DEFAULT_CATEGORY_GROUPS),
    categories: migrated?.categories || structuredClone(DEFAULT_CATEGORIES),
    imports: migrated?.imports || [],
    transactions: migrated?.transactions || [],
    rules: migrated?.rules || structuredClone(DEFAULT_RULES),
    settings: migrated?.settings || {
      excludeTransfersFromSpending: true,
      currencySymbol: '€',
      theme: 'light',
    },
  };
}

function normalizeWorkspaceIntegrity(ws: LedgerWorkspace): LedgerWorkspace {
  const now = new Date().toISOString();
  const categoryGroups: CategoryGroup[] =
    Array.isArray(ws.categoryGroups) && ws.categoryGroups.length > 0
      ? ws.categoryGroups
      : structuredClone(DEFAULT_CATEGORY_GROUPS);
  const categories: CategoryItem[] =
    Array.isArray(ws.categories) && ws.categories.length > 0
      ? ws.categories
      : structuredClone(DEFAULT_CATEGORIES);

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

  const people: PersonProfile[] =
    Array.isArray(ws.people) && ws.people.length > 0
      ? ws.people
      : [{ id: 'person_1', name: 'Titular', color: '#2563EB', createdAt: now }];
  const fallbackPersonId = people[0].id;

  const rules: ClassificationRule[] =
    Array.isArray(ws.rules) && ws.rules.length > 0 ? ws.rules : structuredClone(DEFAULT_RULES);

  const imports: BankImport[] = Array.isArray(ws.imports)
    ? ws.imports.map((imp) => ({ ...imp, personId: imp.personId || fallbackPersonId }))
    : [];

  const transactions: Transaction[] = Array.isArray(ws.transactions)
    ? ws.transactions.map((tx) => ({ ...tx, personId: tx.personId || fallbackPersonId }))
    : [];

  const memberUserIds = Array.from(
    new Set([ws.ownerUserId, ...(Array.isArray(ws.memberUserIds) ? ws.memberUserIds : [])].filter(Boolean)),
  );

  return {
    ...ws,
    memberUserIds,
    inviteCode: ws.type === 'household' ? ws.inviteCode || generateInviteCode() : undefined,
    people,
    categoryGroups,
    categories,
    imports,
    transactions,
    rules,
    settings: {
      excludeTransfersFromSpending: ws.settings?.excludeTransfersFromSpending ?? true,
      currencySymbol: ws.settings?.currencySymbol || '€',
      theme:
        ws.settings?.theme === 'dark' ||
        ws.settings?.theme === 'system' ||
        ws.settings?.theme === 'light'
          ? ws.settings.theme
          : 'light',
    },
  };
}

function createInitialDb(): LedgerDatabase {
  const now = new Date().toISOString();
  const admin = createDefaultAdminUser(now);
  return {
    version: 4,
    users: [admin],
    workspaces: [createDefaultHouseholdWorkspace(admin, now), createPersonalWorkspace(admin, now)],
  };
}

function migrateLegacyV3(parsed: LegacyLedgerV3): LedgerDatabase {
  const now = new Date().toISOString();
  const admin = createDefaultAdminUser(now);

  const people =
    Array.isArray(parsed.people) && parsed.people.length > 0
      ? parsed.people
      : [
          { id: 'person_1', name: 'Ale', color: '#2563EB', createdAt: now },
          { id: 'person_2', name: 'Fer', color: '#0D9488', userId: admin.id, createdAt: now },
        ];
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

  const imports: BankImport[] = Array.isArray(parsed.imports)
    ? parsed.imports.map((imp) => ({ ...imp, personId: imp.personId || fallbackPersonId }))
    : [];

  const validCatNames = new Set(categories.map((c) => c.name));
  const transactions: Transaction[] = Array.isArray(parsed.transactions)
    ? parsed.transactions.map((tx) => {
        const baseTx: Transaction = { ...tx, personId: tx.personId || fallbackPersonId };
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

  const settings: AppSettings = {
    excludeTransfersFromSpending: parsed.settings?.excludeTransfersFromSpending ?? true,
    currencySymbol: parsed.settings?.currencySymbol || '€',
    theme:
      parsed.settings?.theme === 'dark' ||
      parsed.settings?.theme === 'system' ||
      parsed.settings?.theme === 'light'
        ? parsed.settings.theme
        : 'light',
  };

  const householdWs = createDefaultHouseholdWorkspace(admin, now, {
    people,
    categoryGroups,
    categories,
    imports,
    transactions,
    rules,
    settings,
  });

  return {
    version: 4,
    users: [admin],
    workspaces: [householdWs, createPersonalWorkspace(admin, now)],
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
    const parsed = JSON.parse(raw) as Partial<LedgerDatabase> & LegacyLedgerV3;

    if (
      typeof parsed.version !== 'number' ||
      parsed.version < 4 ||
      !Array.isArray(parsed.users) ||
      !Array.isArray(parsed.workspaces)
    ) {
      const migrated = migrateLegacyV3(parsed);
      writeDatabaseAtomic(migrated);
      return migrated;
    }

    const now = new Date().toISOString();
    const users: StoredUser[] = parsed.users.length > 0 ? parsed.users : [createDefaultAdminUser(now)];

    // Ensure seeded admin FerPerGar always exists
    let dirty = false;
    if (!users.some((u) => u.id === ADMIN_USER_ID || u.username.toLowerCase() === ADMIN_USERNAME.toLowerCase())) {
      users.unshift(createDefaultAdminUser(now));
      dirty = true;
    }

    const workspaces: LedgerWorkspace[] = parsed.workspaces.map(normalizeWorkspaceIntegrity);

    // Ensure every user has a personal workspace
    for (const u of users) {
      if (!workspaces.some((w) => w.type === 'personal' && w.ownerUserId === u.id)) {
        workspaces.push(createPersonalWorkspace(u, now));
        dirty = true;
      }
    }

    const db: LedgerDatabase = {
      version: 4,
      users,
      workspaces,
    };

    if (dirty) {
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

function resolveUserWorkspace(
  db: LedgerDatabase,
  userId: string,
  requestedWorkspaceId?: string,
): LedgerWorkspace {
  const userWorkspaces = db.workspaces.filter((w) => w.memberUserIds.includes(userId));
  if (userWorkspaces.length === 0) {
    throw new StoreError('No tienes ningún espacio configurado.', 404);
  }

  if (requestedWorkspaceId) {
    const target = db.workspaces.find((w) => w.id === requestedWorkspaceId);
    if (!target || !target.memberUserIds.includes(userId)) {
      throw new StoreError('No tienes permiso para acceder a este espacio u hogar.', 403);
    }
    return target;
  }

  // Prefer default household if it has data or belongs to the user, otherwise personal workspace
  const activeHousehold =
    userWorkspaces.find((w) => w.type === 'household' && w.transactions.length > 0) ||
    userWorkspaces.find((w) => w.type === 'household') ||
    userWorkspaces.find((w) => w.type === 'personal') ||
    userWorkspaces[0];

  return activeHousehold;
}

async function withWorkspaceLock<T>(
  userId: string,
  workspaceId: string | undefined,
  mutator: (ws: LedgerWorkspace, db: LedgerDatabase) => T,
): Promise<T> {
  return withWriteLock((db) => {
    const ws = resolveUserWorkspace(db, userId, workspaceId);
    const res = mutator(ws, db);
    ws.updatedAt = new Date().toISOString();
    return res;
  });
}

function buildWorkspaceSummary(ws: LedgerWorkspace, db: LedgerDatabase, viewerUserId: string): WorkspaceSummary {
  const userById = new Map(db.users.map((u) => [u.id, u]));
  const members: WorkspaceMemberInfo[] = ws.memberUserIds
    .map((uid) => {
      const u = userById.get(uid);
      if (!u) return null;
      return {
        userId: u.id,
        username: u.username,
        displayName: u.displayName,
        color: u.color,
        role: uid === ws.ownerUserId ? ('owner' as const) : ('member' as const),
      };
    })
    .filter((m): m is WorkspaceMemberInfo => m !== null);

  const viewer = userById.get(viewerUserId);
  const canSeeInviteCode =
    ws.type === 'household' && (ws.ownerUserId === viewerUserId || viewer?.role === 'admin');

  return {
    id: ws.id,
    name: ws.name,
    type: ws.type,
    ownerUserId: ws.ownerUserId,
    inviteCode: canSeeInviteCode ? ws.inviteCode : undefined,
    memberCount: members.length,
    members,
    transactionCount: ws.transactions.length,
    createdAt: ws.createdAt,
  };
}

// ---------------- AUTH & USER MANAGEMENT ----------------

export function getAuthStatus(): {
  needsAdminSetup: boolean;
  adminUsername: string;
  adminUsesEnvOneTimePassword: boolean;
} {
  const db = readDatabase();
  const admin =
    db.users.find((u) => u.id === ADMIN_USER_ID) ||
    db.users.find((u) => u.username.toLowerCase() === ADMIN_USERNAME.toLowerCase());
  const envConfigured = Boolean(getEnvAdminInitialPassword());
  const hasSavedHash = Boolean(admin?.passwordHash);

  return {
    needsAdminSetup: !hasSavedHash && !envConfigured,
    adminUsername: admin?.username || ADMIN_USERNAME,
    adminUsesEnvOneTimePassword: envConfigured && !hasSavedHash && !admin?.initialPasswordUsed,
  };
}

export function getUserById(userId: string): StoredUser | null {
  const db = readDatabase();
  return db.users.find((u) => u.id === userId) || null;
}

export async function bootstrapAdminPassword(newPassword: string): Promise<PublicUser> {
  const pwdError = validatePasswordStrength(newPassword);
  if (pwdError) throw new StoreError(pwdError, 400);

  if (getEnvAdminInitialPassword()) {
    throw new StoreError(
      'La clave inicial de un solo uso está definida en el servidor. Inicia sesión con ella para cambiarla.',
      409,
    );
  }

  return withWriteLock((db) => {
    const admin =
      db.users.find((u) => u.id === ADMIN_USER_ID) ||
      db.users.find((u) => u.username.toLowerCase() === ADMIN_USERNAME.toLowerCase());
    if (!admin) {
      throw new StoreError('Cuenta administradora no encontrada.', 404);
    }
    if (admin.passwordHash) {
      throw new StoreError('La cuenta administradora ya ha sido activada.', 409);
    }
    const now = new Date().toISOString();
    admin.passwordHash = hashPassword(newPassword);
    admin.mustChangePassword = false;
    admin.initialPasswordUsed = true;
    admin.active = true;
    admin.updatedAt = now;
    return toPublicUser(admin);
  });
}

export async function authenticateUser(username: string, password: string): Promise<PublicUser> {
  const cleanUser = username.trim().toLowerCase();
  if (!cleanUser || typeof password !== 'string' || !password) {
    throw new StoreError('Usuario o contraseña incorrectos.', 401);
  }

  const db = readDatabase();
  const user = db.users.find((u) => u.username.toLowerCase() === cleanUser);
  if (!user || !user.active) {
    throw new StoreError('Usuario o contraseña incorrectos.', 401);
  }

  // Case 1: Admin FerPerGar logging in with server-configured one-time ADMIN_INITIAL_PASSWORD
  const isSeededAdmin = user.id === ADMIN_USER_ID || user.username.toLowerCase() === ADMIN_USERNAME.toLowerCase();
  if (isSeededAdmin && !user.passwordHash && !user.initialPasswordUsed && getEnvAdminInitialPassword()) {
    if (!verifyEnvAdminPassword(password)) {
      throw new StoreError('Usuario o contraseña incorrectos.', 401);
    }
    // Keep mustChangePassword = true so they MUST set a personal password before using the app
    return toPublicUser({ ...user, mustChangePassword: true });
  }

  // Case 2: Standard scrypt hash verification
  if (!verifyPassword(password, user.passwordHash)) {
    throw new StoreError('Usuario o contraseña incorrectos.', 401);
  }

  return toPublicUser(user);
}

export async function changeOwnPassword(
  userId: string,
  currentPassword: string | undefined,
  newPassword: string,
  keepToken?: string,
): Promise<PublicUser> {
  const pwdError = validatePasswordStrength(newPassword);
  if (pwdError) throw new StoreError(pwdError, 400);

  return withWriteLock((db) => {
    const user = db.users.find((u) => u.id === userId);
    if (!user || !user.active) {
      throw new StoreError('Usuario no encontrado.', 404);
    }

    const isEnvOneTimeAdmin =
      (user.id === ADMIN_USER_ID || user.username.toLowerCase() === ADMIN_USERNAME.toLowerCase()) &&
      !user.passwordHash &&
      !user.initialPasswordUsed &&
      Boolean(getEnvAdminInitialPassword());

    if (!user.mustChangePassword) {
      if (!currentPassword || !verifyPassword(currentPassword, user.passwordHash)) {
        throw new StoreError('La contraseña actual no es correcta.', 400);
      }
    } else if (!isEnvOneTimeAdmin && currentPassword !== undefined && currentPassword.length > 0) {
      if (!verifyPassword(currentPassword, user.passwordHash)) {
        throw new StoreError('La contraseña temporal actual no coincide.', 400);
      }
    }

    if (user.passwordHash && verifyPassword(newPassword, user.passwordHash)) {
      throw new StoreError('La nueva contraseña debe ser diferente a la actual.', 400);
    }
    if (isEnvOneTimeAdmin && verifyEnvAdminPassword(newPassword)) {
      throw new StoreError('Debes elegir una contraseña nueva distinta de la clave de un solo uso.', 400);
    }

    user.passwordHash = hashPassword(newPassword);
    user.mustChangePassword = false;
    user.initialPasswordUsed = true;
    user.updatedAt = new Date().toISOString();

    revokeAllUserSessions(user.id, keepToken);
    return toPublicUser(user);
  });
}

export function listAllUsersAdmin(): Array<
  PublicUser & { householdCount: number; personalTransactionCount: number }
> {
  const db = readDatabase();
  return db.users.map((u) => {
    const householdCount = db.workspaces.filter(
      (w) => w.type === 'household' && w.memberUserIds.includes(u.id),
    ).length;
    const personalWs = db.workspaces.find((w) => w.type === 'personal' && w.ownerUserId === u.id);
    return {
      ...toPublicUser(u),
      householdCount,
      personalTransactionCount: personalWs?.transactions.length || 0,
    };
  });
}

export async function createUserAdmin(input: {
  username: string;
  displayName?: string;
  role?: UserRole;
  temporaryPassword?: string;
  color?: string;
  addToHouseholdId?: string;
}): Promise<{ user: PublicUser; oneTimePassword: string }> {
  const usernameErr = validateUsername(input.username || '');
  if (usernameErr) throw new StoreError(usernameErr, 400);

  const cleanUsername = input.username.trim();
  const oneTimePassword =
    typeof input.temporaryPassword === 'string' && input.temporaryPassword.trim().length > 0
      ? input.temporaryPassword.trim()
      : generateOneTimePassword();

  const pwdErr = validatePasswordStrength(oneTimePassword);
  if (pwdErr) throw new StoreError(pwdErr, 400);

  return withWriteLock((db) => {
    if (db.users.some((u) => u.username.toLowerCase() === cleanUsername.toLowerCase())) {
      throw new StoreError('Ya existe una cuenta con ese nombre de usuario.', 409);
    }

    const now = new Date().toISOString();
    const role: UserRole = input.role === 'admin' ? 'admin' : 'user';
    const color =
      input.color && HEX_COLOR_RX.test(input.color.trim())
        ? input.color.trim()
        : PERSON_PALETTE[db.users.length % PERSON_PALETTE.length];

    const newUser: StoredUser = {
      id: `user_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
      username: cleanUsername,
      displayName: (input.displayName || cleanUsername).trim().slice(0, 60) || cleanUsername,
      color,
      role,
      passwordHash: hashPassword(oneTimePassword),
      mustChangePassword: true,
      initialPasswordUsed: true,
      active: true,
      createdAt: now,
      updatedAt: now,
    };

    db.users.push(newUser);
    db.workspaces.push(createPersonalWorkspace(newUser, now));

    if (input.addToHouseholdId) {
      const hh = db.workspaces.find((w) => w.id === input.addToHouseholdId && w.type === 'household');
      if (hh) {
        if (!hh.memberUserIds.includes(newUser.id)) {
          hh.memberUserIds.push(newUser.id);
        }
        ensureMemberPersonProfile(hh, newUser, now);
        hh.updatedAt = now;
      }
    }

    return { user: toPublicUser(newUser), oneTimePassword };
  });
}

export async function updateUserAdmin(
  actorUserId: string,
  targetUserId: string,
  patch: { displayName?: string; role?: UserRole; active?: boolean; color?: string },
): Promise<PublicUser> {
  return withWriteLock((db) => {
    const user = db.users.find((u) => u.id === targetUserId);
    if (!user) throw new StoreError('Usuario no encontrado.', 404);

    const activeAdmins = db.users.filter((u) => u.role === 'admin' && u.active);

    if (patch.role !== undefined && patch.role !== user.role) {
      if (user.id === actorUserId && patch.role !== 'admin') {
        throw new StoreError('No puedes quitarte el rol de administrador a ti mismo.', 400);
      }
      if (user.role === 'admin' && activeAdmins.length <= 1) {
        throw new StoreError('Debe quedar al menos un administrador activo.', 400);
      }
      user.role = patch.role === 'admin' ? 'admin' : 'user';
    }

    if (typeof patch.active === 'boolean' && patch.active !== user.active) {
      if (user.id === actorUserId && !patch.active) {
        throw new StoreError('No puedes desactivar tu propia cuenta administradora.', 400);
      }
      if (user.role === 'admin' && !patch.active && activeAdmins.length <= 1) {
        throw new StoreError('Debe quedar al menos un administrador activo.', 400);
      }
      user.active = patch.active;
      if (!patch.active) {
        revokeAllUserSessions(user.id);
      }
    }

    if (typeof patch.displayName === 'string' && patch.displayName.trim()) {
      user.displayName = patch.displayName.trim().slice(0, 60);
    }

    if (typeof patch.color === 'string' && HEX_COLOR_RX.test(patch.color.trim())) {
      user.color = patch.color.trim();
    }

    user.updatedAt = new Date().toISOString();
    return toPublicUser(user);
  });
}

export async function resetUserPasswordAdmin(
  targetUserId: string,
  customTemporaryPassword?: string,
): Promise<{ user: PublicUser; oneTimePassword: string }> {
  const oneTimePassword =
    typeof customTemporaryPassword === 'string' && customTemporaryPassword.trim().length > 0
      ? customTemporaryPassword.trim()
      : generateOneTimePassword();

  const pwdErr = validatePasswordStrength(oneTimePassword);
  if (pwdErr) throw new StoreError(pwdErr, 400);

  return withWriteLock((db) => {
    const user = db.users.find((u) => u.id === targetUserId);
    if (!user) throw new StoreError('Usuario no encontrado.', 404);

    user.passwordHash = hashPassword(oneTimePassword);
    user.mustChangePassword = true;
    user.initialPasswordUsed = true;
    user.updatedAt = new Date().toISOString();

    revokeAllUserSessions(user.id);
    return { user: toPublicUser(user), oneTimePassword };
  });
}

export async function deleteUserAdmin(actorUserId: string, targetUserId: string): Promise<void> {
  if (actorUserId === targetUserId) {
    throw new StoreError('No puedes eliminar tu propia cuenta administradora.', 400);
  }

  return withWriteLock((db) => {
    const idx = db.users.findIndex((u) => u.id === targetUserId);
    if (idx === -1) throw new StoreError('Usuario no encontrado.', 404);

    const target = db.users[idx];
    const activeAdmins = db.users.filter((u) => u.role === 'admin' && u.active);
    if (target.role === 'admin' && activeAdmins.length <= 1) {
      throw new StoreError('Debe quedar al menos un administrador activo.', 400);
    }

    revokeAllUserSessions(targetUserId);

    // Remove personal workspace and detach user from households
    db.workspaces = db.workspaces.filter(
      (w) => !(w.type === 'personal' && w.ownerUserId === targetUserId),
    );
    for (const ws of db.workspaces) {
      if (ws.memberUserIds.includes(targetUserId)) {
        ws.memberUserIds = ws.memberUserIds.filter((id) => id !== targetUserId);
        if (ws.ownerUserId === targetUserId) {
          ws.ownerUserId = ws.memberUserIds[0] || actorUserId;
          if (!ws.memberUserIds.includes(ws.ownerUserId)) {
            ws.memberUserIds.unshift(ws.ownerUserId);
          }
        }
      }
    }

    db.users.splice(idx, 1);
  });
}

// ---------------- HOUSEHOLDS ("HOGARES") ----------------

function ensureMemberPersonProfile(ws: LedgerWorkspace, user: StoredUser, now: string): void {
  const alreadyLinked = ws.people.some(
    (p) => p.userId === user.id || p.name.toLowerCase() === user.displayName.toLowerCase(),
  );
  if (!alreadyLinked) {
    ws.people.push({
      id: `person_${crypto.randomUUID().replace(/-/g, '').slice(0, 8)}`,
      name: user.displayName,
      color: user.color || PERSON_PALETTE[ws.people.length % PERSON_PALETTE.length],
      userId: user.id,
      createdAt: now,
    });
  }
}

export function listUserWorkspaces(userId: string): WorkspaceSummary[] {
  const db = readDatabase();
  const mine = db.workspaces
    .filter((w) => w.memberUserIds.includes(userId))
    .map((w) => buildWorkspaceSummary(w, db, userId));

  mine.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'household' ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  return mine;
}

export async function createHousehold(
  ownerUserId: string,
  input: { name: string; copyRulesFromWorkspaceId?: string },
): Promise<WorkspaceSummary> {
  const cleanName = (input.name || '').trim().slice(0, 60);
  if (cleanName.length < 2) {
    throw new StoreError('El nombre del hogar debe tener al menos 2 caracteres.', 400);
  }

  return withWriteLock((db) => {
    const owner = db.users.find((u) => u.id === ownerUserId && u.active);
    if (!owner) throw new StoreError('Usuario no encontrado.', 404);

    const now = new Date().toISOString();
    let baseCategories = structuredClone(DEFAULT_CATEGORIES);
    let baseGroups = structuredClone(DEFAULT_CATEGORY_GROUPS);
    let baseRules = structuredClone(DEFAULT_RULES);
    let baseSettings: AppSettings = {
      excludeTransfersFromSpending: true,
      currencySymbol: '€',
      theme: 'light',
    };

    if (input.copyRulesFromWorkspaceId) {
      const source = db.workspaces.find(
        (w) => w.id === input.copyRulesFromWorkspaceId && w.memberUserIds.includes(ownerUserId),
      );
      if (source) {
        baseCategories = structuredClone(source.categories);
        baseGroups = structuredClone(source.categoryGroups);
        baseRules = structuredClone(source.rules);
        baseSettings = structuredClone(source.settings);
      }
    }

    const ws: LedgerWorkspace = {
      id: `ws_hogar_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
      name: cleanName,
      type: 'household',
      ownerUserId: owner.id,
      memberUserIds: [owner.id],
      inviteCode: generateInviteCode(),
      createdAt: now,
      updatedAt: now,
      people: [
        {
          id: `person_${crypto.randomUUID().replace(/-/g, '').slice(0, 8)}`,
          name: owner.displayName,
          color: owner.color,
          userId: owner.id,
          createdAt: now,
        },
      ],
      categoryGroups: baseGroups,
      categories: baseCategories,
      imports: [],
      transactions: [],
      rules: baseRules,
      settings: baseSettings,
    };

    db.workspaces.push(ws);
    return buildWorkspaceSummary(ws, db, ownerUserId);
  });
}

export async function joinHouseholdByInviteCode(
  userId: string,
  inviteCode: string,
): Promise<WorkspaceSummary> {
  const cleanCode = (inviteCode || '').trim().toUpperCase();
  if (!cleanCode) {
    throw new StoreError('Debes introducir un código de invitación válido.', 400);
  }

  return withWriteLock((db) => {
    const user = db.users.find((u) => u.id === userId && u.active);
    if (!user) throw new StoreError('Usuario no encontrado.', 404);

    const ws = db.workspaces.find(
      (w) => w.type === 'household' && (w.inviteCode || '').toUpperCase() === cleanCode,
    );
    if (!ws) {
      throw new StoreError('No existe ningún hogar con ese código de invitación.', 404);
    }

    const now = new Date().toISOString();
    if (!ws.memberUserIds.includes(userId)) {
      ws.memberUserIds.push(userId);
    }
    ensureMemberPersonProfile(ws, user, now);
    ws.updatedAt = now;

    return buildWorkspaceSummary(ws, db, userId);
  });
}

export async function addHouseholdMemberByUsername(
  actorUserId: string,
  householdId: string,
  username: string,
): Promise<WorkspaceSummary> {
  const cleanUsername = (username || '').trim().toLowerCase();
  if (!cleanUsername) {
    throw new StoreError('Debes escribir el nombre de usuario a añadir.', 400);
  }

  return withWriteLock((db) => {
    const actor = db.users.find((u) => u.id === actorUserId && u.active);
    const ws = db.workspaces.find((w) => w.id === householdId && w.type === 'household');
    if (!ws) throw new StoreError('Hogar no encontrado.', 404);
    if (ws.ownerUserId !== actorUserId && actor?.role !== 'admin') {
      throw new StoreError('Solo el responsable del hogar o un administrador puede añadir miembros.', 403);
    }

    const target = db.users.find((u) => u.username.toLowerCase() === cleanUsername && u.active);
    if (!target) {
      throw new StoreError('No se encontró ningún usuario activo con ese nombre.', 404);
    }

    const now = new Date().toISOString();
    if (!ws.memberUserIds.includes(target.id)) {
      ws.memberUserIds.push(target.id);
    }
    ensureMemberPersonProfile(ws, target, now);
    ws.updatedAt = now;

    return buildWorkspaceSummary(ws, db, actorUserId);
  });
}

export async function removeHouseholdMember(
  actorUserId: string,
  householdId: string,
  targetUserId: string,
): Promise<{ removed: boolean; workspace?: WorkspaceSummary }> {
  return withWriteLock((db) => {
    const actor = db.users.find((u) => u.id === actorUserId && u.active);
    const ws = db.workspaces.find((w) => w.id === householdId && w.type === 'household');
    if (!ws) throw new StoreError('Hogar no encontrado.', 404);

    const isSelfLeave = actorUserId === targetUserId;
    const isOwnerOrAdmin = ws.ownerUserId === actorUserId || actor?.role === 'admin';
    if (!isSelfLeave && !isOwnerOrAdmin) {
      throw new StoreError('No tienes permisos para quitar miembros de este hogar.', 403);
    }
    if (!ws.memberUserIds.includes(targetUserId)) {
      return { removed: false, workspace: buildWorkspaceSummary(ws, db, actorUserId) };
    }
    if (ws.memberUserIds.length <= 1) {
      throw new StoreError('No puedes quitar al único miembro del hogar. Si quieres, elimínalo.', 400);
    }

    ws.memberUserIds = ws.memberUserIds.filter((id) => id !== targetUserId);
    if (ws.ownerUserId === targetUserId) {
      ws.ownerUserId = ws.memberUserIds[0];
    }
    ws.updatedAt = new Date().toISOString();

    return {
      removed: true,
      workspace: ws.memberUserIds.includes(actorUserId)
        ? buildWorkspaceSummary(ws, db, actorUserId)
        : undefined,
    };
  });
}

export async function updateHousehold(
  actorUserId: string,
  householdId: string,
  patch: { name?: string; regenerateInviteCode?: boolean },
): Promise<WorkspaceSummary> {
  return withWriteLock((db) => {
    const actor = db.users.find((u) => u.id === actorUserId && u.active);
    const ws = db.workspaces.find((w) => w.id === householdId && w.type === 'household');
    if (!ws) throw new StoreError('Hogar no encontrado.', 404);
    if (ws.ownerUserId !== actorUserId && actor?.role !== 'admin') {
      throw new StoreError('Solo el responsable del hogar o un administrador puede editarlo.', 403);
    }

    if (typeof patch.name === 'string' && patch.name.trim().length >= 2) {
      ws.name = patch.name.trim().slice(0, 60);
    }
    if (patch.regenerateInviteCode) {
      ws.inviteCode = generateInviteCode();
    }
    ws.updatedAt = new Date().toISOString();

    return buildWorkspaceSummary(ws, db, actorUserId);
  });
}

export async function deleteHousehold(actorUserId: string, householdId: string): Promise<void> {
  return withWriteLock((db) => {
    const actor = db.users.find((u) => u.id === actorUserId && u.active);
    const idx = db.workspaces.findIndex((w) => w.id === householdId && w.type === 'household');
    if (idx === -1) throw new StoreError('Hogar no encontrado.', 404);
    const ws = db.workspaces[idx];
    if (ws.ownerUserId !== actorUserId && actor?.role !== 'admin') {
      throw new StoreError('Solo el responsable del hogar o un administrador puede eliminarlo.', 403);
    }
    db.workspaces.splice(idx, 1);
  });
}

// ---------------- WORKSPACE-SCOPED LEDGER OPERATIONS ----------------

export function readWorkspaceState(
  userId: string,
  requestedWorkspaceId?: string,
): {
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
} {
  const db = readDatabase();
  const ws = resolveUserWorkspace(db, userId, requestedWorkspaceId);
  return {
    workspace: buildWorkspaceSummary(ws, db, userId),
    workspaces: listUserWorkspaces(userId),
    people: ws.people,
    categoryGroups: ws.categoryGroups,
    categories: ws.categories,
    imports: ws.imports,
    transactions: ws.transactions,
    rules: ws.rules,
    settings: ws.settings,
    storagePath: getStorageRelativePath(),
  };
}

export function isValidCategoryInWorkspace(
  userId: string,
  workspaceId: string | undefined,
  value: unknown,
): value is ExpenseCategory {
  if (typeof value !== 'string' || !value.trim()) return false;
  const db = readDatabase();
  const ws = resolveUserWorkspace(db, userId, workspaceId);
  return ws.categories.some((c) => c.name === value);
}

function normalizeKind(kind: unknown, fallback: CategoryKind = 'expense'): CategoryKind {
  return kind === 'income' || kind === 'transfer' || kind === 'expense' ? kind : fallback;
}

export async function createCategoryGroup(
  userId: string,
  workspaceId: string | undefined,
  input: { name: string; color?: string; kind?: CategoryKind },
): Promise<CategoryGroup> {
  const cleanName = input.name.trim().slice(0, 60);
  if (!cleanName) throw new StoreError('El nombre del bloque padre es obligatorio.');

  return withWorkspaceLock(userId, workspaceId, (ws) => {
    const norm = normalizeTextForMatch(cleanName);
    if (ws.categoryGroups.some((g) => normalizeTextForMatch(g.name) === norm)) {
      throw new StoreError('Ya existe un bloque con ese nombre.');
    }
    const color =
      input.color && HEX_COLOR_RX.test(input.color.trim())
        ? input.color.trim()
        : CATEGORY_COLOR_PALETTE[ws.categoryGroups.length % CATEGORY_COLOR_PALETTE.length];
    const group: CategoryGroup = {
      id: `grp_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
      name: cleanName,
      color,
      kind: normalizeKind(input.kind, 'expense'),
      isSystem: false,
    };
    const othersIdx = ws.categoryGroups.findIndex((g) => g.id === 'grp_otros');
    if (othersIdx >= 0) {
      ws.categoryGroups.splice(othersIdx, 0, group);
    } else {
      ws.categoryGroups.push(group);
    }
    return group;
  });
}

export async function updateCategoryGroup(
  userId: string,
  workspaceId: string | undefined,
  id: string,
  patch: { name?: string; color?: string; kind?: CategoryKind },
): Promise<CategoryGroup | null> {
  return withWorkspaceLock(userId, workspaceId, (ws) => {
    const group = ws.categoryGroups.find((g) => g.id === id);
    if (!group) return null;

    if (typeof patch.name === 'string' && patch.name.trim()) {
      const nextName = patch.name.trim().slice(0, 60);
      const norm = normalizeTextForMatch(nextName);
      if (ws.categoryGroups.some((g) => g.id !== id && normalizeTextForMatch(g.name) === norm)) {
        throw new StoreError('Ya existe otro bloque con ese nombre.');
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
  userId: string,
  workspaceId: string | undefined,
  id: string,
  moveToGroupId?: string,
): Promise<{ ok: boolean; movedCategories: number }> {
  if (id === 'grp_otros') {
    throw new StoreError('No se puede eliminar el bloque «Otros gastos».');
  }
  return withWorkspaceLock(userId, workspaceId, (ws) => {
    const idx = ws.categoryGroups.findIndex((g) => g.id === id);
    if (idx === -1) return { ok: false, movedCategories: 0 };

    const targetGroup =
      ws.categoryGroups.find((g) => g.id === moveToGroupId && g.id !== id) ||
      ws.categoryGroups.find((g) => g.id === 'grp_otros') ||
      ws.categoryGroups.find((g) => g.id !== id);

    if (!targetGroup) {
      throw new StoreError('Debe existir al menos un bloque de categorías.');
    }

    let movedCategories = 0;
    for (const cat of ws.categories) {
      if (cat.groupId === id) {
        cat.groupId = targetGroup.id;
        movedCategories += 1;
      }
    }
    ws.categoryGroups.splice(idx, 1);
    return { ok: true, movedCategories };
  });
}

export async function createCategory(
  userId: string,
  workspaceId: string | undefined,
  input: { name: string; groupId: string; color?: string; kind?: CategoryKind },
): Promise<CategoryItem> {
  const cleanName = input.name.trim().slice(0, 70);
  if (!cleanName) throw new StoreError('El nombre de la categoría es obligatorio.');

  return withWorkspaceLock(userId, workspaceId, (ws) => {
    const group = ws.categoryGroups.find((g) => g.id === input.groupId);
    if (!group) throw new StoreError('El bloque padre seleccionado no existe.');

    const norm = normalizeTextForMatch(cleanName);
    if (ws.categories.some((c) => normalizeTextForMatch(c.name) === norm)) {
      throw new StoreError('Ya existe una categoría con ese nombre.');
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
    ws.categories.push(item);
    return item;
  });
}

export async function updateCategory(
  userId: string,
  workspaceId: string | undefined,
  id: string,
  patch: { name?: string; groupId?: string; color?: string; kind?: CategoryKind },
): Promise<{ category: CategoryItem | null; updatedTransactions: number; updatedRules: number }> {
  return withWorkspaceLock(userId, workspaceId, (ws) => {
    const cat = ws.categories.find((c) => c.id === id);
    if (!cat) return { category: null, updatedTransactions: 0, updatedRules: 0 };

    const oldName = cat.name;
    let updatedTransactions = 0;
    let updatedRules = 0;

    if (typeof patch.name === 'string' && patch.name.trim()) {
      const nextName = patch.name.trim().slice(0, 70);
      if (oldName === FALLBACK_EXPENSE_CATEGORY && nextName !== FALLBACK_EXPENSE_CATEGORY) {
        throw new StoreError('La categoría «Otros gastos» no se puede renombrar.');
      }
      const norm = normalizeTextForMatch(nextName);
      if (ws.categories.some((c) => c.id !== id && normalizeTextForMatch(c.name) === norm)) {
        throw new StoreError('Ya existe otra categoría con ese nombre.');
      }
      if (nextName !== oldName) {
        cat.name = nextName;
        const now = new Date().toISOString();
        for (const tx of ws.transactions) {
          if (tx.category === oldName) {
            tx.category = nextName;
            tx.updatedAt = now;
            updatedTransactions += 1;
          }
        }
        for (const rule of ws.rules) {
          if (rule.category === oldName) {
            rule.category = nextName;
            rule.updatedAt = now;
            updatedRules += 1;
          }
        }
      }
    }

    if (typeof patch.groupId === 'string' && ws.categoryGroups.some((g) => g.id === patch.groupId)) {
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
  userId: string,
  workspaceId: string | undefined,
  id: string,
  replacementCategory?: string,
): Promise<{ ok: boolean; reassignedTransactions: number; reassignedRules: number }> {
  return withWorkspaceLock(userId, workspaceId, (ws) => {
    const idx = ws.categories.findIndex((c) => c.id === id);
    if (idx === -1) return { ok: false, reassignedTransactions: 0, reassignedRules: 0 };

    const target = ws.categories[idx];
    if (target.name === FALLBACK_EXPENSE_CATEGORY) {
      throw new StoreError('No se puede eliminar la categoría comodín «Otros gastos».');
    }

    const fallback =
      replacementCategory &&
      replacementCategory !== target.name &&
      ws.categories.some((c) => c.name === replacementCategory)
        ? replacementCategory
        : FALLBACK_EXPENSE_CATEGORY;

    const now = new Date().toISOString();
    let reassignedTransactions = 0;
    let reassignedRules = 0;

    for (const tx of ws.transactions) {
      if (tx.category === target.name) {
        tx.category = fallback;
        tx.updatedAt = now;
        reassignedTransactions += 1;
      }
    }
    for (const rule of ws.rules) {
      if (rule.category === target.name) {
        rule.category = fallback;
        rule.updatedAt = now;
        reassignedRules += 1;
      }
    }

    ws.categories.splice(idx, 1);
    return { ok: true, reassignedTransactions, reassignedRules };
  });
}

export async function resetDefaultCategories(
  userId: string,
  workspaceId: string | undefined,
): Promise<{ categoryGroups: CategoryGroup[]; categories: CategoryItem[] }> {
  return withWorkspaceLock(userId, workspaceId, (ws) => {
    const existingGroupIds = new Set(ws.categoryGroups.map((g) => g.id));
    for (const g of DEFAULT_CATEGORY_GROUPS) {
      if (!existingGroupIds.has(g.id)) {
        ws.categoryGroups.push(structuredClone(g));
      }
    }
    const existingCatNames = new Set(ws.categories.map((c) => normalizeTextForMatch(c.name)));
    for (const c of DEFAULT_CATEGORIES) {
      if (!existingCatNames.has(normalizeTextForMatch(c.name))) {
        ws.categories.push(structuredClone(c));
      }
    }
    return { categoryGroups: ws.categoryGroups, categories: ws.categories };
  });
}

export async function updatePerson(
  userId: string,
  workspaceId: string | undefined,
  id: string,
  patch: { name?: string; color?: string },
): Promise<PersonProfile | null> {
  return withWorkspaceLock(userId, workspaceId, (ws) => {
    const person = ws.people.find((p) => p.id === id);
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

export async function createPerson(
  userId: string,
  workspaceId: string | undefined,
  input: { name: string; color?: string },
): Promise<PersonProfile> {
  return withWorkspaceLock(userId, workspaceId, (ws) => {
    const person: PersonProfile = {
      id: `person_${crypto.randomUUID().replace(/-/g, '').slice(0, 8)}`,
      name: input.name.trim().slice(0, 60) || `Persona ${ws.people.length + 1}`,
      color:
        input.color && HEX_COLOR_RX.test(input.color.trim())
          ? input.color.trim()
          : PERSON_PALETTE[ws.people.length % PERSON_PALETTE.length],
      createdAt: new Date().toISOString(),
    };
    ws.people.push(person);
    return person;
  });
}

export async function importBankRows(
  userId: string,
  workspaceId: string | undefined,
  params: { fileName: string; bankName: string; personId?: string; rows: ParsedCsvRow[] },
): Promise<{
  importRecord: BankImport;
  addedCount: number;
  skippedDuplicates: number;
  addedTransactions: Transaction[];
}> {
  const fileName = params.fileName.trim().slice(0, 180) || 'extracto.csv';
  const bankName = params.bankName.trim().slice(0, 80) || 'Banco';

  return withWorkspaceLock(userId, workspaceId, (ws) => {
    const now = new Date().toISOString();
    const importId = `imp_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const validPerson = ws.people.find((p) => p.id === params.personId) || ws.people[0];
    const personId = validPerson.id;

    const existingFingerprints = new Set(ws.transactions.map((t) => t.fingerprint));
    const addedTransactions: Transaction[] = [];
    let skippedDuplicates = 0;

    let minDate = '';
    let maxDate = '';

    for (const row of params.rows) {
      if (!row || typeof row.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)) continue;
      if (typeof row.amount !== 'number' || !Number.isFinite(row.amount)) continue;
      const rawDescription = String(row.rawDescription || '').trim().slice(0, 400);
      if (!rawDescription) continue;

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

      const classified = classifyMovement(rawDescription, row.amount, ws.rules);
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
      ws.imports.unshift(importRecord);
      ws.transactions.push(...addedTransactions);
      ws.transactions.sort((a, b) => b.date.localeCompare(a.date));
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
  userId: string,
  workspaceId: string | undefined,
  importId: string,
  personId: string,
): Promise<{ importRecord: BankImport | null; updatedTransactions: number }> {
  return withWorkspaceLock(userId, workspaceId, (ws) => {
    if (!ws.people.some((p) => p.id === personId)) {
      return { importRecord: null, updatedTransactions: 0 };
    }
    const imp = ws.imports.find((i) => i.id === importId);
    if (!imp) return { importRecord: null, updatedTransactions: 0 };

    imp.personId = personId;
    let updatedTransactions = 0;
    const now = new Date().toISOString();
    for (const tx of ws.transactions) {
      if (tx.importId === importId) {
        tx.personId = personId;
        tx.updatedAt = now;
        updatedTransactions += 1;
      }
    }
    return { importRecord: imp, updatedTransactions };
  });
}

export async function deleteImportBatch(
  userId: string,
  workspaceId: string | undefined,
  importId: string,
): Promise<{ removedTransactions: number }> {
  return withWorkspaceLock(userId, workspaceId, (ws) => {
    const before = ws.transactions.length;
    ws.imports = ws.imports.filter((imp) => imp.id !== importId);
    ws.transactions = ws.transactions.filter((tx) => tx.importId !== importId);
    return { removedTransactions: before - ws.transactions.length };
  });
}

export async function updateTransaction(
  userId: string,
  workspaceId: string | undefined,
  id: string,
  patch: {
    category?: ExpenseCategory;
    merchant?: string;
    isRecurring?: boolean;
    personId?: string;
  },
): Promise<Transaction | null> {
  return withWorkspaceLock(userId, workspaceId, (ws) => {
    const tx = ws.transactions.find((item) => item.id === id);
    if (!tx) return null;

    if (patch.category && ws.categories.some((c) => c.name === patch.category)) {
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
    if (typeof patch.personId === 'string' && ws.people.some((p) => p.id === patch.personId)) {
      tx.personId = patch.personId;
    }
    tx.updatedAt = new Date().toISOString();
    return tx;
  });
}

export async function reclassifyAllTransactions(
  userId: string,
  workspaceId: string | undefined,
  preserveManual: boolean,
): Promise<{ updatedCount: number }> {
  return withWorkspaceLock(userId, workspaceId, (ws) => {
    const now = new Date().toISOString();
    let updatedCount = 0;

    for (const tx of ws.transactions) {
      if (preserveManual && tx.classificationSource === 'manual') continue;
      const next = classifyMovement(tx.rawDescription, tx.amount, ws.rules);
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

export async function createRule(
  userId: string,
  workspaceId: string | undefined,
  input: {
    name: string;
    keywords: string[];
    matchType: RuleMatchType;
    appliesTo: RuleAppliesTo;
    category: ExpenseCategory;
    cleanMerchant?: string;
    isRecurring?: boolean;
    priority?: number;
    applyToExisting?: boolean;
  },
): Promise<{ rule: ClassificationRule; reclassifiedCount: number }> {
  return withWorkspaceLock(userId, workspaceId, (ws) => {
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

    ws.rules.unshift(rule);

    let reclassifiedCount = 0;
    if (input.applyToExisting !== false) {
      for (const tx of ws.transactions) {
        if (tx.classificationSource === 'manual') continue;
        const next = classifyMovement(tx.rawDescription, tx.amount, ws.rules);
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
  userId: string,
  workspaceId: string | undefined,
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
  return withWorkspaceLock(userId, workspaceId, (ws) => {
    const rule = ws.rules.find((r) => r.id === id);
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
    if (patch.category && ws.categories.some((c) => c.name === patch.category)) {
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

export async function deleteRule(
  userId: string,
  workspaceId: string | undefined,
  id: string,
): Promise<boolean> {
  return withWorkspaceLock(userId, workspaceId, (ws) => {
    const before = ws.rules.length;
    ws.rules = ws.rules.filter((r) => r.id !== id);
    return ws.rules.length < before;
  });
}

export async function resetDefaultRules(
  userId: string,
  workspaceId: string | undefined,
): Promise<ClassificationRule[]> {
  return withWorkspaceLock(userId, workspaceId, (ws) => {
    const customRules = ws.rules.filter((r) => !r.isSystem);
    ws.rules = [...customRules, ...structuredClone(DEFAULT_RULES)];
    return ws.rules;
  });
}

export async function updateSettings(
  userId: string,
  workspaceId: string | undefined,
  patch: Partial<AppSettings>,
): Promise<AppSettings> {
  return withWorkspaceLock(userId, workspaceId, (ws) => {
    if (typeof patch.excludeTransfersFromSpending === 'boolean') {
      ws.settings.excludeTransfersFromSpending = patch.excludeTransfersFromSpending;
    }
    if (typeof patch.currencySymbol === 'string' && patch.currencySymbol.trim().length > 0) {
      ws.settings.currencySymbol = patch.currencySymbol.trim().slice(0, 4);
    }
    if (patch.theme === 'light' || patch.theme === 'dark' || patch.theme === 'system') {
      ws.settings.theme = patch.theme;
    }
    return ws.settings;
  });
}

export async function clearImportedData(
  userId: string,
  workspaceId: string | undefined,
): Promise<void> {
  return withWorkspaceLock(userId, workspaceId, (ws) => {
    ws.imports = [];
    ws.transactions = [];
  });
}

export function getStorageRelativePath(): string {
  return path.relative(process.cwd(), DB_PATH);
}
