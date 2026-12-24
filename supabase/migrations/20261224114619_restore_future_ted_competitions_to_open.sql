update public.opportunities
set status = 'open'
where source = 'TED'
  and status = 'review_required'
  and summary like 'TED competition notice (%'
  and substring(deadline from '^[0-9]{4}-[0-9]{2}-[0-9]{2}')::date >= current_date;
