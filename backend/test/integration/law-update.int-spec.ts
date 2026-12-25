/**
 * The law-update flow (reshape plan W2): an Admin is shown exactly what a new
 * rule pack changes and what it would do to payroll, before accepting it.
 *
 * Pack 2026.4 replaces the FY 2026-27 salary tax placeholders of 2026.3 with
 * the Finance Act figures -- tax-free threshold 375,000 -> 400,000, salary
 * exemption cap 450,000 -> 500,000 -- and raises the tax deducted at source
 * from professional fees 10% -> 12%. The first two reach the payroll engine;
 * the third does not, and the report has to say so.
 *
 * The acceptance the plan asks for is "the payslips match the impact shown".
 * An approved run cannot be recalculated in place (results freeze on
 * submission), so this proves the same thing at the point where it could
 * actually break: after accepting, PayrollInputService is asked to build the
 * period's input again through the ordinary path, and the engine is run on it.
 * If the impact's replay put a rule value anywhere other than where that
 * service reads it, these two numbers diverge. They are checked to the paisa.
 */
import type { INestApplication } from '@nestjs/common';
import { calculateMonthly, type MonthlyInput } from '../../src/payroll-engine/index.js';
import { PayrollInputService } from '../../src/modules/payroll/payroll-input.service.js';
import { ManualClock } from '../../src/platform/clock.js';
import { startApp } from './api-client.js';
import { createBdCompany, type BdCompany } from './bd-company.js';
import { appDb } from './helpers.js';

const db = appDb();
const clock = new ManualClock(new Date('2026-10-15T10:00:00+06:00'));
let app: INestApplication;
let co: BdCompany;
let c: string;
let packs: Array<{ id: string; code: string; version: string }>;
let septemberRun: string;

const GROSS: Array<[keyof BdCompany, string]> = [
  ['md', '150000'],
  ['hr', '80000'],
  ['accounts', '90000'],
  ['financeOfficer', '40000'],
  ['salesHead', '100000'],
  ['rafi', '30000'],
];

const packId = (version: string) =>
  packs.find((p) => p.code === 'BD-LABOUR' && p.version === version)!.id;

async function lockMonthAllPresent(period: string) {
  await co.hr.api
    .post('/attendance/locks', { companyId: co.companyId, period })
    .expect(201);
  await db.withTenant({ tenantId: co.tenant.id }, async () => {
    await db.tx
      .updateTable('attendance_days')
      .set({ status: 'present', worked_minutes: 540 })
      .where('company_id', '=', co.companyId)
      .where('work_date', '>=', `${period}-01`)
      .where('work_date', '<', period === '2026-09' ? '2026-10-01' : '2026-11-01')
      .where('status', '=', 'absent')
      .execute();
  });
}

async function approveRun(runId: string) {
  const run = (await co.hr.api.get(`/payroll-runs/${runId}`).expect(200)).body;
  for (const f of run.flags.filter((x: { cleared: boolean }) => !x.cleared)) {
    await co.hr.api
      .post(`/payroll-flags/${f.id}/clear`, { reason: `Checked: ${f.code}` })
      .expect(200);
  }
  const submitted = (
    await co.hr.api.post(`/payroll-runs/${runId}/submit`).expect(200)
  ).body;
  await co.accounts.api
    .post(`/approvals/requests/${submitted.approvalRequestId}/approve`, {})
    .expect(200);
  await co.md.api
    .post(`/approvals/requests/${submitted.approvalRequestId}/approve`, {})
    .expect(200);
}

beforeAll(async () => {
  app = await startApp({ clock });
  co = await createBdCompany(app, db);
  c = `/companies/${co.companyId}`;
  packs = (await co.owner.get('/rule-packs').expect(200)).body.packs;

  // the company is on 2026.3, the pack whose FY 2026-27 tax values are placeholders
  await co.owner
    .post(`/rule-packs/${packId('2026.3')}/accept`, {
      effectiveFrom: '2025-01-01',
    })
    .expect(201);
  const structureId = (
    await co.hr.api.post(`${c}/salary-heads/defaults`).expect(201)
  ).body.structureId;
  for (const [key, gross] of GROSS) {
    await co.hr.api
      .post(`/employees/${(co[key] as BdCompany['rafi']).employeeId}/salaries`, {
        effectiveFrom: '2025-01-01',
        gross,
        structureId,
        reason: 'Joining salary',
      })
      .expect(201);
  }

  // one month of September 2026 payroll, approved: the basis the impact replays
  await lockMonthAllPresent('2026-09');
  septemberRun = (
    await co.hr.api
      .post(`${c}/payroll-runs`, { runType: 'regular', period: '2026-09' })
      .expect(201)
  ).body.id;
  await co.hr.api.post(`/payroll-runs/${septemberRun}/calculate`).expect(200);
  await approveRun(septemberRun);
}, 240_000);

afterAll(async () => {
  await app.close();
  await db.close();
});

describe('what a new pack changes', () => {
  it('names each changed rule, both values, and where it is read', async () => {
    const res = await co.md.api
      .get(`/rule-packs/${packId('2026.4')}/diff?from=2026-09-01`)
      .expect(200);
    expect(res.body).toMatchObject({
      pack: 'BD-LABOUR 2026.4',
      comparedWith: 'BD-LABOUR 2026.3',
      alreadyAccepted: false,
    });

    const byKey = Object.fromEntries(
      res.body.changes.map((ch: { key: string }) => [ch.key, ch]),
    );
    expect(Object.keys(byKey).sort()).toEqual([
      'tax.salary.exemption_cap',
      'tax.salary.slabs',
      'tax.tds.vendor_categories',
    ]);
    expect(byKey['tax.salary.exemption_cap']).toMatchObject({
      kind: 'changed',
      area: 'payroll',
      engineInput: true,
      before: '450000.00',
      after: '500000.00',
    });
    expect(byKey['tax.salary.slabs'].before[0]).toEqual({
      upTo: '375000.00',
      rate: '0',
    });
    expect(byKey['tax.salary.slabs'].after[0]).toEqual({
      upTo: '400000.00',
      rate: '0',
    });
    // a real change that moves no payslip, and the report must not pretend otherwise
    expect(byKey['tax.tds.vendor_categories']).toMatchObject({
      area: 'tds',
      engineInput: false,
    });
  });

  it('says nothing changed against the pack already in use', async () => {
    const res = await co.md.api
      .get(`/rule-packs/${packId('2026.3')}/diff?from=2026-09-01`)
      .expect(200);
    expect(res.body).toMatchObject({ alreadyAccepted: true, changes: [] });
  });

  /** Two versions behind is the whole distance, not the last hop. */
  it('compares against what we use, not against the newest version', async () => {
    const res = await co.md.api
      .get(`/rule-packs/${packId('2026.2')}/diff?from=2026-09-01`)
      .expect(200);
    expect(res.body.comparedWith).toBe('BD-LABOUR 2026.3');
    const keys = res.body.changes.map((ch: { key: string }) => ch.key);
    expect(keys).toContain('tax.tds.vendor_categories'); // 2026.3 added it
  });

  it('an employee cannot read rule packs at all', async () => {
    await co.rafi.api
      .get(`/rule-packs/${packId('2026.4')}/diff`)
      .expect(403);
  });
});

describe('what it would do to payroll', () => {
  it('replays the last approved run and reports the change per employee', async () => {
    const res = await co.md.api
      .get(`/rule-packs/${packId('2026.4')}/impact?from=2026-09-01`)
      .expect(200);

    expect(res.body.basis).toMatchObject({
      period: '2026-09',
      runType: 'regular',
      state: 'approved',
    });
    expect(res.body.summary.employees).toBe(GROSS.length);

    // a higher tax-free threshold cuts tax, so net rises
    expect(Number(res.body.summary.taxDelta)).toBeLessThan(0);
    expect(Number(res.body.summary.netDelta)).toBeGreaterThan(0);
    for (const e of res.body.employees) {
      expect(Number(e.taxDelta)).toBeLessThanOrEqual(0);
      expect(Number(e.netDelta)).toBeGreaterThanOrEqual(0);
      expect(Number(e.netDelta)).toBeCloseTo(-Number(e.taxDelta), 2);
    }
  });

  it('keeps a changed rule the engine never reads out of the payslip figures', async () => {
    const res = await co.md.api
      .get(`/rule-packs/${packId('2026.4')}/impact?from=2026-09-01`)
      .expect(200);
    expect(res.body.outsidePayroll.map((o: { key: string }) => o.key)).toEqual([
      'tax.tds.vendor_categories',
    ]);
  });

  it('changes nothing in the database', async () => {
    const before = (
      await co.hr.api.get(`/payroll-runs/${septemberRun}`).expect(200)
    ).body;
    await co.md.api
      .get(`/rule-packs/${packId('2026.4')}/impact?from=2026-09-01`)
      .expect(200);
    const after = (
      await co.hr.api.get(`/payroll-runs/${septemberRun}`).expect(200)
    ).body;
    expect(after.totals).toEqual(before.totals);
    expect(after.state).toBe('approved');
  });
});

describe('accepting it', () => {
  /**
   * The plan's acceptance. The impact promised a number; after acceptance the
   * ordinary input path is asked to build the same period again and the engine
   * is run on it. Same facts, new rules: if the replay had put a value in the
   * wrong place these would not agree.
   */
  it('the payslips a recalculation would produce match the impact, to the paisa', async () => {
    const impact = (
      await co.md.api
        .get(`/rule-packs/${packId('2026.4')}/impact?from=2026-09-01`)
        .expect(200)
    ).body;
    expect(impact.employees.length).toBeGreaterThan(0);

    await co.owner
      .post(`/rule-packs/${packId('2026.4')}/accept`, {
        effectiveFrom: '2026-09-01',
        note: 'Finance Act 2026 figures',
      })
      .expect(201);

    const inputs = app.get(PayrollInputService);
    const rebuilt = await db.withTenant(
      { tenantId: co.tenant.id, userId: co.hr.userId },
      () => inputs.buildRegular(co.companyId, '2026-09'),
    );

    for (const predicted of impact.employees) {
      const prepared = rebuilt.find((p) => p.employeeId === predicted.employeeId);
      expect(prepared, `no rebuilt input for ${predicted.employeeCode}`).toBeDefined();
      const actual = calculateMonthly(prepared!.input as MonthlyInput);
      expect(actual.net, `net for ${predicted.employeeCode}`).toBe(
        predicted.netAfter,
      );
      expect(actual.tax, `tax for ${predicted.employeeCode}`).toBe(
        predicted.taxAfter,
      );
    }
  });

  it('after acceptance the new values are the ones in force', async () => {
    const res = await co.md.api
      .get('/rules/tax.salary.exemption_cap?date=2026-09-15')
      .expect(200);
    expect(res.body).toMatchObject({
      value: '500000.00',
      pack: 'BD-LABOUR 2026.4',
    });
  });
});
