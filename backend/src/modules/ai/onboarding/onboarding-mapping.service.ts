/**
 * Onboarding from any Excel (reshape plan W3): read the staff list a company
 * already keeps and work out which column is which.
 *
 *   map(file)  1. the feature is offered (403 before any quota is spent)
 *              2. read the sheet; match what can be matched for certain
 *              3. ask the model about the rest -- headers only, with masked
 *                 samples -- and validate its answer against the template
 *              4. report the branch, department, designation and grade names
 *                 the sheet uses that this company does not have yet
 *
 * Nothing is created here. This endpoint reads a file and returns a proposal
 * the owner confirms; POST /companies/:id/onboarding/apply does the work, and
 * it does it through the existing import flow rather than a second one.
 *
 * With the provider off, step 3 is skipped and the certain matches are still
 * returned, with the rest for the owner to map by hand. The sheets most
 * companies keep need no model at all (header-mapping.spec.ts).
 */
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import {
  canonicalHeader,
  matchHeaders,
  validateMapping,
} from '../../data-import/header-mapping.js';
import { readSheet, type Sheet } from '../../data-import/spreadsheet.js';
import { templateOf } from '../../data-import/templates.js';
import { MSG } from '../../../platform/i18n/messages.js';
import { maskText } from '../gateway/masking.js';
import { AiGatewayService } from '../gateway/ai-gateway.service.js';
import {
  ONBOARDING_PROMPT_VERSION,
  onboardingSystemPrompt,
} from '../assistant/prompts.js';

/** Sample values shown per column. Enough to tell a department from a title. */
const SAMPLES = 3;

/** Same ceiling as a migration upload: this is the same kind of file. */
export const MAX_ONBOARDING_BYTES = 5 * 1024 * 1024;

export interface ColumnSample {
  header: string;
  /** Values with every long number replaced, so no NID or account leaves. */
  samples: string[];
}

/** Exactly what the model is shown: nothing else about the sheet reaches it. */
export interface MappingFacts {
  headersToMatch: ColumnSample[];
  templateColumns: Array<{ key: string; means: string; required: boolean }>;
}

export interface MappingProposal {
  /** sheet header -> employees template column */
  mapping: Record<string, string>;
  /** headers nobody could place; the owner decides */
  unmapped: string[];
  /** normalized header -> the heading as the sheet writes it, for the screen */
  headings: Record<string, string>;
  /** true when the sheet has no staff numbers, so apply will number the rows */
  numberedRows: boolean;
  /** true when only Bangla names exist, so the Bangla name serves as both */
  banglaNameOnly: boolean;
  /** required template columns still unmatched: the sheet cannot import yet */
  missingRequired: string[];
  /** every template column with nothing matched to it */
  missing: string[];
  rows: number;
  /** names the sheet uses for org units, per kind, in the order they appear */
  newOrgUnits: {
    branches: string[];
    departments: string[];
    designations: string[];
    grades: string[];
  };
  /** false when the model was not asked (provider off, or nothing left to ask) */
  modelUsed: boolean;
}

@Injectable()
export class OnboardingMappingService {
  private readonly logger = new Logger('OnboardingMapping');

  constructor(private readonly gateway: AiGatewayService) {}

  async map(file: { buffer: Buffer; originalname: string }) {
    const template = templateOf('employees');
    if (!template) throw new Error('employees template missing');
    const keys = template.columns.map((c) => c.key);

    const sheet = await readSheet(file.buffer, file.originalname);
    if (sheet.headers.length === 0 || sheet.rows.length === 0)
      throw new BadRequestException(MSG.IMPORT_FILE_INVALID);

    /**
     * 1. what can be matched without asking anyone. The matcher gets the real
     * values of each column, not the masked ones: it runs here on the server
     * and never sends them anywhere, and it needs them to tell a Bangla name
     * column from an English one when both are headed "নাম".
     */
    const certain = matchHeaders(sheet.headers, keys, rawSamples(sheet));
    let mapping = { ...certain.mapped };
    let unmapped = [...certain.unmapped];
    let modelUsed = false;

    // 2. the rest, if there is a rest and a model to ask
    if (unmapped.length > 0) {
      const available = keys.filter((k) => !(k in invert(mapping)));
      const asked = await this.askModel(sheet, unmapped, available);
      if (asked) {
        modelUsed = true;
        const checked = validateMapping(asked, sheet.headers, keys, mapping);
        if (checked.rejected.length)
          this.logger.warn(
            `Mapping rejected for ${checked.rejected.length} header(s): ${checked.rejected.join(', ')}`,
          );
        mapping = { ...mapping, ...checked.accepted };
        unmapped = unmapped.filter((h) => !(h in checked.accepted));
      }
    }

    const matched = new Set(Object.values(mapping));
    /**
     * A sheet with no staff numbers still imports: apply numbers the rows. So
     * employee_code is not reported as blocking - the review screen would be
     * telling the owner to fix something the server is going to handle.
     */
    const numberedRows = !matched.has('employee_code');
    /**
     * A sheet of Bangla names has no English name to map, and the template
     * requires one; apply carries the Bangla name into both columns rather
     * than refuse the file, so this is not blocking either.
     */
    const banglaNameOnly =
      matched.has('full_name_bn') && !matched.has('full_name_en');
    const excused = new Set<string>();
    if (numberedRows) excused.add('employee_code');
    if (banglaNameOnly) excused.add('full_name_en');
    return {
      mapping,
      unmapped,
      headings: sheet.headings,
      numberedRows,
      banglaNameOnly,
      missingRequired: template.columns
        .filter((c) => c.required && !matched.has(c.key))
        .filter((c) => !excused.has(c.key))
        .map((c) => c.key),
      missing: keys.filter((k) => !matched.has(k)),
      rows: sheet.rows.length,
      newOrgUnits: orgUnitsIn(sheet, mapping),
      modelUsed,
    } satisfies MappingProposal;
  }

  /**
   * Asks the model, and returns null rather than throwing when it cannot be
   * asked or its answer is not usable. A company must be able to onboard with
   * the provider off, so a failure here degrades to "the owner maps the rest"
   * and never to a dead end.
   */
  private async askModel(
    sheet: Sheet,
    unmapped: string[],
    availableKeys: string[],
  ): Promise<Record<string, string> | null> {
    const available = await this.gateway.availability(
      'onboarding_mapping',
      ONBOARDING_PROMPT_VERSION,
    );
    if (!available.available) return null;

    const template = templateOf('employees')!;
    const facts: MappingFacts = {
      headersToMatch: unmapped.map((header) => ({
        header,
        samples: samplesFor(sheet, header),
      })),
      templateColumns: template.columns
        .filter((c) => availableKeys.includes(c.key))
        .map((c) => ({
          key: c.key,
          means: c.description,
          required: c.required,
        })),
    };

    try {
      const result = await this.askFacts(
        facts,
        `onboarding:${sheet.headers.length}x${sheet.rows.length}`,
      );
      return parseMapping(result.answer);
    } catch (err) {
      this.logger.warn(
        `Column mapping could not be asked: ${(err as Error).message}`,
      );
      return null;
    }
  }

  /** The model call itself; the test set (npm run ai:eval) calls it with synthetic facts. */
  askFacts(facts: MappingFacts, inputRef: string, evaluation = false) {
    return this.gateway.run({
      feature: 'onboarding_mapping',
      promptVersion: ONBOARDING_PROMPT_VERSION,
      inputRef,
      system: onboardingSystemPrompt(),
      messages: [
        {
          role: 'user',
          text: `Match these headers.\nFACTS: ${JSON.stringify(facts)}`,
        },
      ],
      maxTokens: 2000,
      ignoreReleaseGate: evaluation,
    });
  }
}

/** The model's JSON, or null if it did not answer with usable JSON. */
export function parseMapping(answer: string): Record<string, string> | null {
  const match = /\{[\s\S]*\}/.exec(answer ?? '');
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[0]) as { mapping?: unknown };
    const mapping = parsed.mapping;
    if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping))
      return null;
    const out: Record<string, string> = {};
    for (const [header, target] of Object.entries(mapping))
      if (typeof target === 'string') out[header] = target;
    return out;
  } catch {
    return null;
  }
}

/**
 * Up to three distinct non-empty values of a column, masked. Distinct, because
 * three repeats of "Sales" say less about the column than "Sales", "Accounts",
 * "Production" do, and this is the evidence the model reasons from.
 */
export function samplesFor(sheet: Sheet, header: string): string[] {
  const key = canonicalHeader(header).replace(/ /g, '_');
  const seen = new Set<string>();
  for (const row of sheet.rows) {
    const value = (row.cells[header] ?? row.cells[key] ?? '').trim();
    if (value && !seen.has(value)) seen.add(maskText(value));
    if (seen.size >= SAMPLES) break;
  }
  return [...seen];
}

/** Up to three distinct values per column, unmasked, for the local matcher. */
export function rawSamples(sheet: Sheet): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const header of sheet.headers) {
    const seen = new Set<string>();
    for (const row of sheet.rows) {
      const value = (row.cells[header] ?? '').trim();
      if (value) seen.add(value);
      if (seen.size >= SAMPLES) break;
    }
    out[header] = [...seen];
  }
  return out;
}

/** The distinct names a mapped org-unit column holds, in sheet order. */
export function orgUnitsIn(
  sheet: Sheet,
  mapping: Record<string, string>,
): MappingProposal['newOrgUnits'] {
  const byKey = invert(mapping);
  const distinct = (key: string): string[] => {
    const header = byKey[key];
    if (!header) return [];
    const out: string[] = [];
    for (const row of sheet.rows) {
      const value = (row.cells[header] ?? '').trim();
      if (value && !out.includes(value)) out.push(value);
    }
    return out;
  };
  return {
    branches: distinct('branch_code'),
    departments: distinct('department_code'),
    designations: distinct('designation_code'),
    grades: distinct('grade_code'),
  };
}

/** { header: key } -> { key: header } */
function invert(mapping: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(mapping).map(([header, key]) => [key, header]),
  );
}
