import { DemoClock } from './clock.js';

describe('the demo clock (DEV_CLOCK)', () => {
  const pinned = new Date('2026-10-29T10:30:00+06:00');

  it("keeps the demo's day and takes the real time of day in Dhaka", () => {
    const real = new Date('2026-12-25T14:24:42.250+06:00');
    expect(new DemoClock(pinned, () => real).now().toISOString()).toBe(
      new Date('2026-10-29T14:24:42.250+06:00').toISOString(),
    );
  });

  it('moves with the real clock, so a later save is stamped later', () => {
    let real = new Date('2026-12-25T09:00:00+06:00');
    const clock = new DemoClock(pinned, () => real);
    const first = clock.now();
    real = new Date(real.getTime() + 1500);
    expect(clock.now().getTime() - first.getTime()).toBe(1500);
  });

  it('reads the day in Dhaka, not in UTC, at both ends', () => {
    // 00:30 in Dhaka is still the day before in UTC
    const real = new Date('2026-12-25T00:30:00+06:00');
    expect(
      new DemoClock(new Date('2026-10-29T01:00:00+06:00'), () => real)
        .now()
        .toISOString(),
    ).toBe(new Date('2026-10-29T00:30:00+06:00').toISOString());
  });

  it('goes back to the start of the same day at the real midnight', () => {
    const clock = (at: string) =>
      new DemoClock(pinned, () => new Date(at)).now().toISOString();
    expect(clock('2026-12-25T23:59:59+06:00')).toBe(
      new Date('2026-10-29T23:59:59+06:00').toISOString(),
    );
    expect(clock('2026-12-26T00:00:01+06:00')).toBe(
      new Date('2026-10-29T00:00:01+06:00').toISOString(),
    );
  });
});
