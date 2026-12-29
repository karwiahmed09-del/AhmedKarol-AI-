create extension if not exists pg_trgm with schema extensions;

create index if not exists opportunities_title_trgm_idx
  on public.opportunities using gin (title extensions.gin_trgm_ops);
create index if not exists opportunities_buyer_trgm_idx
  on public.opportunities using gin (buyer extensions.gin_trgm_ops);
create index if not exists opportunities_category_trgm_idx
  on public.opportunities using gin (category extensions.gin_trgm_ops);
create index if not exists opportunities_summary_trgm_idx
  on public.opportunities using gin (summary extensions.gin_trgm_ops);
create index if not exists opportunities_region_trgm_idx
  on public.opportunities using gin (region extensions.gin_trgm_ops);
create index if not exists opportunities_status_published_idx
  on public.opportunities (status, published_at desc);

create or replace function public.bidlens_health_summary()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with totals as (
    select
      count(*)::bigint as opportunities,
      count(distinct nullif(region, ''))::bigint as distinct_region_values,
      count(*) filter (where status = 'open')::bigint as open_count,
      count(*) filter (where status = 'review_required')::bigint as review_count,
      count(*) filter (where status = 'closed')::bigint as closed_count
    from public.opportunities
  ),
  by_source as (
    select
      source as name,
      count(*)::bigint as records,
      count(*) filter (where status = 'open')::bigint as open,
      count(*) filter (where status = 'review_required')::bigint as review_required,
      count(*) filter (where status = 'closed')::bigint as closed,
      count(distinct nullif(region, ''))::bigint as region_values
    from public.opportunities
    group by source
  )
  select jsonb_build_object(
    'opportunities', totals.opportunities,
    'distinct_region_values', totals.distinct_region_values,
    'status_totals', jsonb_build_object(
      'open', totals.open_count,
      'review_required', totals.review_count,
      'closed', totals.closed_count
    ),
    'sources', coalesce(
      (select jsonb_agg(to_jsonb(by_source) order by by_source.records desc) from by_source),
      '[]'::jsonb
    )
  )
  from totals;
$$;

revoke all on function public.bidlens_health_summary() from public, anon, authenticated;
grant execute on function public.bidlens_health_summary() to service_role;
