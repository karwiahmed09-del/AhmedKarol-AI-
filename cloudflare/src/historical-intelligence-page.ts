const html = String.raw`<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>BidLens AI — ذاكرة المناقصات</title>
<style>
:root{color-scheme:light;--ink:#172b3a;--muted:#617486;--line:#dce5eb;--brand:#087f70;--soft:#eef7f5}
*{box-sizing:border-box}body{margin:0;background:#f4f7f9;color:var(--ink);font:15px/1.7 Tahoma,Arial,sans-serif}
header{background:#102b3b;color:#fff;padding:16px max(18px,calc((100% - 1080px)/2));display:flex;justify-content:space-between;gap:12px;align-items:center}
header a{color:#d6eee9;text-decoration:none;font-size:13px}.brand{font-weight:800;font-size:19px}.brand span{color:#5ed0b7}
main{width:min(100% - 28px,1040px);margin:28px auto 60px}.intro h1{font-size:clamp(24px,4vw,34px);margin:4px 0}.intro p,.muted{color:var(--muted)}
.panel{background:#fff;border:1px solid var(--line);border-radius:15px;padding:20px;margin:16px 0;box-shadow:0 8px 26px #18384b0a}
.stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}.outcome-stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}.outcome-stat{background:#f7f9fb;border:1px solid var(--line);border-radius:10px;padding:12px}.outcome-stat small{display:block;color:var(--muted)}.outcome-stat strong{font-size:21px}.outcome-pattern{border:1px solid var(--line);border-radius:10px;padding:11px;background:#fff}.outcome-pattern strong{display:block}.outcome-pattern small{color:var(--muted);font-size:12px}.stat{background:var(--soft);border-radius:12px;padding:15px}.stat small{display:block;color:var(--muted)}.stat strong{font-size:25px}
.actions{display:flex;gap:9px;flex-wrap:wrap}button{border:1px solid #cbd8df;background:white;border-radius:9px;padding:9px 14px;font:700 13px Tahoma;cursor:pointer}button.primary{background:var(--brand);border-color:var(--brand);color:white}
.list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.pattern{border:1px solid var(--line);border-radius:11px;padding:13px}.pattern strong{display:block;font-size:16px}.meta{color:var(--muted);font-size:12px}.evidence{margin-top:9px;display:grid;gap:4px}.evidence-link{color:var(--brand);font-size:13px;text-decoration:none;font-weight:700}.evidence-link:hover{text-decoration:underline}.count{display:inline-block;background:#eaf4f1;color:#17665a;padding:2px 9px;border-radius:20px;font-size:12px;margin-top:6px}
#status{min-height:24px;color:var(--muted);font-size:13px}.notice{background:#fff6e8;border:1px solid #f0dfc2;border-radius:10px;padding:12px;color:#6d511f;font-size:13px}
footer{text-align:center;color:#82919c;font-size:12px;padding:22px}
@media(max-width:640px){main{width:calc(100% - 20px);margin-top:18px}.stats{grid-template-columns:1fr 1fr}.outcome-stats{grid-template-columns:1fr 1fr}.list{grid-template-columns:1fr}.panel{padding:15px}}
</style></head>
<body><header><div class="brand">BidLens <span>AI</span></div><nav><a href="/">البحث عن المناقصات</a></nav></header>
<main>
<section class="intro"><div style="color:#087f70;font-size:12px;font-weight:800">وكيل الذاكرة التاريخية</div><h1>ماذا تعلّم الوكيل من المناقصات السابقة؟</h1><p>لوحة تعرض الأنماط المستخرجة من الإعلانات العمومية المغلقة والمكتملة، مع عدد مرات ظهور كل نمط ومراجع الأدلة.</p></section>
<section class="panel"><div class="stats">
<div class="stat"><small>المناقصات التي تعلّم منها</small><strong id="learned">—</strong></div>
<div class="stat"><small>الأنماط المستخرجة</small><strong id="patterns">—</strong></div>
<div class="stat"><small>آخر دورة تعلم</small><strong id="lastRun">—</strong></div>
</div><div class="actions" style="margin-top:15px"><button id="refresh" class="primary">تحديث البيانات</button></div><p id="status" role="status" aria-live="polite">جارٍ تحميل بيانات الذاكرة…</p></section>
<section class="panel"><h2>نتائج الصفقات المنشورة رسمياً</h2><p class="muted">هذه الأعداد مستخرجة من صفحات نتائج HAICOP، وليست استنتاجاً من انتهاء آجال المناقصات.</p><div class="outcome-stats">
<div class="outcome-stat"><small>إجمالي النتائج المستوردة</small><strong id="outcomeTotal">—</strong></div>
<div class="outcome-stat"><small>إجمالي النتائج لدى HAICOP</small><strong id="outcomeSourceTotal">—</strong></div>
<div class="outcome-stat"><small>نسبة تغطية المصدر</small><strong id="outcomeProgress">—</strong></div>
<div class="outcome-stat"><small>مسندة</small><strong id="outcomeAwarded">—</strong></div>
<div class="outcome-stat"><small>غير مثمرة</small><strong id="outcomeUnsuccessful">—</strong></div>
<div class="outcome-stat"><small>ملغاة</small><strong id="outcomeCancelled">—</strong></div>
<div class="outcome-stat"><small>نتائج تعلّم منها الوكيل</small><strong id="outcomeLearned">—</strong></div>
<div class="outcome-stat"><small>أنماط نتائج مستخرجة</small><strong id="outcomePatterns">—</strong></div>
<div class="outcome-stat"><small>نتائج بانتظار التعلّم</small><strong id="outcomePending">—</strong></div>
</div><h3 style="margin:18px 0 8px">أنماط تعلّمها الوكيل حسب النتيجة</h3><div id="outcomePatternList" class="list"></div><p class="meta" id="outcomeLastRun">آخر تحديث للنتائج: —</p></section>
<section class="panel"><h2>أكثر الأنماط تكراراً</h2><p class="muted">كل رقم يمثل عدد المناقصات التاريخية التي ظهر فيها النمط. افتح مرجع الدليل في قائمة المناقصات عند الحاجة للتحقق.</p><div id="patternsList" class="list"></div></section>
<section class="notice">تنبيه منهجي: هذه المرحلة تتعلم التكرار في الجهات والقطاعات والمناطق والكلمات المفتاحية فقط. لا تعتبر التكرارات توقعاً للفوز أو دليلاً على أسعار الإسناد. ستضاف دقة التوقعات بعد توفير بيانات نتائج موثقة واختبارها على مناقصات لم يرها الوكيل أثناء التعلم.</section>
</main><footer>BidLens AI — ذاكرة تاريخية قابلة للتدقيق</footer>
<script nonce="__NONCE__">
(()=>{
"use strict";
const el=id=>document.getElementById(id);
const labels={buyer:"جهة مشترية",category:"قطاع",region:"منطقة",keyword:"كلمة مفتاحية"};
const fmt=value=>new Intl.NumberFormat("ar-TN").format(Number(value)||0);
async function load(){
el("refresh").disabled=true;el("status").textContent="يتم جلب ملخص الذاكرة…";
try{
const [response,outcomeResponse]=await Promise.all([
fetch("/api/intelligence/insights?limit=30",{headers:{Accept:"application/json"},cache:"no-store"}),
fetch("/api/intelligence/outcomes",{headers:{Accept:"application/json"},cache:"no-store"})
]);
const data=await response.json();if(!response.ok)throw new Error(data.error||"تعذر تحميل البيانات");
const outcomes=await outcomeResponse.json();if(!outcomeResponse.ok)throw new Error(outcomes.error||"تعذر تحميل نتائج الإسناد");
el("learned").textContent=fmt(data.learned_opportunities);
el("patterns").textContent=fmt(data.total_patterns);
el("lastRun").textContent=data.last_run_at?new Date(data.last_run_at).toLocaleString("ar-TN"):"لم تبدأ بعد";
el("outcomeTotal").textContent=fmt(outcomes.total_results);
el("outcomeSourceTotal").textContent=fmt(outcomes.source_total);
el("outcomeProgress").textContent=(Number(outcomes.import_progress_percent)||0).toLocaleString("ar-TN")+"٪";
el("outcomeAwarded").textContent=fmt(outcomes.awarded);
el("outcomeUnsuccessful").textContent=fmt(outcomes.unsuccessful);
el("outcomeCancelled").textContent=fmt(outcomes.cancelled);
el("outcomeLearned").textContent=fmt(outcomes.learned_records);
el("outcomePatterns").textContent=fmt(outcomes.learned_patterns);
el("outcomePending").textContent=fmt(outcomes.pending_learning);
const outcomePatternList=el("outcomePatternList");outcomePatternList.replaceChildren();
const outcomeNames={awarded:"مسندة",unsuccessful:"غير مثمرة",cancelled:"ملغاة"};
for(const pattern of outcomes.patterns||[]){
const card=document.createElement("article");card.className="outcome-pattern";
const name=document.createElement("strong");name.textContent=pattern.label||"غير مصنف";
const meta=document.createElement("small");meta.textContent=(labels[pattern.kind]||pattern.kind)+" · "+(outcomeNames[pattern.outcome]||pattern.outcome)+" · "+fmt(pattern.sample_count)+" سجل";
card.append(name,meta);outcomePatternList.append(card);
}
if(!outcomePatternList.children.length){const empty=document.createElement("p");empty.className="muted";empty.textContent="ستظهر الأنماط بعد استيراد نتائج HAICOP وتعلّم الوكيل منها.";outcomePatternList.append(empty);}
el("outcomeLastRun").textContent="آخر تحديث للنتائج: "+(outcomes.last_run_at?new Date(outcomes.last_run_at).toLocaleString("ar-TN"):"لم تبدأ بعد");
const list=el("patternsList");list.replaceChildren();
for(const item of data.patterns||[]){
const card=document.createElement("article");card.className="pattern";
const name=document.createElement("strong");name.textContent=item.label||"غير مصنف";
const kind=document.createElement("div");kind.className="meta";kind.textContent=labels[item.kind]||item.kind;
const count=document.createElement("span");count.className="count";count.textContent=fmt(item.sample_count)+" ظهور";
const evidence=document.createElement("div");evidence.className="evidence";
const evidenceTitle=document.createElement("div");evidenceTitle.className="meta";evidenceTitle.textContent="المناقصات المرجعية:";
evidence.append(evidenceTitle);
for(const reference of item.evidence||[]){
let evidenceUrl;
try{evidenceUrl=new URL(reference.url,window.location.origin);}catch{continue;}
if(evidenceUrl.protocol!=="https:"&&evidenceUrl.protocol!=="http:")continue;
const link=document.createElement("a");link.textContent=reference.title||("مناقصة رقم "+reference.id);
link.href=evidenceUrl.toString();link.target="_blank";link.rel="noopener noreferrer";link.className="evidence-link";
const detail=document.createElement("span");detail.className="meta";detail.textContent=" — "+reference.source+" · "+reference.status+(reference.deadline?" · آخر أجل: "+reference.deadline:"");
const row=document.createElement("div");row.append(link,detail);evidence.append(row);
}
if(!(item.evidence||[]).length){const emptyEvidence=document.createElement("span");emptyEvidence.className="meta";emptyEvidence.textContent="المراجع غير متاحة";evidence.append(emptyEvidence);}
card.append(name,kind,count,evidence);list.append(card);
}
if(!list.children.length){const empty=document.createElement("p");empty.className="muted";empty.textContent="لم يسجل الوكيل أنماطاً بعد. ستظهر النتائج بعد أول دورة تعلم ناجحة.";list.append(empty);}
el("status").textContent="تم تحديث البيانات بنجاح.";
}catch(error){el("status").textContent=error instanceof Error?error.message:"حدث خطأ غير متوقع";}
finally{el("refresh").disabled=false;}
}
el("refresh").addEventListener("click",load);load();
})();
</script></body></html>`;

export function historicalIntelligencePage(): Response {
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
