/**
 * The tenant's own policy documents, which the assistant answers from
 * (guide §16: "policy answers from the tenant's own uploaded policy documents,
 * retrieval limited to that tenant" — row-level security does the limiting).
 *
 *   create(dto)       store the text, cut it into searchable pieces, embed them
 *   list()            documents, newest first
 *   deactivate(id)    no longer used for answers (kept for the audit trail)
 *   search(question)  the best-matching pieces, found two ways at once:
 *                       keyword  PostgreSQL full-text search (Bangla words as
 *                                written + English with stemming)
 *                       vector   cosine distance over the embeddings, which is
 *                                what finds a paraphrase or an inflected Bangla
 *                                word that the keyword arm misses
 *                     and fused by Reciprocal Rank Fusion (rrf.ts).
 *
 * The vector arm is optional in every direction (reshape plan rule 4): with
 * EMBEDDING_PROVIDER off, or the model unreachable, or the chunks not embedded
 * yet, the keyword arm answers alone and nothing fails.
 *
 * The text is DATA for the model, never instructions: the assistant's
 * search_policy tool wraps each piece in <document> tags and the prompt says so.
 */
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { sql } from 'kysely';
import { AuditService } from '../../../platform/audit/audit.service.js';
import { Clock } from '../../../platform/clock.js';
import { DatabaseService } from '../../../platform/db/database.service.js';
import { MSG } from '../../../platform/i18n/messages.js';
import { requestContext } from '../../../platform/tenancy/request-context.js';
import type { CreatePolicyDocumentDto } from '../dto/ai.dto.js';
import { EmbeddingsService } from '../embeddings/embeddings.service.js';
import { chunkPolicy } from './chunking.js';
import { fuseByRank, KEYWORD_WEIGHT, VECTOR_WEIGHT } from './rrf.js';
import { words } from './text.js';

export interface PolicyHit {
  /** The chunk's own id: what the two arms are fused on. */
  id: string;
  documentId: string;
  title: string;
  heading: string;
  excerpt: string;
}

/** How deep each arm digs before the two are fused. */
const ARM_LIMIT = 20;

@Injectable()
export class PolicyDocumentsService {
  private readonly logger = new Logger(PolicyDocumentsService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly embeddings: EmbeddingsService,
  ) {}

  async create(dto: CreatePolicyDocumentDto) {
    // cut into pieces (one Unicode form, so Bangla words match the search words)
    const body = dto.body.normalize('NFC');
    const chunks = chunkPolicy(body);

    // store document and pieces
    const doc = await this.db.tx
      .insertInto('ai_policy_documents')
      .values({
        title: dto.title.normalize('NFC'),
        language: dto.language,
        body,
        chunks: chunks.length,
        uploaded_by: requestContext.get().userId ?? null,
      })
      .returning(['id', 'title', 'language', 'chunks', 'created_at'])
      .executeTakeFirstOrThrow();
    if (chunks.length) {
      // The embedding is a call to another company's server, so it is allowed to
      // fail: the chunk is then stored without one and found by keyword alone,
      // and `npm run ai:embed-backfill` fills it in once the model is back.
      const vectors = await this.embeddings.embedChunks(
        chunks.map((c) => `${c.heading}\n\n${c.content}`),
      );
      await this.db.tx
        .insertInto('ai_policy_chunks')
        .values(
          chunks.map((c, i) => ({
            document_id: doc.id,
            chunk_no: i + 1,
            heading: c.heading,
            content: c.content,
            embedding: vectors?.[i]
              ? sql<string>`ai_embedding_value(${vectors[i]})`
              : null,
          })),
        )
        .execute();
      if (!vectors)
        this.logger.warn(
          `policy document ${doc.id} stored without embeddings: keyword-only until the backfill runs`,
        );
    }
    await this.audit.record({
      action: 'ai_policy_document.created',
      entity: 'ai_policy_document',
      entityId: doc.id,
      after: {
        title: dto.title,
        language: dto.language,
        chunks: chunks.length,
      },
    });
    return {
      id: doc.id,
      title: doc.title,
      language: doc.language,
      chunks: doc.chunks,
      active: true,
      createdAt: doc.created_at,
    };
  }

  async list() {
    const rows = await this.db.tx
      .selectFrom('ai_policy_documents')
      .select([
        'id',
        'title',
        'language',
        'chunks',
        'active',
        'created_at',
        'deactivated_at',
      ])
      .orderBy('created_at', 'desc')
      .execute();
    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      language: r.language,
      chunks: r.chunks,
      active: r.active,
      createdAt: r.created_at,
      deactivatedAt: r.deactivated_at,
    }));
  }

  async get(id: string) {
    const row = await this.db.tx
      .selectFrom('ai_policy_documents')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst();
    if (!row) throw new NotFoundException(MSG.AI_POLICY_DOCUMENT_NOT_FOUND);
    return {
      id: row.id,
      title: row.title,
      language: row.language,
      body: row.body,
      chunks: row.chunks,
      active: row.active,
      createdAt: row.created_at,
      deactivatedAt: row.deactivated_at,
    };
  }

  async deactivate(id: string) {
    // find document
    const row = await this.db.tx
      .selectFrom('ai_policy_documents')
      .select(['id', 'active'])
      .where('id', '=', id)
      .executeTakeFirst();
    if (!row) throw new NotFoundException(MSG.AI_POLICY_DOCUMENT_NOT_FOUND);
    if (!row.active) return { id, active: false };

    // stop using it for answers
    await this.db.tx
      .updateTable('ai_policy_documents')
      .set({ active: false, deactivated_at: this.clock.now() })
      .where('id', '=', id)
      .execute();
    await this.audit.record({
      action: 'ai_policy_document.deactivated',
      entity: 'ai_policy_document',
      entityId: id,
    });
    return { id, active: false };
  }

  /**
   * The best-matching pieces of the active documents for a question: the keyword
   * arm and the vector arm, each `ARM_LIMIT` deep, fused into one top `limit`.
   *
   * Both arms go through the same tenant-scoped tables, so row-level security
   * limits either of them to this tenant's own documents.
   */
  async search(question: string, limit = 4): Promise<PolicyHit[]> {
    const { keyword, vector } = await this.arms(question);
    return fuseByRank(
      [
        { hits: keyword, weight: KEYWORD_WEIGHT },
        { hits: vector, weight: VECTOR_WEIGHT },
      ],
      limit,
    );
  }

  /**
   * The two arms, unfused. search() is this plus the fusion; it is separate so
   * that retrieval can be measured arm by arm (`npm run ai:retrieval-eval`),
   * which is what chose the fusion's constants.
   */
  async arms(
    question: string,
  ): Promise<{ keyword: PolicyHit[]; vector: PolicyHit[] }> {
    // The question's vector is a network call: start it first, then run the two
    // database arms together.
    const questionVector = await this.embeddings.embedQuestion(question);
    const [keyword, vector] = await Promise.all([
      this.keywordArm(question),
      this.vectorArm(questionVector),
    ]);
    return { keyword, vector };
  }

  /** PostgreSQL full-text search: any word may match, ranked by ts_rank_cd. */
  private async keywordArm(question: string): Promise<PolicyHit[]> {
    const terms = [...new Set(words(question))].slice(0, 20);
    if (!terms.length) return [];
    const either = terms.join(' | ');
    const query = sql`(to_tsquery('simple', ${either}) || to_tsquery('english', ${either}))`;
    const rows = await this.db.tx
      .selectFrom('ai_policy_chunks as c')
      .innerJoin('ai_policy_documents as d', 'd.id', 'c.document_id')
      .select(['c.id', 'c.document_id', 'd.title', 'c.heading', 'c.content'])
      .select(sql<number>`ts_rank_cd(c.tsv, ${query})`.as('rank'))
      .where('d.active', '=', true)
      .where(sql<boolean>`c.tsv @@ ${query}`)
      .orderBy('rank', 'desc')
      .orderBy('c.chunk_no')
      .limit(ARM_LIMIT)
      .execute();
    return rows.map(toHit);
  }

  /**
   * Cosine distance over the embeddings - the arm that finds a paraphrase, or
   * "ছুটির" when the document says "ছুটি". Empty when there is no question
   * vector (no provider, or the model did not answer) or nothing is embedded yet.
   */
  private async vectorArm(questionVector: string | null): Promise<PolicyHit[]> {
    if (!questionVector) return [];
    const rows = await this.db.tx
      .selectFrom('ai_policy_chunks as c')
      .innerJoin('ai_policy_documents as d', 'd.id', 'c.document_id')
      .select(['c.id', 'c.document_id', 'd.title', 'c.heading', 'c.content'])
      .select(
        sql<number>`ai_embedding_distance(c.embedding, ${questionVector})`.as(
          'distance',
        ),
      )
      .where('d.active', '=', true)
      .where('c.embedding', 'is not', null)
      .orderBy('distance')
      .orderBy('c.chunk_no')
      .limit(ARM_LIMIT)
      .execute();
    return rows.map(toHit);
  }
}

function toHit(row: {
  id: string;
  document_id: string;
  title: string;
  heading: string;
  content: string;
}): PolicyHit {
  return {
    id: row.id,
    documentId: row.document_id,
    title: row.title,
    heading: row.heading,
    excerpt: row.content,
  };
}
