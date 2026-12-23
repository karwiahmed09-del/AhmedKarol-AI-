-- Add UK Contracts Finder OCDS ingestion through pg_net because its API
-- accepts Supabase database egress but rejects Supabase Edge Function egress.
create table if not exists private.source_http_requests (
  request_id bigint primary key,
  source text not null,
  page integer not null,
  requested_at timestamptz not null default now(),
  processed_at timestamptz,
  status_code integer,
  records_upserted integer,
  error text
);
alter table private.source_http_requests enable row level security;
revoke all on table private.source_http_requests from public, anon, authenticated;
grant all on table private.source_http_requests to service_role;

create or replace function private.queue_contracts_finder_fetch()
returns integer language plpgsql security definer set search_path=''
as $$
declare p integer; rid bigint; n integer:=0; dfrom date; dto date; q text;
begin
 dfrom:=(now() at time zone 'UTC')::date-30; dto:=(now() at time zone 'UTC')::date;
 for p in 1..3 loop
  q:='publishedFrom='||dfrom::text||'&publishedTo='||dto::text||'&stages=tender&orderBy=publishedDate&order=DESC&size=100&page='||p::text;
  rid:=net.http_get(url:='https://www.contractsfinder.service.gov.uk/Published/Notices/OCDS/Search?'||q,
    headers:='{"Accept":"application/json","User-Agent":"BidLensAI/1.0"}'::jsonb,timeout_milliseconds:=30000);
  insert into private.source_http_requests(request_id,source,page) values(rid,'UK Contracts Finder',p)
  on conflict(request_id) do nothing;
  n:=n+1;
 end loop;
 return n;
end; $$;
revoke all on function private.queue_contracts_finder_fetch() from public,anon,authenticated;
grant execute on function private.queue_contracts_finder_fetch() to service_role;

create or replace function private.process_contracts_finder_fetch()
returns jsonb language plpgsql security definer set search_path=''
as $$
declare r record; rel jsonb; tender jsonb; rid text; sid text; ttl text; buyer text; region text;
 deadline text; published text; category text; descr text; target_url text; state text;
 total integer:=0; n integer; pending integer:=0;
begin
 for r in select * from private.source_http_requests where source='UK Contracts Finder' and processed_at is null order by requested_at,page
 loop
  select status_code,content into r.status_code,r.error from net._http_response where id=r.request_id;
  if not found then pending:=pending+1; continue; end if;
  if r.status_code<>200 then
    update private.source_http_requests set status_code=r.status_code,error=left(r.error,1000),processed_at=now() where request_id=r.request_id;
    continue;
  end if;
  n:=0;
  for rel in select value from jsonb_array_elements(coalesce((r.error::jsonb)->'releases','[]'::jsonb)) loop
   tender:=coalesce(rel->'tender','{}'::jsonb);
   if not (coalesce(rel->'tag','[]'::jsonb) ? 'tender') then continue; end if;
   sid:=nullif(tender->>'id',''); ttl:=nullif(tender->>'title','');
   if sid is null or ttl is null then continue; end if;
   select string_agg(x->>'name','; ') into buyer from jsonb_array_elements(coalesce(rel->'parties','[]'::jsonb)) x
    where coalesce(x->'roles','[]'::jsonb) ? 'buyer';
   region:=coalesce(nullif(tender->'items'->0->'deliveryAddresses'->0->>'countryName',''),
     nullif(tender->'items'->0->'deliveryAddresses'->0->>'region',''),'United Kingdom');
   deadline:=nullif(tender->'tenderPeriod'->>'endDate','');
   published:=coalesce(nullif(rel->>'date',''),nullif(rel->>'publishedDate',''));
   category:=coalesce(nullif(tender->'classification'->>'description',''),nullif(tender->>'mainProcurementCategory',''));
   descr:=left(coalesce(tender->>'description',''),3000);
   rid:=regexp_replace(coalesce(rel->>'id',''),'-[0-9]+$','');
   target_url:=case when rid<>'' then 'https://www.contractsfinder.service.gov.uk/Published/Notice/releases/'||rid||'.json' else 'https://www.contractsfinder.service.gov.uk/' end;
   state:=case when lower(coalesce(tender->>'status',''))='complete' then 'closed'
     when deadline is not null and deadline ~ '^\d{4}-\d{2}-\d{2}' and deadline::timestamptz<now() then 'closed' else 'open' end;
   insert into public.opportunities(source,source_id,title,buyer,category,region,published_at,deadline,estimated_value,url,summary,status)
   values('UK Contracts Finder',sid,ttl,coalesce(buyer,'UK public-sector buyer'),category,region,published,deadline,
    case when tender->'value'->>'amount' is not null then (tender->'value'->>'amount')||' '||coalesce(tender->'value'->>'currency','') else '' end,
    target_url,coalesce(descr,'Official UK Contracts Finder tender notice.'),state)
   on conflict(source,source_id) do update set title=excluded.title,buyer=excluded.buyer,category=excluded.category,
    region=excluded.region,published_at=excluded.published_at,deadline=excluded.deadline,estimated_value=excluded.estimated_value,
    url=excluded.url,summary=excluded.summary,status=excluded.status;
   n:=n+1;
  end loop;
  update private.source_http_requests set status_code=200,records_upserted=n,processed_at=now(),error=null where request_id=r.request_id;
  total:=total+n;
 end loop;
 return jsonb_build_object('source','UK Contracts Finder','records_upserted',total,'pending_requests',pending,'processed_at',now());
end; $$;
revoke all on function private.process_contracts_finder_fetch() from public,anon,authenticated;
grant execute on function private.process_contracts_finder_fetch() to service_role;

do $$
begin
 if not exists(select 1 from cron.job where jobname='bidlens-uk-contracts-finder-fetch') then
  perform cron.schedule('bidlens-uk-contracts-finder-fetch','20 */6 * * *','select private.queue_contracts_finder_fetch();');
 end if;
 if not exists(select 1 from cron.job where jobname='bidlens-uk-contracts-finder-process') then
  perform cron.schedule('bidlens-uk-contracts-finder-process','25 */6 * * *','select private.process_contracts_finder_fetch();');
 end if;
end $$;
