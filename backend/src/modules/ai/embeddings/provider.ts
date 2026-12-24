/**
 * The embedding model behind the vector arm of policy retrieval (reshape plan
 * W0). One interface, three implementations, chosen by EMBEDDING_PROVIDER:
 *
 *   gemini  gemini-embedding-001, the free tier
 *   fake    deterministic and offline: tests never make a network call
 *   off     no provider at all; retrieval stays keyword-only
 *
 * A question and a policy section are embedded differently by the same model
 * (`kind`), because the two are asymmetric: the question is short and asks, the
 * section is long and answers.
 */

/** gemini-embedding-001's recommended truncation, and the column's width. */
export const EMBEDDING_DIMENSIONS = 768;

export type EmbeddingKind = 'document' | 'query';

export interface EmbeddingProvider {
  readonly name: string;
  readonly model: string;
  /** One vector per text, in the same order. Throws if the model cannot be reached. */
  embed(
    texts: string[],
    kind: EmbeddingKind,
    signal?: AbortSignal,
  ): Promise<number[][]>;
}

export const EMBEDDING_PROVIDER = Symbol('EMBEDDING_PROVIDER');

/** The database stores and compares embeddings in pgvector's own text form. */
export function toVectorText(vector: number[]): string {
  return `[${vector.map((n) => (Number.isFinite(n) ? n : 0)).join(',')}]`;
}

/** Length 1, so cosine distance is the only thing that matters. */
export function normalize(vector: number[]): number[] {
  const length = Math.sqrt(vector.reduce((sum, n) => sum + n * n, 0));
  return length > 0 ? vector.map((n) => n / length) : vector;
}
