/**
 * Re-running a stored payroll against a different rule pack (reshape plan W2).
 * Pure code: no database, no clock (rule-pack-impact.spec.ts).
 *
 * This is a real what-if, not an estimate, and the reason it can be is that the
 * payroll engine is a pure library whose rule values arrive in its input as
 * plain data. Every run stores the exact input it was calculated from
 * (`payroll_run_employees.input`). So the question "what would last month have
 * paid under the new pack" is answered by taking that stored input, replacing
 * only the rule values, and running the same engine version again. Everything
 * else -- attendance, salary, loans, year-to-date -- is held still, which is
 * what makes the difference attributable to the law and nothing else.
 *
 * `applyRuleValues` below is the inverse of PayrollInputService: it puts a rule
 * value back where that service read it from. The two must agree, so the spec
 * asserts that every key CONSUMERS marks `engineInput` is handled here.
 */
import type {
  BonusInput,
  MonthlyInput,
  TaxRules,
} from '../../payroll-engine/index.js';
import { Money } from '../../platform/money/money.js';

export type EngineInput = MonthlyInput | BonusInput;
export type RunKind = 'monthly' | 'bonus';

/** Resolved rule values by key, as the new pack holds them. */
export type RuleValues = ReadonlyMap<string, unknown>;

/**
 * Where each rule value sits in an engine input. Keys absent from `values` are
 * left as the stored run had them, so a pack that changes nothing relevant
 * returns an input identical to the original and therefore the same payslip.
 */
export function applyRuleValues(
  input: EngineInput,
  kind: RunKind,
  values: RuleValues,
): EngineInput {
  const next = structuredClone(input) as EngineInput;
  const has = (key: string) => values.has(key);
  const get = (key: string) => values.get(key);

  // --- salary income tax: both run kinds carry the same TaxRules
  const tax: TaxRules = next.rules.tax;
  if (has('tax.salary.slabs'))
    tax.slabs = get('tax.salary.slabs') as TaxRules['slabs'];
  if (has('tax.salary.exemption_divisor'))
    tax.exemptionDivisor = Number(get('tax.salary.exemption_divisor'));
  if (has('tax.salary.exemption_cap'))
    tax.exemptionCap = money(get('tax.salary.exemption_cap'));
  if (has('tax.salary.minimum_tax'))
    tax.minimumTax = money(get('tax.salary.minimum_tax'));

  if (kind === 'monthly') {
    const monthly = next as MonthlyInput;
    if (has('leave.maternity.daily_pay_divisor'))
      monthly.rules.maternityDivisor = Number(
        get('leave.maternity.daily_pay_divisor'),
      );
    if (has('gratuity.wage_days_per_completed_year'))
      monthly.rules.gratuityDaysPerYear = Number(
        get('gratuity.wage_days_per_completed_year'),
      );
    if (has('overtime.rate_multiplier'))
      monthly.overtime.multiplier = String(get('overtime.rate_multiplier'));
  } else {
    const bonus = next as BonusInput;
    if (has('bonus.festival.min_service_months'))
      bonus.minServiceMonths = Number(get('bonus.festival.min_service_months'));
    if (has('bonus.festival.cap_months_of_basic'))
      bonus.capMonthsOfBasic = String(get('bonus.festival.cap_months_of_basic'));
  }
  return next;
}

/** Every rule key this module places into an engine input. */
export const SUBSTITUTED_KEYS = [
  'tax.salary.slabs',
  'tax.salary.exemption_divisor',
  'tax.salary.exemption_cap',
  'tax.salary.minimum_tax',
  'leave.maternity.daily_pay_divisor',
  'gratuity.wage_days_per_completed_year',
  'overtime.rate_multiplier',
  'bonus.festival.min_service_months',
  'bonus.festival.cap_months_of_basic',
] as const;

/** Money as the engine wants it: a 2-decimal string, never a float. */
function money(value: unknown): string {
  return Money.of(String(value)).toDb();
}

export interface EmployeeImpact {
  employeeId: string;
  employeeCode: string;
  name: string;
  netBefore: string;
  netAfter: string;
  netDelta: string;
  taxBefore: string;
  taxAfter: string;
  taxDelta: string;
}

/** Totals over the employees whose pay moved, plus how many did not. */
export function summarise(impacts: EmployeeImpact[]) {
  const moved = impacts.filter((i) => !Money.of(i.netDelta).isZero());
  return {
    employees: impacts.length,
    employeesAffected: moved.length,
    netDelta: Money.sum(moved.map((m) => m.netDelta)).toDb(),
    taxDelta: Money.sum(moved.map((m) => m.taxDelta)).toDb(),
  };
}
