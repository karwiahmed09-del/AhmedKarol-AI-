# واجهة الوثائق الخاصة — BidLens AI

## الحالة

هذه الواجهة مضافة إلى فرع `migration/cloudflare-native`. يجب ألا تُعتبر إنتاجية قبل اكتمال نشر Worker التطوير واختبار HTTP الفعلي. لا تحذف ملفات Supabase الأصلية أثناء مرحلة النقل.

## المصادقة

- يقبل Worker جلسة Better Auth إذا كانت مهيأة.
- أثناء الانتقال، يقبل أيضاً `Authorization: Bearer <Supabase access_token>`.
- لا يقرأ Worker معرّف المستخدم من جسم الطلب أو query string. يتحقق من الرمز عبر `/auth/v1/user` في مشروع Supabase، ثم يأخذ معرّف المستخدم الموثّق فقط.
- بعد ذلك يتحقق من عضوية المستخدم في `organization_members` داخل D1. معرّفات المستخدم ومساحة الشركة في نسخة D1 الحالية تطابق القيم في Supabase.
- لا تمنح هذه الواجهة صلاحية لمجرد معرفة `organization_id` أو `document_id`.

## المسارات

جميع المسارات تبدأ بـ:

`/api/organizations/{organization_id}/documents`

| الطريقة | المسار | الوظيفة |
|---|---|---|
| GET | `/api/organizations/{org}/documents` | قائمة ملفات المؤسسة الحالية مع pagination |
| POST | `/api/organizations/{org}/documents` | رفع ملف خام؛ الاسم في `X-File-Name` مرمّز بـURL |
| GET | `/api/organizations/{org}/documents/{id}` | تنزيل خاص مع التحقق من SHA-256 |
| DELETE | `/api/organizations/{org}/documents/{id}` | حذف من رافع الملف أو مسؤول المؤسسة |

أنواع الملفات: PDF, DOC, DOCX, XLS, XLSX, CSV, TXT. الحد الأقصى 50 MiB لكل ملف. تُخزّن الملفات في D1 كأجزاء 1 MiB، مع سقف إجمالي 350 MiB. التنزيل يُقدّم كـ `application/octet-stream` مع `Content-Disposition: attachment` و`nosniff`.

## CORS

تسمح واجهة الوثائق بطلبات المتصفح ذات Bearer token من أي Origin، دون السماح بملفات تعريف الارتباط أو credentials. لا تكفي CORS للمصادقة؛ كل طلب خاص يمر بتحقق Supabase Auth وعضوية المؤسسة.

## النقل من Supabase Storage

يوجد حالياً 3 ملفات خاصة في bucket `bidlens-documents`، مجموعها 151,902 بايت. لا توجد نسخة منها في D1 بعد. لا تحذف النسخ الأصلية.

خطة النقل الآمنة:
1. تنزيل الملف من Supabase Storage بجلسة المستخدم الحالية.
2. رفع bytes إلى مسار D1 الخاص باستخدام access token نفسه.
3. مقارنة SHA-256 والحجم، ثم تنزيل النسخة من D1 وإعادة التحقق.
4. إبقاء النسخة الأصلية والتحليل في Supabase إلى أن تنتقل خدمة التحليل وتنجح اختبارات المقارنة.
5. حذف الأصل فقط بعد cutover موثق وموافقة منفصلة.

## قاعدة البيانات والنشر

- Migration `0003_private_document_storage.sql` تطبّق على قاعدة التطوير `bidlens-ai-dev` فقط من إعداد Wrangler التطويري.
- لم تُغيّر قاعدة Supabase أو ملفاتها، ولم يُغيّر Worker الإنتاج `bidlens-ai-edge`.
- يتطلب نشر هذا الفرع Worker تطوير مستقل `bidlens-ai-cloudflare-dev`، ولا يجوز إعادة استخدام Build trigger المرتبط بـ`bidlens-ai-edge` لنشره.
