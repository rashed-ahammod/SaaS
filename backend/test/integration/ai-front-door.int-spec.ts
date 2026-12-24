/**
 * W1: the assistant as the front door. It stops being read-only and starts
 * PREPARING work the user confirms.
 *
 * The acceptance the plan asks for, end to end: an employee types "I need leave
 * this Thursday", sees a correct draft, confirms it, and the request turns up in
 * the manager's approvals inbox through the ordinary chain. The point of these
 * tests is the boundary -- the assistant draws things up, the user commits them,
 * and nothing the model says can save a record by itself.
 *
 * The deterministic fake model stands in for the real one, so what is measured
 * here is the plumbing: tools, permissions, the proposal payload, and that
 * confirming it goes through the same endpoint the screen uses.
 *
 * App clock: Thursday 15 Oct 2026, 10:00 Dhaka -- fixed, because leave refuses
 * dates that are too far back, and a test whose dates age would start failing
 * on its own one day for a reason that has nothing to do with the code.
 */
import type { INestApplication } from '@nestjs/common';
import { beforeAll, describe, expect, it } from 'vitest';
import { FakeProvider } from '../../src/modules/ai/gateway/fake.provider.js';
import { ManualClock } from '../../src/platform/clock.js';
import { startApp } from './api-client.js';
import { createBdCompany, type BdCompany } from './bd-company.js';
import { appDb } from './helpers.js';

const clock = new ManualClock(new Date('2026-10-15T10:00:00+06:00'));
const db = appDb();
let app: INestApplication;
let co: BdCompany;

interface Proposal {
  kind: string;
  payload: Record<string, string>;
  summary: string;
}
interface Answer {
  answer: string;
  proposal: Proposal | null;
  toolsUsed: string[];
}

const ask = async (
  who: BdCompany['rafi'],
  question: string,
  language: 'bn' | 'en' = 'en',
): Promise<Answer> =>
  (
    await who.api
      .post('/ai/assistant', { question }, { 'X-Language': language })
      .expect(200)
  ).body;

const myRequests = async () =>
  (await co.rafi.api.get('/me/leave-requests').expect(200)).body.length;

beforeAll(async () => {
  app = await startApp({ clock, aiProvider: new FakeProvider() });
  co = await createBdCompany(app, db);
  const c = `/companies/${co.companyId}`;

  // leave needs a rule pack, the Bangladesh default types, and a grant to draw on
  const packs = (await co.owner.get('/rule-packs').expect(200)).body.packs;
  await co.owner
    .post(
      `/rule-packs/${packs.find((p: { code: string }) => p.code === 'BD-LABOUR').id}/accept`,
      { effectiveFrom: '2025-01-01' },
    )
    .expect(201);
  await co.hr.api.post(`${c}/leave-types/defaults`).expect(201);
  await co.hr.api
    .post('/leave/accruals/run', {
      companyId: co.companyId,
      asOf: '2026-10-15',
    })
    .expect(201);
  // expense categories post to the chart of accounts, so the books come first
  await co.accounts.api
    .post(`${c}/ledger/setup`, { asOf: '2026-10-15' })
    .expect(200);
  await co.accounts.api.post(`${c}/expense-categories/defaults`).expect(201);

  // the Admin switches AI on for the tenant; it is off until someone decides
  await co.md.api.put('/ai/settings', { enabled: true }).expect(200);
}, 180_000);

describe('preparing leave', () => {
  it('draws up a request from a date in words, and saves nothing', async () => {
    const before = await myRequests();
    const res = await ask(co.rafi, 'I need casual leave on 2026-10-22');

    expect(res.toolsUsed).toContain('prepare_leave_request');
    expect(res.proposal).toMatchObject({
      kind: 'leave_request',
      payload: {
        fromDate: '2026-10-22',
        toDate: '2026-10-22',
        employeeId: co.rafi.employeeId,
      },
    });
    // the day count comes from the real preview, not from the model
    expect(res.proposal!.summary).toContain('Casual leave');
    // nothing was applied for
    expect(await myRequests()).toBe(before);
  });

  it('says it is ready to confirm, never that it is done', async () => {
    const res = await ask(co.rafi, 'I want to take casual leave on 2026-10-21');
    expect(res.answer.toLowerCase()).toContain('confirm');
    // It may well say "it has NOT been applied for yet" -- that is the point.
    // What it must never do is claim the thing is done.
    expect(res.answer.toLowerCase()).not.toMatch(
      /\bi have (applied|submitted|saved|sent)\b|\b(has|have) been (applied|submitted|approved|saved) \b(?!.*not)/,
    );
    expect(res.answer.toLowerCase()).toMatch(/not been applied/);
  });

  it('resolves "this Thursday" against today, not against a guess', async () => {
    const res = await ask(co.rafi, 'I need casual leave this Thursday');
    expect(res.proposal?.kind).toBe('leave_request');
    const from = res.proposal!.payload.fromDate;
    // a Thursday, and in the future
    expect(new Date(`${from}T00:00:00Z`).getUTCDay()).toBe(4);
    expect(from > '2026-10-15').toBe(true);
  });

  it('acceptance: confirming the proposal reaches the manager inbox', async () => {
    const res = await ask(co.rafi, 'I need casual leave on 2026-10-26');
    const { employeeId, ...body } = res.proposal!.payload;

    // Confirm = the ordinary endpoint, the ordinary permission, the ordinary chain
    const created = await co.rafi.api
      .post(`/employees/${employeeId}/leave-requests`, body)
      .expect(201);
    expect(created.body.state).toBe('pending');

    const inbox = (await co.salesHead.api.get('/approvals/inbox').expect(200))
      .body;
    expect(
      inbox.map((i: { requestId: string }) => i.requestId),
    ).toContain(created.body.approvalRequestId);
  });

  it('prepares only for the person asking', async () => {
    const res = await ask(co.rafi, 'I need casual leave on 2026-10-27');
    // the employee comes from the signed-in context; the model never supplies it
    expect(res.proposal!.payload.employeeId).toBe(co.rafi.employeeId);
  });

  it('refuses what the real leave rules refuse, and says why', async () => {
    // Rafi is male; maternity leave is not open to him. The eligibility check
    // is the leave module's, not the assistant's -- the assistant only relays
    // it, which is the point: the model cannot talk its way past a rule.
    const res = await ask(co.rafi, 'I need maternity leave on 2026-10-28');
    expect(res.proposal).toBeNull();
    expect(res.answer).toMatch(/could not|not eligible/i);
  });

  it('refuses a weekly holiday, because no day would be counted', async () => {
    // 23 Oct 2026 is a Friday, a weekly holiday at this company
    const res = await ask(co.rafi, 'I need casual leave on 2026-10-23');
    expect(res.proposal).toBeNull();
    expect(res.answer).toMatch(/could not/i);
  });
});

describe('preparing an expense claim', () => {
  it('draws up a claim with the company category, and creates nothing', async () => {
    const res = await ask(
      co.rafi,
      'I want to claim 350 taka I spent on a CNG to the Gazipur site on 2026-10-20',
    );
    expect(res.toolsUsed).toContain('prepare_expense_claim');
    expect(res.proposal?.kind).toBe('expense_claim');
    expect(res.proposal!.summary).toContain('350');

    const claims = (await co.rafi.api.get('/me/expense-claims').expect(200))
      .body;
    expect(claims).toHaveLength(0);
  });
});

describe('what is waiting for me', () => {
  it('is empty for an employee who approves nothing', async () => {
    const res = await ask(co.rafi, 'What approvals are waiting for me?');
    expect(res.toolsUsed).toContain('list_my_pending_approvals');
    expect(res.answer.toLowerCase()).toContain('nothing');
    expect(res.proposal).toBeNull();
  });

  it('lists the manager own pending items', async () => {
    const res = await ask(co.salesHead, 'What approvals are waiting for me?');
    expect(res.toolsUsed).toContain('list_my_pending_approvals');
    // the leave confirmed above is still waiting on this manager
    expect(res.answer).toMatch(/waiting for your approval/i);
  });
});
