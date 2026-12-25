/**
 * Self-service sign-up (reshape plan W3): a company opens its own workspace and
 * lands on the onboarding upload, instead of waiting for someone to create it.
 *
 * Behind an invite code, deliberately. There is no open public sign-up: this
 * system holds salaries and national ID numbers, and an open form would let
 * anyone create an unattended tenant on a server nobody is watching. The codes
 * come from SIGNUP_INVITE_CODES, so a server that was given none answers 404 -
 * the endpoint is not merely guarded there, it does not exist.
 *
 * The workspace is created by the same function the seed script and the tests
 * use (tenant-bootstrap.ts), so a workspace born here is not a second kind of
 * workspace: same roles, same scopes, same first user.
 */
import { timingSafeEqual } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Inject } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../../config/config.js';
import { DatabaseService } from '../../platform/db/database.service.js';
import { MSG } from '../../platform/i18n/messages.js';
import { AuthService, type ClientInfo } from './auth.service.js';
import type { SignUpDto } from './dto/sign-up.dto.js';
import { createTenantWithOwner } from './tenant-bootstrap.js';

@Injectable()
export class SignUpService {
  private readonly logger = new Logger('SignUp');

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly db: DatabaseService,
    private readonly auth: AuthService,
  ) {}

  /** True when this server offers sign-up at all. */
  get open(): boolean {
    return this.config.signupInviteCodes.length > 0;
  }

  async signUp(dto: SignUpDto, client: ClientInfo) {
    if (!this.open) throw new NotFoundException(MSG.NOT_FOUND);
    if (!this.codeAccepted(dto.inviteCode))
      throw new BadRequestException(MSG.SIGNUP_INVITE_INVALID);

    try {
      await createTenantWithOwner(this.db, {
        slug: dto.workspace,
        name: dto.companyName.trim(),
        ownerEmail: dto.email,
        ownerPassword: dto.password,
      });
    } catch (error) {
      if ((error as { code?: string }).code === '23505')
        throw new ConflictException(MSG.SIGNUP_WORKSPACE_TAKEN);
      throw error;
    }
    this.logger.log(`New workspace ${dto.workspace} (${dto.companyName})`);

    /**
     * Signed in straight away, through the ordinary login path: the next screen
     * is the Excel upload, and sending someone who has just typed a password
     * back to a login form to type it again is the kind of step this workstream
     * exists to remove. Login is what records the session and the audit entry.
     */
    return this.auth.login(
      {
        workspace: dto.workspace,
        login: dto.email,
        password: dto.password,
      },
      client,
    );
  }

  /**
   * Compared without leaking which code was closest: every configured code is
   * checked to the end, at equal length.
   */
  private codeAccepted(given: string): boolean {
    let ok = false;
    for (const code of this.config.signupInviteCodes) {
      const a = Buffer.from(code.padEnd(128).slice(0, 128), 'utf8');
      const b = Buffer.from(given.padEnd(128).slice(0, 128), 'utf8');
      if (timingSafeEqual(a, b) && code.length === given.length) ok = true;
    }
    return ok;
  }
}
