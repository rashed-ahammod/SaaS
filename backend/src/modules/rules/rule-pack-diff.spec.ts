/**
 * The pack diff, and the guard that keeps CONSUMERS honest.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CONSUMERS,
  consumerOf,
  diffRulePacks,
  inForceOn,
  type RuleValuePeriod,
} from './rule-pack-diff.js';

function period(
  key: string,
  value: unknown,
  from: string,
  to: string | null = null,
): RuleValuePeriod {
  return {
    key,
    valueType: typeof value === 'number' ? 'integer' : 'json',
    unit: null,
    value,
    effectiveFrom: from,
    effectiveTo: to,
    descriptionEn: `description of ${key}`,
    descriptionBn: null,
  };
}

describe('inForceOn', () => {
  const periods = [
    period('leave.maternity.days', 112, '2020-01-01', '2026-07-01'),
    period('leave.maternity.days', 120, '2026-07-01'),
  ];

  it('picks the period covering the date', () => {
    expect(inForceOn(periods, '2026-06-30')?.value).toBe(112);
    expect(inForceOn(periods, '2026-07-01')?.value).toBe(120);
  });

  it('treats effectiveTo as exclusive, so periods never both apply', () => {
    const on = '2026-07-01';
    expect(periods.filter((p) => p.effectiveFrom <= on && (p.effectiveTo === null || p.effectiveTo > on))).toHaveLength(1);
  });

  it('returns nothing before the first period starts', () => {
    expect(inForceOn(periods, '2019-12-31')).toBeUndefined();
  });
});

describe('diffRulePacks', () => {
  it('reports a changed value with both sides', () => {
    const changes = diffRulePacks(
      [period('overtime.rate_multiplier', 2, '2020-01-01')],
      [period('overtime.rate_multiplier', 3, '2020-01-01')],
      '2027-01-01',
    );
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({
      key: 'overtime.rate_multiplier',
      kind: 'changed',
      before: 2,
      after: 3,
      area: 'payroll',
      engineInput: true,
    });
  });

  it('says nothing about a value that did not move', () => {
    const same = [period('leave.casual.days_per_year', 10, '2020-01-01')];
    expect(diffRulePacks(same, same, '2027-01-01')).toEqual([]);
  });

  /**
   * The reason the diff resolves both sides on a date first. The old pack
   * already carried the rise, so on a date after it nothing changes -- a
   * row-by-row comparison would have reported one.
   */
  it('compares what is in force, not every row', () => {
    const before = [
      period('leave.maternity.days', 112, '2020-01-01', '2026-07-01'),
      period('leave.maternity.days', 120, '2026-07-01'),
    ];
    const after = [period('leave.maternity.days', 120, '2020-01-01')];
    expect(diffRulePacks(before, after, '2027-01-01')).toEqual([]);
    expect(diffRulePacks(before, after, '2026-01-01')).toMatchObject([
      { key: 'leave.maternity.days', before: 112, after: 120 },
    ]);
  });

  it('reads a key the new pack adds as added, and one it drops as removed', () => {
    const added = diffRulePacks(
      [],
      [period('wppf.percent_of_net_profit', 5, '2020-01-01')],
      '2027-01-01',
    );
    expect(added).toMatchObject([
      { kind: 'added', before: null, after: 5, area: 'reference' },
    ]);

    const removed = diffRulePacks(
      [period('wppf.percent_of_net_profit', 5, '2020-01-01')],
      [],
      '2027-01-01',
    );
    expect(removed).toMatchObject([
      { kind: 'removed', before: 5, after: null },
    ]);
  });

  it('a key present in both packs but in force in neither is not a change', () => {
    const future = [period('layoff.compensation.min_service_months', 3, '2030-01-01')];
    expect(diffRulePacks(future, future, '2027-01-01')).toEqual([]);
  });

  /** Two people can spell the same slab table differently; that is not a change. */
  it('compares JSON by content, not by key order', () => {
    const before = [
      period('tax.salary.slabs', [{ upTo: '375000.00', rate: '0' }], '2020-01-01'),
    ];
    const after = [
      period('tax.salary.slabs', [{ rate: '0', upTo: '375000.00' }], '2020-01-01'),
    ];
    expect(diffRulePacks(before, after, '2027-01-01')).toEqual([]);
  });

  it('notices a real slab change', () => {
    const before = [
      period('tax.salary.slabs', [{ upTo: '375000.00', rate: '0' }], '2020-01-01'),
    ];
    const after = [
      period('tax.salary.slabs', [{ upTo: '400000.00', rate: '0' }], '2020-01-01'),
    ];
    expect(diffRulePacks(before, after, '2027-01-01')).toHaveLength(1);
  });

  it('puts what moves money first and is otherwise alphabetical', () => {
    const changes = diffRulePacks(
      [
        period('wppf.percent_of_net_profit', 5, '2020-01-01'),
        period('leave.casual.days_per_year', 10, '2020-01-01'),
        period('overtime.rate_multiplier', 2, '2020-01-01'),
        period('tax.tds.no_tin_surcharge_percent', 50, '2020-01-01'),
      ],
      [
        period('wppf.percent_of_net_profit', 6, '2020-01-01'),
        period('leave.casual.days_per_year', 11, '2020-01-01'),
        period('overtime.rate_multiplier', 3, '2020-01-01'),
        period('tax.tds.no_tin_surcharge_percent', 60, '2020-01-01'),
      ],
      '2027-01-01',
    );
    expect(changes.map((c) => c.area)).toEqual([
      'payroll',
      'leave',
      'tds',
      'reference',
    ]);
  });
});

/** Every non-spec .ts file under src/, without a glob dependency. */
function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(path));
    else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts'))
      out.push(path);
  }
  return out;
}

const SRC = join(import.meta.dirname, '..', '..');

describe('consumerOf', () => {
  it('calls an unknown key reference, not payroll', () => {
    expect(consumerOf('something.nobody.reads')).toMatchObject({
      area: 'reference',
      engineInput: false,
    });
  });

  /**
   * The drift guard. CONSUMERS claims to list every rule key the code reads;
   * if someone adds a `rules.getInteger('new.key', ...)` call and forgets the
   * entry, the impact report would silently call that key "reference" and tell
   * an Admin their change moves no money. So the claim is checked.
   */
  it('lists every rule key the code actually reads', () => {
    const calls = new Set<string>();
    for (const file of sourceFiles(SRC)) {
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(
        /rules\.get(?:Integer|Decimal|Money|Boolean|Json<[^>]*>|Json)?\(\s*'([a-z_]+(?:\.[a-z_0-9]+)+)'/g,
      )) {
        calls.add(m[1]);
      }
    }
    expect(calls.size).toBeGreaterThan(5); // the scan found something at all
    const missing = [...calls].filter((key) => !(key in CONSUMERS)).sort();
    expect(missing).toEqual([]);
  });

  /** And the other way: an entry for a key nobody reads is also a lie. */
  it('claims no key that the code does not read', () => {
    const text = sourceFiles(SRC)
      .map((f) => readFileSync(f, 'utf8'))
      .join('\n');
    const unread = Object.keys(CONSUMERS)
      .filter((key) => {
        const uses = text.split(`'${key}'`).length - 1;
        return uses <= 1; // only its own CONSUMERS entry
      })
      .sort();
    expect(unread).toEqual([]);
  });
});
