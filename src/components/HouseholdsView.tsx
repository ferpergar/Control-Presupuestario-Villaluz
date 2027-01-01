import React, { useState } from 'react';
import {
  Check,
  Copy,
  Home,
  LogOut,
  Plus,
  RefreshCw,
  Trash2,
  User,
  UserPlus,
  Users,
} from 'lucide-react';
import type { PublicUser, WorkspaceSummary } from '../shared/types.ts';
import {
  addHouseholdMemberApi,
  createHouseholdApi,
  deleteHouseholdApi,
  joinHouseholdApi,
  removeHouseholdMemberApi,
  updateHouseholdApi,
} from '../lib/api.ts';

interface HouseholdsViewProps {
  currentUser: PublicUser;
  workspaces: WorkspaceSummary[];
  activeWorkspaceId: string;
  onSelectWorkspace: (workspaceId: string) => void;
  onWorkspacesUpdated: (workspaces: WorkspaceSummary[], switchToId?: string) => void;
}

export const HouseholdsView: React.FC<HouseholdsViewProps> = ({
  currentUser,
  workspaces,
  activeWorkspaceId,
  onSelectWorkspace,
  onWorkspacesUpdated,
}) => {
  const [newName, setNewName] = useState('');
  const [copyRules, setCopyRules] = useState(true);
  const [inviteCodeInput, setInviteCodeInput] = useState('');
  const [memberUsernameByWs, setMemberUsernameByWs] = useState<Record<string, string>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const households = workspaces.filter((w) => w.type === 'household');
  const personalWorkspace = workspaces.find((w) => w.type === 'personal');

  async function handleCreateHousehold(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await createHouseholdApi({
        name: newName.trim(),
        copyRulesFromWorkspaceId: copyRules ? activeWorkspaceId : undefined,
      });
      setNewName('');
      onWorkspacesUpdated(res.workspaces, res.workspace.id);
      setNotice(`Hogar «${res.workspace.name}» creado y seleccionado como espacio activo.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo crear el hogar.');
    } finally {
      setBusy(false);
    }
  }

  async function handleJoinHousehold(e: React.FormEvent) {
    e.preventDefault();
    if (!inviteCodeInput.trim()) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await joinHouseholdApi(inviteCodeInput.trim());
      setInviteCodeInput('');
      onWorkspacesUpdated(res.workspaces, res.workspace.id);
      setNotice(`Te has unido al hogar «${res.workspace.name}».`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo unir al hogar.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAddMember(householdId: string) {
    const username = (memberUsernameByWs[householdId] || '').trim();
    if (!username) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await addHouseholdMemberApi(householdId, username);
      setMemberUsernameByWs((prev) => ({ ...prev, [householdId]: '' }));
      onWorkspacesUpdated(res.workspaces);
      setNotice(`Usuario «${username}» añadido al hogar «${res.workspace.name}».`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo añadir el usuario.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveMember(householdId: string, targetUserId: string, targetName: string) {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await removeHouseholdMemberApi(householdId, targetUserId);
      const nextSwitch =
        targetUserId === currentUser.id && householdId === activeWorkspaceId
          ? personalWorkspace?.id
          : undefined;
      onWorkspacesUpdated(res.workspaces, nextSwitch);
      setNotice(
        targetUserId === currentUser.id
          ? 'Has salido del hogar.'
          : `Se ha quitado a ${targetName} del hogar.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo quitar al miembro.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRegenerateCode(householdId: string) {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await updateHouseholdApi(householdId, { regenerateInviteCode: true });
      onWorkspacesUpdated(res.workspaces);
      setNotice('Código de invitación regenerado.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo regenerar el código.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteHousehold(householdId: string, name: string) {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await deleteHouseholdApi(householdId);
      setConfirmDeleteId(null);
      const nextSwitch = householdId === activeWorkspaceId ? personalWorkspace?.id : undefined;
      onWorkspacesUpdated(res.workspaces, nextSwitch);
      setNotice(`Hogar «${name}» eliminado.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo eliminar el hogar.');
    } finally {
      setBusy(false);
    }
  }

  async function copyInviteCode(id: string, code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedId(id);
      setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 2000);
    } catch {
      setNotice(`Código de invitación: ${code}`);
    }
  }

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-4 dark:border-slate-800">
        <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          Hogares y espacio personal
        </h1>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Lleva tus gastos privados en tu espacio personal o crea un hogar compartido para sumar y analizar los gastos de varias cuentas juntas.
        </p>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
          {error}
        </div>
      )}

      {notice && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
          {notice}
        </div>
      )}

      {/* Personal Workspace Card */}
      {personalWorkspace && (
        <section className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-md bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                <User className="h-4 w-4" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {personalWorkspace.name}
                  </h2>
                  <span className="text-[11px] text-slate-400 dark:text-slate-500">· Privado</span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                  Solo visible para {currentUser.username} · {personalWorkspace.transactionCount} movimientos
                </p>
              </div>
            </div>

            {activeWorkspaceId === personalWorkspace.id ? (
              <span className="rounded-md border border-slate-900 bg-slate-900 px-3 py-1.5 text-xs font-medium text-white dark:border-slate-200 dark:bg-slate-100 dark:text-slate-900">
                Espacio activo
              </span>
            ) : (
              <button
                type="button"
                onClick={() => onSelectWorkspace(personalWorkspace.id)}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Cambiar a espacio personal
              </button>
            )}
          </div>
        </section>
      )}

      {/* Create or Join Household */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <form
          onSubmit={(e) => void handleCreateHousehold(e)}
          className="rounded-lg border border-slate-200 bg-white p-5 space-y-3 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="flex items-center gap-2">
            <Plus className="h-4 w-4 text-slate-500 dark:text-slate-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Crear un nuevo hogar
            </h2>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Reúne en un mismo libro compartido las cuentas de tu pareja, familia o compañeros de piso.
          </p>
          <input
            type="text"
            required
            minLength={2}
            maxLength={60}
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Ej: Casa Villaluz, Piso Centro..."
            className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-slate-400"
          />
          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
            <input
              type="checkbox"
              checked={copyRules}
              onChange={(e) => setCopyRules(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900 dark:border-slate-700 dark:bg-slate-800"
            />
            Copiar las reglas y categorías de mi espacio actual
          </label>
          <button
            type="submit"
            disabled={busy || newName.trim().length < 2}
            className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-40 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white"
          >
            <Home className="h-3.5 w-3.5" />
            Crear hogar
          </button>
        </form>

        <form
          onSubmit={(e) => void handleJoinHousehold(e)}
          className="rounded-lg border border-slate-200 bg-white p-5 space-y-3 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-slate-500 dark:text-slate-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Unirse a un hogar existente
            </h2>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Pide el código de invitación al responsable del hogar e introdúcelo aquí para compartir gastos.
          </p>
          <input
            type="text"
            required
            value={inviteCodeInput}
            onChange={(e) => setInviteCodeInput(e.target.value.toUpperCase())}
            placeholder="Ej: HOGAR-XXXX-XXXX"
            className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-slate-400"
          />
          <button
            type="submit"
            disabled={busy || !inviteCodeInput.trim()}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <UserPlus className="h-3.5 w-3.5" />
            Unirse con código
          </button>
        </form>
      </div>

      {/* Existing Households List */}
      <section className="space-y-4">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Tus hogares compartidos ({households.length})
        </h2>

        {households.length === 0 ? (
          <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
            Todavía no perteneces a ningún hogar compartido. Crea uno arriba o únete con un código de invitación.
          </div>
        ) : (
          households.map((hh) => {
            const isActive = activeWorkspaceId === hh.id;
            const canManage = hh.ownerUserId === currentUser.id || currentUser.role === 'admin';
            return (
              <div
                key={hh.id}
                className="rounded-lg border border-slate-200 bg-white p-5 space-y-4 dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4 dark:border-slate-800">
                  <div className="flex items-center gap-3">
                    <div className="flex h-9 w-9 items-center justify-center rounded-md bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
                      <Home className="h-4 w-4" />
                    </div>
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {hh.name}
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                        {hh.memberCount} {hh.memberCount === 1 ? 'miembro' : 'miembros'} ·{' '}
                        {hh.transactionCount} movimientos
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {isActive ? (
                      <span className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white dark:bg-slate-100 dark:text-slate-900">
                        Hogar activo
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onSelectWorkspace(hh.id)}
                        className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                      >
                        Abrir este hogar
                      </button>
                    )}

                    {canManage &&
                      (confirmDeleteId === hh.id ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleDeleteHousehold(hh.id, hh.name)}
                            className="rounded-md bg-red-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-red-700"
                          >
                            Confirmar borrado
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-600 dark:border-slate-700 dark:text-slate-300"
                          >
                            Cancelar
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(hh.id)}
                          className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                          aria-label={`Eliminar hogar ${hh.name}`}
                          title="Eliminar hogar"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      ))}
                  </div>
                </div>

                {/* Invite Code Bar (visible to owner / admin) */}
                {hh.inviteCode && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-950/50">
                    <div className="text-xs">
                      <span className="text-slate-500 dark:text-slate-400">Código de invitación: </span>
                      <code className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {hh.inviteCode}
                      </code>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void copyInviteCode(hh.id, hh.inviteCode!)}
                        className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                      >
                        {copiedId === hh.id ? (
                          <>
                            <Check className="h-3 w-3 text-emerald-600" />
                            Copiado
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" />
                            Copiar
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleRegenerateCode(hh.id)}
                        className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                        title="Generar un nuevo código e invalidar el anterior"
                      >
                        <RefreshCw className="h-3 w-3" />
                        Renovar
                      </button>
                    </div>
                  </div>
                )}

                {/* Members List */}
                <div className="space-y-2">
                  <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Miembros con acceso
                  </div>
                  <div className="divide-y divide-slate-100 rounded-md border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                    {hh.members.map((m) => (
                      <div
                        key={m.userId}
                        className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className="h-2.5 w-2.5 rounded-xs shrink-0"
                            style={{ backgroundColor: m.color }}
                          />
                          <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                            {m.displayName}
                          </span>
                          <span className="font-mono text-[11px] text-slate-400 dark:text-slate-500">
                            @{m.username}
                          </span>
                          {m.role === 'owner' && (
                            <span className="text-[11px] text-slate-500 dark:text-slate-400">
                              · Responsable
                            </span>
                          )}
                        </div>

                        {hh.members.length > 1 &&
                          (canManage || m.userId === currentUser.id) && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void handleRemoveMember(hh.id, m.userId, m.displayName)
                              }
                              className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] text-slate-500 hover:bg-red-50 hover:text-red-700 dark:text-slate-400 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                            >
                              <LogOut className="h-3 w-3" />
                              {m.userId === currentUser.id ? 'Salir' : 'Quitar'}
                            </button>
                          )}
                      </div>
                    ))}
                  </div>
                </div>

                {/* Add Member by Username (owner / admin) */}
                {canManage && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleAddMember(hh.id);
                    }}
                    className="flex flex-wrap items-center gap-2 pt-1"
                  >
                    <input
                      type="text"
                      value={memberUsernameByWs[hh.id] || ''}
                      onChange={(e) =>
                        setMemberUsernameByWs((prev) => ({ ...prev, [hh.id]: e.target.value }))
                      }
                      placeholder="Añadir miembro por nombre de usuario..."
                      className="flex-1 min-w-[200px] rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-slate-400"
                    />
                    <button
                      type="submit"
                      disabled={busy || !(memberUsernameByWs[hh.id] || '').trim()}
                      className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-40 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white"
                    >
                      <UserPlus className="h-3.5 w-3.5" />
                      Añadir usuario
                    </button>
                  </form>
                )}
              </div>
            );
          })
        )}
      </section>
    </div>
  );
};
