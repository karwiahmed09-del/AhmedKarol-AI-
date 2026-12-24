-- Prevent notices without a structured submission deadline from being shown as open.
update public.opportunities
set status = 'review_required',
    summary = case
      when source = 'TED' then coalesce(nullif(summary, ''), 'TED notice') || ' No structured submission deadline is available; verify the official notice manually.'
      when source = 'World Bank' then coalesce(nullif(summary, ''), 'World Bank procurement notice') || ' No structured submission deadline is available; verify the official notice manually.'
      else summary
    end
where source in ('TED', 'World Bank')
  and (deadline is null or btrim(deadline) = '')
  and status <> 'closed';
