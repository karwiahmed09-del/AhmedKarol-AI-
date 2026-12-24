alter table public.sync_control
  add column if not exists ted_page_windows jsonb;
update public.sync_control
set ted_iteration_query = null,
    ted_iteration_next_token = null,
    ted_iteration_pages_processed = 0,
    ted_iteration_total_notices = null
where id = true;
