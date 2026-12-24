do $$
begin
  if not exists (select 1 from cron.job where jobname = 'bidlens-canadabuys-new-notices') then
    perform cron.schedule(
      'bidlens-canadabuys-new-notices',
      '5 * * * *',
      $job$
        select net.http_post(
          url := 'https://kqnlpbqmlxwcjvaqujic.supabase.co/functions/v1/bidlens-api?action=canadabuys-sync',
          headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'x-bidlens-sync-secret', (select secret from private.runtime_secrets where name = 'sync_api')
          ),
          body := '{}'::jsonb,
          timeout_milliseconds := 30000
        );
      $job$
    );
  end if;
end
$$;
