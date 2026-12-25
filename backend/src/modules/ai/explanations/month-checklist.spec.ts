/**
 * Where the month stands, in the cycle's own order (reshape plan W4).
 *
 * This is the part the model is NOT allowed to work out, so it is the part with
 * a unit test. A wrong stage sends an Admin to a screen that will refuse them,
 * which looks like a broken system rather than a careful one.
 */
import { describe, expect, it } from 'vitest';
import { stageOf, type MonthFacts } from './month-checklist.service.js';

const facts = (over: Partial<Omit<MonthFacts, 'stage' | 'nextStep'>> = {}) => ({
  period: '2026-10',
  monthOver: true,
  attendanceLocked: true,
  missingPunchDays: 0,
  pendingAdjustments: 0,
  run: {
    exists: true,
    state: 'approved',
    headcount: 36,
    totalNet: '812000.00',
  },
  flagsOpen: 0,
  flagsExplained: 0,
  paymentFiles: 1,
  ...over,
});

describe('the stage of the month', () => {
  it('waits for the month to end before anything else', () => {
    expect(stageOf(facts({ monthOver: false, attendanceLocked: false }))).toBe(
      'month_not_over',
    );
  });

  it('asks for the lock once the month is over', () => {
    expect(stageOf(facts({ attendanceLocked: false }))).toBe('attendance_open');
  });

  it('counts a month locked early as locked, not as unfinished', () => {
    // A company may lock a short month the moment it ends; if the lock exists,
    // the month has moved on whatever the clock says.
    expect(
      stageOf(facts({ monthOver: false, attendanceLocked: true })),
    ).not.toBe('month_not_over');
  });

  it('asks for the calculation when there is no run', () => {
    expect(
      stageOf(
        facts({
          run: { exists: false, state: null, headcount: 0, totalNet: null },
        }),
      ),
    ).toBe('payroll_not_started');
  });

  it('puts open flags before verification, because they block it', () => {
    expect(
      stageOf(
        facts({
          flagsOpen: 3,
          run: {
            exists: true,
            state: 'calculated',
            headcount: 36,
            totalNet: '812000.00',
          },
        }),
      ),
    ).toBe('flags_open');
  });

  it('sends a clean calculated run to Accounts', () => {
    expect(
      stageOf(
        facts({
          run: {
            exists: true,
            state: 'calculated',
            headcount: 36,
            totalNet: '812000.00',
          },
        }),
      ),
    ).toBe('awaiting_verification');
  });

  it('keeps a run in approval waiting on Accounts, not on the Admin', () => {
    // in_approval means Accounts has it; telling the Admin to approve now would
    // send them to a screen that refuses them.
    expect(
      stageOf(
        facts({
          run: {
            exists: true,
            state: 'in_approval',
            headcount: 36,
            totalNet: '812000.00',
          },
        }),
      ),
    ).toBe('awaiting_verification');
  });

  it('sends a verified run to the Admin', () => {
    expect(
      stageOf(
        facts({
          run: {
            exists: true,
            state: 'verified',
            headcount: 36,
            totalNet: '812000.00',
          },
        }),
      ),
    ).toBe('awaiting_approval');
  });

  it('asks for the payment file only once the run is approved', () => {
    expect(stageOf(facts({ paymentFiles: 0 }))).toBe('payment_file_due');
  });

  it('calls the month done only with an approved run and a file', () => {
    expect(stageOf(facts())).toBe('done');
  });
});
