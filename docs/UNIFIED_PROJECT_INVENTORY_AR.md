# جرد BidLens AI الموحد

## المصدر المعتمد
- مستودع واحد: `karwiahmed09-del/AhmedKarol-AI-`.
- الفرع الأساسي: `main`.
- التطبيق المستهدف: Cloudflare Worker واحد مع D1؛ لا توجد نسخة منتج ثانية أو backend مستضاف منفصل.

## مكونات الكود
- `cloudflare/src/index.ts`: نقطة دخول Worker وتوجيه HTTP وCron.
- `cloudflare/src/*-ingestion.ts` و`global-collector.ts`: موصلات مصادر المناقصات والنتائج.
- `cloudflare/src/intelligence-agent.ts`: الوكيل الوحيد، للتعلم التاريخي من الإعلانات المغلقة ونتائج الترسية المنشورة.
- `cloudflare/src/historical-intelligence-page.ts`: لوحة الذاكرة التاريخية.
- `cloudflare/src/auth-*.ts` و`tenant-authorization.ts`: الحسابات والجلسات والحماية وعزل المؤسسات.
- `cloudflare/src/document-*.ts`: استخراج الوثائق وتخزينها وواجهاتها.
- `cloudflare/src/tender-analysis.ts` و`bid-analysis.ts`: تحليل المناقصات ومقارنة العروض.
- `cloudflare/src/assistant-chat.ts`: مساعد تفاعلي اختياري عبر Workers AI.
- `cloudflare/migrations/`: مخطط D1 وترحيلاته.
- `cloudflare/tests/`: اختبارات Worker.
- `app/bid_analysis/`: استخراج وتحليل محلي واختبارات حتمية.
- `app/remote.py` و`app/server.py`: عميل/محول MCP محلي اختياري للقراءة من Worker.
- `.github/workflows/`: CI وCodeQL ونشر التطوير المقيد.
- `docs/`: قرارات التصميم والتشغيل والأمن والتغطية.

## نموذج الوكلاء
وكيل تاريخي واحد فقط. موصلات المصادر، المصادقة، التحليل، التخزين، المساعد والاختبارات وحدات منتج وليست وكلاء مستقلة. لا يوجد runtime منفصل لتوزيع مهام على مجموعة وكلاء.

## ضوابط العمل
- التغييرات عبر Pull Request مستقل.
- لا دمج إلى `main` أو نشر إنتاج دون موافقة صريحة.
- لا أسرار أو بيانات عملاء في المستودع.
- كل ميزة تحتاج اختبارات ودليل تشغيل مناسباً.
