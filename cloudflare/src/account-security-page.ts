const page = String.raw`<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>BidLens AI — أمان الحساب</title>
<style>
body{font-family:Tahoma,Arial,sans-serif;background:#f4f7f9;color:#172b3a;margin:0;min-height:100vh;display:grid;place-items:center}
main{width:min(92vw,480px);background:#fff;border:1px solid #dce5eb;border-radius:16px;padding:26px;box-shadow:0 8px 26px #18384b0a}
h1{font-size:23px;margin:0 0 8px}p{color:#617486;font-size:13px;line-height:1.7}
label{display:block;font-weight:700;font-size:13px;margin:14px 0 6px}
input{width:100%;box-sizing:border-box;border:1px solid #cbd8df;border-radius:9px;padding:12px;font:inherit}
button{margin-top:18px;width:100%;border:0;border-radius:9px;background:#087f70;color:#fff;padding:12px;font-weight:700;cursor:pointer}
button:disabled{opacity:.5;cursor:not-allowed}#status{min-height:28px;margin-top:14px}a{color:#087f70}
[hidden]{display:none!important}
</style>
<script nonce="__NONCE__" src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit" async defer></script>
</head>
<body><main>
<h1>أمان حساب BidLens AI</h1>
<p>غيّر كلمة المرور بعد تسجيل الدخول. يجب إدخال كلمة المرور الحالية، وسيتم إنهاء الجلسات الأخرى بعد التغيير.</p>
<section id="signed-out" hidden>
<p>يجب تسجيل الدخول أولاً للوصول إلى إعدادات الأمان.</p>
<a href="/login?next=%2Faccount%2Fsecurity">الانتقال إلى تسجيل الدخول</a>
</section>
<form id="change-password" hidden>
<label for="current-password">كلمة المرور الحالية</label>
<input id="current-password" type="password" autocomplete="current-password" required maxlength="128">
<label for="new-password">كلمة المرور الجديدة</label>
<input id="new-password" type="password" autocomplete="new-password" required minlength="8" maxlength="128">
<label for="confirm-password">تأكيد كلمة المرور الجديدة</label>
<input id="confirm-password" type="password" autocomplete="new-password" required minlength="8" maxlength="128">
<div id="turnstile" style="margin-top:16px"></div>
<button id="submit" type="submit" disabled>تحديث كلمة المرور</button>
</form>
<p id="status" role="status" aria-live="polite">جارٍ التحقق من جلسة الحساب…</p>
<p><a href="/">العودة إلى المناقصات</a></p>
</main>
<script nonce="__NONCE__">
(()=>{"use strict";
const status=document.getElementById("status");const form=document.getElementById("change-password");const signedOut=document.getElementById("signed-out");const submit=document.getElementById("submit");let widgetId=null;
async function init(){try{const response=await fetch("/api/auth/get-session",{credentials:"same-origin",cache:"no-store",headers:{Accept:"application/json"}});const data=await response.json().catch(()=>null);const user=data?.user||data?.session?.user;if(!response.ok||!user){signedOut.hidden=false;status.textContent="";return;}form.hidden=false;status.textContent="أكمل التحقق الأمني ثم أدخل كلمة المرور الحالية والجديدة.";if(!window.turnstile){setTimeout(initWidget,100);return;}initWidget();}catch{status.textContent="تعذر التحقق من الجلسة. أعد تحميل الصفحة.";}}
function initWidget(){if(!window.turnstile){setTimeout(initWidget,100);return;}widgetId=window.turnstile.render("#turnstile",{sitekey:"__SITEKEY__",theme:"light",callback:()=>{submit.disabled=false;},"expired-callback":()=>{submit.disabled=true;status.textContent="انتهت صلاحية التحقق الأمني. أعد المحاولة.";},"error-callback":()=>{submit.disabled=true;status.textContent="تعذر تحميل التحقق الأمني."}});}
form.addEventListener("submit",async event=>{event.preventDefault();const currentPassword=document.getElementById("current-password").value;const newPassword=document.getElementById("new-password").value;const confirmPassword=document.getElementById("confirm-password").value;if(newPassword!==confirmPassword){status.textContent="كلمتا المرور الجديدتان غير متطابقتين.";return;}if(newPassword.length<8){status.textContent="يجب ألا تقل كلمة المرور عن 8 أحرف.";return;}const token=widgetId===null?"":window.turnstile.getResponse(widgetId);if(!token){status.textContent="أكمل التحقق الأمني أولاً.";return;}submit.disabled=true;status.textContent="جارٍ تحديث كلمة المرور…";try{const response=await fetch("/api/auth/change-password",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json","Accept":"application/json","X-Turnstile-Token":token},body:JSON.stringify({currentPassword,newPassword,revokeOtherSessions:true})});const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.message||data.error||"تعذر تحديث كلمة المرور. تحقق من كلمة المرور الحالية.");form.reset();if(widgetId!==null)window.turnstile.reset(widgetId);status.textContent="تم تحديث كلمة المرور. تم إبطال الجلسات الأخرى."; }catch(error){status.textContent=error.message||"تعذر تحديث كلمة المرور.";if(widgetId!==null)window.turnstile.reset(widgetId);}finally{submit.disabled=true;}});
init();
})();
</script>
</body></html>`;

export function accountSecurityPage(sitekey: string): Response {
  if (!sitekey) return Response.json({ error: "Turnstile is not configured" }, { status: 503 });
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))));
  const body = page.replaceAll("__NONCE__", nonce).replaceAll("__SITEKEY__", sitekey);
  return new Response(body, { status: 200, headers: {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}' https://challenges.cloudflare.com; style-src 'unsafe-inline'; frame-src https://challenges.cloudflare.com; connect-src 'self' https://challenges.cloudflare.com; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`,
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Frame-Options": "DENY",
  }});
}
