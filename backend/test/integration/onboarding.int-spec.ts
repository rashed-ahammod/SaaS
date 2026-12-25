/**
 * Onboarding from a company's own spreadsheet (reshape plan W3).
 *
 * Acceptance, from the plan: "a 30-row sheet with non-standard headers (e.g.
 * 'নাম', 'Dept', 'Joining') becomes a working company with employees in under
 * five minutes, with no manual mapping in the happy path."
 *
 * So the sheet here is the plan's own example, grown to something a real
 * Rangpur garment unit would send: Bangla and English headings mixed, Bangla
 * names, no staff numbers at all, department and branch written as names. The
 * test asserts the owner never has to map a column by hand, and that the rows
 * arrive as employees through the ordinary import flow - dry run, commit - so
 * onboarding buys a mapping and nothing else.
 *
 * Everything runs on the fake provider, so these tests are offline and
 * deterministic. What the real model adds is measured by the release gate
 * (test/ai-eval/onboarding-mapping.yaml), not here.
 */
import ExcelJS from 'exceljs';
import type { INestApplication } from '@nestjs/common';
import { ManualClock } from '../../src/platform/clock.js';
import { startApp } from './api-client.js';
import { apiFor, clientWithToken, type Api } from './api-client.js';
import { createTenant, appDb, type TestTenant } from './helpers.js';

/**
 * Sign-up is off unless this server was given invite codes, so the test gives
 * this one a code before the app reads its configuration.
 */
process.env.SIGNUP_INVITE_CODES = 'padma-pilot-2026,second-code';

const db = appDb();
const clock = new ManualClock(new Date('2026-10-01T10:00:00+06:00'));
const CUT_OVER = '2026-10-01';

let app: INestApplication;
let tenant: TestTenant;
let owner: Api;
let companyId: string;
/** Sign-up needs no token; the public routes ignore the header. */
let publicApi: Api;

/** Realistic staff of a Rangpur knitwear unit: Bangla names, no staff numbers. */
const STAFF = [
  ['মাহমুদুল হাসান রাফি', 'Production', 'Rangpur Unit', 'Operator', 'G1'],
  ['ফারজানা আক্তার', 'Human Resources', 'Head Office', 'Officer', 'G3'],
  ['সুজিত কুমার দাস', 'Finance & Accounts', 'Head Office', 'Accountant', 'G3'],
  ['তানভীর হোসেন', 'Sales', 'Head Office', 'Executive', 'G2'],
  ['সুমাইয়া ইসলাম', 'Finance & Accounts', 'Head Office', 'Officer', 'G2'],
  ['আনোয়ার হোসেন', 'Production', 'Rangpur Unit', 'Supervisor', 'G3'],
  ['নাজমুল হক', 'Production', 'Rangpur Unit', 'Operator', 'G1'],
  ['রুবিনা খাতুন', 'Production', 'Rangpur Unit', 'Operator', 'G1'],
  ['শাহিদা বেগম', 'Production', 'Rangpur Unit', 'Helper', 'G1'],
  ['মনিরুল ইসলাম', 'Maintenance', 'Rangpur Unit', 'Technician', 'G2'],
];

/** 30 rows: the ten people above, three units' worth of intake. */
function staffRows(): string[][] {
  const rows: string[][] = [];
  for (let i = 0; i < 30; i++) {
    const [name, dept, branch, title, grade] = STAFF[i % STAFF.length]!;
    const n = Math.floor(i / STAFF.length) + 1;
    rows.push([
      n === 1 ? name! : `${name} ${n}`,
      dept!,
      branch!,
      title!,
      grade!,
      `2025-0${(i % 9) + 1}-1${i % 9}`,
      `017${String(11000000 + i)}`,
    ]);
  }
  return rows;
}

/** The sheet as the company would send it: an .xlsx with its own headings. */
async function theirSheet(): Promise<{ content: Buffer; name: string }> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Staff List');
  ws.addRow(['নাম', 'Dept', 'Branch', 'পদবি', 'Grade', 'Joining', 'মোবাইল']);
  for (const row of staffRows()) ws.addRow(row);
  return {
    content: Buffer.from(await wb.xlsx.writeBuffer()),
    name: 'staff-list.xlsx',
  };
}

beforeAll(async () => {
  app = await startApp({ clock });
  tenant = await createTenant(db, 'onboard');
  owner = await apiFor(app, tenant);
  publicApi = clientWithToken(app, 'no-token');
  companyId = (
    await owner
      .post('/companies', {
        legalName: 'Rangpur Knitwear Ltd',
        employeeCodePrefix: 'RKL',
      })
      .expect(201)
  ).body.id;
  await owner
    .put('/ai/settings', { enabled: true, onboardingEnabled: true })
    .expect(200);
}, 120_000);

afterAll(async () => {
  await app?.close();
  await db.close();
});

describe('signing up with an invite code', () => {
  const workspace = () => `su-${Math.random().toString(36).slice(2, 10)}`;
  const body = (over: Record<string, unknown> = {}) => ({
    inviteCode: 'padma-pilot-2026',
    workspace: workspace(),
    companyName: 'Jamuna Textiles Ltd',
    email: `owner@${Math.random().toString(36).slice(2, 8)}.test`,
    password: 'Jamuna-Pass-2026',
    ...over,
  });

  it('says whether this server offers sign-up at all', async () => {
    const seen = (await publicApi.get('/auth/sign-up').expect(200)).body;
    expect(seen).toEqual({ open: true });
  });

  it('opens a workspace and signs the owner straight in', async () => {
    const dto = body();
    const signed = (await publicApi.post('/auth/sign-up', dto).expect(201))
      .body;
    expect(signed.accessToken).toEqual(expect.any(String));

    // the new owner can do the things a first user must be able to do
    const newOwner = clientWithToken(app, signed.accessToken);
    const me = (await newOwner.get('/auth/me').expect(200)).body;
    expect(me.email).toBe(dto.email);
    // the roles tenant-bootstrap gives a first user, nothing more
    expect(me.permissions).toEqual(
      expect.arrayContaining(['data.import', 'org.structure.manage']),
    );
    await newOwner
      .post('/companies', {
        legalName: dto.companyName,
        employeeCodePrefix: 'JTL',
      })
      .expect(201);
  }, 60_000);

  it('refuses a wrong invite code', async () => {
    await publicApi
      .post('/auth/sign-up', body({ inviteCode: 'padma-pilot-2027' }))
      .expect(400);
  });

  it('accepts any of the codes this server was given', async () => {
    await publicApi
      .post('/auth/sign-up', body({ inviteCode: 'second-code' }))
      .expect(201);
  }, 60_000);

  it('refuses a workspace name already taken', async () => {
    const taken = workspace();
    await publicApi
      .post('/auth/sign-up', body({ workspace: taken }))
      .expect(201);
    await publicApi
      .post('/auth/sign-up', body({ workspace: taken }))
      .expect(409);
  }, 60_000);

  it('refuses a workspace name the login screen could not accept', async () => {
    await publicApi
      .post('/auth/sign-up', body({ workspace: 'a b' }))
      .expect(400);
    await publicApi
      .post('/auth/sign-up', body({ workspace: 'ab' }))
      .expect(400);
  });

  it('refuses a password too short to be one', async () => {
    await publicApi
      .post('/auth/sign-up', body({ password: 'short' }))
      .expect(400);
  });
});

describe('reading their sheet', () => {
  let proposal: {
    mapping: Record<string, string>;
    unmapped: string[];
    missingRequired: string[];
    headings: Record<string, string>;
    numberedRows: boolean;
    banglaNameOnly: boolean;
    rows: number;
    newOrgUnits: Record<string, string[]>;
    modelUsed: boolean;
  };

  beforeAll(async () => {
    proposal = (
      await owner
        .upload('/ai/onboarding/map', {}, await theirSheet())
        .expect(200)
    ).body;
  }, 60_000);

  it('places every column, so the owner maps nothing by hand', () => {
    expect(proposal.unmapped).toEqual([]);
    expect(proposal.missingRequired).toEqual([]);
    expect(proposal.rows).toBe(30);
  });

  it('reads নাম as the Bangla name, because the values are Bangla', () => {
    expect(proposal.mapping['নাম']).toBe('full_name_bn');
  });

  it('places the mixed-language headings', () => {
    // the reader normalizes a heading before anything matches it
    expect(proposal.mapping).toMatchObject({
      dept: 'department_code',
      branch: 'branch_code',
      পদবি: 'designation_code',
      grade: 'grade_code',
      joining: 'join_date',
      মোবাইল: 'phone',
    });
  });

  it('keeps the company its own spelling, for the review screen', () => {
    expect(proposal.headings['joining']).toBe('Joining');
    expect(proposal.headings['dept']).toBe('Dept');
  });

  it('carries the Bangla name into the English column, not a blank', () => {
    expect(proposal.banglaNameOnly).toBe(true);
    expect(proposal.missingRequired).not.toContain('full_name_en');
  });

  it('says it will number the rows, because the sheet has no staff numbers', () => {
    expect(proposal.numberedRows).toBe(true);
  });

  it('names the org units the sheet asks for', () => {
    expect(proposal.newOrgUnits.departments).toContain('Production');
    expect(proposal.newOrgUnits.departments).toContain('Finance & Accounts');
    expect(proposal.newOrgUnits.branches).toEqual(
      expect.arrayContaining(['Rangpur Unit', 'Head Office']),
    );
    expect(proposal.newOrgUnits.grades).toEqual(
      expect.arrayContaining(['G1', 'G2', 'G3']),
    );
  });
});

describe('from the sheet to employees', () => {
  let batchId: string;
  let applied: {
    created: number;
    reused: number;
    numberedRows: boolean;
    banglaNameOnly: boolean;
    orgUnits: Array<{ kind: string; name: string; code: string }>;
    batch: {
      id: string;
      counts: { total: number; valid: number; errors: number };
    };
  };

  beforeAll(async () => {
    const file = await theirSheet();
    const mapping = (
      await owner.upload('/ai/onboarding/map', {}, file).expect(200)
    ).body.mapping;
    applied = (
      await owner
        .upload(
          `/companies/${companyId}/onboarding/apply`,
          { mapping: JSON.stringify(mapping), cutOverDate: CUT_OVER },
          file,
        )
        .expect(201)
    ).body;
    batchId = applied.batch.id;
  }, 120_000);

  it('creates the org units the sheet named', () => {
    expect(applied.created).toBeGreaterThan(0);
    expect(applied.reused).toBe(0);
    const departments = applied.orgUnits
      .filter((u) => u.kind === 'department')
      .map((u) => u.name);
    expect(departments).toContain('Production');
  });

  it('hands the rows to the ordinary import flow with no errors', () => {
    expect(applied.batch.counts.total).toBe(30);
    expect(applied.batch.counts.valid).toBe(30);
    expect(applied.batch.counts.errors).toBe(0);
  });

  it('dry-runs and commits like any other migration', async () => {
    const dry = (await owner.get(`/imports/${batchId}/dry-run`).expect(200))
      .body;
    expect(dry.errors).toEqual([]);
    expect(dry.willCreate).toBe(30);
    expect(dry.canCommit).toBe(true);
    await owner.post(`/imports/${batchId}/commit`).expect(200);

    const list = (
      await owner
        .get(`/employees?companyId=${companyId}&pageSize=100`)
        .expect(200)
    ).body;
    expect(list.total).toBe(30);
  }, 120_000);

  it('numbered the rows it had no numbers for', async () => {
    const list = (
      await owner
        .get(`/employees?companyId=${companyId}&pageSize=100`)
        .expect(200)
    ).body;
    const codes = list.items.map(
      (e: { employeeCode: string }) => e.employeeCode,
    );
    expect(codes).toContain('EMP-001');
    expect(new Set(codes).size).toBe(30);
  });

  it('reuses the org units when the same sheet is uploaded again', async () => {
    const file = await theirSheet();
    const mapping = (
      await owner.upload('/ai/onboarding/map', {}, file).expect(200)
    ).body.mapping;
    const again = (
      await owner
        .upload(
          `/companies/${companyId}/onboarding/apply`,
          { mapping: JSON.stringify(mapping), cutOverDate: CUT_OVER },
          file,
        )
        .expect(201)
    ).body;
    expect(again.created).toBe(0);
    expect(again.reused).toBeGreaterThan(0);
  }, 120_000);
});

describe('what it refuses', () => {
  it('rejects a sheet with no joining date, rather than invent one', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Staff');
    ws.addRow(['নাম', 'Dept', 'Branch', 'পদবি', 'Grade']);
    ws.addRow(['রুবিনা খাতুন', 'Production', 'Rangpur Unit', 'Helper', 'G1']);
    const file = {
      content: Buffer.from(await wb.xlsx.writeBuffer()),
      name: 'thin.xlsx',
    };

    const proposal = (
      await owner.upload('/ai/onboarding/map', {}, file).expect(200)
    ).body;
    expect(proposal.missingRequired).toContain('join_date');

    const body = (
      await owner
        .upload(
          `/companies/${companyId}/onboarding/apply`,
          {
            mapping: JSON.stringify(proposal.mapping),
            cutOverDate: CUT_OVER,
          },
          file,
        )
        .expect(400)
    ).body;
    expect(JSON.stringify(body)).toContain('join_date');
  }, 60_000);

  it('refuses a mapping the sheet does not support', async () => {
    const file = await theirSheet();
    await owner
      .upload(
        `/companies/${companyId}/onboarding/apply`,
        {
          mapping: JSON.stringify({ 'No Such Column': 'full_name_en' }),
          cutOverDate: CUT_OVER,
        },
        file,
      )
      .expect(400);
  }, 60_000);
});
