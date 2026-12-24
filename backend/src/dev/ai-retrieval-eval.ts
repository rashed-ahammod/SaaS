/**
 * Measure policy retrieval:  npm run ai:retrieval-eval
 *
 * The release gate (npm run ai:eval) measures ANSWERS. This measures what the
 * answers are built from: for a set of questions whose answering section is
 * known, how often each retrieval strategy puts that section first, and how
 * often it is among the four excerpts the assistant actually receives.
 *
 * It is what chose the constants in policies/rrf.ts, and it is how to choose
 * them again after a change to chunking, to the embedding model, or to the
 * handbook. Run it against the REAL embedding model - with the fake, the vector
 * arm is a hash and the numbers mean nothing:
 *
 *   EMBEDDING_PROVIDER=gemini GEMINI_API_KEY=... npm run ai:retrieval-eval
 *
 * It creates a throwaway workspace, loads the two demo handbooks into it, asks
 * every question, and prints a table. One embedding call per question plus two
 * at load time; a few seconds, and a few of the free tier's calls.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { EmbeddingsService } from '../modules/ai/embeddings/embeddings.service.js';
import {
  KEYWORD_WEIGHT,
  RRF_K,
  VECTOR_WEIGHT,
  type Ranked,
} from '../modules/ai/policies/rrf.js';
import {
  PolicyDocumentsService,
  type PolicyHit,
} from '../modules/ai/policies/policy-documents.service.js';
import { AccessGrants } from '../modules/identity/access/access-grants.js';
import { createTenantWithOwner } from '../modules/identity/tenant-bootstrap.js';
import { DatabaseService } from '../platform/db/database.service.js';

/** A question, and the section heading that answers it. */
const CASES: Array<{ question: string; section: string }> = [
  // Bangla question, Bangla handbook: paraphrases and changed word endings,
  // which full-text search cannot follow (PostgreSQL has no Bangla stemmer)
  { question: 'মাতৃত্ব ছুটির সময়কাল', section: 'মাতৃত্বকালীন ছুটি' },
  { question: 'বাচ্চা হলে কত দিন ছুটি', section: 'মাতৃত্বকালীন ছুটি' },
  { question: 'ক্যাজুয়াল ছুটি কত দিন', section: 'নৈমিত্তিক ছুটি' },
  {
    question: 'অসুস্থ হলে ডাক্তারের সনদ লাগে কবে',
    section: 'অসুস্থতাজনিত ছুটি',
  },
  { question: 'বেতন কোন তারিখে পাই', section: 'বেতন প্রদান' },
  { question: 'রোজার মাসে অফিস কখন ছাড়ে', section: 'অফিস সময়' },
  { question: 'দেরি করলে কী শাস্তি', section: 'হাজিরা ও দেরিতে আসা' },
  { question: 'ঈদের বোনাস কত', section: 'উৎসব ভাতা' },
  {
    question: 'চাকরি ছাড়তে কত দিন আগে জানাতে হবে',
    section: 'পদত্যাগ ও নোটিশ সময়',
  },
  { question: 'অতিরিক্ত সময় কাজ করলে কত টাকা', section: 'ওভারটাইম' },
  { question: 'পিএফ কত কাটে', section: 'ভবিষ্য তহবিল' },
  // English question, English handbook
  { question: 'how long is maternity leave', section: 'Maternity leave' },
  { question: 'when do I get my salary', section: 'Salary payment' },
  {
    question: 'what happens if I am late repeatedly',
    section: 'Attendance and late arrival',
  },
  { question: 'do I need a doctor note for sick leave', section: 'Sick leave' },
  { question: 'how much is the eid bonus', section: 'Festival bonus' },
  { question: 'how many casual leave days per year', section: 'Casual leave' },
  {
    question: 'notice period to resign',
    section: 'Resignation and notice period',
  },
];

/** The excerpts the assistant is given. */
const SHOWN = 4;

interface Strategy {
  name: string;
  pick(keyword: PolicyHit[], vector: PolicyHit[]): PolicyHit[];
}

function weighted(
  k: number,
  keywordWeight: number,
  vectorWeight: number,
): Strategy['pick'] {
  return (keyword, vector) => {
    const scores = new Map<string, number>();
    const items = new Map<string, PolicyHit>();
    for (const [hits, weight] of [
      [keyword, keywordWeight],
      [vector, vectorWeight],
    ] as Array<[PolicyHit[], number]>)
      hits.forEach((hit: Ranked & PolicyHit, i) => {
        if (!items.has(hit.id)) items.set(hit.id, hit);
        scores.set(hit.id, (scores.get(hit.id) ?? 0) + weight / (k + i + 1));
      });
    return [...scores.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, SHOWN)
      .map(([id]) => items.get(id)!);
  };
}

const STRATEGIES: Strategy[] = [
  { name: 'keyword arm alone', pick: (keyword) => keyword.slice(0, SHOWN) },
  { name: 'vector arm alone', pick: (_, vector) => vector.slice(0, SHOWN) },
  {
    name: 'RRF K=60, weights 1:1 (the textbook default)',
    pick: weighted(60, 1, 1),
  },
  { name: 'RRF K=60, weights 1:4', pick: weighted(60, 1, 4) },
  { name: 'RRF K=10, weights 1:4', pick: weighted(10, 1, 4) },
  {
    name: `RRF K=${RRF_K}, weights ${KEYWORD_WEIGHT}:${VECTOR_WEIGHT} (what the product uses)`,
    pick: weighted(RRF_K, KEYWORD_WEIGHT, VECTOR_WEIGHT),
  },
];

async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error'],
  });
  try {
    const db = app.get(DatabaseService);
    const embeddings = app.get(EmbeddingsService, { strict: false });
    const policies = app.get(PolicyDocumentsService, { strict: false });
    const { provider, model } = embeddings.info;
    if (!embeddings.enabled)
      throw new Error('EMBEDDING_PROVIDER is off: there is nothing to measure');
    if (provider === 'fake')
      console.warn(
        'WARNING: the fake embedding provider hashes text, it does not understand it.\n' +
          '         These numbers say nothing about retrieval quality. Use EMBEDDING_PROVIDER=gemini.\n',
      );
    console.log(`Embedding provider ${provider}, model ${model}`);

    // a throwaway workspace with the two demo handbooks in it
    const slug = `retrieval-eval-${randomUUID().slice(0, 8)}`;
    const { tenantId, ownerUserId } = await createTenantWithOwner(db, {
      slug,
      name: 'Retrieval eval',
      ownerEmail: `admin@${slug}.test`,
      ownerPassword: `Measure-${randomUUID().slice(0, 12)}`,
    });
    const inTenant = <T>(work: () => Promise<T>) =>
      db.withTenant(
        { tenantId, userId: ownerUserId, access: AccessGrants.system() },
        work,
      );
    for (const language of ['bn', 'en'] as const)
      await inTenant(() =>
        policies.create({
          title: language === 'bn' ? 'হ্যান্ডবুক' : 'Handbook',
          language,
          body: readFileSync(
            `samples/policies/demo-hr-policy.${language}.md`,
            'utf8',
          ),
        }),
      );

    // ask everything once; every strategy is then scored on the same two arms
    const asked = [];
    for (const testCase of CASES) {
      const { keyword, vector } = await inTenant(() =>
        policies.arms(testCase.question),
      );
      asked.push({ ...testCase, keyword, vector });
    }

    console.log(
      `\n${CASES.length} questions over the Bangla and English demo handbooks\n`,
    );
    console.log(
      `${'strategy'.padEnd(48)} ${'first'.padStart(6)} ${`in ${SHOWN}`.padStart(6)}`,
    );
    for (const strategy of STRATEGIES) {
      let first = 0;
      let shown = 0;
      const missed: string[] = [];
      for (const a of asked) {
        const headings = strategy
          .pick(a.keyword, a.vector)
          .map((h) => h.heading);
        if (headings[0] === a.section) first++;
        if (headings.includes(a.section)) shown++;
        else missed.push(a.question);
      }
      const score = (n: number) => `${n}/${CASES.length}`.padStart(6);
      console.log(
        `${strategy.name.padEnd(48)} ${score(first)} ${score(shown)}` +
          (missed.length ? `   missed: ${missed.slice(0, 2).join(' ; ')}` : ''),
      );
    }
    console.log(
      '\n"first" = the answering section was the top excerpt.' +
        `\n"in ${SHOWN}" = it was among the excerpts the assistant was given.`,
    );
  } finally {
    await app.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
