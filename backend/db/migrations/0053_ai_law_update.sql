-- =============================================================================
-- 0053  The law-update agent (reshape plan W2)
--
-- One more AI feature: a plain-language explanation of what a new rule pack
-- changes, for the Admin who must accept it. The numbers it narrates are
-- computed deterministically (GET /rule-packs/:id/diff and /impact); the model
-- is never asked to work one out, so it cannot invent one.
--
-- Switched on per tenant like every other feature, and off by default here:
-- a tenant that has not asked for it should not start paying for it.
-- =============================================================================

ALTER TABLE ai_settings ADD COLUMN law_update_enabled boolean NOT NULL DEFAULT true;
GRANT INSERT (law_update_enabled) ON ai_settings TO erp_app;
GRANT UPDATE (law_update_enabled) ON ai_settings TO erp_app;

ALTER TABLE ai_usage DROP CONSTRAINT ai_usage_feature_check;
ALTER TABLE ai_usage ADD CONSTRAINT ai_usage_feature_check CHECK (feature IN ('assistant', 'payroll_flag_explanation', 'bank_match_suggestion', 'document_reader', 'cv_screening', 'review_draft', 'sales_assist', 'law_update_explanation'));
ALTER TABLE ai_interactions DROP CONSTRAINT ai_interactions_feature_check;
ALTER TABLE ai_interactions ADD CONSTRAINT ai_interactions_feature_check CHECK (feature IN ('assistant', 'payroll_flag_explanation', 'bank_match_suggestion', 'document_reader', 'cv_screening', 'review_draft', 'sales_assist', 'law_update_explanation'));
