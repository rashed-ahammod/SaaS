/**
 * The product's modules, and which ones a company has switched on
 * (reshape plan W0, "per-tenant module switch").
 *
 * One company wants payroll and nothing else; another runs its sales on it too.
 * A tenant's `enabled_modules` says which modules its menus show. NULL, the
 * value every company created so far has, means all of them.
 *
 * This hides screens; it does not take permissions away. The API checks the
 * same permissions on every request whether a module is shown or not, so
 * switching one on later needs no migration and no data fix - rule 6 of the
 * reshape plan: we hide what we do not show, we do not delete it.
 *
 * The portal's screen list carries the same keys (Frontend/web/src/lib/portal-guide.ts),
 * which is what makes a module disappear from the menu.
 */
export const MODULE_KEYS = [
  'people', // employees, organization, users, joining and leaving
  'time', // attendance, leave, approvals, holiday calendar
  'payroll', // runs, items, payroll setup, payslips
  'finance', // books, bills, payments, VAT, bank, budgets, month close
  'assets', // fixed assets
  'procurement', // requisitions, purchase orders
  'crm', // leads, customers, opportunities, territories, forecast
  'sales', // quotations, orders, catalogue, stock
  'support', // support tickets
  'hiring', // vacancies, applicants, CV screening
  'performance', // review cycles
  'commissions', // sales commission
  'gates', // the pilot gate screens (parallel run, go/no-go)
] as const;

export type ModuleKey = (typeof MODULE_KEYS)[number];

/**
 * What a company sees when it has not chosen: everything. A company that has
 * chosen keeps its own list, and `admin` screens (settings, audit log,
 * integrations, AI) are never part of the choice - every company needs them.
 */
export const ALL_MODULES: ModuleKey[] = [...MODULE_KEYS];

export function isModuleKey(value: string): value is ModuleKey {
  return (MODULE_KEYS as readonly string[]).includes(value);
}

/** The stored list, or every module when the company has not chosen. */
export function resolveModules(stored: string[] | null): ModuleKey[] {
  if (!stored) return ALL_MODULES;
  const chosen = stored.filter(isModuleKey);
  return MODULE_KEYS.filter((key) => chosen.includes(key));
}
