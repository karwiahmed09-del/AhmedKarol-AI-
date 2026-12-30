export function legacyMigrationPage(): Response {
  const nonceBytes = crypto.getRandomValues(new Uint8Array(18));
  const nonce = btoa(String.fromCharCode(...nonceBytes));
  const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>نقل حساب BidLens إلى Cloudflare</title>
<style>
:root{color-scheme:light dark;font-family:system-ui,sans-serif}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f4f6fa;color:#172033;padding:20px}
main{width:min(100%,440px);background:#fff;border:1px solid #dce2ec;border-radius:16px;padding:28px;box-shadow:0 12px 40px #18243a12}
h1{font-size:1.35rem;margin:0 0 10px}p{line-height:1.7;color:#536078}
label{display:block;font-weight:600;margin:16px 0 6px}input{box-sizing:border-box;width:100%;padding:12px;border:1px solid #b9c4d5;border-radius:8px;font:inherit}
button{width:100%;margin-top:20px;padding:13px;border:0;border-radius:8px;background:#185abc;color:#fff;font:inherit;font-weight:700;cursor:pointer}
button:disabled{opacity:.6;cursor:wait}#status{min-height:28px;margin-top:14px;white-space:pre-wrap}
.small{font-size:.88rem}
</style>
</head>
<body>
<main>
<h1>نقل حسابك إلى Cloudflare</h1>
<p>أدخل البريد وكلمة المرور الحالية مرة واحدة. سنتحقق منهما عبر حسابك القديم، ثم نحفظ كلمة مرورك بصورة مشفّرة في Cloudflare وننشئ جلسة دخول جديدة. لن نعرض كلمة المرور أو نخزّن جلسة Supabase.</p>
<form id="migration-form">
<label for="email">البريد الإلكتروني</label>
<input id="email" name="email" type="email" autocomplete="username" maxlength="320" required>
<label for="password">كلمة المرور الحالية</label>
<input id="password" name="password" type="password" autocomplete="current-password" minlength="8" maxlength="256" required>
<button id="submit" type="submit">نقل الحساب وتسجيل الدخول</button>
</form>
<p id="status" role="status" aria-live="polite"></p>
<p class="small">هذه الخطوة لا تحذف حسابك القديم. سنبقيه متاحاً حتى يتم التأكد من نجاح الدخول الجديد.</p>
</main>
<div id="turnstile" style="margin-top:16px" aria-label="التحقق الأمني"></div>
<script nonce="${nonce}">
const form=document.getElementById("migration-form");
const button=document.getElementById("submit");
const status=document.getElementById("status");
let captchaToken="";
let captchaWidget=null;
function onCaptchaSuccess(token){captchaToken=token;button.disabled=false;status.textContent="تم التحقق الأمني. يمكنك الآن نقل الحساب.";}
function onCaptchaExpired(){captchaToken="";button.disabled=true;status.textContent="انتهت صلاحية التحقق الأمني. أعد التحقق للمتابعة.";}
function onCaptchaError(){captchaToken="";button.disabled=true;status.textContent="تعذّر تحميل التحقق الأمني. تحقق من الاتصال ثم أعد تحميل الصفحة.";}
function renderTurnstile(){
  if(!window.turnstile){onCaptchaError();return;}
  try{
    captchaWidget=window.turnstile.render("#turnstile",{sitekey:"0x4AAAAAAHCZ_9tAMkEk-xsi",action:"account_migration",callback:onCaptchaSuccess,"expired-callback":onCaptchaExpired,"error-callback":onCaptchaError,theme:"light"});
  }catch{onCaptchaError();}
}
button.disabled=true;
status.textContent="جارٍ تحميل التحقق الأمني…";
const turnstileScript=document.createElement("script");
turnstileScript.src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
turnstileScript.async=true;
turnstileScript.onload=renderTurnstile;
turnstileScript.onerror=onCaptchaError;
document.head.appendChild(turnstileScript);
form.addEventListener("submit",async(event)=>{
  event.preventDefault();
  if(!captchaToken){button.disabled=true;status.textContent="أعد التحقق الأمني قبل المتابعة.";return;}
  button.disabled=true;status.textContent="جارٍ التحقق والنقل…";
  const email=document.getElementById("email").value.trim();
  const password=document.getElementById("password").value;
  try{
    const response=await fetch("/api/auth/migrate-legacy-password",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({email,password,captchaToken})});
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(data.error||"تعذّر نقل الحساب.");
    document.getElementById("password").value="";captchaToken="";
    status.textContent="تم نقل كلمة المرور وإنشاء جلسة Cloudflare بنجاح. يمكنك الآن استخدام تسجيل الدخول الجديد.";
    form.hidden=true;
  }catch(error){status.textContent=error instanceof Error?error.message:"حدث خطأ غير متوقع.";captchaToken="";if(window.turnstile&&captchaWidget!==null)window.turnstile.reset(captchaWidget);button.disabled=true;}
});
</script>
</body>
</html>`;
  return new Response(html, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; connect-src 'self' https://challenges.cloudflare.com; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "X-Frame-Options": "DENY",
    },
  });
}
