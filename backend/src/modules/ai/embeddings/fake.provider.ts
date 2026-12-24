/**
 * A deterministic stand-in for the embedding model (EMBEDDING_PROVIDER=fake):
 * for the automated tests, the offline run of the test set, and local work
 * without a provider account. Never in production (config refuses it).
 *
 * It is the hashing trick: the text's words and character trigrams are hashed
 * into the 768 buckets and the vector is normalised. That is not meaning - it
 * cannot know that "holiday" and "ছুটি" are the same thing - but it is a real
 * similarity measure, and a useful one here:
 *
 *   - two texts that share words land near each other, so the vector arm agrees
 *     with the keyword arm instead of feeding the fusion random noise, and the
 *     eval gate measures retrieval rather than hash luck;
 *   - trigrams make it tolerant of word endings, so "ছুটি" is close to "ছুটির" -
 *     the exact weakness in the keyword arm that the real model is there to fix.
 *
 * Language quality and cross-language matching need the real model; run the test
 * set with EMBEDDING_PROVIDER=gemini for those.
 */
import { words } from '../policies/text.js';
import {
  EMBEDDING_DIMENSIONS,
  normalize,
  type EmbeddingProvider,
} from './provider.js';

export class FakeEmbeddingProvider implements EmbeddingProvider {
  readonly name = 'fake';
  readonly model = 'fake-embedding-1';

  async embed(texts: string[]): Promise<number[][]> {
    return texts.map((text) => embedOne(text));
  }
}

function embedOne(text: string): number[] {
  const vector = Array.from<number>({ length: EMBEDDING_DIMENSIONS }).fill(0);
  const tokens = words(text);
  for (const token of tokens) {
    // the whole word counts for more than its pieces
    add(vector, `w:${token}`, 1);
    for (const gram of trigrams(token)) add(vector, `g:${gram}`, 0.4);
  }
  return normalize(vector);
}

function trigrams(token: string): string[] {
  const padded = `^${token}$`;
  const grams: string[] = [];
  for (let i = 0; i + 3 <= padded.length; i++)
    grams.push(padded.slice(i, i + 3));
  return grams;
}

function add(vector: number[], key: string, weight: number): void {
  const h = hash(key);
  // a second hash decides the sign, so unrelated keys cancel instead of piling up
  const sign = hash(`-${key}`) % 2 === 0 ? 1 : -1;
  vector[h % EMBEDDING_DIMENSIONS] += weight * sign;
}

/** FNV-1a, 32-bit. */
function hash(key: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}
