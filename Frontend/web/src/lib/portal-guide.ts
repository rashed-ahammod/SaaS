/**
 * Every screen of the HR & Admin portal, in one list: the label it shows, the
 * permissions that open it, its icon, and the plain-language guide the screen
 * explains itself with ("what is this for", "how it works", "where to next").
 *
 * One list feeds four things, so they can never drift apart:
 *   - the sidebar (groups, order, what a role may see)
 *   - the search box (Ctrl+K) over screen names and purposes
 *   - the breadcrumb and page guide on every screen
 *   - "where to next" links between related screens
 *
 * Text keys: 'g.<id>.purpose' (one sentence), 'g.<id>.s1'…'s4' (the steps the
 * screen's work takes). Both live in lib/portal-text/guide.ts in Bangla and
 * English. A screen with no steps shows its purpose alone.
 */

export interface Screen {
  /** Short id, used for the text keys ('g.<id>.purpose'). */
  id: string;
  href: string;
  /** Label key, the same one the sidebar shows (e.g. 'p.nav.employees'). */
  key: string;
  /** The user needs at least one of these permissions. */
  needs: string[];
  icon: IconName;
  /**
   * The module this screen belongs to, when it is not its group's module - a
   * support screen inside the sales group, a pilot gate inside payroll.
   * Undefined and no group module = always shown (the dashboard, admin).
   */
  module?: ModuleKey;
  /** How many 'g.<id>.sN' steps this screen's guide has (0 = purpose only). */
  steps?: number;
  /** Ids of screens this work continues on, shown as "where to next". */
  next?: string[];
}

export interface ScreenGroup {
  /** Group heading key ('' for the dashboard, which stands alone). */
  key: string;
  /** One line under the heading, in the menu and on the dashboard. */
  hint?: string;
  /** The module most of this group's screens belong to (a screen may differ). */
  module?: ModuleKey;
  screens: Screen[];
}

/**
 * The parts of the product a company can switch on, as the API spells them
 * (backend/src/modules/system/modules.ts). /auth/me carries the company's list.
 */
export type ModuleKey =
  | "people"
  | "time"
  | "payroll"
  | "finance"
  | "assets"
  | "procurement"
  | "crm"
  | "sales"
  | "support"
  | "hiring"
  | "performance"
  | "commissions"
  | "gates";

/**
 * Is this screen in a module the company shows? A screen with no module of its
 * own and no group module - the dashboard and the admin screens - is always in.
 */
export function inEnabledModules(
  group: ScreenGroup,
  screen: Screen,
  enabled: readonly string[] | undefined,
): boolean {
  const key = screen.module ?? group.module;
  if (!key || !enabled) return true;
  return enabled.includes(key);
}

export type IconName =
  | "home"
  | "people"
  | "person"
  | "sitemap"
  | "key"
  | "clock"
  | "calendar"
  | "check"
  | "money"
  | "list"
  | "settings"
  | "compare"
  | "handshake"
  | "chart"
  | "doc"
  | "book"
  | "bank"
  | "cart"
  | "box"
  | "truck"
  | "receipt"
  | "percent"
  | "upload"
  | "robot"
  | "history"
  | "plug"
  | "wallet"
  | "shield"
  | "target"
  | "tag";

export const GROUPS: ScreenGroup[] = [
  {
    key: "",
    screens: [
      {
        id: "dashboard",
        href: "/portal",
        key: "p.nav.dashboard",
        needs: [],
        icon: "home",
        steps: 3,
        next: ["approvals", "employees"],
      },
    ],
  },
  {
    key: "p.nav.people",
    module: "people",
    hint: "g.group.people",
    screens: [
      {
        id: "employees",
        href: "/portal/employees",
        key: "p.nav.employees",
        needs: ["employee.manage", "employee.view"],
        icon: "people",
        steps: 4,
        next: ["organization", "payrollSetup"],
      },
      {
        id: "lifecycle",
        href: "/portal/lifecycle",
        key: "lc.nav",
        needs: [
          "employee.manage",
          "employee.lifecycle.review",
          "users.manage",
          "org.structure.manage",
          "payroll.disburse",
        ],
        icon: "person",
        steps: 4,
        next: ["employees", "approvals"],
      },
      {
        id: "organization",
        href: "/portal/organization",
        key: "p.nav.organization",
        needs: ["org.structure.manage", "org.jobs.manage"],
        icon: "sitemap",
        steps: 4,
        next: ["employees", "attendance"],
      },
      {
        id: "users",
        href: "/portal/users",
        key: "p.nav.users",
        needs: ["users.manage"],
        icon: "key",
        steps: 4,
        next: ["approvalChains", "audit"],
      },
    ],
  },
  {
    key: "p.nav.time",
    module: "time",
    hint: "g.group.time",
    screens: [
      {
        id: "attendance",
        href: "/portal/attendance",
        key: "p.nav.attendance",
        needs: ["attendance.manage", "attendance.view"],
        icon: "clock",
        steps: 4,
        next: ["runs", "organization"],
      },
      {
        id: "leave",
        href: "/portal/leave",
        key: "p.nav.leave",
        needs: ["leave.manage", "leave.view"],
        icon: "calendar",
        steps: 4,
        next: ["attendance", "approvals"],
      },
      {
        id: "approvals",
        href: "/portal/approvals",
        key: "p.nav.approvals",
        needs: [],
        icon: "check",
        steps: 4,
        next: ["approvalChains"],
      },
    ],
  },
  {
    key: "p.nav.payroll",
    module: "payroll",
    hint: "g.group.payroll",
    screens: [
      {
        id: "runs",
        href: "/portal/payroll",
        key: "p.nav.runs",
        needs: [
          "payroll.prepare",
          "payroll.verify",
          "payroll.approve",
          "payroll.disburse",
        ],
        icon: "money",
        steps: 4,
        next: ["items", "gate1"],
      },
      {
        id: "items",
        href: "/portal/payroll/items",
        key: "p.nav.items",
        needs: ["payroll.prepare"],
        icon: "list",
        steps: 3,
        next: ["runs"],
      },
      {
        id: "payrollSetup",
        href: "/portal/payroll/setup",
        key: "p.nav.payrollSetup",
        needs: ["payroll.prepare"],
        icon: "settings",
        steps: 4,
        next: ["runs", "employees"],
      },
      {
        id: "gate1",
        module: "gates",
        href: "/portal/gate-1",
        key: "p.nav.gate1",
        needs: ["payroll.prepare", "payroll.verify", "payroll.approve"],
        icon: "compare",
        steps: 4,
        next: ["runs"],
      },
    ],
  },
  {
    key: "cr.nav.group",
    module: "crm",
    hint: "g.group.crm",
    screens: [
      {
        id: "leads",
        href: "/portal/crm/leads",
        key: "cr.nav.leads",
        needs: ["crm.own", "crm.view", "crm.assign", "crm.manage"],
        icon: "handshake",
        steps: 3,
        next: ["customers", "opportunities"],
      },
      {
        id: "customers",
        href: "/portal/crm/customers",
        key: "cr.nav.customers",
        needs: [
          "crm.own",
          "crm.view",
          "crm.assign",
          "crm.manage",
          "crm.credit",
        ],
        icon: "person",
        steps: 3,
        next: ["opportunities", "invoices"],
      },
      {
        id: "opportunities",
        href: "/portal/crm/opportunities",
        key: "cr.nav.opportunities",
        needs: ["crm.own", "crm.view", "crm.assign", "crm.manage"],
        icon: "target",
        steps: 3,
        next: ["quotations", "forecast"],
      },
      {
        id: "tickets",
        module: "support",
        href: "/portal/support/tickets",
        key: "su.nav.tickets",
        needs: ["support.own", "support.view", "support.manage"],
        icon: "shield",
        steps: 3,
        next: ["customers", "opportunities"],
      },
      {
        id: "forecast",
        href: "/portal/crm/forecast",
        key: "cr.nav.forecast",
        needs: ["crm.own", "crm.view", "crm.assign", "crm.manage"],
        icon: "chart",
        next: ["opportunities", "territories"],
      },
      {
        id: "quotations",
        module: "sales",
        href: "/portal/sales/quotations",
        key: "sa.nav.quotations",
        needs: [
          "crm.own",
          "crm.view",
          "crm.assign",
          "crm.manage",
          "receivables.view",
        ],
        icon: "doc",
        steps: 3,
        next: ["orders"],
      },
      {
        id: "orders",
        module: "sales",
        href: "/portal/sales/orders",
        key: "sa.nav.orders",
        needs: [
          "crm.own",
          "crm.view",
          "crm.assign",
          "crm.manage",
          "receivables.view",
        ],
        icon: "cart",
        steps: 3,
        next: ["invoices", "stock"],
      },
      {
        id: "catalogue",
        module: "sales",
        href: "/portal/sales/catalogue",
        key: "sa.nav.catalogue",
        needs: [
          "sales.catalogue",
          "crm.own",
          "crm.view",
          "crm.assign",
          "crm.manage",
        ],
        icon: "tag",
        next: ["quotations"],
      },
      {
        id: "commission",
        module: "commissions",
        href: "/portal/sales/commission",
        key: "cm.nav.commission",
        needs: ["commission.view", "commission.manage", "crm.own"],
        icon: "money",
        steps: 3,
        next: ["invoices", "gate3"],
      },
      {
        id: "gate3",
        module: "gates",
        href: "/portal/gate-3",
        key: "cm.nav.gate3",
        needs: ["gate3.view"],
        icon: "shield",
        steps: 3,
        next: ["cycles", "commission"],
      },
      {
        id: "territories",
        href: "/portal/crm/territories",
        key: "cr.nav.territories",
        needs: ["crm.manage", "crm.view"],
        icon: "sitemap",
        next: ["forecast"],
      },
    ],
  },
  {
    key: "hr.nav.group",
    module: "hiring",
    hint: "g.group.hiring",
    screens: [
      {
        id: "openings",
        href: "/portal/hiring/openings",
        key: "hr.nav.openings",
        needs: ["recruitment.view", "recruitment.manage", "recruitment.plan"],
        icon: "people",
        steps: 3,
        next: ["positions", "myInterviews"],
      },
      {
        id: "positions",
        href: "/portal/hiring/positions",
        key: "hr.nav.positions",
        needs: [
          "recruitment.request_own",
          "recruitment.view",
          "recruitment.manage",
          "recruitment.plan",
        ],
        icon: "list",
        steps: 3,
        next: ["manpowerPlan", "openings"],
      },
      {
        id: "manpowerPlan",
        href: "/portal/hiring/plan",
        key: "hr.nav.plan",
        needs: ["recruitment.view", "recruitment.manage", "recruitment.plan"],
        icon: "sitemap",
        steps: 2,
        next: ["positions"],
      },
      {
        id: "myInterviews",
        href: "/portal/hiring/interviews",
        key: "hr.nav.interviews",
        needs: ["recruitment.interview"],
        icon: "calendar",
        steps: 2,
        next: ["openings"],
      },
      {
        id: "cycles",
        module: "performance",
        href: "/portal/performance/cycles",
        key: "pf.nav.cycles",
        // performance.own belongs here: an employee reaches their own appraisal
        // through this screen (the cycle, then their row), and has no other way
        // to it. What each role sees of a cycle is scoped by the API.
        needs: [
          "performance.view",
          "performance.manage",
          "performance.rate",
          "performance.own",
        ],
        icon: "target",
        steps: 4,
        next: ["myTeamAppraisals", "incrementProposals"],
      },
      {
        id: "myTeamAppraisals",
        module: "performance",
        href: "/portal/performance/team",
        key: "pf.nav.team",
        needs: ["performance.rate", "performance.manage"],
        icon: "people",
        steps: 3,
        next: ["cycles"],
      },
      {
        id: "incrementProposals",
        module: "performance",
        href: "/portal/performance/proposals",
        key: "pf.nav.proposals",
        needs: [
          "performance.view",
          "performance.manage",
          "performance.propose",
        ],
        icon: "money",
        steps: 3,
        next: ["cycles"],
      },
    ],
  },
  {
    key: "p.nav.finance",
    module: "finance",
    hint: "g.group.finance",
    screens: [
      {
        id: "financeHome",
        href: "/portal/finance",
        key: "p.nav.financeHome",
        needs: ["ledger.view"],
        icon: "book",
        steps: 3,
        next: ["vouchers", "reports"],
      },
      {
        id: "vouchers",
        href: "/portal/finance/vouchers",
        key: "p.nav.vouchers",
        needs: ["ledger.view"],
        icon: "doc",
        steps: 3,
        next: ["accounts", "reports"],
      },
      {
        id: "accounts",
        href: "/portal/finance/accounts",
        key: "p.nav.accounts",
        needs: ["ledger.view"],
        icon: "sitemap",
        next: ["vouchers", "opening"],
      },
      {
        id: "reports",
        href: "/portal/finance/reports",
        key: "p.nav.reports",
        needs: ["ledger.view"],
        icon: "chart",
        next: ["close", "vouchers"],
      },
      {
        id: "close",
        href: "/portal/finance/close",
        key: "cl.nav.close",
        needs: ["ledger.view"],
        icon: "check",
        steps: 3,
        next: ["reports", "bank"],
      },
      {
        id: "opening",
        href: "/portal/finance/opening",
        key: "cl.nav.migration",
        needs: ["ledger.setup"],
        icon: "upload",
        next: ["accounts"],
      },
      {
        id: "gate2",
        module: "gates",
        href: "/portal/gate-2",
        key: "cl.nav.gate2",
        needs: ["ledger.view"],
        icon: "shield",
        steps: 3,
        next: ["close", "opening"],
      },
      {
        id: "vendors",
        module: "procurement",
        href: "/portal/vendors",
        key: "p.nav.vendors",
        needs: ["payables.view"],
        icon: "truck",
        next: ["bills", "procurement"],
      },
      {
        id: "procurement",
        module: "procurement",
        href: "/portal/procurement",
        key: "pr.p.nav",
        needs: ["procurement.view", "procurement.manage"],
        icon: "cart",
        steps: 3,
        next: ["bills", "stock"],
      },
      {
        id: "budgets",
        href: "/portal/budgets",
        key: "bg.nav",
        needs: ["budgets.view", "budgets.manage"],
        icon: "chart",
        next: ["procurement", "reports"],
      },
      {
        id: "assets",
        module: "assets",
        href: "/portal/assets",
        key: "as.nav",
        needs: ["assets.view", "assets.manage", "assets.depreciate"],
        icon: "box",
        next: ["stock", "reports"],
      },
      {
        id: "stock",
        module: "sales",
        href: "/portal/stock",
        key: "st.nav",
        needs: ["stock.view", "stock.manage"],
        icon: "box",
        next: ["procurement", "orders"],
      },
      {
        id: "bills",
        href: "/portal/bills",
        key: "p.nav.bills",
        needs: ["payables.view"],
        icon: "receipt",
        steps: 3,
        next: ["vendors", "tax"],
      },
      {
        id: "invoices",
        href: "/portal/sales/invoices",
        key: "sa.nav.invoices",
        needs: ["receivables.view"],
        icon: "receipt",
        steps: 3,
        next: ["receipts", "receivables"],
      },
      {
        id: "receipts",
        href: "/portal/sales/receipts",
        key: "sa.nav.receipts",
        needs: ["receivables.view"],
        icon: "wallet",
        next: ["receivables", "bank"],
      },
      {
        id: "receivables",
        href: "/portal/receivables",
        key: "cl.nav.receivables",
        needs: ["receivables.view"],
        icon: "chart",
        next: ["invoices", "customers"],
      },
      {
        id: "bank",
        href: "/portal/bank",
        key: "bk.nav",
        needs: ["bank.view"],
        icon: "bank",
        steps: 3,
        next: ["close", "receipts"],
      },
      {
        id: "tax",
        href: "/portal/tax",
        key: "p.nav.tax",
        needs: ["payables.view"],
        icon: "percent",
        next: ["bills", "vat"],
      },
      {
        id: "vat",
        href: "/portal/vat",
        key: "vt.nav",
        needs: ["vat.view", "vat.manage"],
        icon: "percent",
        steps: 3,
        next: ["invoices", "compliance"],
      },
      {
        id: "compliance",
        href: "/portal/compliance",
        key: "cp.nav",
        needs: ["compliance.view", "compliance.manage"],
        icon: "shield",
        next: ["vat", "tax"],
      },
      {
        id: "expenses",
        href: "/portal/expenses",
        key: "p.nav.expenses",
        needs: ["expenses.view"],
        icon: "wallet",
        steps: 3,
        next: ["approvals", "bills"],
      },
    ],
  },
  {
    key: "p.nav.admin",
    hint: "g.group.admin",
    screens: [
      {
        id: "approvalChains",
        href: "/portal/approvals/chains",
        key: "p.nav.chains",
        needs: ["approvals.configure"],
        icon: "check",
        steps: 4,
        next: ["approvals", "users"],
      },
      {
        id: "onboarding",
        href: "/portal/onboarding",
        key: "ob.nav",
        needs: ["data.import", "org.structure.manage"],
        icon: "upload",
        steps: 4,
        next: ["employees", "migration"],
      },
      {
        id: "migration",
        href: "/portal/migration",
        key: "p.nav.migration",
        needs: ["data.import", "data.import.sign_off"],
        icon: "upload",
        steps: 4,
        next: ["employees", "gate1"],
      },
      {
        id: "lawUpdates",
        href: "/portal/law-updates",
        key: "lu.nav",
        needs: ["rules.view", "rules.accept"],
        icon: "book",
        steps: 4,
        next: ["payroll", "audit"],
      },
      {
        id: "ai",
        href: "/portal/ai",
        key: "p.nav.ai",
        needs: ["ai.manage", "ai.policies.manage"],
        icon: "robot",
        steps: 3,
        next: ["audit"],
      },
      {
        id: "audit",
        href: "/portal/audit",
        key: "p.nav.audit",
        needs: ["audit.view"],
        icon: "history",
        steps: 3,
        next: ["users"],
      },
      {
        id: "integrations",
        href: "/portal/integrations",
        key: "p.nav.integrations",
        needs: ["integrations.manage"],
        icon: "plug",
        steps: 3,
        next: ["audit"],
      },
    ],
  },
];

export const SCREENS: Screen[] = GROUPS.flatMap((g) => g.screens);

const BY_ID = new Map(SCREENS.map((s) => [s.id, s]));

export function screenById(id: string): Screen | undefined {
  return BY_ID.get(id);
}

/**
 * The screen a path belongs to: the longest href the path starts with, so a
 * detail screen (/portal/employees/<id>) keeps its list screen's guide.
 * '/portal' only matches exactly, otherwise it would swallow every path.
 */
export function screenOf(pathname: string): Screen | undefined {
  let best: Screen | undefined;
  for (const screen of SCREENS) {
    if (screen.href === "/portal") {
      if (pathname === "/portal") best = screen;
      continue;
    }
    if (
      (pathname === screen.href || pathname.startsWith(`${screen.href}/`)) &&
      (!best || screen.href.length > best.href.length)
    )
      best = screen;
  }
  return best;
}

/** The group heading a screen sits under, for the breadcrumb. */
export function groupOf(screen: Screen): ScreenGroup | undefined {
  return GROUPS.find((g) => g.screens.includes(screen));
}

/** The text keys of a screen's guide steps, in order. */
export function stepKeys(screen: Screen): string[] {
  return Array.from(
    { length: screen.steps ?? 0 },
    (_, i) => `g.${screen.id}.s${i + 1}`,
  );
}
