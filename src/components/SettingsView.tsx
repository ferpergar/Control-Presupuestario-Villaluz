import React from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import type { AppSettings, ThemePreference } from '../shared/types.ts';

interface SettingsViewProps {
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
  settings,
  storagePath,
  onUpdateSettings,
}) => {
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
            Configura cómo se calculan los totales mensuales en el resumen y en el libro de movimientos.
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
                Evita que los traspasos entre cuentas propias o envíos internos de Ale y Fer inflen el gasto total del mes.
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

      {/* Información del servidor */}
      <section className="rounded-lg border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Almacenamiento en servidor propio
        </h2>
        <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
          Todas las preferencias, reglas y movimientos se guardan localmente en{' '}
          <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-800 dark:bg-slate-800 dark:text-slate-200">
            {storagePath || 'data/cuentas-villaluz-ledger.json'}
          </code>
          .
        </p>
      </section>
    </div>
  );
};
