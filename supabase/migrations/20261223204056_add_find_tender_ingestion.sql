-- Add the UK Find a Tender public OCDS release-package feed.
create or replace function private.queue_find_tender_fetch()
returns integer language plpgsql security definer set search_path=''
as $$
declare rid bigint; dfrom date; dto date; q text;
begin
 dfrom:=(now() at time zone 'UTC')::date-30; dto:=(now() at time zone 'UTC')::date;
 q:='updatedFrom='||dfrom::text||'T00:00:00Z&updatedTo='||dto::text||'T23:59:59Z&stages=tender&limit=100';
 rid:=net.http_get(url:='https://www.find-tender.service.gov.uk/api/1.0/ocdsReleasePackages?'||q,
   headers:='{"Accept":"application/json"}'::jsonb,timeout_milliseconds:=30000);
 insert into private.source_http_requests(request_id,source,page) values(rid,'UK Find a Tender',1)
 on conflict(request_id) do nothing;
 return 1;
end; $$;
revoke all on function private.queue_find_tender_fetch() from public,anon,authenticated;
grant execute on function private.queue_find_tender_fetch() to service_role;

create or replace function private.process_find_tender_fetch()
returns jsonb language plpgsql security definer set search_path=''
as $$
declare r record; rel jsonb; tender jsonb; rid text; sid text; ttl text; buyer text; region text;
 deadline text; published text; category text; descr text; target_url text; state text;
 total integer:=0; n integer;
begin
 for r in select * from private.source_http_requests where source='UK Find a Tender' and processed_at is null order by requested_at,page
 loop
  select status_code,content into r.status_code,r.error from net._http_response where id=r.request_id;
  if not found then continue; end if;
  if r.status_code<>200 then
    update private.source_http_requests set status_code=r.status_code,error=left(r.error,1000),processed_at=now() where request_id=r.request_id;
    continue;
  end if;
  n:=0;
  for rel in select value from jsonb_array_elements(coalesce((r.error::jsonb)->'releases','[]'::jsonb)) loop
   tender:=coalesce(rel->'tender','{}'::jsonb);
   if not (coalesce(rel->'tag','[]'::jsonb) ? 'tender') then continue; end if;
   sid:=coalesce(nullif(rel->>'ocid',''),nullif(tender->>'id',''));
   ttl:=nullif(tender->>'title','');
   if sid is null or ttl is null then continue; end if;
   select string_agg(x->>'name','; ') into buyer from jsonb_array_elements(coalesce(rel->'parties','[]'::jsonb)) x
    where coalesce(x->'roles','[]'::jsonb) ? 'buyer';
   region:=coalesce(nullif(tender->'items'->0->'deliveryAddresses'->0->>'countryName',''),
     nullif((select x->'address'->>'countryName' from jsonb_array_elements(coalesce(rel->'parties','[]'::jsonb)) x where coalesce(x->'roles','[]'::jsonb) ? 'buyer' limit 1),''),
     'United Kingdom');
   deadline:=nullif(tender->'tenderPeriod'->>'endDate','');
   published:=coalesce(nullif(rel->>'date',''),nullif((r.error::jsonb)->>'publishedDate',''));
   category:=coalesce(nullif(tender->'classification'->>'description',''),nullif(tender->>'mainProcurementCategory',''));
   descr:=left(coalesce(tender->>'description',rel->>'description',''),3000);
   rid:=nullif(rel->>'id','');
   target_url:=case when rid is not null then 'https://www.find-tender.service.gov.uk/Notice/'||rid else 'https://www.find-tender.service.gov.uk/api/1.0/ocdsReleasePackages?ocid='||sid end;
   state:=case when lower(coalesce(tender->>'status',''))='complete' then 'closed'
     when deadline is not null and deadline::timestamptz<now() then 'closed' else 'open' end;
   insert into public.opportunities(source,source_id,title,buyer,category,region,published_at,deadline,estimated_value,url,summary,status)
   values('UK Find a Tender',sid,ttl,coalesce(buyer,'UK public-sector buyer'),category,region,published,deadline,
     case when tender->'value'->>'amount' is not null then (tender->'value'->>'amount')||' '||coalesce(tender->'value'->>'currency','') else '' end,
     target_url,coalesce(descr,'Official UK Find a Tender notice.'),state)
   on conflict(source,source_id) do update set title=excluded.title,buyer=excluded.buyer,category=excluded.category,
     region=excluded.region,published_at=excluded.published_at,deadline=excluded.deadline,
     estimated_value=excluded.estimated_value,url=excluded.url,summary=excluded.summary,status=excluded.status;
   n:=n+1;
  end loop;
  update private.source_http_requests set status_code=200,records_upserted=n,processed_at=now(),error=null where request_id=r.request_id;
  total:=total+n;
 end loop;
 return jsonb_build_object('source','UK Find a Tender','records_upserted',total,'processed_at',now());
end; $$;
revoke all on function private.process_find_tender_fetch() from public,anon,authenticated;
grant execute on function private.process_find_tender_fetch() to service_role;

do $$
begin
 if not exists(select 1 from cron.job where jobname='bidlens-find-tender-fetch') then
  perform cron.schedule('bidlens-find-tender-fetch','27 */6 * * *','select private.queue_find_tender_fetch();');
 end if;
 if not exists(select 1 from cron.job where jobname='bidlens-find-tender-process') then
  perform cron.schedule('bidlens-find-tender-process','32 */6 * * *','select private.process_find_tender_fetch();');
 end if;
end $$;
