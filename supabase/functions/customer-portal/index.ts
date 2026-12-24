import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
  "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: cors });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const authHeader = req.headers.get("Authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
  if (!token) return json({ error: "Authentication required" }, 401);

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY")!;
    const client = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: "Bearer " + token } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: authData, error: authError } = await client.auth.getUser(token);
    if (authError || !authData.user) return json({ error: "Invalid or expired session" }, 401);
    const user = authData.user;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    const adminClient = serviceKey ? createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } }) : null;
    const isPlatformAdmin = async () => {
      if (!adminClient) return false;
      const { data, error } = await adminClient.rpc("is_bid_lens_platform_admin", { target_user: user.id });
      if (error) throw error;
      return data === true;
    };
    const url = new URL(req.url);
    const action = url.searchParams.get("action") || "bootstrap";

    if (req.method === "GET" && action === "bootstrap") {
      const [{ data: profile, error: profileError }, { data: memberships, error: memberError }] = await Promise.all([
        client.from("user_profiles").select("id,full_name").eq("id", user.id).maybeSingle(),
        client.from("organization_members").select("organization_id,role,organizations(id,name,created_at)").eq("user_id", user.id),
      ]);
      if (profileError) throw profileError;
      if (memberError) throw memberError;
      const orgIds = (memberships ?? []).map((m: any) => m.organization_id);
      const { data: subscriptions, error: subError } = orgIds.length
        ? await client.from("subscriptions").select("organization_id,plan_code,status,current_period_end").in("organization_id", orgIds)
        : { data: [], error: null };
      if (subError) throw subError;
      const platformAdmin = await isPlatformAdmin();
      return json({ user: { id: user.id, email: user.email, full_name: String(user.user_metadata?.full_name ?? ""), company_name: String(user.user_metadata?.company_name ?? "") }, profile, memberships: memberships ?? [], subscriptions: subscriptions ?? [], is_platform_admin: platformAdmin });
    }

    if (req.method === "PATCH" && action === "profile") {
      const body = await req.json();
      const fullName = String(body.full_name ?? "").trim().slice(0, 120);
      if (fullName.length < 2) return json({ error: "Full name must contain at least 2 characters." }, 400);
      const { data, error } = await client.from("user_profiles")
        .update({ full_name: fullName, updated_at: new Date().toISOString() }).eq("id", user.id)
        .select("id,full_name").single();
      if (error) throw error;
      return json({ profile: data });
    }

    if (action === "admin-overview" && req.method === "GET") {
      if (!(await isPlatformAdmin()) || !adminClient) return json({ error: "Platform administrator access required" }, 403);
      const [{ count: opportunityCount }, { data: organizations, error: orgError }, { data: memberships, error: memberError }, { data: subscriptions, error: subError }, { count: searchCount }, { count: alertCount }, { data: syncState, error: syncError }] = await Promise.all([
        adminClient.from("opportunities").select("id", { count: "exact", head: true }),
        adminClient.from("organizations").select("id,name,created_at,created_by").order("created_at", { ascending: false }).limit(100),
        adminClient.from("organization_members").select("organization_id,user_id,role"),
        adminClient.from("subscriptions").select("organization_id,plan_code,status"),
        adminClient.from("saved_searches").select("id", { count: "exact", head: true }),
        adminClient.from("alert_events").select("id", { count: "exact", head: true }),
        adminClient.from("sync_control").select("last_started_at,last_finished_at,last_status,last_error").eq("id", true).maybeSingle(),
      ]);
      if (orgError || memberError || subError || syncError) throw orgError || memberError || subError || syncError;
      const organizationsWithOwners = await Promise.all((organizations ?? []).map(async (org: any) => {
        const { data: ownerData } = await adminClient.auth.admin.getUserById(org.created_by);
        return { ...org, owner_email: ownerData?.user?.email ?? "", owner_name: String(ownerData?.user?.user_metadata?.full_name ?? "") };
      }));
      return json({ metrics: { opportunities: opportunityCount ?? 0, organizations: organizations?.length ?? 0, members: memberships?.length ?? 0, searches: searchCount ?? 0, alerts: alertCount ?? 0 }, organizations: organizationsWithOwners, memberships: memberships ?? [], subscriptions: subscriptions ?? [], sync: syncState ?? null });
    }

    if (action === "admin-sync" && req.method === "POST") {
      if (!(await isPlatformAdmin()) || !adminClient) return json({ error: "Platform administrator access required" }, 403);
      const { data: storedSecret, error: secretError } = await adminClient.rpc("get_bid_lens_sync_secret");
      if (secretError || !storedSecret) throw secretError || new Error("Sync credential is not configured");
      const response = await fetch(supabaseUrl + "/functions/v1/bidlens-api?action=sync&force=true", {
        method: "POST",
        headers: { "Content-Type": "application/json", "apikey": anonKey, "x-bidlens-sync-secret": storedSecret },
        body: "{}",
      });
      const result = await response.json();
      return json({ result }, response.ok ? 200 : response.status);
    }



    if (action === "team" && req.method === "GET") {
      const orgId = url.searchParams.get("organization_id") || "";
      if (!orgId || !adminClient) return json({ error: "A valid company workspace is required." }, 400);
      const { data: actor, error: actorError } = await adminClient.from("organization_members")
        .select("role").eq("organization_id", orgId).eq("user_id", user.id).maybeSingle();
      if (actorError) throw actorError;
      if (!actor || !["owner","admin"].includes(actor.role)) return json({ error: "Workspace owner or administrator access required." }, 403);
      const [{ data: members, error: membersError }, { data: invitations, error: invitationsError }] = await Promise.all([
        adminClient.from("organization_members").select("id,user_id,role,created_at").eq("organization_id", orgId).order("created_at"),
        adminClient.from("organization_invitations").select("id,email,role,expires_at,created_at").eq("organization_id", orgId).is("accepted_at", null).gt("expires_at", new Date().toISOString()).order("created_at", { ascending: false })
      ]);
      if (membersError || invitationsError) throw membersError || invitationsError;
      const enriched = await Promise.all((members ?? []).map(async (m: any) => {
        const { data } = await adminClient.auth.admin.getUserById(m.user_id);
        return { ...m, email: data?.user?.email ?? "", full_name: String(data?.user?.user_metadata?.full_name ?? "") };
      }));
      return json({ members: enriched, invitations: invitations ?? [] });
    }

    if (action === "invite-member" && req.method === "POST") {
      if (!adminClient) return json({ error: "Invitation service is temporarily unavailable." }, 503);
      const body = await req.json();
      const orgId = String(body.organization_id ?? "");
      const email = String(body.email ?? "").trim().toLowerCase();
      const role = String(body.role ?? "member");
      if (!orgId || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 320) return json({ error: "Enter a valid business email address." }, 400);
      if (!["admin","member"].includes(role)) return json({ error: "Invitations can only grant admin or member roles." }, 400);
      const { data: actor, error: actorError } = await adminClient.from("organization_members")
        .select("role").eq("organization_id", orgId).eq("user_id", user.id).maybeSingle();
      if (actorError) throw actorError;
      if (!actor || !["owner","admin"].includes(actor.role) || (role === "admin" && actor.role !== "owner")) return json({ error: "You do not have permission to grant this role." }, 403);
      const tokenBytes = crypto.getRandomValues(new Uint8Array(32));
      const rawToken = Array.from(tokenBytes, b => b.toString(16).padStart(2, "0")).join("");
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(rawToken));
      const tokenHash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      const { data: invitation, error: inviteError } = await adminClient.from("organization_invitations")
        .insert({ organization_id: orgId, email, role, token_hash: tokenHash, invited_by: user.id, expires_at: expiresAt })
        .select("id,email,role,expires_at,created_at").single();
      if (inviteError) throw inviteError;
      const appUrl = (Deno.env.get("BIDLENS_APP_URL") || "https://ahmedkarol-ai-mcp.onrender.com").replace(/\/$/, "");
      const inviteUrl = appUrl + "/app?invite=" + rawToken;
      let delivery = "copy_link";
      let emailError: string | null = null;
      const resendKey = Deno.env.get("RESEND_API_KEY") || "";
      const sender = Deno.env.get("RESEND_FROM_EMAIL") || "";
      if (resendKey && sender) {
        try {
          const mail = await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: { "Authorization": "Bearer " + resendKey, "Content-Type": "application/json" },
            body: JSON.stringify({
              from: sender,
              to: [email],
              subject: "Invitation to join a BidLens AI company workspace",
              html: "<p>You have been invited to join a company workspace on BidLens AI.</p><p><a href=\"" + inviteUrl + "\">Accept invitation</a></p><p>This link expires in 7 days. If you were not expecting this invitation, you can ignore this email.</p>",
              text: "You have been invited to join a company workspace on BidLens AI. Accept: " + inviteUrl + " (expires in 7 days).",
            }),
            signal: AbortSignal.timeout(15000),
          });
          if (mail.ok) delivery = "email_sent";
          else emailError = "Email provider returned HTTP " + mail.status;
        } catch (mailFailure) {
          emailError = mailFailure instanceof Error ? mailFailure.message : "Email delivery failed";
        }
      }
      return json({ invitation, invite_url: inviteUrl, delivery, email_error: emailError }, 201);
    }

    if (action === "accept-invitation" && req.method === "POST") {
      if (!adminClient) return json({ error: "Invitation service is temporarily unavailable." }, 503);
      const body = await req.json();
      const rawToken = String(body.token ?? "").trim().toLowerCase();
      if (!/^[a-f0-9]{64}$/.test(rawToken)) return json({ error: "This invitation link is invalid." }, 400);
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(rawToken));
      const tokenHash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
      const { data: invitation, error: inviteError } = await adminClient.from("organization_invitations")
        .select("id,organization_id,email,role,expires_at,accepted_at").eq("token_hash", tokenHash).maybeSingle();
      if (inviteError) throw inviteError;
      if (!invitation || invitation.accepted_at || new Date(invitation.expires_at).getTime() <= Date.now()) return json({ error: "This invitation has expired or has already been used." }, 410);
      if (!user.email || user.email.toLowerCase() !== invitation.email.toLowerCase()) return json({ error: "Sign in with the email address that received this invitation." }, 403);
      const { error: memberError } = await adminClient.from("organization_members")
        .upsert({ organization_id: invitation.organization_id, user_id: user.id, role: invitation.role }, { onConflict: "organization_id,user_id", ignoreDuplicates: true });
      if (memberError) throw memberError;
      const { error: acceptError } = await adminClient.from("organization_invitations")
        .update({ accepted_at: new Date().toISOString() }).eq("id", invitation.id).is("accepted_at", null);
      if (acceptError) throw acceptError;
      return json({ status: "accepted", organization_id: invitation.organization_id, role: invitation.role });
    }

    if (action === "cancel-invitation" && req.method === "DELETE") {
      if (!adminClient) return json({ error: "Invitation service is temporarily unavailable." }, 503);
      const orgId = url.searchParams.get("organization_id") || "";
      const inviteId = url.searchParams.get("id") || "";
      const { data: actor, error: actorError } = await adminClient.from("organization_members")
        .select("role").eq("organization_id", orgId).eq("user_id", user.id).maybeSingle();
      if (actorError) throw actorError;
      if (!actor || !["owner","admin"].includes(actor.role)) return json({ error: "Workspace owner or administrator access required." }, 403);
      const { error } = await adminClient.from("organization_invitations").delete().eq("id", inviteId).eq("organization_id", orgId).is("accepted_at", null);
      if (error) throw error;
      return json({ status: "cancelled" });
    }

    if (action === "remove-member" && req.method === "DELETE") {
      if (!adminClient) return json({ error: "Team service is temporarily unavailable." }, 503);
      const orgId = url.searchParams.get("organization_id") || "";
      const memberId = url.searchParams.get("user_id") || "";
      const { data: actor, error: actorError } = await adminClient.from("organization_members")
        .select("role").eq("organization_id", orgId).eq("user_id", user.id).maybeSingle();
      if (actorError) throw actorError;
      if (!actor || !["owner","admin"].includes(actor.role) || memberId === user.id) return json({ error: "You do not have permission to remove this member." }, 403);
      const { data: target, error: targetError } = await adminClient.from("organization_members")
        .select("role").eq("organization_id", orgId).eq("user_id", memberId).maybeSingle();
      if (targetError) throw targetError;
      if (!target || target.role === "owner" || (target.role === "admin" && actor.role !== "owner")) return json({ error: "Only the workspace owner can remove an administrator; the owner cannot be removed." }, 403);
      const { error } = await adminClient.from("organization_members").delete().eq("organization_id", orgId).eq("user_id", memberId);
      if (error) throw error;
      return json({ status: "removed" });
    }

    if ((action === "company-capabilities" && (req.method === "GET" || req.method === "PUT"))) {
      const orgId = url.searchParams.get("organization_id") || "";
      if (!orgId || !adminClient) return json({ error: "A valid company workspace is required." }, 400);
      const { data: member, error: memberError } = await adminClient
        .from("organization_members").select("role")
        .eq("organization_id", orgId).eq("user_id", user.id).maybeSingle();
      if (memberError) throw memberError;
      if (!member) return json({ error: "Workspace membership required." }, 403);
      if (req.method === "GET") {
        const { data, error } = await adminClient.from("bidlens_company_capabilities")
          .select("id,organization_id,company_name,sectors,operating_regions,keywords,capabilities,certifications,annual_turnover,turnover_currency,updated_at")
          .eq("organization_id", orgId).maybeSingle();
        if (error) throw error;
        return json({ capabilities: data ?? null });
      }
      if (!["owner","admin"].includes(member.role)) return json({ error: "Workspace owner or administrator access required to edit the company profile." }, 403);
      const body = await req.json();
      const payload = {
        organization_id: orgId, created_by: user.id,
        company_name: String(body.company_name ?? "").trim().slice(0,160),
        sectors: String(body.sectors ?? "").trim().slice(0,1500),
        operating_regions: String(body.operating_regions ?? "").trim().slice(0,1000),
        keywords: String(body.keywords ?? "").trim().slice(0,1500),
        capabilities: String(body.capabilities ?? "").trim().slice(0,5000),
        certifications: String(body.certifications ?? "").trim().slice(0,2000),
        annual_turnover: body.annual_turnover === "" || body.annual_turnover == null ? null : Number(body.annual_turnover),
        turnover_currency: String(body.turnover_currency ?? "USD").trim().slice(0,3).toUpperCase() || "USD",
        updated_at: new Date().toISOString(),
      };
      if (payload.company_name.length < 2) return json({ error: "Company name must contain at least 2 characters." }, 400);
      if (payload.annual_turnover !== null && (!Number.isFinite(payload.annual_turnover) || payload.annual_turnover < 0)) return json({ error: "Annual turnover must be a non-negative number." }, 400);
      const { data, error } = await adminClient.from("bidlens_company_capabilities")
        .upsert(payload, { onConflict: "organization_id" })
        .select("id,organization_id,company_name,sectors,operating_regions,keywords,capabilities,certifications,annual_turnover,turnover_currency,updated_at").single();
      if (error) throw error;
      return json({ capabilities: data, status: "saved" });
    }

    if (action === "assess-tender" && req.method === "POST") {
      if (!adminClient) return json({ error: "Assessment service is temporarily unavailable." }, 503);
      const body = await req.json();
      const orgId = String(body.organization_id ?? "");
      const opportunityId = Number(body.opportunity_id);
      if (!orgId || !Number.isSafeInteger(opportunityId) || opportunityId <= 0) return json({ error: "A valid workspace and tender ID are required." }, 400);
      const { data: member, error: memberError } = await adminClient.from("organization_members")
        .select("role").eq("organization_id", orgId).eq("user_id", user.id).maybeSingle();
      if (memberError) throw memberError;
      if (!member) return json({ error: "Workspace membership required." }, 403);
      const [{ data: company, error: companyError }, { data: tender, error: tenderError }] = await Promise.all([
        adminClient.from("bidlens_company_capabilities").select("*").eq("organization_id", orgId).maybeSingle(),
        adminClient.from("opportunities").select("id,source,title,buyer,category,region,published_at,deadline,estimated_value,url,summary,status").eq("id", opportunityId).maybeSingle()
      ]);
      if (companyError || tenderError) throw companyError || tenderError;
      if (!company) return json({ error: "Complete the company capability profile before assessing tenders." }, 409);
      if (!tender) return json({ error: "Tender not found." }, 404);

      const tokens = (value: unknown) => String(value ?? "").toLowerCase().normalize("NFKD")
        .replace(/[\u0300-\u036f]/g,"").split(/[^\p{L}\p{N}]+/u).filter(x=>x.length>=3);
      const unique = (values: string[]) => [...new Set(values)];
      const companyTerms = unique([...tokens(company.sectors), ...tokens(company.keywords), ...tokens(company.capabilities)]);
      const tenderTerms = unique([...tokens(tender.title), ...tokens(tender.category), ...tokens(tender.summary)]);
      const matched = companyTerms.filter(x=>tenderTerms.includes(x));
      const unmatched = companyTerms.filter(x=>!tenderTerms.includes(x)).slice(0,20);
      const regionTerms = tokens(company.operating_regions);
      const tenderRegion = tokens(tender.region);
      const regionMatch = !regionTerms.length || regionTerms.some(x=>tenderRegion.includes(x));
      const deadlineDate = tender.deadline ? new Date(tender.deadline) : null;
      const deadlineValid = deadlineDate && Number.isFinite(deadlineDate.getTime()) && deadlineDate.getTime() >= Date.now();
      const deadlineUnknown = !tender.deadline;
      const statusClosed = String(tender.status).toLowerCase() !== "open" || (deadlineDate && Number.isFinite(deadlineDate.getTime()) && deadlineDate.getTime() < Date.now());
      const keywordScore = companyTerms.length ? Math.round(45 * matched.length / companyTerms.length) : 15;
      const regionScore = !regionTerms.length ? 10 : (regionMatch ? 20 : 0);
      const deadlineScore = statusClosed ? 0 : (deadlineUnknown ? 5 : 20);
      const dataScore = (tender.buyer ? 5 : 0) + (tender.category ? 5 : 0) + (tender.summary ? 5 : 0);
      const score = Math.max(0, Math.min(100, keywordScore + regionScore + deadlineScore + dataScore));
      const missing = [];
      if (!company.capabilities) missing.push("Add a detailed description of products, services and delivery capacity.");
      if (!company.certifications) missing.push("List mandatory quality, safety and industry certifications.");
      if (company.annual_turnover == null) missing.push("Add annual turnover; check whether the tender has a minimum financial threshold.");
      if (!tender.deadline) missing.push("Submission deadline is not present in the indexed record; verify the official notice.");
      if (!tender.summary) missing.push("Tender description is incomplete; open the official notice and obtain its full documents.");
      if (!regionMatch) missing.push("The tender country/region does not match the company's declared operating regions.");
      const strengths = [];
      if (matched.length) strengths.push("Matched capability terms: " + matched.slice(0,12).join(", "));
      if (regionMatch && regionTerms.length) strengths.push("The tender region matches a declared operating region.");
      if (tender.buyer) strengths.push("Buyer identity is available in the indexed record.");
      const risks = [];
      if (statusClosed) risks.push("The notice is marked closed or its indexed deadline has passed.");
      if (deadlineUnknown) risks.push("No submission deadline is indexed.");
      if (!regionMatch) risks.push("Geographic coverage mismatch.");
      if (!company.certifications) risks.push("Company certifications have not been provided; mandatory compliance cannot be checked.");
      if (score >= 70 && !statusClosed) {} 
      const readiness = statusClosed ? "weak_fit" : (score >= 70 ? "strong_fit" : (score >= 40 ? "review_required" : "weak_fit"));
      const assessment = {
        method: "explainable_rules_v1", generated_at: new Date().toISOString(),
        disclaimer: "Preliminary screening only. This is not legal, financial or procurement eligibility advice. Confirm every requirement in the official tender documents.",
        score_components: { keyword_match: keywordScore, geographic_fit: regionScore, deadline: deadlineScore, record_completeness: dataScore },
        matched_terms: matched.slice(0,30), other_company_terms: unmatched,
        strengths, risks, missing_information: missing,
        checklist: ["Confirm legal eligibility and country restrictions","Check mandatory certifications and licenses","Verify turnover, accounts and financial guarantees","Review technical specifications and delivery capacity","Check bid security, performance bond and insurance","Confirm submission format, language and portal requirements","Verify deadline and all addenda on the official notice"]
      };
      const { data: saved, error: saveError } = await adminClient.from("tender_assessments")
        .upsert({ organization_id: orgId, created_by: user.id, opportunity_id: opportunityId, fit_score: score, readiness, assessment },
          { onConflict: "organization_id,opportunity_id" })
        .select("id,fit_score,readiness,assessment,created_at").single();
      if (saveError) throw saveError;
      return json({ assessment: saved, tender: { id: tender.id, title: tender.title, url: tender.url } });
    }

    if (action === "assessment-history" && req.method === "GET") {
      const orgId = url.searchParams.get("organization_id") || "";
      if (!orgId || !adminClient) return json({ error: "A valid company workspace is required." }, 400);
      const { data: member, error: memberError } = await adminClient.from("organization_members")
        .select("role").eq("organization_id", orgId).eq("user_id", user.id).maybeSingle();
      if (memberError) throw memberError;
      if (!member) return json({ error: "Workspace membership required." }, 403);
      const { data, error } = await adminClient.from("tender_assessments")
        .select("id,opportunity_id,fit_score,readiness,assessment,created_at,opportunities(title,source,region,deadline,url)")
        .eq("organization_id", orgId).order("created_at", { ascending: false }).limit(50);
      if (error) throw error;
      return json({ assessments: data ?? [] });
    }

    if (req.method === "GET" && action === "plans") {
      const { data, error } = await client.from("plan_catalog").select("code,display_name,monthly_price_usd,features").eq("is_public", true).order("code");
      if (error) throw error;
      return json({ plans: data ?? [] });
    }

    if (req.method === "POST" && action === "create-organization") {
      const body = await req.json();
      if (!adminClient) return json({ error: "Workspace service is temporarily unavailable" }, 503);
      const { data, error } = await adminClient.rpc("create_bid_lens_organization_for_user", {
        target_user: user.id,
        org_name: String(body.name ?? ""),
      });
      if (error) throw error;
      return json({ organization_id: data, status: "created" }, 201);
    }

    if (req.method === "GET" && action === "saved-searches") {
      const orgId = url.searchParams.get("organization_id");
      if (!orgId) return json({ error: "organization_id is required" }, 400);
      const { data, error } = await client.from("saved_searches").select("*").eq("organization_id", orgId).order("created_at", { ascending: false });
      if (error) throw error;
      return json({ searches: data ?? [] });
    }

    if (req.method === "POST" && action === "save-search") {
      const body = await req.json();
      const { data, error } = await client.from("saved_searches").insert({
        organization_id: body.organization_id,
        created_by: user.id,
        name: String(body.name ?? ""),
        query: String(body.query ?? ""),
        region: String(body.region ?? ""),
        filters: body.filters && typeof body.filters === "object" ? body.filters : {},
      }).select("*").single();
      if (error) throw error;
      return json({ search: data }, 201);
    }

    if (req.method === "DELETE" && action === "delete-search") {
      const id = url.searchParams.get("id");
      if (!id) return json({ error: "id is required" }, 400);
      const { error } = await client.from("saved_searches").delete().eq("id", id);
      if (error) throw error;
      return json({ status: "deleted" });
    }
    if (req.method === "PATCH" && action === "update-search") {
      const body = await req.json();
      if (typeof body.id !== "string" || typeof body.is_active !== "boolean") return json({ error: "id and is_active are required" }, 400);
      const { data, error } = await client.from("saved_searches")
        .update({ is_active: body.is_active, updated_at: new Date().toISOString() })
        .eq("id", body.id).select("id,is_active").single();
      if (error) throw error;
      return json({ search: data });
    }


    if (req.method === "GET" && action === "alerts") {
      const orgId = url.searchParams.get("organization_id") || "";
      if (!orgId) return json({ error: "organization_id is required" }, 400);
      const { data, error } = await client.from("alert_events").select("id,organization_id,opportunity_id,title,body,source_url,read_at,created_at")
        .eq("organization_id", orgId).eq("user_id", user.id).order("created_at", { ascending: false }).limit(50);
      if (error) throw error;
      return json({ alerts: data ?? [] });
    }

    if (req.method === "POST" && action === "mark-alert-read") {
      const body = await req.json();
      if (!body.id || !body.organization_id) return json({ error: "Alert and company workspace are required." }, 400);
      const { error } = await client.from("alert_events").update({ read_at: new Date().toISOString() })
        .eq("id", body.id).eq("organization_id", body.organization_id).eq("user_id", user.id);
      if (error) throw error;
      return json({ status: "updated" });
    }

    if (req.method === "GET" && action === "preferences") {
      const { data, error } = await client.from("notification_preferences").select("email_enabled,frequency").eq("user_id", user.id).maybeSingle();
      if (error) throw error;
      return json({ preferences: data ?? { email_enabled: true, frequency: "daily" } });
    }

    if (req.method === "PATCH" && action === "preferences") {
      const body = await req.json();
      const frequency = ["instant","daily","weekly","off"].includes(body.frequency) ? body.frequency : "daily";
      const { data, error } = await client.from("notification_preferences").upsert({
        user_id: user.id,
        email_enabled: body.email_enabled !== false,
        frequency,
        updated_at: new Date().toISOString(),
      }, { onConflict: "user_id" }).select("email_enabled,frequency").single();
      if (error) throw error;
      return json({ preferences: data });
    }

    return json({ error: "Not found" }, 404);
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Unexpected error" }, 400);
  }
});
