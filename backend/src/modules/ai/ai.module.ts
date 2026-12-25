import { Module } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../../config/config.js';
import { ApprovalsModule } from '../approvals/approvals.module.js';
import { AttendanceModule } from '../attendance/attendance.module.js';
import { ExpensesModule } from '../expenses/expenses.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { LeaveModule } from '../leave/leave.module.js';
import { OrgModule } from '../org/org.module.js';
import { PayrollModule } from '../payroll/payroll.module.js';
import { AiAdminController } from './ai-admin.controller.js';
import { AiAdminService } from './ai-admin.service.js';
import { AiController } from './ai.controller.js';
import { DocumentReaderService } from './documents/document-reader.service.js';
import { EmbeddingsService } from './embeddings/embeddings.service.js';
import { FakeEmbeddingProvider } from './embeddings/fake.provider.js';
import { GeminiEmbeddingProvider } from './embeddings/gemini.provider.js';
import { EMBEDDING_PROVIDER } from './embeddings/provider.js';
import { AssistantToolsService } from './assistant/assistant-tools.service.js';
import { AssistantService } from './assistant/assistant.service.js';
import { FlagExplanationsService } from './explanations/flag-explanations.service.js';
import { ApprovalBriefService } from './explanations/approval-brief.service.js';
import { LawUpdateService } from './explanations/law-update.service.js';
import { MonthChecklistService } from './explanations/month-checklist.service.js';
import { OnboardingMappingService } from './onboarding/onboarding-mapping.service.js';
import { AiGatewayService } from './gateway/ai-gateway.service.js';
import { AnthropicProvider } from './gateway/anthropic.provider.js';
import { FakeProvider } from './gateway/fake.provider.js';
import { GeminiProvider } from './gateway/gemini.provider.js';
import { AI_PROVIDER } from './gateway/provider.js';
import { PolicyDocumentsService } from './policies/policy-documents.service.js';

/**
 * AI, Phase 1 (WP11): the AI gateway (masking, quota, interaction log, time
 * limit, release gate), the read-only policy and balance assistant, and payroll
 * flag explanations. With AI_PROVIDER=off the provider is null and every
 * feature reports itself unavailable; the rest of the app does not depend on it.
 * Owns tables: ai_settings, ai_usage, ai_interactions, ai_policy_documents,
 * ai_policy_chunks, ai_release_gates (read only; written by the eval script).
 *
 * Policy retrieval has a second, independent switch: EMBEDDING_PROVIDER. With it
 * off, retrieval is keyword-only and everything still works - uploads included.
 */
@Module({
  imports: [
    IdentityModule,
    LeaveModule,
    PayrollModule,
    AttendanceModule,
    // W1: the prepare tools and the approvals list call these services directly,
    // exactly as the matching screens do
    ExpensesModule,
    ApprovalsModule,
    // W4: the month checklist answers for one company, so it must be able to
    // say that a company id is not one (404 rather than an empty month).
    OrgModule,
  ],
  controllers: [AiController, AiAdminController],
  providers: [
    DocumentReaderService,
    {
      provide: AI_PROVIDER,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => {
        switch (config.ai.provider) {
          case 'anthropic':
            return new AnthropicProvider(
              config.ai.model,
              config.ai.anthropicApiKey,
            );
          case 'gemini': {
            const { model, apiKey } = config.ai.gemini;
            return apiKey ? new GeminiProvider(model, apiKey) : null;
          }
          case 'fake':
            return new FakeProvider();
          default:
            return null;
        }
      },
    },
    {
      provide: EMBEDDING_PROVIDER,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => {
        const { provider, model, apiKey } = config.ai.embeddings;
        if (provider === 'gemini')
          return apiKey ? new GeminiEmbeddingProvider(model, apiKey) : null;
        return provider === 'fake' ? new FakeEmbeddingProvider() : null;
      },
    },
    EmbeddingsService,
    AiGatewayService,
    PolicyDocumentsService,
    AssistantToolsService,
    AssistantService,
    FlagExplanationsService,
    LawUpdateService,
    OnboardingMappingService,
    ApprovalBriefService,
    MonthChecklistService,
    AiAdminService,
  ],
  exports: [
    AiGatewayService,
    AssistantService,
    PolicyDocumentsService,
    EmbeddingsService,
  ],
})
export class AiModule {}
