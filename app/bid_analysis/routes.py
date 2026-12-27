"""Authenticated same-origin API and compact web workspace for RFP analysis."""
from __future__ import annotations

import json
import logging
import os
import re
import uuid
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request as UrlRequest, urlopen

from starlette.exceptions import HTTPException
from starlette.requests import Request
from starlette.responses import HTMLResponse, JSONResponse

from .engine import analyse_document, build_analysis_payload, compare_bids
from .schemas import validate_analysis_payload
from .extraction import MAX_FILE_BYTES, extract_document

logger = logging.getLogger(__name__)


class AuthenticationError(PermissionError):
    """The bearer session is absent, invalid, or expired."""

JSON_HEADERS = {"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "strict-origin-when-cross-origin"}
MAX_REQUEST_BYTES = 120 * 1024 * 1024
MAX_BIDS = 10


def _json(data: Any, status: int = 200) -> JSONResponse:
    return JSONResponse(data, status_code=status, headers=JSON_HEADERS)


def _configuration() -> tuple[str, str]:
    # These are the same browser-safe project settings already used by the existing workspace.
    # Environment overrides are supported for staging and self-hosted deployments.
    base = os.getenv("SUPABASE_URL", "https://kqnlpbqmlxwcjvaqujic.supabase.co").strip().rstrip("/")
    key = (os.getenv("SUPABASE_PUBLISHABLE_KEY") or os.getenv("SUPABASE_ANON_KEY") or
           "sb_publishable_-3zRygb7xSJwmWaqfdh4wA_Q3sRF-LA").strip()
    return base, key


def _supabase_get(path: str, token: str, key: str) -> Any:
    base, _ = _configuration()
    if not base or not key:
        raise RuntimeError("BIDLENS_AUTH_NOT_CONFIGURED")
    req = UrlRequest(
        base + path,
        headers={"Accept": "application/json", "apikey": key, "Authorization": "Bearer " + token},
        method="GET",
    )
    try:
        with urlopen(req, timeout=12) as response:
            raw = response.read(1_000_000)
        return json.loads(raw.decode("utf-8"))
    except HTTPError as exc:
        if exc.code in {401, 403}:
            raise AuthenticationError("Authentication failed or the session has expired") from exc
        raise RuntimeError("Supabase authentication service returned HTTP " + str(exc.code)) from exc
    except (URLError, TimeoutError, json.JSONDecodeError) as exc:
        raise RuntimeError("Supabase authentication service is unavailable") from exc


def _authenticate_workspace(request: Request, organization_id: str) -> dict[str, str]:
    auth = request.headers.get("authorization", "")
    match = re.fullmatch(r"Bearer\s+([A-Za-z0-9._~-]{20,8192})", auth)
    if not match:
        raise AuthenticationError("A valid Supabase bearer session is required")
    token = match.group(1)
    base, key = _configuration()
    if not base or not key:
        raise RuntimeError("BIDLENS_AUTH_NOT_CONFIGURED")
    try:
        parsed_org = str(uuid.UUID(organization_id))
    except (ValueError, TypeError, AttributeError) as exc:
        raise PermissionError("A valid organization_id is required") from exc
    user = _supabase_get("/auth/v1/user", token, key)
    user_id = user.get("id") if isinstance(user, dict) else None
    if not isinstance(user_id, str):
        raise AuthenticationError("Authentication failed")
    query = urlencode({
        "select": "organization_id,user_id,role",
        "organization_id": "eq." + parsed_org,
        "user_id": "eq." + user_id,
        "limit": "1",
    })
    membership = _supabase_get("/rest/v1/organization_members?" + query, token, key)
    if not isinstance(membership, list) or not membership:
        raise PermissionError("You are not a member of this workspace")
    return {"user_id": user_id, "organization_id": parsed_org, "role": str(membership[0].get("role", "member"))}


async def _read_upload(upload: Any) -> tuple[str, bytes]:
    name = str(getattr(upload, "filename", "") or "")
    data = await upload.read(MAX_FILE_BYTES + 1)
    if len(data) > MAX_FILE_BYTES:
        raise ValueError("Each document must be 25 MiB or smaller")
    return name, data


async def _parse_form(request: Request) -> tuple[str, Any, list[Any], Any]:
    declared = request.headers.get("content-length")
    if declared:
        try:
            if int(declared) > MAX_REQUEST_BYTES:
                raise ValueError("Combined upload exceeds the 120 MiB request limit")
        except ValueError as exc:
            if "exceeds" in str(exc):
                raise
            raise ValueError("Invalid Content-Length header") from exc
    form = await request.form(max_files=MAX_BIDS + 1, max_fields=8, max_part_size=MAX_FILE_BYTES)
    organization_id = str(form.get("organization_id") or "").strip()
    tender = form.get("tender")
    bids = form.getlist("bids")
    if tender is None or not hasattr(tender, "read"):
        raise ValueError("A tender/RFP document is required")
    if len(bids) > MAX_BIDS or any(not hasattr(item, "read") for item in bids):
        raise ValueError("Upload no more than ten bid documents")
    uploads = [tender, *bids]
    declared_sizes = [getattr(item, "size", None) for item in uploads]
    if all(isinstance(size, int) for size in declared_sizes) and sum(declared_sizes) > MAX_REQUEST_BYTES:
        raise ValueError("Combined upload exceeds the 120 MiB request limit")
    if any(isinstance(size, int) and size > MAX_FILE_BYTES for size in declared_sizes):
        raise ValueError("Each document must be 25 MiB or smaller")
    return organization_id, tender, bids, form


def _error_response(exc: Exception) -> JSONResponse:
    if isinstance(exc, HTTPException):
        status = exc.status_code if 400 <= exc.status_code < 500 else 400
        return _json({"error": "Invalid multipart upload or request body."}, status)
    if isinstance(exc, AuthenticationError):
        return _json({"error": str(exc)}, 401)
    if isinstance(exc, PermissionError):
        return _json({"error": str(exc)}, 403)
    if isinstance(exc, ValueError):
        return _json({"error": str(exc)}, 400)
    if isinstance(exc, RuntimeError) and str(exc) == "BIDLENS_AUTH_NOT_CONFIGURED":
        return _json({"error": "Bid analysis authentication is not configured on the server."}, 503)
    logger.exception("Bid analysis request failed")
    return _json({"error": "Bid analysis could not be completed. Check the files and try again."}, 500)


async def analyze_endpoint(request: Request) -> JSONResponse:
    if request.method != "POST":
        return _json({"error": "POST required"}, 405)
    form = None
    try:
        organization_id, tender_upload, _, form = await _parse_form(request)
        actor = _authenticate_workspace(request, organization_id)
        name, data = await _read_upload(tender_upload)
        extracted = extract_document(name, data)
        result = build_analysis_payload(extracted)
        result["workspace_id"] = actor["organization_id"]
        result["analysis_method"] = "evidence_extraction_with_optional_cloudflare_ai"
        result["decision_boundary"] = "No legal eligibility decision is made."
        return _json({"status": "ok", "analysis": result})
    except Exception as exc:
        return _error_response(exc)
    finally:
        if form is not None:
            await form.close()


async def compare_endpoint(request: Request) -> JSONResponse:
    if request.method != "POST":
        return _json({"error": "POST required"}, 405)
    form = None
    try:
        organization_id, tender_upload, bid_uploads, form = await _parse_form(request)
        actor = _authenticate_workspace(request, organization_id)
        if not bid_uploads:
            raise ValueError("Upload at least one competing bid document")
        tender_name, tender_bytes = await _read_upload(tender_upload)
        tender_doc = extract_document(tender_name, tender_bytes)
        tender_analysis = analyse_document(tender_doc)
        bids: list[tuple[str, str]] = []
        bid_warnings: dict[str, list[str]] = {}
        for upload in bid_uploads:
            name, data = await _read_upload(upload)
            extracted = extract_document(name, data)
            bids.append((extracted.file_name, extracted.text))
            bid_warnings[extracted.file_name] = list(extracted.warnings)
        comparison = compare_bids(tender_analysis, bids)
        comparison["workspace_id"] = actor["organization_id"]
        tender_payload = tender_analysis.to_dict()
        validate_analysis_payload({key: tender_payload[key] for key in ("document_name", "requirements", "line_items", "risks")})
        comparison["tender"] = tender_payload
        comparison["bid_extraction_warnings"] = bid_warnings
        comparison["generated_at"] = __import__("datetime").datetime.now(__import__("datetime").timezone.utc).isoformat()
        return _json({"status": "ok", "comparison": comparison})
    except Exception as exc:
        return _error_response(exc)
    finally:
        if form is not None:
            await form.close()


async def config_endpoint(request: Request) -> JSONResponse:
    base, key = _configuration()
    return _json({"supabase_url": base, "supabase_publishable_key": key, "configured": bool(base and key)})


async def health_endpoint(request: Request) -> JSONResponse:
    return _json({
        "status": "ok",
        "service": "bidlens-bid-analysis",
        "authentication": "supabase-session-and-organization-membership",
        "formats": ["pdf", "docx", "xlsx", "csv", "txt"],
        "max_file_bytes": MAX_FILE_BYTES,
        "max_bids": MAX_BIDS,
        "scoring": "deterministic_v1",
    })


def register_bid_analysis_routes(mcp: Any) -> None:
    """Register all routes on the existing FastMCP/Starlette application."""
    mcp.custom_route("/bid-analysis", methods=["GET"])(bid_analysis_page)
    mcp.custom_route("/api/bid-analysis/config", methods=["GET"])(config_endpoint)
    mcp.custom_route("/api/bid-analysis/health", methods=["GET"])(health_endpoint)
    mcp.custom_route("/api/bid-analysis/analyze", methods=["POST"])(analyze_endpoint)
    mcp.custom_route("/api/bid-analysis/compare", methods=["POST"])(compare_endpoint)


async def bid_analysis_page(request: Request) -> HTMLResponse:
    page = r"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>BidLens AI — RFP & Bid Analysis</title>
<style>
:root{color-scheme:dark;--bg:#07111f;--panel:#102033;--line:#29415a;--text:#edf5ff;--muted:#9bb0c5;--accent:#69e0bd;--warn:#f4c76a;--bad:#ff8b8b}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.55 Inter,system-ui,sans-serif}
main{max-width:1100px;margin:auto;padding:28px 18px 70px}.top{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;border-bottom:1px solid var(--line);padding-bottom:18px}
a{color:var(--accent)}h1{font-size:clamp(28px,5vw,44px);line-height:1.1;margin:30px 0 8px}p,.muted{color:var(--muted)}.panel{background:var(--panel);border:1px solid var(--line);border-radius:16px;padding:20px;margin:18px 0}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:14px}label{display:block;font-weight:650;margin-bottom:8px}input,select,button{font:inherit}input[type=file],select{width:100%;padding:12px;background:#081727;color:var(--text);border:1px solid var(--line);border-radius:9px}
button{background:var(--accent);color:#06251f;border:0;border-radius:9px;padding:12px 18px;font-weight:750;cursor:pointer}button:disabled{opacity:.5;cursor:wait}.secondary{background:#21384e;color:var(--text)}.row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}.status{min-height:24px;color:var(--warn)}.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px}.stat{background:#091827;padding:14px;border-radius:10px}.stat b{display:block;font-size:24px;color:var(--accent)}table{width:100%;border-collapse:collapse;margin-top:10px}th,td{text-align:left;padding:10px;border-bottom:1px solid var(--line);vertical-align:top}th{color:var(--muted)}.scroll{overflow-x:auto}.risk{color:var(--bad);font-weight:700}.good{color:var(--accent)}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#081727;padding:14px;border-radius:10px;max-height:520px;overflow:auto}details{margin:10px 0}summary{cursor:pointer;font-weight:700}.hidden{display:none}.note{border-left:3px solid var(--warn);padding:10px 14px;background:#1b2530;color:#e9d7ad}
@media print{body{background:white;color:#111}.panel,.stat,pre{background:white;color:#111;border-color:#bbb}button,.top a,.upload-panel{display:none!important}p,.muted,th{color:#333}main{max-width:none}.risk{color:#900}}
</style></head><body><main>
<div class="top"><strong>BidLens AI <span class="muted">/ Tender intelligence</span></strong><div class="row"><select id="language" aria-label="Application language"><option value="en">English</option><option value="fr">Français</option><option value="ar">العربية</option><option value="es">Español</option><option value="de">Deutsch</option></select><a href="/app">Return to workspace</a><span id="session-state" class="muted">Checking session…</span></div></div>
<h1>RFP & competing bid analysis</h1><p>Extract tender clauses, prices and risks; compare offers with transparent, deterministic scoring.</p>
<div class="panel upload-panel"><div class="grid">
<div><label for="workspace">Company workspace</label><select id="workspace"><option value="">Loading workspaces…</option></select></div>
<div><label for="tender">Tender / RFP document</label><input id="tender" type="file" accept=".pdf,.docx,.xlsx,.csv,.txt" required><p class="muted">PDF, DOCX, XLSX, CSV or TXT · max 25 MiB</p></div>
<div><label for="bids">Competing bids (optional for tender-only analysis)</label><input id="bids" type="file" accept=".pdf,.docx,.xlsx,.csv,.txt" multiple><p class="muted">Upload up to 10 bid documents.</p></div>
</div><div class="row" style="margin-top:16px"><button id="analyze">Analyze tender</button><button id="compare" class="secondary">Compare bids</button><button id="print" class="secondary" disabled>Print / Save PDF</button><button id="export" class="secondary" disabled>Export JSON</button></div><p id="status" class="status" role="status"></p></div>
<div id="results" class="hidden">
<div class="panel"><h2>Analysis summary</h2><div id="stats" class="stats"></div><div id="warnings"></div></div>
<div class="panel"><h2>Competing bid comparison</h2><div id="recommendation"></div><div class="scroll"><table><thead><tr><th>Rank</th><th>Bid</th><th>Score</th><th>Price</th><th>Readiness</th></tr></thead><tbody id="bid-rows"></tbody></table></div><div id="bid-evidence"></div></div>
<div class="panel"><h2>Requirements & evidence</h2><div id="requirements"></div></div>
<div class="panel"><h2>Risk register</h2><div id="risks"></div></div>
<div class="panel"><h2>Machine-readable result</h2><pre id="raw"></pre></div>
</div>
<div class="panel note"><strong>Decision boundary:</strong> scores are preliminary screening indicators, not legal eligibility findings or an award decision. Verify every mandatory clause, amount, deadline and addendum against the issuing authority's official documents. Scanned PDFs may require OCR.</div>
</main>
<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>
<script>
(async()=>{
const $=id=>document.getElementById(id);let client=null,session=null,lastResult=null;
const dictionaries={
 fr:{"Return to workspace":"Retour à l’espace de travail","Checking session…":"Vérification de la session…","Tender intelligence":"Intelligence des marchés","RFP & competing bid analysis":"Analyse des appels d’offres et comparaison","Extract tender clauses, prices and risks; compare offers with transparent, deterministic scoring.":"Extrayez les clauses, prix et risques des appels d’offres et comparez les offres avec un score transparent et déterministe.","Company workspace":"Espace entreprise","Loading workspaces…":"Chargement des espaces…","Tender / RFP document":"Document d’appel d’offres / RFP","Competing bids (optional for tender-only analysis)":"Offres concurrentes (facultatif pour l’analyse seule)","PDF, DOCX, XLSX, CSV or TXT · max 25 MiB":"PDF, DOCX, XLSX, CSV ou TXT · 25 Mio maximum","Upload up to 10 bid documents.":"Téléversez jusqu’à 10 offres.","Analyze tender":"Analyser l’appel d’offres","Compare bids":"Comparer les offres","Print / Save PDF":"Imprimer / Enregistrer en PDF","Export JSON":"Exporter JSON","Analysis summary":"Résumé de l’analyse","Competing bid comparison":"Comparaison des offres","Rank":"Rang","Bid":"Offre","Score":"Score","Price":"Prix","Readiness":"Préparation","Requirements & evidence":"Exigences et preuves","Risk register":"Registre des risques","Machine-readable result":"Résultat structuré","Decision boundary:":"Limite de décision :","scores are preliminary screening indicators, not legal eligibility findings or an award decision. Verify every mandatory clause, amount, deadline and addendum against the issuing authority's official documents. Scanned PDFs may require OCR.":"Les scores sont des indicateurs préliminaires, pas une décision juridique d’éligibilité ou d’attribution. Vérifiez chaque clause obligatoire, montant, échéance et additif dans les documents officiels. Les PDF numérisés peuvent nécessiter un OCR.","Sign in required":"Connexion requise","Select a company workspace.":"Sélectionnez un espace entreprise.","Select a tender/RFP file.":"Sélectionnez un document d’appel d’offres.","Select at least one competing bid.":"Sélectionnez au moins une offre concurrente.","Analysis completed. Review all warnings before making a decision.":"Analyse terminée. Examinez les avertissements avant toute décision.","Extracting documents and evaluating evidence…":"Extraction des documents et évaluation des preuves…"},
 ar:{"Return to workspace":"العودة إلى مساحة العمل","Checking session…":"جارٍ التحقق من الجلسة…","Tender intelligence":"ذكاء المناقصات","RFP & competing bid analysis":"تحليل طلبات العروض ومقارنة العروض","Extract tender clauses, prices and risks; compare offers with transparent, deterministic scoring.":"استخراج شروط المناقصة والأسعار والمخاطر ومقارنة العروض وفق تقييم حسابي واضح.","Company workspace":"مساحة الشركة","Loading workspaces…":"جارٍ تحميل مساحات العمل…","Tender / RFP document":"وثيقة المناقصة / طلب العروض","Competing bids (optional for tender-only analysis)":"العروض المنافسة (اختياري عند تحليل المناقصة فقط)","PDF, DOCX, XLSX, CSV or TXT · max 25 MiB":"PDF أو DOCX أو XLSX أو CSV أو TXT · الحد الأقصى 25 ميغابايت","Upload up to 10 bid documents.":"يمكن رفع عشرة عروض كحد أقصى.","Analyze tender":"حلّل المناقصة","Compare bids":"قارن العروض","Print / Save PDF":"طباعة / حفظ PDF","Export JSON":"تصدير JSON","Analysis summary":"ملخص التحليل","Competing bid comparison":"مقارنة العروض المتنافسة","Rank":"الترتيب","Bid":"العرض","Score":"النتيجة","Price":"السعر","Readiness":"الجاهزية","Requirements & evidence":"المتطلبات والأدلة","Risk register":"سجل المخاطر","Machine-readable result":"النتيجة بصيغة منظمة","Decision boundary:":"حدود القرار:","scores are preliminary screening indicators, not legal eligibility findings or an award decision. Verify every mandatory clause, amount, deadline and addendum against the issuing authority's official documents. Scanned PDFs may require OCR.":"الدرجات مؤشرات أولية للمفاضلة وليست حكماً قانونياً بالأهلية أو قرار إسناد. يجب التثبت من الشروط والمبالغ والآجال والملاحق بالرجوع إلى الوثائق الرسمية. وقد تتطلب ملفات PDF المصورة تقنية OCR.","Sign in required":"يلزم تسجيل الدخول","Select a company workspace.":"اختر مساحة الشركة.","Select a tender/RFP file.":"اختر وثيقة المناقصة.","Select at least one competing bid.":"اختر عرضاً منافساً واحداً على الأقل.","Analysis completed. Review all warnings before making a decision.":"اكتمل التحليل. راجع التحذيرات قبل اتخاذ القرار.","Extracting documents and evaluating evidence…":"جارٍ استخراج الوثائق وتقييم الأدلة…"},
 es:{"Return to workspace":"Volver al espacio de trabajo","Checking session…":"Comprobando sesión…","Tender intelligence":"Inteligencia de licitaciones","RFP & competing bid analysis":"Análisis de RFP y comparación de ofertas","Extract tender clauses, prices and risks; compare offers with transparent, deterministic scoring.":"Extraiga cláusulas, precios y riesgos y compare ofertas con puntuación transparente y determinista.","Company workspace":"Espacio de la empresa","Loading workspaces…":"Cargando espacios…","Tender / RFP document":"Documento de licitación / RFP","Competing bids (optional for tender-only analysis)":"Ofertas competidoras (opcional para analizar solo la licitación)","PDF, DOCX, XLSX, CSV or TXT · max 25 MiB":"PDF, DOCX, XLSX, CSV o TXT · máximo 25 MiB","Upload up to 10 bid documents.":"Suba hasta 10 ofertas.","Analyze tender":"Analizar licitación","Compare bids":"Comparar ofertas","Print / Save PDF":"Imprimir / Guardar PDF","Export JSON":"Exportar JSON","Analysis summary":"Resumen del análisis","Competing bid comparison":"Comparación de ofertas","Rank":"Puesto","Bid":"Oferta","Score":"Puntuación","Price":"Precio","Readiness":"Preparación","Requirements & evidence":"Requisitos y pruebas","Risk register":"Registro de riesgos","Machine-readable result":"Resultado estructurado","Decision boundary:":"Límite de decisión:","Sign in required":"Se requiere iniciar sesión","Select a company workspace.":"Seleccione un espacio de empresa.","Select a tender/RFP file.":"Seleccione un documento de licitación.","Select at least one competing bid.":"Seleccione al menos una oferta competidora.","Analysis completed. Review all warnings before making a decision.":"Análisis completado. Revise las advertencias antes de decidir.","Extracting documents and evaluating evidence…":"Extrayendo documentos y evaluando pruebas…"},
 de:{"Return to workspace":"Zurück zum Arbeitsbereich","Checking session…":"Sitzung wird geprüft…","Tender intelligence":"Ausschreibungsanalyse","RFP & competing bid analysis":"RFP-Analyse und Angebotsvergleich","Extract tender clauses, prices and risks; compare offers with transparent, deterministic scoring.":"Vergleichen Sie Ausschreibungsklauseln, Preise und Risiken mit transparenter, deterministischer Bewertung.","Company workspace":"Unternehmensarbeitsbereich","Loading workspaces…":"Arbeitsbereiche werden geladen…","Tender / RFP document":"Ausschreibungs- / RFP-Dokument","Competing bids (optional for tender-only analysis)":"Wettbewerbsangebote (optional für reine Ausschreibungsanalyse)","PDF, DOCX, XLSX, CSV or TXT · max 25 MiB":"PDF, DOCX, XLSX, CSV oder TXT · maximal 25 MiB","Upload up to 10 bid documents.":"Laden Sie bis zu 10 Angebote hoch.","Analyze tender":"Ausschreibung analysieren","Compare bids":"Angebote vergleichen","Print / Save PDF":"Drucken / Als PDF speichern","Export JSON":"JSON exportieren","Analysis summary":"Analyseübersicht","Competing bid comparison":"Angebotsvergleich","Rank":"Rang","Bid":"Angebot","Score":"Punktzahl","Price":"Preis","Readiness":"Bereitschaft","Requirements & evidence":"Anforderungen und Nachweise","Risk register":"Risikoregister","Machine-readable result":"Strukturiertes Ergebnis","Decision boundary:":"Entscheidungsgrenze:","Sign in required":"Anmeldung erforderlich","Select a company workspace.":"Wählen Sie einen Unternehmensbereich.","Select a tender/RFP file.":"Wählen Sie ein Ausschreibungsdokument.","Select at least one competing bid.":"Wählen Sie mindestens ein Wettbewerbsangebot.","Analysis completed. Review all warnings before making a decision.":"Analyse abgeschlossen. Prüfen Sie alle Warnungen vor einer Entscheidung.","Extracting documents and evaluating evidence…":"Dokumente und Nachweise werden ausgewertet…"}
};
let lang=localStorage.getItem("bidlens-language")||((navigator.language||"en").slice(0,2));
if(!["en","fr","ar","es","de"].includes(lang))lang="en";
const translate=value=>(dictionaries[lang]||{})[value]||value;
const originals=new WeakMap();
function translateTree(node){
 if(node.nodeType===Node.TEXT_NODE){if(!originals.has(node))originals.set(node,node.nodeValue);const raw=originals.get(node);const trimmed=raw.trim();if(trimmed){const value=translate(trimmed);const lead=raw.slice(0,raw.length-raw.trimStart().length),tail=raw.slice(raw.trimEnd().length);node.nodeValue=lead+value+tail}return}
 if(node.nodeType!==Node.ELEMENT_NODE||["SCRIPT","STYLE","SELECT"].includes(node.tagName))return;
 for(const child of node.childNodes)translateTree(child);
}
function applyLanguage(next){lang=next;localStorage.setItem("bidlens-language",lang);document.documentElement.lang=lang;document.documentElement.dir=lang==="ar"?"rtl":"ltr";$("language").value=lang;translateTree(document.body)}
const status=(message,error=false)=>{ $("status").textContent=translate(message); $("status").style.color=error?"#ff8b8b":"#f4c76a"; };
const el=(tag,text,cls)=>{const node=document.createElement(tag);node.textContent=translate(text??"");if(cls)node.className=cls;return node};
$("language").onchange=event=>applyLanguage(event.target.value);
applyLanguage(lang);
try{
 const config=await fetch("/api/bid-analysis/config",{cache:"no-store"}).then(r=>r.json());
 if(!config.configured||!window.supabase){$("session-state").textContent="Authentication configuration unavailable";status("The server must be configured with SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY.",true);return}
 client=window.supabase.createClient(config.supabase_url,config.supabase_publishable_key);
 const state=await client.auth.getSession();session=state.data.session;
 if(!session){$("session-state").textContent="Sign in required";status("Sign in to BidLens AI first, then reopen this page.");return}
 $("session-state").textContent=session.user.email||"Signed in";
 const {data:members,error}=await client.from("organization_members").select("organization_id,role,organizations(id,name)").eq("user_id",session.user.id);
 if(error)throw error;
 $("workspace").replaceChildren(new Option("Select a workspace",""));
 for(const member of members||[]){const org=member.organizations;if(org?.id)$("workspace").add(new Option(org.name||org.id,org.id))}
 if($("workspace").options.length===2)$("workspace").selectedIndex=1;
}catch(error){status(error.message||"Unable to load the authenticated workspace.",true)}
async function run(path,compare){
 if(!session){status("Sign in to BidLens AI first.",true);return}
 if(!$("workspace").value){status("Select a company workspace.",true);return}
 const tender=$("tender").files[0];if(!tender){status("Select a tender/RFP file.",true);return}
 const bids=Array.from($("bids").files);if(compare&&!bids.length){status("Select at least one competing bid.",true);return}
 if(bids.length>10){status("Maximum 10 competing bids.",true);return}
 const total=tender.size+bids.reduce((n,f)=>n+f.size,0);if(total>120*1024*1024){status("Combined files exceed 120 MiB.",true);return}
 const form=new FormData();form.append("organization_id",$("workspace").value);form.append("tender",tender,tender.name);for(const file of bids)form.append("bids",file,file.name);
 $("analyze").disabled=$("compare").disabled=true;status("Extracting documents and evaluating evidence…");
 try{
  const response=await fetch(path,{method:"POST",headers:{Authorization:"Bearer "+session.access_token},body:form});
  const payload=await response.json();if(!response.ok)throw new Error(payload.error||"Analysis failed");
  lastResult=payload.analysis||payload.comparison;render(lastResult,compare);$("results").classList.remove("hidden");$("print").disabled=$("export").disabled=false;status("Analysis completed. Review all warnings before making a decision.");
 }catch(error){status(error.message||"Analysis failed.",true)}
 finally{$("analyze").disabled=$("compare").disabled=false}
}
function render(result,compare){
 $("stats").replaceChildren();const tender=result.tender||result;
 const values=[["Deadline",tender.deadline||"Not identified"],["Requirements",(tender.requirements||[]).length],["Line items",(tender.line_items||[]).length],["AI extraction",tender.ai_status||"deterministic"]];
 for(const [label,value] of values){const card=el("div",null,"stat");card.append(el("span",label),el("b",String(value)));$("stats").append(card)}
 $("warnings").replaceChildren();for(const warning of [...(tender.extraction_warnings||[]),...(result.bid_extraction_warnings?Object.entries(result.bid_extraction_warnings).flatMap(([name,items])=>items.map(item=>name+": "+item)):[])])$("warnings").append(el("p",warning,"risk"));
 $("recommendation").textContent=result.recommendation||"Tender analysis only — no competing bid comparison requested.";
 $("bid-rows").replaceChildren();for(const bid of result.bids||[]){const tr=document.createElement("tr");for(const value of [bid.rank??"—",bid.bid_name,bid.score+"/100",bid.price.total==null?"Not verified":bid.price.total+" "+(bid.price.currency||""),bid.readiness])tr.append(el("td",String(value)));$("bid-rows").append(tr)}
 $("bid-evidence").replaceChildren();for(const bid of result.bids||[]){const details=document.createElement("details");details.append(el("summary","Evidence in "+bid.bid_name));const screening=bid.eligibility_screening||{};const review=screening.status==="disqualification_review_required"?"DISQUALIFICATION REVIEW REQUIRED — missing mandatory evidence":screening.status==="no_missing_mandatory_evidence_detected"?"No missing mandatory evidence detected — manual legal review still required":"Eligibility not assessed — manual legal review required";details.append(el("p",review,"risk"));for(const check of bid.requirements||[]){const paragraph=el("p",check.category+" · "+check.status+" — "+(check.bid_evidence?.excerpt||"No matching offer excerpt found"),check.status==="evidence_found"?"good":"risk");details.append(paragraph)}$("bid-evidence").append(details)}
 $("requirements").replaceChildren();for(const req of tender.requirements||[]){const box=document.createElement("details");const summary=el("summary",(req.mandatory?"Mandatory · ":"")+req.category+" — "+req.description);box.append(summary,el("p",req.evidence?.excerpt||"No evidence excerpt"));$("requirements").append(box)}
 $("risks").replaceChildren();for(const risk of [...(tender.risks||[]),...(result.bids||[]).flatMap(b=>(b.risks||[]).map(r=>({...r,title:b.bid_name+": "+r.code})))]){const item=el("p",(risk.severity||"risk").toUpperCase()+" · "+(risk.title||risk.code)+" — "+(risk.detail||""),"risk");$("risks").append(item)}
 $("raw").textContent=JSON.stringify(result,null,2);
}
$("analyze").onclick=()=>run("/api/bid-analysis/analyze",false);
$("compare").onclick=()=>run("/api/bid-analysis/compare",true);
$("print").onclick=()=>window.print();
$("export").onclick=()=>{if(!lastResult)return;const blob=new Blob([JSON.stringify(lastResult,null,2)],{type:"application/json"});const url=URL.createObjectURL(blob);const link=document.createElement("a");link.href=url;link.download="bidlens-analysis.json";link.click();URL.revokeObjectURL(url)};
})();
</script></body></html>"""
    return HTMLResponse(page, headers=JSON_HEADERS)
