-- Follow the OCDS "links.next" cursor for up to three Find a Tender pages.
create or replace function private.process_find_tender_fetch()
returns jsonb language plpgsql security definer set search_path=''
as $$
declare r record; rel jsonb; tender jsonb; rid text; sid text; ttl text; buyer text; region text;
 deadline text; published text; category text; descr text; target_url text; state text;
 total integer:=0; n integer; next_uri text; next_request_id bigint; pending integer:=0;
begin
 for r in select * from private.source_http_requests where source='UK Find a Tender' and processed_at is null order by requested_at,page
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
   target_url:=case when rid is not null then 'https://www.find-tender.service.gov.uk/Notice/'||rid else 'https://www.find-tender.service.gov.uk/api/1.0/ocdsReleasePackages' end;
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
  next_uri:=nullif((r.error::jsonb)->'links'->>'next','');
  if next_uri is not null and r.page < 3 then
    next_request_id:=net.http_get(url:=next_uri,headers:='{"Accept":"application/json"}'::jsonb,timeout_milliseconds:=30000);
    insert into private.source_http_requests(request_id,source,page) values(next_request_id,'UK Find a Tender',r.page+1)
    on conflict(request_id) do nothing;
  end if;
  update private.source_http_requests set status_code=200,records_upserted=n,processed_at=now(),error=null where request_id=r.request_id;
  total:=total+n;
 end loop;
 return jsonb_build_object('source','UK Find a Tender','records_upserted',total,'pending_requests',pending,'processed_at',now());
end; $$;
revoke all on function private.process_find_tender_fetch() from public,anon,authenticated;
grant execute on function private.process_find_tender_fetch() to service_role;
do $$
declare v_job_id bigint;
begin
 select jobid into v_job_id from cron.job where jobname='bidlens-find-tender-process';
 if v_job_id is not null then
   perform cron.alter_job(v_job_id,schedule:='32,37,42 */6 * * *');
 end if;
end $$;
