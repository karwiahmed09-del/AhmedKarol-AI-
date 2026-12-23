-- Explicitly document that browser roles cannot access internal sync state.
create policy sync_control_deny_public
  on public.sync_control
  for all
  to anon, authenticated
  using (false)
  with check (false);
