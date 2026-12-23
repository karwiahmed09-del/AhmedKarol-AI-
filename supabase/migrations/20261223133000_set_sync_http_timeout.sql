-- Keep the Supabase-owned ingestion schedule durable and allow enough time for bounded upstream fetches.
select cron.schedule(
  'bidlens-ai-global-sync',
  '15 */6 * * *',
  $$select net.http_post(
    url := 'https://kqnlpbqmlxwcjvaqujic.supabase.co/functions/v1/bidlens-api?action=sync',
    headers := '{"Content-Type":"application/json"}'::jsonb,
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );$$
);
