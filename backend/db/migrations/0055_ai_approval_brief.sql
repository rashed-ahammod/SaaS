-- =============================================================================
-- 0055  The approval brief (reshape plan W4)
--
-- One more AI feature: one line for one item of a manager's approval inbox,
-- written from facts the code gathered and the request captured at submission.
-- The agent explains; it never decides. Approving and rejecting stay exactly
-- where they were, in the approval engine, behind the same permissions.
--
-- Off, a manager's inbox is what it has always been: the request's own summary,
-- amount, days and deadline. Nothing depends on this being on.
-- =============================================================================

ALTER TABLE ai_settings ADD COLUMN approval_brief_enabled boolean NOT NULL DEFAULT true;
GRANT INSERT (approval_brief_enabled) ON ai_settings TO erp_app;
GRANT UPDATE (approval_brief_enabled) ON ai_settings TO erp_app;

ALTER TABLE ai_usage DROP CONSTRAINT ai_usage_feature_check;
ALTER TABLE ai_usage ADD CONSTRAINT ai_usage_feature_check CHECK (feature IN ('assistant', 'payroll_flag_explanation', 'bank_match_suggestion', 'document_reader', 'cv_screening', 'review_draft', 'sales_assist', 'law_update_explanation', 'onboarding_mapping', 'approval_brief'));
ALTER TABLE ai_interactions DROP CONSTRAINT ai_interactions_feature_check;
ALTER TABLE ai_interactions ADD CONSTRAINT ai_interactions_feature_check CHECK (feature IN ('assistant', 'payroll_flag_explanation', 'bank_match_suggestion', 'document_reader', 'cv_screening', 'review_draft', 'sales_assist', 'law_update_explanation', 'onboarding_mapping', 'approval_brief'));
