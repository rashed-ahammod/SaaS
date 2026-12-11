import { describe, expect, it } from 'vitest';
import { AmarApi, ApiError, type Api } from '../src/api.js';
import { buildTools } from '../src/tools.js';

/** A fake API that records every call and answers from a table. */
function fakeApi(routes: Record<string, unknown | ((body?: unknown) => unknown)>) {
  const calls: Array<{ method: string; path: string; body?: unknown }> = [];
  const answer = (method: string, path: string, body?: unknown) => {
    calls.push({ method, path, body });
    const hit = routes[`${method} ${path}`];
    if (hit === undefined) throw new ApiError(404, 'NOT_FOUND', `no route ${method} ${path}`);
    if (hit instanceof Error) throw hit;
    return typeof hit === 'function' ? (hit as (b?: unknown) => unknown)(body) : hit;
  };
  const api: Api = {
    get: async (path) => answer('GET', path) as never,
    post: async (path, body) => answer('POST', path, body) as never,
  };
  return { api, calls };
}

const tool = (api: Api, name: string) => buildTools(api).find((t) => t.name === name)!;

const BALANCES = {
  asOf: '2026-12-11',
  balances: [
    { leaveTypeId: 'lt-cl', code: 'CL', nameEn: 'Casual leave', usesBalance: true, balance: 7, pending: 0, available: 7 },
    { leaveTypeId: 'lt-al', code: 'AL', nameEn: 'Annual leave', usesBalance: true, balance: 12, pending: 2, available: 10 },
  ],
};

describe('tool set', () => {
  it('has no tool that confirms, submits, approves or pays', () => {
    const names = buildTools(fakeApi({}).api).map((t) => t.name);
    expect(names).toEqual([
      'get_leave_balance',
      'list_pending_approvals',
      'get_payroll_status',
      'prepare_leave_request',
      'prepare_expense_claim',
    ]);
    for (const n of names) expect(n).not.toMatch(/confirm|submit|approve|pay_|send/);
  });
});

describe('read tools', () => {
  it('get_leave_balance returns what the API calculated', async () => {
    const { api } = fakeApi({ 'GET /me/leave-balances': BALANCES });
    const out = (await tool(api, 'get_leave_balance').run({})) as { leaveTypes: Array<{ available: number }> };
    expect(out.leaveTypes.map((l) => l.available)).toEqual([7, 10]);
  });

  it('list_pending_approvals is read only and points to the app for deciding', async () => {
    const { api, calls } = fakeApi({
      'GET /approvals/inbox': [
        { requestId: 'r1', requestType: 'leave', summary: 'Casual leave', amount: null, days: '1', submittedAt: 't', onBehalfOf: null, assignedBecause: 'line manager' },
      ],
    });
    const out = (await tool(api, 'list_pending_approvals').run({})) as { count: number; note: string };
    expect(out.count).toBe(1);
    expect(out.note).toMatch(/app/);
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
  });

  it('get_payroll_status says "not available" for a user without payroll access', async () => {
    const { api } = fakeApi({ 'GET /companies': new ApiError(403, 'FORBIDDEN', 'no') });
    const out = (await tool(api, 'get_payroll_status').run({})) as { available: boolean };
    expect(out.available).toBe(false);
  });
});

describe('prepare_leave_request', () => {
  const routes = {
    'GET /auth/me': { employeeId: 'emp-1' },
    'GET /me/leave-balances': BALANCES,
    'POST /employees/emp-1/leave-requests/preview': { days: 1, warnings: ['1 teammate is also off'] },
  };

  it('uses the preview endpoint only and saves nothing', async () => {
    const { api, calls } = fakeApi(routes);
    const out = (await tool(api, 'prepare_leave_request').run({
      leaveType: 'casual leave',
      fromDate: '2026-12-17',
      toDate: '2026-12-17',
    })) as { saved: boolean; status: string; calculatedByAmarOffice: { days: number } };
    expect(out.saved).toBe(false);
    expect(out.status).toBe('draft_not_saved');
    expect(out.calculatedByAmarOffice.days).toBe(1);
    const posts = calls.filter((c) => c.method === 'POST');
    expect(posts.map((p) => p.path)).toEqual(['/employees/emp-1/leave-requests/preview']);
    expect(posts[0].body).toMatchObject({ leaveTypeId: 'lt-cl', fromDate: '2026-12-17' });
  });

  it('lists the real leave types when the name is unknown', async () => {
    const { api } = fakeApi(routes);
    await expect(
      tool(api, 'prepare_leave_request').run({ leaveType: 'sabbatical', fromDate: '2026-12-17', toDate: '2026-12-17' }),
    ).rejects.toThrow(/Available: CL \(Casual leave\), AL \(Annual leave\)/);
  });

  it('refuses a login with no employee record', async () => {
    const { api } = fakeApi({ 'GET /auth/me': { employeeId: null } });
    await expect(
      tool(api, 'prepare_leave_request').run({ leaveType: 'CL', fromDate: '2026-12-17', toDate: '2026-12-17' }),
    ).rejects.toMatchObject({ code: 'NO_EMPLOYEE_RECORD' });
  });
});

describe('prepare_expense_claim', () => {
  const routes = {
    'GET /auth/me': { employeeId: 'emp-1' },
    'GET /employees/emp-1': { companyId: 'co-1' },
    'GET /companies/co-1/expense-categories': [{ id: 'c1', code: 'TRAVEL', nameEn: 'Travel' }],
  };

  it('matches categories, totals the lines and creates nothing', async () => {
    const { api, calls } = fakeApi(routes);
    const out = (await tool(api, 'prepare_expense_claim').run({
      title: 'Client visit',
      lines: [
        { expenseDate: '2026-12-10', category: 'travel', description: 'Bus', amount: '1400' },
        { expenseDate: '2026-12-10', category: 'TRAVEL', description: 'Taxi', amount: '350.50' },
      ],
    })) as { total: string; saved: boolean };
    expect(out.total).toBe('1750.50');
    expect(out.saved).toBe(false);
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('rejects an unknown category and lists the real ones', async () => {
    const { api } = fakeApi(routes);
    await expect(
      tool(api, 'prepare_expense_claim').run({
        title: 'x',
        lines: [{ expenseDate: '2026-12-10', category: 'yacht', description: 'd', amount: '10' }],
      }),
    ).rejects.toThrow(/TRAVEL \(Travel\)/);
  });
});

describe('API client', () => {
  const cfg = { baseUrl: 'http://api.test', workspace: 'padma', login: 'rahim', password: 'pw' };
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  it('signs in once, sends the bearer token, and signs in again after a 401', async () => {
    const seen: string[] = [];
    let logins = 0;
    let first = true;
    const fetchFake = (async (url: URL, init: RequestInit) => {
      const path = new URL(url).pathname;
      const auth = (init.headers as Record<string, string>).Authorization;
      seen.push(`${init.method} ${path} ${auth ?? '-'}`);
      if (path === '/auth/login') return json(200, { accessToken: `tok${++logins}` });
      if (first) {
        first = false;
        return json(401, { code: 'AUTH_REQUIRED' });
      }
      return json(200, { ok: true });
    }) as typeof fetch;
    const api = new AmarApi(cfg, fetchFake);
    await expect(api.get('/me/leave-balances')).resolves.toEqual({ ok: true });
    expect(logins).toBe(2);
    expect(seen).toEqual([
      'POST /auth/login -',
      'GET /me/leave-balances Bearer tok1',
      'POST /auth/login -',
      'GET /me/leave-balances Bearer tok2',
    ]);
  });

  it('explains clearly when the account needs a 2FA code', async () => {
    const fetchFake = (async () => json(200, { mfaRequired: true, mfaToken: 'x' })) as unknown as typeof fetch;
    const api = new AmarApi(cfg, fetchFake);
    await expect(api.get('/me/leave-balances')).rejects.toMatchObject({ code: 'AUTH_MFA_REQUIRED' });
  });
});
