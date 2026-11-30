/**
 * A quick Gate 1 demo on an existing company (default: Demo Trading Ltd).
 *
 * Reads the company's CALCULATED regular payroll run for a month and writes an
 * "old system" register for it, with a few differences put in on purpose, so the
 * Gate 1 screen can be shown in five minutes. Because it starts from the ERP's own
 * figures, it proves nothing about the ERP: it is for showing the screen only.
 *
 *   npm run pilot:demo-register -- 2026-10
 *   -> scripts/pilot-rehearsal/data/demo-register-<company>-2026-10.csv
 *
 * The differences (all on purpose, see the printout):
 *   1. every figure rounded to whole taka, as many old systems do  -> inside a 1.00 tolerance
 *   2. the highest taxpayer: old system withheld 250 more tax     -> "old system used last year's slabs"
 *   3. the lowest paid employee: old system paid a 500 mobile allowance the ERP does not have
 *   4. one extra row, DEMO-C001, a contract driver who is not an employee in the ERP
 *
 * Environment: REHEARSAL_API_URL, REHEARSAL_WORKSPACE (demo), REHEARSAL_LOGIN
 * (an HR login, default farzana.akter@demo.test), REHEARSAL_PASSWORD,
 * REHEARSAL_COMPANY (legal name, default Demo Trading Ltd).
 */
import 'dotenv/config';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { Decimal } from 'decimal.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const API = (process.env.REHEARSAL_API_URL ?? 'http://localhost:3000').replace(/\/$/, '');
const WORKSPACE = process.env.REHEARSAL_WORKSPACE ?? 'demo';
const LOGIN = process.env.REHEARSAL_LOGIN ?? 'farzana.akter@demo.test';
const PASSWORD = process.env.REHEARSAL_PASSWORD ?? 'Demo-Pass-123';
const COMPANY = process.env.REHEARSAL_COMPANY ?? 'Demo Trading Ltd';

let token = '';
async function call<T = any>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${path} -> ${res.status} ${text}`);
  // an empty body (e.g. 204) is null; the caller names what it expects, as in load.ts
  return (text ? JSON.parse(text) : null) as T;
}
const items = (r: any): any[] => (Array.isArray(r) ? r : (r?.items ?? []));

async function main() {
  const period = process.argv[2];
  if (!/^\d{4}-\d{2}$/.test(period ?? ''))
    throw new Error('Give the month: npm run pilot:demo-register -- 2026-10');

  const login = await call('/auth/login', { workspace: WORKSPACE, login: LOGIN, password: PASSWORD });
  if (login.mfaRequired) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const code = (await rl.question(`2FA code for ${LOGIN}: `)).trim();
    rl.close();
    token = (await call('/auth/mfa/verify', { mfaToken: login.mfaToken, code })).accessToken;
  } else token = login.accessToken;

  const company = items(await call('/companies')).find((c) => c.legalName === COMPANY);
  if (!company) throw new Error(`No company "${COMPANY}" visible to ${LOGIN}`);
  const run = items(await call(`/companies/${company.id}/payroll-runs?period=${period}`)).find(
    (r) => r.runType === 'regular' && r.state !== 'cancelled' && r.state !== 'draft',
  );
  if (!run)
    throw new Error(
      `${COMPANY} has no calculated regular run for ${period}. As HR: lock ${period} attendance, create the run, Calculate, then run this again.`,
    );
  const detail = await call(`/payroll-runs/${run.id}`);
  const people: any[] = detail.employees ?? [];
  if (!people.length) throw new Error('The run has no employees (or this login cannot see salaries)');

  // PF per employee from the run's lines
  const pf = new Map<string, Decimal>();
  for (const e of people) {
    const one = await call(`/payroll-runs/${run.id}/employees/${e.employeeId}`);
    const lines: any[] = one.lines ?? [];
    pf.set(e.employeeCode, lines.filter((l) => l.head === 'PF_EMPLOYEE').reduce((s, l) => s.plus(l.amount), new Decimal(0)));
  }

  const taxpayer = [...people].sort((a, b) => Number(b.tax) - Number(a.tax))[0];
  const lowest = [...people].sort((a, b) => Number(a.gross) - Number(b.gross))[0];
  const taka = (d: Decimal.Value) => new Decimal(d).toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
  const notes: string[] = [];

  const rows = people.map((e) => {
    let gross = new Decimal(e.gross);
    let tax = new Decimal(e.tax);
    if (e.employeeCode === taxpayer.employeeCode && tax.isPositive()) {
      tax = tax.plus(250);
      notes.push(`${e.employeeCode}: old system withheld 250 more tax (it still used last year's slabs) - the ERP is right`);
    }
    if (e.employeeCode === lowest.employeeCode) {
      gross = gross.plus(500);
      notes.push(`${e.employeeCode}: old system paid a 500 mobile allowance the ERP does not have - known difference, or add the head`);
    }
    const deductions = new Decimal(e.deductions).minus(e.tax).plus(tax);
    return [e.employeeCode, taka(gross), taka(deductions), taka(gross.minus(deductions)), taka(tax), taka(pf.get(e.employeeCode) ?? 0)];
  });
  rows.push(['DEMO-C001', taka(18000), taka(0), taka(18000), taka(0), taka(0)]);
  notes.push('DEMO-C001: a contract driver paid through the old payroll, not an employee - missing in the ERP, known difference');

  const fmt = (v: unknown) => (v instanceof Decimal ? `"${v.toNumber().toLocaleString('en-US', { minimumFractionDigits: 2 })}"` : String(v));
  const csv = ['employee_code,gross,total_deductions,net,tax,pf_employee', ...rows.map((r) => r.map(fmt).join(','))].join('\n') + '\n';
  const slug = COMPANY.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-+$/, '');
  const file = join(HERE, 'data', `demo-register-${slug}-${period}.csv`);
  writeFileSync(file, csv);

  console.log(`Wrote ${file}`);
  console.log(`Run ${period} (${run.state}), ${people.length} employees. Upload it in Parallel payroll (Gate 1) with tolerance 1.00.`);
  console.log('Differences you should see:');
  for (const n of notes) console.log(`  - ${n}`);
  console.log('Every other employee should match (rounding to whole taka is inside the tolerance).');
}

main().catch((e) => {
  console.error(`Stopped: ${e.message}`);
  process.exitCode = 1;
});
