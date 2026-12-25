/**
 * The approval brief (reshape plan W4): one line for one item of a manager's
 * approval inbox, so they can see what they are being asked before they open it.
 *
 *   brief(requestId)   1. the feature is offered, and this user may see this
 *                         request at all (403/404 before any quota is spent)
 *                      2. the same request at the same step, briefed before in
 *                         this language -> that brief again, at no new cost
 *                      3. otherwise gather the facts and ask the model
 *
 * The agent explains; it never decides. Approve, reject and return stay exactly
 * where they were, in the approval engine, behind the same permissions. Nothing
 * here can change a request.
 *
 * TWO DESIGN DECISIONS WORTH THE WORDS.
 *
 * The facts come from the request's own snapshot, not from a fresh calculation.
 * Every request type captures what it was judged on at submission -- a leave
 * request stores the balance before, the days, and how much of the team was
 * already off on those dates. Recomputing them now would be worse, not better:
 * the approver is looking at the request as submitted, and a brief computed
 * from today's ledger could contradict the screen beside it. Re-running the
 * leave preview would be worse still, because it counts the request itself,
 * which is already pending, a second time.
 *
 * The inbox does not call the model. One brief is one model call, and a manager
 * with forty requests waiting must not pay forty calls every time the page
 * loads. The brief is fetched per request, and reused from ai_interactions
 * keyed on the request AND its current step, so opening the inbox twice costs
 * nothing and a request that has moved on to the next approver is briefed again
 * for them.
 */
import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../../../platform/db/database.service.js';
import { Clock } from '../../../platform/clock.js';
import { requestContext } from '../../../platform/tenancy/request-context.js';
import { ApprovalsService } from '../../approvals/approvals.service.js';
import {
  APPROVAL_BRIEF_PROMPT_VERSION,
  approvalBriefSystemPrompt,
} from '../assistant/prompts.js';
import { AiGatewayService } from '../gateway/ai-gateway.service.js';

/** What the model is told. Gathered by code; never by the model. */
export interface BriefFacts {
  requestType: string;
  summary: string;
  amount: string | null;
  days: string | null;
  step: number;
  stepsInChain: number;
  requesterName: string | null;
  /** Whole days this request has been waiting for a decision. */
  waitingDays: number;
  /** Past its escalation deadline, by the server's clock. */
  overdue: boolean;
  /** Earlier steps already approved, so the manager knows who has seen it. */
  approvedSoFar: Array<{ step: number; name: string | null }>;
  /** What the request type captured at submission; shape differs per type. */
  detail: Record<string, unknown>;
  /**
   * How many requests of this same type this employee has had decided or left
   * open in the last 30 days, this one included. A count, never a judgement.
   */
  sameTypeLast30Days: number;
}

@Injectable()
export class ApprovalBriefService {
  constructor(
    private readonly db: DatabaseService,
    private readonly clock: Clock,
    private readonly gateway: AiGatewayService,
    private readonly approvals: ApprovalsService,
  ) {}

  async brief(requestId: string) {
    await this.gateway.assertAvailable(
      'approval_brief',
      APPROVAL_BRIEF_PROMPT_VERSION,
    );
    const facts = await this.db.transaction(() => this.factsFor(requestId));
    const language = requestContext.get().language;
    const inputRef = `approval_brief:${requestId}:step${facts.step}`;

    const earlier = await this.db.transaction(() =>
      this.db.tx
        .selectFrom('ai_interactions')
        .select(['id', 'output_text', 'model'])
        .where('input_ref', '=', inputRef)
        .where('language', '=', language)
        .where('prompt_version', '=', APPROVAL_BRIEF_PROMPT_VERSION)
        // An answer is the product of three things: the facts, the prompt and
        // the model. The first two are in the key already; without the third, a
        // tenant that switches provider keeps being served the old model's
        // words for every item it has already asked about -- and a test run
        // against a new model silently measures the old one, which is how this
        // was found (W5). Re-asking once per item after a switch is the point
        // of switching.
        .where('model', '=', this.gateway.providerInfo.model ?? '')
        .where('status', '=', 'ok')
        .orderBy('created_at', 'desc')
        .limit(1)
        .executeTakeFirst(),
    );
    if (earlier?.output_text)
      return {
        requestId,
        brief: earlier.output_text,
        interactionId: earlier.id,
        model: earlier.model,
        reused: true,
      };

    const result = await this.briefFacts(facts, inputRef);
    return {
      requestId,
      brief: result.answer,
      interactionId: result.interactionId,
      model: result.model,
      reused: false,
    };
  }

  /** The model call itself; the test set (npm run ai:eval) calls it directly. */
  briefFacts(facts: BriefFacts, inputRef: string, evaluation = false) {
    return this.gateway.run({
      feature: 'approval_brief',
      promptVersion: APPROVAL_BRIEF_PROMPT_VERSION,
      inputRef,
      system: approvalBriefSystemPrompt(requestContext.get().language),
      messages: [
        {
          role: 'user',
          text: `Write the inbox line for this request.\nFACTS: ${JSON.stringify(facts)}`,
        },
      ],
      maxTokens: 1000,
      ignoreReleaseGate: evaluation,
    });
  }

  /**
   * The facts, gathered through ApprovalsService.getRequest, which is what
   * enforces who may see this request. A manager who is not an approver of it
   * gets the same 403 or 404 they would get from the request screen, and gets
   * it before any quota is spent.
   */
  private async factsFor(requestId: string): Promise<BriefFacts> {
    const request = await this.approvals.getRequest(requestId);
    const now = this.clock.now();
    const submitted = request.submittedAt
      ? new Date(request.submittedAt).getTime()
      : now.getTime();
    const waitingDays = Math.floor(
      (now.getTime() - submitted) / (24 * 60 * 60 * 1000),
    );

    const snapshot = (request.snapshot ?? {}) as Record<string, unknown>;
    return {
      requestType: request.requestType,
      summary: request.summary,
      amount: request.amount ?? null,
      days: request.days ?? null,
      step: request.currentStep,
      stepsInChain: request.steps?.length ?? 1,
      requesterName: request.requesterName,
      waitingDays,
      overdue: request.approvers.some((a) => a.overdue),
      approvedSoFar: request.approvers
        .filter((a) => a.status === 'approved')
        .map((a) => ({ step: a.step, name: a.name })),
      detail: detailOf(request.requestType, snapshot),
      sameTypeLast30Days: await this.sameTypeCount(
        request.subjectEmployeeId,
        request.requestType,
        now,
      ),
    };
  }

  /**
   * How many requests of this type this employee has made in the last 30 days,
   * this one included. Deliberately a bare count: a pattern the manager may
   * want to notice is a number, and anything more would be the system forming
   * an opinion about a person.
   */
  private async sameTypeCount(
    subjectEmployeeId: string | null,
    requestType: string,
    now: Date,
  ): Promise<number> {
    if (!subjectEmployeeId) return 1;
    const since = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const row = await this.db.tx
      .selectFrom('approval_requests')
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .where('subject_employee_id', '=', subjectEmployeeId)
      .where('request_type', '=', requestType)
      .where('submitted_at', '>=', since)
      .executeTakeFirst();
    return Number(row?.n ?? 1);
  }
}

/**
 * The part of the snapshot worth putting in front of a manager, per type.
 *
 * A whitelist, not the whole snapshot, for two reasons. A snapshot can hold a
 * free-text reason the employee typed, and sending every field would be sending
 * the model whatever that text happens to contain. And the brief is one line:
 * giving the model forty fields to choose from produces a worse line than
 * giving it the four that decide the answer.
 */
function detailOf(
  requestType: string,
  snapshot: Record<string, unknown>,
): Record<string, unknown> {
  const pick = (...keys: string[]) =>
    Object.fromEntries(
      keys
        .filter((k) => snapshot[k] !== undefined)
        .map((k) => [k, snapshot[k]]),
    );

  switch (requestType) {
    case 'leave_request': {
      const before = Number(snapshot.availableBefore ?? NaN);
      const days = Number(snapshot.days ?? NaN);
      const warnings = Array.isArray(snapshot.teamWarnings)
        ? (snapshot.teamWarnings as Array<Record<string, unknown>>)
        : [];
      /**
       * The worst day, not all of them: "3 of 8 away on 12 March" is a line a
       * manager can act on; fourteen daily percentages are not.
       */
      const worst = warnings.reduce<Record<string, unknown> | null>(
        (acc, w) =>
          acc === null || Number(w.percent ?? 0) > Number(acc.percent ?? 0)
            ? w
            : acc,
        null,
      );
      return {
        ...pick('leaveType', 'from', 'to', 'days', 'halfDay'),
        balanceBefore: Number.isNaN(before) ? null : before,
        // the figure the manager actually needs, computed by code, not the model
        balanceAfter:
          Number.isNaN(before) || Number.isNaN(days) ? null : before - days,
        goesNegative:
          !Number.isNaN(before) && !Number.isNaN(days) && before - days < 0,
        busiestDay: worst,
      };
    }
    case 'expense_claim':
      return pick('number', 'title', 'total', 'advance', 'lines');
    case 'expense_advance':
      return pick('amount', 'purpose', 'neededBy');
    default:
      /**
       * Every other type: nothing but what the request itself carries. A brief
       * for one of these is thinner, and the prompt is told to keep it short
       * rather than pad it. Adding a type here is a deliberate act, so a new
       * request type never silently leaks its whole snapshot to the model.
       */
      return {};
  }
}
