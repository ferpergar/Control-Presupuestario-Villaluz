import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { PublicUser } from './src/shared/types.ts';
import {
  checkLoginRateLimit,
  clearLoginRateLimit,
  createSession,
  extractBearerToken,
  resolveSessionUserId,
  revokeSession,
  toPublicUser,
} from './server/auth.ts';
import {
  StoreError,
  addHouseholdMemberByUsername,
  authenticateUser,
  bootstrapAdminPassword,
  changeOwnPassword,
  clearImportedData,
  createCategory,
  createCategoryGroup,
  createHousehold,
  createPerson,
  createRule,
  createUserAdmin,
  deleteCategory,
  deleteCategoryGroup,
  deleteHousehold,
  deleteImportBatch,
  deleteRule,
  deleteUserAdmin,
  getAuthStatus,
  getStorageRelativePath,
  getUserById,
  importBankRows,
  isValidCategoryInWorkspace,
  joinHouseholdByInviteCode,
  listAllUsersAdmin,
  listUserWorkspaces,
  readWorkspaceState,
  reassignImportPerson,
  reclassifyAllTransactions,
  removeHouseholdMember,
  resetDefaultCategories,
  resetDefaultRules,
  resetUserPasswordAdmin,
  updateCategory,
  updateCategoryGroup,
  updateHousehold,
  updatePerson,
  updateRule,
  updateSettings,
  updateTransaction,
  updateUserAdmin,
} from './server/store.ts';

interface AuthenticatedRequest extends Request {
  authUser?: PublicUser;
  authToken?: string;
}

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

function getRequestedWorkspaceId(req: Request): string | undefined {
  const fromHeader = req.headers['x-workspace-id'];
  if (typeof fromHeader === 'string' && fromHeader.trim()) {
    return fromHeader.trim();
  }
  if (typeof req.query.workspaceId === 'string' && req.query.workspaceId.trim()) {
    return req.query.workspaceId.trim();
  }
  return undefined;
}

function sendError(res: Response, err: unknown, fallbackMessage: string): void {
  if (err instanceof StoreError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  res.status(500).json({ error: err instanceof Error ? err.message : fallbackMessage });
}

function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req.headers.authorization);
  const userId = resolveSessionUserId(token);
  if (!token || !userId) {
    res.status(401).json({ error: 'Sesión no iniciada o caducada.' });
    return;
  }
  const user = getUserById(userId);
  if (!user || !user.active) {
    revokeSession(token);
    res.status(401).json({ error: 'Tu sesión ha sido cerrada o tu cuenta está desactivada.' });
    return;
  }
  req.authUser = toPublicUser(user);
  req.authToken = token;
  next();
}

function requirePasswordUpdated(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (req.authUser?.mustChangePassword) {
    res.status(403).json({
      error: 'Debes cambiar tu contraseña temporal antes de continuar.',
      code: 'MUST_CHANGE_PASSWORD',
    });
    return;
  }
  next();
}

function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (req.authUser?.role !== 'admin') {
    res.status(403).json({ error: 'Acceso restringido a administradores.' });
    return;
  }
  next();
}

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  app.use(express.json({ limit: '10mb' }));

  // Public health endpoint (Docker healthcheck)
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      mode: 'self-hosted',
      storagePath: getStorageRelativePath(),
    });
  });

  // ---------------- AUTH ROUTES ----------------

  app.get('/api/auth/status', (_req, res) => {
    try {
      res.json(getAuthStatus());
    } catch (err) {
      sendError(res, err, 'Error al consultar el estado de acceso.');
    }
  });

  app.post('/api/auth/bootstrap-admin', async (req, res) => {
    const ip = getClientIp(req);
    if (!checkLoginRateLimit(`bootstrap:${ip}`)) {
      res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos.' });
      return;
    }
    try {
      const { newPassword } = req.body ?? {};
      if (typeof newPassword !== 'string') {
        res.status(400).json({ error: 'Debes introducir una contraseña válida.' });
        return;
      }
      const user = await bootstrapAdminPassword(newPassword);
      clearLoginRateLimit(`bootstrap:${ip}`);
      const session = createSession(user.id);
      const workspaces = listUserWorkspaces(user.id);
      res.status(201).json({
        token: session.token,
        expiresAt: session.expiresAt,
        user,
        workspaces,
      });
    } catch (err) {
      sendError(res, err, 'No se pudo activar la cuenta administradora.');
    }
  });

  app.post('/api/auth/login', async (req, res) => {
    const ip = getClientIp(req);
    if (!checkLoginRateLimit(`login:${ip}`)) {
      res.status(429).json({ error: 'Demasiados intentos fallidos. Espera unos minutos.' });
      return;
    }
    try {
      const { username, password } = req.body ?? {};
      if (typeof username !== 'string' || typeof password !== 'string') {
        res.status(400).json({ error: 'Debes introducir usuario y contraseña.' });
        return;
      }
      const user = await authenticateUser(username, password);
      clearLoginRateLimit(`login:${ip}`);
      const session = createSession(user.id);
      const workspaces = user.mustChangePassword ? [] : listUserWorkspaces(user.id);
      res.json({
        token: session.token,
        expiresAt: session.expiresAt,
        user,
        workspaces,
      });
    } catch (err) {
      sendError(res, err, 'Usuario o contraseña incorrectos.');
    }
  });

  app.post('/api/auth/logout', requireAuth, (req: AuthenticatedRequest, res) => {
    revokeSession(req.authToken);
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const workspaces = user.mustChangePassword ? [] : listUserWorkspaces(user.id);
    res.json({ user, workspaces });
  });

  app.post('/api/auth/change-password', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { currentPassword, newPassword } = req.body ?? {};
      if (typeof newPassword !== 'string') {
        res.status(400).json({ error: 'Debes escribir una nueva contraseña.' });
        return;
      }
      const updatedUser = await changeOwnPassword(
        req.authUser!.id,
        typeof currentPassword === 'string' ? currentPassword : undefined,
        newPassword,
        req.authToken,
      );
      const workspaces = listUserWorkspaces(updatedUser.id);
      res.json({ user: updatedUser, workspaces });
    } catch (err) {
      sendError(res, err, 'No se pudo cambiar la contraseña.');
    }
  });

  // ---------------- HOUSEHOLDS ("HOGARES") ROUTES ----------------

  app.get('/api/households', requireAuth, requirePasswordUpdated, (req: AuthenticatedRequest, res) => {
    try {
      res.json({ workspaces: listUserWorkspaces(req.authUser!.id) });
    } catch (err) {
      sendError(res, err, 'Error al cargar tus hogares.');
    }
  });

  app.post('/api/households', requireAuth, requirePasswordUpdated, async (req: AuthenticatedRequest, res) => {
    try {
      const { name, copyRulesFromWorkspaceId } = req.body ?? {};
      if (typeof name !== 'string' || !name.trim()) {
        res.status(400).json({ error: 'El nombre del hogar es obligatorio.' });
        return;
      }
      const workspace = await createHousehold(req.authUser!.id, {
        name,
        copyRulesFromWorkspaceId:
          typeof copyRulesFromWorkspaceId === 'string' ? copyRulesFromWorkspaceId : undefined,
      });
      res.status(201).json({ workspace, workspaces: listUserWorkspaces(req.authUser!.id) });
    } catch (err) {
      sendError(res, err, 'No se pudo crear el hogar.');
    }
  });

  app.post('/api/households/join', requireAuth, requirePasswordUpdated, async (req: AuthenticatedRequest, res) => {
    const ip = getClientIp(req);
    if (!checkLoginRateLimit(`join:${ip}`)) {
      res.status(429).json({ error: 'Demasiados intentos con códigos de invitación. Espera unos minutos.' });
      return;
    }
    try {
      const { inviteCode } = req.body ?? {};
      if (typeof inviteCode !== 'string' || !inviteCode.trim()) {
        res.status(400).json({ error: 'Debes indicar el código de invitación del hogar.' });
        return;
      }
      const workspace = await joinHouseholdByInviteCode(req.authUser!.id, inviteCode);
      clearLoginRateLimit(`join:${ip}`);
      res.json({ workspace, workspaces: listUserWorkspaces(req.authUser!.id) });
    } catch (err) {
      sendError(res, err, 'No se pudo unir al hogar.');
    }
  });

  app.patch('/api/households/:id', requireAuth, requirePasswordUpdated, async (req: AuthenticatedRequest, res) => {
    try {
      const { name, regenerateInviteCode } = req.body ?? {};
      const workspace = await updateHousehold(req.authUser!.id, String(req.params.id), {
        name: typeof name === 'string' ? name : undefined,
        regenerateInviteCode: Boolean(regenerateInviteCode),
      });
      res.json({ workspace, workspaces: listUserWorkspaces(req.authUser!.id) });
    } catch (err) {
      sendError(res, err, 'No se pudo actualizar el hogar.');
    }
  });

  app.post(
    '/api/households/:id/members',
    requireAuth,
    requirePasswordUpdated,
    async (req: AuthenticatedRequest, res) => {
      try {
        const { username } = req.body ?? {};
        if (typeof username !== 'string' || !username.trim()) {
          res.status(400).json({ error: 'Debes escribir el nombre de usuario.' });
          return;
        }
        const workspace = await addHouseholdMemberByUsername(
          req.authUser!.id,
          String(req.params.id),
          username,
        );
        res.status(201).json({ workspace, workspaces: listUserWorkspaces(req.authUser!.id) });
      } catch (err) {
        sendError(res, err, 'No se pudo añadir el miembro al hogar.');
      }
    },
  );

  app.delete(
    '/api/households/:id/members/:userId',
    requireAuth,
    requirePasswordUpdated,
    async (req: AuthenticatedRequest, res) => {
      try {
        const result = await removeHouseholdMember(
          req.authUser!.id,
          String(req.params.id),
          String(req.params.userId),
        );
        res.json({ ...result, workspaces: listUserWorkspaces(req.authUser!.id) });
      } catch (err) {
        sendError(res, err, 'No se pudo quitar al miembro del hogar.');
      }
    },
  );

  app.delete('/api/households/:id', requireAuth, requirePasswordUpdated, async (req: AuthenticatedRequest, res) => {
    try {
      await deleteHousehold(req.authUser!.id, String(req.params.id));
      res.json({ ok: true, workspaces: listUserWorkspaces(req.authUser!.id) });
    } catch (err) {
      sendError(res, err, 'No se pudo eliminar el hogar.');
    }
  });

  // ---------------- ADMIN USER & PASSWORD MANAGEMENT ROUTES ----------------

  app.get(
    '/api/admin/users',
    requireAuth,
    requirePasswordUpdated,
    requireAdmin,
    (_req: AuthenticatedRequest, res) => {
      try {
        res.json({ users: listAllUsersAdmin() });
      } catch (err) {
        sendError(res, err, 'Error al cargar los usuarios.');
      }
    },
  );

  app.post(
    '/api/admin/users',
    requireAuth,
    requirePasswordUpdated,
    requireAdmin,
    async (req: AuthenticatedRequest, res) => {
      try {
        const { username, displayName, role, temporaryPassword, color, addToHouseholdId } = req.body ?? {};
        if (typeof username !== 'string' || !username.trim()) {
          res.status(400).json({ error: 'El nombre de usuario es obligatorio.' });
          return;
        }
        const result = await createUserAdmin({
          username,
          displayName: typeof displayName === 'string' ? displayName : undefined,
          role: role === 'admin' ? 'admin' : 'user',
          temporaryPassword: typeof temporaryPassword === 'string' ? temporaryPassword : undefined,
          color: typeof color === 'string' ? color : undefined,
          addToHouseholdId: typeof addToHouseholdId === 'string' ? addToHouseholdId : undefined,
        });
        res.status(201).json(result);
      } catch (err) {
        sendError(res, err, 'No se pudo crear la cuenta.');
      }
    },
  );

  app.patch(
    '/api/admin/users/:id',
    requireAuth,
    requirePasswordUpdated,
    requireAdmin,
    async (req: AuthenticatedRequest, res) => {
      try {
        const { displayName, role, active, color } = req.body ?? {};
        const user = await updateUserAdmin(req.authUser!.id, String(req.params.id), {
          displayName: typeof displayName === 'string' ? displayName : undefined,
          role: role === 'admin' || role === 'user' ? role : undefined,
          active: typeof active === 'boolean' ? active : undefined,
          color: typeof color === 'string' ? color : undefined,
        });
        res.json({ user });
      } catch (err) {
        sendError(res, err, 'No se pudo actualizar la cuenta.');
      }
    },
  );

  app.post(
    '/api/admin/users/:id/reset-password',
    requireAuth,
    requirePasswordUpdated,
    requireAdmin,
    async (req: AuthenticatedRequest, res) => {
      try {
        const { temporaryPassword } = req.body ?? {};
        const result = await resetUserPasswordAdmin(
          String(req.params.id),
          typeof temporaryPassword === 'string' ? temporaryPassword : undefined,
        );
        res.json(result);
      } catch (err) {
        sendError(res, err, 'No se pudo restablecer la contraseña.');
      }
    },
  );

  app.delete(
    '/api/admin/users/:id',
    requireAuth,
    requirePasswordUpdated,
    requireAdmin,
    async (req: AuthenticatedRequest, res) => {
      try {
        await deleteUserAdmin(req.authUser!.id, String(req.params.id));
        res.json({ ok: true });
      } catch (err) {
        sendError(res, err, 'No se pudo eliminar el usuario.');
      }
    },
  );

  // ---------------- WORKSPACE-SCOPED LEDGER ROUTES ----------------

  app.get('/api/state', requireAuth, requirePasswordUpdated, (req: AuthenticatedRequest, res) => {
    try {
      const state = readWorkspaceState(req.authUser!.id, getRequestedWorkspaceId(req));
      res.json(state);
    } catch (err) {
      sendError(res, err, 'Error al cargar los datos del espacio.');
    }
  });

  // Category Groups
  app.post(
    '/api/category-groups',
    requireAuth,
    requirePasswordUpdated,
    async (req: AuthenticatedRequest, res) => {
      try {
        const { name, color, kind } = req.body ?? {};
        if (typeof name !== 'string' || !name.trim()) {
          res.status(400).json({ error: 'El nombre del bloque padre es obligatorio.' });
          return;
        }
        const group = await createCategoryGroup(req.authUser!.id, getRequestedWorkspaceId(req), {
          name,
          color,
          kind,
        });
        res.status(201).json({ group });
      } catch (err) {
        sendError(res, err, 'Error al crear el bloque.');
      }
    },
  );

  app.patch(
    '/api/category-groups/:id',
    requireAuth,
    requirePasswordUpdated,
    async (req: AuthenticatedRequest, res) => {
      try {
        const { name, color, kind } = req.body ?? {};
        const group = await updateCategoryGroup(
          req.authUser!.id,
          getRequestedWorkspaceId(req),
          String(req.params.id),
          { name, color, kind },
        );
        if (!group) {
          res.status(404).json({ error: 'Bloque no encontrado.' });
          return;
        }
        res.json({ group });
      } catch (err) {
        sendError(res, err, 'Error al actualizar el bloque.');
      }
    },
  );

  app.delete(
    '/api/category-groups/:id',
    requireAuth,
    requirePasswordUpdated,
    async (req: AuthenticatedRequest, res) => {
      try {
        const moveToGroupId =
          typeof req.body?.moveToGroupId === 'string' ? req.body.moveToGroupId : undefined;
        const result = await deleteCategoryGroup(
          req.authUser!.id,
          getRequestedWorkspaceId(req),
          String(req.params.id),
          moveToGroupId,
        );
        if (!result.ok) {
          res.status(404).json({ error: 'Bloque no encontrado.' });
          return;
        }
        res.json(result);
      } catch (err) {
        sendError(res, err, 'Error al eliminar el bloque.');
      }
    },
  );

  // Categories
  app.post(
    '/api/categories',
    requireAuth,
    requirePasswordUpdated,
    async (req: AuthenticatedRequest, res) => {
      try {
        const { name, groupId, color, kind } = req.body ?? {};
        if (typeof name !== 'string' || !name.trim()) {
          res.status(400).json({ error: 'El nombre de la categoría es obligatorio.' });
          return;
        }
        if (typeof groupId !== 'string' || !groupId) {
          res.status(400).json({ error: 'Debes indicar un bloque padre.' });
          return;
        }
        const category = await createCategory(req.authUser!.id, getRequestedWorkspaceId(req), {
          name,
          groupId,
          color,
          kind,
        });
        res.status(201).json({ category });
      } catch (err) {
        sendError(res, err, 'Error al crear la categoría.');
      }
    },
  );

  app.patch(
    '/api/categories/:id',
    requireAuth,
    requirePasswordUpdated,
    async (req: AuthenticatedRequest, res) => {
      try {
        const { name, groupId, color, kind } = req.body ?? {};
        const result = await updateCategory(
          req.authUser!.id,
          getRequestedWorkspaceId(req),
          String(req.params.id),
          { name, groupId, color, kind },
        );
        if (!result.category) {
          res.status(404).json({ error: 'Categoría no encontrada.' });
          return;
        }
        res.json(result);
      } catch (err) {
        sendError(res, err, 'Error al actualizar la categoría.');
      }
    },
  );

  app.delete(
    '/api/categories/:id',
    requireAuth,
    requirePasswordUpdated,
    async (req: AuthenticatedRequest, res) => {
      try {
        const replacementCategory =
          typeof req.body?.replacementCategory === 'string'
            ? req.body.replacementCategory
            : undefined;
        const result = await deleteCategory(
          req.authUser!.id,
          getRequestedWorkspaceId(req),
          String(req.params.id),
          replacementCategory,
        );
        if (!result.ok) {
          res.status(404).json({ error: 'Categoría no encontrada.' });
          return;
        }
        res.json(result);
      } catch (err) {
        sendError(res, err, 'Error al eliminar la categoría.');
      }
    },
  );

  app.post(
    '/api/categories/reset',
    requireAuth,
    requirePasswordUpdated,
    async (req: AuthenticatedRequest, res) => {
      try {
        const result = await resetDefaultCategories(req.authUser!.id, getRequestedWorkspaceId(req));
        res.json(result);
      } catch (err) {
        sendError(res, err, 'Error al restablecer categorías.');
      }
    },
  );

  // People (titulares within active workspace)
  app.post('/api/people', requireAuth, requirePasswordUpdated, async (req: AuthenticatedRequest, res) => {
    try {
      const { name, color } = req.body ?? {};
      if (typeof name !== 'string' || !name.trim()) {
        res.status(400).json({ error: 'El nombre de la persona es obligatorio.' });
        return;
      }
      const person = await createPerson(req.authUser!.id, getRequestedWorkspaceId(req), {
        name,
        color,
      });
      res.status(201).json({ person });
    } catch (err) {
      sendError(res, err, 'Error al crear la persona.');
    }
  });

  app.patch(
    '/api/people/:id',
    requireAuth,
    requirePasswordUpdated,
    async (req: AuthenticatedRequest, res) => {
      try {
        const { name, color } = req.body ?? {};
        const person = await updatePerson(
          req.authUser!.id,
          getRequestedWorkspaceId(req),
          String(req.params.id),
          { name, color },
        );
        if (!person) {
          res.status(404).json({ error: 'Persona no encontrada.' });
          return;
        }
        res.json({ person });
      } catch (err) {
        sendError(res, err, 'Error al actualizar la persona.');
      }
    },
  );

  // Bank Imports
  app.post('/api/imports', requireAuth, requirePasswordUpdated, async (req: AuthenticatedRequest, res) => {
    try {
      const { fileName, bankName, personId, rows } = req.body ?? {};
      if (!Array.isArray(rows) || rows.length === 0) {
        res.status(400).json({ error: 'El archivo no contiene movimientos válidos.' });
        return;
      }
      if (rows.length > 10000) {
        res.status(400).json({ error: 'El límite por archivo es de 10.000 movimientos.' });
        return;
      }
      const result = await importBankRows(req.authUser!.id, getRequestedWorkspaceId(req), {
        fileName: typeof fileName === 'string' ? fileName : 'extracto.csv',
        bankName: typeof bankName === 'string' ? bankName : 'Banco',
        personId: typeof personId === 'string' ? personId : undefined,
        rows,
      });
      res.status(201).json(result);
    } catch (err) {
      sendError(res, err, 'Error al guardar el extracto.');
    }
  });

  app.patch(
    '/api/imports/:id',
    requireAuth,
    requirePasswordUpdated,
    async (req: AuthenticatedRequest, res) => {
      try {
        const { personId } = req.body ?? {};
        if (typeof personId !== 'string' || !personId) {
          res.status(400).json({ error: 'Debes indicar una persona válida.' });
          return;
        }
        const result = await reassignImportPerson(
          req.authUser!.id,
          getRequestedWorkspaceId(req),
          String(req.params.id),
          personId,
        );
        if (!result.importRecord) {
          res.status(404).json({ error: 'Extracto o persona no encontrada.' });
          return;
        }
        res.json(result);
      } catch (err) {
        sendError(res, err, 'Error al reasignar el extracto.');
      }
    },
  );

  app.delete(
    '/api/imports/:id',
    requireAuth,
    requirePasswordUpdated,
    async (req: AuthenticatedRequest, res) => {
      try {
        const result = await deleteImportBatch(
          req.authUser!.id,
          getRequestedWorkspaceId(req),
          String(req.params.id),
        );
        res.json(result);
      } catch (err) {
        sendError(res, err, 'Error al eliminar el extracto.');
      }
    },
  );

  // Transactions
  app.patch(
    '/api/transactions/:id',
    requireAuth,
    requirePasswordUpdated,
    async (req: AuthenticatedRequest, res) => {
      try {
        const wsId = getRequestedWorkspaceId(req);
        const { category, merchant, isRecurring, personId } = req.body ?? {};
        if (category !== undefined && !isValidCategoryInWorkspace(req.authUser!.id, wsId, category)) {
          res.status(400).json({ error: 'Categoría no válida.' });
          return;
        }
        const updated = await updateTransaction(req.authUser!.id, wsId, String(req.params.id), {
          category,
          merchant,
          isRecurring,
          personId,
        });
        if (!updated) {
          res.status(404).json({ error: 'Movimiento no encontrado.' });
          return;
        }
        res.json({ transaction: updated });
      } catch (err) {
        sendError(res, err, 'Error al actualizar el movimiento.');
      }
    },
  );

  app.post(
    '/api/transactions/reclassify',
    requireAuth,
    requirePasswordUpdated,
    async (req: AuthenticatedRequest, res) => {
      try {
        const preserveManual = req.body?.preserveManual !== false;
        const result = await reclassifyAllTransactions(
          req.authUser!.id,
          getRequestedWorkspaceId(req),
          preserveManual,
        );
        res.json(result);
      } catch (err) {
        sendError(res, err, 'Error al reclasificar movimientos.');
      }
    },
  );

  // Rules
  app.post('/api/rules', requireAuth, requirePasswordUpdated, async (req: AuthenticatedRequest, res) => {
    try {
      const wsId = getRequestedWorkspaceId(req);
      const {
        name,
        keywords,
        matchType,
        appliesTo,
        category,
        cleanMerchant,
        isRecurring,
        priority,
        applyToExisting,
      } = req.body ?? {};

      if (!Array.isArray(keywords) || keywords.length === 0) {
        res.status(400).json({ error: 'Debes indicar al menos una palabra clave.' });
        return;
      }
      if (!isValidCategoryInWorkspace(req.authUser!.id, wsId, category)) {
        res.status(400).json({ error: 'Categoría no válida.' });
        return;
      }

      const validMatchType = matchType === 'exact' || matchType === 'regex' ? matchType : 'contains';
      const validAppliesTo = appliesTo === 'expense' || appliesTo === 'income' ? appliesTo : 'all';

      const result = await createRule(req.authUser!.id, wsId, {
        name: typeof name === 'string' ? name : '',
        keywords: keywords.map((k: unknown) => String(k)),
        matchType: validMatchType,
        appliesTo: validAppliesTo,
        category,
        cleanMerchant: typeof cleanMerchant === 'string' ? cleanMerchant : undefined,
        isRecurring: Boolean(isRecurring),
        priority: typeof priority === 'number' ? priority : 110,
        applyToExisting: applyToExisting !== false,
      });

      res.status(201).json(result);
    } catch (err) {
      sendError(res, err, 'Error al crear la regla.');
    }
  });

  app.patch(
    '/api/rules/:id',
    requireAuth,
    requirePasswordUpdated,
    async (req: AuthenticatedRequest, res) => {
      try {
        const wsId = getRequestedWorkspaceId(req);
        const body = req.body ?? {};
        if (
          body.category !== undefined &&
          !isValidCategoryInWorkspace(req.authUser!.id, wsId, body.category)
        ) {
          res.status(400).json({ error: 'Categoría no válida.' });
          return;
        }
        const updated = await updateRule(req.authUser!.id, wsId, String(req.params.id), body);
        if (!updated) {
          res.status(404).json({ error: 'Regla no encontrada.' });
          return;
        }
        res.json({ rule: updated });
      } catch (err) {
        sendError(res, err, 'Error al actualizar la regla.');
      }
    },
  );

  app.delete(
    '/api/rules/:id',
    requireAuth,
    requirePasswordUpdated,
    async (req: AuthenticatedRequest, res) => {
      try {
        const deleted = await deleteRule(
          req.authUser!.id,
          getRequestedWorkspaceId(req),
          String(req.params.id),
        );
        if (!deleted) {
          res.status(404).json({ error: 'Regla no encontrada.' });
          return;
        }
        res.json({ ok: true });
      } catch (err) {
        sendError(res, err, 'Error al eliminar la regla.');
      }
    },
  );

  app.post(
    '/api/rules/reset',
    requireAuth,
    requirePasswordUpdated,
    async (req: AuthenticatedRequest, res) => {
      try {
        const rules = await resetDefaultRules(req.authUser!.id, getRequestedWorkspaceId(req));
        res.json({ rules });
      } catch (err) {
        sendError(res, err, 'Error al restablecer reglas.');
      }
    },
  );

  // Settings & Data Wipe
  app.patch(
    '/api/settings',
    requireAuth,
    requirePasswordUpdated,
    async (req: AuthenticatedRequest, res) => {
      try {
        const settings = await updateSettings(
          req.authUser!.id,
          getRequestedWorkspaceId(req),
          req.body ?? {},
        );
        res.json({ settings });
      } catch (err) {
        sendError(res, err, 'Error al guardar preferencias.');
      }
    },
  );

  app.delete('/api/data', requireAuth, requirePasswordUpdated, async (req: AuthenticatedRequest, res) => {
    try {
      await clearImportedData(req.authUser!.id, getRequestedWorkspaceId(req));
      res.json({ ok: true });
    } catch (err) {
      sendError(res, err, 'Error al limpiar datos.');
    }
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: disableHmr ? false : { server: httpServer },
        ws: disableHmr ? false : undefined,
        watch: disableHmr ? null : {},
      },
      appType: 'spa',
    });
    if (disableHmr) {
      app.get('/@vite/client', (_req, res) => {
        res.type('application/javascript').send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url) { return url; }
export class ErrorOverlay {}
`);
      });
    }
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build not found. Run npm run build first.');
      }
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Cuentas Villaluz self-hosted server listening on http://localhost:${PORT}`);
  });

  const shutdown = () => {
    httpServer.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

startServer();
