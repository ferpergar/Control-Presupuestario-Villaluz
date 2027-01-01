import React, { useState } from 'react';
import { KeyRound, Lock, LogOut, ShieldCheck, User } from 'lucide-react';
import type { PublicUser, WorkspaceSummary } from '../shared/types.ts';
import {
  bootstrapAdminApi,
  changePasswordApi,
  loginApi,
  type AuthSessionResponse,
  type AuthStatusResponse,
} from '../lib/api.ts';

interface AuthGateViewProps {
  authStatus: AuthStatusResponse | null;
  pendingPasswordUser: PublicUser | null;
  onAuthenticated: (session: AuthSessionResponse) => void;
  onPasswordChanged: (user: PublicUser, workspaces: WorkspaceSummary[]) => void;
  onLogout: () => Promise<void>;
}

export const AuthGateView: React.FC<AuthGateViewProps> = ({
  authStatus,
  pendingPasswordUser,
  onAuthenticated,
  onPasswordChanged,
  onLogout,
}) => {
  const [username, setUsername] = useState(
    authStatus?.adminUsesEnvOneTimePassword ? authStatus.adminUsername : '',
  );
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const session = await loginApi(username.trim(), password);
      setPassword('');
      onAuthenticated(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo iniciar sesión.');
    } finally {
      setBusy(false);
    }
  }

  async function handleBootstrapAdmin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (newPassword.length < 8) {
      setError('La contraseña debe tener al menos 8 caracteres.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Las contraseñas no coinciden.');
      return;
    }
    setBusy(true);
    try {
      const session = await bootstrapAdminApi(newPassword);
      setNewPassword('');
      setConfirmPassword('');
      onAuthenticated(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo activar la cuenta administradora.');
    } finally {
      setBusy(false);
    }
  }

  async function handleForcedPasswordChange(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (newPassword.length < 8) {
      setError('La nueva contraseña debe tener al menos 8 caracteres.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Las contraseñas no coinciden.');
      return;
    }
    setBusy(true);
    try {
      const res = await changePasswordApi({ newPassword });
      setNewPassword('');
      setConfirmPassword('');
      onPasswordChanged(res.user, res.workspaces);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo actualizar la contraseña.');
    } finally {
      setBusy(false);
    }
  }

  // Case 1: Logged in with a one-time / temporary password -> forced password change
  if (pendingPasswordUser) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-7 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
              <KeyRound className="h-5 w-5" />
            </div>
            <div>
              <h1 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                Cambio obligatorio de contraseña
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Cuenta <strong className="font-semibold text-slate-800 dark:text-slate-200">{pendingPasswordUser.username}</strong>
              </p>
            </div>
          </div>

          <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs leading-relaxed text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-200">
            Has accedido con una clave de un solo uso. Elige ahora tu contraseña personal para desbloquear tu espacio y tus hogares.
          </p>

          {error && (
            <div className="mt-4 rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              {error}
            </div>
          )}

          <form onSubmit={(e) => void handleForcedPasswordChange(e)} className="mt-5 space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5 dark:text-slate-300">
                Nueva contraseña (mínimo 8 caracteres)
              </label>
              <input
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Introduce tu nueva contraseña"
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-slate-400"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5 dark:text-slate-300">
                Repite la nueva contraseña
              </label>
              <input
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Confirma tu contraseña"
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-slate-400"
              />
            </div>

            <div className="flex items-center justify-between gap-3 pt-2">
              <button
                type="button"
                onClick={() => void onLogout()}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <LogOut className="h-3.5 w-3.5" />
                Salir
              </button>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex flex-1 items-center justify-center gap-2 rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white"
              >
                {busy ? 'Guardando...' : 'Guardar contraseña y entrar'}
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  // Case 2: First-run admin activation when ADMIN_INITIAL_PASSWORD is not configured in server env
  if (authStatus?.needsAdminSetup) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-7 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <h1 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                Cuentas Villaluz
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Activación inicial del administrador
              </p>
            </div>
          </div>

          <p className="mt-4 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs leading-relaxed text-slate-700 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
            Primer arranque detectado. Configura ahora la contraseña definitiva para el administrador{' '}
            <strong className="font-semibold text-slate-900 dark:text-slate-100">
              {authStatus.adminUsername}
            </strong>
            . Este paso solo se muestra una vez y queda bloqueado tras activarlo.
          </p>

          {error && (
            <div className="mt-4 rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              {error}
            </div>
          )}

          <form onSubmit={(e) => void handleBootstrapAdmin(e)} className="mt-5 space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5 dark:text-slate-300">
                Usuario administrador
              </label>
              <input
                type="text"
                readOnly
                value={authStatus.adminUsername}
                className="w-full rounded-md border border-slate-200 bg-slate-100 px-3 py-2 text-sm font-medium text-slate-700 dark:border-slate-800 dark:bg-slate-800/70 dark:text-slate-300"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5 dark:text-slate-300">
                Contraseña nueva (mínimo 8 caracteres)
              </label>
              <input
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Elige una contraseña segura"
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-slate-400"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5 dark:text-slate-300">
                Confirmar contraseña
              </label>
              <input
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Repite la contraseña"
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-slate-400"
              />
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-md bg-slate-900 px-4 py-2.5 text-xs font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white"
            >
              {busy ? 'Activando cuenta...' : `Activar ${authStatus.adminUsername} y entrar`}
            </button>
          </form>
        </div>
      </div>
    );
  }

  // Case 3: Standard Login Screen
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-7 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900">
            <Lock className="h-5 w-5" />
          </div>
          <div>
            <h1 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
              Cuentas Villaluz
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Inicia sesión para acceder a tu espacio y a tus hogares
            </p>
          </div>
        </div>

        {authStatus?.adminUsesEnvOneTimePassword && (
          <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50/70 px-3.5 py-2.5 text-xs leading-relaxed text-blue-900 dark:border-blue-900/50 dark:bg-blue-950/40 dark:text-blue-200">
            Entra como <strong>{authStatus.adminUsername}</strong> con la clave inicial de un solo uso configurada en el servidor (`ADMIN_INITIAL_PASSWORD`). Se te pedirá cambiarla al instante.
          </div>
        )}

        {error && (
          <div className="mt-4 rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
            {error}
          </div>
        )}

        <form onSubmit={(e) => void handleLogin(e)} className="mt-5 space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5 dark:text-slate-300">
              Usuario
            </label>
            <div className="relative">
              <User className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
              <input
                type="text"
                autoComplete="username"
                required
                autoFocus
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Ej: FerPerGar"
                className="w-full rounded-md border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-slate-400"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5 dark:text-slate-300">
              Contraseña
            </label>
            <div className="relative">
              <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
              <input
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Tu contraseña"
                className="w-full rounded-md border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-slate-400"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-md bg-slate-900 px-4 py-2.5 text-xs font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white"
          >
            {busy ? 'Entrando...' : 'Iniciar sesión'}
          </button>
        </form>

        <p className="mt-5 text-center text-[11px] text-slate-400 dark:text-slate-500">
          ¿No tienes cuenta o has olvidado tu contraseña? Pide acceso al administrador ({authStatus?.adminUsername || 'FerPerGar'}).
        </p>
      </div>
    </div>
  );
};
