# وكيل حماية بيانات الاعتماد — BidLens AI

## الوظيفة
يتيح هذا المكوّن للخدمات الداخلية استعمال بيانات اعتماد الخدمة عند الحاجة، دون إظهار قيمة السر للمستخدم أو الوكيل أو السجلات.

## ما يفعله
- يمرر مفتاح SAM.gov إلى callback داخلي خاص بموصل SAM.gov فقط.
- يمرر زوج OAuth الخاص بـ UNGM إلى callback داخلي خاص بموصل UNGM فقط.
- يعيد حالة إعداد آمنة (configured / missing) من دون إرجاع السر.
- لا يقدم أي API عام لاسترجاع كلمات المرور أو مفاتيح الخدمات.

## ما لا يفعله
- لا يسترجع كلمة مرور المستخدم كنص صريح؛ كلمات مرور المستخدمين تُخزّن كـ hashes وتُتحقق عبر Better Auth.
- لا يرسل كلمات المرور إلى ChatGPT أو GitHub أو البريد أو السجلات.
- لا يقرأ أسرار Cloudflare من قاعدة D1 أو من ملفات المستودع.

## موضع الأسرار
تُخزّن القيم في Cloudflare Worker Secrets فقط، وتُضاف عند الحصول على تصريح المصدر:
- `SAM_GOV_API_KEY`
- `UNGM_CLIENT_ID`
- `UNGM_CLIENT_SECRET`

أوامر الإعداد (تنفذ في بيئة التطوير فقط بعد توفر بيانات الاعتماد):
- `wrangler secret put SAM_GOV_API_KEY --config wrangler.bidlens.toml`
- `wrangler secret put UNGM_CLIENT_ID --config wrangler.bidlens.toml`
- `wrangler secret put UNGM_CLIENT_SECRET --config wrangler.bidlens.toml`

لا تضف قيم الأسرار إلى `wrangler.toml` أو `wrangler.bidlens.toml` أو GitHub Actions variables أو D1. لا تُفعّل موصلًا قبل اختبار الصلاحيات ومصدر البيانات.

## قبول الأمان
- لا endpoint يعيد secret.
- لا secret يظهر في health response أو logs.
- كل خدمة تصل إلى secret الخاص بها فقط.
- غياب secret يؤدي إلى `unconfigured` وليس إلى تجاوز المصادقة.
- كلمات مرور المستخدمين تبقى ضمن مسار المصادقة والتحقق فقط.
