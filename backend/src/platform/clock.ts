/**
 * The current time, as a service, so time-dependent rules (SLA reminders and
 * escalations) can be tested by replacing it:
 *
 *   Test.createTestingModule(...).overrideProvider(Clock).useValue(fixedClock)
 */
import { Injectable } from '@nestjs/common';
import { toBusinessDate } from './dates/business-date.js';

@Injectable()
export class Clock {
  now(): Date {
    return new Date();
  }
}

/** A clock that tests move by hand. */
export class ManualClock extends Clock {
  constructor(private current: Date) {
    super();
  }
  override now(): Date {
    return new Date(this.current);
  }
  set(to: Date): void {
    this.current = new Date(to);
  }
}

/**
 * The demo's clock (DEV_CLOCK, development only): the demo's own day, at the
 * real time of day in Dhaka.
 *
 * The demo is one story told on one day (ADR 0040), so the date stays where
 * DEV_CLOCK puts it. The time of day used to stay there too, and a clock that
 * never moves stamps every save with the same moment: a rule that compares two
 * moments cannot tell before from after. A register uploaded before a payroll
 * was recalculated still looked current, and a notification stuck in
 * "sending" was never retried.
 *
 * The time of day is read from the real clock rather than counted from when
 * the process started, so the API, the worker, a restart and the browser
 * (dhakaNow() in the web app does the same) all agree on "now". The price is
 * the real midnight: there the time goes back to the start of the same day.
 */
export class DemoClock extends Clock {
  private readonly dayStart: number;

  constructor(
    pinned: Date,
    private readonly real: () => Date = () => new Date(),
  ) {
    super();
    this.dayStart = startOfDhakaDay(pinned);
  }

  override now(): Date {
    const real = this.real();
    return new Date(this.dayStart + (real.getTime() - startOfDhakaDay(real)));
  }
}

/** Midnight in Dhaka (UTC+6 all year: Bangladesh keeps no summer time). */
function startOfDhakaDay(instant: Date): number {
  return Date.parse(`${toBusinessDate(instant)}T00:00:00+06:00`);
}
