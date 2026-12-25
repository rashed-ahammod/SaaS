import { Transform } from 'class-transformer';
import { IsObject, IsOptional, IsString, MaxLength } from 'class-validator';
import { IsBusinessDate } from '../../../platform/http/common.dto.js';

/**
 * POST /companies/:companyId/onboarding/apply   multipart/form-data
 *   file        the company's own spreadsheet (the same one that was mapped)
 *   mapping     JSON: { "<sheet header>": "<employees template column>" }
 *   cutOverDate YYYY-MM-DD
 *
 * The mapping is sent back rather than remembered server-side because the owner
 * may have corrected it on the confirm screen; it is validated against the
 * uploaded sheet and the real template before anything is created.
 */
export class ApplyOnboardingDto {
  // multipart carries it as text; a malformed value stays a string and @IsObject rejects it
  @Transform(({ value }) => {
    if (typeof value !== 'string') return value;
    try {
      return JSON.parse(value) as unknown;
    } catch {
      return value;
    }
  })
  @IsObject()
  mapping: Record<string, string>;

  @IsBusinessDate()
  cutOverDate: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
