# Running a payroll month on the live system

For the Admin (MD) taking the payroll module live for the first time. Every step
below was rehearsed end to end on a seeded database on 30 November 2026 — the
October run went from a locked register to an approved run with payments and a
ledger voucher. The two things that went wrong in that rehearsal are called out
as warnings; neither is a bug, and both will bite on live if ignored.

## 0. What you cannot do alone

Admin holds `payroll.approve` and nothing else in payroll. You are the final
approver, not the operator:

| Step | Permission | Role that has it |
|---|---|---|
| Lock the month | `attendance.manage` | HR |
| Create / calculate / submit the run | `payroll.prepare` | HR |
| Verify | `payroll.verify` | Accounts |
| **Approve** | `payroll.approve` | **Admin (you)** |
| Generate the bank file | `payroll.disburse` | Accounts |

Three distinct logins are required. Nobody approves their own request, and no
approver may take two steps of the same request. Granting yourself HR does not
help: you would become the preparer and lose the right to approve.

## 1. Create the two other logins (you, once)

Live enforces 2FA, and granting a role asks for a step-up code, so only you can
do this and only in the browser.

1. `/portal/users` → **New user** for HR, and again for Accounts. You set the
   initial password here.
2. Grant each one its role, scope **company**: HR → `hr`, Accounts → `accounts`.
   Each grant asks for a fresh 2FA code from your authenticator.
3. Have each person sign in once and complete their own 2FA enrolment before
   payroll day. A user who cannot pass 2FA cannot approve, and the run stops.

**Check:** `/portal/users` lists three users, and the Accounts user shows the
`accounts` role. If no user holds `accounts`, submit fails with
`APPROVAL_NO_APPROVER` and the run cannot move.

## 2. Pre-flight (you, before handing over to HR)

- **Rule pack** — `/portal/compliance`. A version must be effective on the last
  day of the month you are paying: tax slabs, `gratuity.wage_days_per_completed_year`,
  `overtime.rate_multiplier`, `leave.maternity.daily_pay_divisor`. A missing one
  is a 500 at calculate, not a friendly error.
- **Payroll setup** — `/portal/payroll/setup`: salary heads and at least one
  active structure. Empty? HR presses the "defaults" button once.
- **Salaries** — every employee with status probation / active / notice needs an
  active salary effective on or before the month end. One missing employee fails
  the whole run; the error names the codes.
- **Bank accounts** — see the warning in §6. Do this now, not after approval.

## 3. HR: recompute, **inspect**, then lock

`/portal/attendance` → set the month → **Recompute** → read the summary →
**Lock**.

> **Warning, the big one.** Locking recomputes every day of the month, and a
> working day with no punches becomes `absent`, which is unpaid. In the
> rehearsal, October's register held nine punched working days; after the
> recompute every employee carried 11-20 absent days and one carried 20 out of
> 20. Net pay fell 35-43% across the board. The lock is not reversible — later
> corrections only arrive as adjustments in the *next* run.
>
> So: recompute first, read the absent column per employee, and fix the register
> (punches, leave, corrections) **before** you lock. If the absent counts do not
> match reality, the register is incomplete, not the staff.

A month can only be locked after it has ended. November is lockable from
1 December; October is lockable now.

**Check:** the month shows a green **locked** badge, and the absent counts are
ones you can defend to the person being paid.

## 4. HR: create, calculate, clear flags, submit

1. `/portal/payroll` → **New run** → type **Regular**, the month → draft.
   Only one non-cancelled regular run exists per month; cancel a stale draft
   first.
2. **Calculate**. All-or-nothing: if it fails, nothing is stored. Expect
   `PAYROLL_ATTENDANCE_NOT_LOCKED` if §3 was skipped, or `PAYROLL_NO_SALARY`
   with the employee codes if §2 was.
3. **Clear every flag with a reason.** Submit is blocked while one is open.

> **Warning.** `NET_CHANGE` is the system telling you the month does not look
> like last month. In the rehearsal it fired for seven of eight employees at
> -35% to -43% — the correct reading was "the register is wrong", not "approve
> anyway". Treat a wall of `NET_CHANGE` flags as a reason to go back to §3.
> `MISSING_BANK_ACCOUNT`, `NEGATIVE_NET` and `MISSING_PUNCHES` deserve the same
> suspicion. A cleared flag is recorded with your name and reason in the audit
> trail.

4. **Submit** → the run becomes `in_approval` and lands in the Accounts inbox.

## 5. Accounts verifies, then you approve

- Accounts: `/portal/approvals` → open the request → **Approve**. The run becomes
  `verified`. Return or Reject needs a comment and sends it back to `calculated`
  for HR to fix.
- You: `/portal/approvals` → **Approve**. In one transaction the run is frozen by
  a database trigger, adjustments / encashments / variables / loan installments
  are marked paid, a payment row is created per employee, and the salary voucher
  is posted to the ledger. There is no undo.

**Check:** the run reads `approved`, and the Payments tab lists one row per
employee.

## 6. Accounts: pay

Payments tab → generate the bank / wallet / cash file → settle it.

> **Warning.** An employee without an **approved** salary bank or wallet account
> is put in the **cash** file, silently. In the rehearsal seven of eight
> employees landed in cash — real cash to count and hand over. Approve each
> employee's account under `/portal/employees/<id>` → Bank *before* the run, and
> treat `MISSING_BANK_ACCOUNT` in §4 as the last warning that you did not.

If the ledger had no posting account configured, approval skips the voucher
quietly rather than failing. Set the account, then post the run from the finance
screens afterwards; the run is not stuck.

## 7. If you drive the API directly

The browser handles this for you, but every POST requires an `Idempotency-Key`
header. Without it: `400 IDEMPOTENCY_KEY_REQUIRED`.
