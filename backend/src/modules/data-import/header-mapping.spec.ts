/**
 * The deterministic half of onboarding from any Excel (W3). What this pass
 * gets right is what the model is never asked about, so the cases below are
 * the headers real staff lists use.
 */
import { describe, expect, it } from 'vitest';
import {
  canonicalHeader,
  codeFor,
  matchHeaders,
  rewriteAsTemplateCsv,
  uniqueCodes,
  validateMapping,
} from './header-mapping.js';
import { templateOf } from './templates.js';

const KEYS = templateOf('employees')!.columns.map((c) => c.key);
const map = (headers: string[]) => matchHeaders(headers, KEYS);

describe('canonicalHeader', () => {
  it('strips punctuation and collapses space', () => {
    expect(canonicalHeader('  Emp. Code  (old) ')).toBe('emp code old');
    expect(canonicalHeader('Date_of_Birth')).toBe('date of birth');
    expect(canonicalHeader('E-Mail')).toBe('e mail');
  });
});

describe('matchHeaders', () => {
  it('matches the template’s own keys', () => {
    const r = map(['employee_code', 'full_name_en', 'join_date']);
    expect(r.mapped).toEqual({
      employee_code: 'employee_code',
      full_name_en: 'full_name_en',
      join_date: 'join_date',
    });
    expect(r.unmapped).toEqual([]);
  });

  /** The plan's own example of a messy sheet. */
  it('matches the messy headers the plan names', () => {
    const r = map(['নাম', 'Dept', 'Joining']);
    expect(r.mapped).toEqual({
      'নাম': 'full_name_bn',
      Dept: 'department_code',
      Joining: 'join_date',
    });
    expect(r.unmapped).toEqual([]);
  });

  it('matches a whole realistic sheet with no model at all', () => {
    const r = map([
      'Emp ID',
      'Employee Name',
      'Designation',
      'Dept',
      'Branch',
      'Grade',
      'Joining Date',
      'Mobile No',
      'NID No',
      'DOB',
    ]);
    expect(r.mapped).toEqual({
      'Emp ID': 'employee_code',
      'Employee Name': 'full_name_en',
      Designation: 'designation_code',
      Dept: 'department_code',
      Branch: 'branch_code',
      Grade: 'grade_code',
      'Joining Date': 'join_date',
      'Mobile No': 'phone',
      'NID No': 'nid',
      DOB: 'date_of_birth',
    });
    expect(r.unmapped).toEqual([]);
    expect(r.missing).not.toContain('employee_code');
  });

  /**
   * Two headers for one column is a judgement, not a match. Guessing which one
   * the company means is what the model and the owner are for.
   */
  it('claims a column once and leaves the second header undecided', () => {
    const r = map(['Name', 'Employee Name']);
    expect(r.mapped).toEqual({ Name: 'full_name_en' });
    expect(r.unmapped).toEqual(['Employee Name']);
  });

  it('leaves a header it cannot be sure about alone', () => {
    const r = map(['Emp ID', 'Blood Group', 'Remarks']);
    expect(r.mapped).toEqual({ 'Emp ID': 'employee_code' });
    expect(r.unmapped).toEqual(['Blood Group', 'Remarks']);
  });

  it('reports which template columns nothing was matched to', () => {
    const r = map(['Emp ID', 'Name']);
    expect(r.missing).toContain('join_date');
    expect(r.missing).toContain('department_code');
    expect(r.missing).not.toContain('employee_code');
  });

  it('is unaffected by case, spacing and punctuation', () => {
    expect(map(['  DEPT.  ']).mapped).toEqual({ '  DEPT.  ': 'department_code' });
  });
});

describe('validateMapping', () => {
  const headers = ['Emp ID', 'Section', 'Post', 'Remarks'];
  const already = { 'Emp ID': 'employee_code' };

  it('accepts a sound proposal', () => {
    const r = validateMapping(
      { Section: 'department_code', Post: 'designation_code' },
      headers,
      KEYS,
      already,
    );
    expect(r.accepted).toEqual({
      Section: 'department_code',
      Post: 'designation_code',
    });
    expect(r.rejected).toEqual([]);
  });

  /** A hallucinated column must not reach an import that moves staff records. */
  it('rejects a column the template does not have', () => {
    const r = validateMapping(
      { Section: 'blood_group' },
      headers,
      KEYS,
      already,
    );
    expect(r.accepted).toEqual({});
    expect(r.rejected).toEqual(['Section']);
  });

  it('rejects a header the sheet does not have', () => {
    const r = validateMapping(
      { 'Invented Column': 'gender' },
      headers,
      KEYS,
      already,
    );
    expect(r.rejected).toEqual(['Invented Column']);
  });

  it('refuses to overturn what the certain pass already decided', () => {
    const r = validateMapping({ 'Emp ID': 'nid' }, headers, KEYS, already);
    expect(r.accepted).toEqual({});
    expect(r.rejected).toEqual(['Emp ID']);
  });

  it('refuses two headers for the same column', () => {
    const r = validateMapping(
      { Section: 'department_code', Post: 'department_code' },
      headers,
      KEYS,
      already,
    );
    expect(Object.keys(r.accepted)).toEqual(['Section']);
    expect(r.rejected).toEqual(['Post']);
  });

  it('survives a model returning nothing useful', () => {
    expect(
      validateMapping(
        undefined as unknown as Record<string, string>,
        headers,
        KEYS,
        already,
      ),
    ).toEqual({ accepted: {}, rejected: [] });
  });
});

describe('codeFor', () => {
  it('makes a code from a name', () => {
    expect(codeFor('Sales', 'DEP', 1)).toBe('SALES');
    expect(codeFor('Sales & Marketing', 'DEP', 1)).toBe('SALES-MARKETING');
    expect(codeFor('Human Resources', 'DEP', 1)).toBe('HUMAN-RESOURCES');
  });

  it('keeps inside the 20 characters org codes allow', () => {
    const code = codeFor(
      'Research Development and Quality Assurance',
      'DEP',
      1,
    );
    expect(code.length).toBeLessThanOrEqual(20);
    expect(code).toMatch(/^[A-Z0-9-]{1,20}$/);
  });

  /** A Bangla name has no Latin letters to build a code from. */
  it('falls back to a numbered code for a name with no Latin letters', () => {
    expect(codeFor('বিক্রয়', 'DEP', 3)).toBe('DEP-3');
    expect(codeFor('বিক্রয়', 'DEP', 3)).toMatch(/^[A-Z0-9-]{1,20}$/);
  });
});

describe('uniqueCodes', () => {
  it('numbers a repeat rather than colliding', () => {
    expect(uniqueCodes(['Sales', 'Sales Dhaka', 'Sales'], 'DEP')).toEqual([
      { name: 'Sales', code: 'SALES' },
      { name: 'Sales Dhaka', code: 'SALES-DHAKA' },
      { name: 'Sales', code: 'SALES-2' },
    ]);
  });

  it('avoids codes the company already uses', () => {
    expect(uniqueCodes(['Sales'], 'DEP', new Set(['SALES']))).toEqual([
      { name: 'Sales', code: 'SALES-2' },
    ]);
  });

  it('every code it makes is a valid org code', () => {
    const names = ['Sales', 'বিক্রয়', 'R&D', 'Quality Assurance Department 2'];
    for (const { code } of uniqueCodes(names, 'DEP'))
      expect(code).toMatch(/^[A-Z0-9-]{1,20}$/);
  });
});

describe('rewriteAsTemplateCsv', () => {
  const rows = [
    {
      cells: {
        'Emp ID': 'MF-001',
        'Employee Name': 'Mahmudul Hasan',
        Dept: 'Sales',
        Designation: 'Executive',
        Branch: 'Dhaka',
        Grade: 'G1',
        Joining: '2025-01-01',
        Remarks: 'ignore me',
      },
    },
  ];
  const options = {
    mapping: {
      'Emp ID': 'employee_code',
      'Employee Name': 'full_name_en',
      Dept: 'department_code',
      Designation: 'designation_code',
      Branch: 'branch_code',
      Grade: 'grade_code',
      Joining: 'join_date',
    },
    codes: {
      branch: { Dhaka: 'DHAKA' },
      department: { Sales: 'SALES' },
      designation: { Executive: 'EXECUTIVE' },
      grade: { G1: 'G1' },
    },
  };

  it('writes the template’s header row, in the template’s order', () => {
    const csv = rewriteAsTemplateCsv(rows, KEYS, options);
    expect(csv.split('\r\n')[0]).toBe(KEYS.join(','));
  });

  /** The point of the rewrite: names in, codes out. */
  it('turns org unit names into the codes this system uses', () => {
    const csv = rewriteAsTemplateCsv(rows, KEYS, options);
    const line = csv.split('\r\n')[1].split(',');
    const at = (key: string) => line[KEYS.indexOf(key)];
    expect(at('department_code')).toBe('SALES');
    expect(at('branch_code')).toBe('DHAKA');
    expect(at('designation_code')).toBe('EXECUTIVE');
    expect(at('employee_code')).toBe('MF-001');
    expect(at('join_date')).toBe('2025-01-01');
  });

  it('leaves unmapped template columns empty and drops unmapped sheet columns', () => {
    const csv = rewriteAsTemplateCsv(rows, KEYS, options);
    expect(csv).not.toContain('ignore me');
    const line = csv.split('\r\n')[1].split(',');
    expect(line[KEYS.indexOf('nid')]).toBe('');
  });

  /** A name with a comma in it must not become two columns. */
  it('quotes a value that would otherwise break the row', () => {
    const csv = rewriteAsTemplateCsv(
      [{ cells: { 'Employee Name': 'Hasan, Mahmudul' } }],
      KEYS,
      { mapping: { 'Employee Name': 'full_name_en' }, codes: options.codes },
    );
    expect(csv).toContain('"Hasan, Mahmudul"');
    expect(csv.split('\r\n')[1].split(',').length).toBe(KEYS.length + 1);
  });

  it('passes an org name through unchanged when it already has a code', () => {
    const csv = rewriteAsTemplateCsv(
      [{ cells: { Dept: 'SALES-DHK' } }],
      KEYS,
      { mapping: { Dept: 'department_code' }, codes: options.codes },
    );
    expect(csv.split('\r\n')[1].split(',')[KEYS.indexOf('department_code')]).toBe(
      'SALES-DHK',
    );
  });
});

describe('numbering rows when the sheet has no staff numbers', () => {
  const keys = ['employee_code', 'full_name_en', 'join_date'];
  const rows = [
    { cells: { নাম: 'Rafi', Joining: '2025-01-01' } },
    { cells: { নাম: 'Farzana', Joining: '2025-02-01' } },
  ];
  const codes = { branch: {}, department: {}, designation: {}, grade: {} };
  const mapping = { নাম: 'full_name_en', Joining: 'join_date' };

  it('numbers the rows in sheet order', () => {
    const csv = rewriteAsTemplateCsv(rows, keys, {
      mapping,
      codes,
      employeeCodePrefix: 'EMP',
    });
    expect(csv.split('\r\n')[1]).toBe('EMP-001,Rafi,2025-01-01');
    expect(csv.split('\r\n')[2]).toBe('EMP-002,Farzana,2025-02-01');
  });

  it('leaves the column empty when no prefix is given', () => {
    const csv = rewriteAsTemplateCsv(rows, keys, { mapping, codes });
    expect(csv.split('\r\n')[1]).toBe(',Rafi,2025-01-01');
  });

  it('never overwrites a code the sheet already has', () => {
    const csv = rewriteAsTemplateCsv(
      [{ cells: { 'Emp ID': 'MF-7', নাম: 'Rafi', Joining: '2025-01-01' } }],
      keys,
      {
        mapping: { ...mapping, 'Emp ID': 'employee_code' },
        codes,
        employeeCodePrefix: 'EMP',
      },
    );
    expect(csv.split('\r\n')[1]).toBe('MF-7,Rafi,2025-01-01');
  });
});

describe('a name column, read from its values', () => {
  const keys = ['full_name_en', 'full_name_bn', 'join_date'];

  it('puts Bangla names under নাম in the Bangla column', () => {
    const m = matchHeaders(['নাম'], keys, {
      নাম: ['মাহমুদুল হাসান রাফি', 'ফারজানা আক্তার'],
    });
    expect(m.mapped).toEqual({ নাম: 'full_name_bn' });
  });

  it('puts English names under নাম in the English column', () => {
    const m = matchHeaders(['নাম'], keys, {
      নাম: ['Mahmudul Hasan Rafi', 'Farzana Akter'],
    });
    expect(m.mapped).toEqual({ নাম: 'full_name_en' });
  });

  it('puts Bangla names under "Name" in the Bangla column', () => {
    const m = matchHeaders(['Name'], keys, {
      Name: ['মাহমুদুল হাসান রাফি', 'ফারজানা আক্তার'],
    });
    expect(m.mapped).toEqual({ Name: 'full_name_bn' });
  });

  it('keeps both when the sheet has both', () => {
    const m = matchHeaders(['নাম', 'Name (English)'], keys, {
      নাম: ['ফারজানা আক্তার'],
      'Name (English)': ['Farzana Akter'],
    });
    expect(m.mapped).toEqual({
      নাম: 'full_name_bn',
      'Name (English)': 'full_name_en',
    });
  });

  it('falls back to the header language with no samples', () => {
    expect(matchHeaders(['নাম'], keys).mapped).toEqual({
      নাম: 'full_name_bn',
    });
    expect(matchHeaders(['Full Name'], keys).mapped).toEqual({
      'Full Name': 'full_name_en',
    });
  });
});
