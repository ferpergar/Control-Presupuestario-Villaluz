import type { CategoryGroup, CategoryItem } from './types.ts';

export const CATEGORY_COLOR_PALETTE = [
  '#2563EB',
  '#16A34A',
  '#0891B2',
  '#D97706',
  '#7C3AED',
  '#DC2626',
  '#EC4899',
  '#9333EA',
  '#059669',
  '#0D9488',
  '#EA580C',
  '#4F46E5',
  '#475569',
  '#64748B',
] as const;

export const DEFAULT_CATEGORY_GROUPS: CategoryGroup[] = [
  { id: 'grp_vivienda', name: 'Vivienda y hogar', color: '#2563EB', kind: 'expense', isSystem: true },
  { id: 'grp_alimentacion', name: 'Alimentación', color: '#16A34A', kind: 'expense', isSystem: true },
  { id: 'grp_transporte', name: 'Transporte y vehículo', color: '#0891B2', kind: 'expense', isSystem: true },
  { id: 'grp_ocio', name: 'Ocio y estilo de vida', color: '#D97706', kind: 'expense', isSystem: true },
  { id: 'grp_compras', name: 'Compras personales', color: '#7C3AED', kind: 'expense', isSystem: true },
  { id: 'grp_salud', name: 'Salud y bienestar', color: '#DC2626', kind: 'expense', isSystem: true },
  { id: 'grp_familia', name: 'Familia, formación y mascotas', color: '#EC4899', kind: 'expense', isSystem: true },
  { id: 'grp_finanzas', name: 'Finanzas y obligaciones', color: '#9333EA', kind: 'expense', isSystem: true },
  { id: 'grp_ingresos', name: 'Ingresos', color: '#059669', kind: 'income', isSystem: true },
  { id: 'grp_otros', name: 'Otros gastos', color: '#64748B', kind: 'expense', isSystem: true },
];

export const DEFAULT_CATEGORIES: CategoryItem[] = [
  // Vivienda y hogar
  {
    id: 'cat_alquiler_hipoteca',
    name: 'Alquiler, hipoteca y comunidad',
    groupId: 'grp_vivienda',
    color: '#1D4ED8',
    kind: 'expense',
    isSystem: true,
  },
  {
    id: 'cat_suministros',
    name: 'Luz, gas y agua',
    groupId: 'grp_vivienda',
    color: '#2563EB',
    kind: 'expense',
    isSystem: true,
  },
  {
    id: 'cat_telecom',
    name: 'Fibra y móvil',
    groupId: 'grp_vivienda',
    color: '#3B82F6',
    kind: 'expense',
    isSystem: true,
  },
  {
    id: 'cat_hogar_mantenimiento',
    name: 'Muebles, reformas y mantenimiento',
    groupId: 'grp_vivienda',
    color: '#60A5FA',
    kind: 'expense',
    isSystem: true,
  },

  // Alimentación
  {
    id: 'cat_supermercados',
    name: 'Supermercados y mercado',
    groupId: 'grp_alimentacion',
    color: '#16A34A',
    kind: 'expense',
    isSystem: true,
  },
  {
    id: 'cat_restaurantes',
    name: 'Restaurantes, bares y cafeterías',
    groupId: 'grp_alimentacion',
    color: '#22C55E',
    kind: 'expense',
    isSystem: true,
  },
  {
    id: 'cat_delivery',
    name: 'Comida a domicilio',
    groupId: 'grp_alimentacion',
    color: '#15803D',
    kind: 'expense',
    isSystem: true,
  },

  // Transporte y vehículo
  {
    id: 'cat_combustible',
    name: 'Combustible y recarga',
    groupId: 'grp_transporte',
    color: '#0891B2',
    kind: 'expense',
    isSystem: true,
  },
  {
    id: 'cat_transporte_publico',
    name: 'Transporte público, tren y VTC',
    groupId: 'grp_transporte',
    color: '#06B6D4',
    kind: 'expense',
    isSystem: true,
  },
  {
    id: 'cat_vehiculo',
    name: 'Vehículo y seguros auto',
    groupId: 'grp_transporte',
    color: '#0E7490',
    kind: 'expense',
    isSystem: true,
  },

  // Ocio y estilo de vida
  {
    id: 'cat_suscripciones',
    name: 'Suscripciones digitales y streaming',
    groupId: 'grp_ocio',
    color: '#D97706',
    kind: 'expense',
    isSystem: true,
  },
  {
    id: 'cat_cultura',
    name: 'Cultura, cine y eventos',
    groupId: 'grp_ocio',
    color: '#F59E0B',
    kind: 'expense',
    isSystem: true,
  },
  {
    id: 'cat_viajes',
    name: 'Viajes y alojamiento',
    groupId: 'grp_ocio',
    color: '#EA580C',
    kind: 'expense',
    isSystem: true,
  },
  {
    id: 'cat_deporte',
    name: 'Deporte y gimnasio',
    groupId: 'grp_ocio',
    color: '#B45309',
    kind: 'expense',
    isSystem: true,
  },

  // Compras personales
  {
    id: 'cat_ropa',
    name: 'Ropa y calzado',
    groupId: 'grp_compras',
    color: '#7C3AED',
    kind: 'expense',
    isSystem: true,
  },
  {
    id: 'cat_tecnologia',
    name: 'Tecnología y electrónica',
    groupId: 'grp_compras',
    color: '#6D28D9',
    kind: 'expense',
    isSystem: true,
  },
  {
    id: 'cat_regalos',
    name: 'Regalos y celebraciones',
    groupId: 'grp_compras',
    color: '#8B5CF6',
    kind: 'expense',
    isSystem: true,
  },

  // Salud y bienestar
  {
    id: 'cat_farmacia',
    name: 'Farmacia y óptica',
    groupId: 'grp_salud',
    color: '#DC2626',
    kind: 'expense',
    isSystem: true,
  },
  {
    id: 'cat_medicos',
    name: 'Médicos, dentista y seguro salud',
    groupId: 'grp_salud',
    color: '#EF4444',
    kind: 'expense',
    isSystem: true,
  },
  {
    id: 'cat_cuidado_personal',
    name: 'Peluquería y cuidado personal',
    groupId: 'grp_salud',
    color: '#B91C1C',
    kind: 'expense',
    isSystem: true,
  },

  // Familia, formación y mascotas
  {
    id: 'cat_educacion',
    name: 'Educación y formación',
    groupId: 'grp_familia',
    color: '#DB2777',
    kind: 'expense',
    isSystem: true,
  },
  {
    id: 'cat_mascotas',
    name: 'Mascotas',
    groupId: 'grp_familia',
    color: '#EC4899',
    kind: 'expense',
    isSystem: true,
  },
  {
    id: 'cat_familia_hijos',
    name: 'Familia e hijos',
    groupId: 'grp_familia',
    color: '#BE185D',
    kind: 'expense',
    isSystem: true,
  },

  // Finanzas y obligaciones
  {
    id: 'cat_impuestos',
    name: 'Impuestos, tasas y multas',
    groupId: 'grp_finanzas',
    color: '#9333EA',
    kind: 'expense',
    isSystem: true,
  },
  {
    id: 'cat_comisiones_seguros',
    name: 'Seguros y comisiones bancarias',
    groupId: 'grp_finanzas',
    color: '#A855F7',
    kind: 'expense',
    isSystem: true,
  },
  {
    id: 'cat_ahorro_inversion',
    name: 'Ahorro e inversión',
    groupId: 'grp_finanzas',
    color: '#4F46E5',
    kind: 'expense',
    isSystem: true,
  },
  {
    id: 'cat_transferencias',
    name: 'Transferencias y Bizum',
    groupId: 'grp_finanzas',
    color: '#475569',
    kind: 'transfer',
    isSystem: true,
  },

  // Ingresos
  {
    id: 'cat_nomina',
    name: 'Nómina y pensión',
    groupId: 'grp_ingresos',
    color: '#059669',
    kind: 'income',
    isSystem: true,
  },
  {
    id: 'cat_otros_ingresos',
    name: 'Devoluciones, intereses y otros ingresos',
    groupId: 'grp_ingresos',
    color: '#10B981',
    kind: 'income',
    isSystem: true,
  },

  // Otros gastos
  {
    id: 'cat_otros',
    name: 'Otros gastos',
    groupId: 'grp_otros',
    color: '#64748B',
    kind: 'expense',
    isSystem: true,
  },
];

export const LEGACY_CATEGORY_MAP: Record<string, string> = {
  'Supermercado y alimentación': 'Supermercados y mercado',
  'Vivienda y suministros': 'Luz, gas y agua',
  'Restauración y ocio': 'Restaurantes, bares y cafeterías',
  'Transporte y combustible': 'Transporte público, tren y VTC',
  'Compras y hogar': 'Muebles, reformas y mantenimiento',
  'Salud y farmacia': 'Farmacia y óptica',
  'Transferencias y Bizum': 'Transferencias y Bizum',
  'Impuestos y comisiones': 'Impuestos, tasas y multas',
  'Ingresos y nómina': 'Nómina y pensión',
  'Otros gastos': 'Otros gastos',
};
