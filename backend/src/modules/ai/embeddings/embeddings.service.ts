/**
 * Embeddings for policy retrieval, and the one place that decides what happens
 * when the embedding model is not there.
 *
 *   embedChunks(texts)  one vector per policy section, for storing at upload
 *   embedQuestion(text) one vector for a question, for the vector arm of search
 *
 * Reshape plan rule 4 - every agent works without AI - applies to retrieval too:
 * neither method ever throws. With no provider, or a provider that fails or
 * times out, they return null, the chunk is stored without an embedding, and
 * search falls back to the keyword arm alone. The backfill script
 * (`npm run ai:embed-backfill`) fills in what was missed later.
 *
 * Vectors are returned in pgvector's text form, which is what the database's
 * ai_embedding_value() and ai_embedding_distance() take in either storage mode.
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../../../config/config.js';
import {
  EMBEDDING_PROVIDER,
  toVectorText,
  type EmbeddingProvider,
} from './provider.js';

@Injectable()
export class EmbeddingsService {
  private readonly logger = new Logger(EmbeddingsService.name);

  constructor(
    @Inject(EMBEDDING_PROVIDER)
    private readonly provider: EmbeddingProvider | null,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** Is the vector arm available at all? (retrieval is keyword-only otherwise) */
  get enabled(): boolean {
    return !!this.provider;
  }

  get info() {
    return {
      provider: this.provider?.name ?? 'off',
      model: this.provider?.model ?? null,
    };
  }

  /** One vector per text, or null for all of them if the model cannot be reached. */
  async embedChunks(texts: string[]): Promise<string[] | null> {
    if (!this.provider || !texts.length) return null;
    const vectors = await this.run(() =>
      this.provider!.embed(texts, 'document', this.signal()),
    );
    return vectors?.map(toVectorText) ?? null;
  }

  /** The question's vector, or null: search then uses the keyword arm alone. */
  async embedQuestion(text: string): Promise<string | null> {
    if (!this.provider || !text.trim()) return null;
    const vectors = await this.run(() =>
      this.provider!.embed([text], 'query', this.signal()),
    );
    return vectors?.[0] ? toVectorText(vectors[0]) : null;
  }

  private signal(): AbortSignal {
    return AbortSignal.timeout(this.config.ai.timeoutMs);
  }

  private async run(
    work: () => Promise<number[][]>,
  ): Promise<number[][] | null> {
    try {
      return await work();
    } catch (err) {
      // never fatal: the upload or the answer goes ahead without the vector arm
      this.logger.warn(
        `embedding failed, falling back to keyword-only retrieval: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return null;
    }
  }
}
