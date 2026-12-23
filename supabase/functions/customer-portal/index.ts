import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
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
      return json({ user: { id: user.id, email: user.email }, profile, memberships: memberships ?? [], subscriptions: subscriptions ?? [], is_platform_admin: platformAdmin });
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
        adminClient.from("organizations").select("id,name,created_at").order("created_at", { ascending: false }).limit(100),
        adminClient.from("organization_members").select("organization_id,user_id,role"),
        adminClient.from("subscriptions").select("organization_id,plan_code,status"),
        adminClient.from("saved_searches").select("id", { count: "exact", head: true }),
        adminClient.from("alert_events").select("id", { count: "exact", head: true }),
        adminClient.from("sync_control").select("last_started_at,last_finished_at,last_status,last_error").eq("id", true).maybeSingle(),
      ]);
      if (orgError || memberError || subError || syncError) throw orgError || memberError || subError || syncError;
      return json({ metrics: { opportunities: opportunityCount ?? 0, organizations: organizations?.length ?? 0, members: memberships?.length ?? 0, searches: searchCount ?? 0, alerts: alertCount ?? 0 }, organizations: organizations ?? [], memberships: memberships ?? [], subscriptions: subscriptions ?? [], sync: syncState ?? null });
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
      const { data, error } = await client.from("alert_events").select("id,organization_id,opportunity_id,title,body,source_url,read_at,created_at").eq("user_id", user.id).order("created_at", { ascending: false }).limit(50);
      if (error) throw error;
      return json({ alerts: data ?? [] });
    }

    if (req.method === "POST" && action === "mark-alert-read") {
      const body = await req.json();
      const { error } = await client.from("alert_events").update({ read_at: new Date().toISOString() }).eq("id", body.id).eq("user_id", user.id);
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
