-- =============================================================================
-- 0054  Onboarding from any Excel (reshape plan W3)
--
-- One more AI feature: matching a company's own spreadsheet headers to the
-- employee import template. The model sees headers and masked sample values
-- only, and its answer is validated against the real template before use.
--
-- The deterministic matcher handles the sheets most companies keep, so this
-- feature being off costs a company nothing but a few manual choices.
-- =============================================================================

ALTER TABLE ai_settings ADD COLUMN onboarding_enabled boolean NOT NULL DEFAULT true;
GRANT INSERT (onboarding_enabled) ON ai_settings TO erp_app;
GRANT UPDATE (onboarding_enabled) ON ai_settings TO erp_app;

ALTER TABLE ai_usage DROP CONSTRAINT ai_usage_feature_check;
ALTER TABLE ai_usage ADD CONSTRAINT ai_usage_feature_check CHECK (feature IN ('assistant', 'payroll_flag_explanation', 'bank_match_suggestion', 'document_reader', 'cv_screening', 'review_draft', 'sales_assist', 'law_update_explanation', 'onboarding_mapping'));
ALTER TABLE ai_interactions DROP CONSTRAINT ai_interactions_feature_check;
ALTER TABLE ai_interactions ADD CONSTRAINT ai_interactions_feature_check CHECK (feature IN ('assistant', 'payroll_flag_explanation', 'bank_match_suggestion', 'document_reader', 'cv_screening', 'review_draft', 'sales_assist', 'law_update_explanation', 'onboarding_mapping'));
