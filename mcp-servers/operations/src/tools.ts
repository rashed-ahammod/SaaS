/**
 * The tools of the Amar Office operations server.
 *
 * Read tools return facts the API calculated. Prepare tools return a draft and
 * save NOTHING. There is deliberately no tool that submits, approves or
 * confirms: that stays a person's decision, made in the Amar Office app.
 */
import { z } from 'zod';
import { ApiError, type Api } from './api.js';

export interface ToolDef {
  name: string;
  title: string;
  description: string;
  kind: 'read' | 'prepare';
  inputSchema: z.ZodRawShape;
  run(args: Record<string, unknown>): Promise<unknown>;
}

const DATE = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-12-17');
const AMOUNT = z
  .string()
  .regex(/^\d{1,12}(\.\d{1,2})?$/, 'Use an amount like 1200 or 1200.50');

const NOT_SAVED =
  'Nothing has been saved or submitted. To go ahead, a person opens Amar Office and confirms it there; it then follows the normal approval chain.';

interface Me {
  employeeId: string | null;
}
interface BalanceLine {
  leaveTypeId: string;
  code: string;
  nameEn: string;
  usesBalance: boolean;
  balance: number;
  pending: number;
  available: number;
}
interface BalancesResponse {
  asOf: string;
  balances: BalanceLine[];
}

async function ownEmployeeId(api: Api): Promise<string> {
  const me = await api.get<Me>('/auth/me');
  if (!me.employeeId)
    throw new ApiError(
      409,
      'NO_EMPLOYEE_RECORD',
      'This login is not linked to an employee record, so it has no leave or claims of its own.',
    );
  return me.employeeId;
}

function sameName(a: string, b: string) {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

export function buildTools(api: Api): ToolDef[] {
  return [
    {
      name: 'get_leave_balance',
      title: 'Get my leave balance',
      kind: 'read',
      description:
        "Returns the signed-in employee's leave balance for each leave type: balance, days waiting for approval, and days still available. Figures are calculated by Amar Office.",
      inputSchema: { asOf: DATE.optional().describe('Balance as of this date (default: today)') },
      async run(args) {
        const data = await api.get<BalancesResponse>('/me/leave-balances', {
          asOf: args.asOf as string | undefined,
        });
        return {
          asOf: data.asOf,
          leaveTypes: data.balances.map((b) => ({
            code: b.code,
            name: b.nameEn,
            usesBalance: b.usesBalance,
            balance: b.balance,
            pendingApproval: b.pending,
            available: b.available,
          })),
        };
      },
    },
    {
      name: 'list_pending_approvals',
      title: 'List approvals waiting for me',
      kind: 'read',
      description:
        'Lists the requests waiting for the signed-in user to approve (leave, expenses, purchases and so on). Read only: deciding is done in the Amar Office app.',
      inputSchema: {},
      async run() {
        const items = await api.get<
          Array<{
            requestId: string;
            requestType: string;
            summary: string;
            amount: string | null;
            days: string | number | null;
            submittedAt: string;
            onBehalfOf: string | null;
            assignedBecause: string;
          }>
        >('/approvals/inbox');
        return {
          count: items.length,
          items: items.map((i) => ({
            requestId: i.requestId,
            type: i.requestType,
            summary: i.summary,
            amount: i.amount,
            days: i.days,
            submittedAt: i.submittedAt,
            onBehalfOf: i.onBehalfOf,
            assignedBecause: i.assignedBecause,
          })),
          note: 'To approve, return or reject, open Approvals in the Amar Office app.',
        };
      },
    },
    {
      name: 'get_payroll_status',
      title: 'Get payroll status',
      kind: 'read',
      description:
        'Shows the payroll runs for a month (state, headcount, totals). Only users with payroll access can see this; others get a clear "not available" answer.',
      inputSchema: {
        period: z
          .string()
          .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use a month like 2026-12')
          .optional()
          .describe('Month, like 2026-12 (default: all recent runs)'),
      },
      async run(args) {
        try {
          const companies = await api.get<Array<{ id: string; legalName: string }>>('/companies');
          const out = [];
          for (const c of companies.slice(0, 5)) {
            const runs = await api.get<
              Array<{
                id: string;
                period: string;
                runType: string;
                state: string;
                headcount: number;
                totals: Record<string, string>;
                calculatedAt: string | null;
                approvedAt: string | null;
              }>
            >(`/companies/${c.id}/payroll-runs`, { period: args.period as string | undefined });
            out.push({
              company: c.legalName,
              runs: runs.slice(0, 12).map((r) => ({
                runId: r.id,
                period: r.period,
                type: r.runType,
                state: r.state,
                headcount: r.headcount,
                totals: r.totals,
                calculatedAt: r.calculatedAt,
                approvedAt: r.approvedAt,
              })),
            });
          }
          return { companies: out };
        } catch (e) {
          if (e instanceof ApiError && e.status === 403)
            return {
              available: false,
              reason: 'This user does not have access to payroll, so nothing is shown.',
            };
          throw e;
        }
      },
    },
    {
      name: 'prepare_leave_request',
      title: 'Prepare a leave request',
      kind: 'prepare',
      description:
        'Checks a leave request with Amar Office and returns the day count and any team warning. It does NOT submit anything: a person must confirm it in the app. Use get_leave_balance first to see the leave types.',
      inputSchema: {
        leaveType: z.string().min(1).describe('Leave type code or name, like "CL" or "Casual leave"'),
        fromDate: DATE,
        toDate: DATE,
        halfDay: z.enum(['first_half', 'second_half']).optional(),
        reason: z.string().max(500).optional(),
      },
      async run(args) {
        const employeeId = await ownEmployeeId(api);
        const bal = await api.get<BalancesResponse>('/me/leave-balances');
        const wanted = String(args.leaveType);
        const type = bal.balances.find(
          (b) => sameName(b.code, wanted) || sameName(b.nameEn, wanted),
        );
        if (!type)
          throw new ApiError(
            422,
            'UNKNOWN_LEAVE_TYPE',
            `No leave type "${wanted}". Available: ${bal.balances.map((b) => `${b.code} (${b.nameEn})`).join(', ')}.`,
          );
        const request = {
          leaveTypeId: type.leaveTypeId,
          fromDate: args.fromDate,
          toDate: args.toDate,
          halfDay: args.halfDay,
          reason: args.reason,
        };
        const preview = await api.post<unknown>(
          `/employees/${employeeId}/leave-requests/preview`,
          request,
        );
        return {
          status: 'draft_not_saved',
          saved: false,
          leaveType: { code: type.code, name: type.nameEn, available: type.available },
          request: { fromDate: args.fromDate, toDate: args.toDate, halfDay: args.halfDay, reason: args.reason },
          calculatedByAmarOffice: preview,
          nextStep: NOT_SAVED,
        };
      },
    },
    {
      name: 'prepare_expense_claim',
      title: 'Prepare an expense claim',
      kind: 'prepare',
      description:
        'Builds a draft expense claim, matching each line to a real expense category of the company. It does NOT create or submit a claim: a person does that in the app.',
      inputSchema: {
        title: z.string().min(1).max(200),
        lines: z
          .array(
            z.object({
              expenseDate: DATE,
              category: z.string().min(1).describe('Expense category code or name, like "TRAVEL"'),
              description: z.string().min(1).max(300),
              amount: AMOUNT,
            }),
          )
          .min(1)
          .max(100),
      },
      async run(args) {
        const employeeId = await ownEmployeeId(api);
        const employee = await api.get<{ companyId: string }>(`/employees/${employeeId}`);
        const categories = await api.get<Array<{ id: string; code: string; nameEn: string }>>(
          `/companies/${employee.companyId}/expense-categories`,
        );
        const lines = (args.lines as Array<Record<string, string>>).map((l) => {
          const cat = categories.find(
            (c) => sameName(c.code, l.category) || sameName(c.nameEn, l.category),
          );
          if (!cat)
            throw new ApiError(
              422,
              'UNKNOWN_EXPENSE_CATEGORY',
              `No expense category "${l.category}". Available: ${categories.map((c) => `${c.code} (${c.nameEn})`).join(', ')}.`,
            );
          return {
            expenseDate: l.expenseDate,
            category: { code: cat.code, name: cat.nameEn },
            description: l.description,
            amount: l.amount,
          };
        });
        const total = lines.reduce((sum, l) => sum + Math.round(Number(l.amount) * 100), 0) / 100;
        return {
          status: 'draft_not_saved',
          saved: false,
          title: args.title,
          lines,
          total: total.toFixed(2),
          note: 'Receipts are attached in the app. Approval limits and policy checks run when the claim is submitted there.',
          nextStep: NOT_SAVED,
        };
      },
    },
  ];
}
