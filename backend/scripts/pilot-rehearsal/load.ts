/**
 * Gate 1 rehearsal loader: builds "Padma Pilot Ltd", a made-up pilot company,
 * through the public API only - the same screens and rules a real pilot goes through.
 *
 *   npm run pilot:rehearsal -- setup      company, org, payroll setup, imports, logins,
 *                                         consents, October + November punches, October locked,
 *                                         October commissions
 *   npm run pilot:rehearsal -- november   November locked, November commissions, the
 *                                         mid-November increment (do it after October is accepted)
 *
 * Environment (backend/.env or the shell):
 *   REHEARSAL_API_URL        default http://localhost:3000
 *   REHEARSAL_WORKSPACE      default demo
 *   REHEARSAL_LOGIN          a workspace owner / Admin + HR login, default admin@demo.test
 *   REHEARSAL_PASSWORD       its password
 *   REHEARSAL_USER_PASSWORD  password for the three pilot logins this creates
 *
 * Where 2FA is on, the script asks for a 6-digit code at sign-in and before each
 * step-up action (granting roles, creating the device key).
 *
 * Safe to run again: whatever already exists is reused.
 * This is a rehearsal company. It is NOT a pilot, and its figures prove the flow,
 * not the law: see README.md.
 */
import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA = join(HERE, 'data');
const API = (process.env.REHEARSAL_API_URL ?? 'http://localhost:3000').replace(/\/$/, '');
const WORKSPACE = process.env.REHEARSAL_WORKSPACE ?? 'demo';
const LOGIN = process.env.REHEARSAL_LOGIN ?? 'admin@demo.test';
const PASSWORD = process.env.REHEARSAL_PASSWORD ?? 'Demo-Pass-123';
const USER_PASSWORD = process.env.REHEARSAL_USER_PASSWORD ?? 'Pilot-Pass-2026';

interface Scenario {
  org: {
    company: { legalName: string; shortName: string; employeeCodePrefix: string; fiscalYearStart: string };
    branches: Array<{ code: string; name: string; weekendDays: string[] }>;
    departments: Array<{ code: string; name: string }>;
    designations: Array<{ code: string; nameEn: string }>;
    grades: Array<{ code: string; name: string; rank: number; otEligible: boolean; salaryMin: string; salaryMax: string }>;
    shift: Record<string, unknown>;
    payrollSettings: Record<string, string>;
    cutOverDate: string;
  };
  attendance: Record<string, { absent: Record<string, string[]>; missingOut: Record<string, string[]> }>;
  variables: Record<string, Record<string, string>>;
  events: Record<string, Array<{ type: string; employee?: string; effectiveFrom?: string; gross?: string; reason?: string }>>;
}
const scenario: Scenario = JSON.parse(readFileSync(join(DATA, 'scenario.json'), 'utf8'));

/** The three pilot logins: maker, checker and approver are three different people. */
const PILOT_LOGINS = [
  { email: 'pilot.hr@padma-pilot.test', employee: 'PPL-00002', role: 'hr' },
  { email: 'pilot.accounts@padma-pilot.test', employee: 'PPL-00003', role: 'accounts' },
  { email: 'pilot.admin@padma-pilot.test', employee: 'PPL-00001', role: 'admin' },
] as const;

// ===================================================================== http

const rl = createInterface({ input: process.stdin, output: process.stdout });
let token = '';
let mfa = false;

async function ask(question: string) {
  return (await rl.question(question)).trim();
}

class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: unknown,
    what: string,
  ) {
    super(`${what} -> ${status} ${JSON.stringify(body)}`);
  }
}

async function call<T = any>(
  method: string,
  path: string,
  body?: unknown,
  opts: { stepUp?: boolean; form?: FormData; auth?: string } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  if (opts.auth) headers.Authorization = opts.auth;
  else if (token) headers.Authorization = `Bearer ${token}`;
  if (method !== 'GET') headers['Idempotency-Key'] = randomUUID();
  if (opts.stepUp && mfa) headers['X-OTP-Code'] = await ask(`  2FA code for ${method} ${path}: `);
  let payload: BodyInit | undefined;
  if (opts.form) payload = opts.form;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${API}${path}`, { method, headers, body: payload });
  const text = await res.text();
  const data = text ? safeJson(text) : null;
  if (!res.ok) throw new ApiError(res.status, data, `${method} ${path}`);
  return data as T;
}

function safeJson(text: string) {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

const list = async <T = any>(path: string): Promise<T[]> => {
  const r = await call(path.startsWith('GET ') ? 'GET' : 'GET', path);
  return Array.isArray(r) ? r : (r?.items ?? r?.data ?? []);
};

async function signIn() {
  const r = await call('POST', '/auth/login', { workspace: WORKSPACE, login: LOGIN, password: PASSWORD });
  if (r.mfaRequired) {
    mfa = true;
    const code = await ask(`2FA code for ${LOGIN}: `);
    token = (await call('POST', '/auth/mfa/verify', { mfaToken: r.mfaToken, code })).accessToken;
  } else token = r.accessToken;
  const me = await call('GET', '/auth/me');
  console.log(`signed in to "${WORKSPACE}" at ${API} as ${me.user?.email ?? LOGIN}`);
}

// ================================================================ org setup

async function ensureCompany(): Promise<string> {
  const c = scenario.org.company;
  const found = (await list('/companies')).find((x: any) => x.legalName === c.legalName);
  if (found) return found.id;
  const created = await call('POST', '/companies', c);
  console.log(`  company created: ${c.legalName}`);
  return created.id;
}

async function ensureOrg(companyId: string) {
  const o = scenario.org;
  const ids: Record<string, Record<string, string>> = { branch: {}, dept: {}, desig: {}, grade: {} };
  const sets = [
    ['branch', 'branches', o.branches],
    ['dept', 'departments', o.departments],
    ['desig', 'designations', o.designations],
    ['grade', 'grades', o.grades],
  ] as const;
  for (const [key, path, items] of sets) {
    const existing = await list(`/companies/${companyId}/${path}`);
    for (const item of items as Array<{ code: string }>) {
      const have = existing.find((e: any) => e.code === item.code);
      ids[key][item.code] = have ? have.id : (await call('POST', `/companies/${companyId}/${path}`, item)).id;
    }
  }
  const shifts = await list(`/companies/${companyId}/shifts`);
  if (!shifts.some((s: any) => s.code === o.shift.code))
    await call('POST', `/companies/${companyId}/shifts`, o.shift);
  console.log('  organization ready: 2 branches, 6 departments, 7 designations, 5 grades, office shift 9:00-18:00');
  return ids;
}

async function ensurePayrollSetup(companyId: string) {
  await call('POST', `/companies/${companyId}/salary-heads/defaults`);
  const current = await call('GET', `/companies/${companyId}/payroll-settings`);
  await call('PUT', `/companies/${companyId}/payroll-settings`, {
    ...stripSettings(current),
    ...scenario.org.payrollSettings,
  });
  console.log('  payroll setup: Bangladesh heads, structure STD (Basic 60%), PF 10% + 10%, rounding to paisa');
}

/** The settings fields PUT accepts (GET also returns companyId, engine, saved, version). */
function stripSettings(s: any) {
  const { companyId: _c, engine: _e, saved: _s, version: _v, ...rest } = s ?? {};
  return rest;
}

// ================================================================== imports

const IMPORTS = [
  ['employees', '1-employees.csv'],
  ['salaries', '2-salaries.csv'],
  ['ytd_openings', '4-ytd_openings.csv'],
  ['loans', '5-loans.csv'],
  ['bank_accounts', '6-bank_accounts.csv'],
] as const;

async function runImports(companyId: string) {
  const batches = await list(`/companies/${companyId}/imports`);
  for (const [entity, file] of IMPORTS) {
    if (batches.some((b: any) => b.entity === entity && b.state === 'committed')) {
      console.log(`  import ${entity}: already committed`);
      continue;
    }
    const form = new FormData();
    form.set('entity', entity);
    form.set('cutOverDate', scenario.org.cutOverDate);
    form.set('file', new Blob([readFileSync(join(DATA, file))], { type: 'text/csv' }), file);
    const batch = await call('POST', `/companies/${companyId}/imports`, undefined, { form });
    const detail = await call('GET', `/imports/${batch.id}`);
    const bad = (detail.rows ?? []).filter((r: any) => (r.errors ?? []).length);
    if (bad.length) {
      console.error(`  import ${entity}: ${bad.length} row(s) with errors`, JSON.stringify(bad.slice(0, 5), null, 1));
      await call('POST', `/imports/${batch.id}/discard`);
      throw new Error(`Fix ${file} first`);
    }
    await call('POST', `/imports/${batch.id}/commit`);
    console.log(`  import ${entity}: ${detail.rows?.length ?? '?'} rows committed`);
  }
}

async function employeesByCode(companyId: string): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  for (let page = 1; ; page++) {
    const r = await call('GET', `/employees?companyId=${companyId}&page=${page}&pageSize=100`);
    const items: any[] = Array.isArray(r) ? r : (r.items ?? []);
    for (const e of items) map.set(e.employeeCode, e.id);
    if (Array.isArray(r) || items.length < 100) break;
  }
  return map;
}

// ================================================================== logins

async function ensurePilotLogins(companyId: string, employees: Map<string, string>) {
  const users = await list('/users?q=padma-pilot.test');
  for (const p of PILOT_LOGINS) {
    let user = users.find((u: any) => u.email === p.email);
    if (!user)
      user = await call('POST', '/users', {
        email: p.email,
        password: USER_PASSWORD,
        employeeId: employees.get(p.employee),
        preferredLanguage: 'en',
      });
    const detail = await call('GET', `/users/${user.id}`);
    const has = (detail.roles ?? []).some(
      (r: any) => (r.systemRole ?? r.role) === p.role && r.scopeId === companyId && !r.revokedAt,
    );
    if (!has)
      await call(
        'POST',
        `/users/${user.id}/roles`,
        { role: p.role, scopeType: 'company', scopeId: companyId },
        { stepUp: true },
      );
  }
  console.log(`  logins: ${PILOT_LOGINS.map((p) => `${p.email} (${p.role})`).join(', ')}`);
}

// ============================================================== attendance

/** The punch-machine user number of an employee: the digits of the code. */
const deviceUser = (code: string) => String(Number(code.slice(-5)));

async function ensureAttendanceProfiles(employees: Map<string, string>) {
  for (const [code, id] of employees) {
    const consents = await call('GET', `/employees/${id}/consents`);
    const current: any[] = consents?.current ?? (Array.isArray(consents) ? consents : []);
    const granted = current.some((c) => c.purpose === 'biometric_attendance' && c.status === 'granted');
    if (!granted)
      await call('POST', `/employees/${id}/consents`, { purpose: 'biometric_attendance', granted: true });
    const profile = await call('GET', `/employees/${id}/attendance-profile`);
    if (profile?.deviceUserId !== deviceUser(code))
      await call('PATCH', `/employees/${id}/attendance-profile`, {
        deviceUserId: deviceUser(code),
        ...(profile?.version !== undefined ? { version: profile.version } : {}),
      });
  }
  console.log(`  ${employees.size} employees: signed biometric consent recorded, device user numbers set`);
}

let deviceKey = '';
async function ensureDeviceKey(companyId: string) {
  if (deviceKey) return deviceKey;
  const r = await call(
    'POST',
    '/service-keys',
    { name: `Padma Pilot punch machines ${new Date().toISOString().slice(0, 10)}`, permissions: ['attendance.ingest'], companyId },
    { stepUp: true },
  );
  deviceKey = r.authorizationHeader;
  return deviceKey;
}

/** Working days of a month for a branch (weekend Fri + Sat, no holiday calendar). */
function workingDays(period: string): string[] {
  const [y, m] = period.split('-').map(Number);
  const days: string[] = [];
  for (let d = 1; d <= new Date(Date.UTC(y, m, 0)).getUTCDate(); d++) {
    const date = new Date(Date.UTC(y, m - 1, d));
    if ([5, 6].includes(date.getUTCDay())) continue; // Friday, Saturday
    days.push(date.toISOString().slice(0, 10));
  }
  return days;
}

/** Deterministic minutes so every run of the script sends the same punches. */
function jitter(seed: string, spread: number) {
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % spread;
}

async function sendPunches(
  companyId: string,
  period: string,
  branchIds: Record<string, string>,
  people: Array<{ code: string; branch: string }>,
) {
  const plan = scenario.attendance[period];
  const key = await ensureDeviceKey(companyId);
  for (const [branchCode, branchId] of Object.entries(branchIds)) {
    const punches: Array<{ deviceUserId: string; punchedAt: string }> = [];
    for (const p of people.filter((x) => x.branch === branchCode)) {
      for (const date of workingDays(period)) {
        if (plan.absent[p.code]?.includes(date)) continue;
        const at = (minutes: number) =>
          `${date}T${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}:00+06:00`;
        // in 08:50 - 09:09, out 18:00 - 18:34
        punches.push({ deviceUserId: deviceUser(p.code), punchedAt: at(8 * 60 + 50 + jitter(`${p.code}${date}in`, 20)) });
        if (plan.missingOut[p.code]?.includes(date)) continue;
        punches.push({ deviceUserId: deviceUser(p.code), punchedAt: at(18 * 60 + jitter(`${p.code}${date}out`, 35)) });
      }
    }
    const r = await call(
      'POST',
      '/attendance/device-batches',
      { deviceSerial: `PP-${branchCode}-ZK01`, branchId, brand: 'ZKTeco', deviceTime: new Date().toISOString(), punches },
      { auth: key },
    );
    console.log(
      `  ${period} ${branchCode}: ${r.inserted} punches stored, ${r.duplicates} already there` +
        (r.unknownDeviceUsers?.length ? `, unknown device users ${r.unknownDeviceUsers.join(' ')}` : '') +
        (r.noConsent ? `, ${r.noConsent} without consent (not stored)` : ''),
    );
  }
}

async function lockMonth(companyId: string, period: string) {
  const [y, m] = period.split('-').map(Number);
  const to = `${period}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
  const locks = await list(`/attendance/locks?companyId=${companyId}`);
  if (locks.some((l: any) => l.period === period)) {
    console.log(`  ${period}: attendance already locked`);
    return;
  }
  await call('POST', '/attendance/recompute', { companyId, from: `${period}-01`, to });
  const r = await call('POST', '/attendance/locks', { companyId, period });
  console.log(`  ${period}: attendance locked (${r.lockedDays} employee-days)`);
}

async function addVariables(companyId: string, period: string, employees: Map<string, string>) {
  const existing = await list(`/companies/${companyId}/payroll-variables?period=${period}`);
  for (const [code, amount] of Object.entries(scenario.variables[period] ?? {})) {
    const employeeId = employees.get(code)!;
    if (existing.some((v: any) => v.employeeId === employeeId && v.headCode === 'COMMISSION' && v.status !== 'cancelled'))
      continue;
    await call('POST', `/companies/${companyId}/payroll-variables`, {
      employeeId,
      period,
      headCode: 'COMMISSION',
      amount,
      note: `Sales commission ${period} (from the sales head's approved sheet)`,
    });
  }
  console.log(`  ${period}: commissions entered for ${Object.keys(scenario.variables[period] ?? {}).length} salespeople`);
}

async function applyEvents(period: string, employees: Map<string, string>, companyId: string) {
  const structures = await list(`/companies/${companyId}/salary-structures`);
  const structureId = structures.find((s: any) => s.code === 'STD')?.id;
  for (const e of scenario.events[period] ?? []) {
    if (e.type !== 'salary') continue;
    const id = employees.get(e.employee!)!;
    const history = await list(`/employees/${id}/salaries`);
    if (history.some((s: any) => s.effectiveFrom === e.effectiveFrom && !s.cancelledAt)) continue;
    await call('POST', `/employees/${id}/salaries`, {
      effectiveFrom: e.effectiveFrom,
      gross: e.gross,
      structureId,
      reason: e.reason,
    });
    console.log(`  ${e.employee}: salary ${e.gross} from ${e.effectiveFrom}`);
  }
}

// ==================================================================== main

function peopleFromCsv() {
  const [header, ...rows] = readFileSync(join(DATA, '1-employees.csv'), 'utf8').trim().split('\n');
  const cols = header.split(',');
  return rows.map((line) => {
    const v = line.split(',');
    return { code: v[cols.indexOf('employee_code')], branch: v[cols.indexOf('branch_code')] };
  });
}

async function main() {
  const step = process.argv[2] ?? 'setup';
  await signIn();
  const companyId = await ensureCompany();
  const ids = await ensureOrg(companyId);
  const people = peopleFromCsv();

  if (step === 'setup') {
    await ensurePayrollSetup(companyId);
    await runImports(companyId);
    const employees = await employeesByCode(companyId);
    await ensurePilotLogins(companyId, employees);
    await ensureAttendanceProfiles(employees);
    await sendPunches(companyId, '2026-10', ids.branch, people);
    await sendPunches(companyId, '2026-11', ids.branch, people);
    await lockMonth(companyId, '2026-10');
    await addVariables(companyId, '2026-10', employees);
    console.log(`\nPadma Pilot Ltd is ready for the October rehearsal. Company id: ${companyId}`);
    console.log('Next: README.md, "October" - sign in as pilot.hr@padma-pilot.test.');
  } else if (step === 'november') {
    const employees = await employeesByCode(companyId);
    await lockMonth(companyId, '2026-11');
    await addVariables(companyId, '2026-11', employees);
    await applyEvents('2026-11', employees, companyId);
    console.log('\nNovember is ready. Next: README.md, "November".');
  } else throw new Error(`Unknown step "${step}" (setup | november)`);
}

main()
  .catch((e) => {
    console.error(`\nStopped: ${e.message}`);
    process.exitCode = 1;
  })
  .finally(() => rl.close());
