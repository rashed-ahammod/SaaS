/**
 * What a new rule pack would do to payroll (reshape plan W2).
 *
 * This lives in the payroll module, not in rules, because the dependency only
 * runs one way: payroll reads rule values, so payroll may read rule packs, and
 * rules must not learn about payroll runs to answer a question about them.
 * RulesService supplies the diff; this service owns the replay, the tables it
 * reads and the engine it calls.
 *
 * Nothing is saved. The engine runs in memory on inputs already stored, so an
 * Admin can ask the question as often as they like before deciding.
 */
import { Injectable } from '@nestjs/common';
import {
  calculateBonus,
  calculateMonthly,
  type BonusInput,
  type MonthlyInput,
} from '../../payroll-engine/index.js';
import { DatabaseService } from '../../platform/db/database.service.js';
import { Money } from '../../platform/money/money.js';
import { RulesService } from '../rules/rules.service.js';
import type { StoredInput } from './payroll-input.service.js';
import {
  applyRuleValues,
  summarise,
  type EmployeeImpact,
} from './rule-pack-impact.js';

@Injectable()
export class LawImpactService {
  constructor(
    private readonly db: DatabaseService,
    private readonly rules: RulesService,
  ) {}

  /**
   * The last payroll actually paid, replayed under the new pack.
   *
   * The basis is the most recent approved or disbursed run, because that is the
   * best evidence of what the company really pays. Each employee's stored
   * engine input is replayed with only the rule values changed, so a difference
   * is attributable to the law and to nothing else: same engine version, same
   * attendance, same salary, same year-to-date.
   */
  async impactOfPack(packId: string, from?: string) {
    const diff = await this.rules.diffPack(packId, from);

    const run = await this.db.tx
      .selectFrom('payroll_runs')
      .select(['id', 'period', 'run_type', 'state'])
      .where('state', 'in', ['approved', 'disbursed'])
      .orderBy('period', 'desc')
      .orderBy('created_at', 'desc')
      .executeTakeFirst();

    const header = {
      pack: diff.pack,
      comparedWith: diff.comparedWith,
      from: diff.from,
      unverifiedValues: diff.unverifiedValues,
      changes: diff.changes,
    };
    if (!run) {
      return {
        ...header,
        basis: null,
        note: 'No approved payroll run to replay yet, so no payslip impact can be shown',
        summary: null,
        outsidePayroll: [],
        employees: [] as EmployeeImpact[],
      };
    }

    // only a changed rule the engine actually reads can move a payslip
    const engineChanges = diff.changes.filter((c) => c.engineInput);
    const values = new Map<string, unknown>(
      engineChanges.filter((c) => c.after !== null).map((c) => [c.key, c.after]),
    );

    const rows = await this.db.tx
      .selectFrom('payroll_run_employees as pe')
      .innerJoin('employees as e', 'e.id', 'pe.employee_id')
      .select([
        'pe.employee_id',
        'pe.input',
        'pe.net',
        'pe.tax',
        'e.employee_code',
        'e.full_name_en',
      ])
      .where('pe.run_id', '=', run.id)
      .orderBy('e.employee_code')
      .execute();

    const employees: EmployeeImpact[] = [];
    for (const row of rows) {
      // a run stores { kind, input, refs }; its kind is what the engine was called with
      const stored = row.input as unknown as StoredInput;
      const replayed = applyRuleValues(stored.input, stored.kind, values);
      const after =
        stored.kind === 'bonus'
          ? calculateBonus(replayed as BonusInput)
          : calculateMonthly(replayed as MonthlyInput);
      employees.push({
        employeeId: row.employee_id,
        employeeCode: row.employee_code,
        name: row.full_name_en,
        netBefore: row.net,
        netAfter: after.net,
        netDelta: Money.of(after.net).minus(row.net).toDb(),
        taxBefore: row.tax,
        taxAfter: after.tax,
        taxDelta: Money.of(after.tax).minus(row.tax).toDb(),
      });
    }

    return {
      ...header,
      basis: {
        runId: run.id,
        period: run.period,
        runType: run.run_type,
        state: run.state,
      },
      note:
        engineChanges.length === 0
          ? 'None of the changed rules reach the payroll engine, so no payslip changes'
          : null,
      summary: summarise(employees),
      /** Changed rules the engine does not read: real changes, no payslip effect. */
      outsidePayroll: diff.changes
        .filter((c) => !c.engineInput)
        .map((c) => ({
          key: c.key,
          area: c.area,
          what: c.what,
          before: c.before,
          after: c.after,
        })),
      employees: employees.filter((e) => !Money.of(e.netDelta).isZero()),
    };
  }
}
