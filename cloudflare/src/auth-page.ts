const page = String.raw`<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>BidLens AI — تسجيل الدخول</title>
<style>
body{font-family:Tahoma,Arial,sans-serif;background:#f4f7f9;color:#172b3a;margin:0;min-height:100vh;display:grid;place-items:center}
main{width:min(92vw,440px);background:#fff;border:1px solid #dce5eb;border-radius:16px;padding:26px;box-shadow:0 8px 26px #18384b0a}
h1{font-size:23px;margin:0 0 8px}p{color:#617486;font-size:13px;line-height:1.7}
label{display:block;font-weight:700;font-size:13px;margin:14px 0 6px}
input{width:100%;box-sizing:border-box;border:1px solid #cbd8df;border-radius:9px;padding:12px;font:inherit}
button{margin-top:18px;width:100%;border:0;border-radius:9px;background:#087f70;color:#fff;padding:12px;font-weight:700;cursor:pointer}
button:disabled{opacity:.5;cursor:not-allowed}#status{min-height:28px;margin-top:14px}a{color:#087f70}
#retry{display:none;background:#365b73;margin-top:8px}
</style>
<script id="turnstile-api" nonce="__NONCE__" src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit" async defer></script>
</head>
<body><main>
<h1>BidLens AI</h1><p>تسجيل الدخول إلى مساحة العمل. التحقق الأمني مطلوب لحماية الحساب.</p>
<form id="login">
<label for="email">البريد الإلكتروني</label><input id="email" type="email" autocomplete="username" required maxlength="320">
<label for="password">كلمة المرور</label><input id="password" type="password" autocomplete="current-password" required maxlength="128">
<div id="turnstile" style="margin-top:16px"></div>
<button id="submit" type="submit" disabled>تسجيل الدخول</button>
<button id="retry" type="button">إعادة تحميل التحقق الأمني</button>
</form>
__GITHUB_BUTTON__
<p id="status" role="status" aria-live="polite"></p>
<p><a href="/">العودة إلى البحث عن المناقصات</a></p>
</main>
<script nonce="__NONCE__">
(()=>{"use strict";
const sitekey="__SITEKEY__";const form=document.getElementById("login");const submit=document.getElementById("submit");const retry=document.getElementById("retry");const status=document.getElementById("status");const githubButton=document.getElementById("github-login");const script=document.getElementById("turnstile-api");let widgetId=null;let retryTimer=null;let redirectTo="/";
try{const requested=new URLSearchParams(window.location.search).get("next");if(requested){const target=new URL(requested,window.location.origin);if(target.origin===window.location.origin)redirectTo=target.pathname+target.search+target.hash;}}catch{}
function setChallengeFailure(message){submit.disabled=true;retry.style.display="block";status.textContent=message;}
function clearRetryTimer(){if(retryTimer!==null){clearTimeout(retryTimer);retryTimer=null;}}
function renderChallenge(){
clearRetryTimer();submit.disabled=true;retry.style.display="none";status.textContent="جارٍ تحميل التحقق الأمني…";
const startedAt=Date.now();
function waitForApi(){
if(window.turnstile&&typeof window.turnstile.render==="function"){
try{
widgetId=window.turnstile.render("#turnstile",{sitekey,theme:"light",callback:()=>{status.textContent="تم التحقق الأمني. يمكنك تسجيل الدخول.";submit.disabled=false;retry.style.display="none";},"expired-callback":()=>{submit.disabled=true;status.textContent="انتهت صلاحية التحقق. أعد المحاولة.";},"error-callback":()=>{setChallengeFailure("تعذر إكمال التحقق الأمني. أعد تحميله أو تحقق من اتصالك.");}});
if(widgetId===undefined||widgetId===null)throw new Error("Turnstile did not return a widget identifier");
return;
}catch(error){setChallengeFailure("تعذر تشغيل التحقق الأمني. أعد المحاولة، وإذا تكرر الخطأ فتحقق من إعدادات Turnstile.");return;}
}
if(Date.now()-startedAt>=12000){setChallengeFailure("لم يتم تحميل خدمة التحقق الأمني خلال المهلة المحددة. تحقق من الاتصال ثم أعد المحاولة.");return;}
retryTimer=setTimeout(waitForApi,150);
}
waitForApi();
}
script.addEventListener("error",()=>setChallengeFailure("تعذر تحميل خدمة Cloudflare للتحقق الأمني. تحقق من الاتصال ثم أعد المحاولة."));
retry.addEventListener("click",()=>{if(widgetId!==null&&window.turnstile&&typeof window.turnstile.remove==="function"){try{window.turnstile.remove(widgetId);}catch{}widgetId=null;}document.getElementById("turnstile").replaceChildren();renderChallenge();});
renderChallenge();
if(githubButton){githubButton.addEventListener("click",async()=>{githubButton.disabled=true;status.textContent="جارٍ تحويلك إلى GitHub…";try{const response=await fetch("/api/auth/sign-in/social",{method:"POST",headers:{"Content-Type":"application/json","Accept":"application/json"},body:JSON.stringify({provider:"github",callbackURL:redirectTo})});const data=await response.json().catch(()=>({}));if(!response.ok||typeof data.url!=="string")throw new Error(data.message||data.error||"تعذر بدء تسجيل الدخول عبر GitHub.");window.location.assign(data.url);}catch(error){status.textContent=error.message||"تعذر بدء تسجيل الدخول عبر GitHub.";githubButton.disabled=false;}});}
form.addEventListener("submit",async event=>{event.preventDefault();const token=widgetId!==null&&window.turnstile&&typeof window.turnstile.getResponse==="function"?window.turnstile.getResponse(widgetId):"";if(!token){status.textContent="أكمل التحقق الأمني أولاً.";submit.disabled=true;return;}
submit.disabled=true;status.textContent="جارٍ التحقق وتسجيل الدخول…";
try{const response=await fetch("/api/auth/sign-in/email",{method:"POST",headers:{"Content-Type":"application/json","Accept":"application/json","X-Turnstile-Token":token},body:JSON.stringify({email:document.getElementById("email").value.trim(),password:document.getElementById("password").value,callbackURL:redirectTo})});const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.message||data.error||"تعذر تسجيل الدخول. تحقق من البيانات وحالة الحساب.");status.textContent="تم تسجيل الدخول بنجاح.";window.location.assign(redirectTo);}
catch(error){status.textContent=error.message||"تعذر تسجيل الدخول.";if(widgetId!==null&&window.turnstile&&typeof window.turnstile.reset==="function")window.turnstile.reset(widgetId);submit.disabled=true;}
});
})();
</script>
</body></html>`;

export function authPage(sitekey: string, enableGitHubOAuth = false): Response {
  if (!sitekey) return Response.json({ error: "Turnstile is not configured" }, { status: 503 });
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))));
  const githubButton = enableGitHubOAuth ? '<button id="github-login" type="button">المتابعة باستخدام GitHub</button>' : "";
  const body = page.replaceAll("__NONCE__", nonce).replace("__SITEKEY__", sitekey).replace("__GITHUB_BUTTON__", githubButton);
  return new Response(body, { status: 200, headers: {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}' https://challenges.cloudflare.com; style-src 'unsafe-inline'; frame-src https://challenges.cloudflare.com; connect-src 'self' https://challenges.cloudflare.com; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`,
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Frame-Options": "DENY",
  }});
}
