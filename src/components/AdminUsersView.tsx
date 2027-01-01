import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  KeyRound,
  Plus,
  Shield,
  Trash2,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import type { PublicUser, UserRole, WorkspaceSummary } from '../shared/types.ts';
import {
  createAdminUserApi,
  deleteAdminUserApi,
  fetchAdminUsersApi,
  resetAdminUserPasswordApi,
  updateAdminUserApi,
  type AdminUserRow,
} from '../lib/api.ts';

interface AdminUsersViewProps {
  currentUser: PublicUser;
  households: WorkspaceSummary[];
  onRefreshWorkspaces: () => Promise<void>;
}

export const AdminUsersView: React.FC<AdminUsersViewProps> = ({
  currentUser,
  households,
  onRefreshWorkspaces,
}) => {
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Create user form
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<UserRole>('user');
  const [customTempPassword, setCustomTempPassword] = useState('');
  const [addToHouseholdId, setAddToHouseholdId] = useState('');

  // Revealed one-time password banner
  const [revealedCredential, setRevealedCredential] = useState<{
    username: string;
    password: string;
    reason: string;
  } | null>(null);
  const [copiedPwd, setCopiedPwd] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const loadUsers = useCallback(async () => {
    setError(null);
    try {
      const res = await fetchAdminUsersApi();
      setUsers(res.users);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudieron cargar las cuentas.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    if (!username.trim()) return;
    setError(null);
    setBusy(true);
    try {
      const res = await createAdminUserApi({
        username: username.trim(),
        displayName: displayName.trim() || username.trim(),
        role,
        temporaryPassword: customTempPassword.trim() || undefined,
        addToHouseholdId: addToHouseholdId || undefined,
      });
      setRevealedCredential({
        username: res.user.username,
        password: res.oneTimePassword,
        reason: 'Cuenta creada con clave temporal de un solo uso',
      });
      setCopiedPwd(false);
      setUsername('');
      setDisplayName('');
      setRole('user');
      setCustomTempPassword('');
      setAddToHouseholdId('');
      await loadUsers();
      if (addToHouseholdId) {
        await onRefreshWorkspaces();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo crear la cuenta.');
    } finally {
      setBusy(false);
    }
  }

  async function handleResetPassword(user: AdminUserRow) {
    setError(null);
    setBusy(true);
    try {
      const res = await resetAdminUserPasswordApi(user.id);
      setRevealedCredential({
        username: res.user.username,
        password: res.oneTimePassword,
        reason: 'Contraseña restablecida (clave de un solo uso)',
      });
      setCopiedPwd(false);
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo restablecer la contraseña.');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleActive(user: AdminUserRow) {
    setError(null);
    setBusy(true);
    try {
      await updateAdminUserApi(user.id, { active: !user.active });
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo actualizar el estado de la cuenta.');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleRole(user: AdminUserRow) {
    setError(null);
    setBusy(true);
    try {
      await updateAdminUserApi(user.id, { role: user.role === 'admin' ? 'user' : 'admin' });
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cambiar el rol.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteUser(userId: string) {
    setError(null);
    setBusy(true);
    try {
      await deleteAdminUserApi(userId);
      setConfirmDeleteId(null);
      await loadUsers();
      await onRefreshWorkspaces();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo eliminar la cuenta.');
    } finally {
      setBusy(false);
    }
  }

  async function copyPassword(pwd: string) {
    try {
      await navigator.clipboard.writeText(pwd);
      setCopiedPwd(true);
      setTimeout(() => setCopiedPwd(false), 2000);
    } catch {
      // Clipboard API unavailable
    }
  }

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-4 dark:border-slate-800">
        <div className="flex items-center gap-2">
          <Shield className="h-5 w-5 text-slate-700 dark:text-slate-300" />
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Gestión de cuentas y contraseñas
          </h1>
        </div>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Crea usuarios con claves temporales de un solo uso (deberán cambiarla al iniciar sesión), restablece contraseñas o gestiona accesos.
        </p>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
          {error}
        </div>
      )}

      {/* One-time Password Reveal Banner */}
      {revealedCredential && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/40">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-amber-950 dark:text-amber-200">
                {revealedCredential.reason}
              </div>
              <p className="text-xs text-amber-900 dark:text-amber-300">
                Entrega estas credenciales a{' '}
                <strong className="font-semibold">{revealedCredential.username}</strong>. Solo se muestran una vez y el sistema le obligará a cambiarla en su primer acceso:
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <code className="rounded border border-amber-300 bg-white px-3 py-1.5 font-mono text-sm font-semibold text-slate-900 dark:border-amber-800 dark:bg-slate-900 dark:text-slate-100">
                  {revealedCredential.password}
                </code>
                <button
                  type="button"
                  onClick={() => void copyPassword(revealedCredential.password)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-amber-400 bg-white px-3 py-1.5 text-xs font-medium text-amber-950 hover:bg-amber-100 dark:border-amber-700 dark:bg-slate-900 dark:text-amber-200 dark:hover:bg-slate-800"
                >
                  {copiedPwd ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                      Copiada
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      Copiar clave
                    </>
                  )}
                </button>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setRevealedCredential(null)}
              className="rounded p-1 text-amber-700 hover:bg-amber-100 dark:text-amber-300 dark:hover:bg-amber-900/50"
              aria-label="Cerrar aviso de clave"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Create New Account Form */}
      <form
        onSubmit={(e) => void handleCreateUser(e)}
        className="rounded-lg border border-slate-200 bg-white p-5 space-y-4 dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="flex items-center gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
          <Plus className="h-4 w-4 text-slate-500 dark:text-slate-400" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Crear nueva cuenta de usuario
          </h2>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1 dark:text-slate-300">
              Usuario (login)
            </label>
            <input
              type="text"
              required
              minLength={3}
              maxLength={32}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Ej: AleVillaluz"
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-slate-400"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1 dark:text-slate-300">
              Nombre visible
            </label>
            <input
              type="text"
              maxLength={60}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Ej: Ale"
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-slate-400"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1 dark:text-slate-300">
              Rol
            </label>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value === 'admin' ? 'admin' : 'user')}
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-slate-400"
            >
              <option value="user">Usuario estándar</option>
              <option value="admin">Administrador</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1 dark:text-slate-300">
              Hogar inicial (opcional)
            </label>
            <select
              value={addToHouseholdId}
              onChange={(e) => setAddToHouseholdId(e.target.value)}
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-slate-400"
            >
              <option value="">Solo espacio personal</option>
              {households.map((hh) => (
                <option key={hh.id} value={hh.id}>
                  Añadir a {hh.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1 dark:text-slate-300">
              Clave 1 uso (opcional)
            </label>
            <input
              type="text"
              value={customTempPassword}
              onChange={(e) => setCustomTempPassword(e.target.value)}
              placeholder="Vacío = generar automática"
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-slate-400"
            />
          </div>
        </div>

        <div className="flex items-center justify-between gap-4 pt-1">
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Cada cuenta recibe su propio espacio privado y deberá cambiar la clave temporal en su primer inicio de sesión.
          </p>
          <button
            type="submit"
            disabled={busy || username.trim().length < 3}
            className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap shrink-0 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white"
          >
            <Plus className="h-3.5 w-3.5" />
            Crear cuenta
          </button>
        </div>
      </form>

      {/* Users Table */}
      <div className="overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        {loading ? (
          <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
            Cargando usuarios...
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                  <th className="px-4 py-2.5 font-medium">Usuario</th>
                  <th className="px-4 py-2.5 font-medium">Rol</th>
                  <th className="px-4 py-2.5 font-medium">Estado</th>
                  <th className="px-4 py-2.5 font-medium text-right">Hogares</th>
                  <th className="px-4 py-2.5 font-medium text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {users.map((u) => {
                  const isSelf = u.id === currentUser.id;
                  return (
                    <tr key={u.id} className={!u.active ? 'opacity-55' : undefined}>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          <span
                            className="h-2.5 w-2.5 rounded-xs shrink-0"
                            style={{ backgroundColor: u.color }}
                          />
                          <div>
                            <div className="font-semibold text-slate-900 dark:text-slate-100">
                              {u.displayName}
                              {isSelf && (
                                <span className="ml-1.5 text-[11px] font-normal text-slate-400">
                                  (tú)
                                </span>
                              )}
                            </div>
                            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                              @{u.username}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className="font-medium text-slate-700 dark:text-slate-300">
                          {u.role === 'admin' ? 'Administrador' : 'Usuario'}
                        </span>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {!u.active ? (
                          <span className="text-red-700 dark:text-red-400">Desactivada</span>
                        ) : u.mustChangePassword ? (
                          <span className="text-amber-700 dark:text-amber-400">
                            Pendiente cambio de clave
                          </span>
                        ) : (
                          <span className="text-emerald-700 dark:text-emerald-400">Activa</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-mono-tabular text-slate-600 dark:text-slate-400">
                        {u.householdCount}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleResetPassword(u)}
                            className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                            title="Generar nueva clave temporal de un solo uso"
                          >
                            <KeyRound className="h-3 w-3" />
                            Reset clave
                          </button>

                          {!isSelf && (
                            <>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleToggleRole(u)}
                                className="rounded border border-slate-200 px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                              >
                                {u.role === 'admin' ? 'Quitar admin' : 'Hacer admin'}
                              </button>

                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleToggleActive(u)}
                                className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                                title={u.active ? 'Desactivar cuenta' : 'Reactivar cuenta'}
                                aria-label={u.active ? `Desactivar ${u.username}` : `Reactivar ${u.username}`}
                              >
                                {u.active ? (
                                  <UserX className="h-3.5 w-3.5" />
                                ) : (
                                  <UserCheck className="h-3.5 w-3.5" />
                                )}
                              </button>

                              {confirmDeleteId === u.id ? (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleDeleteUser(u.id)}
                                  className="rounded bg-red-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-red-700"
                                >
                                  Confirmar
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => setConfirmDeleteId(u.id)}
                                  className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                                  aria-label={`Eliminar ${u.username}`}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
