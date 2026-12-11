import React, { useMemo, useState } from 'react';
import { FolderPlus, Pencil, Plus, RotateCcw, Search, Trash2, X } from 'lucide-react';
import { CATEGORY_COLOR_PALETTE } from '../shared/defaultCategories.ts';
import {
  FALLBACK_EXPENSE_CATEGORY,
  type CategoryGroup,
  type CategoryItem,
  type CategoryKind,
  type ClassificationRule,
  type Transaction,
} from '../shared/types.ts';

interface CategoriesManagerViewProps {
  categoryGroups: CategoryGroup[];
  categories: CategoryItem[];
  transactions: Transaction[];
  rules: ClassificationRule[];
  onCreateGroup: (payload: { name: string; color?: string; kind?: CategoryKind }) => Promise<void>;
  onUpdateGroup: (
    id: string,
    patch: { name?: string; color?: string; kind?: CategoryKind },
  ) => Promise<void>;
  onDeleteGroup: (id: string, moveToGroupId?: string) => Promise<void>;
  onCreateCategory: (payload: {
    name: string;
    groupId: string;
    color?: string;
    kind?: CategoryKind;
  }) => Promise<void>;
  onUpdateCategory: (
    id: string,
    patch: { name?: string; groupId?: string; color?: string; kind?: CategoryKind },
  ) => Promise<void>;
  onDeleteCategory: (id: string, replacementCategory?: string) => Promise<void>;
  onResetDefaults: () => Promise<void>;
}

const KIND_LABELS: Record<CategoryKind, string> = {
  expense: 'Gasto',
  income: 'Ingreso',
  transfer: 'Traspaso / Bizum',
};

interface GroupDraft {
  editingId?: string;
  name: string;
  color: string;
  kind: CategoryKind;
}

interface CategoryDraft {
  editingId?: string;
  name: string;
  groupId: string;
  color: string;
  kind: CategoryKind;
}

export const CategoriesManagerView: React.FC<CategoriesManagerViewProps> = ({
  categoryGroups,
  categories,
  transactions,
  rules,
  onCreateGroup,
  onUpdateGroup,
  onDeleteGroup,
  onCreateCategory,
  onUpdateCategory,
  onDeleteCategory,
  onResetDefaults,
}) => {
  const [search, setSearch] = useState('');
  const [groupDraft, setGroupDraft] = useState<GroupDraft | null>(null);
  const [categoryDraft, setCategoryDraft] = useState<CategoryDraft | null>(null);
  const [deletingCategory, setDeletingCategory] = useState<CategoryItem | null>(null);
  const [replacementCat, setReplacementCat] = useState<string>(FALLBACK_EXPENSE_CATEGORY);
  const [deletingGroup, setDeletingGroup] = useState<CategoryGroup | null>(null);
  const [moveToGroupId, setMoveToGroupId] = useState<string>('grp_otros');
  const [confirmReset, setConfirmReset] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const txCountByCategory = useMemo(() => {
    const map = new Map<string, number>();
    for (const tx of transactions) {
      map.set(tx.category, (map.get(tx.category) || 0) + 1);
    }
    return map;
  }, [transactions]);

  const ruleCountByCategory = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of rules) {
      map.set(r.category, (map.get(r.category) || 0) + 1);
    }
    return map;
  }, [rules]);

  const filteredGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    return categoryGroups
      .map((group) => {
        const allChildren = categories.filter((c) => c.groupId === group.id);
        const groupMatches = !q || group.name.toLowerCase().includes(q);
        const matchingChildren = groupMatches
          ? allChildren
          : allChildren.filter((c) => c.name.toLowerCase().includes(q));

        const totalTx = allChildren.reduce((acc, c) => acc + (txCountByCategory.get(c.name) || 0), 0);
        return {
          group,
          children: matchingChildren,
          allChildrenCount: allChildren.length,
          totalTx,
        };
      })
      .filter((item) => !q || item.group.name.toLowerCase().includes(q) || item.children.length > 0);
  }, [categoryGroups, categories, search, txCountByCategory]);

  function openNewGroup() {
    setErrorMsg(null);
    setGroupDraft({
      name: '',
      color: CATEGORY_COLOR_PALETTE[categoryGroups.length % CATEGORY_COLOR_PALETTE.length],
      kind: 'expense',
    });
  }

  function openEditGroup(group: CategoryGroup) {
    setErrorMsg(null);
    setGroupDraft({
      editingId: group.id,
      name: group.name,
      color: group.color,
      kind: group.kind,
    });
  }

  function openNewCategory(defaultGroupId?: string) {
    setErrorMsg(null);
    const targetGroup =
      categoryGroups.find((g) => g.id === defaultGroupId) || categoryGroups[0];
    setCategoryDraft({
      name: '',
      groupId: targetGroup?.id || 'grp_otros',
      color: targetGroup?.color || CATEGORY_COLOR_PALETTE[0],
      kind: targetGroup?.kind || 'expense',
    });
  }

  function openEditCategory(cat: CategoryItem) {
    setErrorMsg(null);
    setCategoryDraft({
      editingId: cat.id,
      name: cat.name,
      groupId: cat.groupId,
      color: cat.color,
      kind: cat.kind,
    });
  }

  function openDeleteCategory(cat: CategoryItem) {
    setErrorMsg(null);
    const fallback =
      categories.find((c) => c.name === FALLBACK_EXPENSE_CATEGORY && c.id !== cat.id)?.name ||
      categories.find((c) => c.id !== cat.id)?.name ||
      FALLBACK_EXPENSE_CATEGORY;
    setReplacementCat(fallback);
    setDeletingCategory(cat);
  }

  function openDeleteGroup(group: CategoryGroup) {
    setErrorMsg(null);
    const fallbackGroup =
      categoryGroups.find((g) => g.id === 'grp_otros' && g.id !== group.id)?.id ||
      categoryGroups.find((g) => g.id !== group.id)?.id ||
      'grp_otros';
    setMoveToGroupId(fallbackGroup);
    setDeletingGroup(group);
  }

  async function handleSaveGroup(e: React.FormEvent) {
    e.preventDefault();
    if (!groupDraft || !groupDraft.name.trim()) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      if (groupDraft.editingId) {
        await onUpdateGroup(groupDraft.editingId, {
          name: groupDraft.name.trim(),
          color: groupDraft.color,
          kind: groupDraft.kind,
        });
        setNotice(`Bloque «${groupDraft.name.trim()}» actualizado.`);
      } else {
        await onCreateGroup({
          name: groupDraft.name.trim(),
          color: groupDraft.color,
          kind: groupDraft.kind,
        });
        setNotice(`Bloque «${groupDraft.name.trim()}» creado.`);
      }
      setGroupDraft(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo guardar el bloque.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveCategory(e: React.FormEvent) {
    e.preventDefault();
    if (!categoryDraft || !categoryDraft.name.trim()) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      if (categoryDraft.editingId) {
        await onUpdateCategory(categoryDraft.editingId, {
          name: categoryDraft.name.trim(),
          groupId: categoryDraft.groupId,
          color: categoryDraft.color,
          kind: categoryDraft.kind,
        });
        setNotice(`Subcategoría «${categoryDraft.name.trim()}» actualizada.`);
      } else {
        await onCreateCategory({
          name: categoryDraft.name.trim(),
          groupId: categoryDraft.groupId,
          color: categoryDraft.color,
          kind: categoryDraft.kind,
        });
        setNotice(`Subcategoría «${categoryDraft.name.trim()}» creada.`);
      }
      setCategoryDraft(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo guardar la subcategoría.');
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmDeleteCategory() {
    if (!deletingCategory) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await onDeleteCategory(deletingCategory.id, replacementCat);
      setNotice(`Subcategoría «${deletingCategory.name}» eliminada.`);
      setDeletingCategory(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo eliminar la subcategoría.');
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmDeleteGroup() {
    if (!deletingGroup) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await onDeleteGroup(deletingGroup.id, moveToGroupId);
      setNotice(`Bloque «${deletingGroup.name}» eliminado.`);
      setDeletingGroup(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo eliminar el bloque.');
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmReset() {
    setBusy(true);
    setErrorMsg(null);
    try {
      await onResetDefaults();
      setNotice('Árbol de categorías base restaurado (tus categorías personalizadas se conservan).');
      setConfirmReset(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo restablecer el árbol base.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Header & Summary */}
      <section className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Árbol de categorías
            </h1>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Organiza tus gastos en bloques padre y subcategorías. En el resumen podrás consultar el gasto agrupado por bloque o en detalle por subcategoría.
            </p>
          </div>
          <div className="flex items-center gap-4 text-xs font-mono-tabular text-slate-500 dark:text-slate-400 shrink-0">
            <span>
              <strong className="font-semibold text-slate-900 dark:text-slate-100">
                {categoryGroups.length}
              </strong>{' '}
              bloques
            </span>
            <span aria-hidden="true">·</span>
            <span>
              <strong className="font-semibold text-slate-900 dark:text-slate-100">
                {categories.length}
              </strong>{' '}
              subcategorías
            </span>
          </div>
        </div>
      </section>

      {notice && (
        <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-slate-400 hover:text-slate-700 dark:text-slate-500 dark:hover:text-slate-200"
            aria-label="Cerrar aviso"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="flex items-center justify-between rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-red-500 hover:text-red-800 dark:text-red-400"
            aria-label="Cerrar error"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full sm:w-80">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar bloque o subcategoría..."
            className="w-full rounded-md border border-slate-300 bg-white py-2 pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-slate-400"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => setConfirmReset(true)}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Restablecer árbol base
          </button>
          <button
            type="button"
            onClick={openNewGroup}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            Nuevo bloque padre
          </button>
          <button
            type="button"
            onClick={() => openNewCategory()}
            className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
          >
            <Plus className="h-3.5 w-3.5" />
            Nueva subcategoría
          </button>
        </div>
      </div>

      {/* Category Tree Cards */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {filteredGroups.map(({ group, children, allChildrenCount, totalTx }) => {
          const isProtectedGroup = group.id === 'grp_otros';
          return (
            <section
              key={group.id}
              className="flex flex-col rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-3.5 dark:border-slate-800">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className="h-3 w-3 shrink-0 rounded-xs"
                    style={{ backgroundColor: group.color }}
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h2 className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {group.name}
                      </h2>
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-400 shrink-0">
                        {KIND_LABELS[group.kind]}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-400 dark:text-slate-500 font-mono-tabular">
                      {allChildrenCount} {allChildrenCount === 1 ? 'subcategoría' : 'subcategorías'} · {totalTx} mov.
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => openNewCategory(group.id)}
                    className="rounded px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100 whitespace-nowrap"
                    title={`Añadir subcategoría en ${group.name}`}
                  >
                    + Añadir
                  </button>
                  <button
                    type="button"
                    onClick={() => openEditGroup(group)}
                    className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                    aria-label={`Editar bloque ${group.name}`}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  {!isProtectedGroup && (
                    <button
                      type="button"
                      onClick={() => openDeleteGroup(group)}
                      className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                      aria-label={`Eliminar bloque ${group.name}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {children.length === 0 ? (
                <div className="px-4 py-5 text-xs text-slate-400 dark:text-slate-500">
                  Sin subcategorías en este bloque.
                </div>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {children.map((cat) => {
                    const txCount = txCountByCategory.get(cat.name) || 0;
                    const ruleCount = ruleCountByCategory.get(cat.name) || 0;
                    const isProtectedCat = cat.name === FALLBACK_EXPENSE_CATEGORY;
                    return (
                      <li
                        key={cat.id}
                        className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className="h-2 w-2 shrink-0 rounded-xs"
                            style={{ backgroundColor: cat.color }}
                            aria-hidden="true"
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                                {cat.name}
                              </span>
                              {cat.kind === 'transfer' && (
                                <span className="text-[10px] text-slate-400 dark:text-slate-500 shrink-0">
                                  · Traspaso
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-400 dark:text-slate-500 font-mono-tabular">
                              {txCount} mov. · {ruleCount} {ruleCount === 1 ? 'regla' : 'reglas'}
                              {!cat.isSystem && ' · Personalizada'}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => openEditCategory(cat)}
                            className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                            aria-label={`Editar subcategoría ${cat.name}`}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          {!isProtectedCat && (
                            <button
                              type="button"
                              onClick={() => openDeleteCategory(cat)}
                              className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                              aria-label={`Eliminar subcategoría ${cat.name}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          );
        })}
      </div>

      {/* Create / Edit Group Modal */}
      {groupDraft && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 dark:bg-black/65"
          role="dialog"
          aria-modal="true"
          aria-labelledby="group-modal-title"
        >
          <form
            onSubmit={(e) => void handleSaveGroup(e)}
            className="w-full max-w-md rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
              <h3 id="group-modal-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {groupDraft.editingId ? 'Editar bloque padre' : 'Nuevo bloque padre'}
              </h3>
              <button
                type="button"
                onClick={() => setGroupDraft(null)}
                className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4 p-6 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1 dark:text-slate-300">
                  Nombre del bloque
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={groupDraft.name}
                  onChange={(e) => setGroupDraft({ ...groupDraft, name: e.target.value })}
                  placeholder="Ej: Segunda vivienda, Proyectos, Hijos..."
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-slate-400"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1 dark:text-slate-300">
                  Tipo por defecto
                </label>
                <select
                  value={groupDraft.kind}
                  onChange={(e) =>
                    setGroupDraft({ ...groupDraft, kind: e.target.value as CategoryKind })
                  }
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-slate-400"
                >
                  <option value="expense">Gasto</option>
                  <option value="income">Ingreso</option>
                  <option value="transfer">Traspaso / Bizum</option>
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-2 dark:text-slate-300">
                  Color identificativo
                </label>
                <div className="flex flex-wrap gap-2">
                  {CATEGORY_COLOR_PALETTE.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => setGroupDraft({ ...groupDraft, color: hex })}
                      className={`h-6 w-6 rounded-sm transition-transform ${
                        groupDraft.color === hex
                          ? 'ring-2 ring-slate-900 ring-offset-2 dark:ring-slate-100 dark:ring-offset-slate-900 scale-105'
                          : 'hover:scale-105'
                      }`}
                      style={{ backgroundColor: hex }}
                      aria-label={`Color ${hex}`}
                    />
                  ))}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 border-t border-slate-200 bg-slate-50 px-6 py-4 dark:border-slate-800 dark:bg-slate-950/60">
              <button
                type="button"
                onClick={() => setGroupDraft(null)}
                className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-40 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
              >
                {busy ? 'Guardando...' : 'Guardar bloque'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Create / Edit Subcategory Modal */}
      {categoryDraft && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 dark:bg-black/65"
          role="dialog"
          aria-modal="true"
          aria-labelledby="category-modal-title"
        >
          <form
            onSubmit={(e) => void handleSaveCategory(e)}
            className="w-full max-w-md rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
              <h3 id="category-modal-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {categoryDraft.editingId ? 'Editar subcategoría' : 'Nueva subcategoría'}
              </h3>
              <button
                type="button"
                onClick={() => setCategoryDraft(null)}
                className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4 p-6 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1 dark:text-slate-300">
                  Nombre de la subcategoría
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={categoryDraft.name}
                  onChange={(e) => setCategoryDraft({ ...categoryDraft, name: e.target.value })}
                  placeholder="Ej: Guardería, Peajes, Veterinario..."
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-slate-400"
                />
                {categoryDraft.editingId && (
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    Si cambias el nombre, se actualizarán automáticamente todos los movimientos y reglas asociados.
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block font-medium text-slate-700 mb-1 dark:text-slate-300">
                    Bloque padre
                  </label>
                  <select
                    value={categoryDraft.groupId}
                    onChange={(e) => {
                      const nextGroup = categoryGroups.find((g) => g.id === e.target.value);
                      setCategoryDraft({
                        ...categoryDraft,
                        groupId: e.target.value,
                        color: !categoryDraft.editingId && nextGroup ? nextGroup.color : categoryDraft.color,
                      });
                    }}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-slate-400"
                  >
                    {categoryGroups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1 dark:text-slate-300">
                    Naturaleza
                  </label>
                  <select
                    value={categoryDraft.kind}
                    onChange={(e) =>
                      setCategoryDraft({ ...categoryDraft, kind: e.target.value as CategoryKind })
                    }
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-slate-400"
                  >
                    <option value="expense">Gasto</option>
                    <option value="income">Ingreso</option>
                    <option value="transfer">Traspaso / Bizum</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-2 dark:text-slate-300">
                  Color identificativo
                </label>
                <div className="flex flex-wrap gap-2">
                  {CATEGORY_COLOR_PALETTE.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => setCategoryDraft({ ...categoryDraft, color: hex })}
                      className={`h-6 w-6 rounded-sm transition-transform ${
                        categoryDraft.color === hex
                          ? 'ring-2 ring-slate-900 ring-offset-2 dark:ring-slate-100 dark:ring-offset-slate-900 scale-105'
                          : 'hover:scale-105'
                      }`}
                      style={{ backgroundColor: hex }}
                      aria-label={`Color ${hex}`}
                    />
                  ))}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 border-t border-slate-200 bg-slate-50 px-6 py-4 dark:border-slate-800 dark:bg-slate-950/60">
              <button
                type="button"
                onClick={() => setCategoryDraft(null)}
                className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-40 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
              >
                {busy ? 'Guardando...' : 'Guardar subcategoría'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Subcategory Confirmation Modal */}
      {deletingCategory && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 dark:bg-black/65"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="border-b border-slate-200 px-6 py-4 dark:border-slate-800">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Eliminar subcategoría
              </h3>
            </div>
            <div className="space-y-4 p-6 text-xs text-slate-600 dark:text-slate-300">
              <p>
                Vas a eliminar <strong className="text-slate-900 dark:text-slate-100">{deletingCategory.name}</strong>.
                Tiene {txCountByCategory.get(deletingCategory.name) || 0} movimiento(s) y{' '}
                {ruleCountByCategory.get(deletingCategory.name) || 0} regla(s) asociadas.
              </p>
              <div>
                <label className="block font-medium text-slate-700 mb-1 dark:text-slate-300">
                  Reasignar movimientos y reglas a:
                </label>
                <select
                  value={replacementCat}
                  onChange={(e) => setReplacementCat(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {categoryGroups.map((grp) => {
                    const opts = categories.filter(
                      (c) => c.groupId === grp.id && c.id !== deletingCategory.id,
                    );
                    if (opts.length === 0) return null;
                    return (
                      <optgroup key={grp.id} label={grp.name}>
                        {opts.map((c) => (
                          <option key={c.id} value={c.name}>
                            {c.name}
                          </option>
                        ))}
                      </optgroup>
                    );
                  })}
                </select>
              </div>
            </div>
            <div className="flex items-center justify-end gap-3 border-t border-slate-200 bg-slate-50 px-6 py-4 dark:border-slate-800 dark:bg-slate-950/60">
              <button
                type="button"
                onClick={() => setDeletingCategory(null)}
                className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleConfirmDeleteCategory()}
                className="rounded-md bg-red-600 px-4 py-2 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-40"
              >
                {busy ? 'Eliminando...' : 'Eliminar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Group Confirmation Modal */}
      {deletingGroup && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 dark:bg-black/65"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="border-b border-slate-200 px-6 py-4 dark:border-slate-800">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Eliminar bloque padre
              </h3>
            </div>
            <div className="space-y-4 p-6 text-xs text-slate-600 dark:text-slate-300">
              <p>
                Vas a eliminar el bloque{' '}
                <strong className="text-slate-900 dark:text-slate-100">{deletingGroup.name}</strong>. Sus subcategorías se conservarán y se moverán al bloque que elijas:
              </p>
              <div>
                <label className="block font-medium text-slate-700 mb-1 dark:text-slate-300">
                  Mover subcategorías a:
                </label>
                <select
                  value={moveToGroupId}
                  onChange={(e) => setMoveToGroupId(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {categoryGroups
                    .filter((g) => g.id !== deletingGroup.id)
                    .map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                </select>
              </div>
            </div>
            <div className="flex items-center justify-end gap-3 border-t border-slate-200 bg-slate-50 px-6 py-4 dark:border-slate-800 dark:bg-slate-950/60">
              <button
                type="button"
                onClick={() => setDeletingGroup(null)}
                className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleConfirmDeleteGroup()}
                className="rounded-md bg-red-600 px-4 py-2 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-40"
              >
                {busy ? 'Eliminando...' : 'Eliminar bloque'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reset Confirmation Modal */}
      {confirmReset && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 dark:bg-black/65"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="border-b border-slate-200 px-6 py-4 dark:border-slate-800">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Restablecer árbol base
              </h3>
            </div>
            <div className="p-6 text-xs text-slate-600 dark:text-slate-300">
              Se restaurarán los bloques padre y subcategorías predefinidas que falten. Las categorías y bloques personalizados que hayas creado se mantendrán intactos.
            </div>
            <div className="flex items-center justify-end gap-3 border-t border-slate-200 bg-slate-50 px-6 py-4 dark:border-slate-800 dark:bg-slate-950/60">
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleConfirmReset()}
                className="rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-40 dark:bg-slate-100 dark:text-slate-900"
              >
                {busy ? 'Restaurando...' : 'Restablecer'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
