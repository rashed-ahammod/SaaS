-- =============================================================================
-- 0056  The month checklist (reshape plan W4)
--
-- The last AI feature of the reshape: a few sentences saying where this month's
-- payroll stands and what is left before people can be paid. The stage and the
-- next step are computed by code, in the cycle's own order; the agent puts them
-- into words and adds no facts.
--
-- Off, the Admin reads the same state off the payroll and attendance screens,
-- as they always have.
--
-- A separate migration from 0055 only because migrations are checksummed and
-- forward-only: 0055 had already been applied when this was written.
-- =============================================================================

ALTER TABLE ai_settings ADD COLUMN month_checklist_enabled boolean NOT NULL DEFAULT true;
GRANT INSERT (month_checklist_enabled) ON ai_settings TO erp_app;
GRANT UPDATE (month_checklist_enabled) ON ai_settings TO erp_app;

ALTER TABLE ai_usage DROP CONSTRAINT ai_usage_feature_check;
ALTER TABLE ai_usage ADD CONSTRAINT ai_usage_feature_check CHECK (feature IN ('assistant', 'payroll_flag_explanation', 'bank_match_suggestion', 'document_reader', 'cv_screening', 'review_draft', 'sales_assist', 'law_update_explanation', 'onboarding_mapping', 'approval_brief', 'month_checklist'));
ALTER TABLE ai_interactions DROP CONSTRAINT ai_interactions_feature_check;
ALTER TABLE ai_interactions ADD CONSTRAINT ai_interactions_feature_check CHECK (feature IN ('assistant', 'payroll_flag_explanation', 'bank_match_suggestion', 'document_reader', 'cv_screening', 'review_draft', 'sales_assist', 'law_update_explanation', 'onboarding_mapping', 'approval_brief', 'month_checklist'));
