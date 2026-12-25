import type { StaffRole } from '../../generated/prisma/enums.ts';

const all = [
  'products:read', 'products:write', 'inventory:read', 'inventory:write', 'orders:read', 'orders:write',
  'customers:read', 'customers:write', 'customers:export', 'settings:read', 'settings:write', 'marketing:read', 'marketing:write',
  'support:read', 'support:write', 'reports:read', 'staff:write', 'audit:read',
] as const;
export type Permission = (typeof all)[number];

/** Single source of truth for staff access; documented in docs/SECURITY.md. */
const matrix: Record<StaffRole, readonly Permission[]> = {
  OWNER: all,
  ADMIN: all.filter((p) => p !== 'staff:write'),
  PRODUCT_MANAGER: ['products:read', 'products:write', 'inventory:read'],
  INVENTORY_MANAGER: ['products:read', 'inventory:read', 'inventory:write'],
  ORDER_MANAGER: ['orders:read', 'orders:write', 'products:read', 'inventory:read', 'customers:read'],
  CUSTOMER_SUPPORT: ['orders:read', 'customers:read', 'support:read', 'support:write'],
  MARKETING_MANAGER: ['products:read', 'marketing:read', 'marketing:write'],
  REPORT_VIEWER: ['reports:read'],
};

export const permissionsFor = (roles: readonly StaffRole[]): Permission[] => [...new Set(roles.flatMap((r) => matrix[r]))];
