/**
 * What changes when a company moves from one rule pack version to another
 * (reshape plan W2). Pure code: no database, no clock (rule-pack-diff.spec.ts).
 *
 * The comparison is made ON A DATE, not key against key. A rule key holds
 * several periods -- `leave.maternity.days` is 112 until 2026-07-01 and 120
 * after it -- so comparing every row of one pack against every row of another
 * reports churn that nobody experiences. What an Admin needs to know is
 * narrower and more useful: *if we accept this version from this date, what
 * actually changes for us that day*. So both sides are first resolved to the
 * value in force on the date, and only those are compared.
 *
 * Each change also carries where the value is consumed, from CONSUMERS below.
 * That is what keeps the impact report honest: a changed rule that no code
 * reads changes no payslip, and saying so is more trustworthy than implying
 * every line of a pack matters equally.
 */
import type { RuleValueType } from '../../platform/db/schema.js';

export interface RuleValuePeriod {
  key: string;
  valueType: RuleValueType;
  unit: string | null;
  value: unknown;
  effectiveFrom: string;
  effectiveTo: string | null;
  descriptionEn: string;
  descriptionBn: string | null;
}

/** Where a rule value is read. Decides whether a change can move money. */
export type RuleArea =
  | 'payroll' // an input of the pure payroll engine: changes payslips
  | 'leave' // leave entitlement and eligibility
  | 'tds' // tax deducted at source on vendor bills
  | 'reference'; // published in the pack, read by no code yet

export interface RuleConsumer {
  area: RuleArea;
  /** Reaches `MonthlyInput.rules` / `BonusInput`, so a what-if can re-run it. */
  engineInput: boolean;
  what: string;
}

/**
 * Every rule key this codebase reads, and where. Checked against the code by
 * rule-pack-diff.spec.ts, so it cannot drift silently: a new `rules.get*` call
 * with no entry here fails that test.
 */
export const CONSUMERS: Record<string, RuleConsumer> = {
  'tax.salary.slabs': {
    area: 'payroll',
    engineInput: true,
    what: 'income tax slabs; changes tax on every taxable payslip',
  },
  'tax.salary.exemption_divisor': {
    area: 'payroll',
    engineInput: true,
    what: 'salary exemption as a fraction of income',
  },
  'tax.salary.exemption_cap': {
    area: 'payroll',
    engineInput: true,
    what: 'ceiling on the salary exemption',
  },
  'tax.salary.minimum_tax': {
    area: 'payroll',
    engineInput: true,
    what: 'minimum tax once any tax is due',
  },
  'leave.maternity.daily_pay_divisor': {
    area: 'payroll',
    engineInput: true,
    what: 'maternity daily pay = gross / this',
  },
  'gratuity.wage_days_per_completed_year': {
    area: 'payroll',
    engineInput: true,
    what: 'gratuity on final settlement',
  },
  'overtime.rate_multiplier': {
    area: 'payroll',
    engineInput: true,
    what: 'overtime rate; changes pay wherever OT was approved',
  },
  'bonus.festival.min_service_months': {
    area: 'payroll',
    engineInput: true,
    what: 'who qualifies for a festival bonus',
  },
  'bonus.festival.cap_months_of_basic': {
    area: 'payroll',
    engineInput: true,
    what: 'ceiling on a festival bonus',
  },
  'leave.maternity.days': {
    area: 'leave',
    engineInput: false,
    what: 'length of maternity leave',
  },
  'leave.maternity.min_service_months': {
    area: 'leave',
    engineInput: false,
    what: 'service needed before maternity leave',
  },
  'leave.casual.days_per_year': {
    area: 'leave',
    engineInput: false,
    what: 'casual leave entitlement per year',
  },
  'leave.sick.days_per_year': {
    area: 'leave',
    engineInput: false,
    what: 'sick leave entitlement per year',
  },
  'leave.earned.worked_days_per_leave_day': {
    area: 'leave',
    engineInput: false,
    what: 'worked days that earn one day of earned leave',
  },
  'tax.tds.vendor_categories': {
    area: 'tds',
    engineInput: false,
    what: 'tax-at-source rates by vendor category',
  },
  'tax.tds.no_tin_surcharge_percent': {
    area: 'tds',
    engineInput: false,
    what: 'surcharge when a vendor has no TIN',
  },
};

export function consumerOf(key: string): RuleConsumer {
  return (
    CONSUMERS[key] ?? {
      area: 'reference',
      engineInput: false,
      what: 'published in the pack; no code reads it yet',
    }
  );
}

export type ChangeKind = 'added' | 'removed' | 'changed';

export interface RuleChange {
  key: string;
  kind: ChangeKind;
  area: RuleArea;
  engineInput: boolean;
  what: string;
  valueType: RuleValueType;
  unit: string | null;
  before: unknown | null;
  after: unknown | null;
  /** The new pack's wording, or the old one's for a removed key. */
  descriptionEn: string;
  descriptionBn: string | null;
}

/** The one value in force on a date, or undefined. */
export function inForceOn(
  periods: RuleValuePeriod[],
  onDate: string,
): RuleValuePeriod | undefined {
  return periods.find(
    (p) =>
      p.effectiveFrom <= onDate &&
      (p.effectiveTo === null || p.effectiveTo > onDate),
  );
}

/**
 * Compares the values in force on `onDate`. `before` may be empty, which is
 * what a company accepting its first pack sees: everything reads as added.
 */
export function diffRulePacks(
  before: RuleValuePeriod[],
  after: RuleValuePeriod[],
  onDate: string,
): RuleChange[] {
  const byKey = (periods: RuleValuePeriod[]) => {
    const map = new Map<string, RuleValuePeriod[]>();
    for (const p of periods) map.set(p.key, [...(map.get(p.key) ?? []), p]);
    return map;
  };
  const oldByKey = byKey(before);
  const newByKey = byKey(after);
  const keys = [...new Set([...oldByKey.keys(), ...newByKey.keys()])].sort();

  const changes: RuleChange[] = [];
  for (const key of keys) {
    const was = inForceOn(oldByKey.get(key) ?? [], onDate);
    const now = inForceOn(newByKey.get(key) ?? [], onDate);
    if (!was && !now) continue; // in both packs, in force in neither: not a change
    if (was && now && sameValue(was.value, now.value)) continue;

    const kind: ChangeKind = !was ? 'added' : !now ? 'removed' : 'changed';
    const shown = now ?? was;
    if (!shown) continue;
    const consumer = consumerOf(key);
    changes.push({
      key,
      kind,
      area: consumer.area,
      engineInput: consumer.engineInput,
      what: consumer.what,
      valueType: shown.valueType,
      unit: shown.unit,
      before: was ? was.value : null,
      after: now ? now.value : null,
      descriptionEn: shown.descriptionEn,
      descriptionBn: shown.descriptionBn,
    });
  }

  // what moves money first, then by key so the order never wobbles
  const rank: Record<RuleArea, number> = {
    payroll: 0,
    leave: 1,
    tds: 2,
    reference: 3,
  };
  return changes.sort(
    (a, b) => rank[a.area] - rank[b.area] || a.key.localeCompare(b.key),
  );
}

/**
 * Deep equality for rule values. JSON values (tax slabs, vendor categories)
 * are compared by content and not by key order, because two packs written by
 * different people can spell the same slab table differently.
 */
function sameValue(a: unknown, b: unknown): boolean {
  return canonical(a) === canonical(b);
}

function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([x], [y]) => x.localeCompare(y));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
}
