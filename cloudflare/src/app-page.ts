export function appPage(): Response {
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))));
  const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#0b1422"><title>BidLens AI — Workspace</title>
<style>
:root{font-family:system-ui,-apple-system,Segoe UI,sans-serif;color-scheme:dark;background:#0b1422;color:#edf4ff}
*{box-sizing:border-box}body{margin:0;background:radial-gradient(ellipse at 70% -20%,#174052,transparent 42%),#0b1422;color:#edf4ff}
button,input,textarea,select{font:inherit}button{cursor:pointer}.shell{max-width:1180px;margin:auto;padding:20px}
header{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:12px 0 18px;border-bottom:1px solid #284158}
.brand{font-size:22px;font-weight:850;letter-spacing:-.6px}.brand span{color:#6be0bf}.actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
button,.button{border:0;border-radius:9px;padding:10px 14px;background:#6be0bf;color:#06231d;font-weight:750}
button.secondary{background:#19334b;color:#edf4ff;border:1px solid #36536c}button.danger{background:#492d38;color:#ffd6d6}
input,textarea,select{width:100%;background:#0b1c2c;border:1px solid #36536c;color:#edf4ff;border-radius:8px;padding:11px}
textarea{min-height:90px;resize:vertical}label{display:block;font-weight:650;margin:12px 0 6px}
.panel{background:#102238;border:1px solid #28445d;border-radius:14px;padding:18px;margin-top:16px}
.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}.nav{display:flex;gap:8px;overflow:auto;padding:14px 0}.nav button{white-space:nowrap}
h1{font-size:25px;margin:4px 0 10px}h2{font-size:18px;margin:0 0 12px}.muted{color:#9bb0c5}.hidden{display:none!important}.status{min-height:24px;color:#6be0bf;margin-top:10px}.error{color:#ff9c9c}
.item{padding:12px 0;border-bottom:1px solid #284158}.item:last-child{border:0}.item strong{display:block}.item p{margin:5px 0;color:#a9bbce;overflow-wrap:anywhere}
.row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.row>*{flex:1}.row button{flex:0 0 auto}.pill{display:inline-block;border:1px solid #3a655f;color:#6be0bf;padding:3px 8px;border-radius:30px;font-size:12px}
.auth{max-width:430px;margin:8vh auto}.empty{padding:16px;color:#9bb0c5;text-align:center}
a{color:#6be0bf}pre{white-space:pre-wrap;overflow-wrap:anywhere}
@media(max-width:720px){.grid{grid-template-columns:1fr}.shell{padding:12px}header{align-items:flex-start}.nav{padding-bottom:4px}}
</style>
</head>
<body><div class="shell">
<header><div class="brand">BidLens <span>AI</span></div><div class="actions"><select id="language" aria-label="Language"><option value="ar">العربية</option><option value="fr">Français</option><option value="en">English</option></select><button id="logout" class="secondary hidden">خروج</button></div></header>
<section id="login" class="panel auth">
<h1 id="login-title">تسجيل الدخول</h1><p class="muted" id="login-help">استخدم حساب BidLens المنقول إلى Cloudflare.</p>
<form id="login-form"><label id="email-label" for="email">البريد الإلكتروني</label><input id="email" type="email" autocomplete="username" required maxlength="320">
<label id="password-label" for="password">كلمة المرور</label><input id="password" type="password" autocomplete="current-password" required minlength="8" maxlength="256">
<button id="login-submit" type="submit" style="width:100%;margin-top:18px">دخول</button></form>
<p><a href="/account-migration" id="migration-link">نقل حساب قديم إلى Cloudflare</a></p><p id="login-status" class="status" role="status"></p>
</section>
<section id="workspace" class="hidden">
<div class="panel"><div class="row"><div><h1 id="welcome">مساحة العمل</h1><p id="user-email" class="muted"></p></div><div><label for="organization" id="org-label">المؤسسة</label><select id="organization"></select><p id="plan-status" class="pill">Free</p></div></div>
<form id="create-org-form" class="row hidden"><input id="new-org-name" minlength="2" maxlength="160" placeholder="اسم المؤسسة"><button type="submit" id="create-org">إضافة مؤسسة</button></form><p id="global-status" class="status" role="status"></p></div>
<nav class="nav" aria-label="Workspace"><button data-view="overview" id="nav-overview">نظرة عامة</button><button data-view="tenders" id="nav-tenders" class="secondary">المناقصات</button><button data-view="company" id="nav-company" class="secondary">ملف الشركة</button><button data-view="documents" id="nav-documents" class="secondary">المستندات</button><button data-view="team" id="nav-team" class="secondary">الفريق</button><button data-view="alerts" id="nav-alerts" class="secondary">التنبيهات</button><button data-view="assistant" id="nav-assistant" class="secondary">مساعد AI</button><button data-view="settings" id="nav-settings" class="secondary">الإعدادات</button></nav>
<section id="view-overview" class="view"><div class="grid"><div class="panel"><h2 id="overview-tenders">فرص المناقصات المفتوحة</h2><div id="overview-list"></div></div><div class="panel"><h2 id="overview-alerts">التنبيهات الأخيرة</h2><div id="overview-alert-list"></div></div></div></section>
<section id="view-tenders" class="view hidden"><div class="panel"><h2 id="tenders-title">المناقصات العمومية</h2><form id="tender-search" class="row"><input id="tender-query" placeholder="ابحث في العنوان أو المشتري"><button type="submit" id="search-button">بحث</button></form><div id="tender-list"></div></div><div class="panel"><h2 id="save-search-title">حفظ البحث</h2><form id="save-search-form" class="row"><input id="saved-name" placeholder="اسم البحث" minlength="2" maxlength="120" required><button type="submit" id="save-search-button">حفظ</button></form><div id="saved-list"></div></div><div class="panel"><h2 id="assessments-title">تقييمات المناقصات</h2><div id="assessment-history"></div></div></section>
<section id="view-company" class="view hidden"><div class="panel"><h2 id="company-title">قدرات الشركة</h2><form id="company-form"><label id="company-name-label" for="company-name">اسم الشركة</label><input id="company-name" required minlength="2" maxlength="180"><div class="grid"><div><label id="sectors-label" for="sectors">القطاعات</label><textarea id="sectors"></textarea></div><div><label id="regions-label" for="regions">مناطق النشاط</label><textarea id="regions"></textarea></div><div><label id="capabilities-label" for="capabilities">القدرات</label><textarea id="capabilities"></textarea></div><div><label id="keywords-label" for="keywords">كلمات مفتاحية</label><textarea id="keywords"></textarea></div><div><label id="certifications-label" for="certifications">الشهادات</label><textarea id="certifications"></textarea></div></div><div class="row"><div><label id="turnover-label" for="turnover">رقم المعاملات السنوي</label><input id="turnover" inputmode="decimal"></div><div><label id="currency-label" for="currency">العملة</label><input id="currency" value="TND" maxlength="3"></div></div><button type="submit" id="save-company">حفظ ملف الشركة</button></form></div></section>
<section id="view-documents" class="view hidden"><div class="panel"><h2 id="documents-title">مستندات المؤسسة</h2><p class="muted" id="documents-help">PDF وWord وExcel وCSV وTXT — الحد الأقصى 50 ميغابايت.</p><div class="row"><input id="document-file" type="file" accept=".pdf,.doc,.docx,.xls,.xlsx,.csv,.txt"><button id="upload-document">رفع المستند</button></div><div id="document-list"></div></div></section>
<section id="view-team" class="view hidden"><div class="panel"><h2 id="team-title">إدارة الفريق</h2><form id="invite-form" class="row"><input id="invite-email" type="email" placeholder="البريد الإلكتروني للعضو" required maxlength="320"><select id="invite-role"><option value="member">عضو</option><option value="admin">مدير</option></select><button type="submit" id="invite-submit">إرسال دعوة</button></form><p id="invite-result" class="status" role="status"></p><h2 id="team-members-title">الأعضاء</h2><div id="team-members"></div><h2 id="team-invitations-title">الدعوات المعلقة</h2><div id="team-invitations"></div></div></section>\n<section id="view-alerts" class="view hidden"><div class="panel"><h2 id="alerts-title">التنبيهات</h2><div id="alert-list"></div></div></section>
<section id="view-assistant" class="view hidden"><div class="panel"><h2 id="assistant-title">مساعد BidLens AI</h2><div id="assistant-messages" aria-live="polite"></div><form id="assistant-form"><label id="assistant-label" for="assistant-input">اسأل عن شروط المناقصة أو الأهلية</label><textarea id="assistant-input" required maxlength="12000"></textarea><button type="submit" id="assistant-send">إرسال</button></form></div></section>
<section id="view-settings" class="view hidden"><div class="panel"><h2 id="profile-title">الملف الشخصي</h2><form id="user-profile-form"><label id="user-name-label" for="user-name">الاسم الكامل</label><input id="user-name" maxlength="120" required minlength="2"><button type="submit" id="save-user-profile">حفظ الملف الشخصي</button></form></div><div class="panel"><h2 id="settings-title">تفضيلات الإشعارات</h2><form id="preferences-form"><label id="email-enabled-label" for="email-enabled">إشعارات البريد</label><select id="email-enabled"><option value="true">مفعلة</option><option value="false">متوقفة</option></select><label id="frequency-label" for="frequency">التواتر</label><select id="frequency"><option value="instant">فوري</option><option value="daily">يومي</option><option value="weekly">أسبوعي</option><option value="never">أبدًا</option></select><button type="submit" id="save-preferences">حفظ التفضيلات</button></form></div><div class="panel"><h2 id="plans-title">الخطط</h2><div id="plan-list"></div><p class="muted" id="billing-note">الفوترة غير مفعلة حاليًا.</p></div></section>
</section>
</div>
<script nonce="${nonce}">
(function(){
const $=id=>document.getElementById(id);
const state={user:null,org:null,orgs:[],messages:[]};
const copy={
 ar:{login:"تسجيل الدخول",help:"استخدم حساب BidLens المنقول إلى Cloudflare.",email:"البريد الإلكتروني",password:"كلمة المرور",signIn:"دخول",logout:"خروج",migration:"نقل حساب قديم إلى Cloudflare",workspace:"مساحة العمل",organization:"المؤسسة",create:"إضافة مؤسسة",overview:"نظرة عامة",tenders:"المناقصات",assess:"تقييم الملاءمة",assessments:"تقييمات المناقصات",company:"ملف الشركة",documents:"المستندات",team:"الفريق",teamTitle:"إدارة الفريق",profileTitle:"الملف الشخصي",userName:"الاسم الكامل",saveUserProfile:"حفظ الملف الشخصي",members:"الأعضاء",invitations:"الدعوات المعلقة",invite:"إرسال دعوة",inviteEmail:"البريد الإلكتروني للعضو",alerts:"التنبيهات",assistant:"مساعد AI",settings:"الإعدادات",openTenders:"فرص المناقصات المفتوحة",recentAlerts:"التنبيهات الأخيرة",search:"بحث",saveSearch:"حفظ البحث",update:"تحديث من البحث الحالي",companyProfile:"قدرات الشركة",companyName:"اسم الشركة",sectors:"القطاعات",regions:"مناطق النشاط",capabilities:"القدرات",keywords:"كلمات مفتاحية",certifications:"الشهادات",turnover:"رقم المعاملات السنوي",currency:"العملة",saveCompany:"حفظ ملف الشركة",documentHelp:"PDF وWord وExcel وCSV وTXT — الحد الأقصى 50 ميغابايت.",upload:"رفع المستند",assistantTitle:"مساعد BidLens AI",ask:"اسأل عن شروط المناقصة أو الأهلية",send:"إرسال",notificationPrefs:"تفضيلات الإشعارات",plansTitle:"الخطط المتاحة",pricingNotSet:"السعر غير محدد",billingNote:"الفوترة غير مفعلة حاليًا.",emailNotifications:"إشعارات البريد",frequency:"التواتر",save:"حفظ التفضيلات",instant:"فوري",daily:"يومي",weekly:"أسبوعي",never:"أبدًا",noOrg:"أنشئ مؤسسة للبدء.",noData:"لا توجد بيانات بعد.",loginError:"تعذر تسجيل الدخول.",saved:"تم الحفظ.",failed:"تعذر إكمال العملية.",untitled:"مناقصة دون عنوان",read:"تحديد كمقروء",download:"تنزيل",delete:"حذف",confirmDelete:"هل تريد حذف هذا المستند نهائيًا؟",uploading:"جارٍ الرفع…",created:"تم إنشاء المؤسسة.",profileMissing:"أكمل ملف الشركة لتفعيل مطابقة المناقصات.",source:"المصدر",deadline:"آخر أجل",buyer:"المشتري",status:"الحالة"},
 fr:{login:"Connexion",help:"Utilisez votre compte BidLens migré vers Cloudflare.",email:"E-mail",password:"Mot de passe",signIn:"Se connecter",logout:"Déconnexion",migration:"Migrer un ancien compte vers Cloudflare",workspace:"Espace de travail",organization:"Organisation",create:"Ajouter une organisation",overview:"Vue d’ensemble",tenders:"Appels d’offres",assess:"Évaluer l’adéquation",assessments:"Évaluations des appels d’offres",company:"Profil entreprise",documents:"Documents",team:"Équipe",teamTitle:"Gestion de l’équipe",profileTitle:"Profil personnel",userName:"Nom complet",saveUserProfile:"Enregistrer le profil",members:"Membres",invitations:"Invitations en attente",invite:"Inviter",inviteEmail:"E-mail du membre",alerts:"Alertes",assistant:"Assistant IA",settings:"Paramètres",openTenders:"Opportunités ouvertes",recentAlerts:"Alertes récentes",search:"Rechercher",saveSearch:"Enregistrer la recherche",update:"Mettre à jour depuis la recherche actuelle",companyProfile:"Capacités de l’entreprise",companyName:"Nom de l’entreprise",sectors:"Secteurs",regions:"Régions d’activité",capabilities:"Capacités",keywords:"Mots-clés",certifications:"Certifications",turnover:"Chiffre d’affaires annuel",currency:"Devise",saveCompany:"Enregistrer le profil",documentHelp:"PDF, Word, Excel, CSV et TXT — limite 50 Mo.",upload:"Téléverser",assistantTitle:"Assistant BidLens AI",ask:"Question sur les exigences ou l’éligibilité",send:"Envoyer",notificationPrefs:"Préférences de notification",plansTitle:"Offres disponibles",pricingNotSet:"Tarif non défini",billingNote:"La facturation n’est pas activée.",emailNotifications:"Notifications e-mail",frequency:"Fréquence",save:"Enregistrer",instant:"Immédiate",daily:"Quotidienne",weekly:"Hebdomadaire",never:"Jamais",noOrg:"Créez une organisation pour commencer.",noData:"Aucune donnée.",loginError:"Connexion impossible.",saved:"Enregistré.",failed:"Opération impossible.",untitled:"Appel d’offres sans titre",read:"Marquer comme lu",download:"Télécharger",delete:"Supprimer",confirmDelete:"Supprimer définitivement ce document ?",uploading:"Téléversement…",created:"Organisation créée.",profileMissing:"Complétez le profil de l’entreprise.",source:"Source",deadline:"Date limite",buyer:"Acheteur",status:"Statut"},
 en:{login:"Sign in",help:"Use your BidLens account migrated to Cloudflare.",email:"Email",password:"Password",signIn:"Sign in",logout:"Sign out",migration:"Migrate a legacy account to Cloudflare",workspace:"Workspace",organization:"Organization",create:"Add organization",overview:"Overview",tenders:"Tenders",assess:"Assess fit",assessments:"Tender assessments",company:"Company profile",documents:"Documents",team:"Team",teamTitle:"Team management",profileTitle:"Personal profile",userName:"Full name",saveUserProfile:"Save profile",members:"Members",invitations:"Pending invitations",invite:"Send invitation",inviteEmail:"Member email",alerts:"Alerts",assistant:"AI assistant",settings:"Settings",openTenders:"Open tender opportunities",recentAlerts:"Recent alerts",search:"Search",saveSearch:"Save search",update:"Update from current search",companyProfile:"Company capabilities",companyName:"Company name",sectors:"Sectors",regions:"Operating regions",capabilities:"Capabilities",keywords:"Keywords",certifications:"Certifications",turnover:"Annual turnover",currency:"Currency",saveCompany:"Save company profile",documentHelp:"PDF, Word, Excel, CSV and TXT — 50 MB maximum.",upload:"Upload document",assistantTitle:"BidLens AI assistant",ask:"Ask about tender requirements or eligibility",send:"Send",notificationPrefs:"Notification preferences",plansTitle:"Available plans",pricingNotSet:"Pricing not configured",billingNote:"Billing is not enabled yet.",emailNotifications:"Email notifications",frequency:"Frequency",save:"Save preferences",instant:"Instant",daily:"Daily",weekly:"Weekly",never:"Never",noOrg:"Create an organization to get started.",noData:"No data yet.",loginError:"Sign-in failed.",saved:"Saved.",failed:"Operation failed.",untitled:"Untitled tender",read:"Mark as read",download:"Download",delete:"Delete",confirmDelete:"Permanently delete this document?",uploading:"Uploading…",created:"Organization created.",profileMissing:"Complete your company profile.",source:"Source",deadline:"Deadline",buyer:"Buyer",status:"Status"}
};
let lang="ar";
const tr=k=>(copy[lang]&&copy[lang][k])||copy.en[k]||k;
function say(id,key){$(id).textContent=tr(key)}
function status(id,message,bad){$(id).textContent=message||"";$(id).classList.toggle("error",!!bad)}
async function request(path,options){
 const init=Object.assign({credentials:"same-origin"},options||{});
 init.headers=Object.assign({},init.headers||{});
 if(init.body&&typeof init.body!=="string"&&!(init.body instanceof ArrayBuffer)&&!(init.body instanceof Uint8Array)){}
 else if(typeof init.body==="string"&&!init.headers["Content-Type"])init.headers["Content-Type"]="application/json";
 const response=await fetch(path,init);
 if(response.status===204)return null;
 const type=response.headers.get("content-type")||"";
 const data=type.includes("application/json")?await response.json():response;
 if(!response.ok)throw new Error(data&&data.error?data.error:"HTTP "+response.status);
 return data;
}
function showView(name){
 document.querySelectorAll(".view").forEach(x=>x.classList.add("hidden"));
 $("view-"+name).classList.remove("hidden");
 document.querySelectorAll(".nav button").forEach(x=>x.classList.toggle("secondary",x.dataset.view!==name));
}
function node(tag,text,className){const el=document.createElement(tag);if(text!==undefined)el.textContent=text;if(className)el.className=className;return el}
function item(parent,title,detail,meta){
 const row=node("div",undefined,"item");row.append(node("strong",title||tr("untitled")));if(detail)row.append(node("p",detail));if(meta)row.append(node("span",meta,"pill"));parent.append(row);return row;
}
async function refreshSession(){
 const session=await request("/api/auth/get-session");
 state.user=session&&session.user?session.user:null;
 if(!state.user){$("login").classList.remove("hidden");$("workspace").classList.add("hidden");$("logout").classList.add("hidden");return}
 $("login").classList.add("hidden");$("workspace").classList.remove("hidden");$("logout").classList.remove("hidden");
 $("user-email").textContent=state.user.email||state.user.name||"";
 const inviteToken=new URLSearchParams(location.search).get("invite");
 if(inviteToken){
  try{await request("/api/invitations/accept",{method:"POST",body:JSON.stringify({token:inviteToken})});history.replaceState(null,"",location.pathname);status("global-status",tr("saved"))}
  catch(err){status("global-status",err.message,true)}
 }
 await loadOrganizations();
}
async function loadOrganizations(){
 const result=await request("/api/organizations");
 state.orgs=result.data||[];
 const select=$("organization");select.replaceChildren();
 state.orgs.forEach(o=>{const option=node("option",o.name);option.value=o.id;select.append(option)});
 if(!state.orgs.length){state.org=null;$("create-org-form").classList.remove("hidden");$("overview-list").replaceChildren(node("p",tr("noOrg"),"empty"));return}
 $("create-org-form").classList.add("hidden");state.org=state.orgs.find(o=>o.id===select.value)||state.orgs[0];select.value=state.org.id;
 await loadWorkspace();
}
async function loadWorkspace(){
 state.org=state.orgs.find(o=>o.id===$("organization").value)||state.org;
 if(!state.org)return;
 const tasks=await Promise.allSettled([loadTenders(),loadProfile(),loadUserProfile(),loadSubscription(),loadDocuments(),loadTeam(),loadAlerts(),loadSaved(),loadAssessments(),loadPreferences(),loadPlans()]);
 const failed=tasks.filter(x=>x.status==="rejected");
 if(failed.length)status("global-status",tr("failed")+" "+failed.length,false);
}
async function loadTenders(){
 const q=$("tender-query").value.trim();
 const data=await request("/api/opportunities?limit=20"+(q?"&q="+encodeURIComponent(q):""));
 const box=$("tender-list");box.replaceChildren();$("overview-list").replaceChildren();
 (data.data||[]).forEach(t=>{
  const detail=[tr("buyer")+": "+(t.buyer||"—"),tr("deadline")+": "+(t.deadline||"—")].join(" · ");
  const row=item(box,t.title,detail,(t.source||"")+" · "+(t.status||""));
  const assess=node("button",tr("assess"),"secondary");
  assess.onclick=async()=>{assess.disabled=true;try{const result=await request("/api/tender-assessments",{method:"POST",body:JSON.stringify({organization_id:state.org.id,opportunity_id:Number(t.id)})});const report=result.assessment||{};row.append(node("p","Fit score: "+report.fit_score+"/100 · "+(report.readiness||"review_required")));await loadAssessments()}catch(err){status("global-status",err.message,true)}finally{assess.disabled=false}};
  row.append(assess);
  if($("overview-list").childElementCount<6)item($("overview-list"),t.title,detail,t.source||"");
 });
 if(!(data.data||[]).length){box.append(node("p",tr("noData"),"empty"));$("overview-list").append(node("p",tr("noData"),"empty"))}
}
async function loadUserProfile(){
 const data=await request("/api/profile");
 const p=data.data||{};
 $("user-name").value=p.full_name||p.name||"";
}
async function loadSubscription(){
 const data=await request("/api/organizations/"+encodeURIComponent(state.org.id)+"/subscription");
 const p=data.data||{};
 $("plan-status").textContent=(p.display_name||"Free")+" · "+(p.status||"active");
}
async function loadProfile(){
 const admin=["owner","admin","organization_admin"].includes(String(state.org.role||"").toLowerCase());
 ["company-name","sectors","regions","capabilities","keywords","certifications","turnover","currency","save-company"].forEach(id=>{$(id).disabled=!admin});
 const data=await request("/api/organizations/"+encodeURIComponent(state.org.id)+"/company-profile");
 const p=data.data||{};
 $("company-name").value=p.company_name||"";$("sectors").value=p.sectors||"";$("regions").value=p.operating_regions||"";
 $("capabilities").value=p.capabilities||"";$("keywords").value=p.keywords||"";$("certifications").value=p.certifications||"";
 $("turnover").value=p.annual_turnover||"";$("currency").value=p.turnover_currency||"TND";
}
async function loadDocuments(){
 const data=await request("/api/organizations/"+encodeURIComponent(state.org.id)+"/documents");
 const box=$("document-list");box.replaceChildren();
 (data.data||[]).forEach(d=>{
  const row=node("div",undefined,"item");row.append(node("strong",d.file_name),node("p",String(d.byte_size)+" bytes · "+d.created_at));
  const actions=node("div",undefined,"row");
  const download=node("button",tr("download"),"secondary");download.onclick=async()=>{try{const response=await fetch("/api/organizations/"+encodeURIComponent(state.org.id)+"/documents/"+encodeURIComponent(d.id),{credentials:"same-origin"});if(!response.ok)throw new Error("Download failed");const blob=await response.blob();const href=URL.createObjectURL(blob);const a=node("a",tr("download"));a.href=href;a.download=d.file_name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(href),1000)}catch(e){status("global-status",e.message,true)}};
  const del=node("button",tr("delete"),"danger");del.onclick=async()=>{if(!confirm(tr("confirmDelete")))return;try{await request("/api/organizations/"+encodeURIComponent(state.org.id)+"/documents/"+encodeURIComponent(d.id),{method:"DELETE"});await loadDocuments()}catch(e){status("global-status",e.message,true)}};
  const analyze=node("button","Analyze","secondary");
  analyze.onclick=async()=>{
   analyze.disabled=true;analyze.textContent="Analyzing…";
   try{
    const result=await request("/api/bid-analysis/analyze",{method:"POST",body:JSON.stringify({organization_id:state.org.id,document_id:d.id})});
    const report=result.data||{};
    const panel=node("div",undefined,"item");
    panel.append(node("strong",report.document_type||"Document analysis"));
    panel.append(node("p","Deadline: "+(report.deadline||"Not reliably identified")+" · AI: "+(report.ai_status||"unknown")));
    (report.requirements||[]).slice(0,30).forEach(req=>{
     const evidence=req.evidence&&req.evidence.excerpt?req.evidence.excerpt:"";
     panel.append(node("p",(req.category||"requirement")+" — "+(req.description||"")+(evidence?" | Evidence: "+evidence:"")));
    });
    (report.risks||[]).forEach(risk=>panel.append(node("p",(risk.severity||"review")+" — "+(risk.detail||risk.code||""))));
    box.insertBefore(panel,row.nextSibling);
   }catch(err){status("global-status",err.message,true)}
   finally{analyze.disabled=false;analyze.textContent="Analyze document"}
  };
  actions.append(analyze,download,del);row.append(actions);box.append(row);
 });
 if(!(data.data||[]).length)box.append(node("p",tr("noData"),"empty"));
}
async function loadAlerts(){
 const data=await request("/api/alert-events?organization_id="+encodeURIComponent(state.org.id));
 const box=$("alert-list"),overview=$("overview-alert-list");box.replaceChildren();overview.replaceChildren();
 (data.data||[]).forEach(a=>{
  const detail=node("p",a.body||"");const row=item(box,a.title, a.body||"",a.read_at?"Read":"Unread");
  const b=node("button",tr("read"),"secondary");b.onclick=async()=>{await request("/api/alert-events?organization_id="+encodeURIComponent(state.org.id),{method:"PATCH",body:JSON.stringify({id:a.id})});await loadAlerts()};
  if(!a.read_at)row.append(b);
  if(overview.childElementCount<5)item(overview,a.title,a.body||"",a.read_at?"Read":"Unread");
 });
 if(!(data.data||[]).length){box.append(node("p",tr("noData"),"empty"));overview.append(node("p",tr("noData"),"empty"))}
}
async function loadSaved(){
 const data=await request("/api/saved-searches?organization_id="+encodeURIComponent(state.org.id));
 const box=$("saved-list");box.replaceChildren();
 (data.data||[]).forEach(s=>{
  const row=item(box,s.name,s.query||"",s.region||"");
  const admin=["owner","admin","organization_admin"].includes(String(state.org.role||"").toLowerCase());
  if(admin||s.created_by===state.user.id){
   const edit=node("button",tr("update"),"secondary");
   edit.onclick=async()=>{try{await request("/api/saved-searches?organization_id="+encodeURIComponent(state.org.id)+"&id="+encodeURIComponent(s.id),{method:"PUT",body:JSON.stringify({name:s.name,query:$("tender-query").value.trim()||s.query||"",region:s.region||"",filters:{}})});await loadSaved();status("global-status",tr("saved"))}catch(err){status("global-status",err.message,true)}};
   const b=node("button",tr("delete"),"danger");
   b.onclick=async()=>{try{await request("/api/saved-searches?organization_id="+encodeURIComponent(state.org.id)+"&id="+encodeURIComponent(s.id),{method:"DELETE"});await loadSaved()}catch(err){status("global-status",err.message,true)}};
   row.append(edit,b)
  }
 });
 if(!(data.data||[]).length)box.append(node("p",tr("noData"),"empty"));
}
async function loadAssessments(){
 const data=await request("/api/tender-assessments?organization_id="+encodeURIComponent(state.org.id));
 const box=$("assessment-history");box.replaceChildren();
 (data.data||[]).forEach(a=>item(box,a.title||("Tender #"+a.opportunity_id),a.readiness||"",String(a.fit_score)+"/100"));
 if(!(data.data||[]).length)box.append(node("p",tr("noData"),"empty"));
}
async function loadTeam(){
 const data=await request("/api/organizations/"+encodeURIComponent(state.org.id)+"/team");
 const members=$("team-members"),invitations=$("team-invitations");members.replaceChildren();invitations.replaceChildren();
 const admin=["owner","admin","organization_admin"].includes(String(state.org.role||"").toLowerCase());
 (data.data.members||[]).forEach(m=>{
  const row=item(members,m.name||m.email||m.user_id,m.email||"",m.role||"member");
  if(admin&&m.role!=="owner"&&m.user_id!==state.user.id){
   const remove=node("button",tr("delete"),"danger");
   remove.onclick=async()=>{if(!confirm("Remove this member from the workspace?"))return;try{await request("/api/organizations/"+encodeURIComponent(state.org.id)+"/team/"+encodeURIComponent(m.user_id),{method:"DELETE"});await loadTeam()}catch(err){status("global-status",err.message,true)}};
   row.append(remove);
  }
 });
 (data.data.invitations||[]).forEach(inv=>{
  const row=item(invitations,inv.email, "Expires: "+inv.expires_at, inv.role);
  const cancel=node("button",tr("delete"),"danger");
  cancel.onclick=async()=>{try{await request("/api/organizations/"+encodeURIComponent(state.org.id)+"/invitations/"+encodeURIComponent(inv.id),{method:"DELETE"});await loadTeam()}catch(err){status("global-status",err.message,true)}};
  row.append(cancel);
 });
 $("invite-form").classList.toggle("hidden",!admin);
 if(!(data.data.members||[]).length)members.append(node("p",tr("noData"),"empty"));
 if(!(data.data.invitations||[]).length)invitations.append(node("p",tr("noData"),"empty"));
}
async function loadPlans(){
 const data=await request("/api/plans");
 const box=$("plan-list");box.replaceChildren();
 (data.data||[]).forEach(plan=>{
  const features=Array.isArray(plan.features)?plan.features.join(" · "):"";
  const price=plan.monthly_price_usd===null||plan.monthly_price_usd===undefined?tr("pricingNotSet"):String(plan.monthly_price_usd)+" USD / month";
  item(box,plan.display_name||plan.code,features,price);
 });
 if(!(data.data||[]).length)box.append(node("p",tr("noData"),"empty"));
}
async function loadPreferences(){
 const data=await request("/api/notification-preferences");const p=data.data||{};
 $("email-enabled").value=String(!!p.email_enabled);$("frequency").value=p.frequency||"daily";
}
async function loadText(){
 const elements={ "login-title":"login","login-help":"help","email-label":"email","password-label":"password","login-submit":"signIn","logout":"logout","migration-link":"migration","welcome":"workspace","org-label":"organization","create-org":"create","nav-overview":"overview","nav-tenders":"tenders","nav-company":"company","nav-documents":"documents","nav-team":"team","nav-alerts":"alerts","nav-assistant":"assistant","nav-settings":"settings","overview-tenders":"openTenders","overview-alerts":"recentAlerts","tenders-title":"tenders","assessments-title":"assessments","search-button":"search","save-search-title":"saveSearch","save-search-button":"saveSearch","company-title":"companyProfile","company-name-label":"companyName","sectors-label":"sectors","regions-label":"regions","capabilities-label":"capabilities","keywords-label":"keywords","certifications-label":"certifications","turnover-label":"turnover","currency-label":"currency","save-company":"saveCompany","documents-title":"documents","documents-help":"documentHelp","upload-document":"upload","assistant-title":"assistantTitle","assistant-label":"ask","assistant-send":"send","profile-title":"profileTitle","user-name-label":"userName","save-user-profile":"saveUserProfile","settings-title":"notificationPrefs","plans-title":"plansTitle","email-enabled-label":"emailNotifications","frequency-label":"frequency","save-preferences":"save","team-title":"teamTitle","team-members-title":"members","team-invitations-title":"invitations","invite-submit":"invite"};
 Object.entries(elements).forEach(([id,key])=>say(id,key));
 $("invite-email").placeholder=tr("inviteEmail");
 $("billing-note").textContent=tr("billingNote");
 const opts=$("frequency").options;[["instant","instant"],["daily","daily"],["weekly","weekly"],["never","never"]].forEach(([v,k],i)=>{opts[i].textContent=tr(k)});
 const en=$("email-enabled").options;en[0].textContent=lang==="ar"?"مفعلة":lang==="fr"?"Activées":"Enabled";en[1].textContent=lang==="ar"?"متوقفة":lang==="fr"?"Désactivées":"Disabled";
 document.documentElement.lang=lang;document.documentElement.dir=lang==="ar"?"rtl":"ltr";
}
$("language").onchange=async()=>{lang=$("language").value;await loadText();if(state.org)await loadWorkspace()};
$("login-form").onsubmit=async e=>{e.preventDefault();status("login-status","",false);$("login-submit").disabled=true;try{await request("/api/auth/sign-in/email",{method:"POST",body:JSON.stringify({email:$("email").value.trim(),password:$("password").value,rememberMe:true})});$("password").value="";await refreshSession()}catch(err){status("login-status",err.message||tr("loginError"),true)}finally{$("login-submit").disabled=false}};
$("logout").onclick=async()=>{try{await request("/api/auth/sign-out",{method:"POST",body:"{}"});state.user=null;await refreshSession()}catch(e){status("global-status",e.message,true)}};
$("create-org-form").onsubmit=async e=>{e.preventDefault();try{const r=await request("/api/organizations",{method:"POST",body:JSON.stringify({name:$("new-org-name").value.trim()})});$("new-org-name").value="";status("global-status",tr("created"));await loadOrganizations();$("organization").value=r.data.id;await loadWorkspace()}catch(err){status("global-status",err.message,true)}};
$("organization").onchange=loadWorkspace;
document.querySelectorAll(".nav button").forEach(b=>b.onclick=()=>showView(b.dataset.view));
$("tender-search").onsubmit=async e=>{e.preventDefault();try{await loadTenders()}catch(err){status("global-status",err.message,true)}};
$("save-search-form").onsubmit=async e=>{e.preventDefault();try{await request("/api/saved-searches?organization_id="+encodeURIComponent(state.org.id),{method:"POST",body:JSON.stringify({name:$("saved-name").value.trim(),query:$("tender-query").value.trim(),region:"",filters:{}})});$("saved-name").value="";await loadSaved();status("global-status",tr("saved"))}catch(err){status("global-status",err.message,true)}};
$("company-form").onsubmit=async e=>{e.preventDefault();try{await request("/api/organizations/"+encodeURIComponent(state.org.id)+"/company-profile",{method:"PUT",body:JSON.stringify({company_name:$("company-name").value,sectors:$("sectors").value,operating_regions:$("regions").value,capabilities:$("capabilities").value,keywords:$("keywords").value,certifications:$("certifications").value,annual_turnover:$("turnover").value,turnover_currency:$("currency").value})});status("global-status",tr("saved"))}catch(err){status("global-status",err.message,true)}};
$("upload-document").onclick=async()=>{const file=$("document-file").files[0];if(!file){status("global-status",tr("failed"),true);return}const button=$("upload-document");button.disabled=true;button.textContent=tr("uploading");try{const response=await fetch("/api/organizations/"+encodeURIComponent(state.org.id)+"/documents",{method:"POST",credentials:"same-origin",headers:{"Content-Type":file.type||"application/octet-stream","X-File-Name":encodeURIComponent(file.name)},body:await file.arrayBuffer()});const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||"Upload failed");$("document-file").value="";await loadDocuments();status("global-status",tr("saved"))}catch(err){status("global-status",err.message,true)}finally{button.disabled=false;button.textContent=tr("upload")}};
$("invite-form").onsubmit=async e=>{e.preventDefault();try{const data=await request("/api/organizations/"+encodeURIComponent(state.org.id)+"/invitations",{method:"POST",body:JSON.stringify({email:$("invite-email").value.trim(),role:$("invite-role").value})});$("invite-email").value="";$("invite-result").textContent=data.data.invite_url||tr("saved");await loadTeam()}catch(err){status("invite-result",err.message,true)}};
$("user-profile-form").onsubmit=async e=>{e.preventDefault();try{await request("/api/profile",{method:"PUT",body:JSON.stringify({name:$("user-name").value.trim()})});status("global-status",tr("saved"))}catch(err){status("global-status",err.message,true)}};
$("preferences-form").onsubmit=async e=>{e.preventDefault();try{await request("/api/notification-preferences",{method:"PUT",body:JSON.stringify({email_enabled:$("email-enabled").value==="true",frequency:$("frequency").value})});status("global-status",tr("saved"))}catch(err){status("global-status",err.message,true)}};
$("assistant-form").onsubmit=async e=>{e.preventDefault();const message=$("assistant-input").value.trim();if(!message||!state.org)return;state.messages.push({role:"user",content:message});item($("assistant-messages"),"You",message);$("assistant-input").value="";$("assistant-send").disabled=true;try{const data=await request("/__bidlens-ai/chat",{method:"POST",body:JSON.stringify({organization_id:state.org.id,messages:state.messages.slice(-12)})});state.messages.push({role:"assistant",content:data.answer});item($("assistant-messages"),"BidLens AI",data.answer,data.model||"Cloudflare Workers AI")}catch(err){status("global-status",err.message,true)}finally{$("assistant-send").disabled=false}};
loadText();refreshSession().catch(err=>status("login-status",err.message,true));
})();
</script></body></html>`;
  return new Response(html, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src 'self'; img-src 'self' data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "X-Frame-Options": "DENY",
    },
  });
}
