/**
 * Body of POST /sign-up. Checked by the global ValidationPipe before the
 * controller runs.
 */
import {
  IsEmail,
  IsString,
  Length,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { Transform } from 'class-transformer';

export class SignUpDto {
  /** An invite code this server was configured with (SIGNUP_INVITE_CODES). */
  @IsString()
  @Length(4, 100)
  inviteCode: string;

  /**
   * Workspace code, typed at sign-in from then on. Lower case so two companies
   * cannot take the same name in different capitalisations.
   */
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsString()
  @Matches(/^[a-z0-9][a-z0-9-]{2,40}$/, {
    message: 'workspace must be 3-41 characters: a-z, 0-9 and -',
  })
  workspace: string;

  /** The company's name as it should appear, e.g. "Rangpur Knitwear Ltd". */
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  companyName: string;

  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(200)
  email: string;

  @IsString()
  @MinLength(10)
  @MaxLength(200)
  password: string;
}
