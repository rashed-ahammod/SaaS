/**
 * Routes (WP11)
 *
 *   Signed-in user:
 *     GET  /ai/status                                which AI features the app may show now
 *     POST /ai/assistant                             { question, history? }   read-only assistant
 *     POST /ai/interactions/:id/feedback             { action: helpful|not_helpful, note? }
 *
 *   Payroll reviewers (prepare / verify / approve):
 *     POST /payroll-flags/:flagId/explanation        plain-language explanation of a rule-based flag
 *
 *   Admins deciding on a new rule pack (rules.view):
 *     POST /ai/rule-packs/:packId/explain?from=      what this law change means and what it costs
 *
 *   Anyone with approvals waiting (the engine decides who may see the request):
 *     POST /ai/approvals/:requestId/brief            one line: what this request is, before opening it
 *
 *   Admins and payroll staff (payroll.view):
 *     POST /ai/companies/:companyId/month-checklist?period=  where the month stands, what is left
 *
 *   Onboarding a company from its own staff list (data.import):
 *     POST /ai/onboarding/map                        multipart "file"  -> column mapping + the org units it names
 *
 *   Bills and receipts (payables.manage, or an employee's own claims):
 *     POST /ai/document-reader                       multipart "file" + { kind: bill | receipt, companyId? }  -> fields to check
 *
 * The AI calls wait for an outside model, so they run with short transactions
 * (@ShortTransactions) and without an Idempotency-Key: they change nothing in
 * the business data, and a repeated question is simply asked again.
 */
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  AnyAuthenticated,
  RequirePermission,
} from '../identity/access/decorators.js';
import { AuthGuard } from '../identity/auth.guard.js';
import { SkipIdempotency } from '../../platform/idempotency/idempotency.interceptor.js';
import { ShortTransactions } from '../../platform/tenancy/tenant-transaction.interceptor.js';
import { AssistantService } from './assistant/assistant.service.js';
import {
  DocumentReaderService,
  MAX_DOCUMENT_BYTES,
} from './documents/document-reader.service.js';
import {
  AskAssistantDto,
  DocumentReadDto,
  FeedbackDto,
  MonthChecklistQueryDto,
} from './dto/ai.dto.js';
import { ApprovalBriefService } from './explanations/approval-brief.service.js';
import { MonthChecklistService } from './explanations/month-checklist.service.js';
import { FlagExplanationsService } from './explanations/flag-explanations.service.js';
import { LawUpdateService } from './explanations/law-update.service.js';
import {
  MAX_ONBOARDING_BYTES,
  OnboardingMappingService,
} from './onboarding/onboarding-mapping.service.js';
import { AiGatewayService } from './gateway/ai-gateway.service.js';
import { RulePackDiffQueryDto } from '../rules/dto/rules.dto.js';

@Controller()
export class AiController {
  constructor(
    private readonly assistantService: AssistantService,
    private readonly flagExplanationsService: FlagExplanationsService,
    private readonly aiGatewayService: AiGatewayService,
    private readonly documentReaderService: DocumentReaderService,
    private readonly lawUpdateService: LawUpdateService,
    private readonly onboardingMappingService: OnboardingMappingService,
    private readonly approvalBriefService: ApprovalBriefService,
    private readonly monthChecklistService: MonthChecklistService,
  ) {}

  // POST /ai/document-reader
  @UseGuards(AuthGuard)
  @RequirePermission('payables.manage', 'expenses.claim_own')
  @ShortTransactions()
  @SkipIdempotency()
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_DOCUMENT_BYTES, files: 1 },
    }),
  )
  @Post('ai/document-reader')
  @HttpCode(200)
  readDocument(
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() dto: DocumentReadDto,
  ) {
    return this.documentReaderService.read(file, dto.kind, dto.companyId);
  }

  // POST /ai/onboarding/map
  // Reads the headers of a company's own staff spreadsheet. The deterministic
  // matcher answers first; the model is asked only about what is left, and sees
  // headers with masked sample values, never a whole sheet.
  @UseGuards(AuthGuard)
  @RequirePermission('data.import')
  @ShortTransactions()
  @SkipIdempotency()
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_ONBOARDING_BYTES, files: 1 },
    }),
  )
  @Post('ai/onboarding/map')
  @HttpCode(200)
  mapOnboarding(@UploadedFile() file: Express.Multer.File | undefined) {
    if (!file)
      throw new BadRequestException('Attach the file as form field "file"');
    return this.onboardingMappingService.map(file);
  }

  // GET /ai/status
  @UseGuards(AuthGuard)
  @AnyAuthenticated()
  @Get('ai/status')
  status() {
    return this.assistantService.status();
  }

  // POST /ai/assistant
  @UseGuards(AuthGuard)
  @RequirePermission('ai.assistant.use')
  @ShortTransactions()
  @SkipIdempotency()
  @Post('ai/assistant')
  @HttpCode(200)
  ask(@Body() dto: AskAssistantDto) {
    return this.assistantService.ask(dto);
  }

  // POST /ai/interactions/:id/feedback
  @UseGuards(AuthGuard)
  @AnyAuthenticated()
  @SkipIdempotency()
  @Post('ai/interactions/:id/feedback')
  @HttpCode(200)
  feedback(@Param('id', ParseUUIDPipe) id: string, @Body() dto: FeedbackDto) {
    return this.aiGatewayService.feedback(id, dto.action, dto.note);
  }

  // POST /ai/rule-packs/:packId/explain?from=
  @UseGuards(AuthGuard)
  @RequirePermission('rules.view')
  @ShortTransactions()
  @SkipIdempotency()
  @Post('ai/rule-packs/:packId/explain')
  @HttpCode(200)
  explainRulePack(
    @Param('packId', ParseUUIDPipe) packId: string,
    @Query() query: RulePackDiffQueryDto,
  ) {
    return this.lawUpdateService.explain(packId, query.from);
  }

  /**
   * POST /ai/approvals/:requestId/brief
   *
   * @AnyAuthenticated, not a permission: who may see a request is decided by the
   * approval engine, not by a role. ApprovalBriefService asks
   * ApprovalsService.getRequest for the facts, which is the same check the
   * request screen makes, so someone with no claim on this request gets the
   * same 403 or 404 here -- and gets it before any quota is spent.
   */
  @UseGuards(AuthGuard)
  @AnyAuthenticated()
  @ShortTransactions()
  @SkipIdempotency()
  @Post('ai/approvals/:requestId/brief')
  @HttpCode(200)
  approvalBrief(@Param('requestId', ParseUUIDPipe) requestId: string) {
    return this.approvalBriefService.brief(requestId);
  }

  /**
   * POST /ai/companies/:companyId/month-checklist?period=YYYY-MM
   *
   * The same trio the payroll screens use: a month's state is payroll's own
   * data. The service checks it again inside the transaction, against this
   * company, which is what makes the company id in the path safe.
   */
  @UseGuards(AuthGuard)
  @RequirePermission('payroll.prepare', 'payroll.verify', 'payroll.approve')
  @ShortTransactions()
  @SkipIdempotency()
  @Post('ai/companies/:companyId/month-checklist')
  @HttpCode(200)
  monthChecklist(
    @Param('companyId', ParseUUIDPipe) companyId: string,
    @Query() query: MonthChecklistQueryDto,
  ) {
    return this.monthChecklistService.checklist(companyId, query.period);
  }

  // POST /payroll-flags/:flagId/explanation
  @UseGuards(AuthGuard)
  @RequirePermission('payroll.prepare', 'payroll.verify', 'payroll.approve')
  @ShortTransactions()
  @SkipIdempotency()
  @Post('payroll-flags/:flagId/explanation')
  @HttpCode(200)
  explainFlag(@Param('flagId', ParseUUIDPipe) flagId: string) {
    return this.flagExplanationsService.explain(flagId);
  }
}
