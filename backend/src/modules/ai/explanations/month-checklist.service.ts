/**
 * The month checklist (reshape plan W4): where this company stands in the
 * month's payroll cycle, and what is left before people can be paid.
 *
 *   checklist(companyId, period)   1. the feature is offered, and this user may
 *                                     see the company's payroll at all
 *                                  2. code computes the month's state
 *                                  3. the agent turns it into a few sentences
 *
 * The state is the product of ordinary queries -- is attendance locked, how
 * many days still show a missing punch, what state the regular run is in, how
 * many flags are open, is there a payment file. The agent adds no facts; it
 * decides which of them matters today and says so in order.
 *
 * Why the order matters more than the wording: this cycle is a sequence the
 * system enforces, and a summary that sends an Admin to make a payment file
 * while attendance is still unlocked would send them to a screen that refuses
 * them. The prompt states the sequence, the test set grades it, and the facts
 * carry a `nextStep` computed HERE, by code, so the model is naming a step
 * rather than choosing one.
 */
import { ForbiddenException, Injectable } from '@nestjs/common';
import { Clock } from '../../../platform/clock.js';
import { DatabaseService } from '../../../platform/db/database.service.js';
import { MSG } from '../../../platform/i18n/messages.js';
import { requestContext } from '../../../platform/tenancy/request-context.js';
import { AccessService } from '../../identity/access/access.service.js';
import { OrgLookupService } from '../../org/org-lookup.service.js';
import {
  MONTH_CHECKLIST_PROMPT_VERSION,
  monthChecklistSystemPrompt,
} from '../assistant/prompts.js';
import { AiGatewayService } from '../gateway/ai-gateway.service.js';

/** The stage the month has reached. Computed by code, never by the model. */
export type MonthStage =
  | 'month_not_over'
  | 'attendance_open'
  | 'payroll_not_started'
  | 'flags_open'
  | 'awaiting_verification'
  | 'awaiting_approval'
  | 'payment_file_due'
  | 'done';

export interface MonthFacts {
  period: string;
  /** The month has ended, so attendance may be locked. */
  monthOver: boolean;
  attendanceLocked: boolean;
  /** Days in the month still showing a missing punch: payroll will treat them as absent. */
  missingPunchDays: number;
  /** Changes to locked days that payroll has not paid yet. */
  pendingAdjustments: number;
  run: {
    exists: boolean;
    state: string | null;
    headcount: number;
    totalNet: string | null;
  };
  flagsOpen: number;
  /** Open flags the assistant has already explained, of flagsOpen. */
  flagsExplained: number;
  paymentFiles: number;
  stage: MonthStage;
  /** The one thing to do next, named by code so the model only puts it in words. */
  nextStep: string;
}

@Injectable()
export class MonthChecklistService {
  constructor(
    private readonly db: DatabaseService,
    private readonly clock: Clock,
    private readonly access: AccessService,
    private readonly org: OrgLookupService,
    private readonly gateway: AiGatewayService,
  ) {}

  async checklist(companyId: string, period: string) {
    await this.gateway.assertAvailable(
      'month_checklist',
      MONTH_CHECKLIST_PROMPT_VERSION,
    );
    const facts = await this.db.transaction(async () => {
      await this.org.assertCompanyExists(companyId);
      /**
       * The same trio the payroll screens and the flag explanations use: a
       * month's state is payroll's own data (headcount, net total, flags), so
       * seeing it is seeing payroll.
       */
      const maySee = (
        ['payroll.prepare', 'payroll.verify', 'payroll.approve'] as const
      ).some((p) => this.access.allows(p, { companyId }));
      if (!maySee) throw new ForbiddenException(MSG.FORBIDDEN);
      return this.factsFor(companyId, period);
    });
    const language = requestContext.get().language;
    /**
     * The stage is part of the key, not just the period: the same month gets a
     * fresh summary once it moves on, and asking twice at the same stage costs
     * nothing. Counts inside a stage change without a new call, which is the
     * right trade -- "3 flags open" and "2 flags open" need the same sentence.
     */
    const inputRef = `month_checklist:${companyId}:${period}:${facts.stage}`;

    const earlier = await this.db.transaction(() =>
      this.db.tx
        .selectFrom('ai_interactions')
        .select(['id', 'output_text', 'model'])
        .where('input_ref', '=', inputRef)
        .where('language', '=', language)
        .where('prompt_version', '=', MONTH_CHECKLIST_PROMPT_VERSION)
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
        period,
        facts,
        summary: earlier.output_text,
        interactionId: earlier.id,
        model: earlier.model,
        reused: true,
      };

    const result = await this.summarise(facts, inputRef);
    return {
      period,
      facts,
      summary: result.answer,
      interactionId: result.interactionId,
      model: result.model,
      reused: false,
    };
  }

  /** The model call itself; the test set (npm run ai:eval) calls it directly. */
  summarise(facts: MonthFacts, inputRef: string, evaluation = false) {
    return this.gateway.run({
      feature: 'month_checklist',
      promptVersion: MONTH_CHECKLIST_PROMPT_VERSION,
      inputRef,
      system: monthChecklistSystemPrompt(requestContext.get().language),
      messages: [
        {
          role: 'user',
          text: `Where does this month stand?\nFACTS: ${JSON.stringify(facts)}`,
        },
      ],
      maxTokens: 2000,
      ignoreReleaseGate: evaluation,
    });
  }

  private async factsFor(
    companyId: string,
    period: string,
  ): Promise<MonthFacts> {
    const tx = this.db.tx;
    const from = `${period}-01`;
    const [year, month] = period.split('-').map(Number);
    const to = new Date(Date.UTC(year!, month!, 0)).toISOString().slice(0, 10);
    const monthOver = to < this.clock.now().toISOString().slice(0, 10);

    const lock = await tx
      .selectFrom('attendance_locks')
      .select('id')
      .where('company_id', '=', companyId)
      .where('period', '=', period)
      .executeTakeFirst();

    const missing = await tx
      .selectFrom('attendance_days')
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .where('company_id', '=', companyId)
      .where('work_date', '>=', from)
      .where('work_date', '<=', to)
      .where('status', '=', 'missing_punch')
      .executeTakeFirst();

    /**
     * Corrections to locked days that payroll has not paid yet. The column is
     * payroll_period, set when a run pays the adjustment, and the company comes
     * from the employee -- the table itself is per employee, not per company.
     */
    const adjustments = await tx
      .selectFrom('attendance_adjustments as a')
      .innerJoin('employees as e', 'e.id', 'a.employee_id')
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .where('e.company_id', '=', companyId)
      .where('a.payroll_period', 'is', null)
      .executeTakeFirst();

    /**
     * The regular run, and the latest one if it was tried more than once. A
     * cancelled run is not the month's run: it is a run somebody abandoned, and
     * treating it as the state of the month would tell an Admin their payroll
     * is further along than it is.
     */
    const run = await tx
      .selectFrom('payroll_runs')
      .select(['id', 'state', 'headcount', 'total_net'])
      .where('company_id', '=', companyId)
      .where('period', '=', period)
      .where('run_type', '=', 'regular')
      .where('state', '!=', 'cancelled')
      .orderBy('created_at', 'desc')
      .limit(1)
      .executeTakeFirst();

    let flagsOpen = 0;
    let flagsExplained = 0;
    let paymentFiles = 0;
    if (run) {
      const flags = await tx
        .selectFrom('payroll_flags')
        .select('id')
        .where('run_id', '=', run.id)
        .where('cleared_at', 'is', null)
        .execute();
      flagsOpen = flags.length;
      if (flags.length > 0) {
        const explained = await tx
          .selectFrom('ai_interactions')
          .select('input_ref')
          .where('feature', '=', 'payroll_flag_explanation')
          .where('status', '=', 'ok')
          .where(
            'input_ref',
            'in',
            flags.flatMap((f) => [
              `payroll_flag:${f.id}:amounts`,
              `payroll_flag:${f.id}:no_amounts`,
            ]),
          )
          .execute();
        flagsExplained = new Set(
          explained.map((e) => e.input_ref.split(':')[1]),
        ).size;
      }
      const files = await tx
        .selectFrom('disbursement_files')
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .where('run_id', '=', run.id)
        .where('state', '!=', 'cancelled')
        .executeTakeFirst();
      paymentFiles = Number(files?.n ?? 0);
    }

    const facts = {
      period,
      monthOver,
      attendanceLocked: !!lock,
      missingPunchDays: Number(missing?.n ?? 0),
      pendingAdjustments: Number(adjustments?.n ?? 0),
      run: {
        exists: !!run,
        state: run?.state ?? null,
        headcount: run?.headcount ?? 0,
        totalNet: run?.total_net ?? null,
      },
      flagsOpen,
      flagsExplained,
      paymentFiles,
    };
    const stage = stageOf(facts);
    return { ...facts, stage, nextStep: NEXT_STEP[stage] };
  }
}

/**
 * Where the month stands, in the cycle's own order. Computed here rather than
 * left to the model, for the same reason the leave balance-after is: it decides
 * what the Admin is told to do next, and a model that got it wrong would send
 * them to a screen that refuses them.
 */
export function stageOf(f: Omit<MonthFacts, 'stage' | 'nextStep'>): MonthStage {
  if (!f.monthOver && !f.attendanceLocked) return 'month_not_over';
  if (!f.attendanceLocked) return 'attendance_open';
  if (!f.run.exists) return 'payroll_not_started';
  if (f.flagsOpen > 0) return 'flags_open';
  if (f.run.state === 'draft' || f.run.state === 'calculated')
    return 'awaiting_verification';
  if (f.run.state === 'in_approval') return 'awaiting_verification';
  if (f.run.state === 'verified') return 'awaiting_approval';
  if (f.run.state === 'approved' && f.paymentFiles === 0)
    return 'payment_file_due';
  return 'done';
}

/** The one next step per stage, in the words the screens use. */
const NEXT_STEP: Record<MonthStage, string> = {
  month_not_over:
    'wait for the month to end; attendance cannot be locked before it does',
  attendance_open: 'lock attendance for the month',
  payroll_not_started: 'calculate the regular payroll run',
  flags_open: 'clear or explain the open payroll flags',
  awaiting_verification: 'send the run to Accounts to verify',
  awaiting_approval: 'the Admin approves the verified run',
  payment_file_due: 'make the payment file for the bank or wallet',
  done: 'nothing: the month is paid',
};
