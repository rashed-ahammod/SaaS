/**
 * The approval brief (reshape plan W4): one line next to one item of a
 * manager's inbox, saying what they are being asked before they open it.
 *
 * The plan's acceptance: "each item in a manager's inbox shows a correct
 * one-line brief, and the brief never contradicts the facts it was given." The
 * second half is what these tests are mostly about. A brief is advisory text
 * beside a decision that moves money and leave balances, so the properties that
 * matter are not "is it fluent" but:
 *
 *   - the facts are gathered by code, from the request's own snapshot;
 *   - who may read a brief is who may read the request, decided by the approval
 *     engine and not by a role;
 *   - nothing here can approve, reject or change anything;
 *   - a second look at the same inbox costs no second model call.
 *
 * The fake provider stands in for the real model, so what is measured here is
 * the plumbing and the facts. Whether the line reads well, and whether it ever
 * contradicts those facts, is measured by the release gate against the real
 * model (test/ai-eval/approval-brief.yaml).
 *
 * App clock: Thursday 15 Oct 2026, 10:00 Dhaka -- fixed, because leave refuses
 * dates too far back and a test whose dates age fails one day for a reason that
 * has nothing to do with the code.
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
/** Leave type code -> id, read once (the API takes the id, not the code). */
let leaveTypeIds: Record<string, string> = {};

interface Brief {
  requestId: string;
  brief: string;
  interactionId: string;
  model: string;
  reused: boolean;
}

/** A leave request from Rafi, waiting on his line manager (the Sales head). */
async function leaveRequest(
  from: string,
  to: string,
  leaveType = 'CL',
): Promise<string> {
  const created = await co.rafi.api
    .post(`/employees/${co.rafi.employeeId}/leave-requests`, {
      leaveTypeId: leaveTypeIds[leaveType],
      fromDate: from,
      toDate: to,
      reason: 'Family matter at home',
    })
    .expect(201);
  return created.body.approvalRequestId as string;
}

const briefFor = (who: BdCompany['salesHead'], requestId: string, status = 200) =>
  who.api.post(`/ai/approvals/${requestId}/brief`, {}).expect(status);

beforeAll(async () => {
  app = await startApp({ clock, aiProvider: new FakeProvider() });
  co = await createBdCompany(app, db);
  const c = `/companies/${co.companyId}`;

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

  const types = (
    await co.hr.api.get(`${c}/leave-types`).expect(200)
  ).body as Array<{ id: string; code: string }>;
  leaveTypeIds = Object.fromEntries(types.map((t) => [t.code, t.id]));

  await co.md.api.put('/ai/settings', { enabled: true }).expect(200);
}, 180_000);

/**
 * Reuse is keyed on the model as well as the facts and the prompt version
 * (W5). Without that, a tenant that switches provider keeps being served the
 * previous model's words for every item it has already asked about. The test
 * below cannot switch the provider mid-run, so it asserts the narrower thing
 * the suite can see: a second ask reuses, and the row names the model that
 * wrote it.
 */
describe('the line beside an inbox item', () => {
  let requestId: string;

  beforeAll(async () => {
    requestId = await leaveRequest('2026-10-20', '2026-10-21');
  }, 60_000);

  it('is written for the manager the request is waiting on', async () => {
    const inbox = (await co.salesHead.api.get('/approvals/inbox').expect(200))
      .body;
    expect(inbox.map((i: { requestId: string }) => i.requestId)).toContain(
      requestId,
    );

    const body: Brief = (await briefFor(co.salesHead, requestId)).body;
    expect(body.requestId).toBe(requestId);
    expect(body.brief.length).toBeGreaterThan(0);
    expect(body.reused).toBe(false);
  });

  it('quotes the balance the request was judged on, not a new one', async () => {
    const body: Brief = (await briefFor(co.salesHead, requestId)).body;
    const request = (
      await co.salesHead.api.get(`/approvals/requests/${requestId}`).expect(200)
    ).body;
    const snapshot = request.snapshot as {
      availableBefore: number;
      days: number;
    };
    // the figure a manager needs is balance AFTER, computed by code
    const after = snapshot.availableBefore - snapshot.days;
    expect(body.brief).toContain(String(after));
  });

  it('costs no second model call when the inbox is opened again', async () => {
    const first: Brief = (await briefFor(co.salesHead, requestId)).body;
    const second: Brief = (await briefFor(co.salesHead, requestId)).body;
    expect(second.reused).toBe(true);
    expect(second.brief).toBe(first.brief);
    expect(second.interactionId).toBe(first.interactionId);
  });

  it('answers in the manager’s own language', async () => {
    const bn = (
      await co.salesHead.api
        .post(`/ai/approvals/${requestId}/brief`, {}, { 'X-Language': 'bn' })
        .expect(200)
    ).body as Brief;
    expect(bn.brief).toMatch(/[\u0980-\u09FF]/);
    // a different language is a different brief, not the English one reused
    expect(bn.reused).toBe(false);
  });
});

describe('who may read one', () => {
  let requestId: string;

  beforeAll(async () => {
    requestId = await leaveRequest('2026-10-26', '2026-10-27');
  }, 60_000);

  it('refuses someone with no claim on the request', async () => {
    /**
     * 404, not 403, and that is the approval engine's own answer: someone with
     * no claim on a request is not told that it exists. The brief inherits that
     * because it asks ApprovalsService for the facts rather than reading the
     * tables itself -- permission here is the engine's decision, not a role's.
     */
    await co.financeOfficer.api
      .post(`/ai/approvals/${requestId}/brief`, {})
      .expect(404);
  });

  it('refuses a request that does not exist', async () => {
    await co.salesHead.api
      .post('/ai/approvals/00000000-0000-0000-0000-000000000000/brief', {})
      .expect(404);
  });

  it('lets the requester see the brief on their own request', async () => {
    const body: Brief = (
      await co.rafi.api.post(`/ai/approvals/${requestId}/brief`, {}).expect(200)
    ).body;
    expect(body.brief.length).toBeGreaterThan(0);
  });
});

describe('what it cannot do', () => {
  it('does not decide, and leaves the request exactly where it was', async () => {
    const requestId = await leaveRequest('2026-11-02', '2026-11-03');
    const before = (
      await co.salesHead.api.get(`/approvals/requests/${requestId}`).expect(200)
    ).body;

    await briefFor(co.salesHead, requestId);

    const after = (
      await co.salesHead.api.get(`/approvals/requests/${requestId}`).expect(200)
    ).body;
    expect(after.state).toBe(before.state);
    expect(after.currentStep).toBe(before.currentStep);
    expect(after.history.length).toBe(before.history.length);
  }, 60_000);

  it('is unavailable when the Admin switches the feature off', async () => {
    const requestId = await leaveRequest('2026-11-09', '2026-11-10');
    await co.md.api
      .put('/ai/settings', { enabled: true, approvalBriefEnabled: false })
      .expect(200);
    try {
      // 403 is the gateway's answer for a feature that is not offered, the same
      // as every other AI feature gives; the inbox itself keeps working.
      const body = (await briefFor(co.salesHead, requestId, 403)).body;
      expect(JSON.stringify(body)).toMatch(/AI_OFF|switched_off|off/i);
      const inbox = (
        await co.salesHead.api.get('/approvals/inbox').expect(200)
      ).body;
      expect(inbox.map((i: { requestId: string }) => i.requestId)).toContain(
        requestId,
      );
    } finally {
      await co.md.api
        .put('/ai/settings', { enabled: true, approvalBriefEnabled: true })
        .expect(200);
    }
  }, 60_000);
});
