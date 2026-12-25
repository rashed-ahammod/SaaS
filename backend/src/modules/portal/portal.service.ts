/**
 * What the HR & Admin portal's home screen needs in one call: how far the
 * company's setup has got, and what is waiting for this user today.
 *
 * It owns no tables. Like AccessService (ADR 0005) it is a documented exception
 * to "a module owns its tables": it only counts rows of other modules' tables,
 * read-only, and never writes or interprets them. Anything beyond a count
 * belongs on that module's own screen, which every item here links to.
 */
import { Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import { Clock } from '../../platform/clock.js';
import { DatabaseService } from '../../platform/db/database.service.js';
import { addDays, todayInDhaka } from '../../platform/dates/business-date.js';
import { ApprovalsService } from '../approvals/approvals.service.js';
import { AccessService } from '../identity/access/access.service.js';
import type { PermissionKey } from '../identity/access/permissions.js';
import { OrgLookupService } from '../org/org-lookup.service.js';

/**
 * The four things a company does before it can run its first month, and the
 * fifth it does before it can switch the old payroll off (reshape plan W5).
 *
 * The thirteen setup steps are each a real question with a real answer, and a
 * person finishing the setup needs all of them. A person who has just signed up
 * does not: thirteen unticked boxes read as thirteen obstacles, when they are
 * really four jobs, and two of the four are already done for anyone who joined
 * by uploading their staff list. Grouping is therefore presentation, not a
 * replacement -- every step is still in `steps`, with its own count and link.
 *
 * `goLive` is deliberately not one of the first four. Gate 1 wants three months
 * of payroll run in parallel with the company's old method and accepted, which
 * is the right bar for trusting this system with real salaries and the wrong
 * bar for "am I set up". Left inside the first-run list it would make a correct
 * setup look permanently unfinished.
 */
export type Milestone = 'company' | 'staff' | 'policy' | 'firstRun' | 'goLive';

/** Which job each setup step belongs to. */
const MILESTONE_OF: Record<string, Milestone> = {
  branches: 'company',
  departments: 'company',
  designations: 'company',
  grades: 'company',
  users: 'company',
  employees: 'staff',
  salaries: 'staff',
  shifts: 'policy',
  holidays: 'policy',
  leaveTypes: 'policy',
  structures: 'policy',
  firstRun: 'firstRun',
  gate1: 'goLive',
};

/** The order they are done in, and shown in. */
const MILESTONE_ORDER: Milestone[] = [
  'company',
  'staff',
  'policy',
  'firstRun',
  'goLive',
];

/** One step of "set the company up", in the order a tenant does them. */
export interface SetupStep {
  /** Text key the portal shows (p.home.setup.<key>). */
  key: string;
  done: boolean;
  /** How many records exist (for 'salaries': how many are still missing). */
  count: number;
  /** The screen that finishes this step. */
  href: string;
  /** The job this step is part of (p.home.milestone.<milestone>). */
  milestone: Milestone;
}

/** One of the jobs, as far as this user's own permissions can see it. */
export interface SetupMilestone {
  key: Milestone;
  done: boolean;
  /** Steps of this job the user can see, and how many are done. */
  total: number;
  doneCount: number;
  /** Where to go next: the first unfinished step, or the first step. */
  href: string;
}

/** One thing waiting for the user now. */
export interface AttentionItem {
  /** Text key the portal shows (p.home.task.<key>). */
  key: string;
  count: number;
  tone: 'warn' | 'info';
  href: string;
}

const COUNT = sql<number>`count(*)::int`.as('n');
const ACTIVE_STATUS = ['probation', 'active', 'notice'] as const;

/** The month before this one, as 'YYYY-MM' (Dhaka). */
function previousPeriod(now: Date): string {
  const [year, month] = todayInDhaka(now).split('-').map(Number);
  return month === 1
    ? `${year - 1}-12`
    : `${year}-${String(month - 1).padStart(2, '0')}`;
}

function rows(row: { n: number } | undefined): number {
  return row?.n ?? 0;
}

/**
 * Group the steps a user can see into the jobs they belong to. A job nobody can
 * see any step of is left out rather than shown as finished: an Accounts user
 * who cannot read the org structure has not completed "company created", they
 * simply have no business being told about it.
 */
export function milestonesOf(steps: SetupStep[]): SetupMilestone[] {
  return MILESTONE_ORDER.flatMap((key) => {
    const own = steps.filter((s) => s.milestone === key);
    if (own.length === 0) return [];
    const next = own.find((s) => !s.done);
    return [
      {
        key,
        done: next === undefined,
        total: own.length,
        doneCount: own.filter((s) => s.done).length,
        href: (next ?? own[0]).href,
      },
    ];
  });
}

@Injectable()
export class PortalService {
  constructor(
    private readonly db: DatabaseService,
    private readonly access: AccessService,
    private readonly approvals: ApprovalsService,
    private readonly org: OrgLookupService,
    private readonly clock: Clock,
  ) {}

  /** Setup progress and the user's waiting work for one company. */
  async overview(companyId: string) {
    await this.org.assertCompanyExists(companyId);
    const [setup, attention] = await Promise.all([
      this.setup(companyId),
      this.attention(companyId),
    ]);
    const steps = setup.filter((s): s is SetupStep => s !== null);
    const firstRun = steps.filter((s) => s.milestone !== 'goLive');
    return {
      companyId,
      setup: {
        steps,
        milestones: milestonesOf(steps),
        done: steps.filter((s) => s.done).length,
        total: steps.length,
        complete: steps.length > 0 && steps.every((s) => s.done),
        /** The first four jobs only: enough to run a month, not to go live. */
        ready: firstRun.length > 0 && firstRun.every((s) => s.done),
      },
      attention: attention.filter(
        (a): a is AttentionItem => a !== null && a.count > 0,
      ),
    };
  }

  // ------------------------------------------------------------------ setup

  /** One step per thing a new company must create; null when the user cannot do it. */
  private async setup(companyId: string): Promise<Array<SetupStep | null>> {
    const tx = this.db.tx;
    const [
      branches,
      departments,
      designations,
      grades,
      shifts,
      holidays,
      leaveTypes,
      employees,
      structures,
      missingSalary,
      users,
      runs,
      gate1,
    ] = await Promise.all([
      tx
        .selectFrom('branches')
        .select(COUNT)
        .where('company_id', '=', companyId)
        .where('is_active', '=', true)
        .executeTakeFirst(),
      tx
        .selectFrom('departments')
        .select(COUNT)
        .where('company_id', '=', companyId)
        .where('is_active', '=', true)
        .executeTakeFirst(),
      tx
        .selectFrom('designations')
        .select(COUNT)
        .where('company_id', '=', companyId)
        .where('is_active', '=', true)
        .executeTakeFirst(),
      tx
        .selectFrom('grades')
        .select(COUNT)
        .where('company_id', '=', companyId)
        .where('is_active', '=', true)
        .executeTakeFirst(),
      tx
        .selectFrom('shifts')
        .select(COUNT)
        .where('company_id', '=', companyId)
        .where('is_active', '=', true)
        .executeTakeFirst(),
      tx
        .selectFrom('holidays as h')
        .innerJoin('holiday_calendars as c', 'c.id', 'h.calendar_id')
        .select(COUNT)
        .where('c.company_id', '=', companyId)
        .where('h.is_active', '=', true)
        .executeTakeFirst(),
      tx
        .selectFrom('leave_types')
        .select(COUNT)
        .where('company_id', '=', companyId)
        .where('is_active', '=', true)
        .executeTakeFirst(),
      tx
        .selectFrom('employees')
        .select(COUNT)
        .where('company_id', '=', companyId)
        .where('status', 'in', ACTIVE_STATUS)
        .executeTakeFirst(),
      tx
        .selectFrom('salary_structures')
        .select(COUNT)
        .where('company_id', '=', companyId)
        .where('is_active', '=', true)
        .executeTakeFirst(),
      tx
        .selectFrom('employees as e')
        .select(COUNT)
        .where('e.company_id', '=', companyId)
        .where('e.status', 'in', ACTIVE_STATUS)
        .where((eb) =>
          eb.not(
            eb.exists(
              eb
                .selectFrom('employee_salaries as s')
                .select('s.id')
                .whereRef('s.employee_id', '=', 'e.id')
                .where('s.status', '=', 'active'),
            ),
          ),
        )
        .executeTakeFirst(),
      tx
        .selectFrom('users')
        .select(COUNT)
        .where('status', '=', 'active')
        .executeTakeFirst(),
      tx
        .selectFrom('payroll_runs')
        .select(COUNT)
        .where('company_id', '=', companyId)
        .where('state', '!=', 'cancelled')
        .executeTakeFirst(),
      tx
        .selectFrom('parallel_run_comparisons')
        .select(sql<number>`count(distinct period)::int`.as('n'))
        .where('company_id', '=', companyId)
        .where('status', '=', 'accepted')
        .executeTakeFirst(),
    ]);

    const step = (
      key: string,
      needs: PermissionKey[],
      count: number,
      done: boolean,
      href: string,
    ): SetupStep | null =>
      needs.some((p) => this.access.allows(p, { companyId }))
        ? { key, done, count, href, milestone: MILESTONE_OF[key] }
        : null;
    const people = rows(employees);
    const withoutSalary = rows(missingSalary);

    return [
      step(
        'branches',
        ['org.structure.manage'],
        rows(branches),
        rows(branches) > 0,
        '/portal/organization',
      ),
      step(
        'departments',
        ['org.structure.manage'],
        rows(departments),
        rows(departments) > 0,
        '/portal/organization',
      ),
      step(
        'designations',
        ['org.jobs.manage'],
        rows(designations),
        rows(designations) > 0,
        '/portal/organization',
      ),
      step(
        'grades',
        ['org.jobs.manage'],
        rows(grades),
        rows(grades) > 0,
        '/portal/organization',
      ),
      step(
        'shifts',
        ['attendance.manage'],
        rows(shifts),
        rows(shifts) > 0,
        '/portal/attendance',
      ),
      step(
        'holidays',
        ['attendance.manage'],
        rows(holidays),
        rows(holidays) > 0,
        '/portal/attendance',
      ),
      step(
        'leaveTypes',
        ['leave.manage'],
        rows(leaveTypes),
        rows(leaveTypes) > 0,
        '/portal/leave',
      ),
      step(
        'employees',
        ['employee.manage', 'employee.view'],
        people,
        people > 0,
        '/portal/employees',
      ),
      step(
        'structures',
        ['payroll.prepare'],
        rows(structures),
        rows(structures) > 0,
        '/portal/payroll/setup',
      ),
      step(
        'salaries',
        ['payroll.prepare'],
        withoutSalary,
        people > 0 && withoutSalary === 0,
        '/portal/employees',
      ),
      step(
        'users',
        ['users.manage'],
        rows(users),
        rows(users) > 0,
        '/portal/users',
      ),
      step(
        'firstRun',
        ['payroll.prepare', 'payroll.verify', 'payroll.approve'],
        rows(runs),
        rows(runs) > 0,
        '/portal/payroll',
      ),
      step(
        'gate1',
        ['payroll.prepare', 'payroll.verify', 'payroll.approve'],
        rows(gate1),
        rows(gate1) >= 3,
        '/portal/gate-1',
      ),
    ];
  }

  // -------------------------------------------------------------- attention

  /** Counts of work waiting for this user; only what their permissions cover is queried. */
  private async attention(
    companyId: string,
  ): Promise<Array<AttentionItem | null>> {
    const tx = this.db.tx;
    const today = todayInDhaka(this.clock.now());
    const lastMonth = previousPeriod(this.clock.now());
    const can = (...needs: PermissionKey[]) =>
      needs.some((p) => this.access.allows(p, { companyId }));

    const [
      inbox,
      phones,
      bankAccounts,
      leaveRequests,
      probation,
      lock,
      openRuns,
      papers,
      rulePacks,
    ] = await Promise.all([
      this.approvals.inbox(),
      can('attendance.manage')
        ? tx
            .selectFrom('employee_devices as d')
            .innerJoin('employees as e', 'e.id', 'd.employee_id')
            .select(COUNT)
            .where('e.company_id', '=', companyId)
            .where('d.status', '=', 'pending')
            .executeTakeFirst()
        : undefined,
      can('payroll.disburse', 'employee.manage')
        ? tx
            .selectFrom('employee_bank_accounts as b')
            .innerJoin('employees as e', 'e.id', 'b.employee_id')
            .select(COUNT)
            .where('e.company_id', '=', companyId)
            .where('b.status', '=', 'pending')
            .executeTakeFirst()
        : undefined,
      can('leave.manage')
        ? tx
            .selectFrom('leave_requests')
            .select(COUNT)
            .where('company_id', '=', companyId)
            .where('state', '=', 'pending')
            .executeTakeFirst()
        : undefined,
      can('employee.manage')
        ? tx
            .selectFrom('employees')
            .select(COUNT)
            .where('company_id', '=', companyId)
            .where('status', '=', 'probation')
            .where('probation_end_date', 'is not', null)
            .where('probation_end_date', '<=', addDays(today, 30))
            .executeTakeFirst()
        : undefined,
      can('attendance.manage')
        ? tx
            .selectFrom('attendance_locks')
            .select(COUNT)
            .where('company_id', '=', companyId)
            .where('period', '=', lastMonth)
            .executeTakeFirst()
        : undefined,
      can(
        'payroll.prepare',
        'payroll.verify',
        'payroll.approve',
        'payroll.disburse',
      )
        ? tx
            .selectFrom('payroll_runs')
            .select(COUNT)
            .where('company_id', '=', companyId)
            .where('state', 'in', [
              'draft',
              'calculated',
              'verified',
              'approved',
            ])
            .executeTakeFirst()
        : undefined,
      // contracts, NIDs and licences that have expired or expire within a month
      can('employee.manage', 'employee.documents.view')
        ? tx
            .selectFrom('employee_documents as d')
            .innerJoin('employees as e', 'e.id', 'd.employee_id')
            .select(COUNT)
            .where('e.company_id', '=', companyId)
            .where('e.status', '!=', 'separated')
            .where('d.status', '=', 'active')
            .where('d.expires_on', 'is not', null)
            .where('d.expires_on', '<=', addDays(today, 30))
            .executeTakeFirst()
        : undefined,
      // law updates (W2): rule pack versions published after the one in use
      can('rules.view') ? this.newerRulePacks() : undefined,
    ]);

    const item = (
      key: string,
      count: number,
      tone: 'warn' | 'info',
      href: string,
    ): AttentionItem => ({ key, count, tone, href });
    return [
      item('approvals', inbox.length, 'warn', '/portal/approvals'),
      phones
        ? item('phones', rows(phones), 'warn', '/portal/attendance')
        : null,
      bankAccounts
        ? item('bankAccounts', rows(bankAccounts), 'warn', '/portal/approvals')
        : null,
      leaveRequests
        ? item('leaveRequests', rows(leaveRequests), 'info', '/portal/leave')
        : null,
      probation
        ? item('probation', rows(probation), 'info', '/portal/lifecycle')
        : null,
      // the month payroll needs is unlocked: one reminder, not a count
      lock
        ? item(
            'attendanceLock',
            rows(lock) === 0 ? 1 : 0,
            'info',
            '/portal/attendance',
          )
        : null,
      openRuns
        ? item('openRuns', rows(openRuns), 'info', '/portal/payroll')
        : null,
      papers
        ? item(
            'documentExpiry',
            rows(papers),
            'warn',
            '/portal/lifecycle?tab=papers',
          )
        : null,
      rulePacks !== undefined
        ? item('lawUpdates', rulePacks, 'warn', '/portal/law-updates')
        : null,
    ];
  }

  /**
   * How many published rule pack versions are newer than the one this company
   * uses. Tenant-wide, not per company, because acceptance is.
   *
   * Versions are compared number by number, not as text: '2026.10' is newer
   * than '2026.4', and a string comparison would say the opposite and quietly
   * stop telling an Admin about a law change.
   */
  private async newerRulePacks(): Promise<number> {
    const packs = await this.db.tx
      .selectFrom('rule_packs')
      .select(['id', 'code', 'version'])
      .where('status', '=', 'published')
      .execute();
    const accepted = await this.db.tx
      .selectFrom('tenant_rule_packs')
      .select('pack_id')
      .orderBy('effective_from', 'desc')
      .limit(1)
      .executeTakeFirst();
    // nothing accepted yet: one nudge to choose a pack, not a count of all of them
    if (!accepted) return packs.length ? 1 : 0;
    const inUse = packs.find((p) => p.id === accepted.pack_id);
    if (!inUse) return 0;
    return packs.filter(
      (p) => p.code === inUse.code && compareVersions(p.version, inUse.version) > 0,
    ).length;
  }
}

/** '2026.10' vs '2026.4' by number, so 10 is after 4 rather than before it. */
function compareVersions(a: string, b: string): number {
  const parts = (v: string) => v.split('.').map(Number);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const diff = (x[i] ?? 0) - (y[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}
