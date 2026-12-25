import os
import logging
from mcp.server.fastmcp import FastMCP
from mcp.server.transport_security import TransportSecuritySettings
from starlette.requests import Request
from starlette.responses import HTMLResponse, JSONResponse
from app.remote import remote_health, remote_search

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
        "stage": "Global procurement beta",
        "implemented": ["remote MCP server", "persistent Supabase procurement index", "public Supabase Edge API for health and search", "Supabase pg_cron six-hour ingestion schedule", "official TED Search API connector", "official BOAMP France public procurement API connector", "official CanadaBuys federal procurement CSV connector", "official World Bank Procurement Notices API connector", "SAM.gov public opportunities API adapter (key-gated)", "scanned-PDF visual OCR implementation (provider key validation pending)", "UK Contracts Finder OCDS connector via Supabase pg_net and pg_cron", "UK Find a Tender OCDS connector via Supabase pg_net and pg_cron", "global opportunity search", "interactive public tender search page", "GitHub Actions tests and Docker build validation", "Render-hosted MCP transport"],
        "official_sources_to_integrate": [
            {"name":"TED EU","country_scope":"European Union","url":"https://docs.ted.europa.eu/api/latest/search.html","access":"public search API; no key for published notices"},
            {"name":"BOAMP","country_scope":"France","url":"https://boamp-datadila.opendatasoft.com/api/explore/v2.1/catalog/datasets/boamp/records","access":"official free open-data API; automated seven-day open-notice ingestion with persistent pagination"},
            {"name":"CanadaBuys","country_scope":"Canada (federal)","url":"https://open.canada.ca/data/en/dataset/6abd20d4-7a1c-4b38-baa2-9525d0bb2fd2","access":"official daily new-notice CSV under Open Government Licence - Canada; automated ingestion of newly published federal notices"},
            {"name":"UK Contracts Finder","country_scope":"United Kingdom","url":"https://www.contractsfinder.service.gov.uk/Published/Notices/OCDS/Search","access":"official public OCDS API; no key; ingestion active"},
            {"name":"UK Find a Tender","country_scope":"United Kingdom","url":"https://www.find-tender.service.gov.uk/api/1.0/ocdsReleasePackages","access":"official public OCDS API; no key; ingestion active"},
            {"name":"SAM.gov","country_scope":"United States","url":"https://open.gsa.gov/api/get-opportunities-public-api/","access":"public API key required; adapter deployed and awaiting SAM_GOV_API_KEY"},
            {"name":"UNGM","country_scope":"United Nations procurement","url":"https://developer.ungm.org/Article/GetNotices","access":"OAuth authorization-code flow requires Secretariat-issued client registration, a user grant and refresh token"},
            {"name":"World Bank Procurement Notices","country_scope":"World Bank-financed projects across borrower countries","url":"https://search.worldbank.org/api/v2/procnotices","access":"official public API; no key required"},
            {"name":"HAICOP","country_scope":"Tunisia","url":"https://www.marchespublics.gov.tn/fr/appels-doffres","access":"no public API contract verified; authorized interface or documented feed required"},
            {"name":"TUNEPS","country_scope":"Tunisia","url":"https://www.tuneps.tn/","access":"no public API contract verified; authorized interface or documented feed required"}
        ],
        "important_limit": "Live ingestion currently covers TED (European Union), BOAMP (France), CanadaBuys (Canadian federal procurement), World Bank-financed procurement (international borrower countries), UK Contracts Finder and UK Find a Tender. This is not every public tender worldwide. SAM.gov requires an API key; UNGM requires OAuth credentials; Tunisian HAICOP/TUNEPS access and reuse conditions need validation. Customer document storage UI exists in the Render app; RLS isolation has passed a simulated second-organization test, while real signed-in file-byte lifecycle testing remains pending. Visual OCR code is deployed through OpenAI Responses PDF input, but the configured OpenAI key returned HTTP 401 (invalid_api_key), so generative AI and OCR are disabled until a valid key is installed. Email delivery and subscription billing require provider accounts and credentials. Bid submission is not supported.",
    }

@mcp.tool()
def list_supported_sources() -> list:
    """List global procurement sources and their current integration status."""
    return [
        {"name":"TED EU","coverage":"European Union","url":"https://docs.ted.europa.eu/api/latest/search.html","access":"Public search API; no key for published notices","integration_status":"active; six-hour ingestion"},
        {"name":"BOAMP France","coverage":"France","url":"https://boamp-datadila.opendatasoft.com/api/explore/v2.1/catalog/datasets/boamp/records","access":"Official free open-data API","integration_status":"active; seven-day rolling open-notice backfill, paginated over scheduled runs"},
        {"name":"CanadaBuys","coverage":"Canada — federal government organizations","url":"https://open.canada.ca/data/en/dataset/6abd20d4-7a1c-4b38-baa2-9525d0bb2fd2","access":"Official daily open CSV; Open Government Licence - Canada","integration_status":"active daily new-notice feed; isolated hourly sync; 33 notices imported on 24 Dec 2026"},
        {"name":"SAM.gov","coverage":"United States","url":"https://open.gsa.gov/api/get-opportunities-public-api/","access":"Public API key required","integration_status":"adapter deployed; waiting SAM_GOV_API_KEY"},
        {"name":"UNGM","coverage":"United Nations procurement","url":"https://developer.ungm.org/Article/GetNotices","access":"OAuth authorization-code grant and Secretariat-issued client registration required","integration_status":"not configured; waiting client registration and user grant"},
        {"name":"World Bank","coverage":"World Bank-financed projects in 100+ borrower countries","url":"https://search.worldbank.org/api/v2/procnotices","access":"Official public API; no key required","integration_status":"implemented (Supabase Edge Function plus six-hour pg_cron schedule)"},
        {"name":"UK Contracts Finder","coverage":"United Kingdom public procurement","url":"https://www.contractsfinder.service.gov.uk/Published/Notices/OCDS/Search","access":"Official public OCDS API; no key required","integration_status":"active; six-hour fetch and ingestion"},
        {"name":"UK Find a Tender","coverage":"United Kingdom public procurement","url":"https://www.find-tender.service.gov.uk/api/1.0/ocdsReleasePackages","access":"Official public OCDS API; no key required","integration_status":"active; six-hour fetch and ingestion"},
        {"name":"HAICOP / TUNEPS","coverage":"Tunisia","url":"https://www.tuneps.tn/","access":"No documented public API contract verified; use only an authorized feed or interface","integration_status":"not configured; no documented public API endpoint"}
    ]




@mcp.tool()
def search_opportunities(query: str = "", region: str = "", limit: int = 50) -> dict:
    """Search the persistent Supabase-backed global procurement index."""
    return remote_search(query, region, limit)



@mcp.tool()
def database_health() -> dict:
    """Check the persistent Supabase data API without exposing credentials."""
    return remote_health()

@mcp.tool()
def database_overview() -> dict:
    """Return persistent procurement index counts and sync status from Supabase."""
    return remote_health()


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
<div class="actions"><a class="btn" href="/app">Create company account / sign in</a><a class="btn secondary" href="#how">Explore the platform</a></div>
</section>
<section class="grid" id="how"><article class="card"><strong>Discover</strong><p>Search public procurement notices from official sources in one place.</p></article><article class="card"><strong>Match</strong><p>Compare tender keywords, sectors and locations with a company profile.</p></article><article class="card"><strong>Prioritize</strong><p>Review deadlines, buyers and source documents before deciding to bid.</p></article><article class="card"><strong>Stay informed</strong><p>Build a repeatable workflow for tracking new opportunities.</p></article></section>
<section class="section" id="live-search">
<div class="eyebrow">Live procurement index</div><h2>Search real opportunities</h2>
<p>Search a persistent index of public notices collected from official TED, BOAMP France, CanadaBuys, World Bank, UK Contracts Finder and UK Find a Tender sources. Coverage is international but not yet exhaustive; additional country systems are being integrated.</p>
<form id="search-form" style="display:grid;grid-template-columns:2fr 1fr 1fr auto;gap:10px;margin:22px 0">
<input id="search-q" aria-label="Keywords" placeholder="Keywords, service, construction…" style="min-width:0;padding:13px;border-radius:9px;border:1px solid var(--line);background:#0d1b2c;color:var(--text)">
<input id="search-region" aria-label="Country or region" placeholder="Country / region" style="min-width:0;padding:13px;border-radius:9px;border:1px solid var(--line);background:#0d1b2c;color:var(--text)">
<select id="search-source" aria-label="Procurement source" style="min-width:0;padding:13px;border-radius:9px;border:1px solid var(--line);background:#0d1b2c;color:var(--text)"><option value="">All sources</option><option value="TED">TED · European Union</option><option value="BOAMP">BOAMP · France</option><option value="CanadaBuys">CanadaBuys · Canada</option><option value="World Bank">World Bank</option><option value="UK Contracts Finder">UK Contracts Finder</option><option value="UK Find a Tender">UK Find a Tender</option><option value="SAM.gov">SAM.gov · United States (awaiting API key)</option><option value="HAICOP">HAICOP · Tunisia (manual reference)</option></select>
<button class="btn" type="submit" style="border:0;cursor:pointer">Search</button></form>
<div id="search-status" role="status" aria-live="polite">Loading latest opportunities…</div>
<div id="search-results" class="grid" style="margin:18px 0 20px"></div>
<div id="search-pagination" style="display:flex;align-items:center;justify-content:center;gap:14px;margin:0 0 35px"><button id="search-prev" class="btn secondary" type="button" disabled>Previous</button><span id="search-page-label" class="muted small">Page 1</span><button id="search-next" class="btn secondary" type="button" disabled>Next</button></div>
</section>
<section class="section"><div class="eyebrow">Official data connections</div><h2>Built on public procurement sources</h2><div class="sources"><span class="source">TED · European Union</span><span class="source">BOAMP · France</span><span class="source">CanadaBuys · Canada</span><span class="source">World Bank · International projects</span><span class="source">UK Contracts Finder · United Kingdom</span><span class="source">UK Find a Tender · United Kingdom</span></div><p>Always verify eligibility, documents and deadlines on the issuing authority's official notice.</p></section>
<footer class="foot">© 2026 BidLens AI · Independent procurement discovery tool. World Bank Procurement Notices data is attributed to the World Bank and used under CC BY 4.0. Not affiliated with TED or the World Bank.</footer>
</main>
<script>
(function(){
 const form=document.getElementById("search-form"), status=document.getElementById("search-status"), results=document.getElementById("search-results");
 const source=document.getElementById("search-source"), prev=document.getElementById("search-prev"), next=document.getElementById("search-next"), pageLabel=document.getElementById("search-page-label");
 const pageSize=30; let offset=0,total=0;
 const esc=(v)=>String(v??"").slice(0,500);
 async function search(){
  status.textContent="Searching official procurement sources…"; results.replaceChildren();
  const p=new URLSearchParams({q:document.getElementById("search-q").value,region:document.getElementById("search-region").value,source:source.value,limit:String(pageSize),offset:String(offset)});
  try{
   const r=await fetch("/api/opportunities?"+p.toString(),{headers:{"Accept":"application/json"}});
   if(!r.ok) throw new Error("Search service unavailable ("+r.status+")");
   const data=await r.json(); total=data.count||0;
   const page=Math.floor(offset/pageSize)+1,pages=Math.max(1,Math.ceil(total/pageSize));
   status.textContent=total?total+" matching opportunities · showing "+(offset+1)+"–"+Math.min(total,offset+pageSize):"No matching notices. Try broader keywords or another region.";
   pageLabel.textContent="Page "+page+" of "+pages;
   prev.disabled=offset===0; next.disabled=offset+pageSize>=total;
   for(const item of (data.opportunities||[])){
    const card=document.createElement("article"); card.className="card";
    const title=document.createElement("strong"); title.textContent=esc(item.title);
    const meta=document.createElement("p"); meta.textContent=[item.source,item.region,item.buyer].filter(Boolean).join(" · ");
    const state=document.createElement("p"); state.className="small"; state.textContent=item.status==="review_required"?"Manual review required — no structured deadline was supplied":"Active notice — verify the source documents";
     const deadline=document.createElement("p"); deadline.textContent=item.deadline?("Submission deadline: "+esc(item.deadline)):"Deadline not listed — manual verification required";
    const published=document.createElement("p"); published.textContent=item.published_at?("Published: "+esc(item.published_at)):"";
    const link=document.createElement("a"); link.href=esc(item.url); link.target="_blank"; link.rel="noopener noreferrer"; link.textContent="Open official source ↗"; link.style.color="var(--accent)";
    card.append(title,meta,state,published,deadline,link); const assess=document.createElement("a"); assess.href="/app?opportunity_id="+encodeURIComponent(item.id); assess.textContent="Assess company fit ↗"; assess.style.cssText="display:inline-block;margin-left:14px;color:var(--accent)"; card.append(assess); results.append(card);
   }
  }catch(e){status.textContent=e.message;prev.disabled=true;next.disabled=true;}
 }
 form.addEventListener("submit",e=>{e.preventDefault();offset=0;search()});
 source.addEventListener("change",()=>{offset=0;search()});
 prev.addEventListener("click",()=>{offset=Math.max(0,offset-pageSize);search()});
 next.addEventListener("click",()=>{if(offset+pageSize<total){offset+=pageSize;search()}});
 search();
})();
</script></body></html>""")


@mcp.custom_route("/app", methods=["GET"])
async def customer_portal(request: Request) -> HTMLResponse:
    """Responsive authenticated BidLens AI owner workspace."""
    return HTMLResponse(r"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#081321"><title>BidLens AI | Owner Workspace</title>
<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>
<style>
:root{color-scheme:dark;--bg:#081321;--panel:#102238;--panel2:#132b43;--line:#29445d;--text:#eff6ff;--muted:#9bb0c5;--accent:#6be0bf;--gold:#e9c77a;--red:#ff8c8c;--shadow:0 18px 45px #0003}
*{box-sizing:border-box}body{margin:0;background:radial-gradient(ellipse at 70% -15%,#174052 0,transparent 36%),var(--bg);color:var(--text);font:15px/1.55 Inter,system-ui,-apple-system,Segoe UI,sans-serif}button,input,select{font:inherit}button{cursor:pointer}.hidden{display:none!important}.muted{color:var(--muted)}.small{font-size:12px}.wrap{max-width:1240px;margin:auto;padding:22px}.top{display:flex;align-items:center;justify-content:space-between;gap:18px;border-bottom:1px solid var(--line);padding:4px 0 18px}.brand{font-size:22px;font-weight:850;letter-spacing:-.7px}.brand span{color:var(--accent)}.topright{display:flex;align-items:center;gap:12px}.workspace-switcher{max-width:220px;min-width:130px;background:#091827;border:1px solid #34506a;border-radius:9px;padding:9px 10px;color:var(--text)}.pill{display:inline-flex;align-items:center;gap:6px;padding:6px 11px;border:1px solid #3a655f;border-radius:99px;color:var(--accent);font-size:12px;font-weight:700}.btn{border:0;border-radius:10px;padding:11px 15px;background:var(--accent);color:#052219;font-weight:800}.btn.secondary{background:#1b344c;color:var(--text);border:1px solid var(--line)}.btn.ghost{background:transparent;color:var(--muted);border:1px solid var(--line)}.btn.danger{background:#492d38;color:#ffd6d6}.layout{display:grid;grid-template-columns:230px minmax(0,1fr);gap:22px;margin-top:22px}.side{background:#0d1d2d;border:1px solid var(--line);border-radius:16px;padding:14px;height:max-content;position:sticky;top:14px}.sideuser{padding:10px 9px 17px;border-bottom:1px solid var(--line);margin-bottom:10px}.avatar{width:42px;height:42px;border-radius:13px;background:linear-gradient(135deg,#6be0bf,#4b91a4);color:#06251f;display:grid;place-items:center;font-weight:900;font-size:18px;margin-bottom:10px}.sideuser strong{display:block;overflow-wrap:anywhere}.navbtn{width:100%;text-align:left;border:0;background:transparent;color:var(--muted);padding:11px 12px;border-radius:9px;margin:2px 0}.navbtn.active,.navbtn:hover{background:#18354a;color:var(--text)}.navbtn.active{box-shadow:inset 3px 0 var(--accent)}main{min-width:0}.pagehead{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;margin:3px 0 20px}.pagehead h1{font-size:clamp(24px,4vw,34px);line-height:1.15;margin:0 0 7px;letter-spacing:-1px}.pagehead p{margin:0;color:var(--muted)}.grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}.card{background:linear-gradient(145deg,#122940,#0e2033);border:1px solid var(--line);border-radius:15px;padding:18px;box-shadow:var(--shadow);margin-bottom:14px}.metric .label{color:var(--muted);font-size:12px}.metric strong{display:block;font-size:27px;margin:5px 0}.metric small{color:var(--muted)}.sectiontitle{font-size:18px;margin:0 0 14px}.row{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}.fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.field{display:flex;flex-direction:column;gap:6px}.field label{color:var(--muted);font-size:12px}.field input,.field select,input{width:100%;min-width:0;background:#091827;border:1px solid #34506a;border-radius:9px;padding:12px;color:var(--text);outline:none}.field input:focus,input:focus{border-color:var(--accent)}.searchform{display:grid;grid-template-columns:1fr 1.4fr 1fr auto;gap:9px}.table{width:100%;border-collapse:collapse}.table td,.table th{padding:11px 8px;text-align:left;border-bottom:1px solid #294158;vertical-align:top}.table th{font-size:12px;color:var(--muted);font-weight:600}.item{padding:13px 0;border-bottom:1px solid #294158}.item:last-child{border-bottom:0}.item strong{display:block;margin-bottom:4px}.item a{color:var(--accent);text-decoration:none}.item p{margin:3px 0;color:var(--muted);font-size:13px}.empty{padding:22px;border:1px dashed #34506a;border-radius:12px;text-align:center;color:var(--muted)}.notice{padding:12px 14px;border:1px solid #426b64;background:#102c31;border-radius:10px;color:#b7f3df;margin:12px 0}.error{border-color:#784b54;background:#321f2b;color:#ffc9d0}.auth{max-width:470px;margin:9vh auto;background:#102238;border:1px solid var(--line);border-radius:18px;padding:26px;box-shadow:var(--shadow)}.auth h1{margin:0 0 7px;font-size:28px}.auth .field{margin:12px 0}.authactions{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px}.tools{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}.tool{display:block;padding:14px;border:1px solid var(--line);border-radius:11px;text-decoration:none;color:var(--text);background:#0b1b2b}.tool b{display:block;color:var(--accent);margin-bottom:4px}.footer{color:var(--muted);font-size:12px;text-align:center;padding:22px}.tag{font-size:11px;padding:3px 8px;border-radius:99px;background:#213b52;color:#c5d7e8}.tag.owner{background:#3a3422;color:var(--gold)}.mobilebar{display:none}
@media(max-width:850px){.layout{grid-template-columns:1fr}.side{position:static;display:flex;overflow:auto;gap:4px;padding:8px}.sideuser{display:none}.navbtn{white-space:nowrap;width:auto;margin:0}.grid{grid-template-columns:repeat(2,minmax(0,1fr))}.tools{grid-template-columns:1fr}.searchform{grid-template-columns:1fr 1fr}.searchform button{grid-column:1/-1}}
@media(max-width:520px){.wrap{padding:13px}.top{align-items:flex-start;flex-wrap:wrap}.topright{gap:6px;flex-wrap:wrap}.topright .pill{display:none}.workspace-switcher{max-width:160px}.grid{gap:8px}.card{padding:14px}.metric strong{font-size:23px}.fields,.searchform{grid-template-columns:1fr}.pagehead{display:block}.pagehead .btn{margin-top:12px}.table{font-size:13px}.table td,.table th{padding:9px 5px}.auth{margin:5vh 12px;padding:20px}}
</style></head><body>
<section id="auth" class="auth"><div class="brand">BidLens <span>AI</span></div><p class="muted">Secure access to your procurement workspace.</p><div id="authmsg" class="notice hidden" role="status"></div>
<div class="field"><label for="email">Business email</label><input id="email" type="email" autocomplete="username" placeholder="you@company.com"></div>
<div class="field"><label for="password">Password</label><input id="password" type="password" autocomplete="current-password" placeholder="Your password"></div>
<div id="namefield" class="field hidden"><label for="name">Full name</label><input id="name" autocomplete="name" placeholder="Your full name"></div><div id="companyfield" class="field hidden"><label for="signup-company">Company name</label><input id="signup-company" autocomplete="organization" placeholder="Your legal or trading company name"></div>
<div class="authactions"><button id="login" class="btn">Sign in</button><button id="signup" class="btn secondary">Create account</button><button id="reset" class="btn ghost">Reset password</button></div>
<p class="muted small">Your account and company workspace are protected by Supabase authentication.</p></section>
<section id="recovery" class="auth hidden"><div class="brand">BidLens <span>AI</span></div><h1>Set a new password</h1><div id="recoverymsg" class="notice hidden"></div><div class="field"><label>New password</label><input id="new-password" type="password" autocomplete="new-password"></div><button id="update-password" class="btn">Save password</button></section>
<div id="dashboard" class="wrap hidden">
<header class="top"><div class="brand">BidLens <span>AI</span></div><div class="topright"><select id="workspace-switcher" aria-label="Active company workspace" class="workspace-switcher"><option>Loading companies…</option></select><button id="add-workspace" class="btn secondary" type="button">+ Add company</button><span class="pill">COMPANY WORKSPACE</span><button id="logout" class="btn secondary">Sign out</button></div></header>
<div class="layout"><aside class="side"><div class="sideuser"><div class="avatar" id="avatar">A</div><strong id="side-name">Owner</strong><span class="muted small" id="side-email"></span><p><span class="tag owner" id="side-role">OWNER</span></p></div>
<button class="navbtn active" data-view="overview">Overview</button><button class="navbtn" data-view="searches">Saved searches</button><button class="navbtn" data-view="alerts">Alerts</button><button class="navbtn" data-view="documents">Tender documents</button><button class="navbtn" data-view="assistant">AI assistant</button><button class="navbtn" data-view="intelligence">Tender intelligence</button><button id="team-nav" class="navbtn hidden" data-view="team">Team & invitations</button><button class="navbtn" data-view="account">Account & settings</button><button class="navbtn" data-view="controls">Platform controls</button><button id="admin-nav" class="navbtn hidden" data-view="admin">Platform administration</button></aside>
<main><div id="globalmsg" class="notice hidden" role="status"></div>
<section id="view-overview" class="view"><div class="pagehead"><div><h1>Company dashboard</h1><p>Your selected company workspace, procurement activity and account status.</p></div><span class="tag" id="workspace-role-badge">Company member</span></div>
<div class="grid"><div class="card metric"><span class="label">Indexed opportunities</span><strong id="m-opps">—</strong><small>All connected procurement sources</small></div><div class="card metric"><span class="label">Saved searches</span><strong id="m-searches">—</strong><small>In your workspace</small></div><div class="card metric"><span class="label">Alerts</span><strong id="m-alerts">—</strong><small>In-app notifications</small></div><div class="card metric"><span class="label">Subscription</span><strong id="m-plan">Free</strong><small id="m-status">Active</small></div></div>
<div class="card"><div class="row"><div><h2 class="sectiontitle">Your account</h2><p class="muted small">Your platform identity and role in the selected company workspace.</p></div><span class="tag owner" id="identity-role">WORKSPACE OWNER</span></div><div class="fields"><div><span class="muted small">Account name</span><p id="profile-name">—</p></div><div><span class="muted small">Login email</span><p id="profile-email">—</p></div><div><span class="muted small">Company workspace</span><p id="profile-org">BidLens AI</p></div><div><span class="muted small">Workspace role</span><p id="profile-role">Owner</p></div></div></div>
<div class="card"><div class="row"><div><h2 class="sectiontitle">Company workspace</h2><p class="muted small">Switch between your company workspaces using the selector above.</p></div><span class="tag" id="workspace-plan">FREE PLAN</span></div><div id="workspace-summary">Loading workspace…</div><div id="create-box" class="hidden"><h3 class="sectiontitle">Add a company workspace</h3><p class="muted small">Each company gets a separate private workspace, team, searches, documents and assessments. You can manage multiple companies from the selector above.</p><div class="row"><input id="org" maxlength="160" placeholder="Company legal or trading name"><button id="create" class="btn">Create company workspace</button></div></div></div>
</section>
<section id="view-searches" class="view hidden"><div class="pagehead"><div><h1>Saved searches</h1><p>Save keywords and regions to track relevant procurement notices.</p></div></div><div class="card"><h2 class="sectiontitle">Create a search alert</h2><form id="saveform" class="searchform"><input id="sname" placeholder="Search name" required minlength="2"><input id="query" placeholder="Keywords e.g. construction, IT"><input id="region" placeholder="Country / region"><button class="btn">Save search</button></form></div><div class="card"><h2 class="sectiontitle">Your saved searches</h2><div id="searches-list"><div class="empty">Loading…</div></div></div></section>
<section id="view-alerts" class="view hidden"><div class="pagehead"><div><h1>Alerts centre</h1><p>New tender matches generated by the scheduled procurement refresh.</p></div><button id="refresh-alerts" class="btn secondary">Refresh</button></div><div class="card"><div id="alerts-list"><div class="empty">Loading…</div></div></div></section>
<section id="view-documents" class="view hidden"><div class="pagehead"><div><h1>Tender documents</h1><p>Securely store and manage tender files for your company workspace.</p></div></div><div class="card"><h2 class="sectiontitle">Upload a document</h2><p class="muted small">PDF, DOC, DOCX, XLS, XLSX, CSV and TXT · maximum 50 MB per file. Files are private to your workspace.</p><div class="fields"><div class="field"><label for="document-file">Choose file</label><input id="document-file" type="file" accept=".pdf,.doc,.docx,.xls,.xlsx,.csv,.txt"></div><div class="field"><label>&nbsp;</label><button id="upload-document" class="btn">Upload securely</button></div></div><div id="document-status" class="notice hidden" role="status"></div></div><div class="card"><div class="row"><h2 class="sectiontitle">Workspace documents</h2><button id="refresh-documents" class="btn secondary">Refresh</button></div><div id="documents-list"><div class="empty">Loading…</div></div><div id="document-analysis-result" class="notice hidden" style="margin-top:14px;white-space:pre-wrap"></div></div></section>
<section id="view-assistant" class="view hidden"><div class="pagehead"><div><h1>BidLens AI Copilot</h1><p>A private procurement assistant for this company workspace. Answers are grounded in your analysed documents and company profile.</p></div><button id="assistant-new" class="btn secondary" type="button">New conversation</button></div><div id="assistant-mode-note" class="notice" role="status">Checking AI configuration…</div><div class="card"><div id="assistant-messages" style="display:flex;flex-direction:column;gap:12px;min-height:220px;max-height:55vh;overflow:auto;padding:4px"><div class="empty">Ask about tender requirements, deadlines, guarantees, eligibility or your company profile.</div></div><form id="assistant-form" style="margin-top:16px"><div class="field"><label for="assistant-question">Your question</label><textarea id="assistant-question" rows="3" maxlength="5000" required placeholder="Example: What are the mandatory eligibility documents and bid security requirements?"></textarea></div><div class="row" style="margin-top:10px"><span class="muted small">The assistant cannot guarantee eligibility or replace the official tender notice.</span><button id="assistant-send" class="btn" type="submit">Send question</button></div></form></div></section>
<section id="view-intelligence" class="view hidden"><div class="pagehead"><div><h1>Tender intelligence</h1><p>Build your company capability profile and screen a tender against it.</p></div></div><div class="card"><h2 class="sectiontitle">Company capability profile</h2><p class="muted small">This profile is private to your company. Owners and administrators maintain it; all company members can use it to assess tenders.</p><form id="capability-form"><div class="fields"><div class="field"><label>Company name</label><input id="cap-company" required maxlength="160"></div><div class="field"><label>Business sectors</label><input id="cap-sectors" placeholder="Construction, IT, medical supplies"></div><div class="field"><label>Operating countries / regions</label><input id="cap-regions" placeholder="Tunisia, France, European Union"></div><div class="field"><label>Keywords</label><input id="cap-keywords" placeholder="Roads, software, solar panels"></div><div class="field"><label>Technical capabilities and delivery capacity</label><input id="cap-capabilities" placeholder="Products, services, equipment, team, experience"></div><div class="field"><label>Certifications and licences</label><input id="cap-certifications" placeholder="ISO, professional licences, registrations"></div><div class="field"><label>Annual turnover</label><input id="cap-turnover" type="number" min="0" step="0.01" placeholder="Optional"></div><div class="field"><label>Turnover currency</label><select id="cap-currency"><option>USD</option><option>TND</option><option>EUR</option><option>GBP</option></select></div></div><p><button class="btn" type="submit" id="save-capabilities">Save company profile</button></p></form><div id="capability-status" class="notice hidden"></div></div><div class="card"><h2 class="sectiontitle">Assess a tender</h2><p class="muted small">Open the public search, select “Assess fit”, or enter an indexed opportunity ID.</p><form id="assess-form" class="searchform"><input id="assess-opportunity-id" type="number" min="1" step="1" placeholder="Opportunity ID" required><button class="btn" type="submit">Assess company fit</button></form><div id="assessment-result" class="notice hidden"></div></div><div class="card"><div class="row"><h2 class="sectiontitle">Assessment history</h2><button id="refresh-assessments" class="btn secondary" type="button">Refresh</button></div><div id="assessments-list"><div class="empty">No assessments yet.</div></div></div></section>
<section id="view-team" class="view hidden"><div class="pagehead"><div><h1>Company team</h1><p>Invite colleagues to this company workspace without exposing other companies’ data.</p></div></div><div class="card"><h2 class="sectiontitle">Invite a teammate</h2><p class="muted small">Create a private invitation link valid for seven days. Copy it and send it to the invited person. The invitation is tied to their exact email address.</p><form id="invite-form"><div class="fields"><div class="field"><label for="invite-email">Business email</label><input id="invite-email" type="email" required maxlength="320" placeholder="colleague@company.com"></div><div class="field"><label for="invite-role">Workspace role</label><select id="invite-role"><option value="member">Member – normal workspace access</option><option value="admin">Administrator – manage team and company profile (owner only)</option></select></div></div><p><button class="btn" id="invite-submit" type="submit">Create invitation link</button></p></form><div id="invite-result" class="notice hidden"></div></div><div class="card"><div class="row"><h2 class="sectiontitle">Workspace members</h2><button id="refresh-team" class="btn secondary" type="button">Refresh</button></div><div id="team-members"><div class="empty">Loading team…</div></div></div><div class="card"><h2 class="sectiontitle">Pending invitations</h2><div id="team-invitations"><div class="empty">Loading invitations…</div></div></div></section>
<section id="view-account" class="view hidden"><div class="pagehead"><div><h1>Account & settings</h1><p>Manage your owner profile and notification preferences.</p></div></div><div class="card"><h2 class="sectiontitle">Personal profile</h2><div class="fields"><div class="field"><label>Full name</label><input id="edit-name"></div><div class="field"><label>Email address</label><input id="edit-email" disabled></div></div><button id="save-profile" class="btn">Save profile</button></div><div class="card"><h2 class="sectiontitle">Notification preferences</h2><div class="fields"><div class="field"><label>Email notifications</label><select id="email-enabled"><option value="true">Enabled</option><option value="false">Disabled</option></select></div><div class="field"><label>Frequency</label><select id="frequency"><option value="instant">Instant</option><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="off">Off</option></select></div></div><button id="save-prefs" class="btn">Save preferences</button><p class="muted small">Email delivery is not yet connected; these settings are stored for the notification rollout.</p></div></section>
<section id="view-controls" class="view hidden"><div class="pagehead"><div><h1>Platform controls</h1><p>Management consoles connected to your project infrastructure.</p></div></div><div class="card"><h2 class="sectiontitle">Your project access</h2><p class="muted">These are separate owner consoles. Sign in with the same provider accounts to manage source code, hosting and database settings.</p><div class="tools"><a class="tool" href="https://github.com/karwiahmed09-del/AhmedKarol-AI-" target="_blank" rel="noopener"><b>GitHub repository ↗</b><span class="small muted">Source code, commits, CI tests and migrations.</span></a><a class="tool" href="https://dashboard.render.com/web/srv-dclc87gn74is73a1il60" target="_blank" rel="noopener"><b>Render dashboard ↗</b><span class="small muted">Deployments, service status, logs and environment settings.</span></a><a class="tool" href="https://supabase.com/dashboard/project/kqnlpbqmlxwcjvaqujic" target="_blank" rel="noopener"><b>Supabase dashboard ↗</b><span class="small muted">Authentication, database, Edge Functions, storage and security.</span></a><a class="tool" href="https://supabase.com/dashboard/project/kqnlpbqmlxwcjvaqujic/auth/url-configuration" target="_blank" rel="noopener"><b>Authentication URL settings ↗</b><span class="small muted">Production Site URL and allowed redirect addresses.</span></a><a class="tool" href="https://github.com/karwiahmed09-del/AhmedKarol-AI-/blob/main/PROJECT_AUDIT_AR.md" target="_blank" rel="noopener"><b>Arabic project audit ↗</b><span class="small muted">What is active, what remains and the platform architecture.</span></a></div></div><div class="card"><h2 class="sectiontitle">Platform status</h2><div class="fields"><div><span class="muted small">Hosting</span><p>Render · Web and MCP runtime</p></div><div><span class="muted small">Database</span><p>Supabase · Postgres, Auth, Edge, Storage and Cron</p></div><div><span class="muted small">Source control</span><p>GitHub · main branch</p></div><div><span class="muted small">Procurement sources</span><p>TED + World Bank + UK sources + Tunisia reference</p></div><div><span class="muted small">Document storage</span><p>Private bucket · Upload UI pending</p></div></div></div></section>
<section id="view-admin" class="view hidden"><div class="pagehead"><div><h1>Platform administration</h1><p>Restricted control room for the platform owner, separate from company workspace ownership.</p></div><span class="tag owner">PLATFORM ADMIN</span></div>
<div class="grid"><div class="card metric"><span class="label">Opportunities</span><strong id="a-opps">—</strong><small>Indexed records</small></div><div class="card metric"><span class="label">Companies</span><strong id="a-orgs">—</strong><small>Registered workspaces</small></div><div class="card metric"><span class="label">Members</span><strong id="a-members">—</strong><small>Workspace memberships</small></div><div class="card metric"><span class="label">Saved searches / alerts</span><strong id="a-activity">—</strong><small>Searches / notifications</small></div></div>
<div class="card"><div class="row"><div><h2 class="sectiontitle">Data ingestion control</h2><p id="a-sync-state" class="muted small">Loading sync state…</p></div><button id="admin-sync" class="btn">Run data sync now</button></div><p class="muted small">Manual sync is restricted to the platform administrator and protected by a server-side credential.</p></div>
<div class="card"><h2 class="sectiontitle">Registered company workspaces</h2><div id="admin-orgs"><div class="empty">Loading…</div></div></div>
<div class="card"><h2 class="sectiontitle">Platform governance</h2><p class="muted">Platform administrators are stored separately from company owners. A company owner cannot access this console unless explicitly granted platform-admin status.</p></div>
</section>
</main></div><footer class="footer">BidLens AI · Owner workspace · Independent procurement discovery platform</footer></div>
<script>
(function(){
const SUPABASE_URL="https://kqnlpbqmlxwcjvaqujic.supabase.co",KEY="sb_publishable_-3zRygb7xSJwmWaqfdh4wA_Q3sRF-LA",API=SUPABASE_URL+"/functions/v1/customer-portal",APP_URL=window.location.origin;
const sb=window.supabase.createClient(SUPABASE_URL,KEY);let token="",orgId="",profile={},currentUser={},membership=null;
const $=id=>document.getElementById(id),show=(id,on)=>$(id).classList.toggle("hidden",!on),notice=(id,t,bad)=>{const e=$(id);e.textContent=t;e.classList.remove("hidden","error");if(bad)e.classList.add("error")};
async function api(action,method,body,params){const u=new URL(API);u.searchParams.set("action",action);Object.entries(params||{}).forEach(([k,v])=>u.searchParams.set(k,v));const r=await fetch(u,{method:method||"GET",headers:{apikey:KEY,Authorization:"Bearer "+token,"Content-Type":"application/json"},body:body?JSON.stringify(body):undefined});const d=await r.json();if(!r.ok)throw Error(d.error||"Request failed");return d}
const DOC_INTEL_API=SUPABASE_URL+"/functions/v1/document-intelligence";
async function documentIntel(action,body){const r=await fetch(DOC_INTEL_API,{method:"POST",headers:{apikey:KEY,Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify({action,organization_id:orgId,...body})});const d=await r.json();if(!r.ok)throw Error(d.error||"Document intelligence request failed");return d}
function setView(v){document.querySelectorAll(".view").forEach(x=>x.classList.add("hidden"));$("view-"+v).classList.remove("hidden");document.querySelectorAll(".navbtn").forEach(x=>x.classList.toggle("active",x.dataset.view===v));if(v==="searches")loadSearches();if(v==="alerts")loadAlerts();if(v==="documents")loadDocuments();if(v==="assistant")loadAssistantHistory().catch(e=>notice("globalmsg",e.message,true));if(v==="intelligence"){loadCapabilities();loadAssessmentHistory()}if(v==="team")loadTeam().catch(e=>notice("globalmsg",e.message,true));if(v==="admin")loadAdmin().catch(e=>notice("globalmsg",e.message,true))}
document.querySelectorAll(".navbtn").forEach(b=>b.onclick=()=>setView(b.dataset.view));
function authMessage(t,bad){notice("authmsg",t,bad)}
async function enter(session){token=session.access_token;show("auth",false);show("recovery",false);show("dashboard",true);await loadDashboard();const params=new URLSearchParams(window.location.search),inviteToken=params.get("invite"),tenderId=params.get("opportunity_id");if(inviteToken){try{const accepted=await api("accept-invitation","POST",{token:inviteToken});orgId=accepted.organization_id;localStorage.setItem("bidlens-active-org",orgId);await loadDashboard();notice("globalmsg","Invitation accepted. You have joined the company workspace.");params.delete("invite");const cleanUrl=window.location.pathname+(params.toString()?"?"+params.toString():"");history.replaceState({},document.title,cleanUrl)}catch(e){notice("globalmsg",e.message,true)}}if(tenderId){$("assess-opportunity-id").value=tenderId;setView("intelligence")}}
async function loadDashboard(){
 const d=await api("bootstrap");show("admin-nav",d.is_platform_admin===true);currentUser=d.user||{};profile=d.profile||{};const memberships=d.memberships||[];
 const remembered=localStorage.getItem("bidlens-active-org")||orgId;
 membership=memberships.find(m=>m.organization_id===remembered)||memberships.find(m=>m.role==="owner")||memberships[0]||null;show("team-nav",!!membership&&["owner","admin"].includes(membership.role));
 const switcher=$("workspace-switcher");switcher.replaceChildren();
 if(memberships.length){memberships.forEach(m=>{const o=m.organizations||{};const option=document.createElement("option");option.value=m.organization_id;option.textContent=(o.name||"Company workspace")+" · "+String(m.role||"member");switcher.append(option)});switcher.value=membership?.organization_id||"";switcher.disabled=memberships.length<2}
 else{const option=document.createElement("option");option.value="";option.textContent="No company workspace";switcher.append(option);switcher.disabled=true}
 $("side-name").textContent=profile.full_name||currentUser.email||"Account";$("side-email").textContent=currentUser.email||"";$("avatar").textContent=(profile.full_name||currentUser.email||"A").trim().charAt(0).toUpperCase();
 $("side-role").textContent=membership?String(membership.role).toUpperCase():"NO WORKSPACE";$("profile-name").textContent=profile.full_name||"Not set";$("profile-email").textContent=currentUser.email||"—";$("edit-name").value=profile.full_name||"";$("edit-email").value=currentUser.email||"";
 if(membership){orgId=membership.organization_id;localStorage.setItem("bidlens-active-org",orgId);const org=membership.organizations||{};$("profile-org").textContent=org.name||"Company workspace";$("profile-role").textContent=membership.role||"member";$("workspace-summary").textContent=(org.name||"Workspace")+" · "+String(membership.role||"member").toUpperCase();show("create-box",false);$("side-role").className="tag "+(membership.role==="owner"?"owner":"");$("identity-role").textContent=String(membership.role||"member").toUpperCase();$("identity-role").className="tag "+(membership.role==="owner"?"owner":"");$("workspace-role-badge").textContent=String(membership.role||"member").toUpperCase()+" · COMPANY";$("workspace-role-badge").className="tag "+(membership.role==="owner"?"owner":"");}
 else{orgId="";$("profile-org").textContent="No workspace";$("profile-role").textContent="—";$("workspace-summary").textContent="No workspace linked";$("org").value=currentUser.company_name||"";show("create-box",true);$("side-role").className="tag";$("identity-role").textContent="NO WORKSPACE";$("identity-role").className="tag";$("workspace-role-badge").textContent="NO COMPANY";$("workspace-role-badge").className="tag"}
 const plans=await api("plans");const sub=(d.subscriptions||[]).find(x=>x.organization_id===orgId);const plan=(plans.plans||[]).find(x=>x.code===(sub?.plan_code||"free"));$("m-plan").textContent=plan?.display_name||"Free";$("m-status").textContent=sub?.status||"Active";$("workspace-plan").textContent=(plan?.display_name||"FREE").toUpperCase()+" PLAN";
 const [health,searches,alerts,prefs]=await Promise.all([fetch("/health").then(r=>r.json()).catch(()=>({})),orgId?api("saved-searches","GET",null,{organization_id:orgId}):Promise.resolve({searches:[]}),orgId?api("alerts","GET",null,{organization_id:orgId}):Promise.resolve({alerts:[]}),api("preferences")]);
 $("m-opps").textContent=health.counts?.opportunities??"—";$("m-searches").textContent=(searches.searches||[]).length;$("m-alerts").textContent=(alerts.alerts||[]).length;
 $("email-enabled").value=String(prefs.preferences?.email_enabled!==false);$("frequency").value=prefs.preferences?.frequency||"daily";
 renderSearches(searches.searches||[]);renderAlerts(alerts.alerts||[]);
}
async function loadAdmin(){
 const d=await api("admin-overview");const m=d.metrics||{};
 $("a-opps").textContent=m.opportunities??0;$("a-orgs").textContent=m.organizations??0;$("a-members").textContent=m.members??0;$("a-activity").textContent=(m.searches??0)+" / "+(m.alerts??0);
 const sync=d.sync||{};$("a-sync-state").textContent="Last status: "+(sync.last_status||"unknown")+" · Last completed: "+(sync.last_finished_at||"not recorded")+(sync.last_error?" · Error: "+sync.last_error:"");
 const box=$("admin-orgs");box.replaceChildren();const subs=new Map((d.subscriptions||[]).map(x=>[x.organization_id,x]));
 if(!(d.organizations||[]).length){box.innerHTML='<div class="empty">No registered workspaces.</div>';return}
 (d.organizations||[]).forEach(o=>{const row=document.createElement("div");row.className="item";const title=document.createElement("strong");title.textContent=o.name;const meta=document.createElement("p");const members=(d.memberships||[]).filter(x=>x.organization_id===o.id);const sub=subs.get(o.id);meta.textContent=(o.owner_name||o.owner_email||"Owner not found")+" · "+(o.owner_email||"")+" · "+members.length+" members · "+(sub?.plan_code||"no plan")+" · "+(sub?.status||"unknown")+" · Created "+new Date(o.created_at).toLocaleDateString();row.append(title,meta);box.append(row)})
}
$("admin-sync").onclick=async()=>{const b=$("admin-sync");b.disabled=true;b.textContent="Sync running…";try{const d=await api("admin-sync","POST",{});const r=d.result||{};if(r.status==="success"){notice("globalmsg","مزامنة ناجحة: TED "+(r.ted_imported??0)+"، World Bank "+(r.world_bank_imported??0)+"، تنبيهات جديدة "+(r.alerts_created??0)+".")}else if(r.status==="rate_limited"){notice("globalmsg","تعذر بدء المزامنة: توجد عملية مزامنة أخرى قيد التنفيذ. حاول بعد انتهائها.")}else{notice("globalmsg","حالة المزامنة: "+(r.status||"غير معروفة")+(r.message?" — "+r.message:""),r.status==="error")}await loadAdmin()}catch(e){notice("globalmsg",e.message,true)}finally{b.disabled=false;b.textContent="Run data sync now"}};


async function loadTeam(){
 if(!orgId||!membership||!["owner","admin"].includes(membership.role))throw Error("Team management is available to workspace owners and administrators.");
 const d=await api("team","GET",null,{organization_id:orgId});
 const members=$("team-members"),invites=$("team-invitations");members.replaceChildren();invites.replaceChildren();
 (d.members||[]).forEach(m=>{const row=document.createElement("div");row.className="item";const name=document.createElement("strong");name.textContent=m.full_name||m.email||m.user_id;const meta=document.createElement("p");meta.textContent=(m.email||"")+" · "+String(m.role).toUpperCase();row.append(name,meta);if(m.role!=="owner"&&m.user_id!==currentUser.id&&(membership.role==="owner"||m.role==="member")){const remove=document.createElement("button");remove.className="btn danger";remove.textContent="Remove member";remove.onclick=async()=>{if(!confirm("Remove this member from the selected company workspace?"))return;try{await api("remove-member","DELETE",null,{organization_id:orgId,user_id:m.user_id});await loadTeam()}catch(e){notice("globalmsg",e.message,true)}};row.append(remove)}members.append(row)});
 if(!(d.members||[]).length)members.innerHTML='<div class="empty">No team members yet.</div>';
 (d.invitations||[]).forEach(inv=>{const row=document.createElement("div");row.className="item";const title=document.createElement("strong");title.textContent=inv.email;const meta=document.createElement("p");meta.textContent=String(inv.role).toUpperCase()+" · Expires "+new Date(inv.expires_at).toLocaleString();const cancel=document.createElement("button");cancel.className="btn secondary";cancel.textContent="Cancel invitation";cancel.onclick=async()=>{try{await api("cancel-invitation","DELETE",null,{organization_id:orgId,id:inv.id});await loadTeam()}catch(e){notice("globalmsg",e.message,true)}};row.append(title,meta,cancel);invites.append(row)});
 if(!(d.invitations||[]).length)invites.innerHTML='<div class="empty">No pending invitations.</div>';
}
$("invite-form").onsubmit=async e=>{e.preventDefault();const b=$("invite-submit");b.disabled=true;try{const d=await api("invite-member","POST",{organization_id:orgId,email:$("invite-email").value.trim(),role:$("invite-role").value});const box=$("invite-result");box.replaceChildren();box.classList.remove("hidden","error");const msg=document.createElement("p");msg.textContent="Invitation created. It is valid for seven days and can only be accepted by the invited email address.";const link=document.createElement("input");link.readOnly=true;link.value=d.invite_url;const copy=document.createElement("button");copy.className="btn";copy.textContent="Copy invitation link";copy.onclick=async()=>{try{await navigator.clipboard.writeText(d.invite_url);copy.textContent="Copied"}catch{link.focus();link.select();document.execCommand("copy");copy.textContent="Copied"}};box.append(msg,link,copy);e.target.reset();await loadTeam()}catch(e){notice("invite-result",e.message,true)}finally{b.disabled=false}};
$("refresh-team").onclick=()=>loadTeam().catch(e=>notice("globalmsg",e.message,true));
async function loadCapabilities(){
 if(!orgId)return;
 const d=await api("company-capabilities","GET",null,{organization_id:orgId});
 const c=d.capabilities||{};
 const workspaceName=(membership&&membership.organizations&&membership.organizations.name)||"";
 $("cap-company").value=c.company_name||workspaceName;
 if(!c.company_name)notice("capability-status","Your company capability profile has not been saved yet. The workspace name is prefilled as a suggestion; replace it with your legal company name if different, complete the business details and save.");
 $("cap-sectors").value=c.sectors||"";$("cap-regions").value=c.operating_regions||"";
 $("cap-keywords").value=c.keywords||"";$("cap-capabilities").value=c.capabilities||"";
 $("cap-certifications").value=c.certifications||"";$("cap-turnover").value=c.annual_turnover??"";
 $("cap-currency").value=c.turnover_currency||"USD";
 const canEdit=!!membership&&["owner","admin"].includes(membership.role);
 document.querySelectorAll("#capability-form input,#capability-form select,#save-capabilities").forEach(el=>el.disabled=!canEdit);
 if(!canEdit)notice("capability-status","You can view this company profile and assess tenders. Only the workspace owner or an administrator can edit company capabilities.");
 else $("capability-status").classList.add("hidden");
}
function renderAssessmentResult(a,tender){
 const box=$("assessment-result");box.replaceChildren();box.classList.remove("hidden","error");
 const h=document.createElement("strong");h.textContent=(tender?.title||"Tender assessment")+" — "+a.fit_score+"/100";
 const status=document.createElement("p");status.textContent=({strong_fit:"Strong preliminary fit",review_required:"Manual review required",weak_fit:"Weak preliminary fit",insufficient_data:"Insufficient data"})[a.readiness]||a.readiness;
 box.append(h,status);
 const components=a.assessment?.score_components||{};
 const rubric=[["Capability match","capability_match",50],["Geographic fit","geographic_fit",15],["Deadline reliability","deadline_reliability",10],["Tender record completeness","tender_record_completeness",10],["Company profile completeness","company_profile_completeness",15]];
 if(rubric.some(([,key])=>Number.isFinite(Number(components[key])))){
  const p=document.createElement("p");
  p.textContent="Score breakdown: "+rubric.map(([label,key,max])=>label+" "+(Number(components[key])||0)+"/"+max).join(" · ");
  box.append(p);
 }
 const scoreNote=document.createElement("p");scoreNote.className="small";scoreNote.textContent="The score measures preliminary fit and profile/data completeness only. It does not establish legal, technical or financial eligibility, and declared certifications or turnover are not independently verified.";box.append(scoreNote);
 const sections=[["Strengths",a.assessment?.strengths],["Risks",a.assessment?.risks],["Missing information",a.assessment?.missing_information],["Pre-bid checklist",a.assessment?.checklist],["Matched terms",a.assessment?.matched_terms]];
 for(const [label,items] of sections){if(!items?.length)continue;const p=document.createElement("p");const formatted=label==="Matched terms"?items.map(x=>typeof x==="string"?x:(x.company_term+" ↔ "+x.tender_term+" ("+x.match+")")):items;p.textContent=label+": "+formatted.join(" · ");box.append(p)}
 if(tender?.url){const link=document.createElement("a");link.href=tender.url;link.target="_blank";link.rel="noopener noreferrer";link.textContent="Open official tender notice ↗";box.append(link)}
 const disclaimer=document.createElement("p");disclaimer.className="small";disclaimer.textContent=a.assessment?.disclaimer||"Preliminary screening only. Verify the official tender documents.";box.append(disclaimer);
}
async function loadAssessmentHistory(){
 if(!orgId)return;const box=$("assessments-list");box.replaceChildren();
 const d=await api("assessment-history","GET",null,{organization_id:orgId});
 if(!(d.assessments||[]).length){box.innerHTML='<div class="empty">No assessments yet. Assess a tender to create your first report.</div>';return}
 (d.assessments||[]).forEach(a=>{const row=document.createElement("div");row.className="item";const title=document.createElement("strong");title.textContent=(a.opportunities?.title||("Tender #"+a.opportunity_id))+" · "+a.fit_score+"/100";const meta=document.createElement("p");meta.textContent=[a.opportunities?.source,a.opportunities?.region,a.readiness,new Date(a.created_at).toLocaleString()].filter(Boolean).join(" · ");const open=document.createElement("button");open.className="btn secondary";open.textContent="View assessment";open.onclick=()=>renderAssessmentResult(a,a.opportunities);row.append(title,meta,open);box.append(row)})
}
$("capability-form").onsubmit=async e=>{e.preventDefault();const b=$("save-capabilities");b.disabled=true;try{await api("company-capabilities","PUT",{company_name:$("cap-company").value,sectors:$("cap-sectors").value,operating_regions:$("cap-regions").value,keywords:$("cap-keywords").value,capabilities:$("cap-capabilities").value,certifications:$("cap-certifications").value,annual_turnover:$("cap-turnover").value,turnover_currency:$("cap-currency").value},{organization_id:orgId});notice("capability-status","Company capability profile saved.");}catch(e){notice("capability-status",e.message,true)}finally{b.disabled=false}};
$("assess-form").onsubmit=async e=>{e.preventDefault();const b=e.submitter||e.target.querySelector("button");b.disabled=true;notice("assessment-result","Assessing tender against your company profile…");try{const d=await api("assess-tender","POST",{organization_id:orgId,opportunity_id:Number($("assess-opportunity-id").value)});renderAssessmentResult(d.assessment,d.tender);await loadAssessmentHistory()}catch(e){notice("assessment-result",e.message,true)}finally{b.disabled=false}};
$("refresh-assessments").onclick=()=>loadAssessmentHistory().catch(e=>notice("globalmsg",e.message,true));
function renderSearches(items){const box=$("searches-list");box.replaceChildren();if(!items.length){box.innerHTML='<div class="empty">No saved searches yet. Create your first search above to start tracking tenders.</div>';return}items.forEach(s=>{const d=document.createElement("div");d.className="item";const t=document.createElement("strong");t.textContent=s.name;const p=document.createElement("p");p.textContent=[s.query,s.region].filter(Boolean).join(" · ")||"All opportunities";const row=document.createElement("div");row.className="row";const meta=document.createElement("span");meta.className="muted small";meta.textContent=s.is_active?"Active":"Paused";const actions=document.createElement("div");actions.className="row";const toggle=document.createElement("button");toggle.className="btn secondary";toggle.textContent=s.is_active?"Pause":"Resume";toggle.onclick=async()=>{try{await api("update-search","PATCH",{id:s.id,is_active:!s.is_active});await loadSearches()}catch(e){notice("globalmsg",e.message,true)}};const del=document.createElement("button");del.className="btn danger";del.textContent="Delete";del.onclick=async()=>{if(!confirm("Delete this saved search?"))return;try{await api("delete-search","DELETE",null,{id:s.id});await loadSearches()}catch(e){notice("globalmsg",e.message,true)}};actions.append(toggle,del);row.append(meta,actions);d.append(t,p,row);box.append(d)})}
function renderAlerts(items){const box=$("alerts-list");box.replaceChildren();if(!items.length){box.innerHTML='<div class="empty">No alerts yet. Save a search; new matches appear after the next successful data refresh.</div>';return}items.forEach(a=>{const d=document.createElement("div");d.className="item";const t=document.createElement("strong");t.textContent=a.title;const p=document.createElement("p");p.textContent=a.body||"New opportunity matched your saved search.";const row=document.createElement("div");row.className="row";if(a.source_url){const link=document.createElement("a");link.href=a.source_url;link.target="_blank";link.rel="noopener";link.textContent="Open official notice ↗";row.append(link)}const read=document.createElement("span");read.className="muted small";read.textContent=a.read_at?"Read":"New";row.append(read);if(!a.read_at){const mark=document.createElement("button");mark.className="btn ghost";mark.textContent="Mark as read";mark.onclick=async()=>{try{await api("mark-alert-read","POST",{id:a.id,organization_id:orgId});await loadAlerts()}catch(e){notice("globalmsg",e.message,true)}};row.append(mark)}d.append(t,p,row);box.append(d)})}
async function loadSearches(){if(!orgId)return;const d=await api("saved-searches","GET",null,{organization_id:orgId});renderSearches(d.searches||[]);$("m-searches").textContent=(d.searches||[]).length}
async function loadAlerts(){if(!orgId){renderAlerts([]);$("m-alerts").textContent="0";return}const d=await api("alerts","GET",null,{organization_id:orgId});renderAlerts(d.alerts||[]);$("m-alerts").textContent=(d.alerts||[]).length}
async function loadDocuments(){
 const box=$("documents-list");box.replaceChildren();
 if(!orgId||!currentUser.id){box.innerHTML='<div class="empty">Select a company workspace first.</div>';return}
 const folder=orgId+"/"+currentUser.id;
 const {data,error}=await sb.storage.from("bidlens-documents").list(folder,{limit:100,sortBy:{column:"created_at",order:"desc"}});
 if(error)throw error;
 const files=(data||[]).filter(x=>x.name&&!x.name.startsWith("."));
 if(!files.length){box.innerHTML='<div class="empty">No documents uploaded yet. Upload your first tender document above.</div>';return}
 const paths=files.map(file=>folder+"/"+file.name);
 const {data:analyses,error:analysisError}=await sb.from("tender_document_analyses")
  .select("storage_path,file_name,extraction_status,word_count,metadata,updated_at")
  .eq("organization_id",orgId).in("storage_path",paths);
 if(analysisError)throw analysisError;
 const analysisByPath=new Map((analyses||[]).map(item=>[item.storage_path,item]));
 const showAnalysis=(name,wordCount,requirements)=>{
  const lines=Object.entries(requirements||{}).flatMap(([key,values])=>[key,...(Array.isArray(values)?values:[]).map(value=>"• "+value)]);
  const report=[name,"Extraction complete · "+(wordCount||0)+" words",...(lines.length?lines:["No procurement requirement sections were detected. Reanalyse the document or review its source text."])].join("\n");
  $("document-analysis-result").textContent=report;
  $("document-analysis-result").classList.remove("hidden");
 };
 files.forEach(file=>{
  const path=folder+"/"+file.name,analysis=analysisByPath.get(path),requirements=analysis?.metadata?.requirements||{};
  const hasRequirements=Object.keys(requirements).length>0;
  const row=document.createElement("div");row.className="item";
  const title=document.createElement("strong");title.textContent=file.name;
  const baseMeta=(file.metadata?.mimetype||"Document")+" · "+(file.metadata?.size?Math.round(file.metadata.size/1024)+" KB":"Size unavailable")+" · "+(file.created_at?new Date(file.created_at).toLocaleString():"");
  const status=document.createElement("p");status.className="small muted";
  status.textContent=analysis?.extraction_status==="processed"
   ? (hasRequirements?"Analysis saved · "+(analysis.word_count||0)+" words":"Text extracted · requirements need reanalysis")
   : (analysis?.extraction_status==="failed"?"Previous extraction failed · retry available":"Not yet analysed");
  const meta=document.createElement("p");meta.textContent=baseMeta;
  const actions=document.createElement("div");actions.className="row";
  const download=document.createElement("button");download.className="btn secondary";download.textContent="Download";
  download.onclick=async()=>{try{const {data,error}=await sb.storage.from("bidlens-documents").createSignedUrl(path,300);if(error)throw error;window.open(data.signedUrl,"_blank","noopener")}catch(e){notice("globalmsg",e.message,true)}};
  const remove=document.createElement("button");remove.className="btn danger";remove.textContent="Delete";
  remove.onclick=async()=>{if(!confirm("Permanently delete this document?"))return;try{const {error}=await sb.storage.from("bidlens-documents").remove([path]);if(error)throw error;await loadDocuments();notice("globalmsg","Document deleted.")}catch(e){notice("globalmsg",e.message,true)}};
  const analyze=document.createElement("button");analyze.className="btn";
  analyze.textContent=analysis?.extraction_status==="processed"&&hasRequirements?"View analysis":"Analyse document";
  analyze.onclick=async()=>{
   if(analysis?.extraction_status==="processed"&&hasRequirements){showAnalysis(file.name,analysis.word_count,requirements);return}
   analyze.disabled=true;analyze.textContent="Analysing…";notice("document-status","Extracting document text and identifying procurement requirements…");
   try{
    const result=await documentIntel("extract",{storage_path:path,file_name:file.name,mime_type:file.metadata?.mimetype||"application/octet-stream"});
    showAnalysis(file.name,result.analysis?.word_count,result.sections||{});
    notice("document-status","Document analysed and saved. The saved result is now available in the document list.");
    await loadDocuments();
   }catch(e){notice("document-status",e.message,true)}
   finally{analyze.disabled=false;analyze.textContent="Analyse document"}
  };
  actions.append(analyze,download,remove);row.append(title,status,meta,actions);box.append(row);
 });
}
$("upload-document").onclick=async()=>{
 const input=$("document-file"),file=input.files?.[0],button=$("upload-document");
 try{
  if(!orgId||!currentUser.id)throw Error("A company workspace is required.");
  if(!file)throw Error("Choose a document first.");
  if(file.size>50*1024*1024)throw Error("The maximum file size is 50 MB.");
  const allowed=["application/pdf","application/msword","application/vnd.openxmlformats-officedocument.wordprocessingml.document","application/vnd.ms-excel","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet","text/csv","text/plain"];
  const ext=file.name.split(".").pop()?.toLowerCase()||"";
  if(!allowed.includes(file.type)&&!["pdf","doc","docx","xls","xlsx","csv","txt"].includes(ext))throw Error("This file type is not allowed.");
  const safe=file.name.normalize("NFKD").replace(/[^a-zA-Z0-9._-]+/g,"_").slice(-100)||"document";
  const path=orgId+"/"+currentUser.id+"/"+crypto.randomUUID()+"_"+safe;
  button.disabled=true;button.textContent="Uploading…";
  const {error}=await sb.storage.from("bidlens-documents").upload(path,file,{contentType:file.type||"application/octet-stream",upsert:false});
  if(error)throw error;
  input.value="";await loadDocuments();notice("document-status","Upload complete. The file is stored privately in your workspace.");
 }catch(e){notice("document-status",e.message,true)}finally{button.disabled=false;button.textContent="Upload securely"}
};
$("refresh-documents").onclick=()=>loadDocuments().catch(e=>notice("globalmsg",e.message,true));
function addAssistantMessage(role,content,sources=[]){
 const box=$("assistant-messages");const empty=box.querySelector(".empty");if(empty)empty.remove();
 const wrap=document.createElement("div");wrap.style.cssText="max-width:92%;padding:13px 15px;border:1px solid var(--line);border-radius:13px;white-space:pre-wrap;overflow-wrap:anywhere;"+(role==="user"?"align-self:flex-end;background:#18354a":"align-self:flex-start;background:#0b1c2c");
 const who=document.createElement("strong");who.textContent=role==="user"?"You":"BidLens AI";who.style.display="block";who.style.marginBottom="6px";
 const body=document.createElement("div");body.textContent=content;wrap.append(who,body);
 (sources||[]).forEach(source=>{const meta=document.createElement("p");meta.className="small muted";meta.textContent="Source: "+source.file_name;wrap.append(meta)});
 box.append(wrap);box.scrollTop=box.scrollHeight;
}
async function loadAssistantHistory(){
 if(!orgId)return;
 const box=$("assistant-messages");box.replaceChildren();
 const d=await documentIntel("history",{});
 assistantConversationId=d.conversation_id||"";
 if(!(d.messages||[]).length){const empty=document.createElement("div");empty.className="empty";empty.textContent="Ask about tender requirements, deadlines, guarantees, eligibility or your company profile.";box.append(empty)}
 else (d.messages||[]).forEach(m=>addAssistantMessage(m.role,m.content,m.sources||[]));
 const note=$("assistant-mode-note");
 if(d.ai_configured){note.textContent="Generative AI is active. Answers use the selected company's profile and analysed tender documents.";note.classList.remove("error")}
 else {note.textContent="Document extraction and source retrieval are active. Generative AI is not yet connected: add OPENAI_API_KEY to Supabase Edge Function secrets to enable full conversational analysis.";note.classList.add("error")}
}
let assistantConversationId="";
$("assistant-new").onclick=()=>{assistantConversationId="";$("assistant-messages").replaceChildren();const empty=document.createElement("div");empty.className="empty";empty.textContent="New private conversation. Ask a question about your company's tenders."; $("assistant-messages").append(empty)};
$("assistant-form").onsubmit=async e=>{e.preventDefault();const input=$("assistant-question"),button=$("assistant-send"),message=input.value.trim();if(!message)return;addAssistantMessage("user",message);input.value="";button.disabled=true;button.textContent="Thinking…";try{const d=await documentIntel("chat",{message,conversation_id:assistantConversationId||undefined});assistantConversationId=d.conversation_id;addAssistantMessage("assistant",d.answer,d.sources||[]);const note=$("assistant-mode-note");if(d.ai_configured){note.textContent="Generative AI is active. Answers are grounded in your company profile and analysed documents.";note.classList.remove("error")}else{note.textContent="Source retrieval is active, but generative AI is not configured yet. Add OPENAI_API_KEY to Supabase Edge Function secrets for full AI responses.";note.classList.add("error")}}catch(err){addAssistantMessage("assistant","Unable to answer: "+err.message)}finally{button.disabled=false;button.textContent="Send question"}};


$("login").onclick=async()=>{try{const {data,error}=await sb.auth.signInWithPassword({email:$("email").value.trim(),password:$("password").value});if(error)throw error;await enter(data.session)}catch(e){authMessage(e.message,true)}};
$("signup").onclick=async()=>{show("namefield",true);show("companyfield",true);const fullName=$("name").value.trim(),companyName=$("signup-company").value.trim(),inviteToken=new URLSearchParams(window.location.search).get("invite");if(fullName.length<2){authMessage("Enter your full name to continue.");return}if(!inviteToken&&companyName.length<2){authMessage("Enter your company name to create its private workspace.");return}try{const {data,error}=await sb.auth.signUp({email:$("email").value.trim(),password:$("password").value,options:{emailRedirectTo:APP_URL+"/app"+(inviteToken?"?invite="+encodeURIComponent(inviteToken):""),data:{full_name:fullName,company_name:companyName}}});if(error)throw error;if(data.session){await enter(data.session);if(!inviteToken){const created=await api("create-organization","POST",{name:companyName});orgId=created.organization_id;localStorage.setItem("bidlens-active-org",orgId);await loadDashboard();notice("globalmsg","Your account and private company workspace are ready.")}}else authMessage("Confirmation email sent. Confirm your email, then sign in. Your company name will be ready in the workspace setup.")}catch(e){authMessage(e.message,true)}};
$("reset").onclick=async()=>{try{const email=$("email").value.trim();if(!email)throw Error("Enter your account email first.");const {error}=await sb.auth.resetPasswordForEmail(email,{redirectTo:APP_URL+"/app"});if(error)throw error;authMessage("Password reset email sent.")}catch(e){authMessage(e.message,true)}};
$("update-password").onclick=async()=>{try{const p=$("new-password").value;if(p.length<8)throw Error("Use at least 8 characters.");const {error}=await sb.auth.updateUser({password:p});if(error)throw error;notice("recoverymsg","Password updated.");const {data}=await sb.auth.getSession();if(data.session)await enter(data.session)}catch(e){notice("recoverymsg",e.message,true)}};
sb.auth.onAuthStateChange((event,session)=>{if(event==="PASSWORD_RECOVERY"){token=session?.access_token||"";show("auth",false);show("dashboard",false);show("recovery",true)}});
$("logout").onclick=async()=>{await sb.auth.signOut();token="";show("dashboard",false);show("auth",true)};
$("create").onclick=async()=>{const b=$("create"),name=$("org").value.trim();if(name.length<2){notice("globalmsg","Enter a company name of at least 2 characters.",true);return}b.disabled=true;try{const created=await api("create-organization","POST",{name});orgId=created.organization_id;localStorage.setItem("bidlens-active-org",orgId);await loadDashboard();notice("globalmsg","Company workspace created. It is now selected.");}catch(e){notice("globalmsg",e.message,true)}finally{b.disabled=false}};
$("add-workspace").onclick=()=>{setView("overview");show("create-box",true);$("org").value="";$("org").focus();$("create-box").scrollIntoView({behavior:"smooth",block:"center"})};
$("workspace-switcher").onchange=async()=>{orgId=$("workspace-switcher").value;localStorage.setItem("bidlens-active-org",orgId);await loadDashboard()};
$("saveform").onsubmit=async e=>{e.preventDefault();try{if(!orgId)throw Error("Create or link a workspace first.");await api("save-search","POST",{organization_id:orgId,name:$("sname").value,query:$("query").value,region:$("region").value});e.target.reset();await loadSearches();notice("globalmsg","Search saved successfully.")}catch(err){notice("globalmsg",err.message,true)}};
$("refresh-alerts").onclick=()=>loadAlerts().catch(e=>notice("globalmsg",e.message,true));
$("save-profile").onclick=async()=>{try{await api("profile","PATCH",{full_name:$("edit-name").value.trim()});profile.full_name=$("edit-name").value.trim();$("side-name").textContent=profile.full_name;notice("globalmsg","Profile updated.")}catch(e){notice("globalmsg",e.message,true)}};
$("save-prefs").onclick=async()=>{try{await api("preferences","PATCH",{email_enabled:$("email-enabled").value==="true",frequency:$("frequency").value});notice("globalmsg","Preferences saved. Email delivery is not yet enabled on the platform.")}catch(e){notice("globalmsg",e.message,true)}};
sb.auth.getSession().then(({data})=>{if(data.session)enter(data.session).catch(e=>notice("globalmsg",e.message,true))});
})();
</script></body></html>""")

@mcp.custom_route("/health", methods=["GET"])
async def health_check(request: Request) -> JSONResponse:
    """Health endpoint for Render monitoring."""
    try:
        stats = remote_health()
        return JSONResponse({"status":"ok","service":"BidLens AI","release":os.getenv("BIDLENS_RELEASE","unknown"),
                             "database":"supabase_edge_api","storage":"persistent_supabase","counts":stats})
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
        source = request.query_params.get("source", "")
        offset = min(10000, max(0, int(request.query_params.get("offset", "0"))))
        return JSONResponse(remote_search(q, region, limit, source, offset))
    except Exception as exc:
        logging.exception("Opportunity search failed")
        return JSONResponse({"status":"error","error":type(exc).__name__}, status_code=502)

if __name__ == "__main__":
    mcp.settings.host="0.0.0.0"
    mcp.settings.port=int(os.getenv("PORT","10000"))
    mcp.settings.streamable_http_path="/mcp"
    mcp.run(transport="streamable-http")
