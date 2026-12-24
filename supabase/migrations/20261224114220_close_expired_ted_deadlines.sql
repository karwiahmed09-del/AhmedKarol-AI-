update public.opportunities
set status = 'closed'
where source = 'TED'
  and status = 'open'
  and substring(deadline from '^[0-9]{4}-[0-9]{2}-[0-9]{2}')::date < current_date;
