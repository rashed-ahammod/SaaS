/**
 * The law-update agent (reshape plan W2): a plain-language explanation of what
 * a new rule pack changes, for the Admin who must accept it.
 *
 *   explain(packId, from?)  1. the feature is offered and the Admin may read
 *                              rule packs (403/404 before any quota is spent)
 *                           2. the diff and the payroll impact, both computed
 *                              deterministically -- no model involved
 *                           3. the same pack, date, language and prompt version
 *                              explained before -> that explanation again
 *                           4. otherwise ask the model, giving it the numbers
 *
 * The division of labour is the point. Every figure on the screen comes from
 * the diff and the replay; the model only puts them into words. It is never
 * asked what a change costs, because a model that computes money can be
 * confidently wrong about it, and this screen exists to be trusted.
 */
import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../../../platform/db/database.service.js';
import { requestContext } from '../../../platform/tenancy/request-context.js';
import { LawImpactService } from '../../payroll/law-impact.service.js';
import {
  LAW_UPDATE_PROMPT_VERSION,
  lawUpdateSystemPrompt,
} from '../assistant/prompts.js';
import { AiGatewayService } from '../gateway/ai-gateway.service.js';

export type LawUpdateFacts = Awaited<
  ReturnType<LawImpactService['impactOfPack']>
>;

@Injectable()
export class LawUpdateService {
  constructor(
    private readonly db: DatabaseService,
    private readonly gateway: AiGatewayService,
    private readonly impact: LawImpactService,
  ) {}

  async explain(packId: string, from?: string) {
    await this.gateway.assertAvailable(
      'law_update_explanation',
      LAW_UPDATE_PROMPT_VERSION,
    );
    const facts = await this.db.transaction(() =>
      this.impact.impactOfPack(packId, from),
    );
    const language = requestContext.get().language;
    const inputRef = `rule_pack:${packId}:${facts.from}`;

    // explained before, for the same pack, date and language
    const earlier = await this.db.transaction(() =>
      this.db.tx
        .selectFrom('ai_interactions')
        .select(['id', 'output_text', 'model'])
        .where('input_ref', '=', inputRef)
        .where('language', '=', language)
        .where('prompt_version', '=', LAW_UPDATE_PROMPT_VERSION)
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
    if (earlier?.output_text) {
      return {
        ...facts,
        explanation: earlier.output_text,
        interactionId: earlier.id,
        model: earlier.model,
        reused: true,
      };
    }

    const result = await this.explainFacts(facts, inputRef);
    return {
      ...facts,
      explanation: result.answer,
      interactionId: result.interactionId,
      model: result.model,
      reused: false,
    };
  }

  /** The model call itself; the test set (npm run ai:eval) calls it with synthetic facts. */
  explainFacts(facts: LawUpdateFacts, inputRef: string, evaluation = false) {
    return this.gateway.run({
      feature: 'law_update_explanation',
      promptVersion: LAW_UPDATE_PROMPT_VERSION,
      inputRef,
      system: lawUpdateSystemPrompt(requestContext.get().language),
      messages: [
        {
          role: 'user',
          text: `Explain this rule change to the Admin.\nFACTS: ${JSON.stringify(promptFacts(facts))}`,
        },
      ],
      maxTokens: 4000,
      ignoreReleaseGate: evaluation,
    });
  }
}

/**
 * What the model is shown. Deliberately narrower than the API response: the
 * per-employee list is summarised to a count and the largest single change, so
 * a company with 300 staff does not send 300 salaries to the provider to get
 * one paragraph back. The Admin reads the names on their own screen.
 */
function promptFacts(facts: LawUpdateFacts) {
  return {
    pack: facts.pack,
    replacing: facts.comparedWith,
    effectiveFrom: facts.from,
    changes: facts.changes.map((c) => ({
      rule: c.key,
      means: c.descriptionEn,
      changes: c.what,
      from: c.before,
      to: c.after,
      affectsPayslips: c.engineInput,
    })),
    payrollImpact: facts.basis
      ? {
          basedOnPeriod: facts.basis.period,
          employeesInThatPayroll: facts.summary?.employees ?? 0,
          employeesAffected: facts.summary?.employeesAffected ?? 0,
          totalNetChange: facts.summary?.netDelta ?? '0.00',
          totalTaxChange: facts.summary?.taxDelta ?? '0.00',
          largestSingleNetChange: largest(facts),
        }
      : null,
    note: facts.note,
    /**
     * Every value in a freshly published pack starts as "verify". Saying so is
     * not a formality: these figures are placeholders until a compliance owner
     * checks them against the gazette, and the Admin should be told that while
     * they are being asked to accept them.
     */
    unverifiedValues: facts.unverifiedValues,
  };
}

function largest(facts: LawUpdateFacts): string | null {
  const deltas = facts.employees.map((e) => Number(e.netDelta));
  if (deltas.length === 0) return null;
  const biggest = deltas.reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a));
  return facts.employees.find((e) => Number(e.netDelta) === biggest)!.netDelta;
}
