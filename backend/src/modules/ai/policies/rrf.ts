/**
 * Reciprocal Rank Fusion: merges the keyword arm's ranking and the vector arm's
 * ranking into one (reshape plan W0, "hybrid search").
 *
 * Each arm contributes weight / (K + rank) for every item it returned, and the
 * items are sorted by the total. Only the POSITION in each arm counts, never its
 * score, which is the point: ts_rank_cd and cosine distance are not on the same
 * scale and could not be added or averaged honestly. An item both arms rank
 * highly beats an item one arm liked and the other has never heard of.
 *
 * ## Why K and the weights are not the textbook defaults
 *
 * The technique comes from Cormack, Clarke and Buettcher (2009), where K = 60
 * and the arms count equally. Both were measured here instead of assumed, with
 * `npm run ai:retrieval-eval` (18 questions over the bilingual demo handbook,
 * against gemini-embedding-001), because the plain defaults were losing answers:
 *
 *     strategy                     top-1    top-4
 *     keyword arm alone            10/18    13/18
 *     vector arm alone             15/18    18/18
 *     RRF, K = 60, weights 1:1     12/18    15/18   <- worse than either idea
 *     RRF, K = 5,  weights 1:4     15/18    18/18   <- what this file does
 *
 * The reason the defaults lose is specific and worth knowing. PostgreSQL has no
 * Bangla stemmer, so for a Bangla question the keyword arm's ranking is close to
 * noise - but RRF has no notion of confidence, so that noise still votes. A
 * section the vector arm is certain about, and the keyword arm never saw, would
 * lose to a section both arms happened to rank in the middle. "মাতৃত্ব ছুটির
 * সময়কাল" was the case that showed it: the vector arm put maternity leave first,
 * and equal-weight K = 60 fusion dropped it out of the top four entirely.
 *
 * A small K sharpens the difference between the top positions instead of
 * flattening it, and the weights say plainly which arm is the better witness
 * here. The keyword arm still earns its place: it is what answers at all when
 * the embedding model is off or a chunk is not embedded yet, and an exact term -
 * an ID, a code, a rare word - is what it is best at.
 *
 * Re-run the measurement after any change to chunking, the embedding model or
 * these constants. It needs a real GEMINI_API_KEY and spends a little quota.
 */

/** Measured, not inherited: see the table above. */
export const RRF_K = 5;

/** How much each arm's opinion counts, in the order search() passes them. */
export const KEYWORD_WEIGHT = 1;
export const VECTOR_WEIGHT = 4;

export interface Ranked {
  id: string;
}

export interface Arm<T extends Ranked> {
  /** The arm's ranking, best first. */
  hits: T[];
  weight: number;
}

/**
 * The fused top `limit`. An item may appear in several arms; the object
 * returned for it is the first one seen.
 */
export function fuseByRank<T extends Ranked>(
  arms: Array<Arm<T>>,
  limit: number,
): T[] {
  const scores = new Map<string, number>();
  const items = new Map<string, T>();
  for (const { hits, weight } of arms) {
    hits.forEach((item, index) => {
      if (!items.has(item.id)) items.set(item.id, item);
      scores.set(
        item.id,
        (scores.get(item.id) ?? 0) + weight / (RRF_K + index + 1),
      );
    });
  }
  return [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([id]) => items.get(id)!);
}
