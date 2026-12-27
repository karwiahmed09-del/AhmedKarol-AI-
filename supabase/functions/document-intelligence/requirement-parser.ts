export interface PdfTextItem {
  str?: unknown;
  transform?: unknown;
}

/**
 * Preserve PDF line boundaries using each text item's baseline coordinate.
 * pdf.js returns text items in reading order; grouping adjacent items by Y
 * retains headings and clauses without reordering Arabic right-to-left text.
 */
export function pdfTextLines(items: PdfTextItem[]): string {
  const lines: Array<{ y: number | null; text: string }> = [];

  for (const item of items) {
    const value = typeof item.str === "string"
      ? item.str.replace(/\s+/g, " ").trim()
      : "";
    if (!value) continue;

    const transform = Array.isArray(item.transform) ? item.transform : null;
    const rawY = transform?.[5];
    const y = typeof rawY === "number" && Number.isFinite(rawY) ? rawY : null;
    const current = lines[lines.length - 1];

    if (!current) {
      lines.push({ y, text: value });
    } else if (y !== null && current.y !== null && Math.abs(y - current.y) > 2.5) {
      lines.push({ y, text: value });
    } else {
      if (current.y === null && y !== null) current.y = y;
      current.text += " " + value;
    }
  }

  return lines.map((line) => line.text).join("\n");
}

function cleanLine(value: string): string {
  return value
    .replace(/[\u200B-\u200F\uFEFF]/g, "")
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Extract evidence-bearing clauses from French, Arabic and English procurement
 * documents. Results are source excerpts, not legal conclusions.
 */
export function requirementHits(text: string): Record<string, string[]> {
  const lines = text
    .split(/\r?\n+/)
    .map(cleanLine)
    .filter((value) => value.length >= 12);

  // Some PDF layouts split a heading from its clause across adjacent baselines.
  const candidates = new Set<string>(lines);
  for (let i = 0; i < lines.length - 1; i += 1) {
    candidates.add(lines.slice(i, i + 2).join(" "));
    if (i < lines.length - 2) candidates.add(lines.slice(i, i + 3).join(" "));
  }
  const paragraphs = [...candidates];

  const rules: Array<[string, RegExp]> = [
    ["Company accreditation / approval", /agr[ée]ment\s+(?:des\s+entreprises|professionnel|administratif)?|agr[ée]ment\s+(?:requis|obligatoire)|autorisation\s+d['’]exercice|conditions?\s+d['’]octroi\s+(?:de\s+l['’]?)?agr[ée]ment|cahier\s+des\s+charges\s+d['’]agr[ée]ment|company\s+approval|business\s+accreditation|اعتماد\s*(?:المؤسسات|الشركات)?|شروط\s*(?:إسناد|الحصول\s+على)\s*الاعتماد|كراس\s*شروط\s*اعتماد/i],
    ["Application dossier", /dossier\s+(?:de\s+)?(?:candidature|demande|agr[ée]ment)|pi[eè]ces\s+[àa]\s+fournir|documents?\s+[àa]\s+fournir|application\s+(?:file|documents?)|supporting\s+documents|ملف\s*(?:طلب|الترشح|الاعتماد)|الوثائق\s*(?:المكونة\s+للملف|المطلوبة)|الوثائق\s*الواجب\s*تقديمها/i],
    ["Submission deadline", /dernier\s+d[ée]lai\s+(?:de\s+)?r[ée]ception\s+des\s+offres|date\s+limite\s+(?:de\s+)?(?:r[ée]ception|remise|d[ée]p[oô]t)\s+des\s+offres|closing\s+date|submission\s+deadline|آخر\s*(?:أجل|موعد)\s*(?:لقبول|لتقديم|لإيداع)?\s*العروض|تاريخ\s*(?:غلق|إقفال)\s*(?:المشاركة|العروض)|موعد\s*تقديم\s*العروض/i],
    ["Eligibility and qualification", /conditions?\s+de\s+participation|conditions?\s+d['’]admission|capacit[ée]\s+juridique|eligib(?:ility|le)|qualification\s+(?:criteria|requirements)|conditions?\s+(?:d['’]?)?(?:agr[ée]ment|qualification)|شروط\s*(?:المشاركة|القبول|الأهلية|الاعتماد)|الوثائق\s*المطلوبة\s*للمشاركة|المؤهلات\s*(?:الفنية|الإدارية)/i],
    ["Bid security / tender guarantee", /cautionnement\s+provisoire|garantie\s+(?:provisoire|de\s+soumission)|caution\s+de\s+soumission|bid\s+security|tender\s+guarantee|الضمان\s*(?:الوقتي|المؤقت|الابتدائي)|كفالة\s*(?:الدخول|المشاركة)|ضمان\s*العرض/i],
    ["Performance security", /cautionnement\s+d[ée]finitif|garantie\s+de\s+bonne\s+ex[ée]cution|performance\s+(?:bond|security|guarantee)|الضمان\s*(?:النهائي|حسن\s*التنفيذ)|كفالة\s*حسن\s*التنفيذ/i],
    ["Financial capacity", /chiffre\s+d['’]affaires|capacit[ée]\s+financi[eè]re|bilans?\s+financiers|financial\s+capacity|annual\s+turnover|القدرة\s*المالية|رقم\s*المعاملات|القوائم\s*المالية|حجم\s*الأعمال/i],
    ["Relevant experience", /r[ée]f[ée]rences?\s+(?:techniques|professionnelles)|march[ée]s?\s+similaires|exp[ée]rience\s+similaire|relevant\s+experience|الخبرة\s*(?:السابقة|المماثلة)|المراجع\s*(?:الفنية|المهنية)|الصفقات\s*المماثلة/i],
    ["Technical and operational capacity", /moyens\s+(?:humains|mat[ée]riels|techniques)|personnel\s+qualifi[ée]|[ée]quipements?\s+(?:techniques?|professionnels?)|technical\s+capacity|operational\s+capacity|human\s+resources|الموارد\s*(?:البشرية|المادية)|الإمكانيات\s*(?:الفنية|البشرية|المادية)|التجهيزات\s*(?:الفنية|اللازمة)/i],
    ["Technical requirements", /fiches?\s+techniques?|sp[ée]cifications?\s+techniques?|bordereaux?\s+des\s+prix|technical\s+specification|technical\s+requirements|المواصفات\s*(?:الفنية|التقنية)|الشروط\s*الفنية|جدول\s*(?:الأسعار|الأثمان)|الخصائص\s*الفنية/i],
    ["Administrative documents and certificates", /attestation\s+(?:fiscale|de\s+situation\s+fiscale)|certificat\s+de\s+non\s+faillite|extrait\s+(?:du\s+)?registre\s+(?:national|du\s+commerce)|registre\s+national\s+des\s+entreprises|iso\s*9001|quality\s+certificate|tax\s+clearance|الشهادة\s*(?:الجبائية|الضريبية)|شهادة\s*(?:الخلاص|عدم\s*الإفلاس)|السجل\s*(?:الوطني\s*للمؤسسات|التجاري)|شهادة\s*الانخراط|الضمان\s*الاجتماعي|التأمين/i],
    ["Evaluation criteria", /[ée]valuation\s+des\s+offres|crit[eè]res?\s+d['’]?[ée]valuation|evaluation\s+criteria|award\s+criteria|articles?\s+\d+\s+et\s+\d+\s+des\s+conditions|معايير\s*(?:التقييم|الإسناد)|كيفية\s*تقييم\s*العروض|ترتيب\s*العروض/i],
    ["Delivery and execution", /d[ée]lai\s+de\s+livraison|lieu\s+de\s+livraison|calendrier\s+de\s+livraison|delivery\s+period|delivery\s+schedule|place\s+of\s+delivery|مدة\s*التسليم|آجال\s*التسليم|مكان\s*التسليم|مدة\s*التنفيذ/i],
    ["Submission method", /offres?\s+techniques?\s+et\s+financi[eè]res\s+doivent\s+[ée]tre\s+re[çc]ues|soumission\s+[ée]lectronique|electronic\s+submission|sealed\s+envelope|achat\s+en\s+ligne|طريقة\s*(?:تقديم|إيداع)\s*العروض|إيداع\s*العروض|الظرف\s*(?:المغلق|الإداري)|المنظومة\s*الإلكترونية/i],
    ["Offer validity period", /offres?\s+(?:seront|sont|demeurent|restent)\s+valables?\s+(?:pour|pendant)|dur[ée]e\s+de\s+validit[ée]\s+des\s+offres|offer\s+valid\s+for|validity\s+period|مدة\s*صلاحية\s*العرض|صلاحية\s*العروض|يبقى\s*العرض\s*(?:ساري|صالح)\s*(?:لمدة)?/i],
    ["Public opening session", /ouverture\s+des\s+(?:offres|plis)|s[ée]ance\s+(?:publique|d['’]ouverture\s+des\s+plis)|plis\s+seront\s+ouverts|commission\s+d['’]ouverture|public\s+opening|فتح\s*(?:العروض|الأظرفة)|جلسة\s*(?:فتح|فرز)\s*العروض|لجنة\s*فتح\s*العروض/i],
    ["Training and support", /formation\s+des\s+utilisateurs|formation\s+des\s+techniciens|assistance\s+technique|maintenance\s+training|التكوين\s*(?:والتدريب)?|التدريب\s*والدعم|الصيانة\s*والدعم|المساعدة\s*الفنية/i],
    ["Obligations, renewal and withdrawal", /obligations?\s+(?:de\s+l['’]?)?entreprise|(?:renouvellement|retrait|suspension)\s+(?:de\s+(?:l['’]|son|leur)\s*)?agr[ée]ment|(?:son|leur)\s+renouvellement|demande\s+de\s+renouvellement|renewal|withdrawal\s+of\s+approval|الالتزامات\s*(?:المحمولة\s*على\s*المؤسسة)?|تجديد\s*الاعتماد|سحب\s*الاعتماد|تعليق\s*الاعتماد/i],
    ["Tender document fees", /timbre\s+fiscal|paiement.{0,50}(?:dt|dinars?)|tender\s+document\s+fee|ثمن\s*(?:كراس|ملف)\s*الشروط|معلوم\s*(?:كراس|ملف)\s*الشروط|معلوم\s*المشاركة/i],
  ];

  const sections: Record<string, string[]> = {};
  for (const [label, re] of rules) {
    const matches = paragraphs.filter((paragraph) => re.test(paragraph));
    if (matches.length) sections[label] = [...new Set(matches)].slice(0, 5);
  }

  const lotParagraphs = paragraphs.filter((paragraph) =>
    /(?:^|\s)lot\s*(?:n[°ºo]?\s*)?\d+\s*[:：-]/i.test(paragraph)
  );
  if (lotParagraphs.length) sections["Lots and quantities"] = [lotParagraphs.join(" ")];

  if (Object.keys(sections).length === 0) {
    const reviewCandidates = paragraphs.filter((paragraph) =>
      /conditions?|obligations?|dossier|documents?|doit\s+|devra|exig[ée]|required|must\s+|shall\s+|يشترط|يجب|يتعين|الوثائق|الشروط|ملف|اعتماد/i.test(paragraph)
    );
    if (reviewCandidates.length) {
      sections["Potential requirements — manual review"] = [...new Set(reviewCandidates)].slice(0, 8);
    }
  }

  return sections;
}
