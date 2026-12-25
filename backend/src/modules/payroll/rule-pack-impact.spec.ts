/**
 * The what-if substitution, and the guard that keeps it in step with the
 * payroll input service.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { calculateMonthly, type MonthlyInput } from '../../payroll-engine/index.js';
import { CONSUMERS } from '../rules/rule-pack-diff.js';
import {
  applyRuleValues,
  summarise,
  SUBSTITUTED_KEYS,
  type EmployeeImpact,
} from './rule-pack-impact.js';

/** A minimal but real monthly input: one employee, one salary, no extras. */
function monthlyInput(): MonthlyInput {
  return {
    period: {
      label: '2026-10',
      from: '2026-10-01',
      to: '2026-10-31',
      fiscalYear: { label: '2026-27', from: '2026-07-01', to: '2027-06-30' },
    },
    employee: {
      id: 'e1',
      code: 'PPL-001',
      joinDate: '2020-01-01',
      lastWorkingDay: null,
      status: 'active',
    },
    heads: [
      { code: 'BASIC', kind: 'earning', taxable: true },
      { code: 'HOUSE_RENT', kind: 'earning', taxable: true },
      { code: 'OTHER_ALLOWANCE', kind: 'earning', taxable: true },
      { code: 'TAX', kind: 'deduction', taxable: false },
      { code: 'OVERTIME', kind: 'earning', taxable: true },
    ],
    salary: [
      {
        from: '2020-01-01',
        to: null,
        gross: '120000.00',
        structure: [
          { head: 'BASIC', of: 'GROSS', percent: '60' },
          { head: 'HOUSE_RENT', of: 'BASIC', percent: '50' },
          { head: 'OTHER_ALLOWANCE', remainder: true },
        ],
      },
    ],
    unpaidDates: [],
    latePenaltyDays: 0,
    maternityDates: [],
    overtime: { approvedMinutes: 0, multiplier: '2' },
    attendanceAdjustments: [],
    arrears: [],
    variables: [],
    encashmentDays: '0',
    loans: [],
    ytd: { taxableIncome: '0.00', taxWithheld: '0.00' },
    expectedFutureBonuses: '0',
    previousNet: null,
    bankAccount: { hasApproved: true, changedInPeriod: false },
    missingPunchDays: 0,
    rules: {
      tax: {
        slabs: [
          { upTo: '375000.00', rate: '0' },
          { upTo: '675000.00', rate: '0.10' },
          { upTo: '1075000.00', rate: '0.15' },
          { upTo: null, rate: '0.25' },
        ],
        exemptionDivisor: 3,
        exemptionCap: '450000.00',
        minimumTax: '5000.00',
      },
      maternityDivisor: 26,
      gratuityDaysPerYear: 30,
    },
    settings: {
      rounding: { mode: 'HALF_UP', increment: '0.01' },
      unpaidDayBasis: 'calendar',
      otHoursBasis: 208,
      otMonthlyLimitHours: 24,
      pfEmployeePercent: '0',
      pfEmployerPercent: '0',
      gratuityProvision: false,
      netChangeFlagPercent: 10,
      encashmentDivisor: 30,
    },
  };
}

describe('applyRuleValues', () => {
  it('leaves the stored input untouched', () => {
    const input = monthlyInput();
    const before = JSON.stringify(input);
    applyRuleValues(input, 'monthly', new Map([['tax.salary.minimum_tax', '9000.00']]));
    expect(JSON.stringify(input)).toBe(before);
  });

  it('changes nothing when the pack changed nothing relevant', () => {
    const input = monthlyInput();
    const out = applyRuleValues(input, 'monthly', new Map());
    expect(out).toEqual(input);
    expect(calculateMonthly(out as MonthlyInput).net).toBe(
      calculateMonthly(input).net,
    );
  });

  it('puts the tax slabs where the engine reads them', () => {
    const slabs = [{ upTo: '400000.00', rate: '0' }, { upTo: null, rate: '0.10' }];
    const out = applyRuleValues(
      monthlyInput(),
      'monthly',
      new Map([['tax.salary.slabs', slabs]]),
    );
    expect(out.rules.tax.slabs).toEqual(slabs);
  });

  it('normalises a money rule to two decimals', () => {
    const out = applyRuleValues(
      monthlyInput(),
      'monthly',
      new Map([['tax.salary.exemption_cap', '500000']]),
    );
    expect(out.rules.tax.exemptionCap).toBe('500000.00');
  });

  it('puts the overtime multiplier on the overtime fact, not on rules', () => {
    const out = applyRuleValues(
      monthlyInput(),
      'monthly',
      new Map([['overtime.rate_multiplier', '3']]),
    ) as MonthlyInput;
    expect(out.overtime.multiplier).toBe('3');
  });

  it('places the bonus rules only on a bonus run', () => {
    const monthly = applyRuleValues(
      monthlyInput(),
      'monthly',
      new Map<string, unknown>([
        ['bonus.festival.cap_months_of_basic', '2'],
        ['bonus.festival.min_service_months', 24],
      ]),
    );
    expect(monthly).not.toHaveProperty('capMonthsOfBasic');
    expect(monthly).not.toHaveProperty('minServiceMonths');
    expect(monthly).toEqual(monthlyInput()); // nothing else moved either
  });

  /**
   * The point of the whole exercise: a changed slab moves tax and net, and
   * nothing else about the payslip moves with it.
   */
  it('a raised tax-free threshold lowers tax and raises net, alone', () => {
    const input = monthlyInput();
    const before = calculateMonthly(input);
    const raised = structuredClone(input.rules.tax.slabs);
    raised[0].upTo = '400000.00';
    const after = calculateMonthly(
      applyRuleValues(input, 'monthly', new Map([['tax.salary.slabs', raised]])) as MonthlyInput,
    );

    expect(Number(after.tax)).toBeLessThan(Number(before.tax));
    expect(Number(after.net)).toBeGreaterThan(Number(before.net));
    expect(after.gross).toBe(before.gross); // the law changed tax, not pay
    expect(after.engineVersion).toBe(before.engineVersion);
  });

  /**
   * The drift guard. PayrollInputService reads rule values into the engine
   * input; this module writes them back. If someone adds a rule to the input
   * service and not here, the impact report would quietly hold that value
   * still and under-report what an Admin is about to accept.
   */
  it('substitutes every key that reaches the engine', () => {
    const engineInputKeys = Object.entries(CONSUMERS)
      .filter(([, c]) => c.engineInput)
      .map(([key]) => key)
      .sort();
    expect([...SUBSTITUTED_KEYS].sort()).toEqual(engineInputKeys);
  });

  /** And every key it claims to substitute really is read by that service. */
  it('claims no key the payroll input service does not read', () => {
    const service = readFileSync(
      join(import.meta.dirname, 'payroll-input.service.ts'),
      'utf8',
    );
    const missing = SUBSTITUTED_KEYS.filter((key) => !service.includes(`'${key}'`));
    expect(missing).toEqual([]);
  });
});

describe('summarise', () => {
  const impact = (code: string, netDelta: string, taxDelta: string): EmployeeImpact => ({
    employeeId: code,
    employeeCode: code,
    name: code,
    netBefore: '0.00',
    netAfter: '0.00',
    netDelta,
    taxBefore: '0.00',
    taxAfter: '0.00',
    taxDelta,
  });

  it('counts only the employees whose pay actually moved', () => {
    const out = summarise([
      impact('A', '500.00', '-500.00'),
      impact('B', '0.00', '0.00'),
      impact('C', '250.00', '-250.00'),
    ]);
    expect(out).toEqual({
      employees: 3,
      employeesAffected: 2,
      netDelta: '750.00',
      taxDelta: '-750.00',
    });
  });

  it('reports no one affected when the pack moved nothing', () => {
    expect(summarise([impact('A', '0.00', '0.00')])).toMatchObject({
      employeesAffected: 0,
      netDelta: '0.00',
    });
  });
});
