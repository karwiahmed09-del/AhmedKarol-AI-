-- Keep the opportunity index honest after a notice's submission deadline passes.
-- Date-only deadlines remain open through their stated calendar day; timestamps
-- are closed only after their exact instant has passed.
update public.opportunities
set status = 'closed'
where status = 'open'
  and case
    when deadline ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}([+-][0-9]{2}:[0-9]{2}|Z)?$'
      then substring(deadline from '^[0-9]{4}-[0-9]{2}-[0-9]{2}')::date < current_date
    when deadline ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
      then deadline::timestamptz < now()
    else false
  end;

do $$
begin
  if not exists (
    select 1 from cron.job
    where jobname = 'bidlens-close-expired-notices'
  ) then
    perform cron.schedule(
      'bidlens-close-expired-notices',
      '*/15 * * * *',
      $job$
        update public.opportunities
        set status = 'closed'
        where status = 'open'
          and case
            when deadline ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}([+-][0-9]{2}:[0-9]{2}|Z)?$'
              then substring(deadline from '^[0-9]{4}-[0-9]{2}-[0-9]{2}')::date < current_date
            when deadline ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
              then deadline::timestamptz < now()
            else false
          end;
      $job$
    );
  end if;
end
$$;
