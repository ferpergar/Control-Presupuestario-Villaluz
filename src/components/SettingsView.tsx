import React, { useState } from 'react';
import { KeyRound, Monitor, Moon, Sun } from 'lucide-react';
import type { AppSettings, PublicUser, ThemePreference } from '../shared/types.ts';
import { changePasswordApi } from '../lib/api.ts';

interface SettingsViewProps {
  currentUser: PublicUser;
  settings: AppSettings;
  storagePath: string;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
}

const THEME_OPTIONS: {
  id: ThemePreference;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  {
    id: 'light',
    label: 'Modo claro',
    description: 'Fondo claro neutro de alto contraste para uso diurno.',
    icon: Sun,
  },
  {
    id: 'dark',
    label: 'Modo oscuro',
    description: 'Superficies oscuras de pizarra para reducir la fatiga visual.',
    icon: Moon,
  },
  {
    id: 'system',
    label: 'Según el sistema',
    description: 'Se adapta automáticamente a la preferencia de tu dispositivo.',
    icon: Monitor,
  },
];

export const SettingsView: React.FC<SettingsViewProps> = ({
  currentUser,
  settings,
  storagePath,
  onUpdateSettings,
}) => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwdBusy, setPwdBusy] = useState(false);
  const [pwdError, setPwdError] = useState<string | null>(null);
  const [pwdSuccess, setPwdSuccess] = useState<string | null>(null);

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setPwdError(null);
    setPwdSuccess(null);

    if (newPassword.length < 8) {
      setPwdError('La nueva contraseña debe tener al menos 8 caracteres.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwdError('Las contraseñas nuevas no coinciden.');
      return;
    }

    setPwdBusy(true);
    try {
      await changePasswordApi({ currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPwdSuccess('Contraseña actualizada correctamente. Las demás sesiones abiertas se han cerrado.');
    } catch (err) {
      setPwdError(err instanceof Error ? err.message : 'No se pudo cambiar la contraseña.');
    } finally {
      setPwdBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Apariencia / Tema */}
      <section className="rounded-lg border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-slate-100 pb-4 dark:border-slate-800">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Apariencia</h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Elige el tema visual de Cuentas Villaluz. La preferencia se guarda localmente y en tu servidor propio.
          </p>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
          {THEME_OPTIONS.map((option) => {
            const Icon = option.icon;
            const active = settings.theme === option.id;
            return (
              <button
                key={option.id}
                type="button"
                onClick={() => void onUpdateSettings({ theme: option.id })}
                aria-pressed={active}
                className={`flex flex-col items-start rounded-md border p-4 text-left transition-colors ${
                  active
                    ? 'border-slate-900 bg-slate-50 dark:border-slate-100 dark:bg-slate-800/80'
                    : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700'
                }`}
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                    <Icon className="h-4 w-4 text-slate-600 dark:text-slate-300" />
                    {option.label}
                  </span>
                  {active && (
                    <span className="text-[11px] font-medium text-slate-900 dark:text-slate-100">
                      Activo
                    </span>
                  )}
                </div>
                <p className="mt-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                  {option.description}
                </p>
              </button>
            );
          })}
        </div>
      </section>

      {/* Preferencias de cálculo */}
      <section className="rounded-lg border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-slate-100 pb-4 dark:border-slate-800">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Cálculo de gastos y divisa
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Configura cómo se calculan los totales mensuales en el espacio activo.
          </p>
        </div>

        <div className="mt-5 space-y-5">
          <label className="flex cursor-pointer items-start gap-3">
            <input
              type="checkbox"
              checked={settings.excludeTransfersFromSpending}
              onChange={(e) =>
                void onUpdateSettings({ excludeTransfersFromSpending: e.target.checked })
              }
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
            <div>
              <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                Ocultar traspasos y Bizum del gasto mensual
              </div>
              <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Evita que los traspasos entre cuentas propias o envíos internos entre miembros del hogar inflen el gasto total del mes.
              </div>
            </div>
          </label>

          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-100 pt-4 dark:border-slate-800">
            <div>
              <label
                htmlFor="currency-symbol-select"
                className="text-sm font-medium text-slate-900 dark:text-slate-100"
              >
                Símbolo de divisa mostrado
              </label>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Se utiliza en todos los KPIs, tablas y gráficos de evolución.
              </p>
            </div>
            <select
              id="currency-symbol-select"
              value={settings.currencySymbol}
              onChange={(e) => void onUpdateSettings({ currencySymbol: e.target.value })}
              className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:border-slate-400"
            >
              <option value="€">€ — Euro (EUR)</option>
              <option value="$">$ — Dólar (USD)</option>
              <option value="£">£ — Libra (GBP)</option>
            </select>
          </div>
        </div>
      </section>

      {/* Seguridad y contraseña */}
      <section className="rounded-lg border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2 border-b border-slate-100 pb-4 dark:border-slate-800">
          <KeyRound className="h-4 w-4 text-slate-600 dark:text-slate-300" />
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Seguridad y contraseña
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Actualiza la contraseña de tu cuenta <span className="font-mono">@{currentUser.username}</span>.
            </p>
          </div>
        </div>

        {pwdError && (
          <div className="mt-4 rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
            {pwdError}
          </div>
        )}

        {pwdSuccess && (
          <div className="mt-4 rounded-md border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
            {pwdSuccess}
          </div>
        )}

        <form onSubmit={(e) => void handleChangePassword(e)} className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Contraseña actual
            </label>
            <input
              type="password"
              autoComplete="current-password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-slate-400"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Nueva contraseña (mín. 8)
            </label>
            <input
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-slate-400"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Repetir nueva contraseña
            </label>
            <input
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-slate-400"
            />
          </div>
          <div className="sm:col-span-3 flex justify-end pt-1">
            <button
              type="submit"
              disabled={pwdBusy}
              className="rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white"
            >
              {pwdBusy ? 'Guardando...' : 'Cambiar contraseña'}
            </button>
          </div>
        </form>
      </section>

      {/* Información del servidor */}
      <section className="rounded-lg border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Almacenamiento en servidor propio
        </h2>
        <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
          Todas las cuentas, hogares, reglas y movimientos se guardan localmente en{' '}
          <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-800 dark:bg-slate-800 dark:text-slate-200">
            {storagePath || 'data/cuentas-villaluz-ledger.json'}
          </code>
          .
        </p>
      </section>
    </div>
  );
};
