const html = String.raw`<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>BidLens AI — فاحص المناقصات</title>
<meta name="description" content="فحص أولي لكراسات الشروط واستخراج الآجال والمتطلبات والأدلة والمخاطر.">
<style>
:root{color-scheme:light;--ink:#172b3a;--muted:#617486;--line:#dce5eb;--brand:#087f70;--soft:#eef7f5;--warn:#fff5e5;--danger:#fff0ee}
*{box-sizing:border-box}body{margin:0;background:#f4f7f9;color:var(--ink);font-family:Tahoma,Arial,sans-serif;line-height:1.65}
header{background:#102b3b;color:#fff;padding:16px max(20px,calc((100% - 1080px)/2));display:flex;align-items:center;justify-content:space-between;gap:16px}
.brand{font-weight:800;font-size:19px;letter-spacing:.2px}.brand span{color:#5ed0b7}header a{color:#d6eee9;text-decoration:none;font-size:13px}
main{width:min(100% - 28px,1000px);margin:28px auto 60px}.intro{margin-bottom:22px}.eyebrow{color:var(--brand);font-size:12px;font-weight:800}.intro h1{font-size:clamp(24px,4vw,34px);margin:4px 0}.intro p{color:var(--muted);margin:0}
.panel,.result{background:#fff;border:1px solid var(--line);border-radius:16px;padding:22px;margin-top:16px;box-shadow:0 8px 26px #18384b0a}
.panel h2,.result h2{font-size:18px;margin:0 0 12px}.hint{font-size:13px;color:var(--muted);margin:0 0 12px}
label{display:block;font-weight:700;font-size:13px;margin:12px 0 6px}
input[type=file],textarea{width:100%;border:1px solid #cbd8df;border-radius:10px;padding:12px;background:#fff;color:var(--ink);font:inherit}
textarea{min-height:180px;resize:vertical}input:focus,textarea:focus{outline:3px solid #087f7025;border-color:var(--brand)}
.actions{display:flex;flex-wrap:wrap;gap:9px;margin-top:14px}
button{border:1px solid #cbd8df;border-radius:9px;background:#fff;color:var(--ink);padding:10px 15px;font:700 13px Tahoma,Arial;cursor:pointer}
button.primary{background:var(--brand);border-color:var(--brand);color:#fff}button:disabled{opacity:.45;cursor:not-allowed}
#status{min-height:26px;margin:12px 0 0;font-size:13px;color:var(--muted)}.disclaimer{background:var(--warn);border:1px solid #f2dfbd;border-radius:10px;padding:12px;font-size:12px;color:#674b1b;margin-top:16px}
.hidden{display:none!important}.stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin:14px 0}
.stat{background:var(--soft);border-radius:11px;padding:12px}.stat small{display:block;color:var(--muted);font-size:12px}.stat strong{font-size:19px}
.deadline{border-right:4px solid var(--brand);padding:8px 13px;background:#f4faf8;border-radius:8px;margin:12px 0}
.item{border:1px solid var(--line);border-radius:10px;padding:13px;margin:9px 0}.item strong{display:inline-block;margin-left:7px}.pill{font-size:11px;background:#eaf4f1;color:#17665a;border-radius:20px;padding:3px 8px}.pill.warn{background:#fff1dc;color:#805516}.evidence{font-size:12px;color:var(--muted);border-top:1px dashed var(--line);margin-top:8px;padding-top:7px;overflow-wrap:anywhere}
.warning{background:var(--danger);border-color:#f0d5d1}.muted{color:var(--muted);font-size:13px}
footer{text-align:center;color:#82919c;font-size:12px;padding:24px}
@media(max-width:620px){main{width:calc(100% - 20px);margin-top:18px}.panel,.result{padding:15px}.stats{grid-template-columns:1fr 1fr}.actions button{flex:1 1 42%}}
@media print{body{background:#fff}header,.intro,.panel,.export-actions,footer{display:none!important}main{width:100%;margin:0}.result{border:0;box-shadow:none;padding:0}.item{break-inside:avoid}}
</style>
</head>
<body>
<header><div class="brand">BidLens <span>AI</span></div><nav><a href="/login">تسجيل الدخول</a> · <a href="/">العودة إلى البحث عن المناقصات</a> · <a href="/tools/bid-comparison">مقارنة العروض المحفوظة</a></nav></header>
<main>
<section class="intro"><div class="eyebrow">أداة تحليل الوثائق — Cloudflare</div><h1>فاحص كراس الشروط والمناقصات</h1><p>ارفع الوثيقة أو ألصق نصها لاستخراج الآجال والمتطلبات والأدلة والتنبيهات في تقرير منظم.</p></section>
<section class="panel" aria-labelledby="inputTitle">
<h2 id="inputTitle">1. أدخل وثيقة المناقصة</h2>
<p class="hint">يتطلب تسجيل الدخول. الصيغ المدعومة: PDF وDOCX وXLSX وXLS وCSV وTXT. الحد الأقصى 25 ميغابايت. لا يتم حفظ الملف أو النص.</p>
<label for="document">رفع ملف</label><input id="document" type="file" accept=".pdf,.docx,.xlsx,.xls,.csv,.txt,application/pdf">
<label for="source">أو ألصق النص هنا</label><textarea id="source" maxlength="1200000" placeholder="ألصق نص الإعلان أو كراس الشروط هنا…"></textarea>
<div class="actions">
<button id="sample" type="button">إدراج نص تجريبي</button>
<button id="analyze" class="primary" type="button">حلّل الوثيقة</button>
<button id="clear" type="button">مسح</button>
</div><p id="status" role="status" aria-live="polite"></p>
</section>
<section id="output" class="result hidden" aria-live="polite">
<h2>2. تقرير الفحص الأولي</h2>
<div id="reportName" class="muted"></div>
<div class="deadline"><strong>آخر أجل لتقديم العروض:</strong> <span id="deadline">غير محدد</span></div>
<div class="stats">
<div class="stat"><small>المتطلبات المستخرجة</small><strong id="count">0</strong></div>
<div class="stat"><small>التنبيهات والمخاطر</small><strong id="risks">0</strong></div>
<div class="stat"><small>عدد الكلمات</small><strong id="words">0</strong></div>
</div>
<h2>المتطلبات والشروط مع الأدلة</h2><div id="requirements"></div>
<h2 style="margin-top:22px">التنبيهات والمخاطر</h2><div id="warnings"></div>
<div id="extractionWarnings" class="muted"></div>
<div class="disclaimer" id="disclaimer">هذا فحص آلي أولي للمساعدة على المراجعة، وليس قرار أهلية قانونياً. يجب التثبت من الإعلان وكراس الشروط الأصليين وكل الملاحق.</div>
<div class="actions export-actions">
<button id="printReport" type="button">طباعة / حفظ PDF</button>
<button id="wordReport" type="button">تنزيل تقرير HTML (يفتح في Word)</button>
<button id="csvReport" type="button">تنزيل CSV (متوافق مع Excel)</button>
<button id="download" type="button">تنزيل JSON</button>
</div>
</section>
</main><footer>BidLens AI — فحص أولي مع الاحتفاظ بالدليل من الوثيقة الأصلية</footer>
<script nonce="__NONCE__">
(()=>{
"use strict";
const byId=id=>document.getElementById(id);
let lastReport=null;
const sample="طلب عروض لتجهيزات طبية.\\nآخر أجل لقبول العروض: 15 فيفري 2027 على الساعة 10:00 صباحاً.\\nيجب على المشارك تقديم نسخة من السجل التجاري وشهادة الانخراط بالصندوق الوطني للضمان الاجتماعي.\\nيلتزم العارض بتقديم ضمان مؤقت وتأمين المسؤولية المدنية.\\nمدة التسليم 30 يوماً من تاريخ إعلامه بالصفقة.\\nيشترط تقديم شهادة ISO 9001.";
const make=(tag,text,className)=>{const el=document.createElement(tag);if(text!==undefined)el.textContent=String(text);if(className)el.className=className;return el;};
function render(payload){
const report=payload.data;lastReport=report;byId("output").classList.remove("hidden");
byId("reportName").textContent="الوثيقة: "+(report.document_name||"غير محددة");
byId("deadline").textContent=(report.deadline||"غير محدد")+(report.deadline_time?" — "+report.deadline_time:"");
byId("count").textContent=String(report.requirements?.length||0);byId("risks").textContent=String(report.risks?.length||0);
byId("words").textContent=String(payload.extraction?.words||0);
const req=byId("requirements");req.replaceChildren();
for(const item of report.requirements||[]){
const card=make("article",undefined,"item");const heading=make("div");
heading.append(make("strong",item.category||"متطلب"),make("span",item.mandatory?"إلزامي محتمل":"للمراجعة",item.mandatory?"pill":"pill warn"));
card.append(heading,make("div",item.description||""));
const excerpt=item.evidence?.excerpt||"";if(excerpt)card.append(make("div","الدليل: "+excerpt,"evidence"));
req.append(card);
}
if(!req.children.length)req.append(make("p","لم يتم استخراج متطلبات مؤكدة؛ يلزم فحص يدوي.","muted"));
const warnings=byId("warnings");warnings.replaceChildren();
for(const risk of report.risks||[]){const card=make("div",undefined,"item warning");card.append(make("strong",risk.code||"تنبيه"),make("p",risk.detail||"يرجى مراجعة الوثيقة."));warnings.append(card);}
if(!warnings.children.length)warnings.append(make("p","لم تُكتشف تنبيهات آلية. هذا لا يثبت خلو الوثيقة من المخاطر.","muted"));
const extraction=payload.extraction||{};byId("extractionWarnings").textContent=(extraction.warnings||[]).join(" — ");
byId("disclaimer").textContent=report.disclaimer||"فحص أولي فقط؛ تحقق من الوثيقة الأصلية.";
}
async function analyze(){
const file=byId("document").files?.[0];const text=byId("source").value.trim();
if(!file&&!text){byId("status").textContent="ارفع ملفاً أو أدخل نص المناقصة أولاً.";return;}
byId("analyze").disabled=true;byId("status").textContent="يتم استخراج النص وفحص الشروط…";
try{
const form=new FormData();if(file)form.append("document",file);else form.append("text",text);
const response=await fetch("/api/tools/tender-analysis",{method:"POST",headers:{Accept:"application/json"},body:form});
const payload=await response.json();if(!response.ok)throw new Error(payload.error||"تعذر تحليل الوثيقة.");
render(payload);byId("status").textContent="اكتمل الفحص. لم يتم حفظ الملف أو النص.";
}catch(error){byId("status").textContent=error?.message||"تعذر التحليل؛ تحقق من الملف وحاول مجدداً.";}
finally{byId("analyze").disabled=false;}
}
function csvCell(value){const text=String(value??"");const safe=/^[\\u0000-\\u0020]*[=+\\-@]/.test(text)?"'"+text:text;return '"'+safe.replace(/"/g,'""')+'"';}
function download(blob,name){const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function escapeHtml(value){return String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
byId("sample").addEventListener("click",()=>{byId("document").value="";byId("source").value=sample;byId("status").textContent="تم إدراج نص تجريبي؛ اضغط «حلّل الوثيقة».";});
byId("analyze").addEventListener("click",analyze);
byId("clear").addEventListener("click",()=>{byId("document").value="";byId("source").value="";byId("output").classList.add("hidden");byId("status").textContent="";lastReport=null;});
byId("printReport").addEventListener("click",()=>{if(lastReport)window.print();});
byId("csvReport").addEventListener("click",()=>{if(!lastReport)return;const rows=[["النوع","المعرف","التصنيف/الرمز","الوصف","إلزامي محتمل","الدليل","الحالة"],...(lastReport.requirements||[]).map(r=>["متطلب",r.id,r.category,r.description,r.mandatory?"نعم":"غير مؤكد",r.evidence?.excerpt,r.status]),...(lastReport.risks||[]).map(r=>["خطر","",r.code,r.detail,"",r.evidence?.excerpt,r.severity])];const csv="\uFEFF"+rows.map(row=>row.map(csvCell).join(",")).join("\r\n");download(new Blob([csv],{type:"text/csv;charset=utf-8"}),"bidlens-tender-requirements.csv");});
byId("wordReport").addEventListener("click",()=>{if(!lastReport)return;const rows=(lastReport.requirements||[]).map(r=>"<tr><td>"+escapeHtml(r.id)+"</td><td>"+escapeHtml(r.category)+"</td><td>"+escapeHtml(r.description)+"</td><td>"+(r.mandatory?"نعم":"غير مؤكد")+"</td><td>"+escapeHtml(r.evidence?.excerpt)+"</td></tr>").join("");const doc="<!doctype html><html lang='ar' dir='rtl'><meta charset='utf-8'><h1>BidLens AI — تقرير فحص المناقصة</h1><p>"+escapeHtml(lastReport.document_name)+"</p><h2>آخر أجل: "+escapeHtml(lastReport.deadline||"غير محدد")+"</h2><table border='1' cellpadding='6'><tr><th>المعرف</th><th>التصنيف</th><th>الشرط</th><th>إلزامي محتمل</th><th>الدليل</th></tr>"+rows+"</table><h2>المخاطر</h2><ul>"+(lastReport.risks||[]).map(r=>"<li>"+escapeHtml(r.code)+" — "+escapeHtml(r.detail)+"</li>").join("")+"</ul><p>"+escapeHtml(lastReport.disclaimer)+"</p></html>";download(new Blob(["\uFEFF",doc],{type:"text/html;charset=utf-8"}),"bidlens-tender-report.html");});
byId("download").addEventListener("click",()=>{if(!lastReport)return;download(new Blob([JSON.stringify(lastReport,null,2)],{type:"application/json"}),"bidlens-tender-analysis.json");});
})();
</script></body></html>`;

export function tenderAnalysisPage(): Response {
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))));
  return new Response(html.replace("__NONCE__", nonce), { status: 200, headers: {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Security-Policy": "default-src 'none'; script-src 'nonce-" + nonce + "'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-Frame-Options": "DENY",
  }});
}
