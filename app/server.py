import os
import logging
from mcp.server.fastmcp import FastMCP
from mcp.server.transport_security import TransportSecuritySettings
from app.sources.ted import search_ted
from app.sources.world_bank import search_world_bank_notices
from starlette.requests import Request
from starlette.responses import HTMLResponse, JSONResponse
from app.remote import remote_health, remote_search, remote_sync
from app.db import (
    enqueue, list_queue, save_opportunity, list_opportunities,
    save_company_profile, list_company_profiles as get_company_profiles,
    match_opportunities_for_company, database_stats
)

mcp = FastMCP(
    "BidLens AI",
    transport_security=TransportSecuritySettings(
        enable_dns_rebinding_protection=True,
        allowed_hosts=["ahmedkarol-ai-mcp.onrender.com", "ahmedkarol-ai-mcp.onrender.com:*"],
    ),
)

@mcp.tool()
def project_status() -> dict:
    """Show BidLens AI project stage and enabled capabilities."""
    return {
        "project": "BidLens AI",
        "stage": "MVP foundation",
        "implemented": ["remote MCP server", "persistent Supabase procurement index", "public Supabase Edge API for health and search", "Supabase pg_cron six-hour ingestion schedule", "official TED Search API connector", "official World Bank Procurement Notices API connector", "global opportunity search", "interactive public tender search page", "GitHub Actions tests and Docker build validation", "Render deployment"],
        "official_sources_to_integrate": [
            {"name":"TED EU","country_scope":"European Union","url":"https://docs.ted.europa.eu/api/latest/search.html","access":"public search API; no key for published notices"},
            {"name":"SAM.gov","country_scope":"United States","url":"https://open.gsa.gov/api/get-opportunities-public-api/","access":"public API key required"},
            {"name":"UNGM","country_scope":"United Nations procurement","url":"https://developer.ungm.org/Article/GetNotices","access":"OAuth access token required"},
            {"name":"World Bank Procurement Notices","country_scope":"World Bank-financed projects across borrower countries","url":"https://search.worldbank.org/api/v2/procnotices","access":"official public API; no key required"},
            {"name":"HAICOP","country_scope":"Tunisia","url":"https://www.marchespublics.gov.tn/fr/appels-doffres","access":"integration pending; verify reuse terms"},
            {"name":"TUNEPS","country_scope":"Tunisia","url":"https://www.tuneps.tn/","access":"integration pending; verify access and reuse terms"}
        ],
        "important_limit": "Tender records are stored persistently in Supabase and refreshed by a Supabase pg_cron job every six hours. Company profiles and the video content queue still use local SQLite and are not persistent on Render free. Authentication, customer accounts, email alerts, billing, AI document extraction and bid submission are not implemented.",
    }

@mcp.tool()
def list_supported_sources() -> list:
    """List global procurement sources and their current integration status."""
    return [
        {"name":"TED EU","coverage":"European Union","url":"https://docs.ted.europa.eu/api/latest/search.html","access":"Public search API; no key for published notices","integration_status":"implemented (Supabase Edge Function plus six-hour pg_cron schedule)"},
        {"name":"SAM.gov","coverage":"United States","url":"https://open.gsa.gov/api/get-opportunities-public-api/","access":"Public API key required","integration_status":"planned"},
        {"name":"UNGM","coverage":"United Nations procurement","url":"https://developer.ungm.org/Article/GetNotices","access":"OAuth access token required","integration_status":"planned"},
        {"name":"World Bank","coverage":"World Bank-financed projects in 100+ borrower countries","url":"https://search.worldbank.org/api/v2/procnotices","access":"Official public API; no key required","integration_status":"implemented (Supabase Edge Function plus six-hour pg_cron schedule)"},
        {"name":"HAICOP / TUNEPS","coverage":"Tunisia","url":"https://www.tuneps.tn/","access":"Verify access and reuse terms","integration_status":"planned"}
    ]

@mcp.tool()
def sync_ted_opportunities(query: str = "publication-date>=today(-7) SORT BY publication-date DESC", limit: int = 100, page: int = 1, max_pages: int = 5) -> dict:
    """Trigger the shared, rate-limited TED and World Bank import into persistent Supabase storage."""
    return remote_sync()


@mcp.tool()
def sync_world_bank_opportunities(query: str = "", country: str = "", limit: int = 100, pages: int = 2, offset: int = 0) -> dict:
    """Trigger the shared, rate-limited TED and World Bank import into persistent Supabase storage."""
    return remote_sync()


@mcp.tool()
def add_opportunity(source: str, source_id: str, title: str, url: str,
                    buyer: str = "", category: str = "", region: str = "",
                    published_at: str = "", deadline: str = "",
                    estimated_value: str = "", summary: str = "") -> dict:
    """Save a public procurement opportunity using its public source URL."""
    return save_opportunity({
        "source":source, "source_id":source_id, "title":title, "url":url,
        "buyer":buyer, "category":category, "region":region,
        "published_at":published_at, "deadline":deadline,
        "estimated_value":estimated_value, "summary":summary, "status":"open"
    })

@mcp.tool()
def search_opportunities(query: str = "", region: str = "", limit: int = 50) -> dict:
    """Search the persistent Supabase-backed global procurement index."""
    return remote_search(query, region, limit)

@mcp.tool()
def sync_global_opportunities() -> dict:
    """Trigger the rate-limited global TED and World Bank sync stored in Supabase."""
    return remote_sync()

@mcp.tool()
def create_company_profile(name: str, sectors: str, regions: str = "",
                           keywords: str = "", email: str = "") -> dict:
    """Create a buyer profile to match relevant opportunities."""
    profile_id=save_company_profile(name,sectors,regions,keywords,email)
    return {"id":profile_id,"status":"created"}

@mcp.tool()
def list_company_profiles() -> list:
    """List saved company profiles."""
    return get_company_profiles()


@mcp.tool()
def match_opportunities_for_company_profile(profile_id: int, limit: int = 100) -> list:
    """Rank open tenders against a saved company profile using transparent keyword overlap."""
    return match_opportunities_for_company(profile_id, limit)



@mcp.tool()
def database_health() -> dict:
    """Check the persistent Supabase data API without exposing credentials."""
    return remote_health()

@mcp.tool()
def database_overview() -> dict:
    """Return persistent procurement index counts and sync status from Supabase."""
    return remote_health()

@mcp.tool()
def create_content_brief(topic: str, fmt: str = "long", audience: str = "الجمهور العربي") -> dict:
    """Create an Arabic faceless video production brief."""
    if not topic.strip() or fmt not in ("long", "short"):
        raise ValueError("topic is required; fmt must be long or short")
    return {"channel":"AhmedKarol","topic":topic.strip(),"format":fmt,"audience":audience,
            "language":"Arabic","visual_style":"مشاهد واقعية دون ظهور إنسان",
            "voice":"تعليق صوتي عربي رجالي احترافي"}

@mcp.tool()
def enqueue_content(title: str, brief: str, fmt: str = "long") -> dict:
    """Add a video brief to the legacy content queue; does not publish it."""
    if not title.strip() or not brief.strip() or fmt not in ("long","short"):
        raise ValueError("valid title, brief and format are required")
    return {"id":enqueue(title.strip(),fmt,brief.strip()),"status":"queued"}

@mcp.tool()
def list_content_queue(limit: int = 50) -> list:
    """List queued video content."""
    return list_queue(limit)

def run_scheduled_sync() -> dict:
    """Ask Supabase to run the rate-limited global procurement refresh."""
    return remote_sync()



@mcp.custom_route("/", methods=["GET"])
async def landing_page(request: Request) -> HTMLResponse:
    """Public BidLens AI product landing page."""
    return HTMLResponse("""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="description" content="BidLens AI discovers public procurement opportunities and helps businesses find tenders that fit.">
<title>BidLens AI — Find the right tender</title>
<style>
:root{color-scheme:dark;--bg:#07111f;--panel:#0d1b2c;--line:#1d344b;--text:#edf5ff;--muted:#9bb0c5;--accent:#69e0bd}
*{box-sizing:border-box}body{margin:0;background:radial-gradient(ellipse at 75% 0%,#153b4a 0,transparent 38%),var(--bg);color:var(--text);font:16px/1.6 Inter,system-ui,sans-serif}
a{color:inherit}.wrap{max-width:1100px;margin:auto;padding:26px 22px}.nav{display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid var(--line);padding-bottom:18px}.brand{font-weight:800;letter-spacing:.3px;font-size:20px}.brand b{color:var(--accent)}.pill{border:1px solid #285c57;color:var(--accent);border-radius:99px;padding:5px 12px;font-size:12px}
.hero{padding:90px 0 66px;max-width:780px}.eyebrow{color:var(--accent);font-weight:700;letter-spacing:1.5px;text-transform:uppercase;font-size:12px}h1{font-size:clamp(42px,7vw,72px);line-height:1.04;letter-spacing:-2px;margin:18px 0}p{color:var(--muted)}.hero p{font-size:19px;max-width:650px}.actions{display:flex;gap:12px;flex-wrap:wrap;margin-top:30px}.btn{display:inline-block;text-decoration:none;border-radius:10px;padding:12px 18px;font-weight:700;background:var(--accent);color:#062019}.btn.secondary{background:transparent;color:var(--text);border:1px solid var(--line)}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px;margin:30px 0 70px}.card{background:linear-gradient(145deg,#10243a,#0b1727);border:1px solid var(--line);border-radius:16px;padding:22px}.card strong{display:block;font-size:18px;margin-bottom:7px}.card p{margin:0;font-size:14px}.section{padding:28px 0 54px}.section h2{font-size:30px;letter-spacing:-.5px}.sources{display:flex;gap:10px;flex-wrap:wrap}.source{border:1px solid var(--line);padding:9px 14px;border-radius:9px;color:#c4d4e5}.foot{border-top:1px solid var(--line);padding:22px 0;color:var(--muted);font-size:13px}
[dir=rtl]{font-family:Tahoma,Arial,sans-serif}@media(max-width:600px){.hero{padding:60px 0 45px}.nav{gap:10px}#search-form{grid-template-columns:1fr!important}}
</style></head><body><main class="wrap">
<header class="nav"><div class="brand">BidLens <b>AI</b></div><span class="pill">GLOBAL PROCUREMENT INTELLIGENCE</span><a class="pill" href="/app">Customer workspace</a></header>
<section class="hero"><div class="eyebrow">A clearer way to find opportunity</div>
<h1>Find the right tender.<br><span style="color:var(--accent)">Before it passes you by.</span></h1>
<p>BidLens AI brings public procurement opportunities into one searchable workspace, helping businesses discover relevant tenders, understand deadlines and focus on opportunities that fit their capabilities.</p>
<div class="actions"><a class="btn" href="/app">Open customer workspace</a><a class="btn secondary" href="#how">Explore the platform</a></div>
</section>
<section class="grid" id="how"><article class="card"><strong>Discover</strong><p>Search public procurement notices from official sources in one place.</p></article><article class="card"><strong>Match</strong><p>Compare tender keywords, sectors and locations with a company profile.</p></article><article class="card"><strong>Prioritize</strong><p>Review deadlines, buyers and source documents before deciding to bid.</p></article><article class="card"><strong>Stay informed</strong><p>Build a repeatable workflow for tracking new opportunities.</p></article></section>
<section class="section" id="live-search">
<div class="eyebrow">Live procurement index</div><h2>Search real opportunities</h2>
<p>Search the persistent index collected from official TED and World Bank sources.</p>
<form id="search-form" style="display:grid;grid-template-columns:2fr 1fr auto;gap:10px;margin:22px 0">
<input id="search-q" aria-label="Keywords" placeholder="Keywords, service, construction…" style="min-width:0;padding:13px;border-radius:9px;border:1px solid var(--line);background:#0d1b2c;color:var(--text)">
<input id="search-region" aria-label="Country or region" placeholder="Country / region" style="min-width:0;padding:13px;border-radius:9px;border:1px solid var(--line);background:#0d1b2c;color:var(--text)">
<button class="btn" type="submit" style="border:0;cursor:pointer">Search</button></form>
<div id="search-status" role="status" aria-live="polite">Loading latest opportunities…</div>
<div id="search-results" class="grid" style="margin:18px 0 35px"></div>
</section>
<section class="section"><div class="eyebrow">Official data connections</div><h2>Built on public procurement sources</h2><div class="sources"><span class="source">TED · European Union</span><span class="source">World Bank · Global projects</span><span class="source">More sources planned</span></div><p>Always verify eligibility, documents and deadlines on the issuing authority's official notice.</p></section>
<footer class="foot">© 2026 BidLens AI · Independent procurement discovery tool. World Bank Procurement Notices data is attributed to the World Bank and used under CC BY 4.0. Not affiliated with TED or the World Bank.</footer>
</main>
<script>
(function(){
 const form=document.getElementById("search-form"), status=document.getElementById("search-status"), results=document.getElementById("search-results");
 const esc=(v)=>String(v??"").slice(0,500);
 async function search(){
  status.textContent="Searching the live procurement index…"; results.replaceChildren();
  const p=new URLSearchParams({q:document.getElementById("search-q").value,region:document.getElementById("search-region").value,limit:"30"});
  try{
   const r=await fetch("/api/opportunities?"+p.toString(),{headers:{"Accept":"application/json"}});
   if(!r.ok) throw new Error("Search service unavailable ("+r.status+")");
   const data=await r.json(); status.textContent=(data.count||0)+" opportunities found";
   for(const item of (data.opportunities||[])){
    const card=document.createElement("article"); card.className="card";
    const title=document.createElement("strong"); title.textContent=esc(item.title);
    const meta=document.createElement("p"); meta.textContent=[item.source,item.region,item.buyer].filter(Boolean).join(" · ");
    const deadline=document.createElement("p"); deadline.textContent=item.deadline?("Deadline: "+esc(item.deadline)):"Deadline not listed";
    const link=document.createElement("a"); link.href=esc(item.url); link.target="_blank"; link.rel="noopener noreferrer"; link.textContent="View official notice ↗"; link.style.color="var(--accent)";
    card.append(title,meta,deadline,link); results.append(card);
   }
   if(!data.count) status.textContent="No matching notices. Try broader keywords or another region.";
  }catch(e){status.textContent=e.message; }
 }
 form.addEventListener("submit",e=>{e.preventDefault();search()}); search();
})();
</script></body></html>""")


@mcp.custom_route("/app", methods=["GET"])
async def customer_portal(request: Request) -> HTMLResponse:
    """Authenticated customer workspace for BidLens AI."""
    return HTMLResponse("""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>BidLens AI Workspace</title><script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script><style>
body{margin:0;background:#07111f;color:#eef6ff;font:16px system-ui}.wrap{max-width:850px;margin:35px auto;padding:20px}.card{background:#10243a;border:1px solid #294158;border-radius:14px;padding:20px;margin:15px 0}input,button{padding:12px;margin:5px;border-radius:8px;border:1px solid #294158}input{background:#081625;color:white}button{background:#69e0bd;color:#062019;font-weight:bold;cursor:pointer}a{color:#69e0bd}.muted{color:#9db1c7}.hidden{display:none}
</style></head><body><main class="wrap"><h1>BidLens AI — Customer Workspace</h1><p class="muted">Sign in to your BidLens AI owner account to manage your company workspace and tender searches.</p>
<section id="auth" class="card"><input id="email" type="email" placeholder="Email"><input id="password" type="password" placeholder="Password (8+ characters)"><input id="name" placeholder="Full name (new accounts)"><br><button id="login">Sign in</button><button id="signup">Create account</button><button id="reset">Forgot password?</button></section>
<p id="msg" role="status" aria-live="polite"></p>
<section id="recovery" class="card hidden"><h2>Set a new password</h2><input id="new-password" type="password" placeholder="New password (8+ characters)"><button id="update-password">Save new password</button></section>
<section id="app" class="hidden"><button id="logout">Sign out</button><div class="card"><h2>Company workspace</h2><input id="org" placeholder="Company name"><button id="create">Create workspace</button><select id="orgs"></select><p id="plan" class="muted"></p></div>
<div class="card"><h2>Save a tender search</h2><input id="sname" placeholder="Search name"><input id="query" placeholder="Keywords"><input id="region" placeholder="Country / region"><button id="save">Save search</button><div id="searches"></div><h2>Alerts</h2><button id="refresh-alerts">Refresh alerts</button><div id="alerts" class="muted">No alerts yet.</div></div></section>
<p><a href="/">Return to public tender search</a></p></main>
<script>
(function(){
const SUPABASE_URL="https://kqnlpbqmlxwcjvaqujic.supabase.co",KEY="sb_publishable_-3zRygb7xSJwmWaqfdh4wA_Q3sRF-LA",API=SUPABASE_URL+"/functions/v1/customer-portal",APP_URL="https://ahmedkarol-ai-mcp.onrender.com";
const sb=window.supabase.createClient(SUPABASE_URL,KEY);let token="",orgId="",members=[];
const $=id=>document.getElementById(id),msg=t=>$("msg").textContent=t;
async function api(action,method,body,params){const u=new URL(API);u.searchParams.set("action",action);Object.entries(params||{}).forEach(([k,v])=>u.searchParams.set(k,v));const r=await fetch(u,{method:method||"GET",headers:{apikey:KEY,Authorization:"Bearer "+token,"Content-Type":"application/json"},body:body?JSON.stringify(body):undefined});const d=await r.json();if(!r.ok)throw Error(d.error||"Request failed");return d}
async function load(){const d=await api("bootstrap");members=d.memberships||[];$("orgs").replaceChildren();members.forEach(m=>{const o=document.createElement("option");o.value=m.organization_id;o.textContent=m.organizations.name+" ("+m.role+")";$("orgs").append(o)});orgId=members.length?members[0].organization_id:"";if(orgId){$("orgs").value=orgId;await loadSearches();await loadAlerts()}const p=await api("plans");$("plan").textContent="Available plans: "+p.plans.map(x=>x.display_name).join(", ")+" — pricing and checkout are not yet configured."}
async function loadSearches(){const d=await api("saved-searches","GET",null,{organization_id:orgId});$("searches").replaceChildren();(d.searches||[]).forEach(s=>{const p=document.createElement("p");p.textContent=s.name+" — "+s.query+" — "+s.region;$("searches").append(p)})}
async function loadAlerts(){const d=await api("alerts");$("alerts").replaceChildren();if(!(d.alerts||[]).length){$("alerts").textContent="No alerts yet. New matches are checked during scheduled refresh.";return}(d.alerts||[]).forEach(a=>{const p=document.createElement("p");p.textContent=a.title+" — "+a.body;$("alerts").append(p)})}
async function enter(s){token=s.access_token;$("auth").classList.add("hidden");$("recovery").classList.add("hidden");$("app").classList.remove("hidden");await load()}
$("login").onclick=async()=>{try{const {data,error}=await sb.auth.signInWithPassword({email:$("email").value,password:$("password").value});if(error)throw error;await enter(data.session)}catch(e){msg(e.message)}};
$("signup").onclick=async()=>{try{const {data,error}=await sb.auth.signUp({email:$("email").value,password:$("password").value,options:{emailRedirectTo:APP_URL+"/app",data:{full_name:$("name").value}}});if(error)throw error;if(data.session)await enter(data.session);else msg("Confirmation email sent. Open the confirmation link, then return to this website and sign in.")}catch(e){msg(e.message)}};
$("reset").onclick=async()=>{try{const email=$("email").value.trim();if(!email)throw Error("Enter your account email first.");const {error}=await sb.auth.resetPasswordForEmail(email,{redirectTo:APP_URL+"/app"});if(error)throw error;msg("Password reset email sent. Open its link to set a new password.")}catch(e){msg(e.message)}};
$("update-password").onclick=async()=>{try{const password=$("new-password").value;if(password.length<8)throw Error("Use at least 8 characters.");const {error}=await sb.auth.updateUser({password});if(error)throw error;msg("Password updated.");const {data}=await sb.auth.getSession();if(data.session)await enter(data.session)}catch(e){msg(e.message)}};
let recovering=false;
sb.auth.onAuthStateChange((event,session)=>{if(event==="PASSWORD_RECOVERY"){recovering=true;token=session?.access_token||"";$("auth").classList.add("hidden");$("app").classList.add("hidden");$("recovery").classList.remove("hidden");msg("Choose a new password for your account.")}});
$("logout").onclick=async()=>{await sb.auth.signOut();token="";$("app").classList.add("hidden");$("auth").classList.remove("hidden")};
$("create").onclick=async()=>{try{await api("create-organization","POST",{name:$("org").value});await load()}catch(e){msg(e.message)}};
$("orgs").onchange=async()=>{orgId=$("orgs").value;await loadSearches();await loadAlerts()};
$("refresh-alerts").onclick=async()=>{try{await loadAlerts()}catch(e){msg(e.message)}};
$("save").onclick=async()=>{try{if(!orgId)throw Error("Create a workspace first.");await api("save-search","POST",{organization_id:orgId,name:$("sname").value,query:$("query").value,region:$("region").value});await loadSearches()}catch(e){msg(e.message)}};
sb.auth.getSession().then(({data})=>{if(data.session&&!recovering)enter(data.session).catch(e=>msg(e.message))});
})();
</script></body></html>""")

@mcp.custom_route("/health", methods=["GET"])
async def health_check(request: Request) -> JSONResponse:
    """Health endpoint for Render monitoring."""
    try:
        stats = remote_health()
        return JSONResponse({"status":"ok","service":"BidLens AI","database":"supabase_edge_api",
                             "storage":"persistent_supabase","counts":stats})
    except Exception as exc:
        logging.exception("Health check Supabase API failure")
        return JSONResponse({"status":"degraded","service":"BidLens AI",
                             "database":"error","error":type(exc).__name__}, status_code=503)

@mcp.custom_route("/api/opportunities", methods=["GET"])
async def opportunities_api(request: Request) -> JSONResponse:
    """Search live opportunities from the persistent Supabase index."""
    try:
        q = request.query_params.get("q", "")
        region = request.query_params.get("region", "")
        limit = min(100, max(1, int(request.query_params.get("limit", "50"))))
        return JSONResponse(remote_search(q, region, limit))
    except Exception as exc:
        logging.exception("Opportunity search failed")
        return JSONResponse({"status":"error","error":type(exc).__name__}, status_code=502)

if __name__ == "__main__":
    from app.scheduler import start_scheduler
    start_scheduler(run_scheduled_sync)
    mcp.settings.host="0.0.0.0"
    mcp.settings.port=int(os.getenv("PORT","10000"))
    mcp.settings.streamable_http_path="/mcp"
    mcp.run(transport="streamable-http")
