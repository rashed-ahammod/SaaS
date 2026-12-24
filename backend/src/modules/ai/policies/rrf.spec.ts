import { describe, expect, it } from 'vitest';
import { fuseByRank, KEYWORD_WEIGHT, RRF_K, VECTOR_WEIGHT } from './rrf.js';

const ids = (items: Array<{ id: string }>) => items.map((i) => i.id);

/** RRF as the paper leaves it: K = 60, both arms counted the same. */
function textbookRrf(keyword: string[], vector: string[], limit: number) {
  const score = new Map<string, number>();
  for (const arm of [keyword, vector])
    arm.forEach((id, i) =>
      score.set(id, (score.get(id) ?? 0) + 1 / (60 + i + 1)),
    );
  return [...score.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([id]) => ({ id }));
}
/** The two arms as search() passes them: keyword first, vector second. */
const arms = (keyword: string[], vector: string[]) => [
  { hits: keyword.map((id) => ({ id })), weight: KEYWORD_WEIGHT },
  { hits: vector.map((id) => ({ id })), weight: VECTOR_WEIGHT },
];

describe('reciprocal rank fusion', () => {
  it('keeps a section the vector arm is sure of, even when the keyword arm never saw it', () => {
    // The "মাতৃত্ব ছুটির সময়কাল" case, in miniature: the vector arm is certain
    // about 'right', the keyword arm never returned it, and four other sections
    // sit in the middle of both arms. With the textbook K = 60 and equal
    // weights those four out-vote it and the answer falls out of the excerpts
    // the assistant is given; with this file's measured constants it does not.
    const keyword = ['a', 'b', 'c', 'd', 'e'];
    const vector = ['right', 'a', 'b', 'c', 'd'];
    expect(ids(fuseByRank(arms(keyword, vector), 4))).toContain('right');
    expect(ids(textbookRrf(keyword, vector, 4))).not.toContain('right');
  });

  it('still rewards agreement between the arms', () => {
    // 'both' is second in each arm; 'kwOnly' is first in one arm only
    const fused = fuseByRank(arms(['kwOnly', 'both'], ['vecOnly', 'both']), 3);
    expect(ids(fused)[0]).toBe('both');
  });

  it('with one arm empty it returns the other arm unchanged', () => {
    expect(ids(fuseByRank(arms(['a', 'b'], []), 4))).toEqual(['a', 'b']);
    expect(ids(fuseByRank(arms([], ['a', 'b']), 4))).toEqual(['a', 'b']);
    expect(fuseByRank(arms([], []), 4)).toEqual([]);
  });

  it('keeps the whole item, from whichever arm saw it first', () => {
    const first = { id: 'a', title: 'Leave policy' };
    const second = { id: 'a', title: 'Leave policy' };
    expect(
      fuseByRank(
        [
          { hits: [first], weight: KEYWORD_WEIGHT },
          { hits: [second], weight: VECTOR_WEIGHT },
        ],
        1,
      )[0],
    ).toBe(first);
  });

  it('adds weight / (K + rank) per arm', () => {
    const fused = fuseByRank(arms(['x'], ['y', 'x']), 2);
    // x: 1/(K+1) from the keyword arm + 4/(K+2) from the vector arm
    // y: 4/(K+1) from the vector arm alone
    const x = KEYWORD_WEIGHT / (RRF_K + 1) + VECTOR_WEIGHT / (RRF_K + 2);
    const y = VECTOR_WEIGHT / (RRF_K + 1);
    expect(ids(fused)[0]).toBe(x > y ? 'x' : 'y');
  });

  it('returns at most the limit asked for', () => {
    const many = Array.from({ length: 20 }, (_, i) => `c${i}`);
    expect(fuseByRank(arms(many, []), 4)).toHaveLength(4);
  });
});
