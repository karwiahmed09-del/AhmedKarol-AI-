const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="description" content="أداة فحص أولي لكراس شروط المناقصات واستخراج الآجال والمتطلبات والمخاطر.">
<title>BidLens AI | فحص المناقصة</title>
<style>
:root{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;color:#17283d;background:#f3f6fa}
*{box-sizing:border-box}body{margin:0}header{background:#10243b;color:#fff;padding:20px max(18px,calc((100vw - 1000px)/2));display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
.brand{font-size:22px;font-weight:800}.brand span{color:#63d8b5}header a{color:#d8f4ec;text-decoration:none}
main{max-width:1000px;margin:28px auto;padding:0 16px}.intro h1{font-size:clamp(24px,4vw,34px);margin:0 0 8px}.intro p,.muted{color:#64748b;line-height:1.7}
.panel,.result{background:#fff;border:1px solid #dce5ee;border-radius:14px;padding:18px;margin:16px 0}
label{display:block;font-weight:700;margin:12px 0 7px}textarea,input{font:inherit;width:100%;border:1px solid #cbd5e1;border-radius:9px;padding:12px;background:#fff;color:#17283d}
textarea{min-height:260px;resize:vertical;line-height:1.7}button{font:inherit;border:0;border-radius:9px;padding:11px 16px;cursor:pointer;font-weight:700}.primary{background:#087d68;color:white}.secondary{background:#e8eef4;color:#24384e}.actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}.notice{font-size:13px;background:#f0f7f5;border-right:3px solid #087d68;padding:10px 12px;line-height:1.7}
#status{min-height:24px;color:#52657a;margin:12px 0}.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}.stat{background:#f5f8fb;border-radius:10px;padding:12px}.stat strong{display:block;font-size:23px}.section-title{margin:20px 0 8px;font-size:18px}.row{border-top:1px solid #e7edf3;padding:12px 0;line-height:1.65}.tag{font-size:12px;border-radius:20px;background:#e7f4ef;color:#087d68;padding:3px 8px;margin-inline-start:6px}.risk{background:#fff7e8;color:#805b00}.high{background:#fff0ef;color:#a52a2a}.hidden{display:none}footer{text-align:center;color:#718096;font-size:12px;padding:24px}
@media(max-width:600px){.stats{grid-template-columns:1fr 1fr}textarea{min-height:220px}}
</style></head>
<body>
<header><div class="brand">BidLens <span>AI</span> — فاحص المناقصات</div><a href="/">العودة إلى البحث عن المناقصات ←</a></header>
<main><section class="intro"><h1>فاحص كراس الشروط</h1><p>أداة مستقلة لفحص أولي لنص المناقصة: تستخرج الأجل والمتطلبات المحتملة وتلفت الانتباه إلى النقاط التي تحتاج إلى مراجعة.</p></section>
<section class="panel">
<label for="filename">اسم الوثيقة (اختياري)</label><input id="filename" maxlength="120" value="tender-document.txt">
<label for="source">ألصق نص الإعلان أو كراس الشروط</label><textarea id="source" maxlength="100000" placeholder="ألصق النص هنا... يمكنك نسخ النص من PDF أو Word."></textarea>
<div class="actions"><button class="primary" id="analyze">حلّل الوثيقة</button><button class="secondary" id="sample">جرّب بنص تجريبي</button><button class="secondary" id="clear">مسح</button></div>
<p class="notice">التحليل حتمي ولا يعتمد على نموذج ذكاء اصطناعي أو اشتراك مدفوع. لا يتم حفظ النص المرسل بواسطة هذه الأداة. النتائج فحص أولي وليست قرار أهلية أو استشارة قانونية.</p>
<div id="status" role="status" aria-live="polite"></div>
</section>
<section id="output" class="result hidden" aria-live="polite">
<div class="stats"><div class="stat"><span>أجل تقديم العروض</span><strong id="deadline">—</strong></div><div class="stat"><span>المتطلبات المكتشفة</span><strong id="count">0</strong></div><div class="stat"><span>المخاطر والتنبيهات</span><strong id="risks">0</strong></div></div>
<h2 class="section-title">قائمة المتطلبات والأدلة</h2><div id="requirements"></div>
<h2 class="section-title">المخاطر والتنبيهات</h2><div id="warnings"></div>
<div class="actions"><button class="primary" id="download">تنزيل تقرير JSON</button></div>
<p class="muted" id="disclaimer"></p>
</section></main><footer>BidLens AI — راجع دائماً الإعلان الأصلي وملاحقه قبل اتخاذ قرار المشاركة.</footer>
<script nonce="__NONCE__">
(()=> {
const el=id=>document.getElementById(id);let lastReport=null;
const sample="طلب عروض لتجهيزات طبية. آخر أجل لتقديم العروض: 2027-01-15.\\nيجب على المشارك تقديم نسخة من السجل التجاري وشهادة الانخراط بالصندوق الوطني للضمان الاجتماعي.\\nيلتزم العارض بتقديم ضمان مؤقت وتأمين المسؤولية المدنية.\\nمدة التسليم 30 يوماً من تاريخ إعلامه بالصفقة.\\nيشترط تقديم شهادة ISO 9001.";
function node(tag,value,className){const item=document.createElement(tag);if(value!==undefined)item.textContent=String(value);if(className)item.className=className;return item;}
function render(report){lastReport=report;el("output").classList.remove("hidden");el("deadline").textContent=report.deadline||"غير محدد";el("count").textContent=report.requirements.length;el("risks").textContent=report.risks.length;const req=el("requirements");req.replaceChildren();for(const item of report.requirements){const row=node("div",undefined,"row");const tag=node("span",item.mandatory?"إلزامي محتمل":"للمراجعة","tag");row.append(tag,node("strong",item.category));row.append(node("div",item.description));const evidence=item.evidence&&item.evidence.excerpt?item.evidence.excerpt:"";if(evidence)row.append(node("small","الدليل: "+evidence,"muted"));req.append(row);}const warnings=el("warnings");warnings.replaceChildren();if(!report.risks.length)warnings.append(node("p","لم تُكتشف تنبيهات آلية؛ هذا لا يعني اكتمال الوثيقة أو خلوها من المخاطر.","muted"));for(const risk of report.risks){const row=node("div",undefined,"row");row.append(node("strong",risk.code,risk.severity==="high"?"tag high":"tag risk"),node("p",risk.detail));warnings.append(row);}el("disclaimer").textContent=report.disclaimer||"";}
async function analyze(){const text=el("source").value;if(!text.trim()){el("status").textContent="أدخل نص المناقصة أولاً.";return;}el("status").textContent="يتم فحص النص…";el("analyze").disabled=true;try{const response=await fetch("/api/tools/tender-analysis",{method:"POST",headers:{"Content-Type":"application/json","Accept":"application/json"},body:JSON.stringify({text,file_name:el("filename").value||"tender-document.txt"})});const payload=await response.json();if(!response.ok)throw new Error(payload.error||"تعذر التحليل");render(payload.data);el("status").textContent="اكتمل الفحص الأولي — لم يتم حفظ النص."; }catch(error){el("status").textContent=error.message||"تعذر التحليل. حاول مجدداً.";}finally{el("analyze").disabled=false;}}
el("analyze").addEventListener("click",analyze);el("sample").addEventListener("click",()=>{el("source").value=sample;el("status").textContent="تم إدراج نص تجريبي؛ اضغط «حلّل الوثيقة».";});el("clear").addEventListener("click",()=>{el("source").value="";el("output").classList.add("hidden");el("status").textContent="";lastReport=null;});el("download").addEventListener("click",()=>{if(!lastReport)return;const blob=new Blob([JSON.stringify(lastReport,null,2)],{type:"application/json"});const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download="bidlens-tender-analysis.json";a.click();URL.revokeObjectURL(url);});
if(new URLSearchParams(location.search).get("demo")==="1"){el("source").value=sample;analyze();}
})();
</script></body></html>`;
export function tenderAnalysisPage(): Response {
  const nonce=btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))));
  return new Response(html.replace("__NONCE__",nonce),{status:200,headers:{
    "Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store",
    "Content-Security-Policy":`default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    "X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","X-Frame-Options":"DENY",
  }});
}
