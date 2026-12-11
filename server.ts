import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {
  clearImportedData,
  createCategory,
  createCategoryGroup,
  createPerson,
  createRule,
  deleteCategory,
  deleteCategoryGroup,
  deleteImportBatch,
  deleteRule,
  getStorageRelativePath,
  importBankRows,
  isValidCategory,
  readDatabase,
  reassignImportPerson,
  reclassifyAllTransactions,
  resetDefaultCategories,
  resetDefaultRules,
  updateCategory,
  updateCategoryGroup,
  updatePerson,
  updateRule,
  updateSettings,
  updateTransaction,
} from './server/store.ts';

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  app.use(express.json({ limit: '10mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      mode: 'self-hosted',
      storagePath: getStorageRelativePath(),
    });
  });

  app.get('/api/state', (_req, res) => {
    const db = readDatabase();
    res.json({
      people: db.people,
      categoryGroups: db.categoryGroups,
      categories: db.categories,
      imports: db.imports,
      transactions: db.transactions,
      rules: db.rules,
      settings: db.settings,
      storagePath: getStorageRelativePath(),
    });
  });

  // Category Groups
  app.post('/api/category-groups', async (req, res) => {
    try {
      const { name, color, kind } = req.body ?? {};
      if (typeof name !== 'string' || !name.trim()) {
        res.status(400).json({ error: 'El nombre del bloque padre es obligatorio.' });
        return;
      }
      const group = await createCategoryGroup({ name, color, kind });
      res.status(201).json({ group });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Error al crear el bloque.' });
    }
  });

  app.patch('/api/category-groups/:id', async (req, res) => {
    try {
      const { name, color, kind } = req.body ?? {};
      const group = await updateCategoryGroup(req.params.id, { name, color, kind });
      if (!group) {
        res.status(404).json({ error: 'Bloque no encontrado.' });
        return;
      }
      res.json({ group });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Error al actualizar el bloque.' });
    }
  });

  app.delete('/api/category-groups/:id', async (req, res) => {
    try {
      const moveToGroupId = typeof req.body?.moveToGroupId === 'string' ? req.body.moveToGroupId : undefined;
      const result = await deleteCategoryGroup(req.params.id, moveToGroupId);
      if (!result.ok) {
        res.status(404).json({ error: 'Bloque no encontrado.' });
        return;
      }
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Error al eliminar el bloque.' });
    }
  });

  // Categories
  app.post('/api/categories', async (req, res) => {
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
      const category = await createCategory({ name, groupId, color, kind });
      res.status(201).json({ category });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Error al crear la categoría.' });
    }
  });

  app.patch('/api/categories/:id', async (req, res) => {
    try {
      const { name, groupId, color, kind } = req.body ?? {};
      const result = await updateCategory(req.params.id, { name, groupId, color, kind });
      if (!result.category) {
        res.status(404).json({ error: 'Categoría no encontrada.' });
        return;
      }
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Error al actualizar la categoría.' });
    }
  });

  app.delete('/api/categories/:id', async (req, res) => {
    try {
      const replacementCategory =
        typeof req.body?.replacementCategory === 'string' ? req.body.replacementCategory : undefined;
      const result = await deleteCategory(req.params.id, replacementCategory);
      if (!result.ok) {
        res.status(404).json({ error: 'Categoría no encontrada.' });
        return;
      }
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Error al eliminar la categoría.' });
    }
  });

  app.post('/api/categories/reset', async (_req, res) => {
    try {
      const result = await resetDefaultCategories();
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Error al restablecer categorías.' });
    }
  });

  app.post('/api/people', async (req, res) => {
    try {
      const { name, color } = req.body ?? {};
      if (typeof name !== 'string' || !name.trim()) {
        res.status(400).json({ error: 'El nombre de la persona es obligatorio.' });
        return;
      }
      const person = await createPerson({ name, color });
      res.status(201).json({ person });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Error al crear la persona.' });
    }
  });

  app.patch('/api/people/:id', async (req, res) => {
    try {
      const { name, color } = req.body ?? {};
      const person = await updatePerson(req.params.id, { name, color });
      if (!person) {
        res.status(404).json({ error: 'Persona no encontrada.' });
        return;
      }
      res.json({ person });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Error al actualizar la persona.' });
    }
  });

  app.post('/api/imports', async (req, res) => {
    try {
      const { fileName, bankName, personId, rows } = req.body ?? {};
      if (!Array.isArray(rows) || rows.length === 0) {
        res.status(400).json({ error: 'El archivo CSV no contiene movimientos válidos.' });
        return;
      }
      if (rows.length > 10000) {
        res.status(400).json({ error: 'El límite por archivo es de 10.000 movimientos.' });
        return;
      }
      const result = await importBankRows({
        fileName: typeof fileName === 'string' ? fileName : 'extracto.csv',
        bankName: typeof bankName === 'string' ? bankName : 'Banco',
        personId: typeof personId === 'string' ? personId : undefined,
        rows,
      });
      res.status(201).json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Error al guardar el extracto.' });
    }
  });

  app.patch('/api/imports/:id', async (req, res) => {
    try {
      const { personId } = req.body ?? {};
      if (typeof personId !== 'string' || !personId) {
        res.status(400).json({ error: 'Debes indicar una persona válida.' });
        return;
      }
      const result = await reassignImportPerson(req.params.id, personId);
      if (!result.importRecord) {
        res.status(404).json({ error: 'Extracto o persona no encontrada.' });
        return;
      }
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Error al reasignar el extracto.' });
    }
  });

  app.delete('/api/imports/:id', async (req, res) => {
    try {
      const result = await deleteImportBatch(req.params.id);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Error al eliminar el extracto.' });
    }
  });

  app.patch('/api/transactions/:id', async (req, res) => {
    try {
      const { category, merchant, isRecurring, personId } = req.body ?? {};
      if (category !== undefined && !isValidCategory(category)) {
        res.status(400).json({ error: 'Categoría no válida.' });
        return;
      }
      const updated = await updateTransaction(req.params.id, {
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
      res.status(500).json({ error: err instanceof Error ? err.message : 'Error al actualizar el movimiento.' });
    }
  });

  app.post('/api/transactions/reclassify', async (req, res) => {
    try {
      const preserveManual = req.body?.preserveManual !== false;
      const result = await reclassifyAllTransactions(preserveManual);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Error al reclasificar movimientos.' });
    }
  });

  app.post('/api/rules', async (req, res) => {
    try {
      const { name, keywords, matchType, appliesTo, category, cleanMerchant, isRecurring, priority, applyToExisting } =
        req.body ?? {};

      if (!Array.isArray(keywords) || keywords.length === 0) {
        res.status(400).json({ error: 'Debes indicar al menos una palabra clave.' });
        return;
      }
      if (!isValidCategory(category)) {
        res.status(400).json({ error: 'Categoría no válida.' });
        return;
      }

      const validMatchType = matchType === 'exact' || matchType === 'regex' ? matchType : 'contains';
      const validAppliesTo = appliesTo === 'expense' || appliesTo === 'income' ? appliesTo : 'all';

      const result = await createRule({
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
      res.status(500).json({ error: err instanceof Error ? err.message : 'Error al crear la regla.' });
    }
  });

  app.patch('/api/rules/:id', async (req, res) => {
    try {
      const body = req.body ?? {};
      if (body.category !== undefined && !isValidCategory(body.category)) {
        res.status(400).json({ error: 'Categoría no válida.' });
        return;
      }
      const updated = await updateRule(req.params.id, body);
      if (!updated) {
        res.status(404).json({ error: 'Regla no encontrada.' });
        return;
      }
      res.json({ rule: updated });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Error al actualizar la regla.' });
    }
  });

  app.delete('/api/rules/:id', async (req, res) => {
    try {
      const deleted = await deleteRule(req.params.id);
      if (!deleted) {
        res.status(404).json({ error: 'Regla no encontrada.' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Error al eliminar la regla.' });
    }
  });

  app.post('/api/rules/reset', async (_req, res) => {
    try {
      const rules = await resetDefaultRules();
      res.json({ rules });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Error al restablecer reglas.' });
    }
  });

  app.patch('/api/settings', async (req, res) => {
    try {
      const settings = await updateSettings(req.body ?? {});
      res.json({ settings });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Error al guardar preferencias.' });
    }
  });

  app.delete('/api/data', async (_req, res) => {
    try {
      await clearImportedData();
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Error al limpiar datos.' });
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
