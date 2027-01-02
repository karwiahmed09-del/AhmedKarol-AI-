const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="description" content="BidLens AI — البحث في فرص الشراء العمومي وتحليل المناقصات.">
<title>BidLens AI | المناقصات العمومية</title>
<style>
:root{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;color:#14243a;background:#f4f7fb;font-synthesis:none}
*{box-sizing:border-box}body{margin:0}header{background:#10243b;color:#fff;padding:24px max(20px,calc((100vw - 1100px)/2));display:flex;align-items:center;justify-content:space-between;gap:18px;flex-wrap:wrap}
.brand{font-size:24px;font-weight:800;letter-spacing:.2px}.brand span{color:#63d8b5}.sub{color:#c4d1df;font-size:13px;margin-top:4px}
.lang button{border:1px solid #496078;background:transparent;color:#fff;padding:7px 10px;border-radius:8px;cursor:pointer}
main{max-width:1100px;margin:32px auto;padding:0 18px}.intro h1{font-size:clamp(25px,4vw,38px);margin:0 0 8px}.intro p{color:#5b6b7e;margin:0 0 24px}
.panel{background:#fff;border:1px solid #dfe7ef;border-radius:16px;padding:20px;box-shadow:0 8px 28px #19324d0b}
form{display:grid;grid-template-columns:minmax(180px,2fr) minmax(130px,1fr) minmax(150px,1fr) minmax(150px,1fr) auto;gap:10px}
input,select{min-width:0;width:100%;border:1px solid #cbd6e2;border-radius:9px;padding:12px;font:inherit;background:#fff;color:#14243a}
button.primary{background:#087d68;border:0;color:#fff;border-radius:9px;padding:12px 22px;font:inherit;font-weight:700;cursor:pointer}
button:disabled{opacity:.5;cursor:not-allowed}
#status{color:#5b6b7e;font-size:14px;margin:18px 2px 10px}.state{display:inline-block;border-radius:20px;padding:4px 9px;font-size:12px;font-weight:700}.state-open{background:#e6f5f0;color:#087d68}.state-closed{background:#fcebea;color:#a52a2a}.state-completed{background:#e9eaff;color:#4845a5}.state-review{background:#fff4d8;color:#805b00}.results{display:grid;gap:12px;margin-top:12px}
.item{background:#fff;border:1px solid #dfe7ef;border-radius:13px;padding:16px}.item h2{font-size:17px;line-height:1.6;margin:0 0 8px}.buyer{color:#087d68;font-weight:650;margin-bottom:9px}.award{color:#344b63;font-size:13px;font-weight:700;margin:4px 0}.summary{color:#5b6b7e;font-size:13px;line-height:1.7;margin:8px 0}
.meta{display:flex;gap:8px 18px;flex-wrap:wrap;color:#5b6b7e;font-size:13px}.source{font-size:11px;font-weight:700;background:#e6f5f0;color:#087d68;border-radius:20px;padding:4px 9px}
a{color:#087d68;text-decoration:none;font-weight:650}.bottom{display:flex;justify-content:space-between;align-items:center;gap:10px;margin:18px 0 35px}.bottom button{border:1px solid #cbd6e2;background:white;border-radius:8px;padding:9px 15px;cursor:pointer}
footer{text-align:center;color:#718096;font-size:12px;padding:20px}
@media(max-width:760px){form{grid-template-columns:1fr 1fr}form input{grid-column:1/-1}form button{grid-column:1/-1}.item h2{font-size:16px}}
</style>
</head>
<body>
<header><div><div class="brand">BidLens <span>AI</span></div><div class="sub" id="tagline">منصة البحث الذكي في المناقصات العمومية</div></div>
<a href="/account/security" style="color:#d8f4ec;text-decoration:none;font-size:13px;font-weight:650">إعدادات الحساب</a> <a href="/tools/tender-analysis" style="color:#d8f4ec;text-decoration:none;font-size:13px;font-weight:650">فحص كراس الشروط</a> <a href="/tools/historical-intelligence" style="color:#d8f4ec;text-decoration:none;font-size:13px;font-weight:650">ذاكرة المناقصات</a> <div class="lang" aria-label="Language"><button type="button" data-lang="ar">العربية</button> <button type="button" data-lang="fr">FR</button> <button type="button" data-lang="en">EN</button></div></header>
<main><section class="intro"><h1 id="heading">اعثر على المناقصات المناسبة، وافهم شروطها قبل أن تشارك</h1><p id="description">اكتشف فرص الشراء العمومي حسب نشاط شركتك، ثم افحص كراس الشروط لاستخراج المتطلبات والآجال والمخاطر والأدلة من الوثيقة. تحقّق دائمًا من الإعلان الأصلي قبل الإيداع.</p><p style="margin:0 0 18px"><a href="/tools/tender-analysis" style="display:inline-block;background:#087d68;color:#fff;padding:11px 17px;border-radius:9px;font-weight:750">حلّل كراس الشروط واحصل على تقرير أولي ←</a></p></section>
<section class="panel"><form id="search"><input id="q" maxlength="120" placeholder="كلمات مفتاحية: تجهيزات طبية، أشغال، خدمات" aria-label="Search keywords">
<input id="region" maxlength="80" placeholder="البلد أو رمزه مثل TN" aria-label="Country">
<select id="source" aria-label="Source"><option value="">كل المصادر</option><option value="HAICOP">HAICOP · تونس</option><option value="TUNEPS">TUNEPS · تونس</option><option value="TED">TED · الاتحاد الأوروبي</option><option value="WORLDBANK">World Bank · مشاريع ممولة</option><option value="PNCP">PNCP · البرازيل</option><option value="BOAMP">BOAMP · فرنسا</option><option value="CanadaBuys">CanadaBuys · كندا</option><option value="CanadaBuys Awards">CanadaBuys · نتائج الإسناد</option><option value="UK Find a Tender">UK Find a Tender · المملكة المتحدة</option><option value="UK Contracts Finder">UK Contracts Finder · المملكة المتحدة</option></select>
<select id="statusFilter" aria-label="Tender status"><option value="open">المناقصات الصالحة</option><option value="closed">المناقصات المنتهية</option><option value="completed">المناقصات المكتملة</option><option value="review_required">تحتاج إلى مراجعة</option><option value="all">كل الحالات</option></select>
<button class="primary" id="submit" type="submit">بحث</button></form>
<div id="sourceStatus" role="status" aria-live="polite" style="font-size:12px;color:#5b6b7e;margin:12px 2px 0"></div><div id="status" role="status" aria-live="polite">جارٍ تحميل أحدث المناقصات…</div><div id="results" class="results"></div>
<div class="bottom"><button id="prev" type="button" disabled>السابق</button><span id="page">الصفحة 1</span><button id="next" type="button" disabled>التالي</button></div>
</section></main><footer id="footer">BidLens AI — بيانات المصدر العام. لا تمثل هذه النتائج قرار أهلية أو توصية قانونية.</footer>
<script nonce="__NONCE__">
(()=> {
const copy={
ar:{tagline:"منصة البحث الذكي في المناقصات العمومية",heading:"اكتشف فرص المناقصات المناسبة لنشاطك",description:"ابحث في الإعلانات العمومية المنشورة. راجع دائمًا الإعلان الأصلي وكراس الشروط قبل اتخاذ قرار المشاركة.",keywords:"كلمات مفتاحية: تجهيزات طبية، أشغال، خدمات",country:"البلد أو رمزه مثل TN",sources:"كل المصادر",statusLabel:"حالة المناقصة",countryName:"البلد",categoryLabel:"الفئة",openFilter:"الصالحة للمشاركة",reviewFilter:"تحتاج إلى مراجعة",closedFilter:"المنتهية",completedFilter:"المكتملة / تمت الترسية",allFilter:"كل الحالات",search:"بحث",loading:"جارٍ تحميل المناقصات…",empty:"لا توجد نتائج مطابقة.",error:"تعذر تحميل النتائج الآن. حاول مجددًا.",previous:"السابق",next:"التالي",page:"الصفحة",buyer:"المشتري",awardeeLabel:"الفائز",awardValueLabel:"قيمة العقد المُسنَد",deadline:"آخر أجل",published:"تاريخ النشر",open:"صالحة للمشاركة",review:"تتطلب المراجعة",closed:"منتهية",completed:"مكتملة / تمت الترسية",details:"الإعلان الأصلي",footer:"BidLens AI — بيانات المصدر العام. لا تمثل هذه النتائج قرار أهلية أو توصية قانونية."},
fr:{tagline:"Recherche intelligente des marchés publics",heading:"Trouvez les appels d’offres adaptés à votre activité",description:"Recherchez les avis publiés. Vérifiez toujours l’avis original et le cahier des charges avant de soumissionner.",keywords:"Mots-clés : matériel médical, travaux, services",country:"Pays ou code, ex. TN",sources:"Toutes les sources",statusLabel:"Statut de l’avis",countryName:"Pays",categoryLabel:"Catégorie",openFilter:"Encore valides",reviewFilter:"À vérifier",closedFilter:"Expirés",completedFilter:"Attribués / terminés",allFilter:"Tous les statuts",search:"Rechercher",loading:"Chargement des avis…",empty:"Aucun résultat.",error:"Chargement impossible. Réessayez.",previous:"Précédent",next:"Suivant",page:"Page",buyer:"Acheteur",awardeeLabel:"Titulaire",awardValueLabel:"Montant attribué",deadline:"Date limite",published:"Publication",open:"Valide",review:"À vérifier",closed:"Expiré",completed:"Attribué / terminé",details:"Avis original",footer:"BidLens AI — Données publiques. Ces résultats ne constituent pas une décision d’éligibilité ou un avis juridique."},
en:{tagline:"Intelligent public procurement discovery",heading:"Find tenders that fit your business",description:"Search published public notices. Always verify the original notice and tender documents before bidding.",keywords:"Keywords: medical equipment, construction, services",country:"Country or code, e.g. TN",sources:"All sources",statusLabel:"Tender status",countryName:"Country",categoryLabel:"Category",openFilter:"Still open",reviewFilter:"Needs review",closedFilter:"Expired",completedFilter:"Awarded / completed",allFilter:"All statuses",search:"Search",loading:"Loading notices…",empty:"No matching notices.",error:"Could not load results. Please retry.",previous:"Previous",next:"Next",page:"Page",buyer:"Buyer",awardeeLabel:"Awardee",awardValueLabel:"Awarded contract value",deadline:"Deadline",published:"Published",open:"Open",review:"Review required",closed:"Expired",completed:"Completed / awarded",details:"Original notice",footer:"BidLens AI — Public-source data. Results are not an eligibility decision or legal advice."}
};
const sourceChoices={
ar:[["","كل المصادر"],["HAICOP","HAICOP · تونس"],["TUNEPS","TUNEPS · تونس"],["TED","TED · الاتحاد الأوروبي"],["WORLDBANK","World Bank · مشاريع ممولة"],["PNCP","PNCP · البرازيل"],["BOAMP","BOAMP · فرنسا"],["CanadaBuys","CanadaBuys · كندا"],["CanadaBuys Awards","CanadaBuys · نتائج الإسناد"],["UK Find a Tender","UK Find a Tender · المملكة المتحدة"],["UK Contracts Finder","UK Contracts Finder · المملكة المتحدة"]],
fr:[["","Toutes les sources"],["HAICOP","HAICOP · Tunisie"],["TUNEPS","TUNEPS · Tunisie"],["TED","TED · Union européenne"],["WORLDBANK","World Bank · Projets financés"],["PNCP","PNCP · Brésil"],["BOAMP","BOAMP · France"],["CanadaBuys","CanadaBuys · Canada"],["CanadaBuys Awards","CanadaBuys · Résultats des marchés"],["UK Find a Tender","UK Find a Tender · Royaume-Uni"],["UK Contracts Finder","UK Contracts Finder · Royaume-Uni"]],
en:[["","All sources"],["HAICOP","HAICOP · Tunisia"],["TUNEPS","TUNEPS · Tunisia"],["TED","TED · European Union"],["WORLDBANK","World Bank · Financed projects"],["PNCP","PNCP · Brazil"],["BOAMP","BOAMP · France"],["CanadaBuys","CanadaBuys · Canada"],["CanadaBuys Awards","CanadaBuys · Award results"],["UK Find a Tender","UK Find a Tender · United Kingdom"],["UK Contracts Finder","UK Contracts Finder · United Kingdom"]]
};
let lang="ar",offset=0,hasMore=false,limit=20,sourceSyncStatuses={};
const el=id=>document.getElementById(id);
function sourceStatusLabel(status){const labels={ar:{success:"مزامنة ناجحة",partial:"مزامنة جزئية",error:"خطأ في المزامنة",never:"لم تتم المزامنة"},fr:{success:"Synchronisation réussie",partial:"Partielle",error:"Erreur de synchronisation",never:"Jamais synchronisée"},en:{success:"Sync successful",partial:"Partial sync",error:"Sync error",never:"Never synced"}};return labels[lang][status]||status;}
function applySourceStatuses(){const select=el("source");for(const option of select.options){if(!option.value)continue;const status=sourceSyncStatuses[option.value];if(status)option.textContent=option.textContent.replace(/ · (مزامنة ناجحة|مزامنة جزئية|خطأ في المزامنة|لم تتم المزامنة|Synchronisation réussie|Partielle|Erreur de synchronisation|Jamais synchronisée|Sync successful|Partial sync|Sync error|Never synced)$/,"")+ " · "+sourceStatusLabel(status);}}
async function refreshSourceStatuses(){
  try{
    const response=await fetch("/api/sources/status",{headers:{Accept:"application/json"}});
    if(!response.ok)throw new Error("status unavailable");
    const data=await response.json();
    sourceSyncStatuses=Object.fromEntries(data.sources.map(source=>[source.id,source.sync_status]));
    applySourceStatuses();
    const counts={success:0,partial:0,error:0,never:0};
    for(const source of data.sources)counts[source.sync_status]=(counts[source.sync_status]||0)+1;
    el("sourceStatus").textContent=lang==="ar"
      ?"حالة المصادر: "+counts.success+" ناجحة، "+counts.partial+" جزئية، "+counts.error+" بها أخطاء، "+counts.never+" لم تتم مزامنتها. وجود المصدر لا يعني أن بياناته محدثة."
      :lang==="fr"
      ?"État des sources : "+counts.success+" réussies, "+counts.partial+" partielles, "+counts.error+" en erreur, "+counts.never+" jamais synchronisées. La présence d’une source ne garantit pas son actualisation."
      :"Source status: "+counts.success+" successful, "+counts.partial+" partial, "+counts.error+" errors, "+counts.never+" never synced. Listing a source does not mean its data is current.";
  }catch{
    el("sourceStatus").textContent=lang==="ar"?"تعذر تحميل حالة تحديث المصادر.":lang==="fr"?"État de synchronisation indisponible.":"Source sync status unavailable.";
  }
}
function setLanguage(next){lang=next;const t=copy[lang];document.documentElement.lang=lang;document.documentElement.dir=lang==="ar"?"rtl":"ltr";["tagline","heading","description","footer"].forEach(k=>el(k).textContent=t[k]);el("q").placeholder=t.keywords;el("region").placeholder=t.country;const sourceSelect=el("source"),selectedSource=sourceSelect.value;sourceSelect.replaceChildren(...sourceChoices[lang].map(([value,label])=>{const option=node("option",label);option.value=value;return option;}));if(sourceChoices[lang].some(([value])=>value===selectedSource))sourceSelect.value=selectedSource;applySourceStatuses();el("statusFilter").options[0].textContent=t.openFilter;el("statusFilter").options[1].textContent=t.closedFilter;el("statusFilter").options[2].textContent=t.completedFilter;el("statusFilter").options[3].textContent=t.reviewFilter;el("statusFilter").options[4].textContent=t.allFilter;el("submit").textContent=t.search;el("prev").textContent=t.previous;el("next").textContent=t.next;load();}
function node(tag,text,cls){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;}
function render(rows){const root=el("results");root.replaceChildren();for(const row of rows){const card=node("article",undefined,"item");card.append(node("span",row.source||"","source"));card.append(node("h2",row.title||"—"));if(row.buyer)card.append(node("div",copy[lang].buyer+": "+row.buyer,"buyer"));if(row.awardee)card.append(node("div",copy[lang].awardeeLabel+": "+row.awardee,"buyer"));if(row.award_amount)card.append(node("div",copy[lang].awardValueLabel+": "+row.award_amount+(row.award_currency?" "+row.award_currency:""),"award"));if(row.summary)card.append(node("p",row.summary,"summary"));const meta=node("div",undefined,"meta");if(row.region)meta.append(node("span",copy[lang].countryName+": "+row.region));if(row.category)meta.append(node("span",copy[lang].categoryLabel+": "+row.category));meta.append(node("span",copy[lang].deadline+": "+(row.deadline||"—")));meta.append(node("span",copy[lang].published+": "+(row.published_at||"—")));const status=row.status==="open"?copy[lang].open:row.status==="closed"?copy[lang].closed:row.status==="completed"?copy[lang].completed:copy[lang].review;meta.append(node("span",status,"state "+(row.status==="open"?"state-open":row.status==="closed"?"state-closed":row.status==="completed"?"state-completed":"state-review")));card.append(meta);if(row.url){const link=node("a",copy[lang].details);link.href=row.url;link.target="_blank";link.rel="noopener noreferrer";card.append(link);}root.append(card);}}
async function load(){const t=copy[lang];el("status").textContent=t.loading;el("submit").disabled=true;try{const params=new URLSearchParams({q:el("q").value,region:el("region").value,source:el("source").value,status:el("statusFilter").value,limit:String(limit),offset:String(offset)});const response=await fetch("/api/opportunities?"+params.toString(),{headers:{Accept:"application/json"}});if(!response.ok)throw new Error("HTTP "+response.status);const data=await response.json();if(!Array.isArray(data.data)||!data.pagination)throw new Error("Invalid response");hasMore=Boolean(data.pagination.has_more);render(data.data);el("status").textContent=data.data.length?String(data.data.length):t.empty;el("page").textContent=t.page+" "+(Math.floor(offset/limit)+1);el("prev").disabled=offset===0;el("next").disabled=!hasMore;}catch(e){el("status").textContent=t.error;el("results").replaceChildren();el("prev").disabled=true;el("next").disabled=true;}finally{el("submit").disabled=false;}}
el("search").addEventListener("submit",e=>{e.preventDefault();offset=0;load();});el("statusFilter").addEventListener("change",()=>{offset=0;load();});el("prev").addEventListener("click",()=>{offset=Math.max(0,offset-limit);load();});el("next").addEventListener("click",()=>{offset+=limit;load();});document.querySelectorAll("[data-lang]").forEach(b=>b.addEventListener("click",()=>setLanguage(b.dataset.lang)));load();refreshSourceStatuses();
})();
</script></body></html>`;
export function publicSearchPage(): Response {
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))));
  const body = html.replace("__NONCE__", nonce);
  return new Response(body, { status: 200, headers: {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Frame-Options": "DENY",
  }});
}
