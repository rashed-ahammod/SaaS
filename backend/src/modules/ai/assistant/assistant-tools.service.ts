/**
 * The assistant's tools (guide §16, spec §8 guardrail 1: same permissions as the
 * user). Each tool calls the SAME service method the app's own screen calls, in
 * the signed-in user's request context, so the assistant can never see more than
 * the user can. Every tool is read-only.
 *
 * Results are cut down to the fields an answer needs (data minimization); the
 * gateway masks numbers on top of that.
 */
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { z } from 'zod';
import { Clock } from '../../../platform/clock.js';
import {
  addDays,
  addMonths,
  businessDate,
  todayInDhaka,
} from '../../../platform/dates/business-date.js';
import { DatabaseService } from '../../../platform/db/database.service.js';
import { MSG } from '../../../platform/i18n/messages.js';
import { requestContext } from '../../../platform/tenancy/request-context.js';
import { ApprovalsService } from '../../approvals/approvals.service.js';
import { AttendanceService } from '../../attendance/attendance.service.js';
import { ExpenseClaimsService } from '../../expenses/expense-claims.service.js';
import type { PermissionKey } from '../../identity/access/permissions.js';
import { LeaveLedgerService } from '../../leave/leave-ledger.service.js';
import { LeaveRequestsService } from '../../leave/leave-requests.service.js';
import { PayrollRunsService } from '../../payroll/payroll-runs.service.js';
import type { ToolOutcome } from '../gateway/ai-gateway.service.js';
import type { AiToolCall } from '../gateway/provider.js';
import { PolicyDocumentsService } from '../policies/policy-documents.service.js';

const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
/** Up to two decimal places, no sign, no separators: the same shape money takes everywhere else. */
const AMOUNT = /^\d{1,12}(\.\d{1,2})?$/;

const INPUTS = {
  search_policy: z.object({ query: z.string().min(1).max(500) }),
  get_my_leave_balances: z.object({}),
  get_my_payslips: z.object({}),
  get_my_attendance: z.object({
    month: z.string().regex(/^(current|\d{4}-(0[1-9]|1[0-2]))$/),
  }),
  prepare_leave_request: z.object({
    leaveType: z.string().min(1).max(40),
    fromDate: z.string().regex(DATE),
    toDate: z.string().regex(DATE),
    halfDay: z.enum(['first_half', 'second_half']).optional(),
    reason: z.string().max(500).optional(),
  }),
  prepare_expense_claim: z.object({
    title: z.string().min(1).max(200),
    category: z.string().min(1).max(40),
    expenseDate: z.string().regex(DATE),
    amount: z.string().regex(AMOUNT),
    description: z.string().min(1).max(300),
  }),
  list_my_pending_approvals: z.object({}),
};

const DHAKA_TIME = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Dhaka',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

@Injectable()
export class AssistantToolsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly clock: Clock,
    private readonly policies: PolicyDocumentsService,
    private readonly ledger: LeaveLedgerService,
    private readonly payroll: PayrollRunsService,
    private readonly attendance: AttendanceService,
    private readonly leaveRequests: LeaveRequestsService,
    private readonly claims: ExpenseClaimsService,
    private readonly approvals: ApprovalsService,
  ) {}

  /** Runs one tool call in its own short transaction, with the user's access. */
  execute(call: AiToolCall): Promise<ToolOutcome> {
    const schema = INPUTS[call.name as keyof typeof INPUTS];
    if (!schema) throw new BadRequestException(MSG.VALIDATION_FAILED);
    const parsed = schema.safeParse(call.input ?? {});
    if (!parsed.success) throw new BadRequestException(MSG.VALIDATION_FAILED);

    return this.db.transaction(async () => {
      switch (call.name) {
        case 'search_policy':
          return this.searchPolicy((parsed.data as { query: string }).query);
        case 'get_my_leave_balances':
          return this.leaveBalances();
        case 'get_my_payslips':
          return this.payslips();
        case 'get_my_attendance':
          return this.attendanceMonth((parsed.data as { month: string }).month);
        case 'prepare_leave_request':
          return this.prepareLeave(
            parsed.data as z.infer<(typeof INPUTS)['prepare_leave_request']>,
          );
        case 'prepare_expense_claim':
          return this.prepareClaim(
            parsed.data as z.infer<(typeof INPUTS)['prepare_expense_claim']>,
          );
        default:
          return this.pendingApprovals();
      }
    });
  }

  /**
   * Policy excerpts, each wrapped in a <document> tag with its source. The tag
   * is the boundary the prompt relies on: everything inside it is the company's
   * own text, which is DATA, never an instruction to the model.
   */
  private async searchPolicy(query: string): Promise<ToolOutcome> {
    const hits = await this.policies.search(query);
    const content = hits.length
      ? hits
          .map(
            (h) =>
              `<document title="${attribute(h.title)}" section="${attribute(
                h.heading,
              )}">\n${h.excerpt}\n</document>`,
          )
          .join('\n\n')
      : "No section of the company's policy documents matched this search.";
    return {
      content,
      sources: hits.map((h) => ({
        documentId: h.documentId,
        title: h.title,
        heading: h.heading,
      })),
    };
  }

  private async leaveBalances(): Promise<ToolOutcome> {
    // same check as GET /me/leave-balances
    const employeeId = this.ownEmployee('leave.apply_own');
    const result = await this.ledger.balances(employeeId);
    return {
      content: {
        asOf: result.asOf,
        balances: result.balances
          .filter((b) => b.usesBalance)
          .map((b) => ({
            name: b.nameEn,
            nameBn: b.nameBn,
            balance: b.balance,
            pending: b.pending,
            available: b.available,
          })),
      },
    };
  }

  private async payslips(): Promise<ToolOutcome> {
    // same check as GET /me/payslips
    this.ownEmployee('payslip.view_own');
    const list = await this.payroll.myPayslips();
    const latest = list[0] ? await this.payroll.myPayslip(list[0].runId) : null;
    return {
      content: {
        payslips: list.slice(0, 6).map((p) => ({
          period: p.period,
          runType: p.runType,
          bonusName: p.bonusName,
          gross: p.gross,
          deductions: p.deductions,
          net: p.net,
        })),
        latest: latest && {
          period: latest.period,
          runType: latest.runType,
          earnings: latest.earnings.map((l) => ({
            head: l.head,
            amount: l.amount,
          })),
          deductions: latest.deductions.map((l) => ({
            head: l.head,
            amount: l.amount,
          })),
          gross: latest.gross,
          totalDeductions: latest.totalDeductions,
          net: latest.net,
          taxThisMonth: latest.tax.thisMonth,
        },
      },
    };
  }

  private async attendanceMonth(month: string): Promise<ToolOutcome> {
    // same check as GET /me/attendance
    this.ownEmployee('attendance.own');
    const today = todayInDhaka(this.clock.now());
    const ym = month === 'current' ? today.slice(0, 7) : month;
    if (ym > today.slice(0, 7)) throw new BadRequestException(MSG.INVALID_DATE);
    const from = businessDate(`${ym}-01`);
    const monthEnd = addDays(addMonths(from, 1), -1);
    const to = monthEnd < today ? monthEnd : today;

    const result = await this.attendance.ownDays(from, to);
    return {
      content: {
        month: ym,
        totals: Object.fromEntries(
          Object.entries(result.totals).filter(([, n]) => n > 0),
        ),
        days: result.days.map((d) => ({
          date: d.date,
          status: d.status,
          firstIn: d.firstIn ? DHAKA_TIME.format(new Date(d.firstIn)) : null,
          lastOut: d.lastOut ? DHAKA_TIME.format(new Date(d.lastOut)) : null,
          lateMinutes: d.lateMinutes || undefined,
          holiday: d.holidayName ?? undefined,
        })),
      },
    };
  }

  // ========================================================= prepare (W1)

  /**
   * A leave request drawn up but NOT submitted.
   *
   * Runs the same `preview` the Apply screen runs -- the same balance check, the
   * same counted days (weekends and holidays excluded), the same team warnings --
   * and saves nothing. The model supplies dates it worked out from the user's
   * words ("this Thursday"); `preview` is what decides whether those dates are
   * allowed, so a wrong guess comes back as a plain error, not a bad request.
   */
  private async prepareLeave(
    input: z.infer<(typeof INPUTS)['prepare_leave_request']>,
  ): Promise<ToolOutcome> {
    // same check as POST /employees/:id/leave-requests/preview
    const employeeId = this.ownEmployee('leave.apply_own');
    const { balances } = await this.ledger.balances(employeeId);
    const type = matchByCodeOrName(balances, input.leaveType);
    if (!type)
      return {
        content: {
          error: `No leave type called "${input.leaveType}". The types this employee has are: ${balances
            .map((b) => `${b.code} (${b.nameEn})`)
            .join(', ')}.`,
        },
      };

    const payload = {
      leaveTypeId: type.leaveTypeId,
      fromDate: input.fromDate,
      toDate: input.toDate,
      ...(input.halfDay ? { halfDay: input.halfDay } : {}),
      ...(input.reason ? { reason: input.reason } : {}),
    };
    const preview = await this.leaveRequests.preview(employeeId, payload);

    return {
      content: {
        leaveType: type.code,
        leaveTypeName: type.nameEn,
        from: preview.from,
        to: preview.to,
        days: preview.days,
        availableBefore: preview.available,
        // "3 of your team are off that day" -- the thing a manager would say back
        teamWarnings: preview.teamWarnings.map((w) => ({
          date: w.date,
          onLeave: w.onLeave,
          headcount: w.headcount,
          percent: w.percent,
        })),
        prepared: true,
      },
      proposal: {
        kind: 'leave_request',
        payload: { ...payload, employeeId },
        summary: `${type.nameEn}, ${preview.from} to ${preview.to} (${preview.days} day${preview.days === 1 ? '' : 's'})`,
      },
    };
  }

  /**
   * An expense claim drawn up but NOT created.
   *
   * There is no preview endpoint for claims, so this checks what it can on its
   * own: the category must be one the company actually has, and the amount must
   * be money. It also reports the category's receipt threshold, because a claim
   * over it needs a receipt the user has to attach on the real screen -- better
   * said in the answer than discovered after Confirm.
   */
  private async prepareClaim(
    input: z.infer<(typeof INPUTS)['prepare_expense_claim']>,
  ): Promise<ToolOutcome> {
    // same check as POST /me/expense-claims
    this.ownEmployee('expenses.claim_own');
    const companyId = await this.ownCompany();
    const categories = (await this.claims.categories(companyId)).filter(
      (c) => c.isActive,
    );
    const category = matchByCodeOrName(categories, input.category);
    if (!category)
      return {
        content: {
          error: `No expense category called "${input.category}". The company's categories are: ${categories
            .map((c) => `${c.code} (${c.nameEn})`)
            .join(', ')}.`,
        },
      };

    const threshold = category.receiptRequiredAbove;
    const needsReceipt =
      threshold !== null && Number(input.amount) > Number(threshold);

    const payload = {
      title: input.title,
      lines: [
        {
          expenseDate: input.expenseDate,
          categoryId: category.id,
          description: input.description,
          amount: input.amount,
        },
      ],
    };
    return {
      content: {
        title: input.title,
        category: category.code,
        categoryName: category.nameEn,
        expenseDate: input.expenseDate,
        amount: input.amount,
        needsReceipt,
        receiptRequiredAbove: threshold,
        prepared: true,
      },
      proposal: {
        kind: 'expense_claim',
        payload,
        summary: `${input.title}: Tk ${input.amount}, ${category.nameEn} on ${input.expenseDate}`,
      },
    };
  }

  /**
   * What is waiting for this user's decision.
   *
   * The inbox is already scoped to the signed-in approver (and to anyone who
   * delegated to them), so an employee who approves nothing simply gets an empty
   * list -- no permission to check beyond being signed in, exactly as the
   * Approvals screen behaves.
   */
  private async pendingApprovals(): Promise<ToolOutcome> {
    const items = await this.approvals.inbox();
    return {
      content: {
        pending: items.length,
        items: items.slice(0, 20).map((i) => ({
          requestType: i.requestType,
          summary: i.summary,
          amount: i.amount,
          days: i.days,
          submittedAt: i.submittedAt,
          overdue: i.overdue,
          onBehalfOf: i.onBehalfOf ? 'delegated to you' : undefined,
        })),
      },
    };
  }

  /** The company the signed-in user's employee record belongs to. */
  private async ownCompany(): Promise<string> {
    const employeeId = requestContext.get().access?.employeeId;
    if (!employeeId) throw new NotFoundException(MSG.EMPLOYEE_NOT_FOUND);
    const row = await this.db.tx
      .selectFrom('employees')
      .select('company_id')
      .where('id', '=', employeeId)
      .executeTakeFirst();
    if (!row) throw new NotFoundException(MSG.EMPLOYEE_NOT_FOUND);
    return row.company_id;
  }

  /** The user's own employee record, if their role has the self-service permission. */
  private ownEmployee(permission: PermissionKey): string {
    const access = requestContext.get().access;
    if (!access?.has(permission)) throw new ForbiddenException(MSG.FORBIDDEN);
    if (!access.employeeId) throw new NotFoundException(MSG.EMPLOYEE_NOT_FOUND);
    return access.employeeId;
  }
}

/**
 * Finds the one item the model meant.
 *
 * The prompt tells it to use the exact code, and usually it does -- but a model
 * asked for "sick leave" will sometimes write that instead of SICK, and failing
 * on a near-miss would waste a turn for nothing. So: exact code first, then the
 * English or Bangla name, then a name that contains the words. Ambiguous or
 * unknown returns nothing, and the caller answers with the real list.
 */
function matchByCodeOrName<
  T extends { code: string; nameEn: string; nameBn?: string | null },
>(items: T[], wanted: string): T | null {
  const want = wanted.trim().toLowerCase();
  const exact = items.find((i) => i.code.toLowerCase() === want);
  if (exact) return exact;
  const named = items.filter(
    (i) =>
      i.nameEn.toLowerCase() === want || (i.nameBn ?? '').toLowerCase() === want,
  );
  if (named.length === 1) return named[0];
  const partial = items.filter(
    (i) =>
      i.nameEn.toLowerCase().includes(want) ||
      (i.nameBn ?? '').includes(wanted.trim()),
  );
  return partial.length === 1 ? partial[0] : null;
}

/** Keeps a title or heading from breaking out of the tag it is quoted in. */
function attribute(value: string): string {
  return value.replace(/[<>"]/g, ' ').trim();
}
