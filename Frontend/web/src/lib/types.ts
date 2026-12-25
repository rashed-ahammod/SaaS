/**
 * Shapes of the ERP API answers the app uses (see backend controllers / services).
 */
export interface Me {
  id: string;
  email: string;
  phone: string | null;
  preferredLanguage: "bn" | "en";
  mfaEnabled: boolean;
  employeeId: string | null;
  roles: string[]; // e.g. ["employee:own", "dept_head:department"]
  /** Permission keys held in at least one scope (which screens to show; the API checks every request). */
  permissions: string[];
  /** A demo server (ALLOW_UNVERIFIED_RULES): figures rest on unverified rule values, no payment files. */
  demoServer?: boolean;
  /**
   * The modules this company switched on (backend modules/system/modules.ts).
   * The menus show only these; the API checks permissions as before, so a
   * hidden module is hidden, not closed. Undefined (an older API) = show all.
   */
  modules?: string[];
}

export interface Profile {
  id: string;
  companyId: string;
  employeeCode: string;
  fullNameEn: string;
  fullNameBn: string | null;
  status: string;
  joinDate: string;
  phone: string | null;
  personalEmail: string | null;
  presentAddress: string | null;
  emergencyContact: { name: string | null; phone: string | null };
  probationEndDate: string | null;
  lastWorkingDay: string | null;
  confirmedAt: string | null;
  currentAssignment: {
    branch: { name?: string };
    department: { name?: string };
    designation: { nameEn?: string; nameBn?: string | null };
    lineManager: { fullNameEn?: string } | null;
  } | null;
  version: number;
}

export type DayStatus =
  | "present"
  | "late"
  | "half_day"
  | "absent"
  | "on_leave"
  | "holiday"
  | "weekend"
  | "missing_punch";

export interface AttendanceDay {
  date: string;
  status: DayStatus;
  firstIn: string | null;
  lastOut: string | null;
  workedMinutes: number;
  lateMinutes: number;
  otMinutes?: number;
  otApprovedMinutes?: number;
  holidayName: string | null;
  locked?: boolean;
}

export interface AttendanceDays {
  days: AttendanceDay[];
  totals: Record<DayStatus, number>;
}

export interface Device {
  id: string;
  deviceId: string;
  name: string;
  status: "pending" | "active" | "revoked";
}

export interface Balance {
  leaveTypeId: string;
  code: string;
  nameEn: string;
  nameBn: string | null;
  usesBalance: boolean;
  balance: number;
  pending: number;
  available: number;
}

export interface LeaveType {
  id: string;
  code: string;
  nameEn: string;
  nameBn: string | null;
  allowHalfDay: boolean;
  documentRequiredOverDays?: number | null;
  isActive: boolean;
}

export interface LeaveRequest {
  id: string;
  from: string;
  to: string;
  halfDay: "first_half" | "second_half" | null;
  days: number;
  reason: string | null;
  state: "pending" | "approved" | "rejected" | "returned" | "cancelled";
  leaveType: { code: string; nameEn: string; nameBn: string | null };
  leaveTypeId?: string;
  documentId?: string | null;
  decisionComment?: string | null;
}

export interface LeavePreview {
  days: number;
  available: number | null;
  teamWarnings: Array<{
    date: string;
    onLeave: number;
    headcount: number;
    percent: number;
  }>;
}

export interface PayslipSummary {
  runId: string;
  period: string;
  runType: "regular" | "bonus" | "final_settlement";
  bonusName: string | null;
  gross: string;
  deductions: string;
  net: string;
}

export interface PayslipLine {
  head: string;
  amount: string;
  forPeriod?: string;
}

export interface Payslip {
  runId: string;
  period: string;
  runType: PayslipSummary["runType"];
  bonusName: string | null;
  employee: { code: string; fullNameEn: string; fullNameBn: string | null };
  earnings: PayslipLine[];
  deductions: PayslipLine[];
  employerContributions: PayslipLine[];
  gross: string;
  totalDeductions: string;
  net: string;
}

export interface InboxItem {
  requestId: string;
  requestType: string;
  summary: string;
  amount: string | null;
  days: string | null;
  step: number;
  submittedAt: string;
  onBehalfOf: string | null;
  escalationAt: string;
  /** The deadline has passed, by the server's clock. */
  overdue?: boolean;
}

export interface ApprovalRequest {
  id: string;
  requestType: string;
  summary: string;
  state: string;
  currentStep: number;
  submittedAt: string;
  snapshot: Record<string, unknown>;
  history: Array<{
    action: string;
    step: number | null;
    comment: string | null;
    at: string;
    actorName?: string | null;
    onBehalfOfName?: string | null;
  }>;
  requesterUserId?: string;
  requesterName?: string | null;
  chainName?: string;
  /** The chain as configured: how many steps there are, and who each one asks. */
  steps?: Array<{
    approverRule: string;
    mode?: "any" | "all";
    reminderHours?: number;
    escalationHours?: number;
  }>;
  approvers?: Array<{
    step: number;
    slot?: number;
    userId: string;
    name?: string | null;
    assignedBecause?: string | null;
    status: string;
    actedAt?: string | null;
    escalationAt?: string | null;
    overdue?: boolean;
  }>;
}

/** GET /approvals/requests — every request of the company (approvals.view_all). */
export interface CompanyApprovalRequest {
  id: string;
  requestType: string;
  summary: string;
  state: string;
  currentStep: number;
  amount: string | null;
  days: number | null;
  submittedAt: string;
  completedAt: string | null;
  requesterName: string | null;
  chainName: string | null;
  escalationAt: string | null;
  overdue: boolean;
}

export interface Inbox {
  unread: number;
  items: Array<{
    id: string;
    kind: string;
    title: string;
    text: string;
    link: string | null;
    createdAt: string;
    read: boolean;
  }>;
}

/** GET /ai/status (WP11): which AI features to show; hidden when not available. */
export interface AiStatus {
  assistant: { available: boolean; reason?: string };
  payrollFlagExplanations: { available: boolean; reason?: string };
}

/** POST /ai/assistant */
/**
 * Work the assistant has drawn up but NOT saved (W1).
 *
 * `payload` is the body the ordinary endpoint expects, already checked by the
 * server, so Confirm posts it as it stands. Nothing here has happened yet.
 */
export interface AiProposal {
  kind: "leave_request" | "expense_claim";
  payload: Record<string, unknown>;
  summary: string;
}

export interface AssistantAnswer {
  interactionId: string;
  answer: string;
  refused: boolean;
  proposal: AiProposal | null;
  sources: Array<{ title: string; heading: string }>;
  toolsUsed: string[];
  language: "bn" | "en";
}

/** GET /me/consents (WP12): consent for biometric, location and selfie attendance data. */
export interface Consent {
  purpose: "biometric_attendance" | "location_attendance" | "selfie_attendance";
  status: "none" | "granted" | "withdrawn";
  since: string | null;
  givenUnder: string | null;
  notice: { version: string; en: string; bn: string };
}

/**
 * Law updates (reshape plan W2). A rule pack is a published set of statutory
 * values; a company starts using a version from a date. Before accepting one,
 * the Admin is shown what changes and what it would do to payroll -- both
 * computed, never by the model.
 */
export interface RulePackSummary {
  id: string;
  code: string;
  version: string;
  title: string;
  notes: string | null;
  status: string;
  publishedAt: string;
  values: number;
  unverifiedValues: number;
}

export interface AcceptedRulePack {
  packId: string;
  pack: string;
  effectiveFrom: string;
  acceptedBy: string | null;
  acceptedAt: string;
  note: string | null;
}

export interface RulePackList {
  packs: RulePackSummary[];
  acceptedByMyCompany: AcceptedRulePack[];
}

/** Where a changed rule is read. 'reference' = no code reads it, so no effect. */
export type RuleArea = "payroll" | "leave" | "tds" | "reference";

export interface RuleChange {
  key: string;
  kind: "added" | "removed" | "changed";
  area: RuleArea;
  /** True = the payroll engine reads it, so a change moves payslips. */
  engineInput: boolean;
  what: string;
  valueType: string;
  unit: string | null;
  before: unknown;
  after: unknown;
  descriptionEn: string;
  descriptionBn: string | null;
}

export interface RulePackDiff {
  pack: string;
  comparedWith: string | null;
  from: string;
  alreadyAccepted: boolean;
  unverifiedValues: number;
  changes: RuleChange[];
}

export interface RulePackEmployeeImpact {
  employeeId: string;
  employeeCode: string;
  name: string;
  netBefore: string;
  netAfter: string;
  netDelta: string;
  taxBefore: string;
  taxAfter: string;
  taxDelta: string;
}

/** GET /rule-packs/:id/impact, and POST /ai/rule-packs/:id/explain (same, plus the words). */
export interface RulePackImpact {
  pack: string;
  comparedWith: string | null;
  from: string;
  unverifiedValues: number;
  changes: RuleChange[];
  basis: {
    runId: string;
    period: string;
    runType: string;
    state: string;
  } | null;
  note: string | null;
  summary: {
    employees: number;
    employeesAffected: number;
    netDelta: string;
    taxDelta: string;
  } | null;
  outsidePayroll: Array<{
    key: string;
    area: RuleArea;
    what: string;
    before: unknown;
    after: unknown;
  }>;
  employees: RulePackEmployeeImpact[];
}

export interface RulePackExplanation extends RulePackImpact {
  explanation: string;
  interactionId: string;
  model: string;
  reused: boolean;
}
