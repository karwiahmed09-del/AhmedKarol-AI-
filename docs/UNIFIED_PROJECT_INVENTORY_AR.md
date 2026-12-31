# BidLens AI — خريطة التوحيد الشاملة للمشروع

**تاريخ الفحص:** 2026-12-31  
**المستودع:** `karwiahmed09-del/AhmedKarol-AI-`  
**الأساس الذي بُني عليه هذا الفرع:** `main` عند commit `ef6d6858c6d1ab768fb72b96d4f78b33ed851438`  
**فرع هذه المراجعة:** `audit/unified-project-map`

## 1. الهدف

هذه الوثيقة تجمع خريطة الكود والميزات والفروع وطلبات الدمج في مرجع واحد داخل مستودع BidLens-AI. لا تنشئ منتجًا ثانيًا ولا تغيّر نسخة الإنتاج. لا يعني وجود كود أو فرع أن الميزة منشورة أو مقبولة تشغيليًا.

## 2. ما هو موجود في المستودع الأساسي

الفحص المباشر لشجرة Git أعاد 186 ملفًا في `main` في نقطة الفحص. المكونات الرئيسية:

- `app/`: خادم Python وMCP ومصادر البيانات ومحرك تحليل العروض.
- `cloudflare/src/`: Worker، البحث، الاستيراد، تحليل المناقصات، المصادقة، صلاحيات المؤسسات والوثائق.
- `cloudflare/migrations/`: ترحيلات D1.
- `cloudflare/tests/`: اختبارات وحدات Cloudflare.
- `tests/`: اختبارات Python وتكامل الخادم.
- `.github/agents/`: ملفات تعريف/تعليمات المتخصصين؛ ليست وحدها وكلاء منفذين.
- `.github/workflows/`: CI، الفحوص الأمنية، التوجيه والنشر.
- `supabase/`: تنفيذ قديم ومخططات ترحيل محفوظة في main.
- `docs/`: قرارات التصميم والتشغيل والتغطية وخطط النقل.
- `samples/`: ملفات اختبار وعينات.

## 3. الفروع التي ظهرت في GitHub

هذه الفروع كلها داخل المستودع نفسه؛ لا تمثل مشاريع منفصلة. وجود الفرع لا يبرر دمجه كاملاً، لأن دمج فرع قديم قد يعيد ملفات أقدم فوق نسخ أحدث:

| الفرع | المجال / القرار الأولي |
|---|---|
| `main` | الأساس الحالي للمستودع |
| `cloudflare-only/decommission-supabase-render` | PR #62: مسار إزالة الاعتماد التشغيلي القديم؛ يحتاج بوابات قبول الحسابات والوثائق قبل الدمج |
| `migration/cloudflare-native` | فرع هجرة متباعد؛ لا يدمج بالجملة |
| `feature/cloudflare-native-workspace` | مساحة عمل Cloudflare؛ يلزم مقارنة الملفات الفريدة |
| `feature/tender-analysis-mini-app` | واجهة تحليل المناقصة؛ يلزم مقارنة الملفات الفريدة |
| `feature/ted-public-api-cloudflare` | موصل TED؛ يجب مقارنة التنفيذ مع `ted-ingestion.ts` الحالي |
| `feat/haicop-public-feed` | مصدر HAICOP؛ يجب مقارنة التنفيذ مع الموصل الحالي |
| `agents/operational-agents-and-work-routing` | تشغيل/توجيه الوكلاء؛ لا يثبت التشغيل الحي |
| `feat/dispatch-all-specialists` | توسيع توجيه المتخصصين؛ يحتاج مقارنة مع سير العمل الحالي وحصة AI |
| `fix/agent-runtime-real-specialists` | تشغيل الوكلاء؛ يجب التحقق من قابلية التنفيذ والحدود |
| `fix/workers-ai-quota-error-reporting` | تشخيص حصة Workers AI؛ مرشح لانتقاء إصلاحات فقط |
| `feature/credential-guardian-runtime` | حماية بيانات الاعتماد؛ قارن مع ملفات الحماية الموجودة في main |
| `fix/cloudflare-turnstile-migration` | Turnstile؛ يجب تقييمه لمسار Cloudflare وليس افتراض صلاحية ربط Supabase القديم |
| `security/turnstile-auth-integration` | تكامل Turnstile لمسار المصادقة القديم؛ لا يدمج تلقائيًا |
| `fix/unblock-account-migration-rate-limits` | حدود ترحيل الحسابات؛ راجع توافقه مع مسار المصادقة المستهدف |
| `fix/isolated-d1-preview-bindings` | ربط D1 للمعاينة؛ مرشح لمراجعة إعدادات البيئة |
| `fix/worker-preview-ai-binding` | ربط AI للمعاينة؛ مرشح لمراجعة إعدادات البيئة |
| `fix/haicop-cloudflare-proxy` | وسيط HAICOP؛ قارن مع الربط الحالي |
| `agents/worldbank-pagination-integrity` | سلامة ترقيم صفحات البنك الدولي؛ مرشح لمراجعة واختبار |
| `fix/worldbank-response-validation` | التحقق من استجابة البنك الدولي؛ مرشح لانتقاء التغيير |
| `feature/completed-tender-state` | حالة المناقصات المكتملة؛ قارن مع منطق expiry/status |
| `feature/tender-lifecycle-archive` | أرشفة دورة حياة المناقصة؛ قارن مع الحالة الحالية |
| `feature/tender-lifecycle-archive-v2` | نسخة ثانية من الأرشفة؛ لا تجمع النسختين دون مقارنة |
| `fix/auto-close-expired-tenders` | إغلاق المناقصات المنتهية؛ قارن مع expiry الحالي |
| `feat/arabic-tender-requirements` | متطلبات عربية؛ قارن مع محلل المتطلبات الحالي |
| `feature/multilingual-interface` | الواجهة متعددة اللغات؛ قارن مع التنفيذ الحالي |
| `fix/ai-provider-status-and-document-ux` | حالة مزود AI وتجربة الوثائق؛ يلزم مراجعة الملفات الفريدة |
| `feature/gmail-api-mailer` | إرسال بريد Gmail عبر OAuth؛ غير جاهز دون إعدادات واختبار إرسال حقيقي |
| `fix/remove-supabase-pdf-helper-dependency` | إزالة اعتماد PDF قديم؛ راجع التوافق مع استخراج Cloudflare |
| `fix/sheetjs-supabase-edge-bundling` | إصلاح bundling قديم؛ لا ينقل دون مراجعة اعتمادياته |
| `fix/supabase-migration-version-alignment` | محاذاة ترحيلات Supabase؛ تاريخي ولا يحقق هدف Cloudflare وحده |
| `security/revoke-unused-public-ddl-grants` | صلاحيات قاعدة قديمة؛ لا يطبق على D1 مباشرة |
| `security/tenant-document-path-guard` | حماية مسارات وثائق المؤسسات؛ مرشح لمقارنة أمنية |
| `security/enable-codeql-dependabot` | أتمتة الأمن والاعتماديات |
| `fix/runtime-security-upload-memory` | أمان/ذاكرة رفع الملفات؛ مرشح لاختبار ومقارنة |
| `fix/pin-github-actions-full-sha` | تثبيت Actions على SHA |
| `maintenance/compatible-dependency-refresh` | تحديث اعتماديات؛ يلزم توافق CI |
| `docs/verified-operations-baseline` | توثيق خط أساس التشغيل |
| `docs/update-live-release-verification` | توثيق التحقق من الإصدار |
| `ci/activate-agent-work-router` | تفعيل توجيه المهام |
| `ci/trigger-haicop-production-deploy` | سير نشر HAICOP؛ لا يعني نشرًا معتمدًا |
| `agent/issue-43-run-52602592722` | فرع تجربة وكيل؛ راجع التكرار |
| `agent/issue-44-run-52602634638` | فرع تجربة وكيل؛ راجع التكرار |
| `agent/issue-54-run-52744721855` | فرع تجربة وكيل؛ يلزم فحص محتواه |

## 4. طلبات الدمج المفتوحة

وقت الفحص أعاد GitHub طلب دمج مفتوحًا واحدًا:

- **PR #62** — [Cloudflare-only: Remove legacy hosting config and restore direct TED ingestion](https://github.com/karwiahmed09-del/AhmedKarol-AI-/pull/62)
- الفرع المصدر: `cloudflare-only/decommission-supabase-render`.
- حالته: Draft/Open ولم يُدمج.
- يحتوي على تغييرات في 51 ملفًا بحسب سجل الطلب.
- يزيل بعض مكونات التشغيل القديمة ويحتفظ بمرجع Python أثناء استكمال نقل مساحة العملاء ودورة الحسابات والوثائق.
- يذكر أن استدلال Workers AI واجه HTTP 429 / error 4006 عند نفاد الحصة المجانية اليومية؛ لذلك لا يجوز وصف أتمتة الوكلاء بأنها مفعلة بالكامل.
- لا دمج ولا نشر إنتاجي ضمن هذا التوحيد.

## 5. سياسة الدمج الصحيحة

1. لا ندمج كل الفروع دفعة واحدة.
2. نقارن كل فرع مع `main` ونحدد الملفات التي تحتوي تغييرًا فريدًا غير موجود في الأساس.
3. إذا كان التغيير موجودًا بالفعل في `main`، نعلّمه «موجود» ولا نكرر الكود.
4. إذا كان التغيير فريدًا ومتوافقًا، ننقل التغيير المحدد فقط إلى فرع تجميع عبر commit مستقل.
5. إذا كان قديمًا أو تابعًا لمسار Supabase/Render أو يحتاج أسرارًا/حسابات خارجية، نضعه في سجل «قديم/محجوب» ولا نفعله.
6. كل تغيير يجب أن يمر باختبار مناسب. لا نعد نجاح typecheck بديلًا عن اختبار رحلة المستخدم الحقيقية.
7. لا تعديل على `main` أو الإنتاج ولا حذف فروع أو موارد أثناء جرد التوحيد.

## 6. تصنيف المنتج المطلوب بعد التوحيد

- **Procurement ingestion:** مصادر المناقصات، الترقيم، provenance، التحديث، إزالة التكرار.
- **Tender lifecycle:** الصالح، المنتهي، قيد المراجعة، الأرشفة.
- **Document intelligence:** الرفع، الفحص، الاستخراج، OCR، ربط الأدلة، التحليل.
- **Bid evaluation:** المتطلبات، الأسعار، المخاطر، المنافسون، التقييم والتقرير.
- **Identity & tenancy:** التسجيل، الدخول، استعادة الحساب، كلمات المرور، الصلاحيات وعزل المؤسسات.
- **Agent automation:** منسق ومختصون مع تنفيذ مثبت، حدود موارد، سجل تشغيل، وإيقاف عند نفاد الحصة.
- **Delivery & operations:** واجهة عربية/فرنسية/إنجليزية، CI، مراقبة، نسخ احتياطي وتصدير.

## 7. الحالة التي يجب أن نثبتها لاحقًا

لا يمكن من شجرة الملفات وحدها إثبات أن كل ما يلي يعمل: تسجيل حساب جديد، دخول حقيقي، رفع/تنزيل/حذف ملف خاص، عزل مؤسستين، تحليل PDF ممسوح ضوئيًا، مزامنة كل مصدر، عمل الوكلاء، أو تطابق بيانات قاعدة الإنتاج.

هذه الوثيقة هي سجل تجميع أولي. يجب إلحاق نتائج مقارنة commits والاختبارات الحية بها قبل إعلان اكتمال التوحيد.
