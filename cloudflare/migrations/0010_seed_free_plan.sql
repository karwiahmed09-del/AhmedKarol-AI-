INSERT OR IGNORE INTO plan_catalog (code, display_name, monthly_price_usd, features, is_public)
VALUES (
  'free',
  'Free',
  '0',
  '["public_tender_search","organization_workspace","company_profile","saved_searches","alerts","document_upload","document_analysis","ai_assistant"]',
  1
);

INSERT OR IGNORE INTO subscriptions (organization_id, plan_code, status)
SELECT id, 'free', 'active' FROM organizations;
