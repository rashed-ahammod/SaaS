/**
 * Matching an uploaded sheet's own headers to the employees template
 * (reshape plan W3). Pure code: no database, no model, no clock
 * (header-mapping.spec.ts).
 *
 * A company joins by uploading the staff list it already keeps, so the headers
 * are whatever that company writes: "Dept", "Joining", "Mobile No", "নাম".
 * Two passes, in this order and for a reason:
 *
 *   1. SYNONYMS below -- the headers real Bangladeshi staff lists actually use,
 *      in English and Bangla. This is most sheets, and it costs nothing, is
 *      instant, and gives the same answer every time.
 *   2. whatever is left goes to the model, which is good at "Emp ID (old)" and
 *      at telling a designation column from a department one by its values.
 *
 * The order matters more than it looks. It means the feature still works with
 * the provider switched off: an unmapped header is shown to the owner to map by
 * hand rather than silently dropped, and the common sheet needs no model at all.
 * It also means the model is never asked a question that has a certain answer.
 */
import { normalizeHeader } from './spreadsheet.js';

/**
 * Header spellings seen in real staff lists, normalised ("Emp. Code" ->
 * "emp._code" -> matched here after punctuation is stripped). The template's
 * own keys match without being listed.
 */
const SYNONYMS: Record<string, string[]> = {
  employee_code: [
    'emp code',
    'emp id',
    'employee id',
    'employee no',
    'emp no',
    'staff id',
    'staff code',
    'id',
    'code',
    'কর্মী কোড',
    'আইডি',
  ],
  full_name_en: [
    'name',
    'full name',
    'employee name',
    'staff name',
    'name english',
    'english name',
    'name of employee',
  ],
  full_name_bn: ['নাম', 'বাংলা নাম', 'name bangla', 'bangla name', 'name bn'],
  gender: ['sex', 'm f', 'লিঙ্গ'],
  date_of_birth: [
    'dob',
    'birth date',
    'date of birth',
    'birthday',
    'জন্ম তারিখ',
  ],
  nid: ['nid no', 'national id', 'nid number', 'এনআইডি', 'জাতীয় পরিচয়পত্র'],
  tin: ['tin no', 'etin', 'e tin', 'tax id', 'টিআইএন'],
  phone: [
    'mobile',
    'mobile no',
    'phone no',
    'contact',
    'contact no',
    'cell',
    'মোবাইল',
    'ফোন',
  ],
  personal_email: ['email', 'e mail', 'mail', 'personal mail', 'ইমেইল'],
  join_date: [
    'joining',
    'joining date',
    'date of joining',
    'doj',
    'join',
    'start date',
    'যোগদানের তারিখ',
    'যোগদান',
  ],
  branch_code: ['branch', 'office', 'location', 'branch name', 'শাখা', 'অফিস'],
  department_code: [
    'dept',
    'department',
    'dept name',
    'section',
    'বিভাগ',
    'ডিপার্টমেন্ট',
  ],
  designation_code: [
    'designation',
    'title',
    'job title',
    'post',
    'position',
    'role',
    'পদবি',
    'পদ',
  ],
  grade_code: ['grade', 'level', 'band', 'class', 'গ্রেড'],
  line_manager_code: [
    'manager',
    'line manager',
    'reports to',
    'supervisor',
    'reporting manager',
  ],
  festival_group: ['festival', 'bonus group', 'festival bonus'],
  status: ['employment status', 'emp status', 'অবস্থা'],
  probation_end_date: ['probation end', 'probation till', 'confirmation date'],
};

/** "Emp. Code (old)" -> "emp code old": punctuation out, single spaces. */
export function canonicalHeader(header: string): string {
  return normalizeHeader(header)
    .replace(/[._/\\()[\]{}#:;,"'`*]+/g, ' ')
    .replace(/_+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * "নাম" and "Name" are each written over both English and Bangla names, so the
 * header alone cannot say which column it is - the values can. A column whose
 * values are mostly Bangla script is the Bangla name, whatever its heading, and
 * one whose values are mostly Latin is the English name. With no samples the
 * header's own language decides, as before.
 */
function nameColumn(fromHeader: string, samples: string[]): string {
  const values = samples.map((v) => v.trim()).filter((v) => v.length > 0);
  if (values.length === 0) return fromHeader;
  const bangla = values.filter((v) => /[\u0980-\u09FF]/.test(v)).length;
  return bangla * 2 > values.length ? 'full_name_bn' : 'full_name_en';
}

const BY_SYNONYM = new Map<string, string>();
for (const [key, spellings] of Object.entries(SYNONYMS))
  for (const s of spellings) BY_SYNONYM.set(canonicalHeader(s), key);

export interface HeaderMatch {
  /** sheet header (as uploaded) -> template column key */
  mapped: Record<string, string>;
  /** headers nothing certain could be said about */
  unmapped: string[];
  /** template columns no header was matched to */
  missing: string[];
}

/**
 * The certain part of the mapping. A template key is claimed once: if two
 * headers both look like the same column ("Name" and "Employee Name"), the
 * first wins and the second is left for the model or the owner, because
 * guessing which one the company means is exactly the kind of judgement this
 * pass must not make.
 */
export function matchHeaders(
  headers: string[],
  templateKeys: string[],
  samples: Record<string, string[]> = {},
): HeaderMatch {
  const keys = new Set(templateKeys);
  const mapped: Record<string, string> = {};
  const taken = new Set<string>();
  const unmapped: string[] = [];

  for (const header of headers) {
    const canonical = canonicalHeader(header);
    const asKey = canonical.replace(/ /g, '_');
    let target = keys.has(asKey) ? asKey : BY_SYNONYM.get(canonical);
    if (target === 'full_name_en' || target === 'full_name_bn')
      target = nameColumn(target, samples[header] ?? []);
    if (target && keys.has(target) && !taken.has(target)) {
      mapped[header] = target;
      taken.add(target);
    } else {
      unmapped.push(header);
    }
  }
  return {
    mapped,
    unmapped,
    missing: templateKeys.filter((k) => !taken.has(k)),
  };
}

/**
 * Keeps only what a model may decide: a real template column, not already
 * taken, for a header the sheet actually has. Everything else is dropped
 * rather than trusted -- a mapping is about to move a company's staff records,
 * and a hallucinated column name must not reach the import.
 */
export function validateMapping(
  proposed: Record<string, string>,
  headers: string[],
  templateKeys: string[],
  alreadyMapped: Record<string, string>,
): { accepted: Record<string, string>; rejected: string[] } {
  const keys = new Set(templateKeys);
  const known = new Set(headers);
  const taken = new Set(Object.values(alreadyMapped));
  const accepted: Record<string, string> = {};
  const rejected: string[] = [];

  for (const [header, target] of Object.entries(proposed ?? {})) {
    if (
      !known.has(header) || // a header the sheet does not have
      header in alreadyMapped || // already decided for certain
      !keys.has(target) || // not a column of the template
      taken.has(target) // two headers for one column
    ) {
      rejected.push(header);
      continue;
    }
    accepted[header] = target;
    taken.add(target);
  }
  return { accepted, rejected };
}

/**
 * A code for an org unit the sheet names but the system does not have yet:
 * "Sales & Marketing" -> "SALES-MARKETING". Codes must match /^[A-Z0-9-]{1,20}$/
 * (org DTOs), so anything else becomes a dash.
 *
 * Bangla names have no Latin letters to make a code from, so they fall back to
 * the prefix with a number ("HR-1"): a company whose departments are written in
 * Bangla still gets working codes, and the owner can rename them afterwards.
 */
export function codeFor(name: string, prefix: string, ordinal: number): string {
  const code = name
    .toUpperCase()
    .replace(/&/g, '-')
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 20)
    .replace(/-$/, '');
  return code.length > 0 ? code : `${prefix}-${ordinal}`;
}

/** Codes are unique per company, so a repeat gets a numbered suffix. */
export function uniqueCodes(
  names: string[],
  prefix: string,
  taken: Set<string> = new Set(),
): Array<{ name: string; code: string }> {
  const used = new Set(taken);
  return names.map((name, i) => {
    let code = codeFor(name, prefix, i + 1);
    if (used.has(code)) {
      // "SALES" taken -> "SALES-2"; keep inside 20 characters
      let n = 2;
      let next = `${code.slice(0, 17)}-${n}`;
      while (used.has(next)) next = `${code.slice(0, 17)}-${++n}`;
      code = next;
    }
    used.add(code);
    return { name, code };
  });
}

/**
 * Rewriting an uploaded sheet into the template's own format (W3 apply step).
 *
 * This is what lets onboarding reuse the existing import flow instead of
 * growing a second one: once the columns are named as the template names them
 * and org units are written as codes, the file is an ordinary migration
 * upload, and every row validation, dry run, commit, rollback and sign-off
 * built for migration applies to it unchanged.
 */
export interface RewriteOptions {
  /** sheet header -> template column key (the confirmed mapping) */
  mapping: Record<string, string>;
  /** org unit name as the sheet writes it -> the code in this system, per kind */
  codes: {
    branch: Record<string, string>;
    department: Record<string, string>;
    designation: Record<string, string>;
    grade: Record<string, string>;
  };
  /**
   * Code prefix for employees, used only when the sheet has no column mapped to
   * employee_code. Plenty of small companies keep no staff numbers at all, and
   * the template requires one, so onboarding numbers the rows: EMP-001, EMP-002.
   * Row order is the sheet's own, so re-uploading the same sheet produces the
   * same codes and the import's existing duplicate check does its job.
   */
  employeeCodePrefix?: string;
  /**
   * Write the Bangla name into the English name column as well, for a sheet
   * that holds only Bangla names. The template requires an English name and a
   * company that keeps none has no English name to give: the choice is between
   * refusing the file and carrying the name it does have. Carrying it is not a
   * guess - it is the person's name, in the script their employer writes it in.
   */
  fillEnglishNameFromBangla?: boolean;
}

const ORG_COLUMN = {
  branch_code: 'branch',
  department_code: 'department',
  designation_code: 'designation',
  grade_code: 'grade',
} as const;

/** CSV in the employees template's column order, ready for POST /imports. */
export function rewriteAsTemplateCsv(
  rows: Array<{ cells: Record<string, string> }>,
  templateKeys: string[],
  options: RewriteOptions,
): string {
  const byKey: Record<string, string> = {};
  for (const [header, key] of Object.entries(options.mapping))
    byKey[key] = header;

  const cell = (v: string) =>
    /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;

  const banglaNameHeader =
    options.fillEnglishNameFromBangla && !byKey['full_name_en']
      ? byKey['full_name_bn']
      : undefined;

  const generated =
    !byKey['employee_code'] && options.employeeCodePrefix
      ? options.employeeCodePrefix
      : null;

  const lines = [templateKeys.join(',')];
  for (const [index, row] of rows.entries()) {
    lines.push(
      templateKeys
        .map((key) => {
          const header = byKey[key];
          if (!header && key === 'employee_code' && generated)
            return `${generated}-${String(index + 1).padStart(3, '0')}`;
          if (!header && key === 'full_name_en' && banglaNameHeader)
            return cell((row.cells[banglaNameHeader] ?? '').trim());
          const raw = header ? (row.cells[header] ?? '').trim() : '';
          const kind = ORG_COLUMN[key as keyof typeof ORG_COLUMN];
          // an org column holds a name in the sheet and must hold a code here
          const value = kind ? (options.codes[kind][raw] ?? raw) : raw;
          return cell(value);
        })
        .join(','),
    );
  }
  return lines.join('\r\n') + '\r\n';
}
