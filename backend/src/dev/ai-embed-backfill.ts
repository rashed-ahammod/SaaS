/**
 * Embed the policy chunks that have no embedding:  npm run ai:embed-backfill
 *
 * A chunk is stored without an embedding whenever the embedding model was off or
 * unreachable at upload time (reshape plan rule 4: an upload never fails because
 * of AI). Those chunks are found by keyword only until this script runs.
 *
 *   npm run ai:embed-backfill                  every workspace
 *   npm run ai:embed-backfill -- --workspace=demo
 *   npm run ai:embed-backfill -- --dry-run     only count what is missing
 *
 * Safe to run again: it only touches rows whose embedding is null. Run it after
 * switching EMBEDDING_PROVIDER on, and after installing pgvector on a server
 * that did not have it.
 */
import { NestFactory } from '@nestjs/core';
import { sql } from 'kysely';
import { AppModule } from '../app.module.js';
import { loadConfig } from '../config/config.js';
import { EmbeddingsService } from '../modules/ai/embeddings/embeddings.service.js';
import { DatabaseService } from '../platform/db/database.service.js';

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .map((a) => a.replace(/^--/, '').split('=') as [string, string?]),
);
const dryRun = 'dry-run' in args;
/** One model call carries a hundred texts; stay under that. */
const BATCH = 50;

async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  try {
    const db = app.get(DatabaseService);
    const embeddings = app.get(EmbeddingsService, { strict: false });
    const { provider, model } = embeddings.info;
    if (!embeddings.enabled)
      throw new Error(
        'EMBEDDING_PROVIDER is off: set it (and GEMINI_API_KEY) before backfilling',
      );
    console.log(`Embedding provider ${provider}, model ${model}`);

    // The tenant list is read as erp_owner. DatabaseService defaults to
    // erp_app, whose only policy on `tenants` is tenant_self -- it sees the one
    // workspace of the open request's tenant, and this script has no request,
    // so the list came back empty and every run died on "No matching
    // workspace" (found against the live database, 2026-12-26). erp_owner has
    // owner_slug_lookup for exactly this: a lookup with no tenant in context.
    // The chunk work below stays on erp_app, inside db.withTenant.
    const ownerDb = new DatabaseService(loadConfig(), 'erp_owner');
    let tenants: { id: string; slug: string }[];
    try {
      tenants = await ownerDb.kysely
        .selectFrom('tenants')
        .select(['id', 'slug'])
        .$if(!!args.workspace, (q) => q.where('slug', '=', args.workspace!))
        .orderBy('slug')
        .execute();
    } finally {
      await ownerDb.close();
    }
    if (!tenants.length) throw new Error('No matching workspace');

    let done = 0;
    let failed = 0;
    for (const tenant of tenants) {
      for (;;) {
        // read a batch
        const chunks = await db.withTenant({ tenantId: tenant.id }, () =>
          db.tx
            .selectFrom('ai_policy_chunks')
            .select(['id', 'heading', 'content'])
            .where('embedding', 'is', null)
            .orderBy('document_id')
            .orderBy('chunk_no')
            .limit(BATCH)
            .execute(),
        );
        if (!chunks.length) break;
        if (dryRun) {
          console.log(
            `${tenant.slug}: at least ${chunks.length} chunk(s) without an embedding`,
          );
          break;
        }

        const vectors = await embeddings.embedChunks(
          chunks.map((c) => `${c.heading}\n\n${c.content}`),
        );
        if (!vectors) {
          // the model is not answering: stop rather than spin through every row
          console.error(
            `${tenant.slug}: the embedding model did not answer; stopping. Run again later.`,
          );
          failed += chunks.length;
          break;
        }

        await db.withTenant({ tenantId: tenant.id }, async () => {
          for (const [i, chunk] of chunks.entries()) {
            await db.tx
              .updateTable('ai_policy_chunks')
              .set({
                embedding: sql<string>`ai_embedding_value(${vectors[i]})`,
              })
              .where('id', '=', chunk.id)
              .execute();
          }
        });
        done += chunks.length;
        console.log(`${tenant.slug}: embedded ${chunks.length} chunk(s)`);
      }
    }
    console.log(
      dryRun
        ? 'Dry run: nothing was written.'
        : `Done. ${done} chunk(s) embedded${failed ? `, ${failed} left for the next run` : ''}.`,
    );
    if (failed) process.exitCode = 1;
  } finally {
    await app.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
