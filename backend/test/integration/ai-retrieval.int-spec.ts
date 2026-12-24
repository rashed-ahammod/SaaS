/**
 * Hybrid policy retrieval (reshape plan W0): a keyword arm and a vector arm,
 * fused by Reciprocal Rank Fusion.
 *
 * These tests run with the deterministic fake embedding provider, so they make
 * no network call. The fake hashes words and character trigrams: it shows that
 * the two arms are wired together, fused in the right order, and that nothing
 * depends on the model being there. It cannot show meaning - that a Bangla
 * question matches an English section, or that "ছুটির" means "ছুটি" - because
 * hashing has no meaning in it. That is measured against the real model
 * (EMBEDDING_PROVIDER=gemini) by npm run ai:eval, which is the gate that counts.
 *
 * What is proved here:
 *   - fusion changes the ranking, and in the right direction;
 *   - the vector arm never crosses tenants (row-level security, not a filter);
 *   - rule 4, both ways: uploading works while the embedding model is broken,
 *     and retrieval works while nothing is embedded.
 */
import type { INestApplication } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeEmbeddingProvider } from '../../src/modules/ai/embeddings/fake.provider.js';
import type {
  EmbeddingKind,
  EmbeddingProvider,
} from '../../src/modules/ai/embeddings/provider.js';
import { PolicyDocumentsService } from '../../src/modules/ai/policies/policy-documents.service.js';
import { AccessGrants } from '../../src/modules/identity/access/access-grants.js';
import { startApp } from './api-client.js';
import { appDb, createTenant, ownerDb, type TestTenant } from './helpers.js';

/** Fails the way a provider whose free quota ran out fails. */
class BrokenEmbeddingProvider implements EmbeddingProvider {
  readonly name = 'broken';
  readonly model = 'broken-1';
  calls = 0;
  async embed(_texts: string[], _kind: EmbeddingKind): Promise<number[][]> {
    this.calls++;
    throw new Error('429 quota exceeded');
  }
}

const db = appDb();
const owner = ownerDb();
const broken = new BrokenEmbeddingProvider();

let app: INestApplication;
let appBroken: INestApplication;
/** Documents with embeddings. */
let hybrid: TestTenant;
/** The same documents with nothing embedded: the keyword arm alone. */
let keywordOnly: TestTenant;
/** Another company, to prove the vector arm cannot see across tenants. */
let other: TestTenant;

const handbook = {
  en: readFileSync('samples/policies/demo-hr-policy.en.md', 'utf8'),
  bn: readFileSync('samples/policies/demo-hr-policy.bn.md', 'utf8'),
};

const policies = (application: INestApplication) =>
  application.get(PolicyDocumentsService, { strict: false });

const upload = (
  application: INestApplication,
  tenant: TestTenant,
  language: 'bn' | 'en',
  title: string,
) =>
  db.withTenant(
    {
      tenantId: tenant.id,
      userId: tenant.userId,
      access: AccessGrants.system(),
    },
    () =>
      policies(application).create({
        title,
        language,
        body: handbook[language],
      }),
  );

const search = (
  application: INestApplication,
  tenant: TestTenant,
  question: string,
) =>
  db.withTenant({ tenantId: tenant.id, access: AccessGrants.system() }, () =>
    policies(application).search(question),
  );

const embeddedCount = (tenant: TestTenant) =>
  owner.withTenant({ tenantId: tenant.id }, async () => {
    const rows = await owner.tx
      .selectFrom('ai_policy_chunks')
      .select(['id', 'embedding'])
      .execute();
    return {
      total: rows.length,
      embedded: rows.filter((r) => r.embedding !== null).length,
    };
  });

const headings = (hits: Array<{ heading: string }>) =>
  hits.map((h) => h.heading);

beforeAll(async () => {
  app = await startApp({ embeddingProvider: new FakeEmbeddingProvider() });
  appBroken = await startApp({ embeddingProvider: broken });
  hybrid = await createTenant(db, 'retr-hybrid');
  keywordOnly = await createTenant(db, 'retr-keyword');
  other = await createTenant(db, 'retr-other');

  for (const tenant of [hybrid, keywordOnly]) {
    await upload(app, tenant, 'en', 'Employee Handbook 2026');
    await upload(app, tenant, 'bn', 'কর্মী হ্যান্ডবুক ২০২৬');
  }
  await upload(app, other, 'en', 'Employee Handbook 2026');

  // the keyword-only company is what a server without embeddings has: the same
  // documents, nothing embedded
  await owner.withTenant({ tenantId: keywordOnly.id }, () =>
    owner.tx.updateTable('ai_policy_chunks').set({ embedding: null }).execute(),
  );
}, 180_000);

afterAll(async () => {
  await app.close();
  await appBroken.close();
  await db.close();
  await owner.close();
});

describe('the two arms', () => {
  it('embeds every chunk at upload', async () => {
    const counted = await embeddedCount(hybrid);
    expect(counted.total).toBeGreaterThan(10);
    expect(counted.embedded).toBe(counted.total);
  });

  it('fusion moves the section that answers the question to the top', async () => {
    const question = 'how long is maternity leave';
    // full-text search ranks on word frequency, so every leave section competes
    // and the right one is not first
    const keyword = headings(await search(app, keywordOnly, question));
    expect(keyword).toContain('Maternity leave');
    expect(keyword[0]).not.toBe('Maternity leave');
    // the vector arm agrees with the keyword arm about the right section and
    // disagrees about the rest, which is what fusion rewards
    expect(headings(await search(app, hybrid, question))[0]).toBe(
      'Maternity leave',
    );
  });

  it('still answers when nothing is embedded at all', async () => {
    const hits = await search(app, keywordOnly, 'when is salary paid');
    expect(headings(hits)).toContain('Salary payment');
  });

  it('never returns another company’s policy text', async () => {
    const hits = await search(app, other, 'how long is maternity leave');
    expect(hits.length).toBeGreaterThan(0);
    const documentIds = new Set(hits.map((h) => h.documentId));
    const mine = await owner.withTenant({ tenantId: other.id }, () =>
      owner.tx.selectFrom('ai_policy_documents').select('id').execute(),
    );
    for (const id of documentIds) expect(mine.map((d) => d.id)).toContain(id);
  });
});

describe('rule 4: the model is allowed to be down', () => {
  it('stores the document without embeddings and keeps it searchable', async () => {
    const tenant = await createTenant(db, 'retr-broken');
    const before = broken.calls;

    // the upload succeeds, though the embedding model refuses every call
    const doc = await upload(appBroken, tenant, 'en', 'Employee Handbook 2026');
    expect(doc.chunks).toBeGreaterThan(10);
    expect(broken.calls).toBeGreaterThan(before);

    const counted = await embeddedCount(tenant);
    expect(counted.total).toBe(doc.chunks);
    expect(counted.embedded).toBe(0); // waiting for npm run ai:embed-backfill

    // and the keyword arm answers meanwhile, with no question vector either
    expect(
      headings(await search(appBroken, tenant, 'when is salary paid')),
    ).toContain('Salary payment');
  }, 60_000);
});
