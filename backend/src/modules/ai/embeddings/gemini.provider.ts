/**
 * gemini-embedding-001 through the Generative Language API (EMBEDDING_PROVIDER=gemini).
 *
 * Why this model: it is multilingual, so a Bangla question lands near the
 * English section that answers it, and its free tier costs nothing - the two
 * things the keyword arm cannot do and the budget cannot pay for.
 *
 * Output is truncated to 768 dimensions (Matryoshka), which Google documents as
 * the recommended smaller size and which must then be normalised by hand - only
 * the full-width output comes back unit length.
 *
 * Text is masked before it is sent (the same rule as the chat gateway: no NID,
 * bank, TIN or phone numbers leave the system).
 */
import { Logger } from '@nestjs/common';
import { maskText } from '../gateway/masking.js';
import {
  EMBEDDING_DIMENSIONS,
  normalize,
  type EmbeddingKind,
  type EmbeddingProvider,
} from './provider.js';

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';
/** The API takes at most 100 texts in one request. */
const BATCH = 100;

const TASK_TYPE: Record<EmbeddingKind, string> = {
  document: 'RETRIEVAL_DOCUMENT',
  query: 'RETRIEVAL_QUERY',
};

export class GeminiEmbeddingProvider implements EmbeddingProvider {
  readonly name = 'gemini';
  private readonly logger = new Logger(GeminiEmbeddingProvider.name);

  constructor(
    readonly model: string,
    private readonly apiKey: string,
  ) {}

  async embed(
    texts: string[],
    kind: EmbeddingKind,
    signal?: AbortSignal,
  ): Promise<number[][]> {
    const out: number[][] = [];
    for (let i = 0; i < texts.length; i += BATCH) {
      out.push(...(await this.batch(texts.slice(i, i + BATCH), kind, signal)));
    }
    return out;
  }

  private async batch(
    texts: string[],
    kind: EmbeddingKind,
    signal?: AbortSignal,
  ): Promise<number[][]> {
    const response = await fetch(
      `${ENDPOINT}/${this.model}:batchEmbedContents`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-goog-api-key': this.apiKey,
        },
        body: JSON.stringify({
          requests: texts.map((text) => ({
            model: `models/${this.model}`,
            content: { parts: [{ text: maskText(text) }] },
            taskType: TASK_TYPE[kind],
            outputDimensionality: EMBEDDING_DIMENSIONS,
          })),
        }),
        signal,
      },
    );
    if (!response.ok) {
      const body = await response.text().catch(() => '');
      this.logger.warn(
        `embedding request failed: ${response.status} ${body.slice(0, 300)}`,
      );
      throw new Error(`embedding provider returned ${response.status}`);
    }
    const body = (await response.json()) as {
      embeddings?: Array<{ values?: number[] }>;
    };
    const vectors = body.embeddings ?? [];
    if (vectors.length !== texts.length)
      throw new Error(
        'embedding provider returned the wrong number of vectors',
      );
    return vectors.map((v) => {
      const values = v.values ?? [];
      if (values.length !== EMBEDDING_DIMENSIONS)
        throw new Error(
          `embedding provider returned ${values.length} dimensions, expected ${EMBEDDING_DIMENSIONS}`,
        );
      return normalize(values);
    });
  }
}
