/**
 * Onboarding apply (reshape plan W3): turn a company's own staff spreadsheet
 * into employees, having had the column mapping confirmed by its owner.
 *
 *   apply(companyId, file, dto)
 *     1. create the branches, departments, designations and grades the sheet
 *        names and this company does not have yet, through the org services
 *     2. rewrite the sheet into the employees template, org names as codes
 *     3. hand it to the ordinary import flow (DataImportService.upload)
 *
 * Step 3 is the whole design. Onboarding does not import anything itself: it
 * produces a template file and gives it to the migration flow that already
 * exists, so every row validation, dry run, one-transaction commit, rollback
 * and sign-off built for migration applies to it unchanged, and a row that
 * fails fails the same way with the same message on the same screen. The owner
 * continues at GET /imports/:batchId/dry-run and POST /imports/:batchId/commit.
 *
 * An org unit the sheet names is matched to an existing one BY NAME before a
 * new one is made, so uploading a corrected sheet does not leave a company
 * with two departments called Sales.
 */
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { AccessService } from '../identity/access/access.service.js';
import { BranchesService } from '../org/branches.service.js';
import { DepartmentsService } from '../org/departments.service.js';
import { DesignationsService } from '../org/designations.service.js';
import { GradesService } from '../org/grades.service.js';
import { OrgLookupService } from '../org/org-lookup.service.js';
import { DatabaseService } from '../../platform/db/database.service.js';
import { MSG } from '../../platform/i18n/messages.js';
import { DataImportService } from './data-import.service.js';
import type { ApplyOnboardingDto } from './dto/onboarding.dto.js';
import {
  rewriteAsTemplateCsv,
  uniqueCodes,
  validateMapping,
} from './header-mapping.js';
import { readSheet } from './spreadsheet.js';
import { templateOf } from './templates.js';

type Kind = 'branch' | 'department' | 'designation' | 'grade';

export interface CreatedUnit {
  kind: Kind;
  name: string;
  code: string;
  created: boolean;
}

@Injectable()
export class OnboardingService {
  private readonly logger = new Logger('Onboarding');

  constructor(
    private readonly db: DatabaseService,
    private readonly access: AccessService,
    private readonly org: OrgLookupService,
    private readonly branches: BranchesService,
    private readonly departments: DepartmentsService,
    private readonly designations: DesignationsService,
    private readonly grades: GradesService,
    private readonly imports: DataImportService,
  ) {}

  async apply(
    companyId: string,
    file: Express.Multer.File | undefined,
    dto: ApplyOnboardingDto,
  ) {
    await this.org.assertCompanyExists(companyId);
    this.access.assert('data.import', { companyId });
    this.access.assert('org.structure.manage', { companyId });
    if (!file)
      throw new BadRequestException({
        message: MSG.IMPORT_FILE_INVALID,
        details: { problems: ['Attach the file as form field "file"'] },
      });

    const template = templateOf('employees')!;
    const keys = template.columns.map((c) => c.key);

    const sheet = await readSheet(file.buffer, file.originalname);
    if (sheet.rows.length === 0)
      throw new BadRequestException({
        message: MSG.IMPORT_FILE_INVALID,
        details: { problems: ['The file has no data rows'] },
      });

    /**
     * The mapping arrives from the client, so it is checked here too, against
     * this sheet and this template. The confirm screen cannot be trusted to
     * have sent back what it was shown.
     */
    const checked = validateMapping(dto.mapping, sheet.headers, keys, {});
    if (checked.rejected.length)
      throw new BadRequestException({
        message: MSG.IMPORT_FILE_INVALID,
        details: {
          problems: checked.rejected.map(
            (h) => `Column "${h}" cannot be mapped to that template column`,
          ),
        },
      });
    const mapping = checked.accepted;
    /**
     * employee_code is required by the template but often absent from a real
     * staff list, so onboarding numbers the rows instead of refusing the file,
     * and a sheet of Bangla names carries that name into both name columns.
     * Everything else required must come from the sheet: a join date or a
     * department this system invented would be a lie about the company.
     */
    const placed = new Set(Object.values(mapping));
    const numberRows = !placed.has('employee_code');
    /** Only Bangla names: the Bangla name goes in both name columns. */
    const banglaNameOnly =
      placed.has('full_name_bn') && !placed.has('full_name_en');
    const excused = new Set<string>();
    if (numberRows) excused.add('employee_code');
    if (banglaNameOnly) excused.add('full_name_en');
    const missingRequired = template.columns
      .filter((c) => c.required && !placed.has(c.key))
      .filter((c) => !excused.has(c.key))
      .map((c) => c.key);
    if (missingRequired.length)
      throw new BadRequestException({
        message: MSG.IMPORT_FILE_INVALID,
        details: {
          problems: [
            `These columns are required and nothing is mapped to them: ${missingRequired.join(', ')}`,
          ],
        },
      });

    // 1. the org units the sheet names
    const units = await this.ensureOrgUnits(companyId, sheet, mapping);
    const codes = {
      branch: codeIndex(units, 'branch'),
      department: codeIndex(units, 'department'),
      designation: codeIndex(units, 'designation'),
      grade: codeIndex(units, 'grade'),
    };

    // 2. the same rows, written as the template
    const csv = rewriteAsTemplateCsv(sheet.rows, keys, {
      mapping,
      codes,
      employeeCodePrefix: numberRows ? 'EMP' : undefined,
      fillEnglishNameFromBangla: banglaNameOnly,
    });

    // 3. the ordinary import flow takes it from here
    const batch = await this.imports.upload(
      companyId,
      {
        ...file,
        originalname: `onboarding-${file.originalname.replace(/\.(xlsx|csv)$/i, '')}.csv`,
        buffer: Buffer.from(csv, 'utf8'),
        size: Buffer.byteLength(csv, 'utf8'),
      },
      { entity: 'employees', cutOverDate: dto.cutOverDate },
    );

    return {
      numberedRows: numberRows,
      banglaNameOnly,
      orgUnits: units,
      created: units.filter((u) => u.created).length,
      reused: units.filter((u) => !u.created).length,
      batch,
    };
  }

  /**
   * Matches each name the sheet uses to an org unit of this company, creating
   * the ones that do not exist. Matching is by name, case and spacing ignored:
   * a company that uploads a corrected sheet should not end up with "Sales"
   * twice.
   */
  private async ensureOrgUnits(
    companyId: string,
    sheet: Awaited<ReturnType<typeof readSheet>>,
    mapping: Record<string, string>,
  ): Promise<CreatedUnit[]> {
    const headerOf = (key: string) =>
      Object.entries(mapping).find(([, k]) => k === key)?.[0];
    const namesIn = (key: string): string[] => {
      const header = headerOf(key);
      if (!header) return [];
      const out: string[] = [];
      for (const row of sheet.rows) {
        const value = (row.cells[header] ?? '').trim();
        if (value && !out.some((v) => same(v, value))) out.push(value);
      }
      return out;
    };

    const existing = await this.existingUnits(companyId);
    const out: CreatedUnit[] = [];

    const plan: Array<{ kind: Kind; prefix: string; names: string[] }> = [
      { kind: 'branch', prefix: 'BR', names: namesIn('branch_code') },
      { kind: 'department', prefix: 'DEP', names: namesIn('department_code') },
      {
        kind: 'designation',
        prefix: 'DSG',
        names: namesIn('designation_code'),
      },
      { kind: 'grade', prefix: 'GR', names: namesIn('grade_code') },
    ];

    for (const { kind, prefix, names } of plan) {
      const have = existing[kind];
      const known = names.filter((n) =>
        have.some((e) => same(e.name, n) || same(e.code, n)),
      );
      for (const name of known) {
        const match = have.find(
          (e) => same(e.name, name) || same(e.code, name),
        )!;
        out.push({ kind, name, code: match.code, created: false });
      }
      const toCreate = names.filter((n) => !known.includes(n));
      const taken = new Set(have.map((e) => e.code.toUpperCase()));
      for (const { name, code } of uniqueCodes(toCreate, prefix, taken)) {
        await this.createUnit(companyId, kind, name, code);
        taken.add(code);
        out.push({ kind, name, code, created: true });
      }
    }
    this.logger.log(
      `Onboarding org units for ${companyId}: ${out.filter((u) => u.created).length} created, ${out.filter((u) => !u.created).length} reused`,
    );
    return out;
  }

  private async createUnit(
    companyId: string,
    kind: Kind,
    name: string,
    code: string,
  ): Promise<void> {
    switch (kind) {
      case 'branch':
        await this.branches.createBranch(companyId, { code, name });
        return;
      case 'department':
        await this.departments.createDepartment(companyId, { code, name });
        return;
      case 'designation':
        await this.designations.createDesignation(companyId, {
          code,
          nameEn: name,
        });
        return;
      case 'grade':
        await this.grades.createGrade(companyId, { code, name });
        return;
    }
  }

  private async existingUnits(companyId: string) {
    const tx = this.db.tx;
    const read = async (
      table: 'branches' | 'departments' | 'designations' | 'grades',
      nameColumn: 'name' | 'name_en',
    ) =>
      (
        await tx
          .selectFrom(table)
          .select(['code', `${nameColumn} as name`])
          .where('company_id', '=', companyId)
          .where('is_active', '=', true)
          .execute()
      ).map((r) => ({ code: r.code, name: r.name }));

    return {
      branch: await read('branches', 'name'),
      department: await read('departments', 'name'),
      designation: await read('designations', 'name_en'),
      grade: await read('grades', 'name'),
    };
  }
}

/** { name as the sheet writes it: code in this system } for one kind. */
function codeIndex(units: CreatedUnit[], kind: Kind): Record<string, string> {
  return Object.fromEntries(
    units.filter((u) => u.kind === kind).map((u) => [u.name, u.code]),
  );
}

/** Names match on case and spacing: "Sales " is the "sales" you already have. */
function same(a: string, b: string): boolean {
  const norm = (v: string) => v.trim().toLowerCase().replace(/\s+/g, ' ');
  return norm(a) === norm(b);
}
