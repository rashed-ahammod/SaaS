/**
 * Grouping the setup steps into the four jobs a company does before its first
 * month (reshape plan W5).
 *
 * The grouping is pure, so it is tested here rather than through the API: what
 * matters is that a job is finished only when every step of it is, that a job
 * points at the step still to do, and that Gate 1 is not one of the four.
 */
import { describe, expect, it } from 'vitest';
import {
  milestonesOf,
  type SetupStep,
} from './portal.service.js';

function step(
  key: string,
  milestone: SetupStep['milestone'],
  done: boolean,
): SetupStep {
  return { key, done, count: done ? 1 : 0, href: `/portal/${key}`, milestone };
}

describe('setup milestones', () => {
  it('shows the jobs in the order they are done', () => {
    const got = milestonesOf([
      step('firstRun', 'firstRun', false),
      step('employees', 'staff', true),
      step('branches', 'company', true),
      step('shifts', 'policy', false),
      step('gate1', 'goLive', false),
    ]);
    expect(got.map((m) => m.key)).toEqual([
      'company',
      'staff',
      'policy',
      'firstRun',
      'goLive',
    ]);
  });

  it('finishes a job only when every step of it is finished', () => {
    const [company] = milestonesOf([
      step('branches', 'company', true),
      step('departments', 'company', true),
      step('users', 'company', false),
    ]);
    expect(company).toMatchObject({
      key: 'company',
      done: false,
      total: 3,
      doneCount: 2,
    });
  });

  it('points at the first step still to do, so there is one place to go', () => {
    const [policy] = milestonesOf([
      step('shifts', 'policy', true),
      step('holidays', 'policy', false),
      step('leaveTypes', 'policy', false),
    ]);
    expect(policy.href).toBe('/portal/holidays');
  });

  it('points at the first step once the job is done, not at nothing', () => {
    const [staff] = milestonesOf([
      step('employees', 'staff', true),
      step('salaries', 'staff', true),
    ]);
    expect(staff).toMatchObject({ done: true, href: '/portal/employees' });
  });

  /**
   * An Accounts user cannot read the org structure, so the steps of "company
   * created" never reach them. Reporting that job as done would tell them a
   * company is set up when they have no way of knowing; leaving it out says
   * the truth, which is that it is not their job.
   */
  it('leaves out a job the user can see no step of', () => {
    const got = milestonesOf([step('firstRun', 'firstRun', false)]);
    expect(got.map((m) => m.key)).toEqual(['firstRun']);
  });

  it('is empty when the user can see nothing', () => {
    expect(milestonesOf([])).toEqual([]);
  });
});
