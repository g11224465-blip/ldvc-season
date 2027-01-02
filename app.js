// 羅東排委會季租活動：GitHub Pages 靜態頁 + Firebase（Firestore + Auth）
// 未填 firebase-config.js 時自動進入示範模式（localStorage），方便先看介面。
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const WEEK = ["日", "一", "二", "三", "四", "五", "六"];
const NET_LABEL = { female: "女網", male: "男網" };
const netLabel = (t) => NET_LABEL[t] || t;

const cfg = window.FIREBASE_CONFIG || {};
const DEMO = !cfg.apiKey || cfg.apiKey.includes("REPLACE");
const ADMIN_EMAILS = (window.ADMIN_EMAILS || []).filter((e) => e && !e.includes("REPLACE"));

const state = {
  sessions: [],          // {id,title,date,startTime,endTime,location,netType,capacity,feeMale,feeFemale,formatDesc,note,status,startISO,deadlineISO,nextSeq}
  publicSignups: [],     // {id,sessionId,uid,name,gender,seq}
  privateSignups: [],    // {id,sessionId,uid,contact,note,paid,attended}（只有本人或管理者拿得到）
  user: null,            // {uid,email,isAdmin}
  demoAdmin: false,
  calMonth: null,        // 行事曆顯示月份（Date，當月 1 日）
  knownSignupIds: null,  // 已知的報名 id，用來偵測新報名
  seasonTerms: [],       // 季別招募 {id,title,netType,capacity,feeMale,feeFemale,location,scheduleDesc,status,nextSeq,startISO,deadlineISO}
  seasonPublic: [],      // 季費報名公開名單 {id,termId,uid,name,gender,level,seq}
  seasonPrivate: [],     // 季費報名聯絡方式（只有本人或管理者拿得到）
  hiddenSignups: [],     // 私下報名（管理員限定，公開名單不顯示）
  announcements: [],     // 公告欄 {id,title,body,createdAtISO}（新到舊）
  tournaments: [],       // 會內賽 {id,title,location,capacity,feeMale,feeFemale,note,status,startISO,deadlineISO,matchStartDate,matchEndDate,nextSeq}
  tourneyPublic: [],     // 會內賽公開名單 {id,tournamentId,uid,name,gender,seq}
  tourneyPrivate: [],    // 會內賽私人資料（程度/聯絡，本人或管理者）
  tourneyAnnouncements: [], // 會內賽公告欄
  tournamentTabPublic: null, // 會內賽頁籤（settings/tournament_tab）；預設關閉，文件存在且 visible=true 才公開
  tournCalMonth: null,
  seasonTabPublic: null, // 季費頁籤是否公開可見（settings/season_tab）；null=載入中，先不顯示頁籤避免關閉時閃現
  dropinTabPublic: null, // 臨打頁籤是否公開可見（settings/dropin_tab）；null=載入中，先不顯示頁籤避免關閉時閃現
  view: location.hash === "#season" ? "season" : location.hash === "#tournament" ? "tournament" : "dropin",
};

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg; t.hidden = false;
  clearTimeout(t._h); t._h = setTimeout(() => (t.hidden = true), Math.min(9000, Math.max(3200, msg.length * 130)));
}
function fmtDate(dateStr) {
  const d = new Date(dateStr + "T00:00:00");
  return `${d.getMonth() + 1}/${d.getDate()}（${WEEK[d.getDay()]}）`;
}
function fmtTime(t) { return (t || "").replace(":", ""); }
function feeOf(session, gender) { return gender === "female" ? session.feeFemale : session.feeMale; }
function feeText(session) {
  if (session.feeMale === session.feeFemale) return `${session.feeMale} 元`;
  return `女 ${session.feeFemale} 元／男 ${session.feeMale} 元`;
}
// 舊季別相容：只有單一 fee、沒有 netType 時，男女季費都以舊 fee 顯示，網別顯示未設定；編輯儲存後轉為新欄位。
function normalizeTerm(term = {}) {
  const legacyFee = term.fee ?? 0;
  const { fee, ...rest } = term;
  return { ...rest,
    netType: term.netType === "male" || term.netType === "female" ? term.netType : "",
    feeFemale: term.feeFemale ?? legacyFee,
    feeMale: term.feeMale ?? legacyFee };
}
function termFeeText(term) {
  const t = normalizeTerm(term);
  const base = `排委會會員 ${feeText(t)}`;
  if (t.feeFemaleNonMember == null && t.feeMaleNonMember == null) return base;
  return `${base}・非會員 ${feeText({ feeFemale: t.feeFemaleNonMember ?? t.feeFemale, feeMale: t.feeMaleNonMember ?? t.feeMale })}`;
}
function termNetText(term) { return term.netType ? netLabel(term.netType) : "網別未設定"; }
// 季費活動日期：YYYY-MM-DD 字串陣列；舊季別無此欄位回空陣列，過濾格式異常值、去重排序。
function termActivityDates(term) {
  const list = Array.isArray(term?.activityDates) ? term.activityDates : [];
  return [...new Set(list.filter((s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s)))].sort();
}
function termActivityDatesText(term) {
  return termActivityDates(term).map((s) => `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}`).join("、");
}
function signupsOf(sessionId) {
  return state.publicSignups.filter((s) => s.sessionId === sessionId).sort((a, b) => a.seq - b.seq);
}
function effectiveCapacity(session) {
  const season = session.seasonDeduct === false ? 0 : (session.seasonCount || 0);
  return Math.max(0, session.capacity - (session.hiddenCount || 0) - season);
}
function roster(session) {
  const all = signupsOf(session.id);
  const cap = effectiveCapacity(session);
  return { confirmed: all.slice(0, cap), waitlist: all.slice(cap), all };
}
function isPast(session) {
  return new Date(`${session.date}T${session.endTime || "23:59"}:00`) < new Date();
}
function signupNotStarted(session) {
  return !!session.startISO && new Date(session.startISO) > new Date();
}
function fmtSignupDT(iso) {
  const d = new Date(iso), p2 = (n) => String(n).padStart(2, "0");
  return `${d.getMonth() + 1}/${d.getDate()} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}
function signupOpen(session) {
  return session.status === "open" && !isPast(session) && !signupNotStarted(session)
    && new Date(session.deadlineISO) > new Date();
}
function mySignup(sessionId) {
  if (!state.user) return null;
  return state.publicSignups.find((s) => s.sessionId === sessionId && s.uid === state.user.uid) || null;
}
function privateOf(id) { return state.privateSignups.find((s) => s.id === id) || null; }
function isAdmin() { return DEMO ? state.demoAdmin : !!(state.user && state.user.isAdmin); }

/* ---------- Email 驗證 ----------
   信箱密碼註冊須驗證才能報名（防假信箱灌名單）；匿名與 Google（emailVerified=true）不受影響，管理員不受限。
   編輯/取消自己的既有報名不擋，避免舊帳號被鎖死。 */
const VERIFY_MSG = "驗證信已寄到你的信箱，請點連結完成驗證（只有第一次註冊需要，之後登入就能直接報名）";
function needsEmailVerification() {
  return !DEMO && !!state.user && !state.user.isAnonymous
    && !!state.user.email && !state.user.emailVerified && !isAdmin();
}
async function resendVerificationEmail() {
  if (DEMO || !fb || !fb.auth.currentUser) return;
  try {
    await fb.A.sendEmailVerification(fb.auth.currentUser);
    toast("📧 " + VERIFY_MSG + "；驗證後請重新整理頁面");
  } catch (e) { toast("驗證信寄送失敗：" + authErrorText(e)); }
}
function verifyBlockHtml() {
  if (!needsEmailVerification()) return "";
  return `<p class="muted">📧 你的信箱（${esc(state.user.email)}）尚未驗證，完成驗證後才能送出報名（只有第一次註冊需要，之後登入就能直接報名）。請點驗證信裡的連結，驗證後請重新整理頁面再報名。
    <button type="button" class="btn btn-small" data-resend-verify>📧 重寄驗證信</button></p>`;
}
function bindVerifyBlock() {
  document.querySelectorAll("[data-resend-verify]").forEach((b) =>
    b.addEventListener("click", () => resendVerificationEmail()));
}
function assertEmailVerifiedForSignup() {
  if (needsEmailVerification())
    throw new Error("請先完成信箱驗證才能報名（只有第一次註冊需要，之後登入就能直接報名）；驗證後請重新整理頁面再報名");
}

function announcement(session) {
  const { confirmed, waitlist } = roster(session);
  const remaining = Math.max(session.capacity - confirmed.length, 0);
  const lines = [
    `【徵】${fmtDate(session.date)} ${fmtTime(session.startTime)}-${fmtTime(session.endTime)}${netLabel(session.netType)}臨打`,
    `●地點：${session.location}`,
    remaining > 0 ? `●缺額：${remaining} 名` : `●目前額滿，可排候補（候補 ${waitlist.length} 名）`,
  ];
  if (session.formatDesc) lines.push(`●賽制：${session.formatDesc}`);
  lines.push(`●費用：${feeText(session)}`);
  if (session.startISO) lines.push(`●報名：${fmtSignupDT(session.startISO)} 開放，${fmtSignupDT(session.deadlineISO)} 截止`);
  lines.push(`●報名：${location.href.split("#")[0]}`);
  return lines.join("\n");
}

/* ---------- 示範模式資料層 ---------- */
const DEMO_KEY = "volleyball-signup-demo-v1";
function nextSaturday(offsetWeeks = 0) {
  const d = new Date(); d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + ((6 - d.getDay() + 7) % 7 || 7) + offsetWeeks * 7);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function demoSeed() {
  const sat = nextSaturday();
  const deadline = new Date(sat + "T09:00:00").toISOString();
  const sessions = [
    { id: "demo-f", title: "", date: sat, startTime: "12:10", endTime: "15:10", location: "羅東高中體育館", netType: "female", capacity: 18, feeMale: 150, feeFemale: 120, formatDesc: "18人3隊循環賽或15人制分組（現場抽籤分組）", note: "", status: "open", deadlineISO: deadline, nextSeq: 4 },
    { id: "demo-m", title: "", date: sat, startTime: "15:10", endTime: "18:10", location: "羅東高中體育館", netType: "male", capacity: 18, feeMale: 150, feeFemale: 150, formatDesc: "18人3隊循環賽或15人制分組（現場抽籤分組）", note: "", status: "open", deadlineISO: deadline, nextSeq: 3 },
  ];
  const pub = [], priv = [];
  [["demo-f", "示範小芬", "female"], ["demo-f", "示範阿哲", "male"], ["demo-f", "示範小宇", "female"],
   ["demo-m", "示範大雄", "male"], ["demo-m", "示範阿凱", "male"]].forEach(([sid, name, gender], i) => {
    const uid = "demo-user-" + i, id = `${sid}_${uid}`;
    const seq = pub.filter((s) => s.sessionId === sid).length + 1;
    pub.push({ id, sessionId: sid, uid, name, gender, seq });
    priv.push({ id, sessionId: sid, uid, contact: "LINE: demo" + i, note: "", paid: false, attended: false });
  });
  const seasonTerms = [{ id: "demo-term", title: "示範季別", netType: "female", capacity: 18, feeFemale: 2700, feeMale: 3000,
    location: "羅東高中體育館", scheduleDesc: "每週六 12:10–15:10", status: "open",
    startISO: new Date().toISOString(), deadlineISO: deadline, nextSeq: 3,
    activityDates: [sat, nextSaturday(1), nextSaturday(2)] }];
  const seasonPublic = [
    { id: "demo-term_demo-season-1", termId: "demo-term", uid: "demo-season-1", name: "示範季費甲", gender: "female", level: "中階", seq: 1 },
    { id: "demo-term_demo-season-2", termId: "demo-term", uid: "demo-season-2", name: "示範季費乙", gender: "male", level: "進階", seq: 2 },
  ];
  const seasonPrivate = seasonPublic.map((x, i) => ({ id: x.id, termId: x.termId, uid: x.uid,
    contact: "LINE: season" + i, note: "" }));
  return { sessions, publicSignups: pub, privateSignups: priv, seasonTerms, seasonPublic, seasonPrivate,
    tournaments: [], tourneyPublic: [], tourneyPrivate: [], tourneyAnnouncements: [],
    announcements: [{ id: "demo-ann", title: "示範公告", body: "這是示範公告內容。", createdAtISO: new Date().toISOString() }] };
}
const DemoStore = {
  load() {
    try {
      const raw = localStorage.getItem(DEMO_KEY);
      if (raw) { const data = JSON.parse(raw);
        data.seasonTerms = (data.seasonTerms || []).map(normalizeTerm);
        data.tournaments ||= []; data.tourneyPublic ||= []; data.tourneyPrivate ||= [];
        data.tourneyAnnouncements ||= []; return data; }
    } catch (e) { /* ignore */ }
    const seed = demoSeed(); this.save(seed); return seed;
  },
  save(data) { localStorage.setItem(DEMO_KEY, JSON.stringify(data)); },
  uid() {
    let u = localStorage.getItem(DEMO_KEY + "-uid");
    if (!u) { u = "demo-" + Math.random().toString(36).slice(2, 10); localStorage.setItem(DEMO_KEY + "-uid", u); }
    return u;
  },
};
function demoPersist() {
  DemoStore.save({ sessions: state.sessions, publicSignups: state.publicSignups, privateSignups: state.privateSignups,
    seasonTerms: state.seasonTerms, seasonPublic: state.seasonPublic, seasonPrivate: state.seasonPrivate,
    tournaments: state.tournaments, tourneyPublic: state.tourneyPublic, tourneyPrivate: state.tourneyPrivate,
    tourneyAnnouncements: state.tourneyAnnouncements,
    announcements: state.announcements });
}

/* ---------- Firebase 資料層 ---------- */
let fb = null;
async function initFirebase() {
  const [{ initializeApp }, authMod, fsMod, acMod] = await Promise.all([
    import("https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js"),
    import("https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js"),
    import("https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js"),
    import("https://www.gstatic.com/firebasejs/10.14.1/firebase-app-check.js"),
  ]);
  const app = initializeApp(cfg);
  acMod.initializeAppCheck(app, {
    provider: new acMod.ReCaptchaEnterpriseProvider("6Lfh9k8uAAAAAN1kuc_Lj7Cz9xFcqC5z9L_gg6Bz"),
    isTokenAutoRefreshEnabled: true,
  });
  fb = { auth: authMod.getAuth(app), db: fsMod.getFirestore(app), A: authMod, F: fsMod };
  const { A, F, db } = fb;

  A.onAuthStateChanged(fb.auth, async (user) => {
    if (!user) { await A.signInAnonymously(fb.auth); return; }
    state.user = { uid: user.uid, email: user.email || "", emailVerified: !!user.emailVerified, isAnonymous: !!user.isAnonymous, isAdmin: ADMIN_EMAILS.includes(user.email || "") };
    subscribeSignups();
    subscribeSeason();
    subscribeTournament();
    render();
  });

  // 頁籤公開開關：公開讀、管理員寫（settings/season_tab、settings/dropin_tab）；文件不存在＝預設公開。
  F.onSnapshot(F.doc(db, "settings", "season_tab"), (snap) => {
    state.seasonTabPublic = !snap.exists() || snap.data().visible !== false;
    renderSeasonView();
  }, () => { state.seasonTabPublic = true; renderSeasonView(); });
  F.onSnapshot(F.doc(db, "settings", "dropin_tab"), (snap) => {
    state.dropinTabPublic = !snap.exists() || snap.data().visible !== false;
    renderSeasonView();
  }, () => { state.dropinTabPublic = true; renderSeasonView(); });
  // 會內賽頁籤預設關閉：文件存在且 visible === true 才公開。
  F.onSnapshot(F.doc(db, "settings", "tournament_tab"), (snap) => {
    state.tournamentTabPublic = snap.exists() && snap.data().visible === true;
    renderSeasonView();
  }, () => { state.tournamentTabPublic = false; renderSeasonView(); });
  F.onSnapshot(F.query(F.collection(db, "tournament_announcements"), F.orderBy("createdAt", "desc")), (snap) => {
    state.tourneyAnnouncements = snap.docs.map((d) => {
      const v = d.data();
      return { id: d.id, ...v,
        createdAtISO: v.createdAt?.toDate ? v.createdAt.toDate().toISOString() : new Date().toISOString() };
    });
    renderSeasonView();
  }, () => { /* 會內賽公告讀取失敗不影響其他功能 */ });
  F.onSnapshot(F.collection(db, "tournaments"), (snap) => {
    state.tournaments = snap.docs.map((d) => {
      const v = d.data();
      return { id: d.id, ...v,
        startISO: v.startTs?.toDate ? v.startTs.toDate().toISOString() : new Date(0).toISOString(),
        deadlineISO: v.deadlineTs?.toDate ? v.deadlineTs.toDate().toISOString() : new Date().toISOString() };
    }).sort((a, b) => String(b.deadlineISO).localeCompare(String(a.deadlineISO)));
    subscribeTournament();
    renderSeasonView();
  }, () => { /* 會內賽讀取失敗不影響其他頁 */ });

  // 公告欄：公開讀、管理員寫，依建立時間新到舊。
  F.onSnapshot(F.query(F.collection(db, "announcements"), F.orderBy("createdAt", "desc")), (snap) => {
    state.announcements = snap.docs.map((d) => {
      const v = d.data();
      return { id: d.id, ...v,
        createdAtISO: v.createdAt?.toDate ? v.createdAt.toDate().toISOString() : new Date().toISOString() };
    });
    renderAnnouncements();
  }, () => { /* 公告讀取失敗不影響其他功能 */ });

  // 季別招募：季別公開讀，名單在 subscribeSeason 依季別訂閱。
  F.onSnapshot(F.collection(db, "season_terms"), (snap) => {
    state.seasonTerms = snap.docs.map((d) => {
      const v = d.data();
      return normalizeTerm({ id: d.id, ...v,
        startISO: v.startTs?.toDate ? v.startTs.toDate().toISOString() : new Date(0).toISOString(),
        deadlineISO: v.deadlineTs?.toDate ? v.deadlineTs.toDate().toISOString() : new Date().toISOString() });
    }).sort((a, b) => String(b.deadlineISO).localeCompare(String(a.deadlineISO)));
    subscribeSeason();
    renderSeasonView();
  }, () => { /* 季費讀取失敗不影響臨打頁 */ });

  // 只訂閱近兩週起的場次與其名單，避免歷史資料累積後每次開頁讀取量暴增（免費額度保護）。
  const cutoff = new Date(Date.now() - 14 * 86400000);
  const p = (n) => String(n).padStart(2, "0");
  const cutoffStr = `${cutoff.getFullYear()}-${p(cutoff.getMonth() + 1)}-${p(cutoff.getDate())}`;
  F.onSnapshot(F.query(F.collection(db, "sessions"), F.where("date", ">=", cutoffStr), F.orderBy("date")), (snap) => {
    state.sessions = snap.docs.map((d) => {
      const v = d.data();
      return { id: d.id, ...v,
        startISO: v.startTs?.toDate ? v.startTs.toDate().toISOString() : null,
        deadlineISO: v.deadlineTs?.toDate ? v.deadlineTs.toDate().toISOString() : new Date().toISOString() };
    });
    subscribeSignups();
    render();
  }, (e) => toast("讀取場次失敗：" + e.message));
}
let unsubPublic = null, unsubPrivate = null, subscribedKey = "";
let unsubSeasonPub = null, unsubSeasonPriv = null, seasonSubscribedKey = "";
function subscribeSeason() {
  if (!fb) return;
  const { F, db } = fb;
  const ids = state.seasonTerms.slice(0, 10).map((t) => t.id);
  const key = ids.join(",") + "|" + (state.user ? state.user.uid + state.user.isAdmin : "");
  if (key === seasonSubscribedKey) return;
  seasonSubscribedKey = key;
  if (unsubSeasonPub) unsubSeasonPub();
  if (unsubSeasonPriv) unsubSeasonPriv();
  if (!ids.length) { state.seasonPublic = []; state.seasonPrivate = []; renderSeasonView(); return; }
  unsubSeasonPub = F.onSnapshot(
    F.query(F.collection(db, "season_signups_public"), F.where("termId", "in", ids)),
    (snap) => { state.seasonPublic = snap.docs.map((d) => ({ id: d.id, ...d.data() })); renderSeasonView(); },
    () => { /* 季費名單讀取失敗不影響臨打頁 */ });
  if (!state.user) return;
  const q = state.user.isAdmin
    ? F.query(F.collection(db, "season_signups_private"), F.where("termId", "in", ids))
    : F.query(F.collection(db, "season_signups_private"), F.where("uid", "==", state.user.uid));
  unsubSeasonPriv = F.onSnapshot(q, (snap) => {
    state.seasonPrivate = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderSeasonView();
  }, () => { /* 非管理者讀不到別人的聯絡方式是正常現象 */ });
}
function subscribeSignups() {
  if (!fb) return;
  const { F, db } = fb;
  const ids = state.sessions.slice(0, 30).map((s) => s.id);
  const key = ids.join(",") + "|" + (state.user ? state.user.uid + state.user.isAdmin : "");
  if (key === subscribedKey) return;
  subscribedKey = key;
  if (unsubPublic) unsubPublic();
  if (unsubPrivate) unsubPrivate();
  if (!ids.length) { state.publicSignups = []; state.privateSignups = []; return; }
  unsubPublic = F.onSnapshot(
    F.query(F.collection(db, "signups_public"), F.where("sessionId", "in", ids)),
    (snap) => { state.publicSignups = snap.docs.map((d) => ({ id: d.id, ...d.data() })); render(); },
    (e) => toast("讀取名單失敗：" + e.message));
  if (!state.user) return;
  const q = state.user.isAdmin
    ? F.query(F.collection(db, "signups_private"), F.where("sessionId", "in", ids))
    : F.query(F.collection(db, "signups_private"), F.where("uid", "in", [state.user.uid, ...[1,2,3,4,5].map((n) => state.user.uid + "-g" + n)]));
  if (state.user.isAdmin) {
    F.onSnapshot(F.query(F.collection(db, "hidden_signups"), F.where("sessionId", "in", ids)),
      (snap) => {
        state.hiddenSignups = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        // 自動校正 hiddenCount：與實際私下名單不一致時寫回，避免按鈕數字與缺額扣減過期
        for (const session of state.sessions) {
          if (!ids.includes(session.id)) continue;
          const actual = state.hiddenSignups.filter((h) => h.sessionId === session.id).length;
          if ((session.hiddenCount || 0) !== actual) {
            session.hiddenCount = actual;
            F.updateDoc(F.doc(db, "sessions", session.id), { hiddenCount: actual, updatedAt: F.serverTimestamp() }).catch(() => {});
          }
        }
        render();
      },
      () => {});
  }
  unsubPrivate = F.onSnapshot(q, (snap) => {
    state.privateSignups = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    render();
  }, () => { /* 非管理者讀不到別人的聯絡方式是正常現象 */ });
}

/* ---------- 寫入操作（示範／正式共用介面） ---------- */
async function opSignup(session, { name, gender, level, contact, note }, manualUid = null) {
  if (!canSeeDropinTab()) throw new Error("臨打報名目前未開放");
  assertEmailVerifiedForSignup();
  const uid = manualUid || state.user.uid;
  const id = `${session.id}_${uid}`;
  if (DEMO) {
    if (signupNotStarted(session) && !isAdmin())
      throw new Error(`尚未開始報名（${fmtSignupDT(session.startISO)} 開放）`);
    if (state.publicSignups.some((s) => s.id === id)) throw new Error("你已經報名這場了");
    const seq = session.nextSeq;
    session.nextSeq += 1;
    state.publicSignups.push({ id, sessionId: session.id, uid, name, gender, seq });
    state.privateSignups.push({ id, sessionId: session.id, uid, contact, note, level, paid: false, attended: false });
    demoPersist(); render();
    return seq;
  }
  const { F, db } = fb;
  let seq = null;
  await F.runTransaction(db, async (tx) => {
    const sRef = F.doc(db, "sessions", session.id);
    const pubRef = F.doc(db, "signups_public", id);
    const privRef = F.doc(db, "signups_private", id);
    const [sSnap, pubSnap] = await Promise.all([tx.get(sRef), tx.get(pubRef)]);
    if (!sSnap.exists()) throw new Error("場次不存在");
    const s = sSnap.data();
    if (s.status !== "open" || s.deadlineTs.toDate() <= new Date()) throw new Error("這場已截止報名");
    if (s.startTs && s.startTs.toDate() > new Date() && !isAdmin())
      throw new Error(`尚未開始報名（${fmtSignupDT(s.startTs.toDate().toISOString())} 開放）`);
    if (pubSnap.exists()) throw new Error("你已經報名這場了");
    seq = s.nextSeq;
    tx.set(pubRef, { sessionId: session.id, uid, name, gender, seq, createdAt: F.serverTimestamp(), updatedAt: F.serverTimestamp() });
    tx.set(privRef, { sessionId: session.id, uid, contact, note, level: level || "中階", email: (state.user && state.user.email) || "", paid: false, attended: false, noShow: false, createdAt: F.serverTimestamp(), updatedAt: F.serverTimestamp() });
    tx.update(sRef, { nextSeq: seq + 1 });
  });
  return seq;
}

async function opCancel(signup) {
  const session = state.sessions.find((s) => s.id === signup.sessionId);
  const byAdmin = isAdmin(); // 管理員手動移除不寄通知，避免自己通知自己
  let promoted = null;
  let statusText = "";
  if (session) {
    const { confirmed, waitlist } = roster(session);
    const ci = confirmed.findIndex((s) => s.id === signup.id);
    const wi = waitlist.findIndex((s) => s.id === signup.id);
    if (ci >= 0) statusText = `正式名單（第 ${ci + 1} 位）`;
    else if (wi >= 0) statusText = `候補（第 ${wi + 1} 位）`;
    if (ci >= 0 && waitlist.length) promoted = waitlist[0];
  }
  if (DEMO) {
    state.publicSignups = state.publicSignups.filter((s) => s.id !== signup.id);
    state.privateSignups = state.privateSignups.filter((s) => s.id !== signup.id);
    demoPersist(); render(); return;
  }
  const { F, db } = fb;
  const batch = F.writeBatch(db);
  batch.delete(F.doc(db, "signups_public", signup.id));
  batch.delete(F.doc(db, "signups_private", signup.id));
  await batch.commit();
  // 取消成功才通知管理員（文件已刪除，Apps Script 端另做防偽查證，見 Code.gs）
  if (!byAdmin) notifyCancelAdmin(signup, statusText, promoted);
  if (promoted) markPromoted(promoted.id);
  if (promoted && window.NOTIFY_ENDPOINT) {
    fetch(window.NOTIFY_ENDPOINT, { method: "POST", mode: "no-cors",
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify({ type: "promoted", signupId: promoted.id,
        sessionLabel: `${fmtDate(session.date)} ${session.startTime} ${netLabel(session.netType)}` }) }).catch(() => {});
  }
}

async function opUpdateSignup(signup, { name, gender, level, contact, note }) {
  const byAdmin = isAdmin(); // 管理員編輯不寄通知，避免自己通知自己
  // 變更摘要要在寫入前算（DEMO 會直接改 signup 物件）；無實質變更不寄
  const changes = signupChanges(signup, privateOf(signup.id), { name, gender, level, contact, note });
  if (DEMO) {
    Object.assign(signup, { name, gender });
    const p = privateOf(signup.id); if (p) Object.assign(p, { contact, note, level });
    demoPersist(); render(); return;
  }
  const { F, db } = fb;
  const batch = F.writeBatch(db);
  batch.update(F.doc(db, "signups_public", signup.id), { name, gender, updatedAt: F.serverTimestamp() });
  batch.update(F.doc(db, "signups_private", signup.id), { contact, note, level: level || "中階", updatedAt: F.serverTimestamp() });
  await batch.commit();
  if (!byAdmin && changes.length) notifyEditAdmin(signup, { name, gender }, changes);
}

async function opTogglePrivate(signupId, field, value) {
  if (DEMO) {
    const p = privateOf(signupId); if (p) p[field] = value;
    demoPersist(); render(); return;
  }
  const { F, db } = fb;
  await F.updateDoc(F.doc(db, "signups_private", signupId), { [field]: value, updatedAt: F.serverTimestamp() });
}

async function opSaveSession(data, existingId = null) {
  const dup = state.sessions.some((s) => s.id !== existingId &&
    s.date === data.date && s.netType === data.netType && s.startTime === data.startTime);
  if (dup) throw new Error("已有相同日期、網別與時間的場次，請勿重複建立");
  if (DEMO) {
    if (existingId) Object.assign(state.sessions.find((s) => s.id === existingId), data);
    else state.sessions.push({ id: "demo-" + Date.now(), nextSeq: 1, ...data });
    state.sessions.sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime));
    demoPersist(); render(); return;
  }
  const { F, db } = fb;
  const payload = { ...data, deadlineTs: F.Timestamp.fromDate(new Date(data.deadlineISO)), updatedAt: F.serverTimestamp() };
  delete payload.deadlineISO;
  if (data.startISO) payload.startTs = F.Timestamp.fromDate(new Date(data.startISO));
  else if (existingId) payload.startTs = F.deleteField();
  delete payload.startISO;
  if (existingId) await F.updateDoc(F.doc(db, "sessions", existingId), payload);
  else await F.addDoc(F.collection(db, "sessions"), { ...payload, nextSeq: 1, createdAt: F.serverTimestamp(), createdBy: state.user.email });
}

async function opDeleteSession(session) {
  if (DEMO) {
    state.sessions = state.sessions.filter((s) => s.id !== session.id);
    state.publicSignups = state.publicSignups.filter((s) => s.sessionId !== session.id);
    state.privateSignups = state.privateSignups.filter((s) => s.sessionId !== session.id);
    demoPersist(); render(); return;
  }
  const { F, db } = fb;
  const batch = F.writeBatch(db);
  signupsOf(session.id).forEach((s) => {
    batch.delete(F.doc(db, "signups_public", s.id));
    batch.delete(F.doc(db, "signups_private", s.id));
  });
  batch.delete(F.doc(db, "sessions", session.id));
  await batch.commit();
}

/* ---------- 畫面 ---------- */
function render() {
  $("#demoBanner").hidden = !DEMO;
  $("#modeLine").textContent = DEMO
    ? "示範模式（資料只存本機）"
    : isAdmin() ? `管理模式：${state.user.email}`
    : state.user && state.user.email ? `已登入：${state.user.email}${needsEmailVerification() ? "（📧 信箱未驗證）" : ""}` : "球友報名頁";
  const verifyBtn = $("#verifyBtn"); if (verifyBtn) verifyBtn.hidden = !needsEmailVerification();
  $("#adminBtn").textContent = DEMO
    ? (state.demoAdmin ? "離開示範管理" : "示範管理模式")
    : isAdmin() ? "登出管理"
    : state.user && state.user.email ? "登出" : "登入／管理";
  $("#newSessionBtn").hidden = !isAdmin();
  const batchBtn = $("#batchSessionBtn"); if (batchBtn) batchBtn.hidden = !isAdmin();
  const aiBtn = $("#aiAnalyzeBtn"); if (aiBtn) aiBtn.hidden = !isAdmin();
  const statsBtn = $("#statsBtn"); if (statsBtn) statsBtn.hidden = !isAdmin();
  const backupBtn = $("#backupBtn"); if (backupBtn) backupBtn.hidden = !isAdmin();

  const list = [...state.sessions].sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime));
  const visible = list.filter((s) => !isPast(s) || isAdmin());
  $("#emptyState").hidden = visible.length > 0;
  $("#sessionList").innerHTML = visible.map(sessionCard).join("");
  renderAnnouncements();
  renderCalendar();
  fillWeather();
  renderMySignups();
  renderSeasonView();
  checkNewSignups();
}

const weatherCache = {};
async function fillWeather() {
  const els = document.querySelectorAll("[data-weather]");
  if (!els.length) return;
  try {
    if (!weatherCache.data) {
      const r = await fetch("https://api.open-meteo.com/v1/forecast?latitude=24.677&longitude=121.767&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=Asia%2FTaipei&forecast_days=16");
      weatherCache.data = (await r.json()).daily;
    }
    const d = weatherCache.data;
    const icons = (c) => c === 0 ? "☀️" : c <= 2 ? "🌤️" : c === 3 ? "☁️" : c >= 95 ? "⛈️" : c >= 51 ? "🌧️" : "🌦️";
    els.forEach((el) => {
      const i = d.time.indexOf(el.dataset.weather);
      if (i >= 0) el.innerHTML = `<br>天氣：${icons(d.weather_code[i])} ${Math.round(d.temperature_2m_min[i])}–${Math.round(d.temperature_2m_max[i])}°C・降雨機率 ${d.precipitation_probability_max[i]}%`;
    });
  } catch { /* 天氣抓不到就不顯示 */ }
}

function sessionCard(session) {
  const { confirmed, waitlist } = roster(session);
  const open = signupOpen(session);
  const remaining = Math.max(session.capacity - confirmed.length, 0);
  const pct = Math.min(100, Math.round((confirmed.length / Math.max(session.capacity, 1)) * 100));
  const mine = mySignup(session.id);
  const deadline = new Date(session.deadlineISO);
  const notStarted = session.status === "open" && signupNotStarted(session);
  const statusBadge = isPast(session)
    ? `<span class="badge badge-closed">已結束</span>`
    : session.status === "draft" ? `<span class="badge badge-draft">尚未開放</span>`
    : notStarted ? `<span class="badge badge-draft">尚未開始報名（${new Date(session.startISO).getMonth() + 1}月${new Date(session.startISO).getDate()}日 ${String(new Date(session.startISO).getHours()).padStart(2, "0")}:${String(new Date(session.startISO).getMinutes()).padStart(2, "0")} 開放）</span>`
    : !open ? `<span class="badge badge-closed">已截止</span>`
    : remaining === 0 ? `<span class="badge badge-full">額滿候補中</span>`
    : `<span class="badge badge-open">報名中</span>`;
  return `
  <article class="card session-card ${isPast(session) ? "past" : ""}" id="session-${session.id}">
    <div class="session-head">
      <span class="session-date">${fmtDate(session.date)} ${session.startTime}–${session.endTime}</span>
      <span class="badge badge-${session.netType}">${netLabel(session.netType)}</span>
      ${statusBadge}
      ${mine ? `<span class="tag">你已報名</span>` : ""}
    </div>
    <div class="session-meta">
      地點：${esc(session.location)}<br>
      費用：${feeText(session)}${session.formatDesc ? `<br>賽制：${esc(session.formatDesc)}` : ""}
      ${session.note ? `<br>備註：${esc(session.note)}` : ""}
      ${session.startISO
        ? `<br>報名期間：${fmtSignupDT(session.startISO)} ～ ${fmtSignupDT(session.deadlineISO)}`
        : `<br>報名截止：${deadline.getMonth() + 1}/${deadline.getDate()} ${String(deadline.getHours()).padStart(2, "0")}:${String(deadline.getMinutes()).padStart(2, "0")}`}
      <span class="weather-line" data-weather="${session.date}"></span>
    </div>
    <div class="progress ${remaining === 0 ? "full" : ""}"><div style="width:${pct}%"></div></div>
    <div class="count-line">正式 ${confirmed.length}／${session.capacity} 人
      ${remaining > 0 ? `・缺額 ${remaining} 名` : `・<span class="wait">候補 ${waitlist.length} 名</span>`}
      ${isAdmin() && session.seasonCount ? `・季費出席 ${session.seasonCount} 人${session.seasonDeduct === false ? "（未扣缺額）" : "（已扣缺額）"}${session.hiddenCount ? `・私下 ${session.hiddenCount} 人` : ""}` : ""}
    </div>
    <div class="session-actions">
      ${open && !mine ? `<button class="btn btn-primary" data-act="signup" data-id="${session.id}">🏐 我要報名</button>` : ""}
      <button class="btn" data-act="roster" data-id="${session.id}">📋 查看名單</button>
      ${isAdmin() ? `<button class="btn" data-act="announce" data-id="${session.id}">📣 複製 LINE 公告</button>
      <button class="btn" data-act="ai-announce" data-id="${session.id}">✨ AI 公告</button>` : ""}
      <a class="btn" href="${googleCalUrl(session)}" target="_blank" rel="noopener">📅 加入 Google 行事曆</a>
      <button class="btn" data-act="ics" data-id="${session.id}">⬇️ 下載 ICS</button>
      <button class="btn" data-act="share-line" data-id="${session.id}">💬 分享到 LINE</button>
      <a class="btn" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(session.location.includes("羅東高中") ? "羅東高中體育館 宜蘭縣羅東鎮公正路324號" : session.location)}">🧭 Google 導航</a>
      ${isAdmin() ? `
        <button class="btn ${session.status === "open" ? "" : "btn-teal"}" data-act="toggle-open" data-id="${session.id}">${session.status === "open" ? "🔒 關閉報名" : "🔓 開放報名"}</button>
        <button class="btn" data-act="manual" data-id="${session.id}">➕ 手動加人</button>
        <button class="btn" data-act="hidden" data-id="${session.id}">🙈 隱藏加人${session.hiddenCount ? `（${session.hiddenCount}）` : ""}</button>
        <button class="btn" data-act="edit-session" data-id="${session.id}">✏️ 編輯場次</button>
        <button class="btn" data-act="export" data-id="${session.id}">📄 匯出名單 CSV</button>
        <button class="btn" data-act="signin-sheet" data-id="${session.id}">🖊️ 匯出簽到表</button>
        <button class="btn" data-act="teams" data-id="${session.id}">👥 分隊工具</button>
        <button class="btn" data-act="vacancy" data-id="${session.id}">📢 複製催報文</button>
        <button class="btn" data-act="announce-img" data-id="${session.id}">🖼️ 公告圖</button>
        <button class="btn btn-danger" data-act="delete-session" data-id="${session.id}">🗑️ 刪除場次</button>` : ""}
    </div>
  </article>`;
}

function openModal(title, html) {
  $("#modalTitle").textContent = title;
  $("#modalBody").innerHTML = html;
  $("#modalBackdrop").hidden = false;
  enhanceTimeInputs();
}
/* 時間欄位可手動輸入：選單旁加文字框雙向同步 */
function enhanceTimeInputs() {
  document.querySelectorAll('#modalBody input[type="date"], #modalBody input[type="time"], #modalBody input[type="datetime-local"]').forEach((inp) => {
    if (inp.dataset.manualTime) return;
    inp.dataset.manualTime = "1";
    const ph = inp.type === "time" ? "手動輸入 如 18:00" : inp.type === "date" ? "手動輸入 如 2027-01-09" : "手動輸入 如 2027-01-09 18:00";
    const txt = document.createElement("input");
    txt.type = "text"; txt.placeholder = ph; txt.className = "manual-time-input";
    txt.style.cssText = "margin-top:6px;width:100%";
    txt.value = inp.value ? inp.value.replace("T", " ") : "";
    inp.insertAdjacentElement("afterend", txt);
    inp.addEventListener("change", () => { txt.value = inp.value ? inp.value.replace("T", " ") : ""; });
    const apply = () => {
      const v = txt.value.trim();
      if (!v) { if (!inp.required) inp.value = ""; return; }
      const p2 = (n) => String(n).padStart(2, "0");
      let m, out = null;
      if (inp.type === "time") {
        m = v.match(/^(\d{1,2})[:：]?(\d{2})$/);
        if (m && +m[1] < 24 && +m[2] < 60) out = `${p2(+m[1])}:${m[2]}`;
      } else if (inp.type === "date") {
        m = v.match(/^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})$/) || v.match(/^(\d{4})(\d{2})(\d{2})$/);
        if (m && +m[2] >= 1 && +m[2] <= 12 && +m[3] >= 1 && +m[3] <= 31) out = `${m[1]}-${p2(+m[2])}-${p2(+m[3])}`;
      } else {
        m = v.match(/^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})[ T](\d{1,2})[:：](\d{2})$/);
        if (m && +m[2] >= 1 && +m[2] <= 12 && +m[3] >= 1 && +m[3] <= 31 && +m[4] < 24 && +m[5] < 60)
          out = `${m[1]}-${p2(+m[2])}-${p2(+m[3])}T${p2(+m[4])}:${m[5]}`;
      }
      if (!out) { toast("時間格式不正確，請照範例輸入"); txt.value = inp.value ? inp.value.replace("T", " ") : ""; return; }
      inp.value = out;
      txt.value = out.replace("T", " ");
      inp.dispatchEvent(new Event("change", { bubbles: true }));
    };
    txt.addEventListener("change", apply);
    txt.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); apply(); } });
  });
}
function closeModal() { $("#modalBackdrop").hidden = true; $("#modalBody").innerHTML = ""; }
$("#modalClose").addEventListener("click", closeModal);
$("#modalBackdrop").addEventListener("click", (e) => { if (e.target.id === "modalBackdrop") closeModal(); });

function rosterHTML(session) {
  const { confirmed, waitlist } = roster(session);
  const row = (s, i) => {
    const mine = state.user && (s.uid === state.user.uid || s.uid.startsWith(state.user.uid + "-g"));
    const priv = privateOf(s.id);
    const adminBits = isAdmin() && priv ? `
      <div class="sub">聯絡：${esc(priv.contact || "—")}${priv.note ? `・備註：${esc(priv.note)}` : ""}</div>
      <div class="checks">
        <label><input type="checkbox" data-toggle="paid" data-id="${s.id}" ${priv.paid ? "checked" : ""}> 已繳費（${feeOf(session, s.gender)} 元）</label>
        <label><input type="checkbox" data-toggle="attended" data-id="${s.id}" ${priv.attended ? "checked" : ""}> 已到場</label>
        <label><input type="checkbox" data-toggle="noShow" data-id="${s.id}" ${priv.noShow ? "checked" : ""}> 放鳥</label>
        ${priv.payLast5 ? `<span class="tag">末五碼 ${esc(priv.payLast5)}</span>` : ""}
      </div>` : "";
    const actions = [];
    if (mine || isAdmin()) actions.push(`<button class="btn btn-small" data-act="edit-signup" data-id="${s.id}">編輯</button>`);
    if (mine) actions.push(`<button class="btn btn-small" data-act="pay-report" data-id="${s.id}">💳 回報繳費</button>`);
    if (mine) actions.push(`<button class="btn btn-small btn-danger" data-act="cancel-mine" data-id="${s.id}">取消我的報名</button>`);
    else if (isAdmin()) actions.push(`<button class="btn btn-small btn-danger" data-act="cancel-admin" data-id="${s.id}">移除</button>`);
    return `<li class="${mine ? "mine" : ""}">
      <span class="row-actions">${actions.join("")}</span>
      ${esc(s.name)} <span class="tag ${s.gender === "female" ? "f" : "m"}">${s.gender === "female" ? "女" : "男"}</span>${isAdmin() && (priv?.level || s.level) ? ` <span class="tag">${esc(priv?.level || s.level)}</span>` : ""}
      ${mine ? `<span class="tag">我</span>` : ""}${isAdmin() && noShowCount(s.name) >= 2 ? `<span class="tag" style="background:#fee2e2">⚠️ 放鳥${noShowCount(s.name)}次</span>` : ""}${isAdmin() && promotedMap()[s.id] && Date.now() - promotedMap()[s.id] > 2*3600*1000 ? `<span class="tag" style="background:#fef3c7">⏰ 遞補逾2小時未確認</span>` : ""}${adminBits}
    </li>`;
  };
  const feeStats = (() => {
    if (!isAdmin()) return "";
    let due = 0, got = 0; const unpaid = [];
    confirmed.forEach((s) => { const f = feeOf(session, s.gender); due += f;
      if (privateOf(s.id)?.paid) got += f; else unpaid.push(s.name); });
    return `<p class="muted">💰 應收 ${due} 元・已收 ${got} 元・未收 ${due - got} 元
      ${unpaid.length ? `<button class="btn btn-small" id="copyUnpaidBtn" type="button">複製未繳名單</button>` : ""}
      <button class="btn btn-small" id="reconcileBtn" type="button">✅ 一鍵核對末五碼</button></p>`;
  })();
  return `<div class="roster">
    <p class="muted">${fmtDate(session.date)} ${session.startTime}–${session.endTime}・${esc(session.location)}・${netLabel(session.netType)}</p>
    ${feeStats}
    <h4>正式名單（${confirmed.length}／${session.capacity}）</h4>
    ${confirmed.length ? `<ol>${confirmed.map(row).join("")}</ol>` : `<p class="muted">尚無人報名</p>`}
    ${isAdmin() && state.hiddenSignups.some((h) => h.sessionId === session.id) ? `<h4>🙈 私下報名（公開不顯示）</h4><ol>${state.hiddenSignups.filter((h) => h.sessionId === session.id).map((h) => `<li>${esc(h.name)} <span class="tag ${h.gender === "female" ? "f" : "m"}">${h.gender === "female" ? "女" : "男"}</span>${h.level ? ` <span class="tag">${esc(h.level)}</span>` : ""}</li>`).join("")}</ol>` : ""}
    <h4>候補名單（${waitlist.length}）</h4>
    ${waitlist.length ? `<ol>${waitlist.map(row).join("")}</ol>` : `<p class="muted">目前沒有候補</p>`}
  </div>`;
}
function showRoster(session) {
  openModal("報名名單", rosterHTML(session));
  $("#copyUnpaidBtn")?.addEventListener("click", async () => {
    const { confirmed } = roster(session);
    const names = confirmed.filter((s) => !privateOf(s.id)?.paid).map((s) => s.name);
    await navigator.clipboard.writeText(
      `🏐 ${fmtDate(session.date)} ${netLabel(session.netType)} 尚未繳費：${names.join("、")}，請記得繳費喔，謝謝！`);
    toast("未繳名單已複製");
  });
  $("#reconcileBtn")?.addEventListener("click", async () => {
    const { confirmed } = roster(session);
    const targets = confirmed.filter((s) => { const p = privateOf(s.id); return p && !p.paid && p.payLast5; });
    if (!targets.length) { toast("沒有已回報末五碼的未繳者"); return; }
    if (!confirm(`將 ${targets.length} 位已回報末五碼者標記已繳費？`)) return;
    for (const s of targets) await opTogglePrivate(s.id, "paid", true);
    toast(`已核對 ${targets.length} 位`); showRoster(session);
  });
  $("#modalBody").querySelectorAll("[data-toggle]").forEach((cb) =>
    cb.addEventListener("change", async () => {
      try { await opTogglePrivate(cb.dataset.id, cb.dataset.toggle, cb.checked); }
      catch (e) { toast("更新失敗：" + e.message); cb.checked = !cb.checked; }
    }));
  $("#modalBody").querySelectorAll("[data-act]").forEach((b) =>
    b.addEventListener("click", () => handleAction(b.dataset.act, b.dataset.id, session)));
}


/* ---------- 新報名 email 提醒（Apps Script） ---------- */
function notifyAdminByEmail(session, data, seq, uidOverride = null) {
  const endpoint = window.NOTIFY_ENDPOINT;
  if (!endpoint || DEMO) return;
  const payload = {
    signupId: `${session.id}_${uidOverride || state.user.uid}`,
    name: data.name,
    contact: data.contact,
    sessionText: `${fmtDate(session.date)} ${session.startTime}–${session.endTime} ${netLabel(session.netType)}`,
    statusText: seq <= session.capacity ? `正式名單（第 ${seq} 位）` : `候補（第 ${seq - session.capacity} 位）`,
  };
  // fire-and-forget：提醒失敗不影響報名結果
  fetch(endpoint, { method: "POST", mode: "no-cors",
    headers: { "Content-Type": "text/plain" }, body: JSON.stringify(payload) }).catch(() => {});
  // 報名確認信（登入信箱者才寄得到）
  const fee = data.gender === "female" ? session.feeFemale : session.feeMale;
  fetch(endpoint, { method: "POST", mode: "no-cors",
    headers: { "Content-Type": "text/plain" },
    body: JSON.stringify({ type: "confirm", signupId: payload.signupId,
      sessionText: payload.sessionText, statusText: payload.statusText, fee,
      location: session.location }) }).catch(() => {});
}

/* 季費／會內賽確認信＋管理員通知（Apps Script 查證後寄，失敗不影響報名） */
function postNotify(payload) {
  const endpoint = window.NOTIFY_ENDPOINT;
  if (!endpoint || DEMO) return;
  fetch(endpoint, { method: "POST", mode: "no-cors",
    headers: { "Content-Type": "text/plain" }, body: JSON.stringify(payload) }).catch(() => {});
}
function notifySeasonSignup(term, data, seq) {
  postNotify({ type: "season-confirm", signupId: `${term.id}_${state.user.uid}`,
    termId: term.id, contact: data.contact,
    statusText: seq <= term.capacity ? `正式名單（第 ${seq} 位）` : `候補（第 ${seq - term.capacity} 位）` });
}
function notifyTourneySignup(t, data, seq) {
  postNotify({ type: "tourney-confirm", signupId: `${t.id}_${state.user.uid}`,
    tournamentId: t.id, contact: data.contact,
    statusText: seq <= t.capacity ? `正式名單（第 ${seq} 位）` : `候補（第 ${seq - t.capacity} 位）` });
}

/* 臨打取消／編輯通知管理員（本次只做臨打；季費 opSeasonCancel/opSeasonUpdate、
   會內賽 opTourneyCancel/opTourneyUpdate 是獨立函式，不會連帶寄信）。
   postNotify 已擋 DEMO 與未設定 endpoint；管理員自己操作在 opCancel/opUpdateSignup 就不呼叫。
   聯絡方式／備註只回報「已變更」，不把內容放進通知 payload。 */
function signupChanges(signup, priv, data) {
  const changes = [];
  const genderText = (g) => (g === "female" ? "女" : "男");
  if (signup.name !== data.name)
    changes.push({ field: "name", from: signup.name, to: data.name,
      text: `姓名：${signup.name} → ${data.name}` });
  if (signup.gender !== data.gender)
    changes.push({ field: "gender", from: signup.gender, to: data.gender,
      text: `性別：${genderText(signup.gender)} → ${genderText(data.gender)}` });
  const oldLevel = priv?.level || signup.level || "中階";
  const newLevel = data.level || "中階";
  if (oldLevel !== newLevel)
    changes.push({ field: "level", from: oldLevel, to: newLevel,
      text: `程度：${oldLevel} → ${newLevel}` });
  if (priv && (priv.contact || "") !== (data.contact || ""))
    changes.push({ field: "contact", text: "聯絡方式已變更" });
  if (priv && (priv.note || "") !== (data.note || ""))
    changes.push({ field: "note", text: "備註已變更" });
  return changes;
}
function notifyCancelAdmin(signup, statusText, promoted) {
  postNotify({ type: "cancel-notify", sessionId: signup.sessionId,
    signupId: signup.id, uid: signup.uid, name: signup.name, gender: signup.gender,
    statusText: statusText || "",
    promotedSignupId: promoted?.id || "", promotedName: promoted?.name || "" });
}
function notifyEditAdmin(signup, data, changes) {
  postNotify({ type: "edit-notify", sessionId: signup.sessionId,
    signupId: signup.id, uid: signup.uid, name: data.name, gender: data.gender,
    changes, changeSummary: changes.map((c) => c.text).join("；") });
}

function signupForm(session, existing = null, manual = false) {
  const priv = existing ? privateOf(existing.id) : null;
  const { confirmed } = roster(session);
  const full = !existing && confirmed.length >= session.capacity;
  openModal(existing ? "編輯報名" : manual ? "手動加人" : "我要報名", `
  <p class="muted">${fmtDate(session.date)} ${session.startTime}–${session.endTime}・${esc(session.location)}・${netLabel(session.netType)}・費用 ${feeText(session)}
  ${full ? `<br><strong>目前額滿，送出後會排入候補。</strong>` : ""}</p>
  ${!existing && !manual ? verifyBlockHtml() : ""}
  <form id="signupForm">
    <div class="field"><label>姓名（公開名單顯示）</label>
      <input type="text" name="name" required maxlength="30" value="${esc(existing?.name || "")}" placeholder="例：小明"></div>
    <div class="field"><label>性別（決定費用）</label>
      <div class="radio-row">
        <label><input type="radio" name="gender" value="female" ${existing?.gender === "female" ? "checked" : ""}>女（${session.feeFemale} 元）</label>
        <label><input type="radio" name="gender" value="male" ${!existing || existing.gender === "male" ? "checked" : ""}>男（${session.feeMale} 元）</label>
      </div></div>
    <div class="field"><label>程度（分隊參考，不公開）</label>
      <div class="radio-row">
        ${["初學","中階","進階"].map((l) => `<label><input type="radio" name="level" value="${l}" ${(priv?.level || existing?.level || "中階") === l ? "checked" : ""}>${l}</label>`).join("")}
      </div></div>
    <div class="field"><label>聯絡方式（只有管理者看得到）</label>
      <input type="text" name="contact" required maxlength="60" value="${esc(priv?.contact || "")}" placeholder="LINE ID 或手機"></div>
    ${!existing && !manual ? `<div class="field"><label>同行朋友（幫朋友一起報名，選填）</label>
      <div id="companions"></div>
      <button type="button" class="btn btn-small" id="addCompanion">＋ 加一位朋友</button></div>` : ""}
    <div class="field"><label>備註（選填）</label>
      <input type="text" name="note" maxlength="200" value="${esc(priv?.note || "")}" placeholder="例：晚到 10 分鐘"></div>
    <div class="form-actions">
      <button type="button" class="btn" data-close>取消</button>
      <button type="submit" class="btn btn-primary">${existing ? "儲存" : "送出報名"}</button>
    </div>
  </form>`);
  $("#modalBody [data-close]").addEventListener("click", closeModal);
  let companionCount = 0;
  $("#addCompanion")?.addEventListener("click", () => {
    if (companionCount >= 5) { toast("最多幫 5 位朋友報名"); return; }
    companionCount++;
    const n = companionCount;
    const div = document.createElement("div");
    div.className = "companion-row";
    div.style.cssText = "display:flex;gap:6px;margin:6px 0;flex-wrap:wrap";
    div.innerHTML = `<input type="text" name="compName${n}" maxlength="30" placeholder="朋友姓名" style="flex:2;min-width:100px">
      <select name="compGender${n}"><option value="female">女</option><option value="male">男</option></select>
      <select name="compLevel${n}">${["初學","中階","進階"].map((l) => `<option ${l === "中階" ? "selected" : ""}>${l}</option>`).join("")}</select>`;
    $("#companions").appendChild(div);
  });
  bindVerifyBlock();
  $("#signupForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const data = { name: fd.get("name").trim(), gender: fd.get("gender"), level: fd.get("level") || "中階", contact: fd.get("contact").trim(), note: fd.get("note").trim() };
    const btn = e.target.querySelector("[type=submit]"); btn.disabled = true;
    try {
      if (existing) { await opUpdateSignup(existing, data); toast("已更新報名資料"); }
      else {
        const seq = await opSignup(session, data, manual ? "manual-" + Math.random().toString(36).slice(2, 10) : null);
        if (!manual) notifyAdminByEmail(session, data, seq);
        let compDone = 0;
        if (!manual) {
          for (let n = 1; n <= 5; n++) {
            const cname = (fd.get("compName" + n) || "").trim();
            if (!cname) continue;
            const cdata = { name: cname, gender: fd.get("compGender" + n), level: fd.get("compLevel" + n),
              contact: data.contact, note: `由 ${data.name} 代報` };
            try {
              const cseq = await opSignup(session, cdata, state.user.uid + "-g" + n);
              notifyAdminByEmail(session, cdata, cseq, state.user.uid + "-g" + n);
              compDone++;
            } catch (err) { toast(`${cname} 報名失敗：${err.message}`); }
          }
        }
        toast((seq <= session.capacity ? "報名成功，正式名單見！" : "已排入候補，有人取消會自動遞補") +
          (compDone ? `（含同行 ${compDone} 人）` : ""));
      }
      closeModal(); render();
    } catch (err) { toast(err.message || "送出失敗，請再試一次"); btn.disabled = false; }
  });
}

function sessionForm(existing = null) {
  const d = existing || { date: nextSaturday(), startTime: "12:10", endTime: "15:10", location: "羅東高中體育館", netType: "female", capacity: 18, feeMale: 150, feeFemale: 120, formatDesc: "18人3隊循環賽或15人制分組（現場抽籤分組）", note: "", status: "open", deadlineISO: new Date(nextSaturday() + "T09:00:00").toISOString() };
  const deadlineLocal = new Date(new Date(d.deadlineISO).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  const startLocal = d.startISO
    ? new Date(new Date(d.startISO).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : "";
  openModal(existing ? "編輯場次" : "新增場次", `
  <form id="sessionForm">
    <div class="grid2">
      <div class="field"><label>日期</label><input type="date" name="date" required value="${d.date}"></div>
      <div class="field"><label>網別</label><select name="netType">
        ${Object.entries(NET_LABEL).map(([v, l]) => `<option value="${v}" ${d.netType === v ? "selected" : ""}>${l}</option>`).join("")}
      </select></div>
      <div class="field"><label>開始時間</label><input type="time" name="startTime" required value="${d.startTime}"></div>
      <div class="field"><label>結束時間</label><input type="time" name="endTime" required value="${d.endTime}"></div>
    </div>
    <div class="field"><label>場地範本</label><select id="venuePreset">
      <option value="">自訂地點</option>
      <option value="羅東高中體育館">羅東高中體育館</option>
      <option value="羅東運動公園">羅東運動公園</option>
      <option value="宜蘭運動公園體育館">宜蘭運動公園體育館</option>
    </select></div>
    <div class="field"><label>地點</label><input type="text" name="location" required maxlength="60" value="${esc(d.location)}"></div>
    <div class="grid2">
      <div class="field"><label>名額（0＝全候補）</label><input type="number" name="capacity" required min="0" max="100" value="${d.capacity}"></div>
      <div class="field"><label>狀態</label><select name="status">
        <option value="draft" ${d.status === "draft" ? "selected" : ""}>尚未開放（預建）</option>
        <option value="open" ${d.status === "open" ? "selected" : ""}>開放報名</option>
        <option value="closed" ${d.status === "closed" ? "selected" : ""}>關閉報名</option>
      </select></div>
      <div class="field"><label>費用（男）</label><input type="number" name="feeMale" required min="0" value="${d.feeMale}"></div>
      <div class="field"><label>費用（女）</label><input type="number" name="feeFemale" required min="0" value="${d.feeFemale}"></div>
    </div>
    <div class="field"><label><input type="checkbox" name="seasonDeduct" ${d.seasonDeduct === false ? "" : "checked"}> 季費出席自動扣缺額（取消勾選＝名額完全手動設定）</label></div>
    <div class="field"><label>報名開始（選填，空白＝立即開放）</label><input type="datetime-local" name="signupStart" value="${startLocal}"></div>
    <div class="field"><label>報名截止</label><input type="datetime-local" name="deadline" required value="${deadlineLocal}"></div>
    <div class="field"><label>賽制說明</label><input type="text" name="formatDesc" maxlength="120" value="${esc(d.formatDesc)}"></div>
    <div class="field"><label>備註</label><textarea name="note" maxlength="300">${esc(d.note)}</textarea></div>
    <div class="form-actions">
      <button type="button" class="btn" data-close>取消</button>
      <button type="submit" class="btn btn-primary">儲存場次</button>
    </div>
  </form>`);
  $("#modalBody [data-close]").addEventListener("click", closeModal);
  $("#venuePreset").addEventListener("change", (e) => {
    if (e.target.value) $("#sessionForm [name=location]").value = e.target.value;
  });
  $("#sessionForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const data = {
      title: "", date: fd.get("date"), startTime: fd.get("startTime"), endTime: fd.get("endTime"),
      location: fd.get("location").trim(), netType: fd.get("netType"),
      capacity: Number(fd.get("capacity")), feeMale: Number(fd.get("feeMale")), feeFemale: Number(fd.get("feeFemale")),
      formatDesc: fd.get("formatDesc").trim(), note: fd.get("note").trim(), status: fd.get("status"),
      startISO: fd.get("signupStart") ? new Date(fd.get("signupStart")).toISOString() : null,
      deadlineISO: new Date(fd.get("deadline")).toISOString(),
      seasonDeduct: fd.get("seasonDeduct") === "on",
    };
    if (data.endTime <= data.startTime) { toast("結束時間要晚於開始時間"); return; }
    if (data.startISO && data.startISO >= data.deadlineISO) { toast("報名開始要早於報名截止"); return; }
    const btn = e.target.querySelector("[type=submit]"); btn.disabled = true;
    try { await opSaveSession(data, existing?.id || null); toast("場次已儲存"); closeModal(); render(); }
    catch (err) { toast("儲存失敗：" + err.message); btn.disabled = false; }
  });
}

function exportCSV(session) {
  const { confirmed, waitlist } = roster(session);
  const rows = [["狀態", "順序", "姓名", "性別", "費用", "聯絡方式", "備註", "已繳費", "已到場"]];
  const push = (s, i, st) => {
    const p = privateOf(s.id) || {};
    rows.push([st, i + 1, s.name, s.gender === "female" ? "女" : "男", feeOf(session, s.gender), p.contact || "", p.note || "", p.paid ? "是" : "", p.attended ? "是" : ""]);
  };
  confirmed.forEach((s, i) => push(s, i, "正式"));
  waitlist.forEach((s, i) => push(s, i, "候補"));
  const csv = "\ufeff" + rows.map((r) => r.map((c) => {
    let v = String(c);
    if (/^[=+\-@\t\r]/.test(v)) v = "'" + v;
    return `"${v.replace(/"/g, '""')}"`;
  }).join(",")).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  a.download = `臨打名單-${session.date}-${netLabel(session.netType)}.csv`;
  a.click(); URL.revokeObjectURL(a.href);
}
function crc32(bytes) {
  let table = crc32.table;
  if (!table) {
    table = crc32.table = [];
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const b of bytes) crc = table[(crc ^ b) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function zipStore(files) {
  const enc = new TextEncoder();
  const chunks = [], central = [];
  let offset = 0;
  for (const [name, text] of files) {
    const nameBytes = enc.encode(name);
    const data = enc.encode(text);
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, nameBytes.length, true);
    chunks.push(new Uint8Array(local.buffer), nameBytes, data);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true);
    cen.setUint16(4, 20, true); cen.setUint16(6, 20, true);
    cen.setUint16(8, 0x0800, true);
    cen.setUint32(16, crc, true);
    cen.setUint32(20, data.length, true);
    cen.setUint32(24, data.length, true);
    cen.setUint16(28, nameBytes.length, true);
    cen.setUint32(42, offset, true);
    central.push(new Uint8Array(cen.buffer), nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const cenSize = central.reduce((a, c) => a + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, cenSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...chunks, ...central, new Uint8Array(end.buffer)],
    { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
}
/* ---------- 季費出席勾選（簽到表／分隊共用） ---------- */
// attendance: { [memberName]: {status:"present"|"leave"|"sub", subName, subGender, subLevel} }
// 名冊分女網／男網兩份；出席/分隊勾選紀錄 key 帶網別（"female:場次id"），兩網互不污染。
// 舊紀錄 key 只有場次 id，讀取時 fallback 相容，寫入一律用新 key。
const seasonRecordKey = (session) => `${session.netType}:${session.id}`;
function localAttendance(session) {
  try {
    return JSON.parse(localStorage.getItem("ldvc-attendance-" + seasonRecordKey(session)) || "null")
      || JSON.parse(localStorage.getItem("ldvc-attendance-" + session.id) || "null");
  } catch { return null; }
}
async function loadAttendance(session) {
  let att = localAttendance(session);
  if (!DEMO && fb && isAdmin()) {
    try {
      const { F, db } = fb;
      const snap = await F.getDoc(F.doc(db, "season_members", "roster"));
      if (snap.exists()) {
        const d = snap.data();
        applySeasonMembersCloud(d);
        const cloudAtt = d.attendance && (d.attendance[seasonRecordKey(session)] || d.attendance[session.id]);
        if (cloudAtt) att = cloudAtt;
      }
    } catch { /* 雲端讀不到就用本機 */ }
  }
  return att || {};
}
function saveAttendance(session, att) {
  const members = seasonMembers(session.netType);
  const present = members.filter((m) => (att[m.name]?.status || "present") !== "leave").length;
  session.seasonCount = present;
  if (!DEMO && fb && isAdmin()) {
    const { F, db } = fb;
    F.updateDoc(F.doc(db, "sessions", session.id), { seasonCount: present, updatedAt: F.serverTimestamp() }).catch(() => {});
  }
  localStorage.setItem("ldvc-attendance-" + seasonRecordKey(session), JSON.stringify(att));
  if (!DEMO && fb && isAdmin()) {
    const { F, db } = fb;
    F.setDoc(F.doc(db, "season_members", "roster"),
      { attendance: { [seasonRecordKey(session)]: att }, updatedAt: F.serverTimestamp() }, { merge: true })
      .catch(() => toast("出席勾選雲端同步失敗，已存本機"));
  }
}
async function openSigninSheet(session) {
  const att = await loadAttendance(session);
  const members = seasonMembers(session.netType);
  const { confirmed, waitlist } = roster(session);
  const statusOf = (m) => att[m.name]?.status || "present";
  openModal("匯出簽到表：季費出席勾選", `
    <p class="muted">${fmtDate(session.date)} ${session.startTime}–${session.endTime}・${netLabel(session.netType)}。
    依 LINE 統計逐人選出席／請假／代打；請假者備註欄跨欄標「假」，代打顯示「原會員 代打者代」。
    勾選會依場次保存，重匯出不用重勾。臨打正式 ${confirmed.length} 人、候補 ${waitlist.length} 人接在季費名冊後。</p>
    <p class="muted">季費名冊：${netLabel(session.netType)}（${members.length} 人）</p>
    ${members.length ? members.map((m, i) => `
    <div class="season-admin-row attend-row">
      <strong>${esc(m.name)}（${m.gender === "female" ? "女" : "男"}・${esc(m.level || "中階")}）</strong>
      <span style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
        <select data-att-status="${i}">
          <option value="present" ${statusOf(m) === "present" ? "selected" : ""}>出席</option>
          <option value="leave" ${statusOf(m) === "leave" ? "selected" : ""}>請假</option>
          <option value="sub" ${statusOf(m) === "sub" ? "selected" : ""}>代打</option>
        </select>
        <input type="text" data-att-sub="${i}" maxlength="30" placeholder="代打者姓名"
          value="${esc(att[m.name]?.subName || "")}" style="flex:1;min-width:110px" ${statusOf(m) === "sub" ? "" : "hidden"}>
        <select data-att-subgender="${i}" ${statusOf(m) === "sub" ? "" : "hidden"}>
          <option value="female" ${(att[m.name]?.subGender || m.gender) === "female" ? "selected" : ""}>女</option>
          <option value="male" ${(att[m.name]?.subGender || m.gender) === "male" ? "selected" : ""}>男</option>
        </select>
        <select data-att-sublevel="${i}" ${statusOf(m) === "sub" ? "" : "hidden"}>
          ${["初學","中階","進階"].map((l) => `<option ${(att[m.name]?.subLevel || m.level || "中階") === l ? "selected" : ""}>${l}</option>`).join("")}
        </select>
      </span>
    </div>`).join("") : `<p class="muted">尚無${netLabel(session.netType)}季費名冊（先在分隊工具或季費頁管理介面匯入，或季費報名截止後一鍵匯入），簽到表只列臨打名單。</p>`}
    <div class="form-actions">
      <button type="button" class="btn" data-close>取消</button>
      <button type="button" class="btn btn-primary" id="signinExportBtn">🖊️ 匯出簽到表 .docx</button>
    </div>`);
  const collect = () => {
    const out = {};
    members.forEach((m, i) => {
      const status = $(`[data-att-status="${i}"]`).value;
      out[m.name] = { status,
        subName: $(`[data-att-sub="${i}"]`).value.trim(),
        subGender: $(`[data-att-subgender="${i}"]`).value,
        subLevel: $(`[data-att-sublevel="${i}"]`).value };
    });
    return out;
  };
  members.forEach((m, i) => {
    $(`[data-att-status="${i}"]`).addEventListener("change", (e) => {
      const show = e.target.value === "sub";
      $(`[data-att-sub="${i}"]`).hidden = !show;
      $(`[data-att-subgender="${i}"]`).hidden = !show;
      $(`[data-att-sublevel="${i}"]`).hidden = !show;
      saveAttendance(session, collect());
    });
    [`[data-att-sub="${i}"]`, `[data-att-subgender="${i}"]`, `[data-att-sublevel="${i}"]`].forEach((sel) =>
      $(sel).addEventListener("change", () => saveAttendance(session, collect())));
  });
  $("#modalBody [data-close]").addEventListener("click", closeModal);
  $("#signinExportBtn").addEventListener("click", () => {
    const out = collect();
    const missing = members.find((m) => out[m.name].status === "sub" && !out[m.name].subName);
    if (missing) { toast(`${missing.name} 選了代打，請填代打者姓名`); return; }
    saveAttendance(session, out);
    exportSigninSheet(session, out);
    toast("簽到表已匯出");
  });
}
function exportSigninSheet(session, attendance = {}) {
  const { confirmed, waitlist } = roster(session);
  const members = seasonMembers(session.netType);
  const seasonRows = members.map((m) => {
    const a = attendance[m.name] || { status: "present" };
    if (a.status === "leave") return { name: m.name, gender: m.gender, note: "假" };
    if (a.status === "sub" && a.subName)
      return { name: `${m.name} ${a.subName}代`, gender: a.subGender || m.gender, note: "" };
    return { name: m.name, gender: m.gender, note: "" };
  });
  const seasonNames = new Set(members.map((m) => m.name));
  const dropinRows = [...confirmed.map((x) => ({ ...x, wait: false })),
                      ...waitlist.map((x) => ({ ...x, wait: true }))]
    .filter((x) => !seasonNames.has(x.name))
    .map((x) => ({ name: x.name + (x.wait ? "（候補）" : ""), gender: x.gender, note: "" }));
  const list = [...seasonRows, ...dropinRows];
  const totalRows = Math.max(30, list.length);
  const [y, m, d] = session.date.split("-").map(Number);
  const weekday = "日一二三四五六"[new Date(y, m - 1, d).getDay()];
  const place = session.location.includes("羅東高中")
    ? `${session.location}(宜蘭縣羅東鎮公正路324號)` : session.location;
  const xe = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const run = (text, size, bold) =>
    `<w:r><w:rPr><w:rFonts w:ascii="DFKai-SB" w:eastAsia="標楷體" w:hAnsi="DFKai-SB"/><w:sz w:val="${size}"/>${bold ? "<w:b/>" : ""}</w:rPr><w:t xml:space="preserve">${xe(text)}</w:t></w:r>`;
  const para = (text, size, opts = {}) =>
    `<w:p><w:pPr>${opts.center ? '<w:jc w:val="center"/>' : ""}<w:spacing w:after="40"/></w:pPr>${run(text, size, opts.bold)}</w:p>`;
  const cell = (text, width, opts = {}) =>
    `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${opts.span ? `<w:gridSpan w:val="${opts.span}"/>` : ""}<w:vAlign w:val="center"/></w:tcPr>` +
    `<w:p><w:pPr>${opts.center ? '<w:jc w:val="center"/>' : ""}</w:pPr>${text ? run(text, 28, opts.bold) : ""}</w:p></w:tc>`;
  const widths = [450, 1900, 2250, 880, 880, 880, 880, 880];
  const tableXml = (from, to) => {
    let rows = `<w:tr>${cell("", widths[0], { center: true })}${cell("姓　　名", widths[1], { center: true })}${cell("簽　　名", widths[2], { center: true })}${cell("備　註", widths[3] * 5, { center: true, span: 5 })}</w:tr>`;
    for (let i = from; i < to; i++) {
      const s = list[i];
      const noteCells = s && s.note
        ? cell(s.note, widths[3] * 5, { center: true, span: 5 })
        : cell("", widths[3]).repeat(5);
      rows += `<w:tr><w:trPr><w:trHeight w:val="560" w:hRule="atLeast"/></w:trPr>` +
        cell(String(i + 1), widths[0], { center: true }) +
        cell(s ? s.name : "", widths[1], { bold: !!(s && s.gender === "female") }) +
        cell("", widths[2]) + noteCells + `</w:tr>`;
    }
    return `<w:tbl><w:tblPr><w:tblW w:w="9000" w:type="dxa"/><w:tblBorders>` +
      ["top", "left", "bottom", "right", "insideH", "insideV"]
        .map((b) => `<w:${b} w:val="single" w:sz="8" w:space="0" w:color="000000"/>`).join("") +
      `</w:tblBorders></w:tblPr><w:tblGrid>${widths.map((w) => `<w:gridCol w:w="${w}"/>`).join("")}</w:tblGrid>${rows}</w:tbl>`;
  };
  // 第一頁 14 列、第二頁 16 列（共 30 列）；名單更長時每頁再加 16 列，不截斷。
  const pages = [];
  let from = 0, pageSize = 14;
  while (from < totalRows) {
    const to = Math.min(from + pageSize, totalRows);
    pages.push(tableXml(from, to));
    from = to; pageSize = 16;
  }
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>` +
    para("羅東鎮體育會排球委員會", 52, { center: true }) +
    para(`${y}基層排球推廣計畫`, 52, { center: true }) +
    para(`日　　期：${y}年　${m}月 ${d}日（星期${weekday}）${session.netType === "female" ? "A" : "B"}`, 28) +
    para(`地　　點：${place}`, 28) +
    para("簽到表：", 28) +
    pages.join(`<w:p><w:r><w:br w:type="page"/></w:r></w:p>`) +
    `<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="720" w:right="720" w:bottom="360" w:left="720"/></w:sectPr>` +
    `</w:body></w:document>`;
  const blob = zipStore([
    ["[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`],
    ["_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`],
    ["word/document.xml", documentXml],
  ]);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `簽到表-${session.date}-${session.netType === "female" ? "A" : "B"}.docx`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  return blob;
}
async function handleAction(act, id, sessionCtx = null) {
  const session = sessionCtx || state.sessions.find((s) => s.id === id);
  try {
    if (act === "signup") signupForm(session);
    else if (act === "manual") signupForm(session, null, true);
    else if (act === "roster") showRoster(session);
    else if (act === "edit-session") sessionForm(session);
    else if (act === "toggle-open") {
      const willOpen = session.status !== "open";
      const next = session.status === "open" ? "closed" : "open";
      await opSaveSession(sessionData(session, { status: next }), session.id);
      toast(next === "open" ? "已開放報名" : "已關閉報名");
      if (willOpen && window.NOTIFY_ENDPOINT) {
        fetch(window.NOTIFY_ENDPOINT, { method: "POST", mode: "no-cors",
          headers: { "Content-Type": "text/plain" },
          body: JSON.stringify({ type: "open-notify", sessionId: session.id }) }).catch(() => {});
      }
      render();
    }
    else if (act === "export") exportCSV(session);
    else if (act === "signin-sheet") await openSigninSheet(session);
    else if (act === "ai-announce") aiAnnounce(session);
    else if (act === "teams") openTeams(session);
    else if (act === "hidden") openHidden(session);
    else if (act === "vacancy") await copyVacancyText(session);
    else if (act === "announce-img") downloadAnnouncementImage(session);
    else if (act === "share-line") {
      const { confirmed } = roster(session);
      const remaining = Math.max(0, session.capacity - confirmed.length);
      const text = `🏐 排球臨打 ${fmtDate(session.date)} ${session.startTime}–${session.endTime} ${netLabel(session.netType)} @${session.location} 缺額${remaining}名，報名：${location.origin}${location.pathname}`;
      const isMobile = /Android|iPhone|iPad/i.test(navigator.userAgent);
      if (isMobile && navigator.share) {
        navigator.share({ title: "羅東排委會季租活動", text }).catch(() => {});
      } else {
        window.open("https://line.me/R/share?text=" + encodeURIComponent(text), "_blank");
      }
    }
    else if (act === "pay-report") openPayReport(id);
    else if (act === "ics") downloadICS(session);
    else if (act === "announce") {
      const text = announcement(session);
      openModal("LINE 公告文", `<div class="announce-box" id="announcePreview">${esc(text)}</div>
        ${linkOptionsHTML("ann")}
        <div class="form-actions"><button class="btn" data-close>關閉</button>
        <button class="btn btn-teal" id="copyAnnounce">複製公告</button></div>`);
      const refreshAnn = () => { $("#announcePreview").textContent = appendLinks(text, "ann"); };
      $("#annFb").addEventListener("change", refreshAnn);
      $("#annLine").addEventListener("change", refreshAnn);
      refreshAnn();
      $("#modalBody [data-close]").addEventListener("click", closeModal);
      $("#copyAnnounce").addEventListener("click", async () => {
        try { await navigator.clipboard.writeText(appendLinks(text, "ann")); toast("公告已複製，貼到 LINE 即可"); }
        catch (e) { toast("複製失敗，請長按選取文字複製"); }
      });
    }
    else if (act === "delete-session") {
      if (confirm(`確定刪除 ${fmtDate(session.date)} ${netLabel(session.netType)} 這場與全部名單？此動作無法復原。`)) {
        await opDeleteSession(session); toast("場次已刪除"); render();
      }
    }
    else if (act === "edit-signup") {
      const s = state.publicSignups.find((x) => x.id === id);
      signupForm(state.sessions.find((x) => x.id === s.sessionId), s);
    }
    else if (act === "cancel-mine" || act === "cancel-admin") {
      const s = state.publicSignups.find((x) => x.id === id);
      if (confirm(act === "cancel-mine" ? "確定取消你的報名？" : `確定移除 ${s.name} 的報名？`)) {
        await opCancel(s); toast("已取消報名，候補將自動遞補"); closeModal(); render();
      }
    }
  } catch (e) { toast(e.message || "操作失敗"); }
}
$("#sessionList").addEventListener("click", (e) => {
  const b = e.target.closest("[data-act]");
  if (b) handleAction(b.dataset.act, b.dataset.id);
});
$("#newSessionBtn").addEventListener("click", () => sessionForm());
$("#newTermBtn")?.addEventListener("click", () => termForm());
$("#newTournamentBtn")?.addEventListener("click", () => tournamentForm());
$("#batchSessionBtn")?.addEventListener("click", () => batchSessionForm());
$("#aiAnalyzeBtn")?.addEventListener("click", () => aiAnalyze());
$("#aiChatBtn")?.addEventListener("click", () => aiChatModal());
$("#resetDemoBtn")?.addEventListener("click", () => {
  localStorage.removeItem(DEMO_KEY);
  const data = DemoStore.load();
  Object.assign(state, data); render(); toast("示範資料已重置");
});
function authErrorText(e) {
  const map = {
    "auth/invalid-credential": "信箱或密碼不正確",
    "auth/user-not-found": "這個信箱尚未註冊，請先註冊",
    "auth/wrong-password": "密碼不正確",
    "auth/email-already-in-use": "這個信箱已註冊，請直接登入",
    "auth/weak-password": "密碼至少需要 6 個字元",
    "auth/invalid-email": "信箱格式不正確",
    "auth/operation-not-allowed": "此登入方式尚未在 Firebase 主控台啟用",
    "auth/popup-closed-by-user": "登入視窗已關閉",
    "auth/account-exists-with-different-credential": "這個信箱已用其他方式註冊，請改用原本的登入方式",
    "auth/too-many-requests": "操作太頻繁，請稍後再試",
  };
  return map[e.code] || e.message;
}
function loginModal() {
  openModal("登入", `
  <p class="muted">登入後報名會綁定你的信箱，換手機或電腦也能查看、編輯、取消自己的報名。管理員請用管理者 Gmail 登入。</p>
  <button class="btn btn-teal" id="googleLoginBtn" type="button" style="width:100%">使用 Google 登入</button>
  <form id="emailLoginForm" style="margin-top:16px">
    <div class="field"><label>信箱</label><input type="text" name="email" required autocomplete="email" placeholder="you@example.com"></div>
    <div class="field"><label>密碼</label><input type="password" name="password" required autocomplete="current-password" placeholder="至少 6 個字元"
      style="width:100%;border:1px solid #f3d7e0;border-radius:14px;padding:10px 12px;font-size:15px;font-family:inherit"></div>
    <div class="form-actions" style="justify-content:space-between">
      <button type="button" class="btn btn-small" id="resetPwBtn">忘記密碼</button>
      <span>
        <button type="button" class="btn" id="registerBtn">註冊</button>
        <button type="submit" class="btn btn-primary">信箱登入</button>
      </span>
    </div>
  </form>`);
  const { A } = fb;
  $("#googleLoginBtn").addEventListener("click", async () => {
    try {
      const cred = await A.signInWithPopup(fb.auth, new A.GoogleAuthProvider());
      toast(ADMIN_EMAILS.includes(cred.user.email || "") ? "已進入管理模式" : "登入成功");
      closeModal();
    } catch (e) { toast("登入失敗：" + authErrorText(e)); }
  });
  const creds = () => {
    const fd = new FormData($("#emailLoginForm"));
    return { email: fd.get("email").trim(), password: fd.get("password") };
  };
  $("#emailLoginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const { email, password } = creds();
    try {
      const cred = await A.signInWithEmailAndPassword(fb.auth, email, password);
      toast(cred.user.emailVerified ? "登入成功"
        : "登入成功，但信箱尚未驗證：請點驗證信裡的連結（只有第一次註冊需要，之後登入就能直接報名），驗證後請重新整理頁面");
      closeModal();
    }
    catch (err) { toast("登入失敗：" + authErrorText(err)); }
  });
  $("#registerBtn").addEventListener("click", async () => {
    const { email, password } = creds();
    if (!email || !password) { toast("請先填信箱和密碼"); return; }
    try {
      const cred = await A.createUserWithEmailAndPassword(fb.auth, email, password);
      try {
        await A.sendEmailVerification(cred.user);
        toast("註冊成功！📧 " + VERIFY_MSG + "；驗證後請重新整理頁面");
      } catch (ve) {
        toast("註冊成功，但驗證信寄送失敗（" + authErrorText(ve) + "），請點頁首「📧 信箱未驗證・重寄驗證信」再寄一次");
      }
      closeModal();
    }
    catch (err) { toast("註冊失敗：" + authErrorText(err)); }
  });
  $("#resetPwBtn").addEventListener("click", async () => {
    const { email } = creds();
    if (!email) { toast("請先填信箱"); return; }
    try { await A.sendPasswordResetEmail(fb.auth, email); toast("重設密碼信已寄出，請收信"); }
    catch (err) { toast("寄送失敗：" + authErrorText(err)); }
  });
}
function renderMySignups() {
  const box = $("#mySignups");
  if (!box) return;
  if (!state.user) { box.hidden = true; return; }
  const mine = state.publicSignups.filter((s) => s.uid === state.user.uid || s.uid.startsWith(state.user.uid + "-g"));
  if (!mine.length) { box.hidden = true; return; }
  const rows = mine.map((s) => {
    const session = state.sessions.find((x) => x.id === s.sessionId);
    if (!session) return "";
    const { confirmed } = roster(session);
    const isConfirmed = confirmed.some((x) => x.id === s.id);
    return `<li>
      <span class="row-actions">
        <button class="btn btn-small" data-act="edit-signup" data-id="${s.id}">編輯</button>
        <button class="btn btn-small btn-danger" data-act="cancel-mine" data-id="${s.id}">取消報名</button>
      </span>
      ${fmtDate(session.date)} ${session.startTime}–${session.endTime}・${netLabel(session.netType)}・${esc(session.location)}
      <span class="tag">${isConfirmed ? "正式" : "候補"}</span>
      <div class="sub">${esc(s.name)}（${s.gender === "female" ? "女" : "男"}）・費用 ${feeOf(session, s.gender)} 元</div>
    </li>`;
  }).join("");
  box.hidden = false;
  box.innerHTML = `<h2 class="cal-title">我的報名</h2><div class="roster"><ol>${rows}</ol></div>
    ${state.user.isAnonymous ? `<p class="muted">你目前是匿名報名，只能用這台裝置管理；登入信箱後再報名，換裝置也能管理。</p>` : ""}`;
  box.querySelectorAll("[data-act]").forEach((b) =>
    b.addEventListener("click", () => handleAction(b.dataset.act, b.dataset.id)));
}



/* ---------- 公告欄（行事曆上方） ---------- */
async function opSaveAnnouncement(data, existingId = null) {
  if (DEMO) {
    if (existingId) Object.assign(state.announcements.find((a) => a.id === existingId), data);
    else state.announcements.unshift({ id: "demo-ann-" + Date.now(), createdAtISO: new Date().toISOString(), ...data });
    demoPersist(); renderAnnouncements(); return;
  }
  const { F, db } = fb;
  if (existingId) await F.updateDoc(F.doc(db, "announcements", existingId),
    { ...data, updatedAt: F.serverTimestamp() });
  else await F.addDoc(F.collection(db, "announcements"),
    { ...data, createdAt: F.serverTimestamp(), updatedAt: F.serverTimestamp(), createdBy: state.user.email });
}
async function opDeleteAnnouncement(ann) {
  if (DEMO) {
    state.announcements = state.announcements.filter((a) => a.id !== ann.id);
    demoPersist(); renderAnnouncements(); return;
  }
  const { F, db } = fb;
  await F.deleteDoc(F.doc(db, "announcements", ann.id));
}
function announcementForm(existing = null) {
  openModal(existing ? "編輯公告" : "新增公告", `
  <form id="annForm">
    <div class="field"><label>標題</label>
      <input type="text" name="title" required maxlength="80" value="${esc(existing?.title || "")}" placeholder="例：本週場地異動通知"></div>
    <div class="field"><label>內容</label>
      <textarea name="body" required maxlength="1000" rows="5" placeholder="公告內容">${esc(existing?.body || "")}</textarea></div>
    <div class="form-actions">
      <button type="button" class="btn" data-close>取消</button>
      <button type="submit" class="btn btn-primary">${existing ? "儲存公告" : "發布公告"}</button>
    </div>
  </form>`);
  $("#modalBody [data-close]").addEventListener("click", closeModal);
  $("#annForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const data = { title: fd.get("title").trim(), body: fd.get("body").trim() };
    const btn = e.target.querySelector("[type=submit]"); btn.disabled = true;
    try { await opSaveAnnouncement(data, existing?.id || null); toast("公告已發布"); closeModal(); renderAnnouncements(); }
    catch (err) { toast("儲存失敗：" + err.message); btn.disabled = false; }
  });
}
function renderAnnouncements() {
  const box = $("#announcementBox");
  if (!box) return;
  const list = [...state.announcements]
    .sort((a, b) => String(b.createdAtISO).localeCompare(String(a.createdAtISO)));
  // 沒有公告時非管理員完全不顯示（不留空框）；管理員仍看得到管理區可新增第一則。
  if (!list.length && !isAdmin()) { box.hidden = true; box.innerHTML = ""; return; }
  box.hidden = false;
  box.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
      <h2>📢 公告欄</h2>
      ${isAdmin() ? `<button class="btn btn-primary" id="newAnnBtn" type="button">＋ 新增公告</button>` : ""}
    </div>
    ${list.length ? list.map((a) => `
    <article style="padding:10px 0;border-bottom:1px dashed #dbeafe">
      <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap">
        <strong>${esc(a.title)}</strong>
        <span class="muted">${fmtDateTime(a.createdAtISO)}</span>
      </div>
      <p style="white-space:pre-wrap;line-height:1.7;margin:6px 0">${esc(a.body)}</p>
      ${isAdmin() ? `<div class="session-actions">
        <button class="btn btn-small" data-ann-edit="${esc(a.id)}" type="button">✏️ 編輯</button>
        <button class="btn btn-small btn-danger" data-ann-delete="${esc(a.id)}" type="button">🗑️ 刪除</button>
      </div>` : ""}
    </article>`).join("") : `<p class="muted">目前沒有公告。按「＋ 新增公告」發布第一則，發布後所有人都看得到。</p>`}`;
  $("#newAnnBtn")?.addEventListener("click", () => announcementForm());
  box.querySelectorAll("[data-ann-edit]").forEach((b) => b.addEventListener("click", () =>
    announcementForm(state.announcements.find((a) => a.id === b.dataset.annEdit))));
  box.querySelectorAll("[data-ann-delete]").forEach((b) => b.addEventListener("click", async () => {
    const ann = state.announcements.find((a) => a.id === b.dataset.annDelete);
    if (!confirm(`確定刪除公告「${ann.title}」？`)) return;
    try { await opDeleteAnnouncement(ann); toast("公告已刪除"); renderAnnouncements(); }
    catch (e) { toast("刪除失敗：" + e.message); }
  }));
}

/* ---------- 季費會員報名（每季招募） ---------- */
const normEmail = (e) => String(e || "").trim().toLowerCase();
function seasonSignupsOf(termId) {
  return state.seasonPublic.filter((x) => x.termId === termId).sort((a, b) => a.seq - b.seq);
}
function seasonRoster(term) {
  const all = seasonSignupsOf(term.id);
  return { confirmed: all.slice(0, term.capacity), waitlist: all.slice(term.capacity), all };
}
function termOpen(term) {
  const now = new Date();
  return term.status === "open" && new Date(term.startISO) <= now && new Date(term.deadlineISO) > now;
}
function mySeasonSignup(termId) {
  if (!state.user) return null;
  return state.seasonPublic.find((x) => x.termId === termId && x.uid === state.user.uid) || null;
}
function seasonPrivateOf(id) { return state.seasonPrivate.find((x) => x.id === id) || null; }
function canSeeSeasonTab() {
  if (isAdmin()) return true;
  if (DEMO) return localStorage.getItem("ldvc-season-tab-visible") !== "0";
  return state.seasonTabPublic === true;
}
function seasonTabIsPublic() {
  return DEMO ? localStorage.getItem("ldvc-season-tab-visible") !== "0" : state.seasonTabPublic !== false;
}
async function opToggleSeasonTab() {
  if (!isAdmin()) throw new Error("只有管理員可以切換季費頁籤可見性");
  const next = !seasonTabIsPublic();
  if (DEMO) {
    localStorage.setItem("ldvc-season-tab-visible", next ? "1" : "0");
    renderSeasonView();
    return next;
  }
  const { F, db } = fb;
  await F.setDoc(F.doc(db, "settings", "season_tab"),
    { visible: next, updatedAt: F.serverTimestamp(), updatedBy: state.user.email }, { merge: true });
  state.seasonTabPublic = next;
  renderSeasonView();
  return next;
}
function canSeeDropinTab() {
  if (isAdmin()) return true;
  if (DEMO) return localStorage.getItem("ldvc-dropin-tab-visible") !== "0";
  return state.dropinTabPublic === true;
}
function dropinTabIsPublic() {
  return DEMO ? localStorage.getItem("ldvc-dropin-tab-visible") !== "0" : state.dropinTabPublic !== false;
}
async function opToggleDropinTab() {
  if (!isAdmin()) throw new Error("只有管理員可以切換臨打頁籤可見性");
  const next = !dropinTabIsPublic();
  if (DEMO) {
    localStorage.setItem("ldvc-dropin-tab-visible", next ? "1" : "0");
    renderSeasonView();
    return next;
  }
  const { F, db } = fb;
  await F.setDoc(F.doc(db, "settings", "dropin_tab"),
    { visible: next, updatedAt: F.serverTimestamp(), updatedBy: state.user.email }, { merge: true });
  state.dropinTabPublic = next;
  renderSeasonView();
  return next;
}
async function opSeasonSignup(term, { name, gender, level, contact, note }, manualUid = null) {
  if (!canSeeSeasonTab()) throw new Error("季費會員報名目前未開放");
  assertEmailVerifiedForSignup();
  const uid = manualUid || state.user.uid;
  const id = `${term.id}_${uid}`;
  if (DEMO) {
    if (state.seasonPublic.some((x) => x.id === id)) throw new Error("你已經報名這一季了");
    const seq = term.nextSeq; term.nextSeq += 1;
    state.seasonPublic.push({ id, termId: term.id, uid, name, gender, seq });
    state.seasonPrivate.push({ id, termId: term.id, uid, contact, note, level, paid: false, payLast5: "" });
    demoPersist(); renderSeasonView();
    return seq;
  }
  const { F, db } = fb;
  let seq = null;
  await F.runTransaction(db, async (tx) => {
    const tRef = F.doc(db, "season_terms", term.id);
    const pubRef = F.doc(db, "season_signups_public", id);
    const privRef = F.doc(db, "season_signups_private", id);
    const [tSnap, pubSnap] = await Promise.all([tx.get(tRef), tx.get(pubRef)]);
    if (!tSnap.exists()) throw new Error("季別不存在");
    const t = tSnap.data();
    const now = new Date();
    if (t.status !== "open" || t.startTs.toDate() > now || t.deadlineTs.toDate() <= now)
      throw new Error("這一季尚未開放或已截止報名");
    if (pubSnap.exists()) throw new Error("你已經報名這一季了");
    seq = t.nextSeq;
    tx.set(pubRef, { termId: term.id, uid, name, gender, seq,
      createdAt: F.serverTimestamp(), updatedAt: F.serverTimestamp() });
    tx.set(privRef, { termId: term.id, uid, contact, note, level: level || "中階",
      email: (state.user && state.user.email) || "",
      createdAt: F.serverTimestamp(), updatedAt: F.serverTimestamp() });
    tx.update(tRef, { nextSeq: seq + 1 });
  });
  return seq;
}
async function opSeasonCancel(signup) {
  const term = state.seasonTerms.find((t) => t.id === signup.termId);
  let promoted = null;
  if (term) {
    const { confirmed, waitlist } = seasonRoster(term);
    if (confirmed.some((s) => s.id === signup.id) && waitlist.length) promoted = waitlist[0];
  }
  if (DEMO) {
    state.seasonPublic = state.seasonPublic.filter((x) => x.id !== signup.id);
    state.seasonPrivate = state.seasonPrivate.filter((x) => x.id !== signup.id);
    demoPersist(); renderSeasonView(); return;
  }
  const { F, db } = fb;
  const batch = F.writeBatch(db);
  batch.delete(F.doc(db, "season_signups_public", signup.id));
  batch.delete(F.doc(db, "season_signups_private", signup.id));
  await batch.commit();
  if (promoted) postNotify({ type: "season-promoted", signupId: promoted.id, termId: term.id });
}
async function opSeasonUpdate(signup, { name, gender, level, contact, note }) {
  if (DEMO) {
    Object.assign(signup, { name, gender });
    const p = seasonPrivateOf(signup.id); if (p) Object.assign(p, { contact, note, level });
    demoPersist(); renderSeasonView(); return;
  }
  const { F, db } = fb;
  const batch = F.writeBatch(db);
  batch.update(F.doc(db, "season_signups_public", signup.id),
    { name, gender, updatedAt: F.serverTimestamp() });
  batch.update(F.doc(db, "season_signups_private", signup.id),
    { contact, note, level: level || "中階", updatedAt: F.serverTimestamp() });
  await batch.commit();
}
async function opSaveTerm(data, existingId = null) {
  if (DEMO) {
    if (existingId) { const t = state.seasonTerms.find((x) => x.id === existingId);
      Object.assign(t, data); delete t.fee; }
    else state.seasonTerms.unshift({ id: "demo-term-" + Date.now(), nextSeq: 1, ...data });
    demoPersist(); renderSeasonView(); return;
  }
  const { F, db } = fb;
  const payload = { ...data,
    startTs: F.Timestamp.fromDate(new Date(data.startISO)),
    deadlineTs: F.Timestamp.fromDate(new Date(data.deadlineISO)),
    updatedAt: F.serverTimestamp() };
  delete payload.startISO; delete payload.deadlineISO; delete payload.fee;
  // 舊季別文件若還有單一 fee 欄位，編輯時一併刪除，否則新 rules 欄位白名單會擋下更新。
  if (existingId) await F.updateDoc(F.doc(db, "season_terms", existingId),
    { ...payload, fee: F.deleteField() });
  else await F.addDoc(F.collection(db, "season_terms"),
    { ...payload, nextSeq: 1, createdAt: F.serverTimestamp(), createdBy: state.user.email });
}
async function opDeleteTerm(term) {
  if (DEMO) {
    state.seasonTerms = state.seasonTerms.filter((t) => t.id !== term.id);
    state.seasonPublic = state.seasonPublic.filter((x) => x.termId !== term.id);
    state.seasonPrivate = state.seasonPrivate.filter((x) => x.termId !== term.id);
    demoPersist(); renderSeasonView(); return;
  }
  const { F, db } = fb;
  const batch = F.writeBatch(db);
  seasonSignupsOf(term.id).forEach((x) => {
    batch.delete(F.doc(db, "season_signups_public", x.id));
    batch.delete(F.doc(db, "season_signups_private", x.id));
  });
  batch.delete(F.doc(db, "season_terms", term.id));
  await batch.commit();
}
function importTermToRoster(term) {
  const { confirmed } = seasonRoster(term);
  if (!confirmed.length) { toast("這一季尚無正式名單可匯入"); return; }
  if (term.netType !== "female" && term.netType !== "male") {
    toast("這一季尚未設定網別，請先編輯季別選女網／男網再匯入"); return;
  }
  if (!confirm(`把「${term.title}」正式名單 ${confirmed.length} 人匯入${netLabel(term.netType)}季費名冊？\n同名成員會更新性別／程度，新成員會新增。`)) return;
  const list = seasonMembers(term.netType);
  const { added, updated } = mergeMembersOrdered(list,
    confirmed.map((x) => ({ name: x.name, gender: x.gender, level: seasonPrivateOf(x.id)?.level || x.level || "中階" })));
  saveSeasonMembers(term.netType, list);
  toast(`已匯入${netLabel(term.netType)}季費名冊：新增 ${added} 人、更新 ${updated} 人（該名冊共 ${list.length} 人）`);
  renderSeasonView();
}
function tabKnownClosed(which) {
  if (isAdmin()) return false;
  if (DEMO) return which === "season" ? !canSeeSeasonTab()
    : which === "tournament" ? !canSeeTournamentTab() : !canSeeDropinTab();
  return which === "season" ? state.seasonTabPublic === false
    : which === "tournament" ? state.tournamentTabPublic === false
    : state.dropinTabPublic === false;
}
function resolveView(view) {
  const order = ["dropin", "season", "tournament"];
  if (order.includes(view) && tabKnownClosed(view)) {
    const fallback = order.find((v) => v !== view && !tabKnownClosed(v));
    return fallback || "none";
  }
  return view;
}
function setView(view) {
  state.view = resolveView(["season", "tournament"].includes(view) ? view : "dropin");
  const hash = state.view === "season" ? "#season" : state.view === "tournament" ? "#tournament" : "#dropin";
  if (location.hash !== hash) history.replaceState(null, "", hash);
  renderSeasonView();
}
function fmtDateTime(iso) {
  const d = new Date(iso);
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
function seasonTermCard(term) {
  const { confirmed, waitlist } = seasonRoster(term);
  const open = termOpen(term);
  const remaining = Math.max(term.capacity - confirmed.length, 0);
  const pct = Math.min(100, Math.round((confirmed.length / Math.max(term.capacity, 1)) * 100));
  const mine = mySeasonSignup(term.id);
  const mineWait = mine ? confirmed.every((x) => x.id !== mine.id) : false;
  const statusBadge = term.status === "draft" ? `<span class="badge badge-draft">尚未開放</span>`
    : open ? (remaining === 0 ? `<span class="badge badge-full">額滿候補中</span>` : `<span class="badge badge-open">報名中</span>`)
    : `<span class="badge badge-closed">${new Date(term.startISO) > new Date() ? "尚未開始" : "已截止"}</span>`;
  const row = (x, wait) => {
    const priv = seasonPrivateOf(x.id);
    const isMine = state.user && x.uid === state.user.uid;
    return `<li class="${isMine ? "mine" : ""}">
      <span class="row-actions">
        ${isMine || isAdmin() ? `<button class="btn btn-small" data-term-edit-signup="${esc(x.id)}" type="button">編輯</button>` : ""}
        ${isMine ? `<button class="btn btn-small" data-term-pay="${esc(x.id)}" type="button">💳 回報繳費</button>` : ""}
        ${isMine ? `<button class="btn btn-small btn-danger" data-term-cancel="${esc(x.id)}" type="button">取消我的報名</button>`
          : isAdmin() ? `<button class="btn btn-small btn-danger" data-term-remove="${esc(x.id)}" type="button">移除</button>` : ""}
      </span>
      ${esc(x.name)} <span class="tag ${x.gender === "female" ? "f" : "m"}">${x.gender === "female" ? "女" : "男"}</span>${isAdmin() && priv?.level ? ` <span class="tag">${esc(priv.level)}</span>` : ""}
      ${isAdmin() && priv ? `<div class="sub">聯絡：${esc(priv.contact || "—")}${priv.note ? `・備註：${esc(priv.note)}` : ""}</div>
      <div class="checks"><label><input type="checkbox" data-term-paid="${esc(x.id)}" ${priv.paid ? "checked" : ""}> 已繳費（會員價 ${feeOf(normalizeTerm(term), x.gender)} 元）</label>
      ${priv.payLast5 ? `<span class="tag">末五碼 ${esc(priv.payLast5)}</span>` : ""}</div>` : ""}
    </li>`;
  };
  return `<article class="card session-card" id="season-term-${term.id}">
    <div class="session-head">
      <span class="session-date">👥 ${esc(term.title)}</span>
      <span class="badge badge-${term.netType || "closed"}">${termNetText(term)}</span>
      ${statusBadge}
      ${mine ? `<span class="tag">你已報名${mineWait ? "（候補）" : ""}</span>` : ""}
    </div>
    <div class="session-meta">
      網別：${termNetText(term)}<br>
      活動：${esc(term.scheduleDesc || "—")}<br>
      ${termActivityDates(term).length ? `🏐 活動日期（共 ${termActivityDates(term).length} 次）：${esc(termActivityDatesText(term))}<br>` : ""}
      地點：${esc(term.location)}<br>
      季費：${termFeeText(term)}<br>
      報名期間：${fmtDateTime(term.startISO)} ～ ${fmtDateTime(term.deadlineISO)}
    </div>
    <div class="progress ${remaining === 0 ? "full" : ""}"><div style="width:${pct}%"></div></div>
    <div class="count-line">正式 ${confirmed.length}／${term.capacity} 人
      ${remaining > 0 ? `・缺額 ${remaining} 名` : `・<span class="wait">候補 ${waitlist.length} 名</span>`}</div>
    <div class="session-actions">
      ${open && !mine ? `<button class="btn btn-primary" data-term-signup="${term.id}" type="button">👥 我要報名這一季</button>` : ""}
      <button class="btn" data-term-roster="${term.id}" type="button">📋 查看名單</button>
      <a class="btn" href="${termCalUrl(term)}" target="_blank" rel="noopener">📅 加入 Google 行事曆</a>
      <button class="btn" data-term-ics="${term.id}" type="button">⬇️ 下載 ICS</button>
      <button class="btn" data-term-share="${term.id}" type="button">💬 分享到 LINE</button>
      ${isAdmin() ? `<button class="btn" data-term-vacancy="${term.id}" type="button">📢 複製催報文</button>` : ""}
      ${isAdmin() ? `
        <button class="btn" data-term-import="${term.id}" type="button">⬇️ 匯入季費名冊</button>
        <button class="btn" data-term-manual="${term.id}" type="button">➕ 手動加人</button>
        <button class="btn" data-term-edit="${term.id}" type="button">✏️ 編輯季別</button>
        <button class="btn" data-term-copy="${term.id}" type="button">📋 複製季別</button>
        <button class="btn" data-term-announce="${term.id}" type="button">📢 複製公告文</button>
        <button class="btn btn-teal" data-term-ai-announce="${term.id}" type="button">✨ AI 公告</button>
        <button class="btn btn-danger" data-term-delete="${term.id}" type="button">🗑️ 刪除季別</button>` : ""}
    </div>
    <div class="roster">
      <h4>正式名單（${confirmed.length}／${term.capacity}）</h4>
      ${confirmed.length ? `<ol>${confirmed.map((x) => row(x, false)).join("")}</ol>` : `<p class="muted">尚無人報名</p>`}
    <h4>候補名單（${waitlist.length}）</h4>
      ${waitlist.length ? `<ol>${waitlist.map((x) => row(x, true)).join("")}</ol>` : `<p class="muted">目前沒有候補</p>`}
    </div>
  </article>`;
}
function seasonSignupForm(term, existing = null, manual = false) {
  const priv = existing ? seasonPrivateOf(existing.id) : null;
  const { confirmed } = seasonRoster(term);
  const full = !existing && confirmed.length >= term.capacity;
  openModal(existing ? "編輯季費報名" : manual ? "手動加人（季費）" : "季費會員報名", `
  <p class="muted">${esc(term.title)}・${termNetText(term)}・${esc(term.scheduleDesc || "")}・${esc(term.location)}・季費 ${termFeeText(term)}
  ${full ? `<br><strong>目前額滿，送出後會排入候補。</strong>` : ""}</p>
  ${!existing && !manual ? verifyBlockHtml() : ""}
  <form id="seasonSignupForm">
    <div class="field"><label>姓名（公開名單顯示）</label>
      <input type="text" name="name" required maxlength="30" value="${esc(existing?.name || "")}" placeholder="例：小明"></div>
    <div class="field"><label>性別</label>
      <div class="radio-row">
        <label><input type="radio" name="gender" value="female" ${existing?.gender === "female" ? "checked" : ""}>女（會員 ${normalizeTerm(term).feeFemale}／非會員 ${normalizeTerm(term).feeFemaleNonMember ?? normalizeTerm(term).feeFemale} 元）</label>
        <label><input type="radio" name="gender" value="male" ${!existing || existing.gender === "male" ? "checked" : ""}>男（會員 ${normalizeTerm(term).feeMale}／非會員 ${normalizeTerm(term).feeMaleNonMember ?? normalizeTerm(term).feeMale} 元）</label>
      </div></div>
    <div class="field"><label>程度（分隊參考，不公開）</label>
      <div class="radio-row">
        ${["初學","中階","進階"].map((l) => `<label><input type="radio" name="level" value="${l}" ${(priv?.level || existing?.level || "中階") === l ? "checked" : ""}>${l}</label>`).join("")}
      </div></div>
    <div class="field"><label>聯絡方式（只有管理者看得到）</label>
      <input type="text" name="contact" required maxlength="60" value="${esc(priv?.contact || "")}" placeholder="LINE ID 或手機"></div>
    <div class="field"><label>備註（選填）</label>
      <input type="text" name="note" maxlength="200" value="${esc(priv?.note || "")}"></div>
    <div class="form-actions">
      <button type="button" class="btn" data-close>取消</button>
      <button type="submit" class="btn btn-primary">${existing ? "儲存" : "送出報名"}</button>
    </div>
  </form>`);
  $("#modalBody [data-close]").addEventListener("click", closeModal);
  bindVerifyBlock();
  $("#seasonSignupForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const data = { name: fd.get("name").trim(), gender: fd.get("gender"),
      level: fd.get("level") || "中階", contact: fd.get("contact").trim(), note: fd.get("note").trim() };
    const btn = e.target.querySelector("[type=submit]"); btn.disabled = true;
    try {
      if (existing) { await opSeasonUpdate(existing, data); toast("已更新季費報名資料"); }
      else {
        const seq = await opSeasonSignup(term, data,
          manual ? "manual-" + Math.random().toString(36).slice(2, 10) : null);
        if (!manual) notifySeasonSignup(term, data, seq);
        toast(seq <= term.capacity ? "季費報名成功，正式名單見！" : "已排入候補，有人取消會自動遞補");
      }
      closeModal(); renderSeasonView();
    } catch (err) { toast(err.message || "送出失敗，請再試一次"); btn.disabled = false; }
  });
}
function termForm(existing = null, isCopy = false) {
  const now = new Date();
  const d = normalizeTerm(existing || { title: `${now.getFullYear()} 年第 1 季`, netType: "female", capacity: 18, feeFemale: 3000, feeMale: 3000,
    location: "羅東高中體育館", scheduleDesc: "每週六 12:10–15:10", status: "draft",
    startISO: now.toISOString(), deadlineISO: new Date(now.getTime() + 14 * 86400000).toISOString() });
  const local = (iso) => new Date(new Date(iso).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  const selectedDates = new Set(termActivityDates(d));
  let datesView = new Date(); datesView.setDate(1);
  const firstActivityDate = [...selectedDates].sort()[0];
  if (firstActivityDate) { datesView = new Date(firstActivityDate + "T00:00:00"); datesView.setDate(1); }
  openModal(isCopy ? "複製季別" : existing?.id ? "編輯季別" : "新增季別", `
  <form id="termForm">
    <div class="field"><label>季別名稱</label>
      <input type="text" name="title" required maxlength="60" value="${esc(d.title)}" placeholder="例：2026 年第 1 季"></div>
    <div class="grid2">
      <div class="field"><label>名額（0＝全候補）</label><input type="number" name="capacity" required min="0" max="100" value="${d.capacity}"></div>
      <div class="field"><label>網別</label><select name="netType" required>
        ${Object.entries(NET_LABEL).map(([v, l]) => `<option value="${v}" ${(d.netType || "female") === v ? "selected" : ""}>${l}</option>`).join("")}
      </select></div>
      <div class="field"><label>女生季費・排委會會員價（元）</label><input type="number" name="feeFemale" required min="0" max="100000" value="${d.feeFemale}"></div>
      <div class="field"><label>男生季費・排委會會員價（元）</label><input type="number" name="feeMale" required min="0" max="100000" value="${d.feeMale}"></div>
      <div class="field"><label>女生季費・非會員價（元）</label><input type="number" name="feeFemaleNonMember" min="0" max="100000" value="${d.feeFemaleNonMember ?? d.feeFemale}"></div>
      <div class="field"><label>男生季費・非會員價（元）</label><input type="number" name="feeMaleNonMember" min="0" max="100000" value="${d.feeMaleNonMember ?? d.feeMale}"></div>
      <div class="field"><label>臨打單次費用・女（元）</label><input type="number" name="dropinFeeFemale" min="0" max="10000" value="${d.dropinFeeFemale ?? (d.netType === "male" ? 150 : 120)}"></div>
      <div class="field"><label>臨打單次費用・男（元）</label><input type="number" name="dropinFeeMale" min="0" max="10000" value="${d.dropinFeeMale ?? 150}"></div>
      <div class="field"><label>狀態</label><select name="status">
        <option value="draft" ${d.status === "draft" ? "selected" : ""}>尚未開放（預建）</option>
        <option value="open" ${d.status === "open" ? "selected" : ""}>開放報名</option>
        <option value="closed" ${d.status === "closed" ? "selected" : ""}>關閉報名</option>
      </select></div>
      <div class="field"><label>地點</label><input type="text" name="location" required maxlength="60" value="${esc(d.location)}"></div>
      <div class="field"><label>報名開始</label><input type="datetime-local" name="start" required value="${local(d.startISO)}"></div>
    <div class="field"><label>報名截止</label><input type="datetime-local" name="deadline" required value="${local(d.deadlineISO)}"></div>
    </div>
    <div class="field"><label>活動時間說明</label>
      <input type="text" name="scheduleDesc" maxlength="120" value="${esc(d.scheduleDesc || "")}" placeholder="例：每週六 12:10–15:10，共 12 週"></div>
    <div class="field"><label>🏐 活動日期（行事曆勾選，可跨月）</label>
      <div id="termDatesCal"></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin:6px 0">
        <button type="button" class="btn" id="termDatesSat">快速選本月週六</button>
        <button type="button" class="btn" id="termDatesClear">清除選擇</button>
      </div></div>
    <div class="form-actions">
      <button type="button" class="btn" data-close>取消</button>
      <button type="submit" class="btn btn-primary">儲存季別</button>
    </div>
  </form>`);
  const p2 = (n) => String(n).padStart(2, "0");
  const renderDatesCal = () => {
    const y = datesView.getFullYear(), m = datesView.getMonth();
    const first = new Date(y, m, 1).getDay();
    const days = new Date(y, m + 1, 0).getDate();
    const today = `${new Date().getFullYear()}-${p2(new Date().getMonth() + 1)}-${p2(new Date().getDate())}`;
    let cells = "";
    for (let i = 0; i < first; i++) cells += "<span></span>";
    for (let day = 1; day <= days; day++) {
      const ds = `${y}-${p2(m + 1)}-${p2(day)}`;
      const sel = selectedDates.has(ds);
      cells += `<button type="button" data-term-date="${ds}" style="padding:8px 0;border-radius:10px;border:1px solid #dbeafe;cursor:pointer;${sel ? "background:#2563eb;color:#fff;font-weight:700" : "background:#fff"}${ds < today ? ";opacity:.35" : ""}">${day}</button>`;
    }
    $("#termDatesCal").innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;margin:6px 0">
      <button type="button" class="btn" id="termDatesPrev">‹ 上月</button>
      <strong>${y} 年 ${m + 1} 月</strong>
      <button type="button" class="btn" id="termDatesNext">下月 ›</button></div>
      <div style="display:grid;grid-template-columns:repeat(7,1fr);gap:4px;text-align:center">
      ${"日一二三四五六".split("").map((w) => `<span class="muted">${w}</span>`).join("")}${cells}</div>
      <p class="muted">已選 ${selectedDates.size} 天${selectedDates.size ? "：" + [...selectedDates].sort().map((s) => `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}`).join("、") : "，點日期勾選"}</p>`;
    $("#termDatesPrev").addEventListener("click", () => { datesView.setMonth(datesView.getMonth() - 1); renderDatesCal(); });
    $("#termDatesNext").addEventListener("click", () => { datesView.setMonth(datesView.getMonth() + 1); renderDatesCal(); });
    document.querySelectorAll("#termDatesCal [data-term-date]").forEach((b) => b.addEventListener("click", () => {
      selectedDates.has(b.dataset.termDate) ? selectedDates.delete(b.dataset.termDate) : selectedDates.add(b.dataset.termDate);
      renderDatesCal();
    }));
  };
  renderDatesCal();
  $("#termDatesSat").addEventListener("click", () => {
    const y = datesView.getFullYear(), m = datesView.getMonth();
    for (let day = 1; day <= new Date(y, m + 1, 0).getDate(); day++)
      if (new Date(y, m, day).getDay() === 6) selectedDates.add(`${y}-${p2(m + 1)}-${p2(day)}`);
    renderDatesCal();
  });
  $("#termDatesClear").addEventListener("click", () => { selectedDates.clear(); renderDatesCal(); });
  $("#modalBody [data-close]").addEventListener("click", closeModal);
  $("#termForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const data = { title: fd.get("title").trim(), netType: fd.get("netType"), capacity: Number(fd.get("capacity")),
      feeFemale: Number(fd.get("feeFemale")), feeMale: Number(fd.get("feeMale")), feeFemaleNonMember: Number(fd.get("feeFemaleNonMember") || fd.get("feeFemale")), feeMaleNonMember: Number(fd.get("feeMaleNonMember") || fd.get("feeMale")), dropinFeeFemale: Number(fd.get("dropinFeeFemale") ?? 120), dropinFeeMale: Number(fd.get("dropinFeeMale") ?? 150),
      status: fd.get("status"), location: fd.get("location").trim(),
      scheduleDesc: fd.get("scheduleDesc").trim(),
      activityDates: [...selectedDates].sort(),
      startISO: new Date(fd.get("start")).toISOString(),
      deadlineISO: new Date(fd.get("deadline")).toISOString() };
    if (data.deadlineISO <= data.startISO) { toast("報名截止要晚於開始"); return; }
    if (data.activityDates.length > 60) { toast("活動日期最多選 60 天"); return; }
    const btn = e.target.querySelector("[type=submit]"); btn.disabled = true;
    try { await opSaveTerm(data, isCopy ? null : existing?.id || null); toast(isCopy ? "季別已複製" : "季別已儲存"); closeModal(); renderSeasonView(); }
    catch (err) { toast("儲存失敗：" + err.message); btn.disabled = false; }
  });
}
function renderTabSwitchAdmin() {
  const box = $("#tabSwitchAdmin");
  if (!box) return;
  if (!isAdmin()) { box.hidden = true; box.innerHTML = ""; return; }
  const row = (label, isPublic, id, previewId) => `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin:6px 0">
      <span>${label}：<strong>${isPublic ? "公開（所有人看得到）" : "關閉（只有管理員看得到）"}</strong></span>
      <span style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn" id="${previewId}" type="button">👁️ 預覽此頁</button>
        <button class="btn ${isPublic ? "btn-danger" : "btn-primary"}" id="${id}" type="button">${isPublic ? "🔒 關閉（僅管理員可見）" : "🔓 開啟（公開）"}</button>
      </span>
    </div>`;
  box.hidden = false;
  box.innerHTML = `<h2>管理員：頁籤開關</h2>
    ${row("🏐 臨打報名頁籤", dropinTabIsPublic(), "dropinTabToggle", "dropinTabPreview")}
    ${row("👥 季費會員報名頁籤", seasonTabIsPublic(), "seasonTabToggle", "seasonTabPreview")}
    ${row("🏆 會內賽報名頁籤", tournamentTabIsPublic(), "tournamentTabToggle", "tournamentTabPreview")}
    <p class="muted">上方頁籤列常駐顯示；被關閉的頁籤只有管理員看得到（註明僅管理員可見），管理員可用「預覽此頁」查看。開關狀態存在雲端，所有裝置一致。${DEMO ? "示範模式只存這台裝置。" : ""}</p>`;
  $("#dropinTabPreview")?.addEventListener("click", () => setView("dropin"));
  $("#seasonTabPreview")?.addEventListener("click", () => setView("season"));
  $("#tournamentTabPreview")?.addEventListener("click", () => setView("tournament"));
  const bind = (id, op, name) => $("#" + id)?.addEventListener("click", async (e) => {
    e.currentTarget.disabled = true;
    try {
      const nowPublic = await op();
      toast(nowPublic ? `${name}頁籤已開啟，所有人看得到` : `${name}頁籤已關閉，只有管理員看得到`);
    } catch (err) { toast("切換失敗：" + err.message); e.currentTarget.disabled = false; }
  });
  bind("dropinTabToggle", opToggleDropinTab, "臨打");
  bind("seasonTabToggle", opToggleSeasonTab, "季費");
  bind("tournamentTabToggle", opToggleTournamentTab, "會內賽");
}
function renderSeasonView() {
  const seasonView = $("#seasonView"), dropinView = $("#dropinView");
  if (!seasonView || !dropinView) return;
  renderTabSwitchAdmin();
  const canSee = canSeeSeasonTab();
  const canSeeDropin = canSeeDropinTab();
  const canSeeTourney = canSeeTournamentTab();
  const viewTabs = $("#viewTabs");
  if (viewTabs) viewTabs.hidden = !(canSee || canSeeDropin || canSeeTourney);
  const seasonTab = $("#seasonTab");
  if (seasonTab) {
    seasonTab.hidden = !canSee;
    seasonTab.textContent = "👥 季費會員報名" + (isAdmin() && !seasonTabIsPublic() ? "（僅管理員可見）" : "");
  }
  const dropinTab = $("#dropinTab");
  if (dropinTab) {
    dropinTab.hidden = !canSeeDropin;
    dropinTab.textContent = "🏐 臨打報名" + (isAdmin() && !dropinTabIsPublic() ? "（僅管理員可見）" : "");
  }
  const tournamentTab = $("#tournamentTab");
  if (tournamentTab) {
    tournamentTab.hidden = !canSeeTourney;
    tournamentTab.textContent = "🏆 會內賽報名" + (isAdmin() && !tournamentTabIsPublic() ? "（僅管理員可見）" : "");
  }
  const resolved = resolveView(["season", "tournament"].includes(state.view) ? state.view : "dropin");
  if (resolved !== state.view) {
    state.view = resolved;
    const hash = resolved === "season" ? "#season" : resolved === "tournament" ? "#tournament" : "#dropin";
    if (location.hash !== hash) history.replaceState(null, "", hash);
  }
  const isSeason = state.view === "season" && canSee;
  const isDropin = state.view === "dropin" && canSeeDropin;
  const isTourney = state.view === "tournament" && canSeeTourney;
  seasonView.hidden = !isSeason;
  dropinView.hidden = !isDropin;
  const tournamentView = $("#tournamentView");
  if (tournamentView) tournamentView.hidden = !isTourney;
  seasonTab?.classList.toggle("active", isSeason);
  dropinTab?.classList.toggle("active", isDropin);
  tournamentTab?.classList.toggle("active", isTourney);
  const noPage = $("#noPageView");
  if (noPage) {
    const loading = !isAdmin() && !DEMO &&
      ((state.view === "season" && state.seasonTabPublic === null) ||
       (state.view === "dropin" && state.dropinTabPublic === null) ||
       (state.view === "tournament" && state.tournamentTabPublic === null) ||
       (state.view === "none" && (state.seasonTabPublic === null || state.dropinTabPublic === null)));
    noPage.hidden = isSeason || isDropin || isTourney;
    if (!noPage.hidden)
      noPage.innerHTML = loading
        ? `<h2>載入中…</h2><p class="muted">正在確認報名頁面狀態。</p>`
        : `<h2>目前沒有開放的報名頁面</h2><p class="muted">報名頁面暫時關閉，請稍後再來，或聯絡管理員。</p>`;
  }
  if (isTourney) renderTournamentView();
  if (!isSeason) return;
  renderSeasonCalendar();

  const adminBox = $("#seasonAdmin");
  if (isAdmin()) {
    ensureSeasonMembersCloudLoaded();
    const rosterSection = (net) => {
      const members = seasonMembers(net);
      return `<h4 style="margin:12px 0 6px">${net === "female" ? "🏐" : "🏐"} ${netLabel(net)}名冊（${members.length} 人）</h4>
      <div class="season-roster">${members.length
        ? members.map((m) => `<span class="tag ${m.gender === "female" ? "f" : "m"}">${esc(m.name)}（${m.gender === "female" ? "女" : "男"}・${esc(m.level || "中階")}）</span>`).join("")
        : `<span class="muted">尚無名冊</span>`}</div>`;
    };
    adminBox.hidden = false;
    adminBox.innerHTML = `<h2>管理員：季費名冊（女網 ${seasonMembers("female").length} 人／男網 ${seasonMembers("male").length} 人）</h2>
      <p class="muted">名冊分女網／男網兩份，同一人可同時在兩份。季別報名截止後，按該季別的「⬇️ 匯入季費名冊」
      會依季別網別匯入對應名冊；匯出簽到表與分隊工具依場次網別自動帶對應名冊。
      也可按「管理季費會員」批次貼上名單匯入。</p>
      ${rosterSection("female")}${rosterSection("male")}
      <div style="margin-top:12px"><button class="btn btn-teal" id="seasonManageBtn" type="button">🛠️ 管理季費會員</button></div>`;
    $("#seasonManageBtn").addEventListener("click", () => openSeasonMemberManager("female"));
  } else {
    adminBox.hidden = true;
    adminBox.innerHTML = "";
  }
  const newTermBtn = $("#newTermBtn");
  if (newTermBtn) newTermBtn.hidden = !isAdmin();

  const terms = [...state.seasonTerms]
    .filter((t) => isAdmin() || t.status !== "draft")
    .sort((a, b) => (termOpen(b) - termOpen(a)) || String(b.deadlineISO).localeCompare(String(a.deadlineISO)));
  $("#seasonEmptyState").hidden = terms.length > 0;
  $("#seasonTermList").innerHTML = terms.map(seasonTermCard).join("");

  const termOf = (id) => state.seasonTerms.find((t) => t.id === id);
  const signupOf = (id) => state.seasonPublic.find((x) => x.id === id);
  const bindAll = (sel, fn) => $("#seasonTermList").querySelectorAll(sel).forEach((b) =>
    b.addEventListener("click", () => fn(b)));
  bindAll("[data-term-signup]", (b) => seasonSignupForm(termOf(b.dataset.termSignup)));
  bindAll("[data-term-manual]", (b) => seasonSignupForm(termOf(b.dataset.termManual), null, true));
  bindAll("[data-term-edit]", (b) => termForm(termOf(b.dataset.termEdit)));
  bindAll("[data-term-announce]", async (b) => {
    await navigator.clipboard.writeText(termAnnounceText(termOf(b.dataset.termAnnounce)));
    toast("公告文已複製");
  });
  bindAll("[data-term-ai-announce]", (b) => aiTermAnnounce(termOf(b.dataset.termAiAnnounce)));
  bindAll("[data-term-copy]", (b) => {
    const t = termOf(b.dataset.termCopy);
    termForm({ ...t, id: null, title: t.title + "（複本）", status: "draft" }, true);
  });
  bindAll("[data-term-import]", (b) => importTermToRoster(termOf(b.dataset.termImport)));
  bindAll("[data-term-delete]", async (b) => {
    const term = termOf(b.dataset.termDelete);
    if (!confirm(`確定刪除「${term.title}」與全部報名名單？此動作無法復原。`)) return;
    try { await opDeleteTerm(term); toast("季別已刪除"); renderSeasonView(); }
    catch (e) { toast("刪除失敗：" + e.message); }
  });
  bindAll("[data-term-edit-signup]", (b) => {
    const x = signupOf(b.dataset.termEditSignup);
    seasonSignupForm(termOf(x.termId), x);
  });
  const cancel = async (b, mine) => {
    const x = signupOf(b.dataset.termCancel || b.dataset.termRemove);
    if (!confirm(mine ? "確定取消你的季費報名？" : `確定移除 ${x.name} 的季費報名？`)) return;
    try { await opSeasonCancel(x); toast("已取消報名，候補將自動遞補"); renderSeasonView(); }
    catch (e) { toast("取消失敗：" + e.message); }
  };
  bindAll("[data-term-cancel]", (b) => cancel(b, true));
  bindAll("[data-term-remove]", (b) => cancel(b, false));
  bindAll("[data-term-roster]", (b) => showTermRoster(termOf(b.dataset.termRoster)));
  bindAll("[data-term-ics]", (b) => downloadTermICS(termOf(b.dataset.termIcs)));
  bindAll("[data-term-share]", (b) => shareLineText(termShareText(termOf(b.dataset.termShare))));
  bindAll("[data-term-vacancy]", async (b) => {
    await navigator.clipboard.writeText(termVacancyText(termOf(b.dataset.termVacancy)));
    toast("催報文已複製");
  });
  bindAll("[data-term-pay]", (b) => openPayReport(b.dataset.termPay, "season_signups_private"));
  $("#seasonTermList").querySelectorAll("[data-term-paid]").forEach((cb) =>
    cb.addEventListener("change", async () => {
      try { await opTogglePrivateGeneric("season_signups_private", cb.dataset.termPaid, "paid", cb.checked); }
      catch (e) { toast("更新失敗：" + e.message); cb.checked = !cb.checked; }
    }));
}

/* ---------- 季費名冊（女網／男網兩份） ---------- */
// 雲端 season_members/roster：membersFemale / membersMale 兩欄；本機 ldvc-season-members-female/male。
// 相容舊版單一名冊 members / ldvc-season-members：若只有舊欄位，兩份都先帶入舊名單（不遺失資料，
// 管理員再依網別刪掉不屬於該網的人）；任一新欄位存在時以新欄位為準，缺的那份視為空。
const seasonMembersKey = (net) => "ldvc-season-members-" + net;
function readLocalSeasonMembers(net) {
  try {
    const raw = localStorage.getItem(seasonMembersKey(net));
    if (raw !== null) return JSON.parse(raw) || [];
    const legacy = JSON.parse(localStorage.getItem("ldvc-season-members") || "[]");
    return Array.isArray(legacy) ? legacy : [];
  } catch { return []; }
}
// 預設排序：女生置頂（同性別維持原相對順序）。只在第一次載入新版、批次匯入、新增時套用；
// 管理員拖曳排定的順序存 explicit order（陣列順序本身），之後載入不重排。
function femalesFirst(list) {
  const arr = Array.isArray(list) ? list : [];
  return [...arr.filter((m) => m.gender === "female"), ...arr.filter((m) => m.gender !== "female")];
}
// 新成員插入位置：女生排在最後一位女生之後（女生區末），男生排最後。
function insertMemberOrdered(list, member) {
  if (member.gender === "female") {
    let idx = -1;
    list.forEach((m, i) => { if (m.gender === "female") idx = i; });
    list.splice(idx + 1, 0, member);
  } else list.push(member);
  return list;
}
// 匯入合併：同名更新性別/程度（位置不動，保留手動順序），新人依女生置頂插入。
function mergeMembersOrdered(list, incoming) {
  let added = 0, updated = 0;
  (incoming || []).forEach((x) => {
    const exist = list.find((m) => m.name === x.name);
    if (exist) { exist.gender = x.gender; exist.level = x.level || exist.level || "中階"; updated++; }
    else { insertMemberOrdered(list, { name: x.name, gender: x.gender, level: x.level || "中階" }); added++; }
  });
  return { added, updated };
}
function reorderMembers(list, from, to) {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list;
  const [moved] = list.splice(from, 1);
  list.splice(to, 0, moved);
  return list;
}
let seasonOrderMigrated = false;
function seasonMembers(net) {
  net = net === "male" ? "male" : "female";
  if (!seasonOrderMigrated) {
    seasonOrderMigrated = true;
    // 既有名冊第一次載入新版：本機先套用一次女生置頂（只寫本機，不覆寫雲端；
    // 雲端那份由 applySeasonMembersCloud 依 orderFemaleFirst 旗標處理一次）。
    if (!localStorage.getItem("ldvc-season-females-first-v55")) {
      localStorage.setItem("ldvc-season-females-first-v55", "1");
      ["female", "male"].forEach((n) => {
        const list = readLocalSeasonMembers(n);
        if (list.length) localStorage.setItem(seasonMembersKey(n), JSON.stringify(femalesFirst(list)));
      });
    }
  }
  return readLocalSeasonMembers(net);
}
function applySeasonMembersCloud(d) {
  if (!d) return;
  let female = null, male = null;
  if (Array.isArray(d.membersFemale) || Array.isArray(d.membersMale)) {
    female = d.membersFemale || []; male = d.membersMale || [];
  } else if (Array.isArray(d.members)) {
    female = d.members; male = d.members;
  } else return;
  if (d.orderFemaleFirst !== true) {
    // 既有名冊第一次載入新版：女生置頂一次並存回雲端＋旗標，之後（含手動拖曳順序）不再重排。
    female = femalesFirst(female); male = femalesFirst(male);
    localStorage.setItem("ldvc-season-females-first-v55", "1");
    if (fb && isAdmin()) {
      const { F, db } = fb;
      const payload = { membersFemale: female, membersMale: male, orderFemaleFirst: true,
                        updatedAt: F.serverTimestamp() };
      if (F.deleteField) payload.members = F.deleteField();
      F.setDoc(F.doc(db, "season_members", "roster"), payload, { merge: true }).catch(() => {});
    }
  }
  localStorage.setItem(seasonMembersKey("female"), JSON.stringify(female));
  localStorage.setItem(seasonMembersKey("male"), JSON.stringify(male));
}
let seasonMembersCloudLoaded = false;
function ensureSeasonMembersCloudLoaded() {
  if (seasonMembersCloudLoaded || DEMO || !fb || !isAdmin()) return;
  seasonMembersCloudLoaded = true;
  const { F, db } = fb;
  F.getDoc(F.doc(db, "season_members", "roster")).then((snap) => {
    if (!snap.exists()) return;
    const before = seasonMembersKey("female") + localStorage.getItem(seasonMembersKey("female"))
      + localStorage.getItem(seasonMembersKey("male"));
    applySeasonMembersCloud(snap.data());
    const after = seasonMembersKey("female") + localStorage.getItem(seasonMembersKey("female"))
      + localStorage.getItem(seasonMembersKey("male"));
    if (before !== after && state.view === "season") renderSeasonView();
  }).catch(() => { seasonMembersCloudLoaded = false; });
}
function saveSeasonMembers(net, list) {
  net = net === "male" ? "male" : "female";
  localStorage.setItem(seasonMembersKey(net), JSON.stringify(list));
  if (fb && isAdmin()) {
    const { F, db } = fb;
    const field = net === "male" ? "membersMale" : "membersFemale";
    const payload = { [field]: list, orderFemaleFirst: true, updatedAt: F.serverTimestamp() };
    if (F.deleteField) payload.members = F.deleteField(); // 清掉舊單一名冊欄位，避免之後誤讀
    F.setDoc(F.doc(db, "season_members", "roster"), payload, { merge: true })
      .catch((e) => toast("季費名冊雲端同步失敗，已存本機：" + (e && e.message || e)));
  }
}
// 批次名單解析：逐行「姓名 性別」「姓名,性別」「姓名（女）」皆可，性別寫男/女（或 male/female），
// 程度可附在行尾（初學/中階/進階）；沒寫性別/程度用預設值。編號、+1 自動去除。
function parseMemberLines(text, fallbackGender = "male", fallbackLevel = "中階") {
  const out = [];
  const seen = new Map();
  String(text || "").split(/\n/).forEach((line) => {
    let s = line.replace(/^\s*\d+\s*[.、)）:：-]\s*/, "").replace(/[+＋]\s*\d+\s*$/, "").trim();
    if (!s) return;
    let gender = fallbackGender, level = fallbackLevel;
    const levelMatch = s.match(/[\s,，、;；:：\-—(（\[]*(初學|中階|進階)[)）\]]?\s*$/);
    if (levelMatch) { level = levelMatch[1]; s = s.slice(0, levelMatch.index).trim(); }
    const genderMatch = s.match(/[\s,，、;；:：\-—(（\[]*(男|女|male|female)[)）\]]?\s*$/i);
    if (genderMatch) {
      gender = /女|female/i.test(genderMatch[1]) ? "female" : "male";
      s = s.slice(0, genderMatch.index).trim();
    }
    // 性別也可能寫在姓名前面，如「女 張小芬」
    const leadMatch = s.match(/^(男|女)[\s,，、:：]+(.+)$/);
    if (leadMatch) { gender = leadMatch[1] === "女" ? "female" : "male"; s = leadMatch[2].trim(); }
    s = s.replace(/\(.*?\)|（.*?）/g, "").replace(/[\s,，、;；]+$/, "").trim();
    if (!s || s.length > 20) return;
    const member = { name: s, gender, level };
    if (seen.has(s)) out[seen.get(s)] = member;
    else { seen.set(s, out.length); out.push(member); }
  });
  return out;
}
/* ---------- 季費會員管理（管理員） ---------- */
// 刪除/改名時同步清理該網別的出席勾選與分隊勾選紀錄（key 帶網別前綴），不動另一網。
function pruneSeasonRecords(net, removedNames, renameMap = {}) {
  const removed = new Set(removedNames);
  const mapName = (n) => renameMap[n] || n;
  const cleanAttendance = (att) => {
    if (!att || typeof att !== "object") return {};
    const out = {};
    Object.entries(att).forEach(([name, v]) => {
      if (!removed.has(name)) out[mapName(name)] = v;
    });
    return out;
  };
  const cleanNameList = (list) => Array.isArray(list)
    ? [...new Set(list.filter((n) => !removed.has(n)).map(mapName))] : [];
  const cleanSessionMap = (map, cleaner) => {
    if (!map || typeof map !== "object") return {};
    const out = {};
    Object.entries(map).forEach(([key, v]) => {
      out[key] = key.startsWith(net + ":") ? cleaner(v) : v;
    });
    return out;
  };
  const prefixes = [
    ["ldvc-attendance-" + net + ":", cleanAttendance],
    ["ldvc-season-checked-" + net + "-", cleanNameList],
    ["ldvc-season-excluded-" + net + "-", cleanNameList],
  ];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    const hit = prefixes.find(([pre]) => key && key.startsWith(pre));
    if (!hit) continue;
    try {
      const val = JSON.parse(localStorage.getItem(key) || "null");
      if (val) localStorage.setItem(key, JSON.stringify(hit[1](val)));
    } catch { /* 壞資料略過 */ }
  }
  if (fb && isAdmin()) {
    const { F, db } = fb;
    const ref = F.doc(db, "season_members", "roster");
    F.getDoc(ref).then((snap) => {
      if (!snap.exists()) return;
      const d = snap.data();
      return F.setDoc(ref, {
        attendance: cleanSessionMap(d.attendance, cleanAttendance),
        checked: cleanSessionMap(d.checked, cleanNameList),
        excluded: cleanSessionMap(d.excluded, cleanNameList),
        updatedAt: F.serverTimestamp(),
      }, { merge: true });
    }).catch((e) => toast("出席紀錄雲端清理失敗，已清本機：" + (e && e.message || e)));
  }
}
function openSeasonMemberManager(net = "female") {
  if (!isAdmin()) return;
  net = net === "male" ? "male" : "female";
  const members = seasonMembers(net);
  const levelOpts = (cur) => ["初學", "中階", "進階"]
    .map((l) => `<option ${(cur || "中階") === l ? "selected" : ""}>${l}</option>`).join("");
  const genderOpts = (cur) =>
    `<option value="male" ${cur !== "female" ? "selected" : ""}>男</option>` +
    `<option value="female" ${cur === "female" ? "selected" : ""}>女</option>`;
  openModal("管理季費會員", `
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px">
      ${["female", "male"].map((n) => `<button class="btn ${n === net ? "btn-primary" : ""}" data-mem-net="${n}" type="button">🏐 ${netLabel(n)}名冊（${seasonMembers(n).length} 人）</button>`).join("")}
    </div>
    <p class="muted">目前管理：<strong>${netLabel(net)}名冊</strong>（${members.length} 人）。女網／男網兩份分開，
    同一人可同時在兩份；修改同步雲端，刪除只清該網別的出席勾選紀錄。
    預設女生置頂；按住 ⠿ 上下拖曳可調整順序，放開自動儲存。</p>
    <div id="memList">
    ${members.length ? members.map((m, i) => `
    <div class="member-manage-row" data-mem-row="${i}">
      <button class="mem-drag-handle" data-mem-drag="${i}" type="button" aria-label="拖曳調整 ${esc(m.name)} 的順序" title="按住拖曳調整順序">⠿</button>
      <input type="text" data-mem-name="${i}" maxlength="30" value="${esc(m.name)}" aria-label="姓名">
      <select data-mem-gender="${i}" aria-label="性別">${genderOpts(m.gender)}</select>
      <select data-mem-level="${i}" aria-label="程度">${levelOpts(m.level)}</select>
      <button class="btn btn-small btn-teal" data-mem-save="${i}" type="button">💾 儲存</button>
      <button class="btn btn-small btn-danger" data-mem-delete="${i}" type="button">🗑️ 刪除</button>
    </div>`).join("") : `<p class="muted">${netLabel(net)}尚無名冊，可在下方批次匯入或手動新增。</p>`}
    </div>
    <h4 style="margin:16px 0 6px">📋 批次匯入到${netLabel(net)}名冊</h4>
    <p class="muted">一行一人，可寫「姓名 性別」或「姓名,性別」（性別寫男／女），沒寫性別用下方預設；
    同名會更新性別／程度，新人會新增。例：<br>張聖翊 男<br>林冠旻 女</p>
    <textarea id="memBatchText" rows="6" style="width:100%" placeholder="貼上整份名單，一行一人"></textarea>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px;align-items:center">
      <label>預設性別 <select id="memBatchGender" aria-label="預設性別">${genderOpts(net === "female" ? "female" : "male")}</select></label>
      <label>預設程度 <select id="memBatchLevel" aria-label="預設程度">${levelOpts("中階")}</select></label>
      <button class="btn btn-primary" id="memBatchBtn" type="button">⬇️ 批次匯入</button>
    </div>
    <h4 style="margin:16px 0 6px">➕ 手動新增會員（${netLabel(net)}）</h4>
    <div class="member-manage-row">
      <input type="text" id="memNewName" maxlength="30" placeholder="姓名" aria-label="新會員姓名">
      <select id="memNewGender" aria-label="性別">${genderOpts(net === "female" ? "female" : "male")}</select>
      <select id="memNewLevel" aria-label="程度">${levelOpts("中階")}</select>
      <button class="btn btn-small btn-primary" id="memAddBtn" type="button">➕ 新增</button>
    </div>
    <div class="form-actions" style="justify-content:space-between">
      <button type="button" class="btn btn-danger" id="memClearBtn" ${members.length ? "" : "disabled"}>🧹 清除${netLabel(net)}名冊</button>
      <button type="button" class="btn" data-close>關閉</button>
    </div>`);
  const refresh = () => { renderSeasonView(); openSeasonMemberManager(net); };
  const validName = (name, exceptIdx = -1) => {
    if (!name) { toast("請填姓名"); return false; }
    if (seasonMembers(net).some((m, i) => i !== exceptIdx && m.name === name)) {
      toast(`${netLabel(net)}名冊已有「${name}」，請勿重複`); return false;
    }
    return true;
  };
  $("#modalBody").querySelectorAll("[data-mem-net]").forEach((b) =>
    b.addEventListener("click", () => openSeasonMemberManager(b.dataset.memNet)));
  $("#modalBody").querySelectorAll("[data-mem-save]").forEach((b) =>
    b.addEventListener("click", () => {
      const i = Number(b.dataset.memSave);
      const list = seasonMembers(net);
      const old = list[i];
      if (!old) { refresh(); return; }
      const name = $(`[data-mem-name="${i}"]`).value.trim();
      if (!validName(name, i)) return;
      list[i] = { name, gender: $(`[data-mem-gender="${i}"]`).value,
                  level: $(`[data-mem-level="${i}"]`).value };
      saveSeasonMembers(net, list);
      if (old.name !== name) pruneSeasonRecords(net, [], { [old.name]: name });
      toast(`已更新 ${name}`);
      refresh();
    }));
  $("#modalBody").querySelectorAll("[data-mem-delete]").forEach((b) =>
    b.addEventListener("click", () => {
      const i = Number(b.dataset.memDelete);
      const list = seasonMembers(net);
      const target = list[i];
      if (!target) { refresh(); return; }
      if (!confirm(`確定從${netLabel(net)}名冊刪除「${target.name}」？其${netLabel(net)}出席勾選紀錄會一併清除（另一網名冊不受影響）。`)) return;
      list.splice(i, 1);
      saveSeasonMembers(net, list);
      pruneSeasonRecords(net, [target.name]);
      toast(`已刪除 ${target.name}`);
      refresh();
    }));
  // 拖曳排序（pointer events，滑鼠＋觸控皆可；把手 touch-action:none 避免拖曳時捲動 modal）
  const memList = $("#memList");
  if (memList) memList.querySelectorAll("[data-mem-drag]").forEach((handle) => {
    handle.addEventListener("pointerdown", (e) => {
      const row = handle.closest(".member-manage-row");
      const rows = [...memList.querySelectorAll(".member-manage-row")];
      const from = Number(row.dataset.memRow);
      if (rows.length < 2 || Number.isNaN(from)) return;
      e.preventDefault();
      let target = from;
      const startY = e.clientY;
      row.classList.add("dragging");
      try { handle.setPointerCapture(e.pointerId); } catch { /* 舊瀏覽器略過 */ }
      const onMove = (ev) => {
        row.style.transform = `translateY(${ev.clientY - startY}px)`;
        target = from;
        rows.forEach((r, i) => {
          if (i === from) return;
          const rect = r.getBoundingClientRect();
          const center = rect.top + rect.height / 2;
          if (i > from && ev.clientY > center) target = Math.max(target, i);
          if (i < from && ev.clientY < center) target = Math.min(target, i);
        });
        rows.forEach((r, i) => r.classList.toggle("drag-target", i === target && i !== from));
      };
      const onUp = () => {
        handle.removeEventListener("pointermove", onMove);
        row.classList.remove("dragging");
        row.style.transform = "";
        rows.forEach((r) => r.classList.remove("drag-target"));
        if (target !== from) {
          const list = seasonMembers(net);
          reorderMembers(list, from, target);
          saveSeasonMembers(net, list);
          toast("順序已儲存");
        }
        refresh();
      };
      handle.addEventListener("pointermove", onMove);
      handle.addEventListener("pointerup", onUp, { once: true });
      handle.addEventListener("pointercancel", onUp, { once: true });
    });
  });
  $("#memBatchBtn").addEventListener("click", () => {
    const parsed = parseMemberLines($("#memBatchText").value,
      $("#memBatchGender").value, $("#memBatchLevel").value);
    if (!parsed.length) { toast("沒有可匯入的名單，請檢查格式"); return; }
    const list = seasonMembers(net);
    const { added, updated } = mergeMembersOrdered(list, parsed);
    saveSeasonMembers(net, list);
    toast(`已匯入${netLabel(net)}名冊：新增 ${added} 人、更新 ${updated} 人（共 ${list.length} 人）`);
    refresh();
  });
  $("#memAddBtn").addEventListener("click", () => {
    const name = $("#memNewName").value.trim();
    if (!validName(name)) return;
    const list = seasonMembers(net);
    insertMemberOrdered(list, { name, gender: $("#memNewGender").value, level: $("#memNewLevel").value });
    saveSeasonMembers(net, list);
    toast(`已新增 ${name} 到${netLabel(net)}名冊`);
    refresh();
  });
  $("#memClearBtn").addEventListener("click", () => {
    const list = seasonMembers(net);
    if (!list.length) return;
    if (!confirm(`確定清除${netLabel(net)}季費名冊（${list.length} 人）？另一網名冊不受影響。`)) return;
    if (!confirm(`再次確認：真的要清空${netLabel(net)}名冊嗎？此動作無法復原。`)) return;
    saveSeasonMembers(net, []);
    pruneSeasonRecords(net, list.map((m) => m.name));
    toast(`${netLabel(net)}季費名冊已清除`);
    refresh();
  });
  $("#modalBody [data-close]").addEventListener("click", closeModal);
}
async function loadSeasonCloud(session) {
  if (!fb || !isAdmin()) return null;
  try {
    const { F, db } = fb;
    const snap = await F.getDoc(F.doc(db, "season_members", "roster"));
    if (!snap.exists()) return null;
    const d = snap.data();
    applySeasonMembersCloud(d);
    const pick = (map) => (map && (map[seasonRecordKey(session)] || map[session.id])) || null;
    return { checked: pick(d.checked), excluded: pick(d.excluded), attendance: pick(d.attendance) };
  } catch { return null; }
}
function checkedLocalKey(session, kind) {
  return `ldvc-season-${kind}-${session.netType}-${session.id}`;
}
function readCheckedLocal(session, kind) {
  try {
    return JSON.parse(localStorage.getItem(checkedLocalKey(session, kind)) || "null")
      || JSON.parse(localStorage.getItem(`ldvc-season-${kind}-` + session.id) || "[]");
  } catch { return []; }
}
function saveCheckedCloud(session, checkedSet, excludedSet = new Set()) {
  localStorage.setItem(checkedLocalKey(session, "checked"), JSON.stringify([...checkedSet]));
  localStorage.setItem(checkedLocalKey(session, "excluded"), JSON.stringify([...excludedSet]));
  if (fb && isAdmin()) {
    const { F, db } = fb;
    F.setDoc(F.doc(db, "season_members", "roster"),
      { checked: { [seasonRecordKey(session)]: [...checkedSet] },
        excluded: { [seasonRecordKey(session)]: [...excludedSet] },
        updatedAt: F.serverTimestamp() }, { merge: true }).catch(() => {});
  }
}
function parseNames(text) {
  return parseMemberLines(text).map((m) => m.name);
}

function openTeams(session) {
  const { confirmed } = roster(session);
  let round = 0;
  const checked = new Set(readCheckedLocal(session, "checked"));
  const excluded = new Set(readCheckedLocal(session, "excluded"));
  // 出席勾選（簽到表匯出時選的）：出席與代打者入池、請假不入池；手動勾選/取消可覆寫。
  let attendance = localAttendance(session) || {};
  const attStatus = (name) => attendance[name]?.status || null;
  const attInPool = (name) => attStatus(name) === "present" || attStatus(name) === "sub";
  const isSeasonChecked = (name) => !excluded.has(name) && (checked.has(name) || attInPool(name));
  const poolOf = () => {
    const names = new Set(confirmed.map((s) => s.name));
    const extra = [];
    seasonMembers(session.netType).forEach((m) => {
      if (excluded.has(m.name)) return;
      const a = attendance[m.name];
      if (a?.status === "sub" && a.subName) {
        if (!names.has(a.subName)) {
          extra.push({ name: a.subName, gender: a.subGender || m.gender, level: a.subLevel || m.level || "中階" });
          names.add(a.subName);
        }
      } else if ((a?.status === "present" || (!a && checked.has(m.name)) || (a?.status === "leave" && checked.has(m.name)))
                 && !names.has(m.name)) {
        extra.push(m); names.add(m.name);
      }
    });
    return [...confirmed.map((s) => ({ ...s, level: privateOf(s.id)?.level || s.level || "中階" })), ...extra];
  };
  const render = () => {
    const pool = poolOf();
    const n0 = pool.length;
    const preset = n0 <= 12 ? "12" : n0 <= 15 ? "15" : "18";
    const members = seasonMembers(session.netType);
    openModal("分隊工具", `
    <p class="muted">依性別與程度均衡隨機分隊（臨打正式 ${confirmed.length} 人＋季費出席 ${n0 - confirmed.length} 人＝${n0} 人）</p>
    <details ${members.length ? "" : "open"} style="margin:8px 0">
      <summary>👥 ${netLabel(session.netType)}季費固定成員（${members.length} 人，依簽到表出席勾選自動帶入，也可手動調整）</summary>
      <div id="seasonList" style="display:flex;flex-wrap:wrap;gap:6px;margin:8px 0">
        ${members.map((m) => `<label class="tag" style="cursor:pointer"><input type="checkbox" data-season="${esc(m.name)}" ${isSeasonChecked(m.name) ? "checked" : ""}> ${esc(m.name)}（${m.gender === "female" ? "女" : "男"}・${esc(m.level || "中階")}${attStatus(m.name) === "sub" ? `・${esc(attendance[m.name].subName || "")}代` : attStatus(m.name) === "leave" ? "・假" : attStatus(m.name) === "present" ? "・出席" : ""}）</label>`).join("") || '<span class="muted">尚無名冊，先在下方貼上匯入</span>'}
      </div>
      <textarea id="seasonPaste" rows="4" style="width:100%" placeholder="貼上 LINE 出席名單，一行一人，可寫「姓名 性別」（編號、+1 會自動去除），匯入到${netLabel(session.netType)}名冊"></textarea>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px">
        <select id="seasonGender"><option value="male">男</option><option value="female">女</option></select>
        <select id="seasonLevel"><option>初學</option><option selected>中階</option><option>進階</option></select>
        <button class="btn" id="seasonImport" type="button">匯入${netLabel(session.netType)}名冊並勾選出席</button>
        <button class="btn" id="seasonClear" type="button">清除${netLabel(session.netType)}名冊</button>
      </div>
      <p class="muted">匯出簽到表時勾選的出席／代打會自動併入分隊（請假不入池）；下方貼上匯入與手動勾選保留作備援。名冊分女網／男網兩份，此處匯入／清除只作用於${netLabel(session.netType)}名冊；雲端同步（管理員跨裝置共用）。</p>
    </details>
    <div style="display:flex;gap:8px;align-items:center;margin:10px 0;flex-wrap:wrap">
      <label>賽制 <select id="teamPreset">
        <option value="18" ${preset === "18" ? "selected" : ""}>18人3隊循環賽</option>
        <option value="15" ${preset === "15" ? "selected" : ""}>15人制（3隊×5人）</option>
        <option value="12" ${preset === "12" ? "selected" : ""}>12人分兩隊（2隊×6人）</option>
        <option value="custom">自訂隊數</option>
      </select></label>
      <label id="teamCountWrap" hidden>隊數 <select id="teamCount">${[2,3,4].map((n) => `<option ${n === 3 ? "selected" : ""}>${n}</option>`).join("")}</select></label>
      <button class="btn btn-primary" id="teamGo" type="button">🎲 抽籤分隊</button>
      <button class="btn btn-teal" id="teamRedraw" type="button">🔁 重新抽籤</button>
    </div>
    <div id="teamResult"></div>`);
    document.querySelectorAll("[data-season]").forEach((cb) => cb.addEventListener("change", () => {
      if (cb.checked) { checked.add(cb.dataset.season); excluded.delete(cb.dataset.season); }
      else { checked.delete(cb.dataset.season); excluded.add(cb.dataset.season); }
      saveCheckedCloud(session, checked, excluded);
      render();
    }));
    $("#seasonImport").addEventListener("click", () => {
      const parsed = parseMemberLines($("#seasonPaste").value,
        $("#seasonGender").value, $("#seasonLevel").value);
      if (!parsed.length) { toast("沒有可匯入的姓名"); return; }
      const list = seasonMembers(session.netType);
      mergeMembersOrdered(list, parsed);
      parsed.forEach((x) => { checked.add(x.name); excluded.delete(x.name); });
      saveSeasonMembers(session.netType, list);
      saveCheckedCloud(session, checked, excluded);
      toast(`已匯入 ${parsed.length} 人到${netLabel(session.netType)}名冊並勾選出席`);
      render();
    });
    $("#seasonClear").addEventListener("click", () => {
      if (!confirm(`清除${netLabel(session.netType)}季費成員名冊？另一網名冊不受影響。`)) return;
      const removed = seasonMembers(session.netType).map((m) => m.name);
      saveSeasonMembers(session.netType, []); checked.clear(); excluded.clear(); attendance = {};
      saveCheckedCloud(session, checked, excluded);
      pruneSeasonRecords(session.netType, removed);
      render();
    });
    $("#teamPreset").addEventListener("change", (e) => {
      $("#teamCountWrap").hidden = e.target.value !== "custom";
      draw();
    });
    const draw = () => {
      round += 1;
      const poolNow = poolOf(); const total = poolNow.length;
      if (!total) { $("#teamResult").innerHTML = '<p class="muted">尚無名單</p>'; return; }
      const mode = $("#teamPreset").value;
      const n = mode === "custom" ? Number($("#teamCount").value) : mode === "12" ? 2 : 3;
      const perTeam = mode === "15" ? 5 : mode === "18" || mode === "12" ? 6 : Math.ceil(total / n);
      const score = { "進階": 3, "中階": 2, "初學": 1 };
      const pool = [...poolNow].sort(() => Math.random() - 0.5).sort((a, b) =>
        (score[b.level] || 2) - (score[a.level] || 2) ||
        (a.gender === b.gender ? 0 : a.gender === "female" ? -1 : 1));
      const teams = Array.from({ length: n }, () => []);
      pool.forEach((s, i) => {
        const r = Math.floor(i / n);
        teams[r % 2 === 0 ? i % n : n - 1 - (i % n)].push(s);
      });
      const order = [];
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) order.push(`${i + 1}隊 vs ${j + 1}隊`);
      const modeLabel = mode === "15" ? "15人制" : mode === "18" ? "18人3隊循環賽" : mode === "12" ? "12人分兩隊" : `${n}隊分組`;
      const text = teams.map((t, i) => `【${i + 1}隊】${t.map((s) => s.name).join("、")}`).join("\n") +
        `\n對戰順序：${order.join(" → ")}`;
      $("#teamResult").innerHTML =
        `<p class="muted">第 ${round} 輪・${modeLabel}・每隊 ${perTeam} 人${total > n * perTeam ? `（多 ${total - n * perTeam} 人輪替）` : ""}</p>` +
        teams.map((t, i) => `<h4>${i + 1}隊（${t.length}人）</h4><p>${t.map((s) =>
          `${esc(s.name)}<span class="tag ${s.gender === "female" ? "f" : "m"}">${s.gender === "female" ? "女" : "男"}</span>`).join(" ")}</p>`).join("") +
        `<p class="muted">對戰順序：${order.join(" → ")}</p>
         <div class="form-actions">
           <button class="btn btn-primary" id="teamRedraw2" type="button">🔁 重新抽籤（下一輪）</button>
           <button class="btn btn-teal" id="teamCopy" type="button">複製分隊結果</button>
         </div>`;
      $("#teamRedraw2").addEventListener("click", draw);
      $("#teamCopy").addEventListener("click", async () => {
        await navigator.clipboard.writeText(`🏐 ${fmtDate(session.date)} ${netLabel(session.netType)} ${modeLabel}分隊（第 ${round} 輪）\n${text}`);
        toast("分隊結果已複製");
      });
    };
    $("#teamGo").addEventListener("click", draw);
    $("#teamRedraw").addEventListener("click", draw);
    draw();
  };
  render();
  loadSeasonCloud(session).then((cloud) => {
    if (cloud?.checked) { checked.clear(); cloud.checked.forEach((n) => checked.add(n)); }
    if (cloud?.excluded) { excluded.clear(); cloud.excluded.forEach((n) => excluded.add(n)); }
    if (cloud?.attendance) attendance = cloud.attendance;
    if (document.querySelector("#seasonList")) render();
  });
}

function openPayReport(signupId, collection = "signups_private") {
  const info = window.PAY_INFO || "";
  openModal("回報繳費", `
    ${info ? `<p>繳費方式：<strong>${esc(info)}</strong></p>` : `<p class="muted">管理員尚未設定轉帳資訊，請現場繳費或洽管理員。</p>`}
    <p style="text-align:center"><img src="data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAQDAwMDAgQDAwMEBAQFBgoGBgUFBgwICQcKDgwPDg4MDQ0PERYTDxAVEQ0NExoTFRcYGRkZDxIbHRsYHRYYGRj/2wBDAQQEBAYFBgsGBgsYEA0QGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBj/wAARCAG4AbgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD7h8Ff8k18Pf8AYMtv/RS1u1heCv8Akmvh7/sGW3/opa3aACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooARvu0UN900U0Bh+Cv+Sa+Hv8AsGW3/opa3awvBX/JNfD3/YMtv/RS1u0gCiiigAooyPWigAooooAKKKKACik3L/eH50ZA6kUALRSbl/vD86AQehBoAWiik3r/AHh+dAC0Um5f7w/Ojcv94fnQAtFJuX+8Pzo3L/eH50ALRSEgDJIFG5T0YfnQAtFFFABRQSAMkgUm9f7w/OgBaKTcv94fnRvX+8PzoAWijI9aKACiik3KDyw/OgBaKKKACikLKOrAfjQCD0INAC0Um5f7w/OgkAZJAFAC0UgYHoQfpS0AFFHTrSblJwGGfrQAtFFIWUHkigBaKTcv94fnS0AFFFFABRRRQAUUZAOM0UAFFFFACN900UN900U0Bh+Cv+Sa+Hv+wZbf+ilrdrC8Ff8AJNfD3/YMtv8A0UtbtIAoPSig9KAPgL/gox4i8QaF4o+H6aJrupaaJbS9Mgs7p4d5Dw4ztIz1NfJujWH7QXiLRotX0EfELUrCUkR3VpLdSRvg4OGBwcGvqD/gpYceLPh2f+nO+/8AQ4a+h/2Izj9izwx/11uf/RzUAfnP/wAIr+03/wBAr4m/+Tn+NH/CK/tN/wDQK+Jv/k5/jX6M6x+2z8ANC8Q32iaj4h1NLyxne2mVdNmYB0JVgCBzyDVL/hu79nP/AKGTVf8AwVzf4UAfnn/wiv7Tf/QK+Jv/AJOf41zGu678XPC2q/2Z4k17xjpV6ED/AGe8vLiJ9p6HDNnFfr18KPj18OPjTLqcfgHUru7bTQhuftFq8G0Pnbjd16Gvz2/4KAE/8NbuCf8AmFW3/s1AH3t8MmvNQ/Ys8P3Jaa51GbwwGEpJeV5DCcHd1LZP1r4o/ZY8O/HK1/as8O3PjHTfHEeigzGdtUFx9nGYm27t529cV9yfA29t9N/ZE8FajdMVgtvD8M8hAJIVY9xOB14FYXgP9rL4MfEjx/Z+DPCut6hcateFxDHLYSRKdoJOWIwOAaAPUPEXifwf4RtYbnxTrmk6NDO+yKS/mSFXbrgFiMmvza/ba+JrX/7QNlL8PvHk0umDSog7aLqTeT5m5s58tsbsY/Svqb9s/wCC3j34z+B/DWm+A9Ptby4sLySecT3KQgKyYGC3XmvjUfsJftGZ48NaWP8AuKQ/40AcX4X0j9obVrjSdWsIPiHe6bcSxyx3MT3UkUibh8wYHBHBr9g5b7SNE8JLquuXNrYWlvbo09xdEIsYwMlmPTn1r5k+G37Snwp+Dnw68O/Bzx1q97aeLPD1vHpOoW0FlJNHHcKdpUSKNrDJHIr0z9qmRJ/2LPHk0ZykmmBwSMZBdCPpQB1H/C5Pgz/0Ufwj/wCDGH/4ql/4XH8Gv+ij+Ef/AAYQ/wDxVfiFSZoA/b7/AIXH8Gv+ij+Ef/BhD/8AFVwvxo+L3wxn/Zy8dwaB8RfDjarJoN6totnqMfnGUwPtCbWzuzjGOc1+Ple76t+yB8cND+HF3471DQtOXRbPT21SWVdQiLCBY/MLBc5J284oA9K/YP8AFHifXP2qGsdZ8R6tqNt/ZFy/k3l5JMm4FMHaxIzXon/BRPXdc8P6r4FXQtZ1DSxNFdGX7DcPBvwUxu2kZ79a+df2R/ih4R+En7QR8V+Nbue10w6bPbeZBA0zb2KkDaoz2Ne/fH2GT9tK60W6+Aq/2vF4cSSPUTf/AOheWZSpTb5mN2djdKAPlPQ7T4/+J9IXVvDrfEDVbF2KLc2c11LGWHUbgcZFaP8Awin7Tf8A0Cvib/5Of41+mH7KXw58V/Cv9m+w8H+MrSG11WG8uJnjhmWVdrvlTuXjpXsWsapZ6H4fvta1CRktLG3e5nZVLFURSzEAdeAaAPzL/Zkj+KvhH9pDR9d+KsnizSPC8MU4ubzxDLPHaIxjITe0p25LYxnvX6AD4yfBojn4j+EfT/kIw/418lftPftWfBn4ofs2ax4P8Jazf3Oq3MsDRRzWMkSkLIGPzMMDgV8e/Cr4I+P/AI06jqVn4B060u5dOjSW4E9ykO1WOBjceeQaAP14/wCFx/Br/oo/hH/wYQ//ABVZfiT4xfCFvBurLa/EbwqZzZTCPy9Ri3bthxjB65xX5E/Ez4W+MPhH4yXwt42soLTUmgW5EcMyzLsbODuXjsa5SytJb/UbextlDTzyrFGCcAsxAH6mgDrbDxR8UfEHiMaVoPibxZqN7cSMIba0vp5Hk7/KobJ4rQ8RP8c/CNpDdeKbvx3o0E7mOKS+uLmFXYDOAWIycV9AfCj4C/Ej9nb4paR8Zfihptnp/hPRd0t7c2t2lxIqupRcRqdzcsOlWv2z/wBof4X/ABn+HfhvSfAeq3l3dWGovcTrPaPCFQx7QQWHPNAHymPiD49/6HfxH/4Mpv8A4qv1y/Zonn1L9jjwXfX80t5dy6YWeedjJI7bm5LHkmvzF+F/7NfxW+MPha48Q+BtJsruxguDbSPPeJCQ4AOMMfQ1+rPwD8Ia54D/AGcPCfhDxHDHb6rptn5FzHHIJFVtzHhhwetAH5aar4W/aWbXr5oNL+JRiNxIU2fa8Y3HGOelVP8AhFf2m/8AoFfE3/yc/wAa/YLxh4t0bwJ4F1Lxd4imkh0vTYTPcyxoZGVQQMhRyeteD/8ADd37OZH/ACMmq/8Agrm/woA83/Y08R3vgHwd4ptfjfr1z4fvrq9iksI/Fdy0MkkYQhjH5xyVzjOO9fNH7VPxJ1S8/a88WXPg3x1fyaG7Wn2Z9L1J/s5/0OENs2Nt+8Gzjvmtj9tH40+APjP4x8Lan4D1C5vYNPspYLhri2eEqzSBhjd14FfMCkEgbec8UAfrz4j+KfgHU/2X73StE8e6JdeJLjw55Ftb2t+jXUlybcAKgU7i5Y9uc18v/sc+HvjXZftSafceOtO8axaMLC6DtrAuPI3GP5c+ZxnPSuJ8B/sr/GLwN4n8O/FTxFo2n2/hrSJoNbu7mK/jd0tkIlZggOSdvOBX2F/w3d+zp/0Muq/+Cub/AAoA8h/4KK67rnh+58ADQdZ1DSxMl75gsbh4N+DFjOwjOMn86+GR8QPHp/5nfxH/AODKb/4qvtj4/Rv+2nNoUnwDX+2F8MrMupm//wBC8sz7PL2+Zjdnyn6dMV4uP2Ef2jP+hb0v/wAGkP8AjQBzHgvSv2gZfEuga1LB8QX0Y3dvcyXbvdGAwb1LOWJxs25JPTFfe37SnxA8N+Lf2b9d0L4X+MLDV/FFy0P2O00C8Et3JiQFtixHd90HOO2a57R/2mfhR4a+EFr8F9Y1e+i8XWel/wDCPTWq2btGt2I/J2eYOCN/G7pivB/hP8C/iJ+zR8WNN+MXxX0200/wpo3mC8ubS5S6kXzEMa4jQlj8zCgD558RS/HHwjBBP4pvvHWjRzsVie/uLmESEDJA3MM1+hn7A2palrv7Nl/d63qF1qVwusSoJbyVpnChEwNzEnHWvnX9tH9oL4afGfwl4XsPAWq3l5Np15LNOJ7R4MKyAAjcOa+gP+CeP/JsOo/9hqb/ANASgD6g8SRJH4N1eSONVdbKYqyjBB8tsEGvxNsPFPxQ17xCulaJ4m8WX99PIVitra+nd3PoFDZNftt4m/5EnWP+vGb/ANFtX5D/ALJRP/DangzH/P6//oDUAZf/AAiv7Tf/AECvib/5Of40f8Ir+03/ANAr4m/+Tn+NfrH8U/jB4H+Dfhu013x1fXNpZ3U/2aJ4LdpiXwTjC+wryf8A4bu/Zz/6GTVf/BXN/hQB+en/AAiv7Tf/AECvib/5Of41X1DRf2jdJ0q41PU7b4j2dnboZJrid7tEjUdSxJwBX6LR/t1/s6yzJEniPVSzsFA/sybqePSu9/aDuYrv9kPxzdwEmKXQ5ZEJGMqVyOD7UAfEP7APinxPrX7Ut/Z6z4j1fULceHrlxDd3kkqBhNb4OGYjOCefc1+mQ4Fflv8A8E7zn9rO/wD+xcuv/R9vX6k0AFFFFACN900UN900U0Bh+Cv+Sa+Hv+wZbf8Aopa3awvBX/JNfD3/AGDLb/0UtbtIAoPSig9KAPzv/wCCl3/I1/Dv/r0vv/Q4a+iP2Iv+TLfDH/XW5/8ARzV87/8ABS7/AJGv4d/9el9/6HDX0T+xF/yZb4Y/663P/o5qAPy3+KnHxy8Yf9hm7/8ARzVyGTXXfFX/AJLn4x/7DN3/AOjmrkaAPvj/AIJqf8hDx/8A9c7T+cleXf8ABQD/AJO5k/7BNt/7NXqP/BNT/kIeP/8Arlafzkry7/goB/ydzJ/2Cbb/ANmoA+8fhh/yYhoP/Ypf+25r86f2Mf8Ak9fwr/vXH/ol6/Sj4H2MGqfsg+C9MuiwguvD0MEmw4O1osHB7HBrkfhz+x38Ivhf8R7Hxv4ZfXzqliX8oXV6JE+ZSpyu0Z4J70AbP7Q/7QVj+z94b0fV73w3ca2upXL24jhnERj2ruySQc1o/AL42Wnx3+Glz4ustBm0aOG8ezME0wlJKgHdkAf3qtfGH4G+CPjlomnaZ40bUhBp8zTwmxnER3MuDng5q78JPhB4S+C3gyXwv4ON+1jNctdP9umEr7yADg4HHAoA+ZfiN+wnrXjn49638RIPiFYWkWpamdQW0eydmQFgdu4Ng9OuK+nfin4An+InwE1z4dwalHYTalZLaC7eMusZBU7ioOSPlrvcD0rzz46eNNY+Hf7PPirxr4fFudS0uz8+AXCb4929R8y5GRye9AHxj/w7V8Qf9FR03/wXv/8AFUf8O1fEH/RUdN/8F7//ABVefn/goL8exx5fhX/wXt/8co/4eDfHv/nn4W/8F7f/ABygDwr4t/Dub4U/GDWfAdxqcepS6ZIqNdRxmNZMqGyFJOOuK/WL4mj/AIwH8Uf9iPP/AOkRr8j/AIh+O9b+JfxF1Pxr4jFsNT1F1eYWsflx5ChRgZOOB61+uPxN/wCTB/FH/Yjz/wDpEaAPxn3HGK+i/wBmD9pmw/Z9s/EUN74VudbOrvCy+RcLF5ewMOcg5+9XzketfV37HH7PPw/+Odj4ql8bNqobS3gW3+w3Ai4cNnOVOfuigD9Bvgb8Wbb41fCK28eWmjS6RFPcS24tZpRKw8tsE7gB1re+KP8AyQ/xj/2BLz/0Q9fBPxP+M/jL9kL4hXHwW+E409/DVnFHewnWIDcz+ZONz5cFcjPQY4r7x0Jm+IPwL04683Ov6JH9sNv8n+vhG/Z1x944oA/HT4LfC+5+Mfxf0/wDa6tFpUt5HI63UsRkVdiluVBHpX15pWkP/wAE+3k17XJ18bJ4rH2OOGyH2Q2xh+csS27dndjAx0r6A+Gn7IHwm+FPxGs/GvhZ9eOqWiusf2u8EkeGUqcqFHY14n/wUo/5EvwH/wBf1z/6AtAHyZ+0Z8ZrT45/F5PGlpoU2jxrZR2n2aWYSsSmTuyAP71eX6RerpniGw1Fo2kFrcRzlAcFgrBsfpVEnmkzQB+gtz+01p37Vek/8KB03wrdeG7rxCohTVbi4WdIfL+fJRQCc7Mde9Y//DtfxBx/xdLTf/Be/wD8VXx78O/H+ufDH4jaf428Ni1Op2DM0Iuo98fzKVORkZ4Nfoh+x9+0r8R/jj8QPEWjeNV0gW2n6elzD9htjExcybTkljkYoA9Z/Zq+Bl78Bvhrf+Fr3X4NZe6vjdieGExBQVC4wSfSvaq+Lf2t/wBqH4m/BT4u6b4c8GjRjZXOnLdOb21Mr7i5XghhxxX0f8C/GmsfEP8AZ58LeNPEAtxqWp2nn3At02R7tzD5Rk4HAoAvfFnwPN8Sfgv4j8C2+oJYS6taG2W6dN6xHIOSOM9K+I/+Ha3iH/oqWm/+C5//AIqvtD43+MtX+H37PvivxpoItzqWl2RuLcXCb4ywYD5hkZHPrX53f8PBvj3/AM8/C3/gvb/45QB6D/w7W8Q4/wCSpab/AOC5/wD4qgf8E1/EKc/8LS0zjn/kHv8A/FV7z+x38dfG/wAcfB/ibUvGy6YJ9NvIoIPsMBiG1kLHcCTnmvGf2i/2xPi58L/2mvEngPwzHoB0rTmthAbqzMkh8y2ilbLbx/FI3bpigD7M13wZLrHwLvfh+t8kMtxox0oXRQlVPk+Xv2+nfFfmx8cv2MNW+CfwgufHd545stWjguIbc2sVo0TEyNjO4selfo54l8XarpX7OOoeObMQHU4NAOpxiRf3Zl8jeMjPTPavh34XfGbxj+158QIfgt8Whp6+Gr2GS+kOjwm2n8yAb0w5LcZ6jFAHR/8ABNMn7L8RD1+ay/lNXq/xz/bN0n4J/F648CXfga81aWG2huPtUV2sanzFyBtIPSvJPjDKf2F5NJg+CSh18ViRtR/t3/S/+PfaECY27f8AXNnrnj0rofhd8G/CH7X/AMPofjR8Wm1BfEl1NJYSro8wtoPLgO1MIQxBx15oA5OX9kPVPGN+f2g4fG1na2l+/wDwlI0mS1ZpEUnz/JLhsE4G3OMVqah+0lYfteWL/ATSvC1x4YutfwU1W6uVuEh8r96cooBOduOvevLvGf7WvxY+Huqa98INC/sNvDujPPoVq1xZl5zbJmJdz7hltvU469q4v9isD/htTwoPa4/9EvQAv7RP7Lmpfs+6Doup3vi211tdUneBUht2hMe1d2eSc9a+w/8Agnj/AMmw6j/2Gpv/AEBK4/8A4KUceAfA2P8An/n/APRYrsP+CeP/ACbDqP8A2Gpv/QEoA+pPE3/Ik6x/14zf+i2r8h/2Sv8Ak9Twb/1+v/6A1frx4m/5EnWP+vGb/wBFtX5D/slf8nqeDf8Ar9f/ANAagD6//wCCjv8AyQfwz/2Gf/aTV+Z+TX6Yf8FHf+SD+GP+w0f/AEU1fmdQBYsD/wATW2/66p/MV+ynxsH/ABhD4q/7Fo/+i1r8a7D/AJCtt/11T+Yr9lfjb/yZD4q/7Fo/+ihQB8Lf8E7v+Ts7/wD7Fy6/9H29fqVX5a/8E7v+Ts7/AP7Fy6/9H29fqVQAUUUUAI33TRQ33TRTQGH4K/5Jr4e/7Blt/wCilrdrC8Ff8k18Pf8AYMtv/RS1u0gCg9KKD0oA/O//AIKW/wDI1/Dv/r0vv/Q4a99/Yq1TTbb9jPwzDcajaQyCW5ykkyqw/fN2Jrzj9vD4R/Ej4neJfBE/gLwnfa5HY212ly1rtxEXaIqDkjrtP5V8jD9lb9o5UCp8MddVR2DIB/6FQB+nV58GP2ddR1Ge/v8AwB4EuLq4kaWaaS2gZpHY5LE9ySc1D/woz9mr/onHgH/wFgr8y/8Ahlj9pD/omWv/APfaf/FUf8Mr/tIf9Ey17/vtP/iqAP1Z8IeEfhN4AkuX8FaN4X0BroKLg6csUJlC5xu29cZNfm7+3xc291+1m8trcRTx/wBlW43xOGGfm4yK4j/hlj9o/wD6Jlr3/fSf/FUx/wBlP9opzl/hdrjH1JQ/+zUAfpp8KZ5rX9hzw3dW0rxTQ+FVkjkQ4ZGEBIIPYgiviD9lL41fFvxX+1p4c0DxL8R/EmraXOZxLZ3d88kcmImIypODgjNfdXgrRtT8O/sZadoWtWclnqNl4YMFzbyfejdYCCpxX5g/steK/Dvgn9qzw94l8VarDpelWzT+ddTZ2pmNgM49yKAP2OuLy0s41a7uoYFPAMrhcn8aW3u7S7jMlpcwzoDgtE4YA+mRXw3+1brVj+0p4R0HRPgNejxpqOlXb3V/b6YTugiZdqs27HG7ivVf2KfAXjT4efAG90Xxzod3o+oyarLOsFzjcUKqA3BPHBoA981zWdPttE1ALqtrFcRwSYHnqGVgpxxnrmvxv8WfFr46a1p2q6N4i8ceMr3RZ2eO4try5maB03dGB4I4Fey/Gv8AZ/8AjdrP7V/ivxbpPgXV7jQ59aa7ivYyuwwhgd4+bOMAmvoP4/ftAfBHxF+yf4q8LaD460i71u401beGziVt7SBlyoJUehoA/MmG0uruYx2ltLO4G4rEhY49cD60XNneWbql3aT27MMgSxlCR6jNfSv7EXj/AMD/AA6+Omsaz4812z0fT5tFe3jmugSrSGaI7RgHnCtXo/7VXh/U/wBpL4gaJ4l+A+nt400nTLA2V7d6WoCwTmQuEbdjnawP0NAHtX7LnwS+EPir9lDwlr3iP4beGtV1O6gkM95d2CSSSESMAWYjJ4AFfB3jP4z/ABfu9d1/wePiJ4nm0Z7i404aUL2RomgLNGIdgOCu35dvpxX6i/sx+GNe8G/ss+E/DfifTJtN1W0gdZ7WbG6MmRiAcexFflp4K1fS/D/7aeja7rd3HaaZY+MI7m6uJfuxRJd7mY+wAJoA9C/Yz8DeHfEX7RzWHxC8M2d9o/8AZc8nlaxbAwiQFdp+cYzycV+mvgjwR8N/Bq3afD7w5oGkLcbTdDSYo08zGdu/Z1xk4z718fftl/HH4R+Pv2cV0PwL400zVdV/tSCb7PaBg+xQ2TyBxyK4j9hX4vfD34a2HjJfH/i600Zr2S3a2+1lj5gUPuxgHpkUAcH+3n/yeVqn/YOs/wD0XX6afCx0T4D+DpJGVVXQ7QlmOAB5C81+ef7SXw58bfH/AOPV58Rvg74eu/Fvha4tYLaLVLDHlPJGu11G4g5B4PFfUEfxy+FEf7O6/DE+N9OXxeugf2H/AGT83mi+8jyfI6Y3eZ8vXrQB0H7WPjLVdD/Zd1rUvAviWaz1uOaAQzaVc4nAMg3Y2HOMZzX5aeNvHvxQ8ZWlpB8QfE3iLWIbd2e2TVppJAjEAMU39CRjpX0N+z58M/iF8EPjzpXxF+L/AIcvvDPhOxjlS61PUCDFEzoVQHBJ5YgDit79un4tfDL4k+FvB9v4A8U6frMtndXElylopBjVkUAnIHcGgD0D9iL4R/C/xx+zZNrPjDwDoGuagNVniF1f2aSybAFwuSM4GTX0O/wH/ZvSYxSfDTwGkgOCjWcAIPpivLP+CfHH7KM//YauP/QUr5q+I37PHx01f9rXWvEumeA9ZuNHn8QfaortGXY0XmA7x83TGaAPo/8Aao+Cnwi8K/sneKte8NfDfw1pepW8cRhvLOxjjkjzIoJVgMjg1+cXgnxj8QPB2oXNz8P9d1vSLq4jEc8ukyvG0iA5AYp2zzX6q/tgqyfsR+LEbhlt4AQfXzUr5W/4Jvxxy/F7xl5kaPjSIvvKDj98KAPlDxn4s8c+L9Ziv/Huuazq1/HF5UcuqyO8ipnOBv5xnNdNoPxd+PGh+G7PSfDPjnxnZaTbR7La2sriZYY1z0QLwBk9q+sf22vgf8UPiJ8btJ1fwJ4JvtXsIdLWGSa1ChRJvYkckc4Ir1P4Q/GL4T/Cv9nzQPhx8RvFemaF4s0eya11HS7tT5tvLljtbAIzgjv3oA/PPVfjd8afE+jXPh7WfiR4q1WxvF8qaxnvpJEmXP3SpJz06V7D+xP4D8MeI/jlqln8R/Ctjf6YmlO8cetWwMSyb1wRvGN2M1wf7OMkNz+3H4NkQrJFJrjMrY4YHeQa+9v21/h34w+IHwN0zSPAPh651bUItWSeSG0ChggRgWPI4yRQB4Z+1xe6h8HPF3hzT/2f55/CGn6hZyzajD4SJgjnlVwFaQRcFgpIGexr2L9nvwL8NPiR+zf4c8Z/F7w34f8AEXjO/Fx/aOqeIIo5b2fZcyxx+Y0nzHEaRqM/wqvbFVf2Gvhj48+HXgfxdafELwzd6Rc3d9DLbJe7SZFEZBIwTxmvB/2pPgD8afGP7WvivxL4Q8CatqOiXTWht7q1KhH2WkKNt+bsysOnUUAfo3daVot34Wk0W8srSXR5Lb7O9tIoMLQbcbCDxt28fSvlL9prwn4F+FnwAu/F3wV0TRvDHi2O8t4IdR8NRpDeLE7YkVWj+baV6+1dN4h+Ovwp134AX3w20jxxp9z4tudEOkQaXEX817ww+WIV4xu38detfMX7OHw98b/Ab472fxC+NGgXfhXwpBaT20upakQYUlkTbGpwSck8DigD5s8b+OPiT4z+xH4heI9f1j7Lv+ynV5ZH8vdjds39M4XOPQVo+E/ih8Z/C3hqPSfBPjHxXpmko7Oltpk8qQhicsQF4yT1r63/AGsIV/aYn8Lv8A4h41XQ1uBqf9ljAtTKU8vfux97y3x9DXefs2+PvAvwD+BFr8OvjNrll4T8VQXk9zLpmoqTKsUjZjY7QRgjkc0Afnho011r3xb0yXxE8t/dX2rQ/bWvMu8zNKN+/PUnJzmv0t/aU+HPgP4Tfs36747+GXhHR/CXiaxMQtNY0e2W2uYN0gVtkigEZUkH2Jr89fFevaNe/tY6h4msr6GTR5PEv2xLpPuGH7QG3/TbzX3P+1Z+0H8GvHH7LHiPw14U8f6Xqmq3LQ+Tawb9z7ZVJxkAdAaAPPP2Nb27+PnivxNpvxqupfH1nplpFPYweImN4ltI7FWaMPnaSAATX3R4b8O+A/h5pjaL4Y0vRPDlnI5nNpaKlurMeC20Y5OOvtX5xfsKfE/wF8MvGXiy78eeJrPRIbyyijt3uc4kYOSQMA9q539tX4ieE/iH8fbPWvA3iODV9Oj0qKBp7YsFDhmJHOOcEUAfqh4hlin8CatLDKkiNYzFWRgQR5Z6EV+Q/wCyhNDb/tm+DpriVIo1vX3PIwVR8jdSa/S34HwzXX7EvhSCJWlnm8ObEUdWYxsAPqTX5mv+yl+0SLl3T4Xa2PmJBXZ/8VQB+sfi3QPhp4806HT/ABpYeHNetIJPNig1HyplR8Y3AE8HBxmuR/4UZ+zV/wBE48A/+AkFfmX/AMMsftH/APRMte/76T/4qj/hlj9pD/omWv8A/faf/FUAfpqPgb+zYrBk+HPgEMDkH7LBwaZ+0FqWij9k7x1Z2eoWOBosscUUUyHgLgAAH9K/M3/hlj9o/wD6Jlr/AP30n/xVH/DK/wC0eVIPwy14gjBBZOf/AB6gD0n/AIJ3f8nZ3/8A2Ll1/wCj7ev1Kr89/wBib4HfFf4cftH3mv8AjfwTqOjaa+h3FstzcbdpkaWEheCeSFY/hX6EUAFFFFACN900UN900U0Bh+Cv+Sa+Hv8AsGW3/opa3awvBX/JNfD3/YMtv/RS1u0gCg9KKKAG7cHNfOfxS/bN+G/wm+J+oeBvEGi6/cX9kEaSS0ijaM71DDBLg9D6V9GnmvyK/bb/AOT0/E4/6ZW3/olaAP1RPjXTP+FUf8J/5Fx/Z39mf2r5e0eb5Xl+ZjGcbsV498Iv2wfh38ZfiXF4J8OaPrttfywSXCyXkUax7UGTkhic18peDv20vGPiXQdD+Dl14R0WHTdRhh8PPfRySeckbgQmQDON2Dn0zXofif4IaJ+xXoD/ABx8G6zf+I9VtHGnJYaqqJCyz/KzEphsgDigD6R+OH7RHg74CwaPJ4r07VbsaqZFhFgivt2Yzu3MP71eO/8ADxX4Of8AQu+Kv+/EX/xdcB4Rnb/goBJdWvjwDwqvhQK9sdF+cz+fkNv83OMbBjHqa6kf8E3Ph3/0UHxLj/rjD/hQBLr/APwUG+EOq+EtV0y38PeKFmu7SWBC8MQAZkKjPz9Oa/NZzlyR0JzXc+LfA1l4d/aK1H4d297cS2drrX9mLcuB5hTzAm4gcZwa+oPjv+xN4M+E/wAA9Y8e6V4w1y+u7ERFLe5jiCNvcKckDPQ0AO/4Juc/FHxmO39mwn/yLX1J8Zv2sfAHwR8ew+E/FGk63dXctqt2r2MaMgViQB8zDnivzc+Avx+174A+I9V1fQdD0/VZNSt1t3S9Z1CANuBG01Q+OXxp1n46fEODxbrekWWl3ENoloIbNmZCFJOfmJOeTQB+vfh/xjp3xA+CFv410mGeGx1bS2u4Y7gASKrIeGxkZr8QNSONavO/79//AEI1+yP7N9ut5+xf4CtHJVJtBjiJHUAqQSPzrw2f/gnF8PLm7luG8f8AiVTI5cgRQ9zn0oA+IPgr8FvE3xy8cXfhfwreada3drZteu987KhQOqYG0HnLj8q/Sz9kv4G+KvgV8PNd0HxZe6bd3F/qAu4nsJGZQojC4O4DnIo+BX7JfhX4DeP7zxVofinV9UnurJrJ4r1I1UKXVsjaM5ygrl/2p/2qPFHwD8faJoGheGNK1WHULA3byXryKykSFcDaenFAGx8Sf21fhl8MPifqngfXNE8RXF/prqksltEhjJKhhjLg9DXyJ4+/Yw+JFl4S8SfFZtb8Pto621zr3kiWTzjBtabbjbjdt7Z614J8U/iFf/FP4r6v481Oxt7G61N1kkt7ckohCheCee1frP8AE4D/AIYI8Uf9iPOf/JI0AflV8HfhF4i+NfxCbwb4YvLG1vRavdb71mWMqmMjKg88175/w7r+Mhx/xUXhX/v/AC//ABFZn/BPr/k7Zv8AsDXP80r9UKAPhrwH8bfC/wCxx4Nh+CHxHstR1PXrKR76W40ZFktyk53oAXKkkDrxXxlous2viL9rbTteskdLbUPFcd3EsgAYK92GAI7HBr9HPjJ+xr4Q+NHxXufHes+Lda026ngit2t7SOMoBGMA5YZ5r8x9QX/hXPxyuV07/TP+Ed1thB9o483yJvl3Y9dozigD9Qv24FA/Yx8Rk/8APe24/wC2q1+SJbtX3V4c/aF1/wDbB8QxfAjxdoWn+H9K1gNNJqGlu7zxmEeYAA5KkErg13Q/4Ju/DojI+IPiX/v1D/hQB5T+y3+1r8Pvgn8EZPCHibSdcur1tQlug9lGjJtYLgZLA54r2w/8FFfg50/4RzxXn/rhF/8AF1k/8O3Ph3/0ULxL/wB+Yf8ACvgT4m+FLXwN8YPEfhCxuZbq20q+ktY55gA7qpwCccZoA+x/j7+2n8M/il+z7r/gbQtF8QW9/qCIsUl1FGIwVcMckOT2rG/4JtD/AIu/4z/7BEX/AKOFfNnwL+Hdh8V/jvoXgTVL+5sbTUXdXuLYAum1C3APHav06+An7LHhn4A+KtW1zQvE2q6rLqVqtrJHepGqoA+7I2jrQB70U5BzzX40/tW8ftk+Phyf+Jif/QFr9mK/Gv8AamjWX9tLx1GxwG1TaT/wFaAOS+DHjPTPh58fPC/jbWILiew0q9FxNHbAGRl2kYUEgZ5r9Af+HinwbJH/ABTvir/vxF/8XWBp/wDwTm+Ht5pNpdv4/wDEitNCkpUQw4BKg+nvVn/h258O/wDooPiX/v1D/hQBrf8ADxP4OH/mXfFfH/TCL/4uvo34Y/ELRvix8J9L8eaBbXVvp2piXyortQJF8uV4jkAn+KNj1r8uf2qv2fdB+AHirw9peg67qGqx6paSXEjXqopQq+3A2jpzX35+xUuf2GfAx/2b3/0vuKAPl+f9j34j/Dz4n3Hxi1jV9Bn0TRNTfX7iCCZ/PeCOQzEKCuN+0HjPWu38e/G3wz+2P4Ok+CHw2sdQ03Xr2VL+O41lVjtwkB3sCULHJHA4r6q+NnH7OPjr20O7/wDRTV+QPwX+LOrfBb4rW3jrRtMs9RuoIJbcW92zKhEi7Scqc5FAH158NpR+wWNRg+LC/wBrHxZsexOg/vRH9nyH8zftxnzVxjPQ1j+Pfgp4n/bK8ZSfG34b3un6ZoN3Emnpb6y7R3AeAbWJCBhgnpzWx4Qi/wCHgJu5/Hh/4RP/AIRDalsNF/efaPtGd2/zM4x5Ixj1NfXnwX+E+lfBX4VweBdH1S71K1iuJbkXF2qrITIckHbxxQB+fOq/8E/Pi9o+hXurXHiDwuYbSB7iRUnlyVRSxxlOuAa+TC3tX7t+Ocn4Y+JP+wXc8/8AbJq/G74B/DXTfi58etG8B6tqF1YWl+JC9xahTIu1C3G7jtQBd+CHwC8W/HjWNV07wpqGl2kumwpPMb92UMGbaMbVNez/APDur4yY/wCRh8Kf9/5f/jdeheL9Dg/YCtbfxL4Emk8VzeJ3NjPFrWI1gWMbwV8vGSSe9fSH7Mfxp1n46fCK58W63pFlplxDfvaCGzZmQqqqc/Mc55oA8W8N/te/D34FeEtP+D3ivR9du9a8LRDS7yexijaCSSPglCzAkfUCtT/h4r8HP+hd8Vf9+Iv/AIurnjz9gvwP4++JWteMtQ8ba/a3Oq3TXUkEEURRC3YEjOK57/h258Ov+ig+Jv8AvzD/AIUAexfBT9qfwJ8dPF194e8LaVrNpc2dr9qka+jRVK7guBtY881J8bf2ovAvwJ8T6bofirStZu59QtjdRtYxoyhQ23B3MOcis34Efso+F/gL401DxHoXifVtUmvbX7I8V6kaqq7g2RtA54qT48/sr+F/j54s0zXtc8TarpU2n2ptUjskjKspbdk7gTnmgDz+L/goj8HZZ0iXw74qDOwUZgi6n/gdfTHirxtpnhL4V6h48v7e4ksLGx+3yRRAGQptDYAzjODXyY//AATl+HtlG14nj7xI7QjzQrQw4JXnB49q8T8fftw+NfEPw8134Z3PgzQo7Ge2fSmuo5JfNCD5NwBOM4FAH2P8Gv2svh/8cPiFN4P8L6TrdpexWUl80l7GipsRkUjKsecyCvfR92vy3/4J3nP7WN+P+pcuv/R9vX6kgYGKACiiigBG+6aKG+6aKaAw/BX/ACTXw9/2DLb/ANFLW7WF4K/5Jr4e/wCwZbf+ilrdpAFB6UUHpQB8YftyfGr4l/CbxD4Lg8A+IpNKj1C3u3uUWFJN5Rogp+YHGAzdK/PPxr4z8UfELxjc+K/Ft89/q1yFWW4MYTcFXaOFAHQV+0/jfxB8LdEubJfiJqXhezllVzajW2hBZQRu2eZ2ztzj2qTQ9H+GHibRotZ8O6N4V1SwlJEd1Z2kEsbkHBwwGOKAPnnS/wBm34N6J+zXafEbTfB8cPiSz8Ppq0F758hKXKwCRXxuxwwBxjFfBvjv9o34wfErwfJ4Y8Z+LpNS0uSRJmt2gjQFlOQcqoPFfr18R9PluPgn4o0zS7Jnlk0e5hgtrdOWJiYKqqPwAAr8Xde+F/xG8LaM2r+JfA+v6Rp6sqNdXtjJFGGPQbmGMmgD7K/4JqAHUfH+f+edp/OSl/bB/aG+MHw0/aMfw34J8VS6bpg0+CYQLbxuN7Zycsp9KT/gmp/yEfH/AP1ztP5yV9i+L/FPwY0jxD9k8dax4NtdU8sHy9XeATbOx+fnFAH45aZrWreJvjbp3iHWp3udRv8AWIbi4mK7S7tKpJwBgc+lftZ4u8GeHPH/AIHuPCvivTxf6TdqnnW7MVDbSCOQQeoFcPbeOf2bZb2GKz8Q/Dh52dVjWN7XcWzxjHfPSvWVwVBHSgD83v23fgb8MvhT4C8MX/gHwyulXN5eyRTukrvvUJkD5icc18TBW6bG/Kv3t1LRtJ1iJItW0qyv0Q7kW7gWUKfUBgcVwniLUvgV4S1RNN8Uy+BNGvGjEgt79LaFyh6HDDpQB+XngX9p744+GLDQvCOieMprXR7NorWC2FtGQke4Dbkrnoa/YGwnM2mW8zyKWeJWY5HJIGa8f1bx5+zU2g3wt/Efw28428mzZJa7t204xjvmvySvvG/i/wDtO48nxfrfl+a+3ZqEuMZOMfN0oA/UL9tT4neNfhb8ENI1zwHrLaZqFxrCW0sqRrITGYpWIwwPdVryz9mnw9o/7VfgbWPFfx6tF8UavpN6LCyuZWMBigKByuI9oPzEnPWvHP2KvHOir8btX/4Wr4qtZNI/sd/JHiO7EkHnedHjaJSV37d3TnGauftt+OfDrfFLw5/wqjxVYx6f/Zjfah4buxHF5vmt98REDdtx15xQB43+0l4R0HwN+074p8LeFtP+xaRZTIlvArM4QGNSeTknkmu++F/7Q3xc8e/Ejwj8KvFniuS/8J63qFpoeoae0Eaia0kdYnj3ABhlCRkEH3r6w/Zs8d/BQfsw+Fh488TeDH8QeS/2s6xPA10T5jY3mTLE4x17Yr4H8VfC74o6V4m1vxVa+BvElnpdvdT30Wpx2UkcUUIcusqyAABQuCGHbmgD9WvAH7Pfwh+GPiw+JPBXheLTNT8lrfz1uHf5GxkYZiOwrwn9uL41fEb4T6j4Pi8AeI20pb+O4a52xJJvKlNv3gcdTX51f8Jv406f8Jfr3/gwl/8Aiq0tL8PfE34lrI+k6X4l8Viy4doklvPI3dB325x+OKAP1X/ZF8e+K/iT+zLYeKfGWqNqWqy3tzE9wyKmVV8KMKAOK/Kj4qK3/C8/GWFOP7bvO3/TZ6/Rn9krxd4W+Fn7M1h4R+JPiHTfCevw3tzNJpetXC2lwiO+VYxuQQCOQa9o+InhzwXf/A7xXrNloGhT/aNFurmK8jtIm8zdCzCQOBk5znNAH44eCvG/if4e+MrbxT4Q1FrDVrZWWK4VA+0MMHhgRyDXrH/DZH7R3/Q/3H/gJF/8TVb9kjUfC2l/tUaHe+MrrS7bR1huPOk1QoIAfLOM7+M56V+pXhq4+CnjKaeDwkngnW5LdQ0yafFbzGMHoW2g4zQB51+xt8RfGXxO/Z7l8R+ONWfU9SGpzQCdo1Q7FC4GFAHc1+av7QiMf2pvHhCn/kMz9B/tV+0un6Zpmk2pt9L0+0sYCxYx20SxJn1woAzWbfeFfBztPqGo+GtDduZZrieyiYnuWZiP1NAH5M/sbhh+2f4N4IHmy9v+mTV9u/tv/Fbx38KPhx4Y1PwHrraTdXmpSQTusavvQRbgPmB716hafEj9nPTb5bqx8W/DuzuYydssE9rG6+uCORXyx+3/APEHwL4y+FfhK08J+L9F1ueDVZJJYtPu0mZFMWASFJwM96APZ/2LPih4z+KXwW1XW/HWt/2nfQam0EcrIkZCBFOMKB3Jr8//ANql2T9s7x5Ih5XU9yn/AIAtcl4M8M/F3WdGlufAOk+LruwWXbI+jLOYxJjofL4zjFc9q1lrth40ls/FEF9Bq0c6rdRagGEwbI+/u5z060AfU/7PX7Tvxv8AFP7RngrwlrvjCa60a7vVtp7c20YDRhDxkLkdB3r6r/bT+JnjX4WfA/TNd8Daw2l382qpbvMsavlCjEjDAjqBXr9hpPgTwv4MsvEd9pPh/SYbO0jmk1CS2ihEPyD5jJgbevWvkr9vH4kfD/xf+z9pOneFfGmh6zdpq6StBY3iTOq+W43EKeBzQBX/AGZtKsP2sfDOva38erf/AISu+0O6jtNPmcmHyYnQuy/u8A5IzzX2h4M8H+G/h94JsvCHhOyTT9Isd/2e2Dltm+RpG5Y55Z2P418M/wDBP34geB/BvgHxnb+LPF2jaJLcahA8MeoXaQtIojIJUMeRmvDv2rPiNfan+1/4svvB/ji7udFkaz+zS6ZqLm3bFpCG27G2/eDZx3zQB+s+taRp3iDw5e6HrEIuLC+ge3uIiSoeNhhhkdODXin/AAxt+zlyB4AgJ/6+5v8A4qun8aXVzH+xlq95FcSpcDwm0gmVyHDfZc7g3XOe9fnn+xt8SpdI/alsLzxv46ntdIFhdK8mq6iwg37PlB3tjOelAH6SfDf4N/Dr4S/2gPAXh9NJGolDchZXfzNmdv3icY3H867zAx0rz/8A4Xp8Gf8AoqXhP/wZw/8AxVdX4f8AEmgeKtGXV/DOs2Or6ezFFurKZZoyw4I3KcZFAH5dfGD9qP46af8AFnxn4TtPGc6aPFqF1Ypb/ZoyBDuZduduenFfPvgzxn4k8AeM7TxT4S1BrHVrXcIZ1QOV3Ag8EEHgmv118d+K/gPLoniPSptY8CPr0lvcW/2dmtzctcFGAXH3t5Ygeua+A/2a/h14l8D/ALSOg+JPih4Lv9D8MW4l+13+vWRhtIsxsF3tINoyxAGe5oA9Y/Zn1O9/au8Qa7o3x8lPiix0S3judPjlHkeTI7FWIMe3OQB1rH/aM8ceKP2YPilbeAPgdqLeGvDs9il/LZxIJw0zMwZtzgnoo4zitf8Abf8AHXgM+D/Co+EvinQ47oXkv2z/AIRq5jjcpsGPM8kgkZ6Zr0z9hGwsfFn7Od9qPimyttcvE1eWNbnVIxcyBQqYUM4JxyeKAPj3/hsn9oz/AKKDP9PssP8A8TS/8NkftH4/5H+4/wDASL/4mtX4t/B34hN+1t4i1TTfhvrv9gjXfOSeDTX+zCAOCWBC7dmM+2K/QuLx3+zOkCJJ4j+GoYKAQXtMggUAfPP7FHx4+KvxU+L2u6R488Sy6pZW2mefFE8CR7X8xRnKgdiam/bb+OvxT+FXxP8ADmleAvEkul2l1prTzRpCkm5/MIzlge1fR+nfFP8AZ50idp9J8beALCVxtZ7W6tomYehKkcUuo/FP9nvWJkm1bxv4Bv5IxtV7u6tpSo9AWJxQB+Zsn7Yv7RksTxP4+uNrqVP+iRDgj/drwy4lnubqa6uNzSSuXdsdWJyT+tfuXpHh/wCG2v6NBq+iaD4X1CwuF3Q3VrZwSRyD1VguDXBftC+EPCdp+y147urXwvo0E8ejzMksVlErKQOoIGQaAPh//gnf/wAnZ3//AGLl1/6Pt6/Umvy1/wCCd/8Aydnf/wDYuXX/AKPt6/UqgAooooARvumihvumimgMPwV/yTXw9/2DLb/0UtbtYXgr/kmvh7/sGW3/AKKWt2kAUHpRQelAH54f8FLf+Rs+Hf8A16X3/ocNX/2av2uvhF8LP2cNF8FeKZtWTVLN5mlFvZmRPnkLDDZ54NUP+ClnPiz4d/8AXnff+hw1xvwR/YlHxg+Cul+PT48Ol/bnlX7L9j8zZscr97d7UAfTf/Df3wC/5+df/wDBef8AGuH+LHxi8IftcfDmT4N/CN72bxLdTx3yLqUJtovLhJZ8uTjPt71+e/irRf8AhG/HOseHvtH2j+zr2a087GN/luV3Y7ZxXb/AT4uf8KT+Mdv46Gjf2t5VtLb/AGbzfLzvGM5welAH37+xr+z78Qfghd+K5PG8WnxrqaQLb/ZLgS52Ft2cdOoriP2rP2VPip8X/j6/i7whBpT6e1jDb5uboRPuXOeD9ayP+HlL/wDRLl/8D/8A7Gj/AIeUv/0S5f8AwYf/AGNAHnHh39g/476Z4w0nUbq20IQW15DPIRfqSFVwTgY54FfqJECIlU9QMV8H6P8A8FGW1fxJp+lH4ZCL7Xcx2+/7fnbvYLnG3nrX3irZQE9xmgB1fEX7W/7L3xR+MvxstPE/g230x7CLTY7VmuroRNvDMTx6civtzNDDKmgD8pv+GAfj9/z7aB/4MF/wpf8AhgL4/f8APtoP/gwX/Cvoz4g/t2N4H+Oes/Dv/hX32z+zdSOn/a/tu3zMMBu27ffpX2PaTfabKG427fMjV8Z6ZGaAPxu+LX7MXxN+C3g618SeNYtMjsrm6FnGbW6ErGQqzDIHQYQ14yRzX7N/tGfA5fj38OLDwodfOjfZNQW+8/yfN3YjdNuMj+/+lfMX/DtYf9FR/wDKf/8AZUAfAFfpbd/tU/Cz4m/A+T4LeGJtVfxP4h0X/hHLFJ7Qxwm6mh8hAznou5hk9hXJf8O1VHJ+KJ/8F/8A9lXR/D/9gD/hBfit4b8aD4jG8/sXUrfUPs/2Lb5vlSK+3O7jOMZoA+S/ip+yz8VPg94DHi3xjBpSacbhLXNrdiV97Zx8oHtX0z/wTVz/AGZ4/PbzbT/0GSvp79oL4N/8Lz+Eq+Cjrn9j4vYrv7T5Pm/cyMYyOua+WDcn/gnyfsSp/wAJt/wlv73cf9E+zeRxj+LdnzP0oA8Z/bzOf2zNV/7B1n/6Lr9CYSP+GG1/7Er/ANsq+W1+BB/bVU/Hg+If+ETN/mw/ssQ/advkfJu35HXrjFfaSeCSnwOHw9+35A0X+yPtez/pj5W/b+uKAPxd+G/w68RfFP4hWfgvwsls2p3Su8YuJRGmFUsct9BX2T8FdLuv2ItS1bWvjeEgtvEsSWth/ZJ+1sXiJZt2MbRhhVg/s8f8MdKPjyPEv/CUnRv3P9l+R9n83zv3ed+TjG7PSgav/wAPA/8AiQtB/wAISPCn+meaG+1fafO+XGPl2425/GgD7D+FXxX8K/GLwO3izwc12+npcPalrqHyn3qATx6ciuq16ym1HwpqdhbAGa4tZYY9xwNzIQP1Neb/ALPnwZ/4UX8KH8Gf25/bG+9ku/tPk+V98AbduT/dr1odKAPypn/YE+PslzJItpoOGckf8TBemfpTP+GAvj8vP2XQPx1Ff8K/VjFeI/tJ/H0/s/8AhDRdb/4Rz+2/7Su2tfK8/wAry9qbt2cHNAHgfwc8eaF+xj4Nufh18Z2uIdZ1C5OpwLpSG6j8kqFGWGMHKnivN/HP7NnxK+PXxO1T41+AotMfwt4iuBqFjJeXIhm8oYBLJjg/KeK7QfDn/hvQf8LSOp/8IYdL/wCJR9i8v7V5m359+75cffxj2r7G+GngX/hWXwL0jwJ/aH9of2TZNbi52bPM+8c4ycdaAPmrxn+0h8OPjP8ACrUfgT4Mk1KTxXrlqNItEurYxQGYYzukPAX5DzXzn/wwF8fv+fXQf/Bgv+FeNeCPHP8Awrb9oiw8dCw+3/2Rqklz9m37PN5YY3dutfo9+zr+1y3x6+Jd74T/AOEM/sYW1i155/2rzd2GVduNo/vfpQB8jf8ADAXx+/59dB/8GC/4U5f2A/j8rAm10DAI/wCYiv8AhX2T+0p+1Kf2ffEuhaUPCX9tf2pbSXBc3PleXtcLjoc14cP+ClLMQP8AhVw5OP8AkIf/AGNAH1f8SLGfTP2PfEem3QUT2vhaWCQKcgMtttOD9RX4pV+2XxQ1D+1v2S/FGq+V5X2zwzNc+XnOzfblsfhmvxOxQB6n8H/gB8QPjgmrN4Gg0+QaV5f2j7XcCHl923Gev3TX6f8A7K/wx8T/AAi/Z3tPBni5LVNSivbidhbS+am13yvNfN//AATT4tfiJ/v2P8pq++cg80Afit8Sb+20r9sXxDql1uEFp4okuJNoydqXG44HrxX1f+0j+178Ifih+zlrvgrwxPq76nemIxC4szGnyyKxySfQVueN/wDgnyvjH4j654q/4WObX+1L2W88j7Du8vexbbndzjNYP/DtUf8ARUT/AOC//wCyoA/P/v0r9Rf+CeX/ACa/qP8A2Gpv/QErzr/h2qP+ion/AMF//wBlTT8U/wDhhJj8IRpH/CYi7/4m/wDaHm/ZtvmfLs24bps6+9AHtvjz9sH4QaL4m134cXlxrH9tRPJpjBLImPzmGwDdnplhzXx037Avx7lcypa6CFclhnUF6Hp2r2TTP2Qh8bdasvjx/wAJn/ZP/CRzprZ0v7L5nkbmDeXvyM9OuK+uPi149Pwq+Ces+OBp39pHSoFf7MH8vzPmC9e3WgD84f8AhgL4/f8AProP/gwX/CvIfi98FfGfwT8Q2Gi+NY7JLq+tzcxC0nEo2BtvJHfIr64/4eUsB/yS4f8Agw/+xoHg8/t/H/hPTe/8IV/wj3/Eq+y7ftfn7v3m/OVx1xigD6W/ZKx/wxp4D/68D/6G1dp8YPDGp+NfgR4r8J6IIjqGp6dJbW4lfau9hxk9q+Nf+Gr/APhmEn4EDwePEP8Awin+hf2p9p8n7T/Hu2YOPvY69q6f4dft+N4++K/h/wAGf8K6Fn/a16lp9o+3bvL3HGcbRmgCH9kf9lv4o/Br473fizxnb6Wmny6PNZKbW7Er+Y8kTDjHTEbV9vAYXFApaACiiigBG+6aKG+6aKaAw/BX/JNfD3/YMtv/AEUtbtYXgr/kmvh7/sGW3/opa3aQBRRRQB5N8Yv2d/h/8cL/AEi78bDUi+lRyx24s7jyhiQqWzwc/cFfF3xL+O/jr9lj4kX3wV+GD2A8M6OEktRqMHnzAyqJGy+Rn5mNfpSelflH+2Z4P8War+2H4lvtM8L6xeW0kdsEnt7OSRGxCo4YDHagD6k0L9i/4NfEHwxp3jrX49a/tXXraPU7zyLzYnnTKJH2rjgbmPFaP/Dv74Cf88/EH/gf/wDY12aeOvDWlfseLaxeLtMs9XtfCoRYReok8My22Nu3OQ4YYx1yK/LT/heHxhH/ADUzxR/4MZf8aAPcv2yP2ffAPwNtPCkngldRVtUa4Wf7ZP5uQgTGOOPvV237Kf7Knwt+MPwEXxd4uTVTqBv5rYm1uvLTauMcYPPNaf7Dzt8Y7zxgnxXY+M005LdrNdd/0sW5YvuKb87c7RnHpXNftWwfEnwF8fn0X4O23iTQvDpsYZRaeHY5YrbzTnc2Ixt3cDNAHzz4l8N6d4O/a2ufCukiQWOmeJFtYPNbc2xZ1Aye5r9V/wBovx/r/wAMP2bdb8a+GGtxqdksPlG4j8xPmkVTkd+DX5QaF4T+Il58UdL1vW/DXiOWZ9ThuLm7urOXn94pZ3Yj8STX6SftY+IdB8U/sjeJND8Na1p+sanOsHlWOn3CTzSYlUnaiEk4AJ6dqAOQ/Y7/AGjviL8b/G/iLS/Gr6c1vp9nHPD9kt/KO4vg5OfSvsLOR6ivzl/YFt5/A3xF8WXfjOCTw7b3GnxRwzauptUkYSZ2qZMZNWP2x/GvxOuPjrZP8KPEXiO50T+zIw7+HZpJYPN3NkExZG7GM/hQB9G+Kv2Mvg94x+Jmo+OtXXWv7Vv7s3sxiu9qeZnPC46cdK+goIVt7aOBM7UUIM+gGBX4lXnxj+Nen30tle/EPxdbXMLFJIZr6VHQjqCCcg0tl8YvjbqV/HZWHxD8X3VzKdscEN9K7ufQAHJoA/TT9r74xeL/AIK/B3SvEng1rNb261ZLKQ3cXmLsMUjHAz1ygqn+x58avGXxt+G2v6340exa6sdSFrEbSHy12GMNyM9cmvnn9j6x8efEH4xato/xpsNe1/Q4dJe4gtvE0EssCXAljCsolGN+1nGR2Jr7ksIPhl8M4n0uw/4RzwslyfPa2R4rXzT93ftyM9MZoA7DJYV+dngv9sz4xa9+1JofgC/m0VtIvPEsWlS7LQLJ5LXIjOGzwdp61xn7R3jL41zftNeKZPAGv+MJvDrTp9jk0eSZ7Ujy1zsZMqRnPTvmvsTxv8MPB+n/ALK2ueKdD8D6bb+L4fDEt9a39rZKt4l6LYusiMo3CXfyCOc0AXv2sPir4r+DvwGXxd4Pa1XUDqMNqftUXmpscNnj1+UV+ZHxi+Pnjv44TaVL42bT2bTFdbc2kHlcPgnPPP3RTPEFz8ffFekf2V4kHjvV7LeJPs17FcSpuHQ4IIzXCar4f13QjEut6Lf6c0uTGLyB4t2OuNwGetAH6o/sF5/4Y00r/sI3n/oyve/G+r3Wg/DPxDrllsF1YabcXUW8ZXekbMM+2RX4maF8TviJ4X0ZdI8OeNdc0qwVi621nePHGGPU7QcZNftF8PR/bfwK8Mf2x/p323RLb7T9o+fzt8K7t2eucnNAHwR8Mvjr43/ap+I1n8F/im9g3hrVVeW4GnQeRNuiUum1snHKiuu+M2l237D+naXrXwT3Jc+JZHtb/wDtY/aRsiAZdg42nLGvsrRPhX8N/DWsx6v4f8D6Fpl/ECEubSzSORcjBwwGelHjvS/hrqdvZL8RrTw9PEjsbX+2vL2hsfNs398elAHm37JvxY8VfGP4Fy+LPGD2jaiuoy2o+yxeWmxQpHH417vnsK5vwXp/gfTfDzW/gC20aDS/NLFdI2eT5nGfucZ6VR8V+OPCln4e1mzXxbpEGpR2syJD9tjWVZNhwNu7O7OOKAOyyfSvib/gpJ/ySDwYf+ovJ/6JNeQ/sy+I/jrfftZ+G7bxZqXjaXRXnm85dQ+0eQV2NjduGMZxjNe2/wDBQ7Q9b1z4TeDodF0i+1GWPVpHkS0gaUoPJPJCg4oA+NPhL+078TPgt4SufDvg2TTBZXNwbpxd23mNvIA656YFegp+3z8eLiRYHl0DbIdhxYgHB4OOa94/Yf8AhF4a1T4H6tL8Qfh5Z3GoLqrLE2sacPMEexem9c4zmvoG78C/s3abqMllfeHvh9aXcRw8MyW6SIevIPINAHl1r+wd8DNVsYNUuk14z3ca3EhW+wCzjccceprgvi/4A0D9i7wbbfEr4NrcLrd/dDS5v7Vk+0x+SylzheMHKDmvuaARLaxrAFEQUBAnTGOMe1fKH/BQHR9X1v8AZ30e10fS7zUJ11mNjFawtKwHlvzhQTjmgD4A+MPxx8bfG/VtM1Hxs1i0+nQtBAbSHyhtZtxyM8nNebKMOp9xX3h+xN4L8BW/grxUnxf8N6LbXZvYTZjxJbpE5j8s7jH5oBIz6d6+dP2qrTwxY/te+LLXwdFpsWiI1n9mTTdvkDNpCW2bePvbs475oA/TzxwQP2JtYJOB/wAIe3P/AG61+Yn7LXwy8NfF39omy8GeLRdHTJbK4nb7NL5b7kTI5r9cPDFjZ6l8ItE0/ULaK5tbjSLeKWGVdyyKYVBUjuDUGg/C/wCHXhbWU1bw54K0PSr9FKLc2dokcgUjBG4DOCKAOW+DvwB8B/A5NWXwQuoAaoYzcfa5/N/1e7bjgY+8a+Zf2pf2r/ir8If2iLvwZ4Sk0ldNisbedRc2vmPudMnnPTPat39vLV/ihpU/ggfDq88S26yLd/ajovm/MQYtu/y/+BYz711H7K3w/wBM8dfs7Wmv/F3wjFrniZ724jkvPENp5l0YlbCAmQbsAdKAPoD4aa/f+Kvg/wCGfEuqeX9t1LTYLufy1wu90BOB2HNdSTjr0r8jviZrHx+0P4xeJ9H8K3fjuz0O01OeGwtrAXCwRQiQ7FjCjAUDGMV337KfiL46337VXhy18Zah43m0dxP56an5/kH902N28Y64oA/TPJrxT4sfst/DH4y+NofFHjFdVN9HbrbL9lufKXYpJHGOvJry/wDbt1X4kaZ4N8JP8OrrxDBO97MLk6L5u4rsGN2ztn1rpv2JdR8dan+z9eT+P7jWp9SGqyqjav5nm+XtXAG/nGc0AfM+r/tRfE/4Q/GGb4MeEpNL/wCEa0DUl0izF1a+ZN5AcKAz55OCea/Qbxx4I0b4kfDbUPB/iVZ207Uogk4gfY+Mg8HtyK/H39ouWSD9rnx5NC7JImtSsrqcFSCCCK9L/ZZ+K/xM139rDwdo+s+O9fv7Ca4ZJbW4vXeN12HgqTjsKAOu/a+/Zn+GvwT+F2i694MXUxd3mo/ZpPtdz5q7NhbgY65FeK/CH9pT4j/BPw5f6L4KfTRa304uZvtdt5rbwoXg56YFfrj430z4f6npMEXxCtdCnsFl3QjWPL8sSY/h38Zxmvzr/bU8D+H7j4neHj8IvC9nc6eNOYXTeG7YSxCTzDgOYgQGx69qAPcvAX7NPw3/AGiPhzpXxn+IKamfEviSL7XfmxufJhLglflTBwMKK73wl+xN8GPBfjnSvFmiprg1DTLhbm3Mt5uXevTIxyK6X9mSyv8ATf2MPCFle2txaXcWmuGhmQpIh3P2OCDX5t614s/aYHiTUFt9W+I3lC5lCBDc7Qu84xx0oA/Y3oelKOlfnr+xHrvxl1L9o+9t/H9/4vn0saHcMiauZvK83zYcEb+N2N2Pxr9Ch0oAKKKKAEb7poob7popoDD8Ff8AJNfD3/YMtv8A0UtbtYXgr/kmvh7/ALBlt/6KWt2kAUUUHpQAhPHWvJfGf7SPwY+H/jS58L+LvF0Gn6tahTLA0LsV3AMOQPQisX4//tNeG/2ftT0Kz1/w7qeqtq8U0sTWTovl+WUBDbvXePyr8xfj/wDE3TPi98etX8eaVpt1YWl6kKpb3LK0i7IwpyV46igDB8WM3jD436z/AMI6WvBq2szfYgp2+b5sx2demdwr0c/scftE5P8Axb64/wDAiL/4qvU/B37F3jLw1oGh/GO48X6LNpunQQeIXskik8540AmMYJGN2BjPrX058GP2yfCHxq+KkHgbRvCWs6bdS28twLi7kjZAEGSPlOeaAOO/Yb+DPxH+E974wfx54dk0lb9LcW2+RX8wqX3fdJ9RXuvj39oT4Q/DXxYfDnjXxVDpupiJZzA8LudjdDkA+lepHocV8cftJ/seeLvjb8a28aaN4r0bTbY2cVt5F3HIzgpnJyvHegD6euNQsfGnwhutU8Mut7batpckllIq480SRnYRnpnI618Dfsx/s2fGjwJ+1H4f8U+KvB89hpFqZvOuHmRgu6NgMgHPUivQdK/bQ8H/AAQ0W1+EOt+Eta1PUfCkY0i5vbSSNYp5IvlLoGOQCR3q3/w8k+Hf/RP/ABJ/3+h/xoArf8FIgF+GHgvaAD/aUvTj/lnXTf8ABPIbv2YdRLAH/iczYLDP8CV5/wCLvEtv+33ZW/hHwJbyeFbjw451CebWSJEmVxsCqI8kHPPNS+FPifpn7C+jv8JfG2mXXibULyQ6st5pDLHEqPhQhEmDkbCfTmgDzH47/stfHLxb+0n408S+H/BM13peoapLcW06zRgOhPBwTVn9nn9l743eDP2m/B/ijxJ4Kms9KsL7zbmdpoyEXYwzgHJ5Ir2T/h5H8O/+if8AiT/v9D/jSf8ADyT4d/8ARP8AxJ/3+h/xoA+1QqjkKAfpXw7+258DPil8VPiv4d1XwH4Zm1S0tNLNvNKkqoFcys235iOxzV7/AIeR/Dv/AKJ94k/7+w/40f8ADyP4ef8ARP8AxJ/3+h/xoA6D4M/Gz4ZfA74IaH8Lvif4jh0TxXosTRX+nyRNI0LM5YAsoIPysD1719W2V1bahp1vfWsglguIlljfH3lYAg/ka/PPX/2YPEv7U/iC5+PHhjxHpeiaV4lYT2+n6ijvPCEHlkMUypOUJ49a7q2/4KBeA/CdpF4XuvAviCefSUFhJNHLEFkaIeWWAJ6ErQB9YeP/AIg+Dvhl4UHiTxrqcemaYZlt/PaMsN7ZwMAE9jXxL+07BJ+1fe+Hp/gLH/wlUWgpMmotD+68gyFSg+fGc7W6Vp+Kvi9pH7cGhj4MeC9Ju/DWpLINW+3auyyQ7IcgpiPJyd459jXsH7KX7OXiH4AWviSLXtf07VTqzwtH9iR12bAwOd3+92oA/Lnx14D8U/DjxdJ4X8Y6W2m6rFGkr27MGIVxlTkcV+z3w91Gz0f9m/wxq2oS+VaWnh62uJpMZ2oturMfwANfNP7Rn7GvjH40fHW98daN4s0bT7W4tYIFguo5C4Ma4JJXjBr6ZXwXej9nsfD43cBvRoH9kfacEx+Z5HlbsHnGeaAOd8FftJfBv4heMbfwt4S8XxajqtwrNFbrC67go3HkjHSvI/24vhL8QPit4Y8I23gLQpNVmsbueS4WORU2BkUA/MR6GvIvDn7PWv8A7H/iCH47+Ltc0/xBpWjhoZbDTEZJ3Mw8tSpcbeCwJ9q+nPgF+054a+P+qa1Y6D4d1PSn0qGOaRr2RGEgckADb6YoAzv2Nvh34w+GX7Pcnh7xvpTabqTanNOIHcOdhCgHIJHY18mfEP8AZg+OOt/tW6z4r03wZcS6Pca/9rjufPQBovMB3Yznpmv04/zzXyV44/b38C+BviNrXg++8E6/c3GlXT2sk8MsQSQqcZAJzigD6vt4hFaRIVUMqAHj2rkfiN8VPAfwq0mz1Lx5rUel2t5MYIJJI2fe4GSOAe1eIfCz9t7wZ8VvivpXgTSvB2t2N3qLMqXFzLGY02qW5AOe1dL+1T8A9e+PvgnQdE0HW7HS5NNvXupHvUZlcNHtAG3vQB6f8PfiX4K+KPh+fW/A2rx6nYQzeRJKkbJhwAcYIHY1+T37ULMP22fG4DH/AJCw7/7K1+j/AOy98D9c+BHwv1HwxrusWOqT3V+btZbNGVQpRVwd3fivBPjF+w743+IPx38SfEKx8Z6FaWmo3X2uO3nilaRAFHynHGfloA+39D/5FfTf+vWL/wBAFXiFI5AP1r5O+Gv7bXgvxf8AE3QfhjaeD9btr66nXTlu5ZYzGrKCCxwc4+U16/8AHP426N8CfAVp4q13R77U7e5u1sxFZsqsrFS2fm4xwaAPjj/gpNlfiV4G25A/syfpx/y1FfPHg39mv4z+P/Bdh4v8K+D5tQ0e93mC6EqKH2O0bcE54ZGH4V1H7Vf7QGg/H/xT4d1XQdD1DSo9MtZLeRLx0YuWfdkba++v2LT/AMYKeB/9y+/9LrigCvoX7WXwF0Dwtpuhar46hgv9PtYrS5iMEhMcsaBHXhezAir/APw2T+zt/wBFBt//AAHk/wDia/LCbw7P4u/aEufC9rPFbz6pr8tnHLKDtRnnKgnHOBmvqD/h258Rc8fEDw3/AN+Zv8KAPun4c/GD4dfFo37eBNej1YacUFyViZfL352j5gOu0/lXeYAA2gAV83fspfs4eIf2f4fFCa/r+m6qNXNuYvsSOuzyw+c7vXePypnxo/bJ8IfBT4rT+BdZ8JazqN3DbxXBuLWSNUIkGQAGOeKAOwvP2ofgZp3jSbwneeM4E1eK7+xPbm3fIm3bducY616J4x8YeG/h/wCDrrxV4rv49P0u02ia5KFgm5go4HPUivxmufEdv4v/AGol8VWdvJb2+p+JEvI4pMFkV7gMAccZGa/Tn9tcg/sW+Ksf3rf/ANHLQBZP7Y/7OjD5vH9sfrbyf/E0o/bH/Z0HA+IFsPpbyf8AxNfm38BP2e9f+P8ArOr6boOuafpcmmQJNI16jsHDNtAG2vdP+HbnxEHP/CwPDf8A36m/woA4v4l/s8fF74rfFzxD8RvAvhGbVPDevXr32nXqyognhc/K2GIIz71ofBz4HfE74I/GzQvif8TPDUmieFdFmM9/qEkiOIUKlQSFJJ5IHFfo38KvCN54C+DHhvwZqF1DdXOk2KWss8IIR2XuAecVn/G74f6h8UfgVr/gXS763srrU4RGk9wpKIQwOSBz2oA+LP22Pjx8Lvin8I9C0fwJ4pj1S9ttU8+WJI3TanlsM5IHciu+/wCCb+G+DPi7dyf7YTrz/wAsRXlp/wCCbnxE/wCigeG/+/M3+Fdf4R8X2n7A+nT+BPHdpN4quvEEg1SC40YiNIkUeWVYSYOcgnigD74AUDAAH0rK8R65o/hXwtf+I9cnS102wha4uZyudiL1OBWH8OfiBYfEf4QaV8QNOsLiztNRtzcpbTkGRACRgkcZ4r5T8SftfeEvjXa6n8DtG8K6xp2qeJS+iQX93JG0EMjkqHYLyVGM8c0AfRvw/wDj/wDCX4n+K38OeB/FEOpalHbtdNCkLoRGrKpbJA7uv516gOlfIH7MX7Ifi34F/Ga58Za54o0jU7aXS5rAQ2cciuGeSNg3zDGMRn8xX1+OBigBaKKKAEb7poob7popoDD8Ff8AJNfD3/YMtv8A0UtbtYXgr/kmvh7/ALBlt/6KWt2kAUHpRRQB+d//AAUsyfFfw74/5dL7/wBDhr4Swea/cPx/8Hvht8ULqxufHvhW01qSxV0tmuCw8oOQWAwR12j8q4l/2U/2b43KSfDnREYdmkcH/wBCoA63wXolv4k/Ze0Dw/eSSR2+oeHILWR4/vKr24Uke+DXnnwi/ZA+HnwZ+JUXjbw5q+t3V9FBJbrHdyoY8OME4CivddMi0jSdItNJ01raG0tYlgghSQYRVACqOfQAV4p+2D418W+Av2Y7zxD4J1W503VUv7eJbi3Xc4RmO4cg8UAe9k18VftPftdfEL4L/HJvBvhrSdDurJbKK58y8jdn3NnI4YelTfsN/Fz4i/Ea+8Yr8RvFF5qa2iW5tftm1NhYvuxwOuBX0D40+CXwZ+Inif8A4SDxn4V0nV9S8tYftE8pDbV6Dhh60AfPfh/9jr4c/Grwtp/xa8TaxrttrHimBdWvILORFhjllG5ggKkgZPc1pf8ADuv4O/8AQw+KP+/0f/xFfKvxL/aD+L/w8+L3iTwN4I8dX2leHdF1CWx06xt9hjggRsIi5B4Aruf2W/2ivjH41/aj8OeHPF3j6/1DSLnzvPtp9gR8RMRnAHcCgDu/iP4dsv2ENLs/Ffwqkl1a88RSGwuU1w+YkcaDeCgTac59TXyB8ZfjH4k+N3j2DxZ4ntLG2u4bVbRY7NSqbVJOeSefmNfsH45+HHw++Kmn2th410Ky123tJDLDHK5IjYjBI2n04r8yP21/h94O+G/x/stC8EaFb6Pp8mlxztBBnBcswJ5J7AUAe5/B/wDYc+F3xA+A/hXxrq+ueIYb7V9Pju5o4JUCKzDkKCp4rtv+Hdfwd/6GHxR/3+j/APiK+H/Dv7Rfx58MeFrHw/4c8c6xZ6VZQiC1t4o1KxoOgGV6Vp/8NU/tJ/8ARRdd/wC/Sf8AxNAHqv7V37KvgL4G/CPTPE/hbVdZuru61RLJ1vZFZAhjdiRhRzlBVT9kz9l7wN8dvh5ruveKtU1i0ubDUFtIksXRVKmMNk5U85NdN+y94k8T/tI/FTUvBfx1vLnxdoNnprajb2eoptSO4WREDgqBztkcfjX3j4D+Gfgf4ZaRc6Z4F8P22jWlzL580UGcO+MbjknsKAPgvxj+0x40/Zh8aXvwO8D6XpF9oPhthBa3GpRu9w4YCQlirAdXI6V1vxD/AGMPhtZ/ADxL8V49a146umhz68ITKnk+d5Jm242527uOvSvpvxX+z58DfGHi288ReKvBek32rXbB7m5mkKu5AABOG9AKtfHS0gs/2Q/iBYWMQSGHwtfQxRpzhRbOFA/ACgD8kvg78XvEHwU+Ip8ZeGbOxur020lrsvVZk2vjJwCDngd6/SD9kX9oXxh8e7TxPN4rsNLtDpTwLCLFGXdvDZ3ZJz0FflJ9ju8/8es//fs19/8A/BNwi00vx6LoiAtLa4EvyZ4k6ZoA2f2mP2wfiJ8HPj/eeCPDmkaHc2MFpBOsl5G7OWdcnkMOK+wPBOs3XiL4a+H/ABBepGtzqGnQXcqxjChnjViB7ZNflv8At4SJL+2Rqjxurr/Z1pypBH3Pav0P0nWm0r9jWz1HT9QjgvbXwgs0EiOpZJFtMgjPcECgDovir8NdE+LvwwvfA3iC5u7awu3jd5bRgsgKMGGCQR1FfHfxJ0q3/YMtLDXfhU8mrXHid2tLxNd/eKiQgMpTZtwSWPWuS/ZN/aD+Mfjv9qTQ/Dfi3xzf6ppdxFO0ttMF2sVjJHQDoRXrf7fngjxX460bwFpPhLQrzVbr7bclktoy2wFF5Y9hQB65+y18X/Efxr+CUnjDxPaWNterqEtqEslKptUKRwSTnk964rxl+wl8LfG3j/V/Fuqa74ijvNUuXupo4ZYwisxyQuV6V0X7Hfw18W/Cz9nc+HvGdgtjqUuozXXkBwxVGCgZx34r6DoA+a/hn+xb8NPhb8UNM8c6HrOv3F/p5ZoorqVDGxZSvOFB6E1b/a1+O3ir4EeBPD+t+FbDTrufUb97WUXyMyqoj3AjBHOa9T+K+l+ONa+Eer6d8ONXTSfEska/Yrx22iNgwJ5wcZGR0r82fjr4D/a4v9Jt7T4oJqviTTLGUzwy2wWdEYjBYbAD0oA3/wDh4p8Yv+he8L/9+ZP/AIulX/gob8YLlxbv4f8AC4WU+WSIZMgHj+/Xd/sU/An4ZfEP4L6vqnxA8EW2pajb6q0CSXYdXVNinGMjuTX0uP2Tf2eUkDL8MtLBU5HzScHt/FQB4b4g/Zj8EfA3wHd/tAeGdT1e88RaBb/2xbW17IhtnlbGQyqoO35z0NfK3xo/ar8ffHHwRa+F/FGl6La2lvdC7V7KN1csFIwcseOTX6za7ofhbxL4OufCuuw2l5pF1CLee0kk+V0GPlPOewry3/hlb9mzt8O9D/7+t/8AFUAfEf7I/wCzP4K+O/hPxJqvivU9XtJtMu4oIRYSIoYMhY7tymuu8Z/tF+Mf2VPHF98APAenaXqHh3w3sW1udURnuH+0It0+8qQDh53A46AVc/ap1i6/Zn8VeHtJ+Al9/wAIfYazaSXOoQacwZZ5UcKrNuzyAcV6/wDAT4R/Dr44/s6+H/ip8VPC9p4k8X6wtw1/q10WEk5iuJYI87SBxHFGvT+EUAc7ffsmfD7wh4Lm+O1hqutTa/p9mfE0dtLIhtzcBPP2kBc7Nxx1zivGP+HinxiP/Mu+F/8AvzJ/8XXlvjL9on41Pfa94IXx3qTaGs0+mrYgLt+zhjGI+mcbQBV/9kLwJ4a8c/tOWPh/xxoceoaO9hcyPBdBlQuqZU54xzQB9xfsiftD+Mfj1F4rk8V2Gl2n9ktbCH7BGy7vM8zO7LH+4K1/i5+yB8O/jL8S5vG/iTV9btr+WCK3aOzkRUAjGBwVNel+Afhl8MPhcl8vgPRNO0UXxQ3P2eT/AFmzO3OSem4/nXxL+198ePjH4F/acvdA8DeM9S0/R0sLaRILVVZA7JljnB5zQB6be/sF/Cnwlptz4r0/XvEkl3pETahCkssZRniHmKG+XOMqM18tfFH9s34k/Fj4Yah4H1/RtBt7C+KGSS0icSDawYYJY9wK5S9/ap/aBvLC4sL34k6rJBPG0MsbKg3KwIYH5fQmnfsseFfDXjX9qPw74c8XabBqGkXIm862nJCNtiYjOCO4FAFH4IfH3xX8B9W1XUfCmn6ZdS6lCkMovkZgoUkjGCPWvaD/AMFFPjFj/kXvC/8A35k/+Lr7M/4ZW/Zs/wCieaH/AN/m/wDiqP8Ahlb9mzP/ACTvQ/8Av63/AMVQB3nwk8Wah45+B/hjxhq0UEV7qtgl1MkAIRWbrtBPSu0BzX5YeM/jZ8XfAP7R2ofDzwV4s1LTPCel6wthYafbIDFDbiQAIpIPGCe9fev7RvibxD4S/ZZ8TeI/DGoTWOsWtqjwXMAy6sWUEjj0zQBzP7WPxv8AE/wM+GukeIvC1jp91c3mofZHW+RmULsLZGCO4rwr4b+ErD9uzSL3xz8VJ59Kv9BmGmWsWh4jRo2HmEtv3EnJNc5+y5rniH9pP4jat4V+O1zceLtGsLD7baWuortSKfeF3jaBztJr7s8B/DLwN8MtKutN8C+H7bRrS7lE80UGcO4GAeSe1ADPBXgXS/hr8H7LwRos9xPYaZaPDFJcENIw5PJH1r8kfgn/AMnt+FffxKv/AKNNfstNcWZV4Jp4RkFWRnAPI6V5VpH7O3wH0bxha+JdI8E6Pb6xb3AuYbmORt6y5zuHzdc0AeuiikXpS0AFFFFACN900UN900U0Bh+Cv+Sa+Hv+wZbf+ilrdrC8Ff8AJNfD3/YMtv8A0UtbtIAoPSikP3TQBx/jT4p/D34d3FlB448X6Zocl6rPbreSbTKFIDFeO24fnX54ftE+D/in8V/2gtX8c/CPTde8R+E71IVtNS0eRmt5SsYVwuCOjAg+4NfR/wC2D+zh4/8AjxrnhK68F3Wiwx6TBcx3H9p3DxEmRoyu3ajZ+4f0rlPh9+0D4H/ZP8A2fwO+JttrN14l0YvJcy6JbpcWpErGRdru6MeGGcqOaAPmTwZ8Iv2gvDnxF0HxB4l8KeLbLR9P1CC6vrq5dxHDCkgZ3f5vugAk1+jNz+0f+zvewGG8+Jvhe4iJyY5pN65+hFeNa1+278H/AIi+Hb7wDoFh4qj1TxBbvpdo13ZRJEsswMaF2EpIXLDJAPFfPH/Du/47/wDQT8F/+DCb/wCMUAenftXPH8abbw1H+zmR4lk01pzqg8M/KYA4Xy/M27euGx9DXzQPgT+090/4Qjxtz23vz/49X3R+x/8As7ePvgPdeKZPGdzos41RIBB/Ztw8uNhfO7ci4+8PWux+LX7W/wAMPgz4/bwf4ssvEc2oLbpc50+1jljKt05aVeePSgD8kNS0XXbXxfPoOq2V0mtJcm2mtpuZfOzjYf8AazxXZa58FPjL4G0KbxPrngbXtEsLXHmX0ieWI9xwPmByM5xX0pN+yb8Tvin8X0+Nfhq98Ox+HNe1RNdtIry6kjuRbvIJAHQRlQ+OwY/WvqL9tDK/sVeK1PUC3Bx/11SgD5G/YY+K3hrwZ8QPFN18RPG8emW1xYRx2zalcuQ7iTJC5zzirv7WHhbxF8fPjXaeMPg3o91400KHTo7OTUNJXzIlmVmLITxyAQfxr4ur9RP+CeH/ACbDqX/Yam/9ASgD1z4E+DbXw9+zB4MsPFXhqzs9Ts9JjW9ju7VPMjZR82/g8iqbfHT9mKORo5PG3glWUkEbE4P/AHzXH+P/ANs/4S+F/HOu/DfUbDxO+sWsz6bI8NnE0Pmn5chjKDtyeuK+Upv+CfXxyv53vodS8GiOdjKga/mBAY5Gf3PXmgD9A/AvxJ+DvjHXptO+HniLw9qWoxwGWWLTVUOsWQCTgDjJH5ir/jH4tfDf4e6lb6d418ZaXol1cxGaGG8k2s6A43AY6ZFfEfwt+H2t/sP+LLj4m/GKSzvNG1S2Oi26eHHN1OJ3ZZQWWRYwE2xNzknOOK8b/a6+N/g745/EbQte8G22rQWthpxtJV1KFImLmRm4Cu2Rg+ooAxf2mfHieIv2pfFeseEvFc95o88yG3ns7pxE48tQduD0zmv0q8DfHj4Ma54e8OeFoPiHoN9ql5bW1ktiZdzzSsir5eCOSTxg1+M4619r/Br9iX4v+Hviv4E+Id9f+Fn0my1Ky1aWOK9labyVdZCApiALbR0z170Afoivhzw6c/8AEh0v/wABY/8ACvg3/gornQNV8CjQSdLEsN15gsf3G/BTG7bjOPev0FQ5FfK37YX7Ofj348ah4Xm8F3Wiwrpcc6z/ANpXDxZLlSNu1Gz932oA/LK5u7q8uDPd3M1xKeC8rl2P4mtTT77xRql3b6Lp2o6ncS3LLbw2kdw58wt8oQLnHPAxW98VPhb4j+D/AMR5/BPiuWwl1OGGOdmsJGkjKuMrhmVTn14r7w/ZO/ZBt/B4sPiV8QPsWoapNFHdaZaQlnS2V1DK77lH7znp29aAMn9kD9k7xj4F8d2XxQ8ds2lXdvFIlvpBAMnzrtJkPQdelfdW0E5IBI6H0oOB2pBnNADsDNLTR0xnmlJ4oAMCkZEdCrqGU9QRkUuaM0AQ21naWastpaw26sdzCJAgJ9TjvRd8WM57+W38qmqOVPNheMnAdSv6UAfhRrfiLxAvibUVGu6mALqUAC6f++feqI8R+Is/8h7U/wDwKk/xr6x1/wD4J7fGe48VajcaVq/hOWyluJJIXnvZUcqWJG5REQDz2Jryz4w/sr/Ej4IeC7bxR4wvPD81lcXS2iLp108sgcqTyGjUY+U96AOI8L/Dr4p/FK1nvfDHh3XPE0Vk4illiJm8piMhfmPGRzX6Mfs6fE3wD8If2ZvDXw3+JvizTfC3ivS1uVvdI1KTy57cy3Ms0e8Y43RyIw9mFfMv7IP7Svw++BPg/wATaZ4ztddmm1K8iuIDptskoCqhUhtzrg5rxr9oj4haF8VP2l/Efj3wzHeR6XqRtjAl7GI5R5dtFE25QzAfMjY56YoA73w98Ffidpf7RVj461nwHqsHhSHXhqdxqc8IMC2nn7zKxzymw5+lfRv7XPxd+Dmv/sy3+n/Dnxh4fn11r62ZE0oiOcxh/mwVAOMdea+hvHH/ACZLrAP/AEKDf+ktfkp8J/hZ4j+MXxHg8E+FZtPh1KaCS4Vr+Ro4tsYy3Kqxz+FAFjwZ4U+MHxEF2fA9l4l10We37QbOZ28rdnbu+bvtP5V+mX7IngPWtB/Zms9P+I3hl4NdF/cu6arCrzbC/wApJbJxjpzXhvwolT9g9NUh+NGb1vFhjfT/APhGv9L2C33CTzfM8vb/AK1cYznnpX2H8KPin4c+Mfw4h8beFLfUIdNmnkt1W/jWOXchweFZhjPvQB+X3xh/Z8+MU/xk8Za5YfDTWjo7ajdXMVxFABH5O9mDDB+7jmvAoLm4tLlZ7S4lglX7skTlWH0I5r9UPG/7Z3wmOua/8L/sPij+2pJJtFWT7HF5HntmIHd5udm4jnbnHavjH4l/sa/Ff4U/DXUPG/iW/wDDEumWOwSrZXkskp3MFG0NEoPJHegDwr/hJPEX/Qe1P/wKf/Gu68I/D/44+PdDfWPBujeKdasEkMLXFpM7KHGCV+915FTfBj4C+Nfjtq2qad4LuNHhm02JZpzqU7xAqzYG0qjZORX6Z/so/B3xX8Evgzd+FfF8+mzXsuoyXStp8zSpsZVA5ZVOePSgDnfhV8Uvgp4L+DPhnwv8Q/E/hvTPFem2McGpWmpBTcwTr95ZCQTuH1r1DRfjh8FvGmuQeGdE8eaBrF7eHZFYxyeYZT1xtIwelfGfxc/Yb+Mnjr45eKfF+jah4UjsNU1CS6gW5vpVkCN03AQkA/jWn8B/2Kvi78NP2g/DfjbxDfeF5NN02dpZls7yWSUgoR8qmIA9fWgD7S8TeKfhz8MNPh1fxPqGi+Gre5fyI7iVFhDt125A59at+DviB4M+IOmT6h4J8SWOt2tvJ5Ms1o+5Y3xnaeOuDXyv/wAFHP8AkgvhjjH/ABOen/bJq8P/AGRf2nfhz8C/h5r2h+MrPXp7m/v1uojpttHKoURhTuLSLg5FAEX7R/wk+Peu/tO+Mda8MeE/Fdzos135ltcWrMImQIuSuG6da8a+C3jC90D9pHwjfeJ/El5Z6fZatEbyS6uX2RKrfNv56Cv188E+NdJ+J3wqsPGPhyO7i0/VrZpLdbxAkgByvzAEgcjsTX5pfEX9iP4v+E/D3iPx1qeo+FW0uxWa/lSG8laXy9xOAphA3YPTP40Afo/4R+Mnwv8AHviB9E8G+ONI1rUFha4a2tJdziMEAt06AsPzruR0r8t/+CeGP+Gs7/0/4Ry6/wDR9vX6k0AFFFFACN900UN900U0Bh+Cv+Sa+Hv+wZbf+ilrdrC8Ff8AJNfD3/YMtv8A0UtbtIAooo6DNACHpXyh8Z/2JNK+MHxj1Lx9dePbzS5L5Y1NrHZrIF2IF+8WHXHpX1cWyOAa/PX9pz9q740fDH9pfXPB3hLXLG10m0SFoYpbCOVhuiVjlmGepoA+VvC+iJ4a/ay0jw7FcG4TTvE0VoJmGC4juQuSO2cV+sH7Qnxbufgl8F7nx1baLFq8kV1Dbi2klMQO84zkA9K/JPwDq15rv7SvhzW9SdXvL7xBb3E7qoUM7zqzEAdOSa/ST9vfn9ji/wD+wnaf+hmgDwz/AIeVa6f+aWad/wCDF/8A4itbTvgza/tw2f8AwuzVtdl8I3DMdM/s21iF0mIej72IOTu6Yr8/ACDnpivY/hr+1B8XfhL4LHhXwVrVla6YJnuPKmso5jvbGTuYZ7dKAPo64/bV1X4G3cnwetPAlnrEHhRjo8eoS3jRvciL5d5UKQpOOmaksv2ldQ/a5vk+Auo+FbbwxbeIPv6rb3DXDw+V+94QgA52Y696+H/E3iLVPF3i/UvE2tzJLqOo3D3NzIqBAzsckhRwPpWh4D8d+I/hr47svGHhS5ittWs93kyyxLKo3KVOVbg8E0AfdP8Aw7V0LqfinqP/AILk/wDi6+mPgB8ErX4EfDW48IWevTawk1494biWEREFgBtwCf7teEfsYftC/FD4z+O/Emm+PNWtLy2sbGOaBYLNISrl8EkqOeK+zqAPxh/aPufsX7avjy8CBzDr8koU99rA4/Svoq2/4KSa5b2cNuPhdp7eWgTP9oPzgY/uV83ftODP7YXxE/7DU38xWf8AALwjofjz9pHwl4P8SwPcaVqV55NxFHIY2ZdjHAYcjpQB6X+0H+1vqXx8+Hlj4UvPBlpoqWl+t958V00pYhHTbgqP7+fwq5+zL+yjp37QHgXWfEF54wutEbT74Waww2qyhwUDbiSwx1xXoP7Y/wCzd8KPg58F9K8ReBdHvLO/udXSzkknvZJgYzFIxGGPXKjmvSf+CbxH/ClPF/8A2Gl6f9cVoA+FPjR8PIfhV8b9c8A2+pvqMWmSLGLqSPyzJlA2SoJx1r6i0f8A4KMa5pHh6w0pfhhp8os7aO3Eh1BwW2KFz93vivqrxv8Asj/BP4h+PL/xj4o0K/uNWv3D3EseoSxqxACjCg4HAFfl74H8JaFrX7WGg+B9Qt3k0a78URaXNCJCrNA1yIyu4cg7e9AH6Afs6/ti6n8dPjA3gm88EWejxixlu/tMV20pyhHy7So65r60BGK+I/jd8M/CP7JPwxHxU+CdnPpPiZruPTTc3k7XieRKCXXy5MjJ2rz2r5y/4bs/aM7eJ9M/8FcP+FAH278Qv2SPDfxJ/aXt/iv4g8Q3DQRCAPo4t1KSCIYGXz0J6jFfREMUcEEcEMYjijUKirwFA4AFeO/sw+LPiB47/Z/0/wAX/EW/hudS1GSSSIRW6whYQcJwvByOa9loApatq1ho+kT6lqNwsNtCpd3bsBXzb4r/AGmdSkvJbbwnp0UNurYW5uOWf3C9hW9+1Br11Z+HNJ0KBykV5Izy4PUKBgfrXn3wP+Fml+O57zUtbMjWNqwRIkbbvbqcmvosvwdCnhvreIV/I+Az3NsbXx6y3APlfVnrnwJ+IPiTxzDq76/cRSm3ZBGI4wuMg1l/G/4meLPBfi2xsdBuoYYZbfzGDxBjnOK9S0Lwz4P8BwPHpVva6aJ8Fsvgvj6nmvnj9pK8tb3x7pr2txHMotcExsGx8x9K46fsq+KcoRtFl53WxOX5NySq/vU1qnruYn/DQHxK/wCgla/+A60f8L/+JJB/4mVrj/r3Wu/+Cnw08IeKfhoNU1rS1ubn7Q6bySOBj0rz744+F9F8J+PrfT9DtBbQNahyinIJyea6oPDzqOkoao+SxMM4w2BjmEsQ+V269z6U+E/iPVPFXw0tNY1eRJLqUtuZF2g4PpXcjpXmHwC/5Itp/wDvP/6FXqFeJXSVSSR+rZNUlVwVKc3dtHOeOtc1Xwz8N9c8QaJpS6rqFhaSXMFiz7BOyjO3cOma/Lr9oL9rfVPjx8PbTwlfeC7XRVtb1bvzorppSSqlduCox96v1klhjnheGVA6OpVlPQg8EV+d/wC2l+zv8LPhd8KrXxj4N0W5sdUv9YEUzNdPJHtZXZgEJwOR2rI9M8t/Zj/ZasP2g/DOvarfeLrnRG0u6jt1SK2E3mbk3ZJLDFe8D/gmxoSfOPilqBxz/wAg5P8A4uvkL4WftBfE34L6VqGn+AdVtLODUJVmuBNaJOWZRgEFgccV6Cv7df7Rbna3ifTADx/yC4f8KAPX0/bB1Txjer8AH8FWdpb6i48LHVRds7xqT9n87YVwT3xmtO/+Bdl+xPYt8d9L1+fxdc2RGnrpdzCLZG+0fIWLqWIwOcYrv9X/AGZPhL4Y+EV18ZdH0a9h8XWWlHxDBdNeyPGt4IvOD+WTtI387enavD/gv8XPG/7VnxWt/g/8Zb+31TwrdW8t7LbWluto5lhXfGfMjAYAHt3oA6nS4m/4KEPJPrLDwSPBwCRraf6X9q+08nO7bt2+T2z96odQ+Od3+xLen4E6T4fg8XW1mBqI1S6mNq7Gf59pRQwGOmc19efCn4E/Dv4Lpqi+ANNubL+0zGbnz7p592zdtxuPH3j0rC+JH7Lfwe+KvjuXxh400W9u9VliSBpYr6SFSqDCjapx0oA+cY/2QdM8Y2C/tByeNbq2udQj/wCEpbSVtFeNGP7/AMnfnJH8OcV5R8ZP23tW+L3wd1PwFc+ArPS4r8xlrqO8aQptcNwCo9K/S/T/AAno2m/D+LwXaQOmjw2X9npEXJYQ7NmNx5zjvXhH/DCX7OYHPhnVD7/2pN/jQB8B/s7ftD3v7Puu63qVl4Zt9abVIEgMctw0Qj2sTkYBz1r9Lf2b/jZd/Hf4WXPi+80GHRnhvntPs8UxlBCqDnJA9a+K/wBtH9n74Y/Bfwl4XvvAWk3dnPqF3LFcNPePOGVUBGAx45rxf4ZftMfFn4Q+EpfDXgfWLKz06Wdrlo5rKOY7yACdzAnsKAP2fyPUUZHqK/JT/huz9o3H/Iz6Z/4K4f8ACk/4bt/aM/6GbTP/AAVw/wCFAH0//wAFHf8Akg/hjn/mM/8AtJq/M6vWfih+0d8VPjH4ctND8davZ3lnaT/aYkhs44SHwRklRzwa8nIIPagD9k/2Sv8AkzTwH/14H/0Nq9E+IfhGLx98LNe8Fy3rWcerWb2jXKKGMYYYyAetea/sqyNF+xJ4KlThk0x2X6hnr5I+Gf7X/wAcvE/7TegeC9W8QafJpN5rYspol06JS0RcrjcBnOB1oA+jPgB+x9pvwI+Kc/jOz8a3WsvLp8tgbaW0WIAO8bbshj/zzx+NfTQGBSA44OacDkUAFFFFACN900UN900U0Bh+Cv8Akmvh7/sGW3/opa3awvBX/JNfD3/YMtv/AEUtbtIApD900tFAHxJ+3fe/Fuz8Q+CB8NLjxfFEba7+1/8ACPm4ALB4tvmeVxn72M+9eh/s0fDvRvFn7N2ia38V/BFnrXimV5lurzxJp6z3rqJCEDvMpc4XAGe1fTGBSHjkUAfPnxB039nXQ/h74lm0W0+G2n69Z2Fw1s1qLOO5guFRtpTb8yuGxjHIIr8rtc+JXxC8S6S2l+IvHHiHVrJ2DtbX2oSzRkjoSrMRkV9BePf2NP2gNc+KniTWdN8JW0tne6ncXMDm/hXcjyMynBbjg15p8Qv2ZPjD8LvBUnizxp4dhstKjlSFpkvI5SGc4XhSTQB75/wT38G+EfF1945Hirwxo+ti3jtTCNRtI5/LyXzt3g4zgV9k6t4N/Zt0HUDYa54Z+GWmXYUOYL22s4X2nodrAHFfKX/BNT/kIeP/APrnafzkq3+13+zT8X/ip+0K3ijwT4dgv9MOnwwCVruOI71zkYZgfSgD6h8Q/Cj4Nz/DHV9V0j4eeDJI202aa3urbTLcg/umKsrKvPrkV+NNjpWpazrA0/SNPur+7kJ2W1pC0sjY5OFUZP4V+zvhLw/qnhT9jyy8Na3AsGo6d4Za2uYlYMFdYCCMjg1+a37GP/J63hXn+K4/9FNQB7F+wdbXPw4+Iniq8+INvL4UtrrT447ebXUNikzCTJVWl2gkDnAr7t/4Wl8NMf8AJQ/Cv/g2g/8Aiq8I/bW+Dvj74w+B/DOm+A9Jj1C4sb2SadXuEi2qUwDliM818Xf8MP8A7Rv/AEJ1r/4MYf8A4qgCD41+CvFfiX9r7xV4g0PwprGsaLe66ZoL6zsZLi2uIi4+ZZFUqykd84r70+NPwy8MeH/2X/EWt+APAWmab4sttOSSwvNF01Ir2KXKgmJo1DhsZ6c9a5j4YftGfCj4Q/DDw38IfHmvzWHizQLaPStQs0tZJVinXgqHUFSMnqDivo/xV4w0HwX4CvvGXiG7a20exhFxPOsZcqhIwdo5PUUAfBf7IGi/EPxr8Z9U07426R4k13Q4dIea2t/F1tNcWyT+bGA6LOCofaWGRzgn1ql+2/qN/wDCX4reHNL+Ft7ceC7G90o3Fza+H5DYRzyCVlDusRAZsYGT2r6X/wCG4P2csc+Mrr/wXzf/ABNfO37Q3hnWP2v/ABjpPjH4DW6+INI0ezOm3s07i0Mc5cyBdsuCRtYcigD5O/4XV8YP+io+MP8Awbz/APxdfql4P/4Zxh0PQdekk+GkWuLbwXTXzPZrcrPtVjIXJ3B92Tnrmvz8/wCGH/2jR/zJ1r/4MIf/AIqs3xF+x98ePCvhDVPE2ueFbaDTdMtZLy6lW+iYpFGpZjgNk8A8CgD7M/bX1jR/H/7NC6H4E1ax8Tamuq28xsdFnW9nEYDAvsjLNtGRk4xzXkn7FXgvwbo+n+LU+NfhbRtPeWS3+wDxdZxwlwA+/wAr7QBnquce1cJ/wT6GP2t2/wCwNc/zSvpT9tP4G/Ef4v634MuPAejRahHpgnFz5lykWzcyEfeIz900AfWOl2em2GjW1no9tbW1hFGFt4bVFWJUxwFC8AY6Yq0eKo6FbTWfhbTbO4QJNDaxRuoOdrBACPzFXjQwPmb9qn/j+8Pf7sv9K3/2XAP+EE1b/r7/APZRXP8A7VP/AB/eHv8Acl/pXQ/suf8AIiat/wBff/sor6arplEf66n5vh3/AMZPL0/Qh/aM0PX9WutFOjWF5dBA+/yFJ259cV4Q3gfxq5y/h3U3I4G6JjX2z4g8X+GvC7wjX9Wt7Ezf6sTHG7FYn/C3fhv/ANDVp/8A31XnYavWhBKELr0OrOuHcFjMVKpWxPK3bS6MT4B6ZqOkfCcWmp2ctpP9pdvLlXacHHOK8c/aTljf4q26q4LJZqGGenJ619Q6Lruj+I9JN/oeoRXVsSUEsRyMivkP41eE9W8OfEWe51G9kvor/MsVw/XH90/SjBS5sRKU9H2MeK6P1fJqdCiuaCt73kj6D+AYI+Cunkj+J/8A0KvUK82+COuWWs/CWxW0gS3a1HkSRL2Yd/xr0kVwYi/tZXPr8kcXgKPI7rlQV8ff8FFP+TbdF/7Dcf8A6LevsGvkn9sTTrv4x6bafBXwDGNR8Z2M0esz2LsIVS22su/zGwpOWHGc1ieqeNfsKWXwgu/A/i7/AIWXB4NluVvofsv/AAkAty4TyznZ5vOM9cV9Zto/7KuDtsPhLnB6LYV+U/xR+Dnj74PanYWHj3SY9PuL+JprdUnSXcqnBOVJxzXBoATj3oA9M8SfEr4m6j4t1jw1pnjrxPdabPeTWdvptvqMzxSRbyqRJGrEFduAFAxjFev/ALGmga74D/ar0/xD430XUPDekpYXUT6hrFs9nArtHhVMkgCgk9Bnml+En7I/x10v4reDPF954Wt00mDULS/ecX0RIhDK5baGz93tX25+1p8PPFfxR/ZrvfCXgzT0vtVlvraZYXlWMFUfLHcxA6UAekf8LS+Gn/RQ/Cv/AINoP/iqQ/FH4aHj/hYfhX/wbQf/ABVflv8A8MPftG/9Cda/+DGH/wCKo/4Yf/aN/wChOtf/AAYw/wDxVAGL8Uvi/wDE9vjz4rtfDvxL8UGxbV50s4rHVpjGUMhCCMK2MdAMV6n+zT4m+NWmftMeH7v4n6744svDKed9qn8RT3MVmp8ttodpiEHOMZ74r5t0XRNR8NfHbS/D+rwiG/sNbgtriMMG2us6hhkcHmv1u/ad8D+JfiN+zP4g8I+ErJbzVrsw+TC0ixhtsisfmYgDgUAfOX7edzb/ABI8G+ELT4ezx+LJ7S8mkuItCYXzwqUADOIt20E9zX5/6voOt+Hr0WevaRf6ZclQ4gvYGhcqe+1gDjiv0g/Yn+AvxO+DvjDxTfePdDi0+C/tIordkuY5dzK5J+6TjivBv+Chx/4yf0//ALAsP/ob0AfYXwE+Ffws1L9lzwTq+s/D3wrd3U2kxSz3V1pkLs5xyzMV/U10+n+FP2ZtW1OPTtL0D4XXt5IcJbW0FlJIx9lAyaj+BlrNe/sS+ErO3UPNP4dESKTjLNGwAz9TXx7+z5+yl8bfAf7Tfhnxd4l8L29rpNjdNJPMl7E5VSrAEANk9RQB2n7fngHwN4T+Cfh288L+DtC0a4l1fy5JdPsY4GZfKY7SUAyM9q539hiy+Dd18LPEr/Em38Fy3w1NBbnXvsxk8vyxnb5vOM56V6H/AMFHP+SDeGP+wyf/AEU1fEHwy/Z9+KXxg0K81fwHoMWoWtnMLed3uY4trld2MMRnigD9ctM8cfB7RdGi0jSPGPgqw0+FdkdpbajbRxIvoFDYA5NePfGSP9n/AEv4F+LtZ8Gn4d2niWHT5Z7G80t7RLtJxyrxuh3B89COa/L3xZ4M17wR48vvB3iO1W21eylEE8CuHCucEDcOD1Fey237E37RF1ZxXUHhC2aKVBIjHUIRkEZHG6gD1X9g/wCInj3xX+09faZ4n8aa/rFmugXMot9Qv5Z4w4mgAbazEZAJ596/SQDAxXwb+xz+zf8AFv4S/tBXfifxx4fhsNNk0aezSVLqOXMjSwsBhWz0Rua+8RnHNAC0UUUAI33TRQ33TRTQGH4K/wCSa+Hv+wZbf+ilrdrC8Ff8k18Pf9gy2/8ARS1u0gCiig9KAEJwOK+VfjH+23oHwe+L+peAb/wHqeqT2KxsbqG9SNX3oG4UqSMZxSfte/tJ+OfgJrvhS08Iadod3Hq0FzJP/acEshUxtGF2lJEx985zmuL8C/s+eDP2tvBNt8dPiPqGtaf4i1pmjuLbQ5o4bVBCTGuxZEdhwozljz6UAfWf/CbwD4L/APCxPsEv2f8Asj+1vsYcbtvleZs3YxnHGa/PD9ob9s3Qfjb8ErjwLYeBtR0iaW7huPtU94kqgI2SMBQea/Rc+C9M/wCFVf8ACAGe5/sz+zP7K83cPN8ry/LznGN2O+Ovavmcf8E6Pglj/kYfG3/gZb//ABigD5I/Zc/aR0n9nu68Rzal4XvdbGrLCqC2uFh8vYWPO4HOd1fR3/Dyrwn/ANEs1n/wYRf/ABFeG/td/s4+CPgJbeGJfB2o65dnVWnWcanNHJt2Bcbdka4+8eua7H9l79kT4bfGr4GDxl4p1fxJa3xvpbby9OuIUj2rjBw8THPPrQB2Wt/8FGvCureGNR0pPhjq8bXdrJbhzfxkKXUrkjb7187/ALGBDftq+FGHc3B/8gtXAeMvBOk+Hv2k9U+H1lNdvplrrn9mpLKy+aY/NCZJC43YPp+FfpZ8MP2MPhd8K/iTpvjvw7rPimfUbEMYo725heI71KnIWJT0PqKAOq/aE/aC0z9n7w7pGr6l4au9bXUrhrdY7adYjGVXdkkg5rQ+AvxtsPjv8N7jxfp2g3OjRQ3jWht7iZZWJUA5yAP71O+NnwF8IfHjQdM0nxff6vaQ6dO1xEdNlSNizLg7t6MMY9hV34NfBrwx8EPAs3hTwpe6ndWU1y12z6jIkkm5gAcFEUY49KAPl/4qfsN+I/Fvxt8SfE+38f6XbW95fvqi2MlnIzqow2wsGwTxjOK4f4u/tyeHvHvwL8Q/DW38AanZXF9afYlvJL2N0Qqw+YqFyR8vrX6MXkCXdhNayFgk0bRsV64IwcfnXybP/wAE7/gpcXUk8niHxsGkcucXlvjJOeP3FAH5dnrxX6U/8E3efgl4uz/0Gl/9ErXjn7WH7Knw8+Bfwj0vxR4S1TxFd3l1qiWTpqVxFIgQxSMSAkanOUHevZP+Cbv/ACRTxf8A9hpf/RK0AdB8V/25/D3wp+L2s+Ar3wBqmozaZIsbXUN6iLJlQ2QpUkdcVwt7+2v4f+OWnT/BjT/AepaRd+M0Ph6HUbi8SWO1e6HkrKyBQWClwSARnFfMX7YX/J6Pjb/r5j/9FJX1Sf2Rvhv8KvhKvx08P6t4kuPEXhnSl8TWdte3ET2r3MEQuEWRViVjGWUAgMDjuDzQB037OH7HevfAz4yHxtqPjXTtYhNjLafZ7e1eJsvtO7JYjAxX11gHrzX5f/8ADxX43D/mXvBP/gHcf/H6+pP2Q/2hvG3x7s/FE3jDT9FtG0p4EgGmQyRht4Yndvds/dHTFAH07TTXm2i/FKG+/aT8TfCm8S3in02ytr60YZDzJIuXzk84PoOleknnpQw6nzN+1R/yEPDv+7L/AErf/ZcP/FC6tnvef+yiuf8A2qf+P/w9zg7Zf6Vwvwz+MU/w40S502LRUvhPN5vmNLsxxjHQ19bHDzxGWRhTV3/wT8srY6jguIp1q7skv0O8/ao5vNAPtJ/SvIfCXwz8V+NrCa98P2cM0ML7HLyBTnFavxP+KM/xKlsJJdJSwNoG4WXfuz+Fez/suYHgfVv+vv8ApXTzVsvy9O3vL/M4fY4bPM7klL3JdvJHZfBXwprPg/4bDSdcgSG7+0vJtVgwwcYORXmv7T1/aNNo2nIytcrvcgHlV6V0XxV+NWp+DPE8vhzS9LhecQrILmRzgZ/2e9fPCJ4p+IfjQtifUNSuXG5ucIM/oBXhYelOdR4mppfU9LiHNsPDC/2Ng05SVl9x75+zAs3/AAiWss2RGbldmenQ5r3xelch8OPBsPgjwLa6OjiSf/WTyYxuc9a68dK83E1FUqykj7fIMJPCYClRqbpai18CfFf9oXQ/gz/wUN13xTcaJc65GuhRaVJBbTLEySbtxJJBHQdK+4vFPiPTfCPg7U/EurzrBZafbvcSyP0AAzX5cfBHwF4f/ap/as8WN44v9Wt4LmKbU0k0+VI5M+YqqpLqwwFPpWB7Bz/7UP7Qml/tBeJ/D+raZ4bu9EXS7WS3dLmdZvM3PuyCoGMV2Pwe/Yg8Q/Fz4NaJ8RbDx7pelwan5xS0ms3kePyp3iOWDAHJjJ/GvpI/8E6fgmBkeIvG3/gZb/8Axivo74X/AA60T4T/AAr0vwB4duL240zTPNEMt66vK3mSvK24qqg/NIcYA4xQBv6DpzaR4V0zSZJFleztYrcuowGKIFyPyrh/jf8AFqy+CfwjuPHmoaNPq0ENzFbm1glETEyNgHcQRxXpGa+ZP29/+TMtS/7Cdn/6MoA6j9nn9pLS/wBoSLX30vwve6H/AGOYQ/2m4WXzfN34xtAxjYfzrkvjh+2doPwT+Lk/gPUPA2pavNDbRXJuoLxI1IkXIG0qelfAfwR/aN8bfAOLWU8Hafol4NXMRn/tOGSTb5e7bt2OuPvnOc9q+tvh98FPCv7ZfguP43fE+91XTfEF1K+nvB4flSC1EcB2oQsqSNuIPPzfgKAPiiXxJD4w/afj8VQWr2sWqeI47xIHbc0Ye4DbSe+M1+wHxi+Jdp8IfhFqnj6+0mbVILAxhrWGURs+9wvDEEDrX5CX/h6y8JftVf8ACL6bLNLZ6Z4lS0hechnZUuAoLEAAnjsBX6bftrkH9i3xXg/xW/8A6OSgDxv/AIeV+E/+iW6z/wCDCL/4ivk79pP416d8ePivbeL9O0K50aKGxSz+z3EyysSrMd2QBxzXjFFAH3Z8Mf2+vDXgD4O+HPBdz8OdVvZdJsktHuI76NVkK/xAFcius/4eVeE/+iWaz/4MIv8A4ivznr0b4E+AtI+Jnx/8O+B9envINP1KcxyyWbqsqjaT8pZSO3pQB7H+03+1lonx++HuleG9N8HX+iyWN99rM1xdJKHGwrtAVR617/8A8E3f+SM+Lv8AsMJ/6JFeMftZ/ss/D74FfDLR/EXhLVfEN3dXuofZJE1KeKRAuwtkBI1Ocj1r2f8A4Jvf8kY8X4I/5DCf+iRQB8kftTf8nv8AjL/sKp/6Clfqt4g8Xw+AfgBceNLiykvYtJ0hbt7aNwjShYwdoJ6GvIvH37Evwq+InxS1Px7reteKodS1GcXE0dpcwrEGAA+UNESBx617f4n8FaZ4t+F+oeA9Rmuo9NvrL7BLJAwWUR7QuQSCM4Hp+FAHh3wF/a/0P48fFCfwZp3gvUNGmh0+TUPtFxdpKpCPGu3AUcnzAc+1fSo6V4L8G/2S/h18D/iFL4w8J6t4jur6WyksWj1K4ikj2OyMSAkSnOYx37mvex0oAKKKKAEb7poob7popoDD8Ff8k18Pf9gy2/8ARS1u1heCv+Sa+Hv+wZbf+ilrdpAFB6UUUAcb41+Ffw8+ItxZz+OPCGma7JZK6WzXkZYxBiCwH12j8qveHdJ8GeBPD8Phnw9Bpmi6fb5MdjFIqLHuOTgE55zmqXjb4qfDz4c3Flb+OPFmnaHJehmtlu32mUKQGI+m4fnX51/tFeAPiR8YP2g9Y8ffCfQ9X8TeFb9IRaanpZLQSlIwrBTkdGBB96AP0b+IupXWnfB3xNqumXTQ3FvpVxPBPEeUYRMVYH64NfkTB+0n+0NcyiK2+J/iaZ8ZCRy7m/ICvv8A1H46/CXTv2VbnwZqPj7SYfEVv4abTp9PklPnJcrb+W0ZGPvbsivj39g2KKf9sPT45oo5E/sy7O113D7g9aAPIfGnjf4sfEVLRPHGreINdFpuNv8AbI2byt2M4474FXvCfxQ+NngXQBofhDxJ4k0bTvMMotrVGVN56nG3qa/Xvxr48+GPw6S0fxxrOi6Gt4WFubxQvmlcZxx2yK5L/ho39m/t8RfCn5j/AOJoA5X4UfCn4NeJfhX4U8b+MPC3h++8WXtlBf32o3pAuJLkgM0j5I+bd7V9ALrOjKuP7WseP+nhP8a/Fn4ua2fEf7R3iu58L6lLeWV/rMxsTaSHZKrv8uwDsc8VuD9nT9pAjI+HXisg9Dg//FUAfb/7cXxI8aeEfAXhe5+Gfim9sbqe/kS5bSnDsyCPIDYzxmuk/Yn8X+NvGvwBvtV8d6xqWqaiuqyRJNqGd4jCrgDIHGSa8q/Ya+FHxK8F+P8AxTdfEXwjqenWtxYRx276mm5WcPkhck84r7mitoIIykEMcSnnaihR+lAH5f8Axm+M/wAd9F/a48UaDofjPxNbaNBrpgt7aAHyli3gbR8vTFfdH7QPiHW/Df7IfivxJoWpT2GrWulrLDeQnDo+U5B9eTXqjafYySGSSzt2cnJZolJJ+uK80/aQ8P6z4n/ZX8aeH/D2nTahqd5Y+Xb2sAy8jb1OAPwoA/I3xj8Yfib8QNGh0nxr411bW7KGUTx293LuVXwRuAx1wT+dfeX/AATd/wCSJeLv+w0v/ola+MP+GYPj/wD9Eq8Q/wDfgf419f8A7ImuaT+zx8Odf8OfGy+i8E6rqOoLeWlpq58t54RGFLr1yNwIoA+Y/wBr3TNSuP2zPGssGn3U0ZuIyGjhZgf3SdwK5i9+Mnx81LwrP4Zv/F/iqfSJ7U2Utk6t5bwldhjI2/d28V+okn7SH7OUshkl+JHheRj1ZmBJ/HFWtI+O/wAANe1+y0PR/HPhm81G+nS2traLBaWRzhVHy9SSBQB+eP7F/wAO9D8ZftIto/jrwmupaX/ZdxKIL+BvL3grg9ueTXtP7XMGofAC88MW/wABba48GxatHM2oroUZX7QyFQm84Ocbmr72isrOGTfBaQRN03JGAfzFcj47+JPw08Az2Ufj/wAR6TpL3YY2wv8AHzhcbtvB9RQB4X+yLb6T4m+FFh8UvHxgvPH8lzcW0us6jJsu2iVtqIckfKF4HFfSXh/xJo/ifR/7T0W9iurfzXhLxsCA6MVYHHuK/Nr9pLwR45+Mvx9vfHHwY0TUfEvhSa0ggh1HRgfs7yRrh1GMcg9eK3v2aG/aN+Bnij7N4l+Hev8A/CEXMm/UTcphbIdWuAc8ADJPsKAPuPx/8LND+IktlJrFxdRG0DBPIbGc4zn8q4v/AIZi8Ff8/wDqf/fwf4V6v4d8TeH/ABboces+GdYtNVsJeUuLWQOp/KtgCuulj8RSjyQm0jysRkmBxM3VrUk5M8Q/4Zi8Ff8AQQ1P/v4P8K7/AMBfDzSfh7pc9jpE9xLHPJ5jGZsnPSuwxRilVxterHlqSuh4bJcFhZ+0o00pHnPiv4NeGPGHi/8A4SDWJLppSioYkfCkDP8AjXT+HPB3h3wpZ/ZtC0uC1Xu4GWb6nrW/jJoxzWLrTceW+htTy3DU6rrRprmfUQY6ClyKQnbyTxXjXx68ffEDw/4J+w/CzwZqfiDWb35BeWsQeC0TOGYtnk9eKzO44P43/EvTvEv7Rvgn4Dxac2qaVfagj6+GjZoWj2sVhYj8CRn0rkP2rPCGk/An4RWHin4HaEnhHXrnUVs577RYisrwFGJQnn5cqPyr2mz/AGjvgBDbW7X/AMSfDSahHGomLMN4kAAbJx1zmrM37S/7PNwmyf4n+GpVznDybh+ooA/MC4/aQ/aJtGVbv4m+KIC3IEkm0n8xX6bfsn+J9e8Yfsg+EPEnijVbnVdWuxd+feXLbpJNt5Mi5PsqqPwr5T/a60Wf9oLxX4b1f4E6ePGVhpdpLbX82iIHW3lZwyq/Tkjmvqv9lLwzr/g79j3wj4b8T6TcaXq9qt4J7O4G14915O65HurKfxoA634q+JV034J+Lb7RNahh1S30q5ktXgmUyLKsZ2lRnrnFfkV4r+KXxu8c+HH0Dxf4m8TaxpjusrWt0jMhZeVONvavXfCvwK+Olr+1TputX/gTxGmjR+JhcSXEikxeT9o3Fjzyu38xX6l/2Zpv/QPtf+/S/wCFAH4M/wBi6x/0Cb7/AL8P/hX6rfsHW9xbfsc6fDcQSQyDU7w7JFKnG/0NeweNfH/wu+HUlknjjWtF0Jr3ebb7WoXzduN2OO24fnWz4N8WeE/GfhdNd8FapZanpLyNGtxZf6supww+oNAHKXn7P/wWuvEsviS8+HWhyanJcfbJL14jvMu7dvJz1zzmun8QaV4N8deH5vDXiGLS9a0+5wZLGWUOsm05GQDzgjNcB43+PXweOjeIPCQ+IWjjXGt7iwWwEpEpnKMgjAx97cQK+Gv2efh98TPhF+0Hofj74q6BrHhrwrp4lF5qepkrBDvjKruOT1YgUAdx+3X8H/AngXwd4TuPh74Fs9KnubyZLltOgbLqEBG7GeM18Qf2LrP/AECb7/vw/wDhX7ceEPid8Mvibc3Nr4Q8T6R4gls1Ek0cBEhiBOATkV139mab/wBA+1/79L/hQB+D+h2obxjptnewEq95FHLFICMguAVI+lfqL8dfhP8ADn4Vfs56/wDED4deD9N8OeJ9MtkmstVsEKTQOWVSynPBwSK+B/jc9vZ/tteKpHKQW8PiMsxAwqKJFJP0Ar74+OXxY+HPxX/Z08QfD74deL9M8ReJ9Ttlis9KspN007hlJVQe+AaAPBP2R9e1j9oT4n6z4a+NeoT+N9IsdO+2W1lq58yOGbeF3qBjBwSPxq9+1reeI/gL8QNC0D4Em+8H6TfWDXV7baHGyxzTeYVDtwecDFUf2R9A1n9nr4naz4m+NenT+CdIv9O+x215qw8tJZt4bYp55wCa+8vCPjjwB8TLCfUvCGtaZ4gt7WTyZZrcCQRsRnaSR6UAfk5Z/tAftKvqNuj+P/F5VpFBBDcjP+7X6/6Rcn/hFrC6vJuTaRvLLIcclASSTU0mn6ZHE0jWNoqqMk+UvAH4V85fHX9oL4N6t+z1438P6N8R9Gn1ebTZreC1hmIkaTptHHXIoA+j4NS0+6kMdrfW07gZKxSqxx64Bq11r8vP+Cel3dz/ALV1/HNdTSL/AMI7dHa7kj/X2/rX6h0AFFFFACN900UN900U0Bh+Cv8Akmvh7/sGW3/opa3awvBX/JNfD3/YMtv/AEUtbtIAoPSig9DQB8q/td/s2+NPj5rnhW78J6no9nHpEFzFMNQkdSxkaMjbtU/3DXDeCf2hPCX7Jfgy2+BnxB03VdQ17RWd57nSER7dxMxkXaXZScBgDkDmvSP2qv2mte/Z91nwxaaN4b0/V01iC4lkN3IyGMxtGABt9d5/KvzY+MPxNvvi/wDFvUfHupaZb6dc3qxq1vbsWRdihRgnntQB9Ian+w58UfiNrd38QNG1zw3b6d4gmfVbaK5mkEiRzkyKHAQjcAwzg16t+zN+x/8AET4M/Hy18b+JNZ0G6sYrOe3aOylkaQs6gDhkAxX1Z8Kf+SFeDv8AsDWn/ola5T9oz4tal8FfgfceOdK0q21O5iu4bcW9w5RCHJBORzQB8w/8FKgBYfD/AP66Xf8AKOvnz4PfsifEH40/DoeMvDWsaFa2RuHtvLvZJFfcmMnCqRjmqH7QP7Suu/tAwaJFrXhyw0j+yWlZDays/meYB13dPuiui+CP7Yfif4I/C8eC9J8I6XqluLmS5E9zM6Nl8ZGB9KAOzsv2B/ix4V1K38T3/iDwzLa6VIt/MkM0pdkiIdguUAzhT3r6j+F37aHw3+KfxN03wHoWieILfUL3cEkuooxGu1SxyQ5PY9q9M0jxTceOP2WU8X3drHaz6t4ee8eCMkqheFiQCe1fmV+xj/yev4V/3rj/ANFPQB+veMgZrwT4zftY+Afgh48g8J+J9J1u7vJrVbtXsY0ZArEgA7mHPFe+V+XX/BQ//k6DTv8AsCw/+hvQB+kXgPxjp/xB+G+i+NdJhnhsdWtVu4Y7gAOqt2bBIzXRkZrxz9nO5az/AGJ/A14ihmh8PpIFPfCk4/Svn/4T/tyeLfiH+0FoXw9vvBek2drqV81o9zDO5dAAxyAeM/LQB9x18i/tafsu+Ofjt8RtD17wrqujWlvYaebSRdQkdWLGRmyNqnjBr65HIr5V/ak/aq8RfAP4g6N4f0fwxp2rRahYG7aS6ldChEhTAx24oA/Nn4k+ANV+GHxO1XwNrk9tPqGmuI5ZLVi0bEqGBUkA9D6Vt/s+/wDJ1/w2/wCxl0//ANKEr7J0T9l7Qf2qNDg+PHiHxLqGhal4mBnm06yhWSKEofLAVm5PCDrXyN8G9Pj0n9tbwRpcchkS08YWlursMFgl2q5P5UAfrH8ZPi94f+CXw7Xxj4ksb+7smuktfLslVnDPnBwxAxwa+QfiTbSft6zWF58KdukJ4VV47z+3v3RkM2Cmzy9+f9Wc5x1r1T/goP8A8mlJ/wBhm2/k9fEH7Pv7S2u/s/W2txaN4csNXGrNGzm6lZPL2BgMbev3qAP0r/Zo+Fuu/Bz4A2fgfxHdWdzfwXc85ks2LRlXbI5IBrtfij/yRDxif+oLef8Aoh65L9nX4r6h8aPgZaeO9U0u2025nuprc29uxZAI2wDk+tejeJNGi8R+DtV8PzTNDFqNnLaPIgyUEiFSR7jNAH5Kfsn+Kvi5bfGyx8J/DLxBbWsl6Hkks9SZvskoRSxDAAkHA6gV+svhufxLLokX/CU2Fha6gBiUWM5liJ9QWUH8MV86fB79irwt8Hvi1YeO9M8ZarqVzZpIi29xAiq29SvJH1r6iHpQBA1/Zpdm2e7gWYDcY2kAYD1xnNWAQRkHI9a/MH9vXXNa0X9reCbSNWvbCQaNb4a2naM9X9DWl8Of29/HOk6R4b8GXHhLTdQ8nyLF9QuLqQyyjcFLt70AfpaelcN8T/i14K+EPhePXvG2pmztpnMUCqhZpXAztUDviu0hcy28ch/iQNj6ivJPj/8AALR/j/4W0nRNY1680mPTbprpJLWNXLlk24INAHxd8cf28fEvi+1n8P8AwytZdA0xwUk1CX/j5lXpx2QfrX2Z+zDPc6j+xx4Jnup3mnn00l5ZGJZmLvyT1714N/w7b8D9P+Fi67/4DR1xGr/tY+I/2adbufgVoXhXTda07wo/2CDULyZ0lnX725lXgH5u1AGBqP8AwTx+MF5rF3dx+IvCoSaZ5FBmlBALEj/ln715d8aP2UvHvwO8EWvijxRq2i3drcXS2ipYyOzBipOTuUccGvpn4Rft2+LviR8b/DXge+8EaRZW+rXYtpLiGeQugKk5APHaur/4KK/8m26N/wBhuP8A9FvQBzf/AATYIHw28dHj/kJ2/wD6KNeo/E/9tH4afCf4r6t4A1/Q/ENxqOmmITS2kUZjbzIUlGCXB+64HTtXwh8AP2oPEH7P+g6zpejeGdP1ePVLhLh3upXQoVXbgbfY1558XviPffFv4yax8QtS06DT7rVDCZLaBiyJ5cKRDBPPIjB/GgD9GvDH7e3wp8WeNdJ8Maf4f8TxXWp3cdnC8sMQRWdgoJw54ya+rO1fg34R8RT+EfHmjeKLa3juJtLvIrxIpDhXKMGAOO3Ffo3+zr+2V4o+NXx0tfAmqeENL022ntZ7g3FtM7sDGu4DB4oA6b9rr9nLxl8e7jwq/hXUtJs10hbkT/b3ddxkMeNu1T/cNedeA/jX4a/Y08HR/BD4j2Goapr1pK+oPc6KqyW5Sc70AMhVsgdeK+6MD0r8nv2+P+TzNR/7Bln/AOi6APHfEfjHTdX/AGir/wAe28NwNPn106msTgCQR+dvwecbse9fcXjT9ojwf+1f4Ou/gZ4B07VdN17XNptrnVo1S3XymEjbihZhkKe1fnr4f01NZ8V6ZpMspjS8u4rdnHVQ7hcj86/UX4R/sTeFPhF8XtN8eab401bULmwD7LaeBFRt6leSOe5oA8g+G+iXP7BuoXviP4qyR6vb+JY1srRNBJkaNoyXJfzNvGD2r6/+DXxl8N/G7wFN4s8MWeoWtnFdNaMl6iq+5QDn5SRjmsD9oD9nvRf2gNE0bTNZ1690hdLnedHtY1cuWXaQc/SvlvxJ8UdQ/YV1VfhH4R0y28U2V2g1Zr7U3MUivJ8pTCcYGwfnQA34sfsLfFPx38b/ABR4x0rXfDUNlqt/JdQxzzSB1VjwGwhGa0vgZ+xN8Tfhj8fvDvjjW9b8O3Fjps5klitZZDIwKkfKCgHevsn4W+Lrnx98HPDnjO8tIrSfVrGO7kgiJZYyw6AnqKz/AI2eP7z4X/AzX/HWn2EF9caZCJUt5mKo+WAwSPrQB59+1h8EPE/x0+Gej+HvC19p1pcWeofapGvnZVZdhXjap55qL9kv4GeKfgR8P9d0LxVf6beXF/frcxNYOzKFEYXB3KOc1y/7L/7V3iP49fEXVfDmseF9O0qKysftay2szuzHeFwQ3bnrX1aOlAEF/wD8gq6/65P/ACNfg34gOPF2qf8AX5L/AOhmv3onjE1rJCSQHUrkdsjFfAHxd/YS8JeEPhf4t8f23jfWLm6sbabUEtnt0CM2d20kc45NAHnH/BO85/azv/8AsXLr/wBH29fqVX5bf8E7/wDk7O/4/wCZcuv/AEfb1+pNABRRRQAjfdNFDfdNFNAYfgr/AJJr4e/7Blt/6KWt2sLwV/yTXw9/2DLb/wBFLW7SAKD0ooPSgDzX4ofAr4bfGK90268e6LLqEmmpJHbFJ3i2Bypb7vX7or8r/wBqPwL4b+HH7Teu+EfCdk1npVqkDRQs5cqWiVjyeTya+wP279I+Kup+I/BD/De18TzRJa3n2s6K0oAJeLbv2deA2M+9dF+z3qnwx0P4AaRpvxruPDdt4zjeU3sXicRNfAFyU8zzQX+7jGe1AHyt8K/2s/jh/wAJv4O8G/8ACURf2R9stNP8j7JHnyd6ptzjP3eK+xP29/8Akze//wCwnaf+hmvzttr7R7b9sGPUra5tIdIj8VedHOhCwrCLnIYEcBdtfc37bPxP+Hfin9lG90jw5400XVL9tRtXFtaXSyOVDHJwD0FAH5lDrX35+yJ+zX8I/ip+zwPE/jTw9NfamdQmg81bl4/kXGBgHFfAY616N4N0L426j4bFx4Bs/GMmk+awDaQ0wh3/AMX3DjPSgD9m9L8JaLo3gC38F6fatHo9vZ/YI4CxJEO3btz16HGa+WfjH8Evh1+zv8HdW+Lfwq0eTSfFek7Psd7JO0wj8xwjfIxwcqxFfB2geM/ibp3xX0nSNY8WeJ4LmHVIIbi1uL+YMhEqhlZS34Yr9Mv2z/8AkyjxV/u2/wD6NSgDy39in49fE/4v+O/E2neO9cj1C2sbGOaBEt1j2sXwTlR6V758R/2cfhR8WPFcfiPxvoE19qEcC2yypcvGAgJIGFPua/GvSdf1zQJZJtD1nUNMkkG13s7h4Sw9CVIyK1f+Fj/EL/oevEn/AIMpv/iqAP258O+EdE8K+ArHwbotq0Gj2VqLOCBnLFYsYxknJ4PWvmj4r/s+/C/4KfCbxD8Xvh5oUum+LNBhN9YXj3DyrFKWA3bGODwx496+EtM0f9pPWtHttV0hPiHfWNygkgubea5dJFPQgg8ivU/gD4P+O8/7SfhGHx3o3jW48Ote/wCnRauJ5LVo9jf6xXJUjOODQBy//Dbf7RP/AEOMH/gFH/hXmPxN+Lfjn4va7Z6x461VdQu7OD7NC6xLHtTcWxhfcmv2F8RaH8GPCGmR6j4p0HwZpFpJIIknvLK3jRnIJ2gleuAfypvhvSfgn4xsprzwrongvWIIH8uWWysreVUbGcEheuKAPyt8GftVfGrwD4IsfCfhjxLDaaTYqVghNqj7QSSeSM9Sa8x0nxVrWi/EG18a6fcrHrNpfLqUU5QELOr7w23p97nFen/taWFjpf7YHjKx02yt7O1juIxHBbxiNEHlKeFGAK474LTaRbftGeBbjX2tV0qPXbNrxrsAwiITKX37uNuM5zQB0HxG/aS+LfxV8If8Iv418QRX2mCdbnyltkj+dc4OQPc15KevFfssPFf7LYODqXw0/wC+LX/Cl/4Sz9lr/oJfDT/vi1/woA/Mf4f/ALTPxg+GPgiLwn4N8RRWOlRSvMkLWyOQzHLHJGetfr38P9Uvdb+FPhnWdSk828vdLtrmeQDG53iVmOPqa/KD9sG+8G6h+1FqNx4Dm0mXRzZWyo2lBBBvCfNjZxn1r73tfjH8NLX9kGLTIPiHoUOrR+ExCkMd8gmSYWmAoAOQwb9aAPoykJ6V+Heh+KPi54m1iLR/D3ibxfqeoSgmO1tb6eSRgBk4Aavsv9jbXvFfw68SeKLj4561q+gWt5bQpp7+KLl41ldWYuI/NPJAxnFAHlf/AAUII/4awix/0BrfP5vX0J8MP2V/gvffs0eH/H9z4bmk11tGXUjcfapAPPVC4bbnHUDivb9U+IX7OOuX32zWfEvgDUbnaE868e3mfA7ZYE49q/Ov4r6J8a9Q+K3inUfBNp4yk8Hy3k0lhJpjTCyNt2Mew7PLx6cYoA9S/Zy/ai+M3jz9qHw74M8S+JIrnR7maWOW3W2RCVVGI+YDPYV+jgI6Cvxu/ZS1nSvDv7XXhXVte1K306ygllM1zdOERP3bDkngc19fftieML74h/D/AMOaf8DvEl1r2p21+819F4YumkljhMeA0giOdu7jnvQB9pmvxm/au/5PK8f/APYSP/oC19+/sQ6f4/074I6tD8RINdh1E6qzRLrJkMnl7F6bznGc18d/tHfCX4m67+194x1fSPAevX2nXOqB4rmCzd45F2ryCBjHWgD598J+KdZ8E+M9O8V+HblbbVNOlE1vKyBtjAEZweD1rufiT+0T8Vviz4Yh8P8AjjX47+whnFykaW6R4cAgHKj0Jr9al8GfC/QfA8Op6/4R8LWFta2iPc3F1p8CLFhRksSvHPrXyt+11p/w++IHwd03R/gppvh/XNdTUlmmt/DVvHJOsIRgWYRDO3JWgD86x1r9Gv2Y/wBln4MfEb9lbwr4y8WeG5rzV78XX2idbp0D7LuaNeAcD5UUfhXwD4l8F+LPBtzbweK/Duo6NLcKXhS+gaIyKDgkA+9frH+xUQP2F/AxPTbff+l9xQBV/wCGI/2df+hPuP8AwOl/xrzf45/CnwT+y/8AB+6+LHwb0x9E8VW1zDZRXksrXAWKVtsg2OSOR3r2n4o/FvwDqHwo8V6F4d8eaTN4gm064tbS0s7xTcNcFSqoig537uAB3r8xNR+H/wC0hrOnGx1fw58QL+0YhjBdpcSoSOh2sSOKAPuj9iH41/ET4ww+Mn8e6ymoHTWtRbbYVj2b/M3dBz90V8sft8f8nmaj/wBgyz/9F19C/wDBPfwN4w8G2vjweK/DWpaN9paz8kX0DReZgS5xnrjI/OvsDUvBvhLWb9r/AFnwvo+o3TKFM93ZRyuQOg3MpOBQB+E2n31xpuqW2o2j7Li2lWaJsZwykEH8xXvx/bc/aJJJ/wCExg/Cyj/wr9GL7Xv2ZtM1KfT9QuPhza3dvIYpoJYrZWjYHBBBHBFT6LqH7OfiPW4dH0Bfh9qV/Pny7a1t7aR3wMnAC+goA/OD/htv9on/AKHGD/wCj/wr6Y/Z/wDAPhj9q/4a3HxG+N1k+u+Ibe9fTo7mKQ24ECKrKu1MDqzc19cf8K4+Hv8A0Ivhv/wWw/8AxNbGlaJpGh2ZtNF0qy063LbzFaQrEhb1woAz70AfmZ4p/aO+LHwv+Pd58J/BmvxWHhXRNVXSrGza3SQx26uFC72GTwepr7P/AGtW3fsWeM2YjJs0JPr8616hfeC/A8l1Pq2oeFNBknyZ5bqexiZ8jkuWK5z3zXMX3xh+B+o2ElhqXj7wjdWsg2vb3F3E6MPQq3B6UAfkH8NPix43+Eev3WteBdUSwvLqD7PK7RLIGTOcYYeor9J/2Kvi546+L3w08R6v471VL+6s9SW3hdIlj2p5YbGAPU14p+3HrXwd1L4O6DF8O7vwnNfLqm6YaMsQkEflt97YM4zir/7AXxC8DeDvhJ4ptPFXizSdGnm1VZIor24WJnURAbgCemaAPvuvL/2jT/xif4//AOwNP/KvgP43wfGnxR+0v4i8RfD5/GWo+FLi+WSyvNKmna0kjAUEoVO0rkHpX6BaJ8T/AIV69pOneF5/Gfh3Ury6gjtX0+S5SVpX2gFChzk5B4NAH5//APBO7/k7O/8A+xcuv/R9vX6lViaV4R8LaHem80Pw1o+m3BUxmazs44XKkglcqAcZA49q26ACiiigBG+6aKG+6aKaAw/BX/JNfD3/AGDLb/0UtbtYXgr/AJJr4e/7Blt/6KWt2kAUHpRQelAHlnxZ+P8A8OfgpeaXa+O728tn1RJJLb7PbtLkRlQ2cdPviviP4s/A3x9+058Vb/4yfCmztL3wtqyxpaz3dwLeQmJRG+UPI+ZTXQf8FLP+Rs+Hf/Xnff8AocNcl8Df22rT4O/BLS/AUvgSbVGsnlb7Ut2Iw+9y3TB9aAOI1r9ib48aD4cv9c1HR9LW0sbd7mYpfKxCIpZsDvwK8k+Gvw28UfFfx5F4Q8H20E+qSQvOqTSiNdqDLHJr6+8W/wDBQ2y8TeA9Z8Op8N57c6jZTWgmN6GCb0K7sbe2a+ZP2f8A4tR/BP4z2/jqXR21VYbWW3Nssvlk71xnJ9MUAei/8MH/ALQg5/sXSf8AwPSvon4L/FPwl+yX8Nx8KPjJc3Fh4kW5e/MVlEbmPypcbTuXvwaxf+HlVh2+F9x/4Hr/APE1UufgzL+3BMPjXZa4nhGNh/Zn9myxfaD+5/j3Ajru9KAPkrxv4v0XXP2ptV8c2Esr6Rca+dQjkZMOYvND52+uO1fYn7SP7Wfwd+JX7NOu+DPC+p6hNqt4IREktoyKdsik5Y+wNZX/AA7W1H/oqFt/4AN/8VR/w7V1D/oqFt/4AN/8VQB8mfCj4K+OvjPrGoaZ4GtLW5uLCFZ51nnEQCk4GCevNVPij8KPF/wf8YReGvGttb2+oS263SpBKJF2MSByPcGvsa08Mv8A8E/3bxffXQ8aDxJ/xL1t4V+y+Rs+fcSc5z0pt18LpP27pR8XbLVl8HpZj+yDYTR/aSxj+bfuGOu/p7UAfVP7MeT+x98OyT/zBYf5GvWCPevg7S/2ubb4BXlp8A7jwdLrEnhWRNEbVEuREs5U7fMCEHGc5xmvu21m+0WUVxjaJEVwPTIzigD55/bG+EfjL4x/BnSfDngi1t7m+ttXS8kSeYRARiKRScn3YV458C/FGkfsZeEtS8GfHGSTTtW1u7Gp2aaen2pWhCiPJZeh3KeK+jv2iPjjD8BPhxY+K5tAfWRd6gtiIEl8oqSjvuzg/wByvzQ/aV+PcPx+8caP4hg8PPow0+xNoYnmEpfLlt2QB60AYP7RPjbQfiL+0j4m8Y+GZpZtLv5keB5UKMQI1U5B6cg15eDg19ffCL9hm8+Kvwa0Tx7H49g05NTjZxatZlzHhyuN2eelfJ2s6cdI8RX+lGTzDZ3MluZAMbtjFc4/CgDp/hj8LvFnxe8bHwr4MtrefUhbvc7J5RGuxcZ5P1Fa3xY+BXxA+C02mReOrO0tn1JXa3FvOJc7MZzjp1FXv2d/jHF8Dfi63jWbRG1dDZS2htllEZ+fHzZwfSvqW6tj/wAFBgt5YP8A8IUfCX7plm/0r7T5/ORjGMeWfzoA+As9sVd0fTLvXPENjo1gitd3txHbQqxwC7sFUE/U13vx1+Ez/BX4w3XgWXWF1VoLeG4+0rF5YbzFzjGT0r6q+Fv7Bd63/CHfEMfEKAIfser/AGX7Gc4+WXZu3fhmgDmvhN8E/Hn7L3xUsPjF8WLO1svC+mLJDcz2c4uJFaVTGmEHJ5YV2/x31O0/bT0rR9H+BbNqV14dmkudQGoD7IESUBUKluvKmva/24Cf+GMPEfP/AC3tv/Rq188/8E1ufGnj3P8Az5W3/obUAeV/8MIftCY/5Amk/wDgelfox4O8Oap4P/ZMsPC+sxpHqGm+HmtrhY23KHWFs4PevK/2gP2w7X4F/FVPBkvguXWGazju/tC3QjHzkjbgg+leUt/wUNsvEyHw2vw2ntzqf+hCY3wIjMnyBsbecbqAPgC5/wCP6YY/5aN/OvpP9jP4zeBvgv8AELxJq3ji7ura2v8ATo7eE28JlJcSBjkDoMV63/w7c1C5/wBI/wCFnWy+b8+37A3Gef73vS/8O1tR/wCioW3/AIAN/wDFUAfZnws+Lfg34x+FrjxD4Iu7m4sre4NtI08JiYOADjB9iK4Hxj+198FvAvxB1DwX4g1XUY9V0+f7POkdozqrcHhu/UVp/s3/AANn+Avw41DwvPr0esNdXxu/PSExbQVVcYJPpX5pftRYP7bPjgf9RYf+gpQB+l/7T00d1+xb47uoiTHLpHmLkY4LKR/Ovib/AIJ1/wDJyms44/4kkn/oxK+/PHXgh/iT+zjqHgSO/WwbV9KjthclN4jyqnOO/SvkC1+Gsn7Bsp+K17qi+MU1If2OLGGP7MULfPv3EnP3MYx3oAxf+ClH/JSfAv8A2DZ//Ror6c/Yt/5MU8D/AO5ff+l1xX57/tM/tCW/7QXiPQdWh8NyaL/ZdtJblHmEvmbnDZ4Ax0r1D4J/tv2nwi+AuhfDqXwHNqTaYs4N2t2EEnmTyTfdx28zH4UAeI+CMf8ADa2j8f8AM3r/AOlVfrr8SviV4X+FHgObxh4wuJ4NLimjgaSCMyNuc4XgV+Pvww1Aat+1r4X1VYjELzxNDcCMnO3fcBsfhmv1g/aA+Es3xs+C114Dh1hNKaa6huPtLxGQDy23Yx70Aecf8N4fs9/9BrV//Be9L/w3h+z2f+Y1q3/gvevD/wDh2rqP/RULb/wAb/4qj/h2tqP/AEVC2/8AABv/AIqgD4+8e31v46+PuvX/AIeYyQa1rMr2ZkGwsJZTsznp94V9LfCr4E/EH9mf4rab8Y/ilZWlp4W0beLue0nE8i+YpjXCDk8sK6wf8E+r/wAHOPF0nxHt7pdHP9om3FkVMvk/vNud3GduKuXH7SUP7Xdu3wFtPC8nhmXXuRqktwJ1h8r979wAZztx170AfU3wn/aF+G/xo1PUbDwNe3lzNp8Sy3AuLcxYVjgYz15FUvij+038K/g/4xi8M+NdQvrfUJLdblVgtWlXYSQDkfQ1x/7M/wCy7c/s++Idd1KbxZFrQ1O3SAIluYvL2tuz1Oax/wBov9kG6+O/xUt/F8HjOHR1isUs/s72pkJ2sxzkEf3qAH63+3N8Ab/wxqVlb6zqplntZYkDWDgFmQgfqa/KuZg07svQsSPzr7p1L/gnFqGnaLeagfibbSC3gebYLFhu2qTj73tXwtKmyVkznaSM0ANB9RQT7V7F+zt8B5vj7461Lw5D4gTRjZWf2szPD5ob5wu3GR619J/8O1dQ/wCioW3/AIAN/wDFUAfS37LH/JkHgz/sFv8A+hPX5qfBT/k9rwpx08Sj/wBGmv1d+F/gKT4YfAHSvAkuorqDaVZPCblU2CT7xzjt1r8fPC/i1fAX7Q9p4zezN4uk6y12bcNtMm2QnbntQB+4frRXy/8As+ftg23x2+K1x4Lh8FzaO0WnS3/2h7kSA7HjXbjA6+Z+lfT46UALRRRQAjfdNFDfdNFNAYfgr/kmvh7/ALBlt/6KWt2sLwV/yTXw9/2DLb/0UtbtIAoPSig9KAPJfjD+zv8ADz45X+k3fjePUWfSo5Y7c2dyYhiQqWzxz9wV5n/w7/8AgD/zx8Q/+DE/4VxP7efi74o+GfEfgiL4da14k06Oe2vGuhozyqHKvFt37O4BbGfU17f+yZq3inXP2VdA1Lxle6leaxJJP502pFjMwErBd27npigDhv8Ah3/8Af8Anh4h/wDBif8ACvFf2pv2T/hT8If2ebrxn4Ri1YanFewQKbq8MibXYg8Yr7o+JFzfWfwh8UXWmSTRXsWlXLwSQEiRZBG20rjnOcYr88/2W9T+JHxP/aCtPCvxhn8Q+JvC8llPPJp/iJZZrVpFUFGKyDGQelAHxsDz1r2/4WftV/FT4P8AgT/hEvB82lLp3nvcAXVoJXDNjPOenFfpvf8AwS/Z50sIdT+HXgayEmdn2m0hj3Y643AZqmPhT+zHkf8AFHfDr/v1b0Ab3grxlrWvfsvaX47vmh/te50H+0XKJhPN8ovwvpntXyH+zr+1/wDF74m/tI6H4J8TT6O2l3rSiUW9mI3+VGYYbPHSvEPGXxV8faT+1DqXgnw5471e18Jw6/8AYLXSrS9ZbRbXzQoiRAduzaSMdMV+mGkfCn4Q+Cr+HxLpfgfwxoV3bDK6hHaxwNHkY+/xjOcUAVfjB8EPBHxu0XTtL8bR3zwWEzTw/ZJzEdzDBye/FfGXxf8AiP4i/Y08bw/C74NNbRaFdWy6pKNWj+1SmZyVbDHHy4QcfWv0IsNa0bVJGj0zVrG9dBllt51kKj1O0nFcd408EfBzxFr6X3j/AEDwnf6kIhGkurpEZRGCcAb+cZJoA/G7WPFmq+O/jNJ4w11oW1HVdTS6uTCmxN7OM4HYV+wXxk8Z6z8Pf2Wte8aeH2hXU9M0xJ7czpvTdlRyvfqaW0+BXwJeKLULH4ZeDnj4kjuIrGIrxyGDAY/Guov5/AnijSZfC+oXmhatZ3a+S+nSTRyrKvXbszz0HGO1AH5H/Fv9p74m/GrwhbeGvGkulvZW12t5H9ktREwcKy9fTDGvGDnNfor+3F8HvBPhv4E6Nd/D/wCHemafqL60kckmkWAWUxeTISDsGduQv5Cqf7C3wg8H+JPhP4muviF8PLC/vI9VVIH1iwDOsflKcLvGcZoA+gf2PAP+GL/BP/XtL/6OevzB8N+G9N8Zftf6f4T1kSHT9W8WLY3IifY/lyXW1sHscE81+z2haDo/hnQrfRPD+l2umabbArDaWsYjjjBJPyqOB1Jr8iPh3oOuWX7cPhzU73RtQtrKHxpDNLdTW7pHGgvAS7MRgKBzk8UAe3/tYfsrfCz4O/AVPF3g2PVk1A6jDak3V2ZU2OGzxjrwOa+c/g9+0H8QPgdDqkXgd9NVdTaNrj7ZbCb7mQuOePvV91ft9a9oepfsppb6drOn3c39sWx8u3uEkbGH5wDXj/8AwT/+HngbxzpvjZvGXhLSddNrJbCA39ssxi3B87cjjOBQB8o/E/4m+Jfi38QZ/Gfi1rVtTnhjhc2sQiTagwvy1+zfwpH/ABYrwZx/zBLP/wBEpX5jfth/DmPQf2pdR03wP4LkstIWxtmSDS7JlhDlPmICjGSeteZ2fxt+NunQQaNY/EnxbbrbhbaK0jvpR5YXChAueMYAxQB+lX7cIA/Yv8Rcf8t7b/0atfm18Hvjt45+B+oape+CJNPWXUo0in+2W4mG1CSMcjHU17f+zVrfxS+I/wC0XpHhT4s3nibxF4WuY5mudO14Sy2sjLGShZXG0kHBHuK+6r74Jfs96WiNqfw68D2SyEhTc2kMe71Az1oA/JT4rfFjxX8Y/HK+LPGDWbaituttm1h8pNi5I49eTXG2N7Np+p21/blRLbypMm4ZG5TkZ/GvpX9sjwLoth+0LFb/AAx8LW6aN/ZkJYaFa7oPMy27JjBG7GM19h/Bv4YfAKf4A+EZvFHhDwQ2svpkRvDfwwrP5mPm3huQ31oA8S/Z1/bB+MHxI/aI8N+B/Ec2jNpV6zxyi3shG+FjLDDZ46Cvdv2xfjb43+CPw/8ADmseCWsVudQ1B7ac3kHmjYI9wwM8HPeuf/aF8O/CL4f/ALOfiHxZ8MNO8KaB4psljNlqOieVFdQkyKp8tk+YZBI47Zr86tb8b/FL4l28Wna/4i8SeKYrVvOSCeWS6ETEY3Ac444zQB+of7Ifxi8Y/Gn4Q6l4j8aNZte22pNaobSHyl2BFPTJ55r88f2o8f8ADbXjj/sLD/0FK5zwv4k+N/gnS5NO8I6h4z0S0kfzXgsBPEjPjG4gDk1+knwU+FPgfxp+zf4a8XfEHwJpWseKr2wNxf6lq9mJLueXLfNIzDcWwF5NAHoXxV8X6v4B/ZS1rxloBiGp6Xo8dxb+cm9N2EHK9+tfHfwf8fa/+2h40ufhr8Zzby6JYWp1SEaTH9lkEykIMsM5GHPFfMPiP4tfFzxBc6n4UuPHfibUtOnle2/s03ckiSIGOE2dwMDj2rA0TVfiL8OL59a0O48QeGZ5V8hruESWxdTzs3YGenSgD9Kv+GAPgEB/qPEP/gxP+Ffn/wDtHeAPD/ww/ad8S+BfDIuBpOnNbCAXMvmP+8topWy3+87fhivuP9gPx14y8c+AfGNz4x8Tarrs1vqEMcMl/cNMYlMZJCk9ATXvHir4f/AvWfFV5qvi/wANeDLzW5tpuJ9RjhM77UAXdu54UKB7YoA8k+HX7FnwY0tPC3je0g1sapBHa6km6+JTzQqv0x0z2rvf2pvib4n+Ef7Ot7408JNarqcN7bwKbqLzU2u+G4NfmP4j+O/xi07xjq2n6V8T/E9tYW97NDbQQajII441chFUA42gAAY7V65+yj4y8V/F/wDaRsfBfxR8Sal4w8OzWVzcS6TrU7XNu8kaZRijEjIPIPagD6b/AGNvj94++OMPi5vG81gx0o2wtvsluIseYJN27HX7grzv9qf9rL4sfCL9om88GeEJdIXTIrK3nUXVmJX3OmW+bNfXmheFfhn8MRONA0jw54VF8R5ot1jtfP25xnpuxuP51+bX7cGm6h4i/a41DUtAsLnVbJtOtFFzYxNPGSEwQGUEZFAFbUf28Pjvq2i3mmXc+geRdQPbyBdPAO11KnBz6E1ifsV/8nqeEx14uP8A0S9eW+FPB+vv470RNR8M6n9ja/gE/nWb7PL8xd27IxjGc+1for+0foPwn+Hf7Omu+LfhXY+FvD/iq0MQtNR0MxRXUW6RVbYyHcMqSDj1oA3f2xvjl45+B/hTwzqHgh7BZtRu5YZ/tcAlG1UyMA9K+Q/+HgHx+/57+Hf/AAXD/GvAvFfxH8e+Oba3g8Y+MNY1yK3YvCmoXTTCNjwSATxXLd6APqC8/b1+PN/p1xY3E/h8xTxNE+3TwDhgQcc+9fMLsXkZyeSSTXR+GfC2u33iLSZP+Ed1G5s5rqHLi0do3QuM84wRiv2Mh/Z9+B7W8ZPwo8JklR106PPT6UAfkl8IvjN4y+Cnie817wW9kt3eW/2WT7XAJV2bg3A9civ0p/Y7+NfjX42/DnX9a8bSWT3VjqC20JtIBCuwxhuQO+TXkX7cvwg8G+Gvg7oF18Pfh5p2n376rslk0iwCyFPLY4bYM4zjrWr/AME+ZofDHwh8VW/iWVNGml1VXjj1Fhbs6iIAkB8ZGaAPtG/AGlXP/XJv/QTX4N+IP+Rt1X/r8l/9DNfuk/ivwlJG0beJNGZWGCDeRnP/AI9XGXXwK+BQjl1C9+GXg8IcyyXEtjEBzyWLEfrQB8Bf8E7j/wAZZagPXw5c/wDo+3r9Sq8+8F+B/g34c8SPf+APD/hOw1RoGieXSUiEpiJUkHZztyF/IV6AOlAC0UUUAI33TRQ33TRTQGH4K/5Jr4e/7Blt/wCilrdrC8Ff8k18Pf8AYMtv/RS1u0gCg9KKCcDNAEUkUbkGSNGA/vLnFeXeLv2jPgr8PfF1z4V8V+NrPS9VtgpltWhkJTcNw+6pHIIrJ+O/7THhD4Baholn4o0XWNQfV4pZYTp4jIQRlQd29h13jp718p+MP2evFP7XHiy4+O3gTWNK0jQ9aVY4bPWC63MZhHlNuEasuCVJGD0oA/QzTdRsdb0S11XTpluLK8hWaGUA4dGGQcH1BqdYIkO6OJEPqqgV8heCv2z/AIf+HNS0L4P3fhvxBJq+nyw+H5LqNYvIaZCIS4Jfds3DPTOO1fYVAHx9+3L8JviR8UbTwcnw98O3WrtYvcm6EEqJ5e4JtzuYdcGvjgfskftKk4/4V1qn43cP/wAXX6SfHX9ovwn8AoNGk8T6Pq+oDVWkEX9nrGdmzGd29h6ivGf+Hjnwm/6E7xd/37g/+OUAfnzpei6t4c+N2m6Drtq9rqVlrEMFzA5BaOQSrkEjgnNfqf8AtmsyfsVeKWRmVgtvyDj/AJarXzBqP7Knjb4heMpv2hNL17Q7fw/qlyfE0VlcNILlIN3nbGAUrvwMfex71a+P/wC2n8PPir8ANb8A6J4b8RWl9e+UI57tIhGNkgY52uT0HpQBw/7D/wAWPA3ww8feJ7/4g+JU0m2u7GOK3edXkDsJMkAKD2rq/wBpPwh4s/aW+K9r47+BenXHivw5b2CWEt7ayCFVnVmLJiQqcgMvOO9fEue1fqH/AME8ef2YdR/7DUx/8cSgC38P/jz8KPhh+zvpHwx8e+MYNI8XaLpP9nahps0cjvBcBCChZVKk5PrXxD+zDcyT/tu+CXE8jxvq7MMscEFXNfRHxp/Ye+JHjX4yeMfiDp3ibw1BYajeTX8UE7zCVUxnBwhGePWvkn4OeMdP+F/7Qnh3xlrNvPdWmjXpknhtMGRwAy4XcQOp70Aftu0SyLtdEb/eGRXnvj742fCr4U6xa6T458U2uiXd3CZ4YnhkO9Adu75FI6ivnz/h478Jv+hO8Xf9+4P/AI5XAePfCF9+3lq9r4++GVzb6BZaBEdJuINfJWV5CfNDJ5QcbcN3I5oA+7fCvizw9448H2fifwtqUeo6TeqWguY1IDgEg8EA9Qa8D+KXx6+Dnjf4ZeL/AIZ+EfFtlqHi7WdPutG0/TooHWSe8kRoo4gxUKCXIXJIHvXp/wACfh/qnwu+APh7wLrV1a3V9psTJLNaFjGxLs3y7gD3Havyu+GDY/b28LgdP+E4g/8AS0UAaL/sjftIuMP8ONScejXUJ/8AZ6+x/wBhb4RfET4VWHjFPH3hq40Zr6S3NsJZEbzAobdjaT0yK+wAuByc14v8dv2kvCPwCutGh8T6NrGoHVVkaI6esZ2BCud29h/e7UAavjf9oH4LfD3xhL4a8beMLHTNXijSV7eW3kdgrDKnKqR0r4BsP2cfjNrP7Slt4/0zwNdXHhq88RLq1vfCWLZJaPceasgBbOChBwRn2rzH9pL4q6L8Zfj3e+OdAsL2ysp7WCBYb0KJAUXBJ2kjn619c+C/+CgPwv8ADfw40Dw9eeEvFMlxp2nwWkskSQlGZIwpIzJnBIoA+wvGHi7wn8PvCk/inxZqFvpel27Ksl08ZYKWOB90E8k1+f37cfxs+G3xR8L+Ebb4feLItXmsrqeS5WFJI/LVkUKTuUZ5B6V3/i79oHwr+174TuPgX4F0rVdH1zVys0F5rCoLdRCfMYMY2ZuQOwrzEf8ABOX4tAf8jj4RH1kn/wDjdAH0H/wT7RZv2VZ3mRZG/tm4G5xk9E7mvgP9oOeZP2ovHaLLIqjWJwFViAPmr7A8D/FjQ/2IfDZ+DvxFsL/XNYllbVRdaGFaARy4AXMhVt3yHtXn/i79kTx18XbzWPjboXiHQbPRNfEmt29petKLiOJhv2uFQruwMcEj3oA+NDPM42tNIwPYsTX1J+w/8TfAHww+JXijUfiBrltpNpd6akFvJPG0gdxLkgbQe1fLUkZjnaMnJViuR7GvVPgb8B/E3x58SaponhjVNMsJtOtVupXv2cKys20AbVPOfagD9dPAPxB8A/E/QJtb8CaraavYwzeRJNFCyBXwDj5lB7iuQ8VftLfA/wAJeINR8Ja946s7DVrMtBNaNDKTG5HTIXHcV82eBfiHpn7C2iz/AAx+JVlda9qWpy/2tDc6BtaJY2Gza3mlDuyh7Yr44+MXjvS/iJ+0H4h8eaVa3VtYanfC5jhuAPMVQFGCASM8HvQB9AfA/wDZs+NOg/tXeGPGWteA7q30GDVTdy3byxFREwYhiNxOOR2r3j/gojFFH+zfoxSJFP8AbcYyqgf8s3rW+Fv7b3w58c+N/Dfw80zw14kt7+/MdlHNOkXlKwTqcOTj5fSsz/gop/ybbox/6jcf/ot6AOb/AOCa5x8NfHX/AGE4P/RRrzv9qP8AZ1+OHjn9rHxZ4q8IeC7/AFHRrxrX7PcxXEaLJstIUbALA8MrDp2rlP2Tf2nfB/wD8J+I9K8T6JrOoSandxXET6esZChUKkNvYc19Ej/go58JRn/ijfF3/fEH/wAcoA+PD+yB+0aWJPwzv/8Av/D/APF16t+zt8NPG/7OXxytPid8ZtBm8LeFLe0ntZdSuHSVUllXbGpWMs2SfavoXwr+338MfFvjfSPDFj4T8URXOp3cdpFJKkO1WdgoLYkzjntWt+3sMfsZ6kf+onZ/+jKAPHP2pDN+1NL4Zl/Z/Z/GEegLcLqhs28n7N5uzy8+Ztzny36Z6GvoL9kLwD4n8AfszWfhvxzoj6drEd/cytb3BV2CM+VOQTwfrXgP/BNM5tfiIP8Absf5TV99dPegDnfG9vAvwy8RFYIgRplychRx+6avxG8I+FfFXj/xZa+FvCljPqmq3W7ybRZAC+0bj94gdAT+Ffoz8Tf26fhvpNz4r8AXHhbxK1/ALrS2nRIfKMmGTd9/O3PPSvhX9n74j6R8Jfj9onjrXbK8u7GxEvmQ2YUyNuRlGAxA7+tAHQf8MfftGZ/5Jnf/APf+H/4uvN/Hfw58Z/DLxImgeONEl0jUZIROsErqxKEkA5UkdjX6zfAv9pzwd8e9Y1bTfDOiazp8umQpNK2oLGFYM2Bt2Ma+KP8AgoacftQaf3/4ksP/AKG9AH0j8Ef2m/gF4Y/Z38H+H9f8dafaapY6bFDcwPbSsyOOoJCEV6GP2wf2cgP+SmWP/gPP/wDEV+Om4966z4a+AtT+J/xP0rwPo93a2t7qUhiimuifLUhSecAnt6UAfsV4D+OHwn+KutXOj+B/FdrrV5bQ+fLCkMi7Ezjd8ygdTXw9/wAFHGNv8ZvCKwkxKdIc4j+Uf60+lb3gPwPqX7COs3HxE+Jd1a6/p+sw/wBkwQaAS0qSZEm5vNCDbhT0NL498JX/AO3nrFr45+Gc9voFjoEX9l3EWvkrJJIx8zcoiDjbgjqc0AfNvhD9nX45+K/Dum+LtA8G6he6Nc4nhu0uYwrIDy2C+ex7V95+Pfjx8KfHfwF1f4W+EfGFvqPi/U9LOl2emRRSq81ztCiMMVC53AjOcV7D8G/AGq/Dr9nfQfAOr3Vrc3+nWTW8k9sW8pmJY5BYA459K+K7b9kXx78F/Ho+N2v69oN9ovhy8OtXNnZvKbiSJHLFUDIF3YPcge9AG7+xd8Cfi/8ADT9oa88QePPCd7pWmPok9qk808cimVpYSFwrE5wrflX36OlfPvwU/a18DfHP4jTeEPDfh/XrC8isZL5pb9YhGUR0Qj5XJz+8H619BDpQAtFFFACN900UN900U0Bh+Cv+Sa+Hv+wZbf8Aopa3awvBX/JNfD3/AGDLb/0UtbtIAoPSig9KAPzw/wCClmB4s+Hf/Xpff+hw15T8Jv20fHfwj+FVh4E0XwxoN9ZWTSNHPdeZ5jb2LEHaQO9fpT8QPg38Nvind2Fz498L22tSWCuls07sPLDkFgNpHXaPyrjf+GRP2dv+iZab/wB/Jf8A4qgD8lx40vx8XP8AhYItoPt39qf2t5HPl+Z5vmbeucZr6nP/AAUf+KAP/IleF/zm/wDiq+wf+GQ/2dv+iZab/wB/Jf8A4qj/AIZE/Z2/6Jlpv/fyX/4qgD5s8DzN+33JeW3xHA8OL4UCvanQ+fOM+Q2/zM9PLGMeprsv+HcPwwHI8b+KB+EP/wATX0r8P/g/8OPhbJev4C8MW2jNfBRcmFmPmBc7c7iemT+dfFn7Y/x9+Lnw5/aQfw94L8aXuk6b/Z0EwtokQje27J5B9KAOf8W/teeNfhO+s/A/R/Dmi3mkeH1l0G3vboyefJEgMYdsHbuxzwMZr58+Avw50z4t/H/RvA2s3t1ZWeoGUyTWuDIu1GYY3DHUV+jHw1/Z5+DnxI+EPhzx7408E2ereIdbsIr/AFHUJncPcTuuXdgGxknnisD48/CD4dfAz4Eaz8TfhV4ZtvDfirS/L+x6nbMzPFvcI2AxI5UkcigDH/4dwfC//odvFH5Q/wDxNcF4y+J2rfsN68nwl+H9haeINNu4hqz3Ws7hKJHJUqPLwNuEHvXz3/w13+0V/wBFN1L/AL9xf/E15346+IvjL4leI49d8b65Pq+oRwiBZ5QqkIMkL8oHHJoA/Zf4W+KLz4m/s++HfFerW8Npc67pazTxW2dkZdSDtznj6184z/8ABOf4Yz3ks58a+KFMjlyAIeMnOPu18UeHv2m/jj4U8LWPhzw/8QL6y0uwiEFtbJHGViQdFGVzWl/w13+0V/0U3Uv+/cX/AMTQB6d+1N+yd4O+BPwp0zxT4e8RazqNzdamli0V6I9oUxyPkbQDnKCvPfgX+1N4u+AvhLU/D/hzw/pGowX92Lt5L7fuVggXA2kcYFcV48+OfxU+J3h+DRPHPi+71iwgnFzHBMqALIAVDfKB2Yj8a+pf2HPgn8L/AIofCnxJqnjvwlaazd2uqLBDLMzqUQxKdo2kdzmgD7N+BfxA1H4pfATw/wCO9WsrWzvdSid5ILbPloQ7LxnnoK+dPF37IPgn4UJrfx30bxJrV5rHhkzeKLaxuRH5Es0BNwsb4AbYWUA4OcV4H8b/AIzfEv4KfHXX/hl8MPFd14e8KaPIsVhpluilIFZFcgFgSfmYnk96/Saz0+08Z/CG103xLCt/a6xpCRX0b8CdZYQJAcdM5PT1oA/Pk/8ABR74oD/mSvC/5zf/ABVeKfHj9orxP8frrRZ/EejaZpp0pJEiFjv+feQTu3E/3R0r9Kh+yJ+zr3+GWm/9/Jf/AIql/wCGQ/2dT/zTPTf+/kv/AMVQB8ifs3/sceB/jN8BbPxzrvibXLG8mup4GgtBH5YCNgY3AnJr0Dxh/wAE+vht4d+Hmu6/b+MvEsk2n6fPdxpIIdrNHGzAH5ehIry/9ov4leNv2efjpefDT4Oa/P4V8LWtrDcw6ZaqrIskq7nbLgnk89a/Qnwc58XfAvQm8Rf6cdW0WD7bv48/zYV8zOMYzuP50AfjX8JPibq3wg+Klj470SxtL28tEkRYLvPlsHUqc7SD0Nfo/wDsn/tM+LPj7r/iSw8R6DpOnR6XbxSxNY78uXYgg7ieOK7Yfsifs69D8M9O/wC/sv8A8VXz3+1VYWn7LeheHNT+A0C+DbvW7iWDUJbL5zcJGoZFO/PQsTx60Ae1/Gr9kTwZ8b/iOvjHX/EetafdLapaeVZ+Xs2qSQfmBOea+XPFf7XnjT4RT6v8EdD8OaJeaP4fEmiW95deZ58kagoHbaQu7vwMV40f2uv2igcf8LN1L/v3H/8AE15Fruu6r4l8SX2v63eNd6jfStPc3DgAyOeSxxQBSkcyTvIRyzFiB716t8Cvjz4i+AnibVNb8OaTp2ozajbLayR3u7aoVtwI2kc15Nn3oB9aAPUPjj8bte+Onjiz8TeINK0/Tri1tBaJHZFthUMWz8xJzya80gVZLiNGJAZgpI69a+8f2JfgZ8Kvib8EtW1nxz4QtNYvodUaCOeZ3BVNinHykdzX0rP+yR+zxDbySxfDTTldFLq3mScEDP8AeoA8H1D9lbwf+z94Db49eG/EGsanrPhm1XVraxvhGLeWQgDa+0A4+Y9DXzb8b/2svGXx18B2vhbxD4e0bTra3uxeLLZeZvLBSuDuJGPmNdX8MfjV8T/iZ+0Novwo8c+K7rWPB+q6i2n3ukzIgjmgG7CEgZx8o79q9N/bY+BXwp+GfwM0vW/A/g+00e/m1VLd54XclkKMdvzMe4FAHl37KH7MPhL4++FPEWp+I9e1bTZdLu47eNbHZtcMhYk7gec15F8f/hzpXwk/aI8Q/D7Rb66vbLTDbiOe6C+Y3mW0UpztAHBkI/CqPgD4z/Ez4XWF5ZeA/Fd3o0F7IstxHAqkSMowCcg9jX6F/Ab4P/Dn47fs++H/AIq/FbwxbeJPF+si4OoarcuyvceTcSQR5CkD5Y4o14H8NAH5o+EvEVz4S8c6P4osoY5rnTLuO8ijlztdkYMAcc44r7S8JfG/xB+2f4mT4F+O9K0/QdHvY3v2vdI3eerwDeoHmEjBPB4r3P4q/stfAXQPgf4t1rSfh3p9tfWWk3M9vOskhMbrGSrDLdiK+O/2Cef2zNM/7Bl5/wCi6APvr4Cfs5+F/gBHri+G9a1TUv7XMJlN8E+Ty9+Nu0D++a9nJ4r4z/bs+L3xF+Fl34KXwF4outFF+l2bnyFU+ZsMW3O4HpuP516j+x7458V/EX9mGy8S+MtYl1XVJL+5ia5lChiqvhRwAOBQBwviz9gP4ceLvHWr+Kbzxf4jguNTu5LySKIRFEZ2LEDK5xk1j/8ADuL4X/8AQ7eKPyh/+Jr5t+K/7Unx40D44+LNE0j4iahbWFlqtxBbwqkZEaK5AAyvYVx//DXf7RP/AEU3Uv8Av3F/8TQB9LeONDt/2BrK18R/DmSTxJceJnayuY9c4WFIhvBXy8c5PerHg34X6R+3JoL/ABa8f3934e1O0lOkpaaNtMRjjAYMfMBOcuf0rE/ZX1O9/aj8R+INH+PE7eMrLRraO50+K8+QQSO21mGzb1HHNYv7TXjTxN+zX8WrbwJ8EdVl8I+Hp7BL+SxswGVpmZgz5cE5IUd+1AHrH/DuD4X/APQ7eKP++Yf/AImur+Gn7D3gH4YfFLSfHOk+KvEF3eaZIZY4LkR7HJBHO1Qe9fCf/DXf7RP/AEU7Uv8Av3F/8TR/w13+0V/0U3Uv+/cX/wATQB+nfxz+Bnh/48eDrDw74g1XUNNgsrr7Wkljt3M20rg7geMGo/gV8CPD3wF8LanoXh7V9R1KDULoXTvehNysFC4G0DjAr8yP+Gu/2iv+im6l/wB+4v8A4mvuf9hz4neOvif8LvEmqeO/EM+s3VrqawwyTKoKIYgccAd6APqjArzD9osAfso+P+P+YNP/ACr0m8keLTriRDh1jZlPuAa/HTxt+0x8cNdGveF9W8fX1zpNzJNazWrxx7Xj3EbT8ucYoA9J/wCCd5z+1lqGe/hy6/8AR9vX6kjgYr8tv+Cd/wDydnf/APYuXX/o+3r9SaACiiigBG+6aKG+6aKaAw/BX/JNfD3/AGDLb/0UtbtYXgr/AJJr4e/7Blt/6KWt2kAUUUHpQBzPir4jeAPAs1rD408aaD4fkulZrdNUvo7YzBcBiocjOMjOPUVzv/DQXwK/6LD4H/8AB1b/APxdfHH/AAUt/wCRs+Hef+fS+/8AQ4a8O+G37IHxb+Kvw4sfG3hf+xP7MvGdYvtN55b/ACMVOV2nHINAH6cf8NBfAr/osPgf/wAHVv8A/F0f8NBfAr/osPgf/wAHVv8A/F1+ef8Aw77+Pf8A1LX/AIMP/saP+Hffx7/6lr/wYf8A2NAH6GH9oP4FY/5LD4H/APB1b/8AxdUrn42/s73kvm3nxP8Ah5cPjG6bVLVzj6lq+AB/wT7+Pf8A1LX/AIMP/sa8O+K3wq8UfB3x4fCHi/7H/aPkJc/6JL5qbWzjnA54oA/ZzW9Q0zUvg5qmp6BeW1zp02kzy2txZOGidDExVkZTgj0Ir8ov2XfF9hpf7VXh698beJobTRI2m8+XVrvbbj92wG4udvXHWv0g+GH/ACYhoP8A2KX/ALbmvyV+Hvw+1/4ofEuy8FeGRbHU71n8oXMnlp8oLHLfQGgD9lfC3ir4P+OLye08G654O8QXFugkmi0ya3uGjUnALBM4Gai8TeNPgt4L1ZdL8X+IvBOhXzRiVbXUri3t5Ch6NtYg44PNfG3wf8PX37D+t6j4q+NRi+w+IIVsLJdFb7U/mId7bhxgY714N+1p8XvCXxn+NVp4o8HfbjYRabHak3kPlNvDMTgZPHNAGn8V/hZ8QPFf7UHiLxr4N+H+vax4SvtZN5ZavpmnSTWU9vvB82ORFKMmATkHFfZPxr8ZfCbxp+zF4k8GeAvEXhLXfFt9py29lpGj3EFxe3EwKkpHGmXZsA8AZ4Nehfs6273f7Enge0iK+ZN4fSNd3AyUI5/Ovjfwh+zN8SfgD8VLH43+PP7JPhjw5dNqF99gufOn8o5X5EwMnLjjNAHy14o+F3xJ8E6VHqfjDwH4j0GyklECXOpafLbxs5BIUM6gE4BOPY19p/sC/Ez4d+B/hD4nsfGXjnw9oF1PqyyxQ6nfxW7yJ5SjcodgSM8ZrkP2vP2oPhp8a/g/pfhnwWNXN7baql45vLXyk2CKRTg5OTlxXifwf/Zo+JHxv8NX+t+Cv7J+y2NyLWX7ZdeU28qG4GDxgigDtv2jPhx8QPiX+0r4n8a/DzwVr/irw3qMyPZaxotjJd2tyojVSY5YwVYAgjg9Qa/UrwlBNa+ANDtrqJ4ZotPt45I5BtZGEaggg9CDXFfs++Bdb+Gn7OnhvwV4j+z/ANp6fC6TfZpPMTJkZuG78EV2vi3xLp3g7wJrHizVvN/s/SLOW+ufJXc/lxoXbaO5wDQB4T+2z4d8Y+J/2a007wPo+sarqY1W3k8jSIZJZtgDZOE5x05r86v+FOftJf8AROfiT/4Lrv8A+Jr75H/BQP4CY6eJf/BeP/iqX/h4J8BPTxL/AOC8f/FUAZf7MXifwN8Of2erLwv8adc0Lwz4shu7iWbTfFc8dtepE7ZjZkmw4UjkcYI6V6r41+Nfwe1f4X+IND8O/FHwje6neaZcWtjZWOqwPNNK8TLHHGqtlmLEAAckkV8jfE/4MeMv2u/iJcfGj4TrYjwzeRR2UX9qz/Z598I2PlMHAz05rK8FfsI/HHQfiV4f1y//AOEd+y2Oo291NsvtzbEkVmwNvJwDQBJ+yL8N/jX4e/ar0LVPGHgzxtpukxw3AludTs7iOBSYyAGZxgc9K9H/AOClX/Il+AuP+X25/wDRa191DG418Lf8FKufBngP/r9uf/Ra0Adh+wBpemXn7Ks0t3p1pcSf2zcDfLCrnGE7kV7de/Er4Badr8uh6h408AWupxS/Z5LKa8tUlSTONhQnIbPGK8b/AOCe5x+yhPn/AKDNx/6CleO+Ov2LvjL4j/aX1bx3YDQRpd1rf2+PzL3Enl+YG5Xb1wOlAH0b+1/pOkQfsZ+MLi00yxicQxFZIoFU/wCtToQK+O/2DfFXgHwr8TvFVz4/17w/pFpNpkaQSa1PFEjuJQSFMhAJx6V9m/thIY/2JPFsbdVggU/hIlfmR8Hfgh40+OGv6jo3go6f9p0+3FzP9tn8pdhbaMHByc0Aew/tueOPDGt/G/Sbr4b+K9NvtOXS1SWTQbxWiEm9uGMRxuxivmca7r7sFXWdSJbgAXL8+3Wuw+Lvwc8X/BXxdbeHPGf2H7bc24uk+xzeauwkjk4GDkGvSvAP7Gnxf8d+AtH8daI2hLpOoRi6hM15tkCBucrjg8GgDz23+BHx4V47y1+E/jsMRvSaPSLjPPcELWb4w8BfFvwvosV9478J+LtJ095RHHNrFrPFEz4yADIAM4B4r9FrX9vT4F6VZQ6VcjxH59oi28mzT8jcg2nHzdMivBP2uP2ofhn8afg9pvhnwaNX+2wakt05vLXyl2BGHByeckUAd7/wTh07T774c+N2vbG2uCupQBTNEr4/dHpmvrLVvi18IPBmsz+G9b+IfhDQr+02iXTrnUoLeSHcocZjLArlWDdOQQe9fK3/AATYx/wrXx1n/oJ2/wD6KNYf7Rf7H3xc+KH7Tfibx54aGhjSdRa2MBubzy5MR20UTZXbx8yNQB94XmqaND4bm1i/vrJNJW3+0SXc0i+SIdu7eWPG3HOemK+T/wBqDxN4G+I/7Pd34Y+Cut6F4m8WyXtvNDp3hSaO5vWiR8uypCS+0DknoB1qrqf7VXwv8VfDW4+COlLrB8UX+n/8I3CJLUJB9qKeRy+ThN/fHSud/Zc/ZK+K3wg/aIs/Gviw6N/ZkNncQN9ku/Mcs6YXjaOM0Aaf7CXw98b6DbeNj8TfBut2DStafYz4gspFLACXd5fmjnHy5x7V8+/tz3d3pH7XuoWWlXU9hbDTbRhBauYkBKcnapAr9WiQVPNfCn7Uv7JnxV+L/wC0Pd+NPCX9jf2ZLZW8C/a7vyn3IuG4waAPoLwdpWmXP7Ful3lxptnLcv4S3tPJCrOzfZjyWIzn3r8ftB8O694p16HRPDWjX+r6lPnyrOxgaaV8DJwqgk4AJr9otM0C/wDCn7J6+GdU8r7bpvhlrWfym3LvS3IOD3Ga/KL9nD4gaB8Lf2jNC8beJzcjTLIS+b9mj8x/mjZRhfqaAILT4F/tBWTMbL4V/EC2LDDGHSblM/XCiuP8YeG/GvhjXFsPHWja3pWotGJFh1iGSKUp2IEnOODX6Z/8PA/gJ0x4l/8ABeP/AIqvib9rP4veE/jR8arbxR4OF79gi06O1b7ZD5T71ZieMnjkUAfo/wDs86ToI/ZM8DXt7penYXRopJZpoE6AElmJFbWjfEb4DeIteg0TQPGPgLU9SuG2Q2dnd20sshxnCqpJJ4NZPwJtZb/9irwhYwbfNn8PLEm44GWRgMn6mvlf4Efsa/GD4dftG+HvG3iD+wv7MsLlpZvs94XfaVYcLtHrQB2P/BRPTNNsvgV4aks9PtLZ21jBaGFUJHlN3Ar847bUtRslZbLULq2VuSsMrID+Rr9Jv+Cjg/4sN4Y/7DP/ALSavzOoA/Zf9lGWW5/Y68DS3ErzSPYnc8jbifnbqT1rU+O3hGHVv2b/ABrYaF4aivdUuNLmS3gtLMPNLIRwFAGS30rI/ZK/5M08B/8AXgf/AENq9q6UAfnJ+wr8K/iZ4L/aavdX8X+APEmhWDaDcQLdalp0tvGZDNAQoZ1AyQrHHsa/Ruk3CloAKKKKAEb7poob7popoDD8Ff8AJNfD3/YMtv8A0UtbtYXgr/kmvh7/ALBlt/6KWt2kAUHpRQelAH53/wDBS3/ka/h3/wBel9/6HDX0R+xHz+xZ4Y/663P/AKOavnf/AIKXf8jX8O/+vS+/9Dhr6J/Yi/5Mt8Mf9dbn/wBHNQB4r4r/AOCiF/4Z8eaz4dX4ZW9wunXs1oJjqLKX2OV3Y2cZxmsf/h5ZqP8A0Sq1/wDBm3/xuvjj4q/8lz8Y/wDYZu//AEc1cjQB+uv7Mv7TNz+0JdeIIrjwnFoY0hYXBjujN5u8t6qMY2/rXxj+3/8A8ncSf9gq2/8AZq9R/wCCan/IR8f/APXK0/nJXl3/AAUA/wCTuZP+wTbf+zUAff8A8FtOGr/sb+ENKMphF34cit/MAzs3xbc474zXy7dfs1W/7JEL/Hy18Vy+KJtAORpUtsLZZvN/d8yBmxjfnp2r6d+EF9Ppn7FPhbUrXb9otfDCTxbhkblhLDI78gV+bPxE/a8+MXxM8A6h4L8UXeiyaVelfOW2sRE52sGGGB45AoA+grPxM3/BQKVvB9/aDwQvhof2gtxA/wBsM5f5NhU7duOua+ZP2jPgpD8B/inbeEINffWlmskuzcPAISNxI24yfSvff+Cbf/JUvGZ/6hsX/oyuZ/4KH/8AJ0Gn/wDYFh/9DegDS+Gn7e198OvhH4f8DRfDi3v00ezSzF02oMhl2j723YcfnXXQ/taXf7TNwnwIufBUPh+LxYfsDaql2bhrUff3iMqA33MYyOtdN8Ff2L/gl46/Z68I+Mdes9cfU9V06O6uTDqBRC7dcLt4FbHxA/Zm+F/7Pvw11f4yfDu21WLxP4ah+26e99dm4hWTIXLxkDcMMeM0Acgf+CaunY5+Ktz/AOCxf/i6qXfjJ/2AJF+H9jYr43TxCP7XN3O/2MwEfutm0Bs/dznPeup/ZB/ab+KHxp+MuqeGvG9zpUljbaS95GtnZiFvMEsaDJyeMOTXvHxa/Zq+GPxs8RWGueOINUku7K3NrCbO7MK7CxbkYOTk0AdF8GviFJ8Vvglofj2TTF0x9UjZzarJ5gj2uV+8QM/dr5F1f9sa7+Lniy++AcvgaDTIfFF3J4WbVVvDK1uJ3Nv5wj2gMV3btuR0619p+AvAug/Db4e6b4M8MpcJpenoUgW4k8x8Fixy3fkmvyL+GIH/AA3r4WJIH/FcQf8ApaKAPS/2iP2OrT4F/CFfGsPjmbWWN7FafZnshEMOG53Bj0x0r5Rx74r9w/il8K/CXxj8DDwj40hu5NOFwl0BaTmJw65xzg8cmvzj/bL+Avw/+B+oeE4fAsOoRrqcdw1wL26M2ShTGOBj7xoA+u/2C/8AkzTS/wDsJXn/AKMr6D8VayfDngXWfEC24uDp1jNeCEnb5nloW257Zxivnz9gzj9jPS8HP/ExvP8A0ZXtnxQYn4IeMe3/ABJbz/0S9AHxJ/w8r1Hg/wDCqrb/AMGbf/EV4f8AtH/tRXP7QejaFYT+EIdD/smeSYOl0ZvM3qBjBUYxivnzAIxmkxQB9QfAD9sS7+BfwrbwXB4Hh1lWvJLv7S96Yjlwo27Qp6Yr1T/h5VqI/wCaVWv/AIM2/wDiKzv2Sv2WfhT8YvgRJ4s8aW+ryaiuoy2oNpemFNihcfKAeeTXyf8AFrwzpng344+KPCujLKthpuoy21uJX3uEU8ZbufegD6I+MH7cl58WPg3rPgKb4ewaaupKim7W/Mhj2uG+7sGenrXlv7OXx/n/AGf/ABdrOuQeGo9bbUrRbUxPcGER7X3bsgHPpWT+zt4D0D4l/tHeHfBniaO4k0q/eRZxbyGN8LGzDDduQK/Qj/hgL9nzp9i8R/8AgzP/AMTQB8BftC/HKf49/EKx8UzeHo9Ea1sxaeQk5m3YYndkgetfpn+y6QP2JfA/f/iUt/6E9fnn+158HvBvwX+L+meHfBMV9HZXOmrdSC7uPObeXZeCQMDApvgb9sT4zeB/Aek+BdBvNFXSbCMWsKzWAaQIWPVs8nk80Aee+A/A6fEn9ozT/AsmoHT11fVJLY3Sp5hiyWOduRnpXsn7R/7I1p8BfhnZeK7fxtNrTXN8tn9nezEIUFSd2Qx/u19G+M/2b/hr8GPhPqPx28Ew6pF4v0O0XVrOW7uzNAJzjJaMjBX5zxmvM/g1498Q/tneN7j4bfGySC40KwtDqkKaRF9jk85SEBLjORhzxQB2f/BNj/km/jof9RKD/wBFGtr43/twXnwi+O+v/DqL4fwaomlmAC8e+aMyeZbxzfdCnGPMx17V9AfCD4H+BPgjpep6b4Gh1CODUZVnnF5cecSyrtGDgY4NfmT+2oM/tz+Ov96x/wDSC3oA4v4W6gdY/az8Lar5QiN54lguPLByE33AbGfbNftmT7V+C/h3Xb/wv4r03xHpLRrfadcpdQNIu5Q6NuGR3GR0r6O/4b7/AGhf+f7w6P8AuGD/AOKoA+0v2mv2mLj9nufw2kHhSLXBrAnJL3Rh8ryynopznf8ApXa/s/8Axbm+NvwXt/Hk+ippDzXU1sbVJjKB5bYzuIHWvlX4IRJ+2/HrMvx1/wBJfwuYl006OfsW0T7jJvxnd/qkx+Nc18W/jD4z/ZH+Jc/wa+D81lB4XtYI76NNUtxdzeZMNz5kJHGegxxQB1fxU/bzvtG8S+Lvh8Phxbypby3Wlfa/t7AsBuj37dn44r4++CPw0j+Lvxu0jwBNqzaWl+JCbtI/NKbELcLkZzjHWvuwfsofCTx/8FX+LniCz1g+JNY0htbumt71o4TcPEZCVTHC7u3pXyh+xWR/w2n4TOR0uP8A0S9AH0P/AMO1NPx/yVW5/wDBYv8A8cr5Y/aL+CUPwI+KVv4Qg1+TWlmskvPtDweSRuJGMAn0r9mgeOK8Z+Kv7Lvwr+MnjSLxT41t9Xk1CK3W1U2l4YU2KSRwB15NAHxv8Ov2+774f/CrQfBUfw4t75dJs0tBcnUGQy7f4tuw4rp/+Hleo4/5JVbf+DNv/iK+Q/jD4W0rwV8d/FfhLRFmXTtM1GS2txM+9winjLY5rU+AHgnQviJ+0T4a8GeI0uJNL1Gcxzrby+W5AQnhhnHIoA9H/aI/ayuvj74F03w5P4Lh0UWV79rEyXZm3/IV24KjHWvmzaa/VsfsBfs9kZNl4i/8GZ/+Jo/4YB/Z7/58vEX/AIMz/wDE0Adx+yXx+xp4D/68D/6Mau/+JXjBvAPwk8Q+NEslvX0iykuxbM+wS7Rnbuxx9af4Q8G6L8NvhfZ+EvDKzppulWzR2wnfzHA5bk455Nfl/wDED9sz41+KNH8Q+CtVutCfSr0zWMqRaeFfy9xHDbuvHWgD68/Zy/bAvPjx8XLjwXN4Ih0VYtNlv/tKXhmyUeNNu0qOvmdfavqwcCvy2/4J4YH7Wd/j/oXLr/0fb1+pNABRRRQAjfdNFDfdNFNAYfgr/kmvh7/sGW3/AKKWt2sLwV/yTXw9/wBgy2/9FLW7SAKD0oo7UAfnf/wUu/5Gv4d/9el9/wChw19EfsRf8mWeGP8Arrc/+jmr54/4KWEf8JZ8O/8Arzvv/Q4a679lj9pb4MfDz9l/QvCvi3xhHYatbSTtLbmCRtgaVmHKrjoaAPjP4n+AfHNx8avFs9v4N1+WKTV7p0kSwlIYGViCCF5Fcn/wrvx9/wBCR4i/8F03/wATX6vf8Nm/s6f9FAi/8BZv/iaP+Gzf2dP+igRf+As3/wATQB4P/wAE6vDviDQb/wAdHW9D1HTfNjtfL+2W7w78F843AZ6143/wUA/5O5k/7BNt/wCzV9uf8Nmfs6H/AJqBF/4Czf8AxNfn5+2F8Q/CPxN/aKfxL4K1VdS0w6fDD54Rk+dc5GGAPegD9LvgOts/7JngZLxY2t20GASiUAoV8vndnjGPWvEf2mvCPwZuP2ZvEUPw68PeDLjxI/lfZo9Dt4Hu2/eru2CMbvu5zivXvhLa3F9+xF4ZsbSIyXE/hZYo0H8TtAQB+Zr4f+CnwZ+IvwD+OWlfFX4reH30HwnpRlN5qLypKIt6Mi/KhJOWYdqAO1/4J4+GfEehfEvxfNregappscmnRKj3ls8Qc+Z0BYDNc5+314U8Ua5+0rp93o/hzVtQtxo8SGW1tXlTcHfIyoPPSvuf4c/HT4Y/FfVLzT/AfiRNVubOMTTosLpsUnAPzAd6r/EH9oL4T/C3xNF4f8ceKU0zUJIRcLC0LvlCSAcqD6UAZvwHtr3TP2KfCNrdwXFnd2/h4B4pVMckThD1B5Br87Pgt8S/FfiP9qTw94f8f+OtU1Pwtcak8V/Y6zfvLZyxYf5ZEkJUrnHB4r7t1X9sb9ne40G9t4fH0TSSW8iIv2WbklSAPu1+SF9Ikup3EsbZR5WZT6gk4oA/arw+fgH4T1J9Q8Ly+ANHu5IzE89hJawOyEg7SVIJHA49q7rStd0XXYHn0TV7HUYkbY8lnOsyqfQlScGvxC+Hfwy8a/FTxHPoPgbRn1W/gtzdSRLIqbYwyqTliO7Cvuf9mrxFpH7KHgXV/Cvx3ux4W1fVr4ahZWzgzmWEIELZjyB8wIwT2oA+yL/xt4O0y+lsNU8V6LZ3UXEkFxexo6/VSQR1rMsvhX8LYdah8QWPgDwvHfrMLuK+h06ESCTO4SK4XOc8gg1+dPxk+CPxM+O3xr134qfC/wANvrfhTWpVlsNQWZIhMqqEJCuQw+ZSOR2r9MvC1ncaf4J0axu4/Lnt7GCGRM52ssagj8xQB4T+2reeNbD9mxLjwFca5b6qNVtxv0ZpFm2ENnmPnHSvJP2MPDWtfEGz8WP8cNCvvEUlo8A08+LbZ7gwhg+/yvOBxnAzj2r69+IHxF8IfDDwoPEvjXVl0zTDMtv55jZ/nbOBhQT2NeX/APDZn7OmP+SgRf8AgLN/8TQB8WftdeKvEvwy/ac1Dwp8Odf1LwnoUdlbTJpei3L2lsrumWYRxkKCccnHNff3w98ceC9a+Dfhew1fxdol9d3mkW0VzBc30ckkzvEoZXVmySSSCD61+Yv7W/j3wr8Sf2m9Q8U+DdTXUdKlsraJLgIyAsiYYYbnrW58Lv2WPjk/jfwd4uHgqX+yDe2eoC5+0R/6ner7sbs/d5xQB9g/ta/B7wVZfssa5ceCvhro8GsrNb+U+k6WizgeYN2Ni7sYr8xdV8NeItCSOTXNB1LTUlJEbXls8IcjrjcBmv3lA+bNfC3/AAUq/wCRL8B4/wCf25/9FrQB8W+DtZ+NFh4eaHwDqPjS30rzSSmjPcCHzMfN/q+M1mX/AIM+Juq6nPqOpeFPFF5d3DmSW4nsZneRj1ZiVyT719ofsb/tC/CX4X/s9S+HPG/iqPTNSOpzXAgaGRzsYLg5UH0NfQv/AA2b+zp/0UCL/wABZv8A4mgD8qLfRfiN4LuV8S2mkeJNBltTldRS3mtjDnj/AFmBtznHWtD/AIXX8X8/8lQ8XY/7Cs//AMVX6D/Gr42/DX48fBLWvhZ8LfEK674r1hUSx09IXjMpVw7fM4CjCqTya+N/+GNP2iwf+SfS/wDgVD/8VQB5ref8LL+I8q6xfR+JvFMkX7lbuRZrsp327ucdelfpF+z94U+Blv8As2eEI/HGg+BoPESWQ+2pq8Nul2km5v8AWB/mDYx19q1v2LPhl41+FfwX1XQ/HWjtpd9PqbXEcTSK5KbFGcqSOoNfn1+1d/yeV4//AOwkf/QFoA/Rn9pbxn4Jvf2Q/HWm6V4r0KeZ9LMcNtb3sTM2GXCqoOTx2FflR4Lv/Hen65JN8P7nXoNRMREjaK0gl8vIzny+cdKo+F/DOs+MfF2n+GPDtmbzVL+UQ21uGALvjOMnjtX2P+zh4N8R/ss/E298d/HLTz4X0G8sW06C7dxMHnZlYLtj3Horc9KAPZf2ENT+I+o+BfF5+It54kuLpL+EWx1xpWcJ5ZyE8znGfSvlb9sPwb4u1X9tjxnf6X4W1m9tJWstlxb2UkiPiygBwwGDyCPrmv0q+G/xc8A/FnTr6+8B66uqwWMixXDiJo9jMMgfMBniuZ8ZftNfBf4f+N77wj4r8YJYaxYlBcWxt5GKb41kXkLg5V1P40Ac14t+Dvw7X9lDU7uy+Gfh4a1/wjJeN4dKiFx5/wBnzkYXO/d+Oa+Kf2OPhhf3/wC1LYW/jrwDc3GjmwujImsaazQFtny58xduc9K/UK98R6Np3gybxXeXaxaTDZ/bpLgqcCHZv3Y6/d7V5/4E/aO+D3xK8YxeFvBvi1NS1WWN5UgFvIhKoMscsoHAoA7rw74J8H+DkuB4T8L6ToguSpn/ALPtUg83bnG7aBnGTjNfmt+3L4Q8Wax+17qF9pHhnV7+2Om2iie1tJJUJCcjKgiv0H+JHxo+HHwlbTh4+8QrpR1AObXdE7+Zsxu+6DjG4fnXBn9sz9nPGf8AhYEXHP8Ax6zf/E0AfnV4L1D9oOHxJoGiS3PxCj0ZbuC3e0c3QgEG9VKFemzbkEdMV+rNv4A+E/gi5HiS18I+FPD0trnGoJaQ2piB4/1mBjOcda6Cy8TaNqPgmLxbZ3gl0eW0+3JchTzDt3bsdenNfHP7UP7TPwX+IH7L3iDwr4T8YJf6tdmEw24t5E3YlVjyVAHANAF79tnxv4mvfCPhZfg94p1G5ulvJTejwvdtI4QoNvmeScgZzjNfGP8AwlH7T/bWfigP+2t5X0N/wTZI/wCE/wDHBz/zD4P/AEYa+yfiD+0H8Jvhd4mj8P8AjfxUmmajJCLhYTA7nYSQDlQR2NAH5IWHgv4kaz4/s9Q13wp4mvprm+ia5nu7KZzLlxuLsy88dc1+lX7RfgHwR4G/Zb8TeLPBnhLRvD+vWNqklrqml2iW1zA25RuSRAGU4z0Ne86L4q0TxB4HtvF2k3gn0e5tvtcVztI3RYJ3YPPQGvkz9pD9p74J+N/2aPFXhTw34yjvNWvIBHBbi3kXcwdSRkrgdDQB8FH41/F//op/i7/waz//ABVH/C6vi/8A9FP8Xf8Ag1n/APiq4U9a9H+HXwK+KPxX0W71TwH4Zk1W0s5RBNIsyR7XIyB8xGeDQBr6R4x/aO1T7JeWXiP4j3tlM67Zori6kjkXODggkEda/Rb4ufB7wB/wyl4lvdK+Guhf26dDaWOW20uP7SZigJKkLu35z75rtf2evDGt+BP2YPCnhrxRZfYdS0+yKXUJYN5Z3MeoyDwaztF/al+B3iDxtbeEtJ8aRz6vdXP2SK2FtKN8uSNuSuOooA+M/wBgPwp4o0T9qO+vNZ8Oarp9ufD9zGJru0kiUsZoCFBYAZ4P5Gv0wHIoHTniloAKKKKAEb7poob7popoDD8Ff8k18Pf9gy2/9FLW7WF4K/5Jr4e/7Blt/wCilrdpAFB5FFFAHzD+1d+zH4n/AGgdY8L3nh/xFpOkrpEFxFKt+JCZDI0ZG3YD02Hr6186/wDDtv4k/wDRQfC3/fu4/wDiK/SiigD81/8Ah238Sf8AooPhb/v3cf8AxFH/AA7b+JP/AEUHwt/37uP/AIiv0oooA/Nf/h238Sf+ig+Fv+/dx/8AEUf8O2/iT/0UHwt/3xcf/EV+lFFAHIfDbwrqXgf4Q+G/B95Pa3VxpOnxWck8TMEkKLjcARnBrn/jx8NtZ+LfwI1nwHpl9Y6fdX/l7Li5LsibXDchRntXp9FAHyt+yx+y34s+AHi7XdX1zxFourR6lapbolkJVKFW3ZO5RWT+03+yL4y+OvxbtfF2i+KND0uCGwSzMF4JWYlWY7sqpGPmr6/ooA/Nf/h238Sf+ig+Fv8Av3cf/EUf8O2/iT/0UHwt/wB+7j/4iv0oooA+Rv2X/wBkvxj8BvipqXirWvE2h6rBd6Y9isNmJVZWMiPuO5QMfJj8as/tS/sqeLvj74/0XX9E8SaJpMWn2BtHjvRKzOxctuG1TxzivrCigDzj4IfD3V/hX8CNA8B6ld2V/daZE8clzbsyo+XLZAK5716D/pP9yL/vs/4VNRQB4v8AtK/BzX/jj8F18F6NqenaXci+iu/tF2XZNqBsjCqTnmvj/wD4dt/Ej/ooPhb/AL9z/wDxFfpRRQB+a/8Aw7b+JP8A0UHwt/37uP8A4iv0G8H6Jf8Ahr4e6F4euHt55dOsILN5Y3IVzHGFLDIzgkfrXRUUAQ/6T/zzi/77P+FfPP7VP7PPif8AaA0Pw5Y6Hrmk6Q2lXEs0jXvmMHDqAANqn0r6MooA/Nf/AIdt/Ekn/koPhX/vi4/+Io/4dt/En/ooPhb/AL93H/xFfpRRQB8OfA39iDxz8KPjvoXjzU/GPh+/tdOd2e3tlmV33IV4LLjvX27m5PWOL/vs/wCFTUUAQYuf7kX/AH2f8K+F/jH+wp48+Jfxz8SeO9P8Z+HLG21a6+0R286zF4xtAwSFxnivu+igD4N+EP7CXj34b/HDw145v/Gnhy9ttJuxcyW8CzB5AFIwMpjvXv8A+098EvEPx3+Flj4V0XVdM0qe3v1vGmvC7IQFZdoCrnPNe50UAfPH7K37Pvib9n/wr4h0rXNa0nV31S7juI3svMUIFTbg7lryf48fsS+Ofi3+0Lr/AMRNM8X+HtPtNTa3MdrcrM0ieXbxRHJVccmMn8a+36KAOG1/wbqmsfAK98AQ3FpFdXGiHSluWZjGrmHy92NucZ5r5o/Zz/Y08a/BX462njvV/FeganbQWk9ube0WVXJkXaDllxxX2hRQB8y/tWfs1eKf2gpvDD6Fr2kaQNHW4Ev23zG8zzNmNu1T02Hr6184/wDDtv4kf9FB8Lf9+5//AIiv0oooA4Tw/wCCtT0f9n+y+H01zaS3Vvon9lG4Vm8sv5Rj3DIzj9a+Ev8Ah238Sf8AooPhb/vi4/8AiK/SiigD5a/ZX/Zf8WfADxJ4g1LXPEWjasmqW0cCLZCVShVs5O5RWJ+01+yJ4y+OvxbtvF2i+KNC0u3isEtDDeCVnJVmOcqpGPmr7AooA8/8B+BNV8I/s96T8PLm6s7i7sdJOntcxswjZthXcARnHNfDMn/BN34kPM7D4geFgCxIyk//AMRX6TUUAfmv/wAO2/iT/wBFB8Lf9+7j/wCIr6o/Za+AviT4BeBNb0HW9Z0rVpdQvlu0ksvMVVAQLg7lBzxX0BRQBUuYrqazmhVIQXRlBLnHIx6V8M+Af2EvHnhH4+6P4/u/Gfhy4tbDVRqD20azB3XeW2glcZ5r7xooAjTzt3zqgHsxJ/lUlFFABRRRQAjfdNFDfdNFNAYfgr/kmvh7/sGW3/opa3awvBX/ACTXw9/2DLb/ANFLW7SAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigBG+6aKG+6aKaA57wXdWo+G3h4G5hB/sy2HLj/nktbn2u0/5+of++xRRVcorh9rtP8An6h/77FH2y0/5+of++xRRRyhcPtlp/z9Q/8AfYo+2Wn/AD9Q/wDfYooo5QuH2y0/5+of++xR9rtf+fmH/vsUUUcoXD7Zaf8AP1D/AN9ij7Zaf8/UP/fYooo5QuH2y0/5+of++xR9rtP+fqH/AL7FFFHKFw+12n/P1D/32KPtdp/z9Q/99iiijlC4fa7T/n6h/wC+xR9rtP8An6h/77FFFHKFw+2Wn/P1D/32KPtdp/z8w/8AfYooo5QuH2y0/wCfqH/vsUfbLT/n6h/77FFFHKFw+12n/P1D/wB9ij7Xa/8APzD/AN9iiijlC4fbLT/n6h/77FH2u0/5+Yf++xRRRyhcPtlp/wA/UP8A32KPtlp/z9Q/99iiijlC4fa7T/n6h/77FH2y0/5+of8AvsUUUcoXD7Xa/wDPzD/32KPtdp/z9Q/99iiijlC4fbLT/n6h/wC+xR9stP8An6h/77FFFHKFw+12n/P1D/32KPtlp/z9Q/8AfYooo5QuH2y0/wCfqH/vsUfbLT/n6h/77FFFHKFw+12v/PzD/wB9ij7Xaf8AP1D/AN9iiijlC4fbLT/n6h/77FH2y0/5+of++xRRRyhcPtlp/wA/UP8A32KPtlp/z9Q/99iiijlC4fa7X/n5h/77FH2u0/5+of8AvsUUUcoXD7Xaf8/UP/fYo+12n/P1D/32KKKOULh9rtP+fqH/AL7FH2y0/wCfqH/vsUUUcoXD7Xaf8/UP/fYo+12n/P1D/wB9iiijlC4fa7T/AJ+of++xR9rtP+fqH/vsUUUcoXD7Zaf8/UP/AH2KPtlp/wA/UP8A32KKKOULiNd2m0/6VD/32KKKKaigP//Z" alt="收款 QR Code" style="width:220px;max-width:80%;border-radius:12px"><br>
    <span class="muted">掃碼轉帳（台北富邦）後回報末五碼</span></p>
    <form id="payForm">
      <div class="field"><label>轉帳末五碼</label>
        <input type="text" name="last5" required maxlength="5" pattern="[0-9]{5}" placeholder="例：12345"></div>
      <div class="form-actions"><button type="submit" class="btn btn-primary">送出回報</button></div>
    </form>`);
  $("#payForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const last5 = new FormData(e.target).get("last5").trim();
    try {
      if (DEMO) {
        const arr = collection === "season_signups_private" ? state.seasonPrivate
          : collection === "tournament_signups_private" ? state.tourneyPrivate : state.privateSignups;
        const rec = arr.find((x) => x.id === signupId); if (rec) rec.payLast5 = last5;
        demoPersist();
      } else {
        const { F, db } = fb;
        await F.updateDoc(F.doc(db, collection, signupId),
          { payLast5: last5, updatedAt: F.serverTimestamp() });
      }
      toast("已回報，管理員核對後會標記已繳費");
      closeModal(); renderSeasonView();
    } catch (err) { toast("回報失敗：" + err.message); }
  });
}

async function openStats() {
  openModal("出席統計", `<p class="muted">載入中…</p>`);
  try {
    const { F, db } = fb;
    const [pubSnap, privSnap] = await Promise.all([
      F.getDocs(F.collection(db, "signups_public")),
      F.getDocs(F.collection(db, "signups_private")),
    ]);
    const privById = {};
    privSnap.forEach((d) => { privById[d.id] = d.data(); });
    const byName = {};
    pubSnap.forEach((d) => {
      const s = d.data(); const p = privById[d.id] || {};
      const r = byName[s.name] ||= { signup: 0, attended: 0, noShow: 0, paid: 0 };
      r.signup++; if (p.attended) r.attended++; if (p.noShow) r.noShow++; if (p.paid) r.paid++;
    });
    const sorted = Object.entries(byName).sort((a, b) => b[1].attended - a[1].attended);
    const maxAtt = Math.max(1, ...sorted.map(([, r]) => r.attended));
    const chart = sorted.slice(0, 15).map(([name, r]) =>
      `<div style="display:flex;align-items:center;gap:8px;margin:3px 0"><span style="width:90px;text-align:right">${esc(name)}</span><span style="flex:1;background:#e0e7ff;border-radius:6px"><span style="display:block;height:16px;border-radius:6px;background:#2563eb;width:${Math.round(r.attended / maxAtt * 100)}%"></span></span><span>${r.attended}次</span></div>`).join("");
    const rows = sorted
      .map(([name, r]) => `<li>${esc(name)}${r.noShow >= 2 ? ' <span class="tag" style="background:#fee2e2">⚠️ 放鳥多次</span>' : ""}・報名 ${r.signup}・到場 ${r.attended}・放鳥 ${r.noShow}・出席率 ${r.signup ? Math.round(r.attended / r.signup * 100) : 0}%</li>`).join("");
    openModal("出席統計", `<h4>到場次數排行</h4>${chart || '<p class="muted">尚無資料</p>'}<div class="roster"><ol>${rows || "<li>尚無資料</li>"}</ol></div>`);
  } catch (err) { openModal("出席統計", `<p>載入失敗：${esc(err.message)}</p>`); }
}
$("#statsBtn")?.addEventListener("click", openStats);

function openSubscribe() {
  const endpoint = window.NOTIFY_ENDPOINT || "";
  const icsUrl = endpoint ? endpoint + "?action=ics" : "";
  const webcal = icsUrl.replace(/^https:/, "webcal:");
  const google = "https://calendar.google.com/calendar/r?cid=" + encodeURIComponent(icsUrl);
  openModal("訂閱行事曆", `
    <p class="muted">訂閱後，目前公告與之後新增的場次會自動同步到你的行事曆。</p>
    <div style="display:flex;flex-direction:column;gap:10px;margin:14px 0">
      <a class="btn btn-primary" style="text-align:center;text-decoration:none" href="${google}" target="_blank" rel="noopener">📅 加入 Google 行事曆</a>
      <a class="btn" style="text-align:center;text-decoration:none" href="${webcal}">🍎 加入 Apple 行事曆</a>
      <button class="btn" id="copyIcsBtn" type="button">🔗 複製訂閱連結（Outlook 等）</button>
    </div>
    <p class="muted">Google 同步可能延遲數小時；Apple 約每小時更新。</p>
    <hr style="border:none;border-top:1px dashed #dbeafe;margin:14px 0">
    <p class="muted">📧 新場次開放報名時寄 email 通知我：</p>
    <div style="display:flex;gap:8px">
      <input id="subEmail" type="email" placeholder="你的 email" style="flex:1;border:1px solid #dbeafe;border-radius:14px;padding:10px 12px;font-size:15px">
      <button class="btn btn-primary" id="subEmailBtn" type="button">訂閱通知</button>
    </div>`);
  $("#subEmailBtn").addEventListener("click", async () => {
    const email = $("#subEmail").value.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { toast("請輸入正確的 email"); return; }
    try {
      const { F, db } = fb;
      await F.setDoc(F.doc(db, "subscribers", email), { email, createdAt: F.serverTimestamp() });
      toast("訂閱成功，開放報名時會寄信通知你");
      closeModal();
    } catch (e) { toast("訂閱失敗：" + e.message); }
  });
  $("#copyIcsBtn").addEventListener("click", async () => {
    await navigator.clipboard.writeText(icsUrl);
    toast("訂閱連結已複製");
  });
}
$("#subscribeBtn")?.addEventListener("click", openSubscribe);

$("#dropinTab")?.addEventListener("click", () => setView("dropin"));
$("#seasonTab")?.addEventListener("click", () => {
  setView("season");
  if (isAdmin()) loadSeasonAdminData();
});
$("#tournamentTab")?.addEventListener("click", () => setView("tournament"));
window.addEventListener("hashchange", () => setView(
  location.hash === "#season" ? "season" : location.hash === "#tournament" ? "tournament" : "dropin"));

$("#verifyBtn")?.addEventListener("click", () => resendVerificationEmail());
$("#adminBtn").addEventListener("click", async () => {
  if (DEMO) { state.demoAdmin = !state.demoAdmin; render(); toast(state.demoAdmin ? "已進入示範管理模式" : "已離開示範管理模式"); return; }
  if (!fb) return;
  if (state.user && state.user.email) {
    await fb.A.signOut(fb.auth);
    toast("已登出");
  } else loginModal();
});

/* ---------- 預建場次（批次建立，管理員再逐場開放） ---------- */
function sessionData(session, overrides = {}) {
  const { title, date, startTime, endTime, location, netType, capacity,
    feeMale, feeFemale, formatDesc, note, status, startISO, deadlineISO, seasonDeduct } = session;
  return { title: title || "", date, startTime, endTime, location, netType, capacity,
    feeMale, feeFemale, formatDesc, note, status, startISO: startISO || null, deadlineISO,
    seasonDeduct: seasonDeduct !== false, ...overrides };
}
async function opBatchCreate(list) {
  const exists = new Set(state.sessions.map((s) => `${s.date}|${s.netType}|${s.startTime}`));
  const fresh = list.filter((s) => !exists.has(`${s.date}|${s.netType}|${s.startTime}`));
  const skipped = list.length - fresh.length;
  if (DEMO) {
    fresh.forEach((s, i) => state.sessions.push({ id: "demo-batch-" + Date.now() + "-" + i, nextSeq: 1, ...s }));
    state.sessions.sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime));
    demoPersist(); render();
    return { created: fresh.length, skipped };
  }
  const { F, db } = fb;
  const batch = F.writeBatch(db);
  fresh.forEach((s) => {
    const payload = { ...s, deadlineTs: F.Timestamp.fromDate(new Date(s.deadlineISO)),
      nextSeq: 1, createdAt: F.serverTimestamp(), updatedAt: F.serverTimestamp(), createdBy: state.user.email };
    delete payload.deadlineISO;
    if (s.startISO) payload.startTs = F.Timestamp.fromDate(new Date(s.startISO));
    delete payload.startISO;
    batch.set(F.doc(F.collection(db, "sessions")), payload);
  });
  await batch.commit();
  return { created: fresh.length, skipped };
}function batchSessionForm() {
  const selected = new Set();
  let view = new Date(); view.setDate(1);
  const p2 = (n) => String(n).padStart(2, "0");
  const dateStrOf = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
  const calHtml = () => {
    const y = view.getFullYear(), m = view.getMonth();
    const first = new Date(y, m, 1).getDay();
    const days = new Date(y, m + 1, 0).getDate();
    const today = dateStrOf(new Date());
    let cells = "";
    for (let i = 0; i < first; i++) cells += "<span></span>";
    for (let d = 1; d <= days; d++) {
      const ds = `${y}-${p2(m + 1)}-${p2(d)}`;
      const sel = selected.has(ds);
      cells += `<button type="button" data-batch-date="${ds}" style="padding:8px 0;border-radius:10px;border:1px solid #dbeafe;cursor:pointer;${sel ? "background:#2563eb;color:#fff;font-weight:700" : "background:#fff"}${ds < today ? ";opacity:.35" : ""}">${d}</button>`;
    }
    return `<div style="display:flex;justify-content:space-between;align-items:center;margin:6px 0">
      <button type="button" class="btn" id="batchPrev">‹ 上月</button>
      <strong>${y} 年 ${m + 1} 月</strong>
      <button type="button" class="btn" id="batchNext">下月 ›</button></div>
      <div style="display:grid;grid-template-columns:repeat(7,1fr);gap:4px;text-align:center">
      ${"日一二三四五六".split("").map((w) => `<span class="muted">${w}</span>`).join("")}${cells}</div>
      <p class="muted">已選 ${selected.size} 天${selected.size ? "：" + [...selected].sort().map((s) => s.slice(5)).join("、") : "，點日期勾選"}</p>`;
  };
  openModal("批次預建場次", `
  <p class="muted">在行事曆勾選要建立場次的日期（可跨月），狀態先設為「尚未開放」，之後逐場開放。已存在的同日同時段場次會自動跳過。</p>
  <form id="batchForm">
    <div id="batchCal"></div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin:6px 0">
      <button type="button" class="btn" id="batchSat">快速選本月週六</button>
      <button type="button" class="btn" id="batchClearDates">清除選擇</button>
    </div>
    <div class="field"><label>地點</label><input type="text" name="location" required maxlength="60" value="羅東高中體育館"></div>
    <div class="field"><label><input type="checkbox" name="useSignupStart" checked> 設定報名開始（每場自動設為場次當週週三下列時間）</label>
      <div class="field"><label>報名開始時間（週三）</label><input type="time" name="signupStartTime" value="18:00"></div></div>
    <div class="grid2">
      <div class="field"><label>每場名額</label><input type="number" name="capacity" required min="1" max="100" value="18"></div>
      <div class="field"><label>賽制說明</label><input type="text" name="formatDesc" maxlength="120" value="18人3隊循環賽或15人制分組（現場抽籤分組）"></div>
    </div>
    <div class="field"><label><input type="checkbox" name="useFemale" checked> 女網場</label>
      <div class="grid2">
        <div class="field"><label>開始</label><input type="time" name="fStart" value="12:10"></div>
        <div class="field"><label>結束</label><input type="time" name="fEnd" value="15:10"></div>
        <div class="field"><label>費用（女）</label><input type="number" name="fFeeFemale" min="0" value="120"></div>
        <div class="field"><label>費用（男）</label><input type="number" name="fFeeMale" min="0" value="150"></div>
      </div></div>
    <div class="field"><label><input type="checkbox" name="useMale" checked> 男網場</label>
      <div class="grid2">
        <div class="field"><label>開始</label><input type="time" name="mStart" value="15:10"></div>
        <div class="field"><label>結束</label><input type="time" name="mEnd" value="18:10"></div>
        <div class="field"><label>費用（女）</label><input type="number" name="mFeeFemale" min="0" value="150"></div>
        <div class="field"><label>費用（男）</label><input type="number" name="mFeeMale" min="0" value="150"></div>
      </div></div>
    <div class="form-actions">
      <button type="button" class="btn" data-close>取消</button>
      <button type="submit" class="btn btn-primary">預建場次</button>
    </div>
  </form>`);
  const renderCal = () => {
    $("#batchCal").innerHTML = calHtml();
    $("#batchPrev").addEventListener("click", () => { view.setMonth(view.getMonth() - 1); renderCal(); });
    $("#batchNext").addEventListener("click", () => { view.setMonth(view.getMonth() + 1); renderCal(); });
    document.querySelectorAll("[data-batch-date]").forEach((b) => b.addEventListener("click", () => {
      selected.has(b.dataset.batchDate) ? selected.delete(b.dataset.batchDate) : selected.add(b.dataset.batchDate);
      renderCal();
    }));
  };
  renderCal();
  $("#batchSat").addEventListener("click", () => {
    const y = view.getFullYear(), m = view.getMonth();
    for (let d = 1; d <= new Date(y, m + 1, 0).getDate(); d++)
      if (new Date(y, m, d).getDay() === 6) selected.add(`${y}-${p2(m + 1)}-${p2(d)}`);
    renderCal();
  });
  $("#batchClearDates").addEventListener("click", () => { selected.clear(); renderCal(); });
  $("#modalBody [data-close]").addEventListener("click", closeModal);
  $("#batchForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!selected.size) { toast("請先在行事曆勾選日期"); return; }
    const fd = new FormData(e.target);
    const templates = [];
    if (fd.get("useFemale")) templates.push({ netType: "female", startTime: fd.get("fStart"), endTime: fd.get("fEnd"),
      feeFemale: Number(fd.get("fFeeFemale")), feeMale: Number(fd.get("fFeeMale")) });
    if (fd.get("useMale")) templates.push({ netType: "male", startTime: fd.get("mStart"), endTime: fd.get("mEnd"),
      feeFemale: Number(fd.get("mFeeFemale")), feeMale: Number(fd.get("mFeeMale")) });
    if (!templates.length) { toast("至少勾選一種網別"); return; }
    const list = [];
    [...selected].sort().forEach((dateStr) => {
      // 報名開始預設：場次當週週三 18:00（配合週三公告/自動開放節奏），可取消勾選或改時間。
      let startISO = null;
      if (fd.get("useSignupStart")) {
        const d = new Date(dateStr + "T00:00:00");
        d.setDate(d.getDate() - ((d.getDay() - 3 + 7) % 7));
        startISO = new Date(`${dateStrOf(d)}T${fd.get("signupStartTime") || "18:00"}:00`).toISOString();
      }
      templates.forEach((t) => list.push({
        title: "", date: dateStr, ...t,
        location: fd.get("location").trim(), capacity: Number(fd.get("capacity")),
        formatDesc: fd.get("formatDesc").trim(), note: "", status: "draft",
        startISO,
        deadlineISO: new Date(dateStr + "T09:00:00").toISOString(),
      }));
    });
    const btn = e.target.querySelector("[type=submit]"); btn.disabled = true;
    try {
      const r = await opBatchCreate(list);
      toast(`已預建 ${r.created} 場${r.skipped ? `，跳過已存在的 ${r.skipped} 場` : ""}`);
      closeModal(); render();
    } catch (err) { toast("建立失敗：" + err.message); btn.disabled = false; }
  });
}

/* ---------- 行事曆 ---------- */
function calDateTime(dateStr, timeStr) {
  return dateStr.replace(/-/g, "") + "T" + timeStr.replace(":", "") + "00";
}
function googleCalUrl(session) {
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: `排球臨打（${netLabel(session.netType)}）`,
    dates: `${calDateTime(session.date, session.startTime)}/${calDateTime(session.date, session.endTime)}`,
    ctz: "Asia/Taipei",
    location: session.location,
    details: `費用：${feeText(session)}${session.formatDesc ? "\n賽制：" + session.formatDesc : ""}\n報名頁：${location.href.split("#")[0]}`,
  });
  return "https://calendar.google.com/calendar/render?" + params.toString();
}
function downloadICS(session) {
  const escIcs = (s) => String(s).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
  const ics = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//ldvc-season//volleyball-signup//ZH",
    "BEGIN:VEVENT",
    `UID:${session.id}@ldvc-season`,
    `DTSTART;TZID=Asia/Taipei:${calDateTime(session.date, session.startTime)}`,
    `DTEND;TZID=Asia/Taipei:${calDateTime(session.date, session.endTime)}`,
    `SUMMARY:${escIcs(`排球臨打（${netLabel(session.netType)}）`)}`,
    `LOCATION:${escIcs(session.location)}`,
    `DESCRIPTION:${escIcs(`費用：${feeText(session)}${session.formatDesc ? "；賽制：" + session.formatDesc : ""}`)}`,
    "END:VEVENT", "END:VCALENDAR",
  ].join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([ics], { type: "text/calendar;charset=utf-8" }));
  a.download = `排球臨打-${session.date}-${netLabel(session.netType)}.ics`;
  a.click(); URL.revokeObjectURL(a.href);
}
function renderCalendar() {
  const box = $("#calendarBox");
  if (!box) return;
  if (!state.calMonth) {
    const now = new Date();
    state.calMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  }
  const y = state.calMonth.getFullYear(), m = state.calMonth.getMonth();
  const firstDow = new Date(y, m, 1).getDay();
  const days = new Date(y, m + 1, 0).getDate();
  const todayStr = (() => { const d = new Date(); const p2 = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; })();
  const byDate = {};
  state.sessions.forEach((s) => { (byDate[s.date] = byDate[s.date] || []).push(s); });
  let cells = WEEK.map((w) => `<div class="cal-dow">${w}</div>`).join("");
  for (let i = 0; i < firstDow; i++) cells += `<div class="cal-cell empty-cell"></div>`;
  for (let d = 1; d <= days; d++) {
    const p2 = (n) => String(n).padStart(2, "0");
    const dateStr = `${y}-${p2(m + 1)}-${p2(d)}`;
    const list = (byDate[dateStr] || []).sort((a, b) => a.startTime.localeCompare(b.startTime));
    cells += `<div class="cal-cell ${dateStr === todayStr ? "today" : ""}" ${list.length ? `data-cal-date="${dateStr}"` : ""}>
      <span class="cal-day">${d}</span>
      ${list.map((s) => `<span class="cal-event ${s.netType} ${s.status === "draft" ? "draft" : ""}">${s.startTime} ${netLabel(s.netType)}${s.status === "draft" ? "・未開放" : ""}</span>`).join("")}
    </div>`;
  }
  box.innerHTML = `
    <div class="cal-head">
      <button class="btn btn-small" data-cal-nav="-1" type="button">‹ 上月</button>
      <strong>${y} 年 ${m + 1} 月</strong>
      <button class="btn btn-small" data-cal-nav="1" type="button">下月 ›</button>
    </div>
    <div class="cal-grid">${cells}</div>`;
  box.querySelectorAll("[data-cal-nav]").forEach((b) => b.addEventListener("click", () => {
    state.calMonth = new Date(y, m + Number(b.dataset.calNav), 1);
    renderCalendar();
  }));
  box.querySelectorAll("[data-cal-date]").forEach((c) => c.addEventListener("click", () => {
    const s = (byDate[c.dataset.calDate] || [])[0];
    const el = s && document.getElementById("session-" + s.id);
    if (el) { el.scrollIntoView({ behavior: "smooth", block: "start" });
      el.classList.add("flash"); setTimeout(() => el.classList.remove("flash"), 1600); }
  }));
}

/* ---------- 管理員新報名提醒（頁面開啟時） ---------- */
const SEEN_KEY = "ldvc-seen-signups";
function seenIds() {
  try { return new Set(JSON.parse(localStorage.getItem(SEEN_KEY) || "[]")); }
  catch (e) { return new Set(); }
}
function checkNewSignups() {
  const banner = $("#adminBanner");
  if (!banner) return;
  const ids = state.publicSignups.map((s) => s.id);
  // 頁面開啟期間新進來的報名：即時提示＋桌面通知
  if (state.knownSignupIds && isAdmin()) {
    const fresh = state.publicSignups.filter((s) => !state.knownSignupIds.has(s.id));
    fresh.forEach((s) => {
      const session = state.sessions.find((x) => x.id === s.sessionId);
      const msg = `新報名：${s.name}（${session ? fmtDate(session.date) + " " + netLabel(session.netType) : ""}）`;
      toast(msg);
      if ("Notification" in window && Notification.permission === "granted") {
        try { new Notification("排球臨打新報名", { body: msg }); } catch (e) { /* ignore */ }
      }
    });
  }
  state.knownSignupIds = new Set(ids);
  if (!isAdmin()) { banner.hidden = true; return; }
  const seen = seenIds();
  const unseen = state.publicSignups.filter((s) => !seen.has(s.id));
  if (!unseen.length) { banner.hidden = true; return; }
  const names = unseen.slice(-5).map((s) => s.name).join("、");
  banner.hidden = false;
  banner.innerHTML = `<strong>有 ${unseen.length} 筆新報名</strong>：${esc(names)}${unseen.length > 5 ? " 等" : ""}
    ${"Notification" in window && Notification.permission === "default"
      ? `<button class="btn btn-small" id="notifyBtn" type="button">開啟桌面通知</button>` : ""}
    <button class="btn btn-small" id="markSeenBtn" type="button">標記已看</button>`;
  const mark = $("#markSeenBtn");
  if (mark) mark.addEventListener("click", () => {
    localStorage.setItem(SEEN_KEY, JSON.stringify(ids));
    banner.hidden = true;
  });
  const nb = $("#notifyBtn");
  if (nb) nb.addEventListener("click", async () => {
    await Notification.requestPermission();
    checkNewSignups();
  });
}


/* ---------- AI 功能（Apps Script + Gemini） ---------- */
function aiContext() {
  return state.sessions.map((s) => {
    const { confirmed, waitlist } = roster(s);
    return `${fmtDate(s.date)} ${s.startTime}–${s.endTime} ${netLabel(s.netType)} 地點:${s.location} ` +
      `費用:女${s.feeFemale}/男${s.feeMale} 正式${confirmed.length}/${s.capacity} 候補${waitlist.length} ` +
      `狀態:${s.status === "open" ? (signupNotStarted(s) ? "尚未開始報名" : "開放報名") : s.status === "draft" ? "尚未開放" : "已關閉"}` +
      `${s.startISO ? ` 報名開始:${fmtSignupDT(s.startISO)}` : ""} 報名截止:${fmtSignupDT(s.deadlineISO)}`;
  }).join("\n") + `\n報名連結:${location.origin}${location.pathname}\n規則:不用註冊也能報名;額滿自動候補,有人取消自動遞補;登入信箱可跨裝置管理自己的報名;公開名單只顯示姓名性別。`;
}
async function callAi(action, extra = {}) {
  const endpoint = window.NOTIFY_ENDPOINT;
  if (!endpoint) throw new Error("AI 尚未設定");
  const res = await fetch(endpoint, { method: "POST",
    headers: { "Content-Type": "text/plain" },
    body: JSON.stringify({ type: "ai", action, context: aiContext(), ...extra }) });
  const data = await res.json();
  if (data.error) throw new Error(data.error);
  return data.text;
}
function aiChatModal() {
  openModal("AI 小幫手", `
  <div id="aiChatLog" style="max-height:50vh;overflow:auto;display:flex;flex-direction:column;gap:8px;margin-bottom:12px">
    <div class="ai-msg ai-bot">嗨！我是排球臨打小幫手 🏐 場次、費用、候補、取消都可以問我。</div>
  </div>
  <form id="aiChatForm" style="display:flex;gap:8px">
    <input name="q" required placeholder="例如：這週六女網還有缺額嗎？" autocomplete="off"
      style="flex:1;border:1px solid #f3d7e0;border-radius:999px;padding:10px 14px;font-size:15px;font-family:inherit">
    <button class="btn btn-primary" type="submit">送出</button>
  </form>`);
  const log = $("#aiChatLog");
  $("#aiChatForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = e.target.q;
    const q = input.value.trim();
    if (!q) return;
    input.value = "";
    log.insertAdjacentHTML("beforeend", `<div class="ai-msg ai-user">${esc(q)}</div>`);
    log.insertAdjacentHTML("beforeend", `<div class="ai-msg ai-bot" id="aiTyping">思考中…</div>`);
    log.scrollTop = log.scrollHeight;
    try {
      const text = await callAi("chat", { question: q });
      $("#aiTyping").textContent = text;
    } catch (err) { $("#aiTyping").textContent = "抱歉，" + err.message; }
    log.scrollTop = log.scrollHeight;
  });
}
function aiAnnounce(session) {
  const checks = state.sessions.map((s) => {
    const { confirmed } = roster(s);
    return `<label style="display:flex;gap:8px;align-items:center;padding:8px 4px;border-bottom:1px dashed #f3d7e0;cursor:pointer">
      <input type="checkbox" class="ai-session-check" value="${s.id}" ${s.date === session.date ? "checked" : ""}>
      <span>${fmtDate(s.date)} ${s.startTime}–${s.endTime} ${netLabel(s.netType)}（正式 ${confirmed.length}/${s.capacity}）</span>
    </label>`;
  }).join("");
  openModal("AI 公告文案", `
    <p class="muted">勾選要寫進公告的場次（預設當天全部）：</p>
    <div style="max-height:40vh;overflow:auto;margin-bottom:12px">${checks}</div>
    ${linkOptionsHTML("aiAnn")}
    <div class="form-actions"><button class="btn btn-primary" id="aiAnnounceGo">生成公告</button></div>`);
  $("#aiAnnounceGo").addEventListener("click", async () => {
    const ids = [...document.querySelectorAll(".ai-session-check:checked")].map((c) => c.value);
    if (!ids.length) { toast("請至少勾選一場"); return; }
    const chosen = state.sessions.filter((s) => ids.includes(s.id));
    const wantFb = $("#aiAnnFb")?.checked, wantLine = $("#aiAnnLine")?.checked;
    localStorage.setItem("ldvc-announce-links", JSON.stringify({ fb: !!wantFb, line: !!wantLine }));
    openModal("AI 公告文案", `<p class="muted">生成中…</p>`);
    try {
      const detail = chosen.map((s) => {
        const { confirmed, waitlist } = roster(s);
        return `${fmtDate(s.date)} ${s.startTime}–${s.endTime} ${netLabel(s.netType)} 地點:${s.location} 費用:女${s.feeFemale}/男${s.feeMale} ` +
          `正式${confirmed.length}/${s.capacity} 缺額${Math.max(0, s.capacity - confirmed.length)} 候補${waitlist.length} ` +
          `賽制:${s.formatDesc || "現場分組"} 狀態:${s.status === "open" ? (signupNotStarted(s) ? "尚未開始報名" : "開放報名") : s.status === "draft" ? "尚未開放" : "已關閉"}` +
          `${s.startISO ? ` 報名開始:${fmtSignupDT(s.startISO)}` : ""} 報名截止:${fmtSignupDT(s.deadlineISO)}`;
      }).join("\n");
      const text = await callAi("announce", { context:
        `共 ${chosen.length} 場:\n${detail}\n報名連結:${location.origin}${location.pathname}\n` +
        `請把這些場次寫在同一則公告裡,每場分段列出日期時間、網別、缺額和費用。` });
      let finalText = text;
      if (wantFb) finalText += `\n●粉絲專頁：${FB_LINK}`;
      if (wantLine) finalText += `\n●LINE 社群：${LINE_COMMUNITY_LINK}`;
      openModal("AI 公告文案", `
        <textarea id="aiAnnounceText" rows="14" style="width:100%;border:1px solid #f3d7e0;border-radius:14px;padding:10px;font-size:15px;font-family:inherit">${esc(finalText)}</textarea>
        <div class="form-actions"><button class="btn btn-primary" id="aiAnnounceCopy">複製公告</button></div>`);
      $("#aiAnnounceCopy").addEventListener("click", async () => {
        await navigator.clipboard.writeText($("#aiAnnounceText").value);
        toast("公告已複製，貼到 LINE 群吧");
      });
    } catch (err) { openModal("AI 公告文案", `<p>抱歉，${esc(err.message)}</p>`); }
  });
}
async function aiAnalyze() {
  openModal("AI 名單分析", `<p class="muted">分析中…</p>`);
  try {
    const detail = state.sessions.map((s) => {
      const { confirmed, waitlist } = roster(s);
      const f = confirmed.filter((x) => x.gender === "female").length;
      return `${fmtDate(s.date)} ${netLabel(s.netType)} 正式${confirmed.length}(女${f}/男${confirmed.length - f}) 候補${waitlist.length}`;
    }).join("\n");
    const text = await callAi("analyze", { context: detail });
    openModal("AI 名單分析", `<div style="white-space:pre-wrap;line-height:1.7">${esc(text)}</div>`);
  } catch (err) { openModal("AI 名單分析", `<p>抱歉，${esc(err.message)}</p>`); }
}

/* ---------- 啟動 ---------- */
(async function init() {
  if (DEMO) {
    Object.assign(state, DemoStore.load());
    state.seasonTerms ||= []; state.seasonPublic ||= []; state.seasonPrivate ||= []; state.announcements ||= [];
    state.user = { uid: DemoStore.uid(), email: "", isAdmin: false };
    render();
  } else {
    try { await initFirebase(); }
    catch (e) { toast("Firebase 連線失敗，請檢查 firebase-config.js：" + e.message); }
  }
})();

// PWA：安裝到桌面
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
let deferredInstall = null;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault(); deferredInstall = e;
  const btn = document.createElement("button");
  btn.className = "btn btn-teal"; btn.textContent = "📲 安裝到桌面";
  btn.style.cssText = "position:fixed;left:16px;bottom:16px;z-index:50;box-shadow:0 4px 16px rgba(0,0,0,.25)";
  btn.addEventListener("click", async () => {
    btn.remove();
    deferredInstall.prompt();
    await deferredInstall.userChoice;
    deferredInstall = null;
  });
  document.body.appendChild(btn);
});

/* ---------- 管理員工具：催報/公告圖/備份/遞補追蹤 ---------- */
function promotedMap() {
  try { return JSON.parse(localStorage.getItem("ldvc-promoted") || "{}"); } catch { return {}; }
}
function markPromoted(signupId) {
  const m = promotedMap(); m[signupId] = Date.now();
  localStorage.setItem("ldvc-promoted", JSON.stringify(m));
}
async function copyVacancyText(session) {
  const { confirmed } = roster(session);
  const remaining = Math.max(0, session.capacity - confirmed.length);
  const text = signupNotStarted(session)
    ? `🏐 ${fmtDate(session.date)} ${session.startTime}–${session.endTime} ${netLabel(session.netType)} @${session.location} 將於 ${fmtSignupDT(session.startISO)} 開放報名，${fmtSignupDT(session.deadlineISO)} 截止：${location.origin}${location.pathname}`
    : remaining
    ? `🏐 ${fmtDate(session.date)} ${session.startTime}–${session.endTime} ${netLabel(session.netType)} @${session.location} 還缺 ${remaining} 名，歡迎報名！${location.origin}${location.pathname}`
    : `🏐 ${fmtDate(session.date)} ${netLabel(session.netType)} 已額滿，可排候補：${location.origin}${location.pathname}`;
  await navigator.clipboard.writeText(text);
  toast("催報文已複製");
}
function downloadAnnouncementImage(session) {
  const daySessions = state.sessions.filter((s) => s.date === session.date)
    .sort((a, b) => a.startTime.localeCompare(b.startTime));
  const n = daySessions.length;
  const cardH = n > 1 ? 330 : 560;
  const height = 300 + n * (cardH + 30) + 190;
  const c = document.createElement("canvas"); c.width = 1080; c.height = height;
  const x = c.getContext("2d");
  const rr = (a,b,w,h,r) => { x.beginPath(); x.roundRect(a,b,w,h,r); };
  x.fillStyle = "#1e40af"; x.fillRect(0,0,1080,height);
  x.fillStyle = "rgba(255,255,255,0.12)";
  for (let i=0;i<10;i++) for (let j=0;j<Math.ceil(height/110);j++) { x.beginPath(); x.arc(60+i*110+(j%2)*50, 60+j*110, 14, 0, 7); x.fill(); }
  x.fillStyle = "#facc15"; rr(60,60,960,190,60); x.fill();
  x.fillStyle = "#1e3a8a"; x.textAlign = "center";
  x.font = "bold 72px 'Microsoft JhengHei',sans-serif";
  x.fillText("🏐 羅東排委會季租活動", 540, 180);
  daySessions.forEach((s, idx) => {
    const { confirmed } = roster(s);
    const remaining = Math.max(0, s.capacity - confirmed.length);
    const top = 300 + idx * (cardH + 30);
    x.fillStyle = "#ffffff"; rr(90, top, 900, cardH, 56); x.fill();
    x.fillStyle = s.netType === "female" ? "#eab308" : "#2563eb";
    rr(340, top + 35, 400, 100, 50); x.fill();
    x.fillStyle = s.netType === "female" ? "#713f12" : "#ffffff";
    x.font = "bold 58px 'Microsoft JhengHei',sans-serif";
    x.fillText(netLabel(s.netType) + "臨打", 540, top + 105);
    x.fillStyle = "#1e3a8a";
    x.font = `bold ${n > 1 ? 64 : 92}px 'Microsoft JhengHei',sans-serif`;
    x.fillText(fmtDate(s.date), 540, top + (n > 1 ? 215 : 285));
    x.font = `${n > 1 ? 46 : 58}px 'Microsoft JhengHei',sans-serif`; x.fillStyle = "#334155";
    x.fillText(`🕐 ${s.startTime}–${s.endTime}　📍 ${s.location}`, 540, top + (n > 1 ? 290 : 390));
    if (n === 1) {
      x.fillStyle = remaining ? "#facc15" : "#fee2e2"; rr(290, top + 435, 500, 100, 50); x.fill();
      x.fillStyle = remaining ? "#713f12" : "#991b1b";
      x.font = "bold 54px 'Microsoft JhengHei',sans-serif";
      x.fillText(remaining ? `✨ 缺額 ${remaining} 名 ✨` : "已額滿・候補中", 540, top + 503);
    } else {
      x.fillStyle = remaining ? "#b45309" : "#991b1b";
      x.font = "bold 44px 'Microsoft JhengHei',sans-serif";
      // 缺額文字併入卡片右上
      x.textAlign = "right";
      x.fillText(remaining ? `缺額 ${remaining} 名` : "額滿候補", 940, top + 95);
      x.textAlign = "center";
    }
  });
  x.fillStyle = "rgba(255,255,255,0.85)"; x.font = "36px sans-serif";
  x.fillText("g11224465-blip.github.io/ldvc-season", 540, height - 45);
  const a = document.createElement("a");
  a.href = c.toDataURL("image/png");
  a.download = `公告圖-${session.date}${n > 1 ? "-全日" : "-" + session.netType}.png`;
  a.click();
  toast(n > 1 ? `已生成當日 ${n} 場公告圖` : "公告圖已下載");
}
async function exportBackup() {
  const data = { exportedAt: new Date().toISOString(), sessions: state.sessions,
    publicSignups: state.publicSignups, privateSignups: isAdmin() ? state.privateSignups : [],
    seasonTerms: state.seasonTerms, seasonPublicSignups: state.seasonPublic,
    seasonPrivateSignups: isAdmin() ? state.seasonPrivate : [],
    tournaments: state.tournaments, tournamentPublicSignups: state.tourneyPublic,
    tournamentPrivateSignups: isAdmin() ? state.tourneyPrivate : [],
    tournamentAnnouncements: state.tourneyAnnouncements };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `排球報名備份-${new Date().toISOString().slice(0, 10)}.json`;
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast("備份已匯出");
}
function noShowCount(name) {
  const ids = new Set(state.publicSignups.filter((s) => s.name === name).map((s) => s.id));
  return state.privateSignups.filter((p) => ids.has(p.id) && p.noShow).length;
}

$("#backupBtn")?.addEventListener("click", exportBackup);

const FB_LINK = "https://www.facebook.com/yilanLDVC";
const LINE_COMMUNITY_LINK = "https://reurl.cc/Rz36yg";
function linkOptionsHTML(prefix) {
  const pref = JSON.parse(localStorage.getItem("ldvc-announce-links") || '{"fb":true,"line":true}');
  return `<div style="display:flex;gap:16px;margin:10px 0;flex-wrap:wrap">
    <label><input type="checkbox" id="${prefix}Fb" ${pref.fb ? "checked" : ""}> 放入粉絲專頁連結</label>
    <label><input type="checkbox" id="${prefix}Line" ${pref.line ? "checked" : ""}> 放入 LINE 社群連結</label></div>`;
}
function appendLinks(text, prefix) {
  const fb = document.querySelector(`#${prefix}Fb`)?.checked;
  const line = document.querySelector(`#${prefix}Line`)?.checked;
  localStorage.setItem("ldvc-announce-links", JSON.stringify({ fb: !!fb, line: !!line }));
  let out = text;
  if (fb) out += `\n●粉絲專頁：${FB_LINK}`;
  if (line) out += `\n●LINE 社群：${LINE_COMMUNITY_LINK}`;
  return out;
}

/* ---------- 私下報名（隱藏加人） ---------- */
async function syncHiddenCount(session) {
  const count = state.hiddenSignups.filter((h) => h.sessionId === session.id).length;
  session.hiddenCount = count;
  if (!DEMO) {
    const { F, db } = fb;
    await F.updateDoc(F.doc(db, "sessions", session.id), { hiddenCount: count, updatedAt: F.serverTimestamp() });
  }
  render();
}
function openHidden(session) {
  const list = state.hiddenSignups.filter((h) => h.sessionId === session.id);
  openModal("🙈 私下報名（公開不顯示）", `
    <p class="muted">這裡加的人會佔正式名額，但公開名單看不到姓名；公開缺額會自動扣除。</p>
    ${list.length ? `<ol>${list.map((h) => `<li>${esc(h.name)}（${h.gender === "female" ? "女" : "男"}・${esc(h.level || "中階")}）
      <button class="btn btn-small btn-danger" data-hidden-del="${h.id}">移除</button></li>`).join("")}</ol>` : `<p class="muted">目前沒有私下報名</p>`}
    <form id="hiddenForm">
      <div class="field"><label>姓名</label><input name="name" required maxlength="30"></div>
      <div class="field"><label>性別</label><div class="radio-row">
        <label><input type="radio" name="gender" value="female">女</label>
        <label><input type="radio" name="gender" value="male" checked>男</label></div></div>
      <div class="field"><label>程度</label><div class="radio-row">
        ${["初學","中階","進階"].map((l) => `<label><input type="radio" name="level" value="${l}" ${l === "中階" ? "checked" : ""}>${l}</label>`).join("")}</div></div>
      <div class="form-actions"><button type="button" class="btn" data-close>關閉</button>
      <button type="submit" class="btn btn-primary">加入</button></div>
    </form>`);
  $("#modalBody [data-close]").addEventListener("click", closeModal);
  $("#modalBody").querySelectorAll("[data-hidden-del]").forEach((b) =>
    b.addEventListener("click", async () => {
      const h = state.hiddenSignups.find((x) => x.id === b.dataset.hiddenDel);
      if (!confirm(`移除私下報名 ${h.name}？`)) return;
      if (!DEMO) { const { F, db } = fb; await F.deleteDoc(F.doc(db, "hidden_signups", h.id)); }
      state.hiddenSignups = state.hiddenSignups.filter((x) => x.id !== h.id);
      await syncHiddenCount(session); openHidden(session);
    }));
  $("#hiddenForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const data = { sessionId: session.id, name: fd.get("name").trim(), gender: fd.get("gender"), level: fd.get("level") };
    try {
      if (DEMO) state.hiddenSignups.push({ id: "hidden-" + Date.now(), ...data });
      else {
        const { F, db } = fb;
        const ref = await F.addDoc(F.collection(db, "hidden_signups"), { ...data, createdAt: F.serverTimestamp() });
        state.hiddenSignups.push({ id: ref.id, ...data });
      }
      await syncHiddenCount(session);
      toast("已加入私下報名"); openHidden(session);
    } catch (err) { toast("加入失敗：" + err.message); }
  });
}

/* ---------- 會內賽報名 ---------- */
function tourneySignupsOf(tid) {
  return state.tourneyPublic.filter((x) => x.tournamentId === tid).sort((a, b) => a.seq - b.seq);
}
function tourneyRoster(t) {
  const all = tourneySignupsOf(t.id);
  return { confirmed: all.slice(0, t.capacity), waitlist: all.slice(t.capacity), all };
}
function tourneyOpen(t) {
  const now = new Date();
  return t.status === "open" && new Date(t.startISO) <= now && new Date(t.deadlineISO) > now;
}
function myTourneySignup(tid) {
  if (!state.user) return null;
  return state.tourneyPublic.find((x) => x.tournamentId === tid && x.uid === state.user.uid) || null;
}
function tourneyPrivateOf(id) { return state.tourneyPrivate.find((x) => x.id === id) || null; }
/* 會內賽身分收費：member 季費/排委會會員免費、nonmember 非會員收卡片男女費用、join 現場入會 500 元。
   舊報名無 memberType 視為 nonmember。 */
const JOIN_FEE = 500;
const JOIN_FORM_URL = "https://docs.google.com/forms/d/e/1FAIpQLSd6oBHpVLVg5FjQDd5JgSHSIG0Oh3qrwCqqua_idCHyOE2krw/viewform";
const MEMBER_TYPE_LABEL = { member: "會員免費", nonmember: "非會員", join: "現場入會" };
function tourneyMemberType(priv) {
  return ["member", "nonmember", "join"].includes(priv?.memberType) ? priv.memberType : "nonmember";
}
function tourneyFeeFor(t, signup) {
  const type = tourneyMemberType(tourneyPrivateOf(signup.id));
  if (type === "member") return 0;
  if (type === "join") return JOIN_FEE;
  return feeOf(t, signup.gender);
}
function tourneyFeeText(t) {
  return `會員免費／非會員 ${feeText(t)}／現場入會 ${JOIN_FEE} 元`;
}
function canSeeTournamentTab() {
  if (isAdmin()) return true;
  if (DEMO) return localStorage.getItem("ldvc-tournament-tab-visible") === "1";
  return state.tournamentTabPublic === true;
}
function tournamentTabIsPublic() {
  return DEMO ? localStorage.getItem("ldvc-tournament-tab-visible") === "1" : state.tournamentTabPublic === true;
}
async function opToggleTournamentTab() {
  if (!isAdmin()) throw new Error("只有管理員可以切換會內賽頁籤可見性");
  const next = !tournamentTabIsPublic();
  if (DEMO) {
    localStorage.setItem("ldvc-tournament-tab-visible", next ? "1" : "0");
    renderSeasonView();
    return next;
  }
  const { F, db } = fb;
  await F.setDoc(F.doc(db, "settings", "tournament_tab"),
    { visible: next, updatedAt: F.serverTimestamp(), updatedBy: state.user.email }, { merge: true });
  state.tournamentTabPublic = next;
  renderSeasonView();
  return next;
}
async function opTourneySignup(t, { name, gender, level, contact, note, memberType }, manualUid = null) {
  if (!canSeeTournamentTab()) throw new Error("會內賽報名目前未開放");
  assertEmailVerifiedForSignup();
  const uid = manualUid || state.user.uid;
  const id = `${t.id}_${uid}`;
  if (DEMO) {
    if (state.tourneyPublic.some((x) => x.id === id)) throw new Error("你已經報名這場會內賽了");
    const seq = t.nextSeq; t.nextSeq += 1;
    state.tourneyPublic.push({ id, tournamentId: t.id, uid, name, gender, seq });
    state.tourneyPrivate.push({ id, tournamentId: t.id, uid, contact, note, level, memberType: memberType || "nonmember", paid: false, payLast5: "" });
    demoPersist(); renderSeasonView();
    return seq;
  }
  const { F, db } = fb;
  let seq = null;
  await F.runTransaction(db, async (tx) => {
    const tRef = F.doc(db, "tournaments", t.id);
    const pubRef = F.doc(db, "tournament_signups_public", id);
    const privRef = F.doc(db, "tournament_signups_private", id);
    const [tSnap, pubSnap] = await Promise.all([tx.get(tRef), tx.get(pubRef)]);
    if (!tSnap.exists()) throw new Error("比賽不存在");
    const d = tSnap.data();
    const now = new Date();
    if (d.status !== "open" || d.startTs.toDate() > now || d.deadlineTs.toDate() <= now)
      throw new Error("這場會內賽尚未開放或已截止報名");
    if (pubSnap.exists()) throw new Error("你已經報名這場會內賽了");
    seq = d.nextSeq;
    tx.set(pubRef, { tournamentId: t.id, uid, name, gender, seq,
      createdAt: F.serverTimestamp(), updatedAt: F.serverTimestamp() });
    tx.set(privRef, { tournamentId: t.id, uid, contact, note, level: level || "中階",
      memberType: memberType || "nonmember",
      email: (state.user && state.user.email) || "",
      createdAt: F.serverTimestamp(), updatedAt: F.serverTimestamp() });
    tx.update(tRef, { nextSeq: seq + 1 });
  });
  return seq;
}
async function opTourneyCancel(signup) {
  const t = state.tournaments.find((x) => x.id === signup.tournamentId);
  let promoted = null;
  if (t) {
    const { confirmed, waitlist } = tourneyRoster(t);
    if (confirmed.some((s) => s.id === signup.id) && waitlist.length) promoted = waitlist[0];
  }
  if (DEMO) {
    state.tourneyPublic = state.tourneyPublic.filter((x) => x.id !== signup.id);
    state.tourneyPrivate = state.tourneyPrivate.filter((x) => x.id !== signup.id);
    demoPersist(); renderSeasonView(); return;
  }
  const { F, db } = fb;
  const batch = F.writeBatch(db);
  batch.delete(F.doc(db, "tournament_signups_public", signup.id));
  batch.delete(F.doc(db, "tournament_signups_private", signup.id));
  await batch.commit();
  if (promoted) postNotify({ type: "tourney-promoted", signupId: promoted.id, tournamentId: t.id });
}
async function opTourneyUpdate(signup, { name, gender, level, contact, note, memberType }) {
  if (DEMO) {
    Object.assign(signup, { name, gender });
    const p = tourneyPrivateOf(signup.id); if (p) Object.assign(p, { contact, note, level, memberType: memberType || "nonmember" });
    demoPersist(); renderSeasonView(); return;
  }
  const { F, db } = fb;
  const batch = F.writeBatch(db);
  batch.update(F.doc(db, "tournament_signups_public", signup.id),
    { name, gender, updatedAt: F.serverTimestamp() });
  batch.update(F.doc(db, "tournament_signups_private", signup.id),
    { contact, note, level: level || "中階", memberType: memberType || "nonmember",
      updatedAt: F.serverTimestamp() });
  await batch.commit();
}
async function opSaveTournament(data, existingId = null) {
  if (DEMO) {
    if (existingId) Object.assign(state.tournaments.find((x) => x.id === existingId), data);
    else state.tournaments.unshift({ id: "demo-tourney-" + Date.now(), nextSeq: 1, ...data });
    demoPersist(); renderSeasonView(); return;
  }
  const { F, db } = fb;
  const payload = { ...data,
    startTs: F.Timestamp.fromDate(new Date(data.startISO)),
    deadlineTs: F.Timestamp.fromDate(new Date(data.deadlineISO)),
    updatedAt: F.serverTimestamp() };
  delete payload.startISO; delete payload.deadlineISO;
  if (existingId) await F.updateDoc(F.doc(db, "tournaments", existingId), payload);
  else await F.addDoc(F.collection(db, "tournaments"),
    { ...payload, nextSeq: 1, createdAt: F.serverTimestamp(), createdBy: state.user.email });
}
async function opDeleteTournament(t) {
  if (DEMO) {
    state.tournaments = state.tournaments.filter((x) => x.id !== t.id);
    state.tourneyPublic = state.tourneyPublic.filter((x) => x.tournamentId !== t.id);
    state.tourneyPrivate = state.tourneyPrivate.filter((x) => x.tournamentId !== t.id);
    demoPersist(); renderSeasonView(); return;
  }
  const { F, db } = fb;
  const batch = F.writeBatch(db);
  tourneySignupsOf(t.id).forEach((x) => {
    batch.delete(F.doc(db, "tournament_signups_public", x.id));
    batch.delete(F.doc(db, "tournament_signups_private", x.id));
  });
  batch.delete(F.doc(db, "tournaments", t.id));
  await batch.commit();
}
async function opSaveTourneyAnnouncement(data, existingId = null) {
  if (DEMO) {
    if (existingId) Object.assign(state.tourneyAnnouncements.find((a) => a.id === existingId), data);
    else state.tourneyAnnouncements.unshift({ id: "demo-tann-" + Date.now(), createdAtISO: new Date().toISOString(), ...data });
    demoPersist(); renderSeasonView(); return;
  }
  const { F, db } = fb;
  if (existingId) await F.updateDoc(F.doc(db, "tournament_announcements", existingId),
    { ...data, updatedAt: F.serverTimestamp() });
  else await F.addDoc(F.collection(db, "tournament_announcements"),
    { ...data, createdAt: F.serverTimestamp(), updatedAt: F.serverTimestamp(), createdBy: state.user.email });
}
async function opDeleteTourneyAnnouncement(ann) {
  if (DEMO) {
    state.tourneyAnnouncements = state.tourneyAnnouncements.filter((a) => a.id !== ann.id);
    demoPersist(); renderSeasonView(); return;
  }
  const { F, db } = fb;
  await F.deleteDoc(F.doc(db, "tournament_announcements", ann.id));
}
function tourneyPdfEmbedUrl(url) {
  const s = String(url || "").trim();
  const m = s.match(/drive\.google\.com\/file\/d\/([\w-]+)/) || s.match(/[?&]id=([\w-]+)/);
  if (s.includes("drive.google.com") && m) return `https://drive.google.com/file/d/${m[1]}/preview`;
  return "";
}
function compressImageFile(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, 1200 / img.width);
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      let quality = 0.7;
      let data = c.toDataURL("image/jpeg", quality);
      while (data.length > 850000 && quality > 0.3) {
        quality -= 0.1;
        data = c.toDataURL("image/jpeg", quality);
      }
      if (data.length > 900000) reject(new Error("圖片壓縮後仍太大，請換小一點的圖或裁切後再傳"));
      else resolve(data);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("圖片讀取失敗，請確認是 JPG/PNG")); };
    img.src = url;
  });
}
function tourneyAnnouncementForm(existing = null, preset = null) {
  let imageData = existing?.imageData || "";
  const rows = (existing?.scheduleRows || preset?.scheduleRows || []).map((r) => ({ ...r }));
  openModal(existing ? "編輯會內賽公告" : "新增會內賽公告", `
  <form id="tAnnForm">
    <div class="field"><label>標題</label>
      <input type="text" name="title" required maxlength="80" value="${esc(preset?.title || existing?.title || "")}" placeholder="例：分組名單與賽程"></div>
    <div class="field"><label>內容</label>
      <textarea name="body" maxlength="5000" rows="6" placeholder="公告內容（分組名單、賽程…）">${esc(preset?.body || existing?.body || "")}</textarea></div>
    <div class="field"><label>🗓️ 賽程時程表（選填）</label>
      <div id="schedRows"></div>
      <button type="button" class="btn btn-small" id="schedAdd">＋ 新增一列（時間／場地／對戰）</button></div>
    <div class="field"><label>🖼️ 公告圖片（選填，JPG/PNG）</label>
      <input type="file" id="tAnnImage" accept="image/jpeg,image/png">
      <p class="muted">圖片會在瀏覽器壓縮（寬 1200、品質 0.7）後存入公告，免費不用升級；太大會提示換圖。</p>
      <div id="tAnnImagePreview">${imageData ? `<img class="tourney-ann-img" src="${imageData}" alt="公告圖片">
        <button type="button" class="btn btn-small btn-danger" id="tAnnImageRemove">移除圖片</button>` : ""}</div></div>
    <div class="field"><label>📄 PDF 連結（選填）</label>
      <input type="url" name="pdfUrl" maxlength="500" value="${esc(existing?.pdfUrl || "")}" placeholder="貼 Google Drive 分享連結">
      <p class="muted">PDF 檔案太大無法直接存網站，請先上傳 Google Drive、開啟「知道連結的人可檢視」分享，再把連結貼這裡，公告會嵌入預覽。</p></div>
    <div class="form-actions">
      <button type="button" class="btn" data-close>取消</button>
      <button type="submit" class="btn btn-primary">${existing ? "儲存公告" : "發布公告"}</button>
    </div>
  </form>`);
  const renderRows = () => {
    $("#schedRows").innerHTML = rows.map((r, i) => `
      <div class="sched-row">
        <input type="text" data-sched="time" data-i="${i}" maxlength="30" placeholder="時間 例：09:00" value="${esc(r.time || "")}">
        <input type="text" data-sched="court" data-i="${i}" maxlength="30" placeholder="場地 例：A 場" value="${esc(r.court || "")}">
        <input type="text" data-sched="match" data-i="${i}" maxlength="80" placeholder="對戰 例：第1組 vs 第2組" value="${esc(r.match || "")}">
        <button type="button" class="btn btn-small btn-danger" data-sched-del="${i}">刪</button>
      </div>`).join("");
    $("#schedRows").querySelectorAll("[data-sched]").forEach((inp) =>
      inp.addEventListener("input", () => { rows[Number(inp.dataset.i)][inp.dataset.sched] = inp.value; }));
    $("#schedRows").querySelectorAll("[data-sched-del]").forEach((b) =>
      b.addEventListener("click", () => { rows.splice(Number(b.dataset.schedDel), 1); renderRows(); }));
  };
  renderRows();
  $("#schedAdd").addEventListener("click", () => {
    if (rows.length >= 60) { toast("時程表最多 60 列"); return; }
    rows.push({ time: "", court: "", match: "" }); renderRows();
  });
  const bindRemove = () => $("#tAnnImageRemove")?.addEventListener("click", () => {
    imageData = ""; $("#tAnnImagePreview").innerHTML = "";
  });
  bindRemove();
  $("#tAnnImage").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      imageData = await compressImageFile(file);
      $("#tAnnImagePreview").innerHTML = `<img class="tourney-ann-img" src="${imageData}" alt="公告圖片">
        <button type="button" class="btn btn-small btn-danger" id="tAnnImageRemove">移除圖片</button>`;
      bindRemove();
      toast("圖片已壓縮，可發布");
    } catch (err) { toast(err.message); e.target.value = ""; }
  });
  $("#modalBody [data-close]").addEventListener("click", closeModal);
  $("#tAnnForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const scheduleRows = rows
      .map((r) => ({ time: (r.time || "").trim(), court: (r.court || "").trim(), match: (r.match || "").trim() }))
      .filter((r) => r.time || r.court || r.match);
    const data = { title: fd.get("title").trim(), body: fd.get("body").trim(),
      scheduleRows, imageData, pdfUrl: fd.get("pdfUrl").trim() };
    if (!data.body && !scheduleRows.length && !imageData && !data.pdfUrl) {
      toast("請至少填內容、時程表、圖片或 PDF 連結其中一項"); return;
    }
    const btn = e.target.querySelector("[type=submit]"); btn.disabled = true;
    try { await opSaveTourneyAnnouncement(data, existing?.id || null); toast("公告已發布"); closeModal(); renderSeasonView(); }
    catch (err) { toast("儲存失敗：" + err.message); btn.disabled = false; }
  });
}
function renderTourneyAnnouncements() {
  const box = $("#tourneyAnnouncementBox");
  if (!box) return;
  const list = [...state.tourneyAnnouncements]
    .sort((a, b) => String(b.createdAtISO).localeCompare(String(a.createdAtISO)));
  if (!list.length && !isAdmin()) { box.hidden = true; box.innerHTML = ""; return; }
  box.hidden = false;
  box.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
      <h2>📢 會內賽公告欄</h2>
      ${isAdmin() ? `<button class="btn btn-primary" id="newTAnnBtn" type="button">＋ 新增公告</button>` : ""}
    </div>
    ${list.length ? list.map((a) => {
      const embed = tourneyPdfEmbedUrl(a.pdfUrl);
      return `
    <article style="padding:10px 0;border-bottom:1px dashed #dbeafe">
      <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap">
        <strong>${esc(a.title)}</strong>
        <span class="muted">${fmtDateTime(a.createdAtISO)}</span>
      </div>
      ${a.body ? `<p style="white-space:pre-wrap;line-height:1.7;margin:6px 0">${esc(a.body)}</p>` : ""}
      ${a.scheduleRows?.length ? `<table class="tourney-schedule-table">
        <thead><tr><th>時間</th><th>場地</th><th>對戰組合</th></tr></thead>
        <tbody>${a.scheduleRows.map((r) => `<tr><td>${esc(r.time || "")}</td><td>${esc(r.court || "")}</td><td>${esc(r.match || "")}</td></tr>`).join("")}</tbody>
      </table>` : ""}
      ${a.imageData ? `<img class="tourney-ann-img" src="${a.imageData}" alt="${esc(a.title)}">` : ""}
      ${embed ? `<iframe class="tourney-pdf-frame" src="${esc(embed)}" title="${esc(a.title)} PDF" loading="lazy"></iframe>` : ""}
      <div class="session-actions">
        ${a.pdfUrl ? `<a class="btn btn-small" href="${esc(a.pdfUrl)}" target="_blank" rel="noopener">📄 開啟 PDF</a>` : ""}
        <button class="btn btn-small" data-tann-png="${esc(a.id)}" type="button">🖼️ 下載公告圖 PNG</button>
        ${isAdmin() ? `<button class="btn btn-small" data-tann-edit="${esc(a.id)}" type="button">✏️ 編輯</button>
        <button class="btn btn-small btn-danger" data-tann-delete="${esc(a.id)}" type="button">🗑️ 刪除</button>` : ""}
      </div>
    </article>`;
    }).join("") : `<p class="muted">目前沒有公告。分組名單、賽程時程表、圖片與 PDF 可公告在這裡。</p>`}`;
  $("#newTAnnBtn")?.addEventListener("click", () => tourneyAnnouncementForm());
  box.querySelectorAll("[data-tann-edit]").forEach((b) => b.addEventListener("click", () =>
    tourneyAnnouncementForm(state.tourneyAnnouncements.find((a) => a.id === b.dataset.tannEdit))));
  box.querySelectorAll("[data-tann-delete]").forEach((b) => b.addEventListener("click", async () => {
    const ann = state.tourneyAnnouncements.find((a) => a.id === b.dataset.tannDelete);
    if (!confirm(`確定刪除公告「${ann.title}」？`)) return;
    try { await opDeleteTourneyAnnouncement(ann); toast("公告已刪除"); renderSeasonView(); }
    catch (e) { toast("刪除失敗：" + e.message); }
  }));
  box.querySelectorAll("[data-tann-png]").forEach((b) => b.addEventListener("click", () => {
    const ann = state.tourneyAnnouncements.find((a) => a.id === b.dataset.tannPng);
    const schedText = (ann.scheduleRows || []).map((r) => `${r.time} ${r.court} ${r.match}`).join("\n");
    downloadTourneyTextImage(ann.title, [ann.body, schedText].filter(Boolean).join("\n"), `會內賽公告-${ann.title}.png`);
  }));
}
function renderTourneyCalendar() {
  const box = $("#tourneyCalendarBox");
  if (!box) return;
  if (!state.tournCalMonth) {
    const now = new Date();
    state.tournCalMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  }
  const y = state.tournCalMonth.getFullYear(), m = state.tournCalMonth.getMonth();
  const firstDow = new Date(y, m, 1).getDay();
  const days = new Date(y, m + 1, 0).getDate();
  const p2 = (n) => String(n).padStart(2, "0");
  const dateKey = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
  const todayStr = dateKey(new Date());
  const byDate = {};
  const add = (dateStr, label, cls, t) => {
    (byDate[dateStr] = byDate[dateStr] || []).push({ label, cls, id: t.id });
  };
  state.tournaments.filter((t) => isAdmin() || t.status !== "draft").forEach((t) => {
    const regStart = new Date(t.startISO); regStart.setHours(0,0,0,0);
    const regEnd = new Date(t.deadlineISO); regEnd.setHours(0,0,0,0);
    for (let d = new Date(regStart); d <= regEnd; d.setDate(d.getDate() + 1)) {
      const key = dateKey(d);
      const label = key === dateKey(regStart) ? `📝 ${t.title} 報名開始`
        : key === dateKey(regEnd) ? `⏰ ${t.title} 報名截止`
        : `📝 ${t.title} 報名中`;
      add(key, label, key === dateKey(regEnd) ? "deadline" : "reg", t);
    }
    if (t.matchStartDate) {
      const start = new Date(t.matchStartDate + "T00:00:00");
      const end = new Date((t.matchEndDate || t.matchStartDate) + "T00:00:00");
      for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
        const key = dateKey(d);
        const label = key === t.matchStartDate && key === (t.matchEndDate || t.matchStartDate)
          ? `🏆 ${t.title} 比賽日`
          : key === t.matchStartDate ? `🏆 ${t.title} 比賽開始`
          : key === (t.matchEndDate || t.matchStartDate) ? `🏆 ${t.title} 比賽結束`
          : `🏆 ${t.title} 比賽期間`;
        add(key, label, "match", t);
      }
    }
  });
  let cells = WEEK.map((w) => `<div class="cal-dow">${w}</div>`).join("");
  for (let i = 0; i < firstDow; i++) cells += `<div class="cal-cell empty-cell"></div>`;
  for (let d = 1; d <= days; d++) {
    const dateStr = `${y}-${p2(m + 1)}-${p2(d)}`;
    const list = byDate[dateStr] || [];
    cells += `<div class="cal-cell ${dateStr === todayStr ? "today" : ""}" ${list.length ? `data-tcal-id="${esc(list[0].id)}"` : ""}>
      <span class="cal-day">${d}</span>
      ${list.map((e) => `<span class="cal-event tourney-${e.cls}">${esc(e.label)}</span>`).join("")}
    </div>`;
  }
  box.innerHTML = `
    <div class="cal-head">
      <button class="btn btn-small" data-tcal-nav="-1" type="button">‹ 上月</button>
      <strong>${y} 年 ${m + 1} 月</strong>
      <button class="btn btn-small" data-tcal-nav="1" type="button">下月 ›</button>
    </div>
    <div class="cal-grid">${cells}</div>
    <p class="muted">📝 報名期間・⏰ 報名截止・🏆 比賽日（開始／期間／結束）。點日期跳到該比賽卡片。</p>`;
  box.querySelectorAll("[data-tcal-nav]").forEach((b) => b.addEventListener("click", () => {
    state.tournCalMonth = new Date(y, m + Number(b.dataset.tcalNav), 1);
    renderTourneyCalendar();
  }));
  box.querySelectorAll("[data-tcal-id]").forEach((c) => c.addEventListener("click", () => {
    const el = document.getElementById("tournament-" + c.dataset.tcalId);
    if (el) { el.scrollIntoView({ behavior: "smooth", block: "start" });
      el.classList.add("flash"); setTimeout(() => el.classList.remove("flash"), 1600); }
  }));
}
function tourneyCard(t) {
  const { confirmed, waitlist } = tourneyRoster(t);
  const open = tourneyOpen(t);
  const remaining = Math.max(t.capacity - confirmed.length, 0);
  const pct = Math.min(100, Math.round((confirmed.length / Math.max(t.capacity, 1)) * 100));
  const mine = myTourneySignup(t.id);
  const mineWait = mine ? confirmed.every((x) => x.id !== mine.id) : false;
  const statusBadge = t.status === "draft" ? `<span class="badge badge-draft">尚未開放</span>`
    : open ? (remaining === 0 ? `<span class="badge badge-full">額滿候補中</span>` : `<span class="badge badge-open">報名中</span>`)
    : `<span class="badge badge-closed">${new Date(t.startISO) > new Date() ? "尚未開始" : "已截止"}</span>`;
  const row = (x) => {
    const priv = tourneyPrivateOf(x.id);
    const isMine = state.user && x.uid === state.user.uid;
    return `<li class="${isMine ? "mine" : ""}">
      <span class="row-actions">
        ${isMine || isAdmin() ? `<button class="btn btn-small" data-tourney-edit-signup="${esc(x.id)}" type="button">編輯</button>` : ""}
        ${isMine && tourneyMemberType(priv) !== "member" ? `<button class="btn btn-small" data-tourney-pay="${esc(x.id)}" type="button">💳 回報繳費</button>` : ""}
        ${isMine ? `<button class="btn btn-small btn-danger" data-tourney-cancel="${esc(x.id)}" type="button">取消我的報名</button>`
          : isAdmin() ? `<button class="btn btn-small btn-danger" data-tourney-remove="${esc(x.id)}" type="button">移除</button>` : ""}
      </span>
      ${esc(x.name)} <span class="tag ${x.gender === "female" ? "f" : "m"}">${x.gender === "female" ? "女" : "男"}</span>${isAdmin() && priv?.level ? ` <span class="tag">${esc(priv.level)}</span>` : ""}${isAdmin() && priv ? ` <span class="tag">${MEMBER_TYPE_LABEL[tourneyMemberType(priv)]}</span>` : ""}
      ${isAdmin() && priv ? `<div class="sub">聯絡：${esc(priv.contact || "—")}${priv.note ? `・備註：${esc(priv.note)}` : ""}</div>
      ${tourneyMemberType(priv) === "member" ? `<div class="checks"><span class="tag">🎫 會員免費</span></div>`
        : `<div class="checks"><label><input type="checkbox" data-tourney-paid="${esc(x.id)}" ${priv.paid ? "checked" : ""}> 已繳費（${tourneyFeeFor(t, x)} 元）</label>
      ${priv.payLast5 ? `<span class="tag">末五碼 ${esc(priv.payLast5)}</span>` : ""}</div>`}` : ""}
    </li>`;
  };
  return `<article class="card session-card" id="tournament-${t.id}">
    <div class="session-head">
      <span class="session-date">🏆 ${esc(t.title)}</span>
      ${statusBadge}
      ${mine ? `<span class="tag">你已報名${mineWait ? "（候補）" : ""}</span>` : ""}
    </div>
    <div class="session-meta">
      地點：${esc(t.location)}<br>
      費用：${tourneyFeeText(t)}<br>
      報名期間：${fmtDateTime(t.startISO)} ～ ${fmtDateTime(t.deadlineISO)}<br>
      比賽日期：${t.matchStartDate ? fmtDate(t.matchStartDate) : "—"}${t.matchEndDate && t.matchEndDate !== t.matchStartDate ? ` ～ ${fmtDate(t.matchEndDate)}` : ""}
      ${t.note ? `<br>備註：${esc(t.note)}` : ""}
    </div>
    <div class="progress ${remaining === 0 ? "full" : ""}"><div style="width:${pct}%"></div></div>
    <div class="count-line">正式 ${confirmed.length}／${t.capacity} 人
      ${remaining > 0 ? `・缺額 ${remaining} 名` : `・<span class="wait">候補 ${waitlist.length} 名</span>`}</div>
    <div class="session-actions">
      ${open && !mine ? `<button class="btn btn-primary" data-tourney-signup="${t.id}" type="button">🏆 我要報名會內賽</button>` : ""}
      <button class="btn" data-tourney-roster="${t.id}" type="button">📋 查看名單</button>
      <a class="btn" href="${tourneyCalUrl(t)}" target="_blank" rel="noopener">📅 加入 Google 行事曆</a>
      <button class="btn" data-tourney-ics="${t.id}" type="button">⬇️ 下載 ICS</button>
      <button class="btn" data-tourney-share="${t.id}" type="button">💬 分享到 LINE</button>
      ${isAdmin() ? `<button class="btn" data-tourney-vacancy="${t.id}" type="button">📢 複製催報文</button>` : ""}
      ${isAdmin() ? `
        <button class="btn" data-tourney-draw="${t.id}" type="button">🎲 抽籤分組</button>
        <button class="btn" data-tourney-schedule="${t.id}" type="button">🗓️ 賽程圖</button>
        <button class="btn" data-tourney-signin="${t.id}" type="button">🖊️ 匯出簽到單</button>
        <button class="btn" data-tourney-announce="${t.id}" type="button">📢 複製公告文</button>
        <button class="btn btn-teal" data-tourney-ai-announce="${t.id}" type="button">✨ AI 公告</button>
        <button class="btn" data-tourney-manual="${t.id}" type="button">➕ 手動加人</button>
        <button class="btn" data-tourney-edit="${t.id}" type="button">✏️ 編輯比賽</button>
        <button class="btn btn-danger" data-tourney-delete="${t.id}" type="button">🗑️ 刪除比賽</button>` : ""}
    </div>
    <div class="roster">
      <h4>正式名單（${confirmed.length}／${t.capacity}）</h4>
      ${confirmed.length ? `<ol>${confirmed.map(row).join("")}</ol>` : `<p class="muted">尚無人報名</p>`}
      <h4>候補名單（${waitlist.length}）</h4>
      ${waitlist.length ? `<ol>${waitlist.map(row).join("")}</ol>` : `<p class="muted">目前沒有候補</p>`}
    </div>
  </article>`;
}
function tourneySignupForm(t, existing = null, manual = false) {
  const priv = existing ? tourneyPrivateOf(existing.id) : null;
  const { confirmed } = tourneyRoster(t);
  const full = !existing && confirmed.length >= t.capacity;
  openModal(existing ? "編輯會內賽報名" : manual ? "手動加人（會內賽）" : "會內賽報名", `
  <p class="muted">${esc(t.title)}・${esc(t.location)}・費用 ${tourneyFeeText(t)}
  ${full ? `<br><strong>目前額滿，送出後會排入候補。</strong>` : ""}</p>
  ${!existing && !manual ? verifyBlockHtml() : ""}
  <form id="tourneySignupForm">
    <div class="field"><label>姓名（公開名單顯示）</label>
      <input type="text" name="name" required maxlength="30" value="${esc(existing?.name || "")}" placeholder="例：小明"></div>
    <div class="field"><label>性別</label>
      <div class="radio-row">
        <label><input type="radio" name="gender" value="female" ${existing?.gender === "female" ? "checked" : ""}>女</label>
        <label><input type="radio" name="gender" value="male" ${!existing || existing.gender === "male" ? "checked" : ""}>男</label>
      </div></div>
    <div class="field"><label>身分（決定收費，只有管理者看得到）</label>
      <div class="radio-row">
        <label><input type="radio" name="memberType" value="member" ${tourneyMemberType(priv) === "member" && existing ? "checked" : ""}>🎫 季費會員／排委會會員（免費）</label>
        <label><input type="radio" name="memberType" value="nonmember" ${!existing || tourneyMemberType(priv) === "nonmember" ? "checked" : ""}>非會員（${feeText(t)}）</label>
        <label><input type="radio" name="memberType" value="join" ${existing && tourneyMemberType(priv) === "join" ? "checked" : ""}>現場入會（入會費 ${JOIN_FEE} 元）</label>
      </div>
      <p class="muted">現場入會請先填 <a href="${JOIN_FORM_URL}" target="_blank" rel="noopener">📝 加入羅東排委會員表單</a>，入會費 ${JOIN_FEE} 元可匯款回報末五碼或現場繳。</p></div>
    <div class="field"><label>程度（抽籤分組參考，不公開）</label>
      <div class="radio-row">
        ${["初學","中階","進階"].map((l) => `<label><input type="radio" name="level" value="${l}" ${(priv?.level || "中階") === l ? "checked" : ""}>${l}</label>`).join("")}
      </div></div>
    <div class="field"><label>聯絡方式（只有管理者看得到）</label>
      <input type="text" name="contact" required maxlength="60" value="${esc(priv?.contact || "")}" placeholder="LINE ID 或手機"></div>
    <div class="field"><label>備註（選填）</label>
      <input type="text" name="note" maxlength="200" value="${esc(priv?.note || "")}"></div>
    <div class="form-actions">
      <button type="button" class="btn" data-close>取消</button>
      <button type="submit" class="btn btn-primary">${existing ? "儲存" : "送出報名"}</button>
    </div>
  </form>`);
  $("#modalBody [data-close]").addEventListener("click", closeModal);
  bindVerifyBlock();
  $("#tourneySignupForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const data = { name: fd.get("name").trim(), gender: fd.get("gender"),
      level: fd.get("level") || "中階", contact: fd.get("contact").trim(), note: fd.get("note").trim(),
      memberType: fd.get("memberType") || "nonmember" };
    const btn = e.target.querySelector("[type=submit]"); btn.disabled = true;
    try {
      if (existing) { await opTourneyUpdate(existing, data); toast("已更新會內賽報名資料"); }
      else {
        const seq = await opTourneySignup(t, data,
          manual ? "manual-" + Math.random().toString(36).slice(2, 10) : null);
        if (!manual) notifyTourneySignup(t, data, seq);
        toast(seq <= t.capacity ? "會內賽報名成功，正式名單見！" : "已排入候補，有人取消會自動遞補");
      }
      closeModal(); renderSeasonView();
    } catch (err) { toast(err.message || "送出失敗，請再試一次"); btn.disabled = false; }
  });
}
function tournamentForm(existing = null) {
  const now = new Date();
  const d = existing || { title: `${now.getFullYear()} 會內賽`, capacity: 36, feeFemale: 0, feeMale: 0,
    location: "羅東高中體育館", status: "draft", note: "",
    startISO: now.toISOString(), deadlineISO: new Date(now.getTime() + 14 * 86400000).toISOString(),
    matchStartDate: nextSaturday(2), matchEndDate: nextSaturday(2) };
  const local = (iso) => new Date(new Date(iso).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  openModal(existing ? "編輯比賽" : "新增比賽", `
  <form id="tournamentForm">
    <div class="field"><label>比賽名稱</label>
      <input type="text" name="title" required maxlength="60" value="${esc(d.title)}" placeholder="例：2026 冬季會內賽"></div>
    <div class="grid2">
      <div class="field"><label>收多少人（名額，0＝全候補）</label><input type="number" name="capacity" required min="0" max="200" value="${d.capacity}"></div>
      <div class="field"><label>狀態</label><select name="status">
        <option value="draft" ${d.status === "draft" ? "selected" : ""}>尚未開放（預建）</option>
        <option value="open" ${d.status === "open" ? "selected" : ""}>開放報名</option>
        <option value="closed" ${d.status === "closed" ? "selected" : ""}>關閉報名</option>
      </select></div>
      <div class="field"><label>非會員費用（元，不分性別）</label><input type="number" name="feeNonMember" required min="0" max="100000" value="${d.feeMale ?? d.feeFemale ?? 0}"></div>
      <div class="field"><label>地點</label><input type="text" name="location" required maxlength="60" value="${esc(d.location)}"></div>
      <div class="field"><label>備註（選填）</label><input type="text" name="note" maxlength="300" value="${esc(d.note || "")}"></div>
      <div class="field"><label>報名開始</label><input type="datetime-local" name="start" required value="${local(d.startISO)}"></div>
      <div class="field"><label>報名截止</label><input type="datetime-local" name="deadline" required value="${local(d.deadlineISO)}"></div>
      <div class="field"><label>比賽開始日</label><input type="date" name="matchStartDate" required value="${esc(d.matchStartDate || "")}"></div>
      <div class="field"><label>比賽結束日</label><input type="date" name="matchEndDate" required value="${esc(d.matchEndDate || d.matchStartDate || "")}"></div>
    </div>
    <div class="form-actions">
      <button type="button" class="btn" data-close>取消</button>
      <button type="submit" class="btn btn-primary">儲存比賽</button>
    </div>
  </form>`);
  $("#modalBody [data-close]").addEventListener("click", closeModal);
  $("#tournamentForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const data = { title: fd.get("title").trim(), capacity: Number(fd.get("capacity")),
      feeFemale: Number(fd.get("feeNonMember")), feeMale: Number(fd.get("feeNonMember")),
      status: fd.get("status"), location: fd.get("location").trim(), note: fd.get("note").trim(),
      startISO: new Date(fd.get("start")).toISOString(),
      deadlineISO: new Date(fd.get("deadline")).toISOString(),
      matchStartDate: fd.get("matchStartDate"), matchEndDate: fd.get("matchEndDate") };
    if (data.deadlineISO <= data.startISO) { toast("報名截止要晚於開始"); return; }
    if (data.matchEndDate < data.matchStartDate) { toast("比賽結束日不能早於開始日"); return; }
    const btn = e.target.querySelector("[type=submit]"); btn.disabled = true;
    try { await opSaveTournament(data, existing?.id || null); toast("比賽已儲存"); closeModal(); renderSeasonView(); }
    catch (err) { toast("儲存失敗：" + err.message); btn.disabled = false; }
  });
}
/* 抽籤分組：6 人一組，依性別與程度均衡（蛇形分配） */
const tourneyLastDraw = {}; // tournamentId -> {groups:[[names]], text}
function drawTourneyGroups(t) {
  const { confirmed } = tourneyRoster(t);
  const pool = confirmed.map((x) => ({ ...x, level: tourneyPrivateOf(x.id)?.level || "中階" }));
  const n = Math.max(1, Math.ceil(pool.length / 6));
  const score = { "進階": 3, "中階": 2, "初學": 1 };
  const sorted = [...pool].sort(() => Math.random() - 0.5).sort((a, b) =>
    (score[b.level] || 2) - (score[a.level] || 2) ||
    (a.gender === b.gender ? 0 : a.gender === "female" ? -1 : 1));
  const groups = Array.from({ length: n }, () => []);
  sorted.forEach((s, i) => {
    const r = Math.floor(i / n);
    groups[r % 2 === 0 ? i % n : n - 1 - (i % n)].push(s);
  });
  return groups;
}
function openTourneyDraw(t) {
  let round = 0;
  openModal("🎲 會內賽抽籤分組", `
    <p class="muted">${esc(t.title)}：正式名單依性別與程度均衡隨機分組，6 人一組。</p>
    <div class="form-actions" style="justify-content:flex-start">
      <button class="btn btn-primary" id="tDrawGo" type="button">🎲 抽籤分組</button>
      <button class="btn btn-teal" id="tDrawRedraw" type="button">🔁 重新抽籤</button>
    </div>
    <div id="tDrawResult"></div>`);
  const draw = () => {
    const { confirmed } = tourneyRoster(t);
    if (!confirmed.length) { $("#tDrawResult").innerHTML = `<p class="muted">尚無正式名單</p>`; return; }
    round += 1;
    const groups = drawTourneyGroups(t);
    const text = groups.map((g, i) => `【第 ${i + 1} 組】（${g.length} 人）${g.map((s) => s.name).join("、")}`).join("\n");
    tourneyLastDraw[t.id] = { groups: groups.map((g) => g.map((s) => s.name)), text };
    $("#tDrawResult").innerHTML =
      `<p class="muted">第 ${round} 輪・共 ${confirmed.length} 人・${groups.length} 組</p>` +
      groups.map((g, i) => `<h4>第 ${i + 1} 組（${g.length} 人）</h4><p>${g.map((s) =>
        `${esc(s.name)}<span class="tag ${s.gender === "female" ? "f" : "m"}">${s.gender === "female" ? "女" : "男"}</span><span class="tag">${esc(s.level)}</span>`).join(" ")}</p>`).join("") +
      `<div class="form-actions">
        <button class="btn" id="tDrawCopy" type="button">📋 複製分組結果</button>
        <button class="btn btn-primary" id="tDrawAnnounce" type="button">📢 發到公告欄</button>
      </div>`;
    $("#tDrawCopy").addEventListener("click", async () => {
      await navigator.clipboard.writeText(`🏆 ${t.title} 分組名單（第 ${round} 輪）\n${text}`);
      toast("分組結果已複製");
    });
    $("#tDrawAnnounce").addEventListener("click", () =>
      tourneyAnnouncementForm(null, { title: `${t.title} 分組名單`, body: text }));
  };
  $("#tDrawGo").addEventListener("click", draw);
  $("#tDrawRedraw").addEventListener("click", draw);
  draw();
}
/* 賽程產生 */
const TOURNEY_FORMATS = [
  ["rr3", "三角循環（3 隊單循環）", 3],
  ["rr4", "四角循環（4 隊單循環）", 4],
  ["rr5", "五角循環（5 隊單循環）", 5],
  ["rr3x2", "兩個三角循環（6 隊分 2 組）", 6],
  ["rr3rr4", "一個三角＋一個四角循環（7 隊）", 7],
  ["rr4x2", "兩個四角循環（8 隊分 2 組）", 8],
  ["single", "單淘汰賽", 0],
  ["double", "雙淘汰賽", 0],
  ["rr-elim", "循環賽＋淘汰賽（小組前二晉級四強）", 0],
];
function rrMatches(teams) {
  // 圓桌法排輪次，奇數隊加輪空
  const list = [...teams];
  if (list.length % 2) list.push(null);
  const n = list.length, rounds = [];
  let arr = [...list];
  for (let r = 0; r < n - 1; r++) {
    const matches = [];
    for (let i = 0; i < n / 2; i++) {
      const a = arr[i], b = arr[n - 1 - i];
      if (a && b) matches.push([a, b]);
    }
    rounds.push(matches);
    arr = [arr[0], arr[n - 1], ...arr.slice(1, n - 1)];
  }
  return rounds;
}
function elimRounds(teams, labelPrefix = "") {
  // 單淘汰：種子序配對，非 2 的冪次前幾隊輪空
  let size = 1;
  while (size < teams.length) size *= 2;
  const seeds = [...teams];
  while (seeds.length < size) seeds.push(null);
  const lines = [];
  let current = seeds;
  let roundNo = 1;
  while (current.length > 1) {
    const roundName = current.length === 2 ? "決賽" : current.length === 4 ? "四強" : current.length === 8 ? "八強" : `第 ${roundNo} 輪`;
    const next = [];
    for (let i = 0; i < current.length; i += 2) {
      const a = current[i], b = current[i + 1];
      if (a && b) { lines.push(`${labelPrefix}${roundName}：${a} vs ${b}`); next.push(`${a}／${b} 勝者`); }
      else next.push(a || b);
    }
    current = next;
    roundNo += 1;
  }
  return lines;
}
function buildTourneySchedule(format, teams) {
  const lines = [];
  const rrBlock = (title, group) => {
    lines.push(`【${title}】${group.join("、")}`);
    rrMatches(group).forEach((matches, i) => {
      lines.push(`第 ${i + 1} 輪：` + matches.map(([a, b]) => `${a} vs ${b}`).join("；"));
    });
  };
  if (format === "rr3" || format === "rr4" || format === "rr5") {
    rrBlock("單循環", teams);
  } else if (format === "rr3x2") {
    rrBlock("A 組（三角循環）", teams.slice(0, 3));
    rrBlock("B 組（三角循環）", teams.slice(3, 6));
  } else if (format === "rr3rr4") {
    rrBlock("A 組（三角循環）", teams.slice(0, 3));
    rrBlock("B 組（四角循環）", teams.slice(3, 7));
  } else if (format === "rr4x2") {
    rrBlock("A 組（四角循環）", teams.slice(0, 4));
    rrBlock("B 組（四角循環）", teams.slice(4, 8));
  } else if (format === "single") {
    lines.push(...elimRounds(teams));
  } else if (format === "double") {
    lines.push("【勝部】");
    lines.push(...elimRounds(teams, "勝部"));
    lines.push("【敗部】（勝部落敗隊伍進入，輸兩場淘汰）");
    let size = 1;
    while (size < teams.length) size *= 2;
    let losers = Math.max(2, size / 2);
    let roundNo = 1;
    while (losers > 1) {
      lines.push(`敗部第 ${roundNo} 輪：${losers} 隊配對（勝部落敗者依序遞補）`);
      losers = Math.ceil(losers / 2);
      roundNo += 1;
    }
    lines.push("【總決賽】勝部冠軍 vs 敗部冠軍（敗部冠軍勝則加賽一場）");
  } else if (format === "rr-elim") {
    const half = Math.ceil(teams.length / 2);
    rrBlock("A 組循環", teams.slice(0, half));
    rrBlock("B 組循環", teams.slice(half));
    lines.push("【淘汰賽】");
    lines.push("四強：A 組第一 vs B 組第二");
    lines.push("四強：B 組第一 vs A 組第二");
    lines.push("決賽：四強勝者 vs 四強勝者");
    lines.push("季軍賽：四強敗者 vs 四強敗者");
  }
  return lines.join("\n");
}
function downloadTourneyTextImage(title, body, filename) {
  const lines = [];
  String(body).split("\n").forEach((raw) => {
    let s = raw;
    while (s.length > 34) { lines.push(s.slice(0, 34)); s = s.slice(34); }
    lines.push(s);
  });
  const lineH = 52;
  const height = Math.max(700, 330 + lines.length * lineH + 110);
  const c = document.createElement("canvas"); c.width = 1080; c.height = height;
  const x = c.getContext("2d");
  const rr = (a, b, w, h, r) => { x.beginPath(); x.roundRect(a, b, w, h, r); };
  x.fillStyle = "#1e40af"; x.fillRect(0, 0, 1080, height);
  x.fillStyle = "rgba(255,255,255,0.12)";
  for (let i = 0; i < 10; i++) for (let j = 0; j < Math.ceil(height / 110); j++) {
    x.beginPath(); x.arc(60 + i * 110 + (j % 2) * 50, 60 + j * 110, 14, 0, 7); x.fill();
  }
  x.fillStyle = "#facc15"; rr(60, 60, 960, 190, 60); x.fill();
  x.fillStyle = "#1e3a8a"; x.textAlign = "center";
  x.font = "bold 64px 'Microsoft JhengHei',sans-serif";
  x.fillText("🏆 羅東排委會會內賽", 540, 175);
  x.fillStyle = "#ffffff"; rr(70, 285, 940, height - 285 - 90, 48); x.fill();
  x.fillStyle = "#1e3a8a";
  x.font = "bold 56px 'Microsoft JhengHei',sans-serif";
  x.fillText(title.slice(0, 20), 540, 375);
  x.textAlign = "left"; x.fillStyle = "#334155";
  x.font = "40px 'Microsoft JhengHei',sans-serif";
  lines.forEach((line, i) => x.fillText(line, 120, 455 + i * lineH));
  x.textAlign = "center"; x.fillStyle = "rgba(255,255,255,0.85)";
  x.font = "36px sans-serif";
  x.fillText("g11224465-blip.github.io/ldvc-season", 540, height - 40);
  const a = document.createElement("a");
  a.href = c.toDataURL("image/png");
  a.download = filename;
  a.click();
  toast("圖片已下載");
}
function openTourneySchedule(t) {
  const draw = tourneyLastDraw[t.id];
  const groupCount = draw ? draw.groups.length : Math.max(2, Math.ceil(tourneyRoster(t).confirmed.length / 6) || 2);
  openModal("🗓️ 會內賽賽程圖", `
    <p class="muted">${esc(t.title)}：選賽制產出賽程。隊伍名稱${draw ? "使用最近一次抽籤組別" : "以 A、B、C…帶入（先抽籤可帶入組別）"}。</p>
    <div class="field"><label>賽制</label>
      <select id="tSchedFormat">${TOURNEY_FORMATS.map(([v, label]) =>
        `<option value="${v}">${label}</option>`).join("")}</select></div>
    <div class="field"><label>隊伍數（淘汰／循環＋淘汰用）</label>
      <input type="number" id="tSchedTeams" min="2" max="32" value="${groupCount}"></div>
    <div class="form-actions" style="justify-content:flex-start">
      <button class="btn btn-primary" id="tSchedGo" type="button">🗓️ 產生賽程</button>
    </div>
    <div id="tSchedResult"></div>`);
  const gen = () => {
    const format = $("#tSchedFormat").value;
    const fixed = TOURNEY_FORMATS.find(([v]) => v === format)[2];
    const count = fixed || Math.max(2, Number($("#tSchedTeams").value) || 2);
    const teams = Array.from({ length: count }, (_, i) =>
      draw && draw.groups[i] ? `第 ${i + 1} 組` : String.fromCharCode(65 + i) + " 隊");
    const formatLabel = TOURNEY_FORMATS.find(([v]) => v === format)[1];
    const text = buildTourneySchedule(format, teams);
    $("#tSchedResult").innerHTML = `
      <h4>${esc(formatLabel)}</h4>
      <p style="white-space:pre-wrap;line-height:1.8">${esc(text)}</p>
      <div class="form-actions">
        <button class="btn" id="tSchedCopy" type="button">📋 複製賽程文字</button>
        <button class="btn btn-teal" id="tSchedAiPrompt" type="button">🤖 複製 AI 繪圖指令</button>
        <button class="btn btn-primary" id="tSchedAnnounce" type="button">📢 發到公告欄</button>
      </div>`;
    $("#tSchedCopy").addEventListener("click", async () => {
      await navigator.clipboard.writeText(`🏆 ${t.title} 賽程（${formatLabel}）\n${text}`);
      toast("賽程已複製");
    });
    $("#tSchedAiPrompt").addEventListener("click", async () => {
      const members = draw ? draw.groups.map((g, i) => `第 ${i + 1} 組：${g.map((m) => m.name).join("、")}`).join("\n") : "";
      const prompt = `請幫我製作一張排球會內賽賽程圖（直式海報，繁體中文，文字要清晰正確，不要亂碼）。\n\n` +
        `比賽名稱：${t.title}\n比賽日期：${t.matchStartDate || ""}${t.matchEndDate && t.matchEndDate !== t.matchStartDate ? " 至 " + t.matchEndDate : ""}\n地點：${t.location || ""}\n賽制：${formatLabel}（共 ${count} 隊）\n\n` +
        (members ? `分組名單：\n${members}\n\n` : "") +
        `賽程內容（請完整照抄，不要增減場次）：\n${text}\n\n` +
        `圖示畫法（重要）：用幾何圖形呈現賽制，不要只列文字表格。` +
        `循環賽畫成多邊形：三角循環畫三角形、四角循環畫四邊形（含兩條對角線）、五角循環畫五邊形（含星形連線），` +
        `每支隊伍放在多邊形的一個頂點（頂點旁標隊伍名稱），每一條邊和對角線代表一場對戰，圖形中央標組別字母（A、B、C…）。` +
        `兩個三角／三角+四角／兩個四角就並排畫兩個多邊形，各標組別。` +
        `淘汰賽畫成樹狀對陣圖：隊伍在下方、勝者往上晉級連線到下一輪，最上方是冠軍，季軍賽另外標示。` +
        `循環+淘汰：上方並排畫小組多邊形，下方畫淘汰樹狀圖，標示各組前二名晉級位置（如 A1、B2）。` +
        `設計風格：白底或淺色底、黑線條幾何圖，隊伍名稱用圓角框標示，標題置頂，簡單明瞭像正式賽程公告圖，適合貼 LINE 群組。`;
      await navigator.clipboard.writeText(prompt);
      toast("AI 繪圖指令已複製，貼給 AI 即可");
    });
    $("#tSchedAnnounce").addEventListener("click", () =>
      tourneyAnnouncementForm(null, { title: `${t.title} 賽程（${formatLabel}）`, body: text }));
  };
  $("#tSchedGo").addEventListener("click", gen);
  gen();
}
/* 簽到單 .docx：備註只留一欄 */
function exportTourneySignin(t) {
  const { confirmed, waitlist } = tourneyRoster(t);
  const list = [...confirmed.map((x) => ({ name: x.name, gender: x.gender })),
                ...waitlist.map((x) => ({ name: x.name + "（候補）", gender: x.gender }))];
  const totalRows = Math.max(30, list.length);
  const xe = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const run = (text, size, bold) =>
    `<w:r><w:rPr><w:rFonts w:ascii="DFKai-SB" w:eastAsia="標楷體" w:hAnsi="DFKai-SB"/><w:sz w:val="${size}"/>${bold ? "<w:b/>" : ""}</w:rPr><w:t xml:space="preserve">${xe(text)}</w:t></w:r>`;
  const para = (text, size, opts = {}) =>
    `<w:p><w:pPr>${opts.center ? '<w:jc w:val="center"/>' : ""}<w:spacing w:after="40"/></w:pPr>${run(text, size, opts.bold)}</w:p>`;
  const cell = (text, width, opts = {}) =>
    `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/><w:vAlign w:val="center"/></w:tcPr>` +
    `<w:p><w:pPr>${opts.center ? '<w:jc w:val="center"/>' : ""}</w:pPr>${text ? run(text, 28, opts.bold) : ""}</w:p></w:tc>`;
  const widths = [600, 2400, 3000, 3000];
  const tableXml = (from, to) => {
    let rows = `<w:tr>${cell("編號", widths[0], { center: true })}${cell("姓　　名", widths[1], { center: true })}${cell("簽　　名", widths[2], { center: true })}${cell("備　註", widths[3], { center: true })}</w:tr>`;
    for (let i = from; i < to; i++) {
      const s = list[i];
      rows += `<w:tr><w:trPr><w:trHeight w:val="560" w:hRule="atLeast"/></w:trPr>` +
        cell(String(i + 1), widths[0], { center: true }) +
        cell(s ? s.name : "", widths[1], { bold: !!(s && s.gender === "female") }) +
        cell("", widths[2]) + cell("", widths[3]) + `</w:tr>`;
    }
    return `<w:tbl><w:tblPr><w:tblW w:w="9000" w:type="dxa"/><w:tblBorders>` +
      ["top", "left", "bottom", "right", "insideH", "insideV"]
        .map((b) => `<w:${b} w:val="single" w:sz="8" w:space="0" w:color="000000"/>`).join("") +
      `</w:tblBorders></w:tblPr><w:tblGrid>${widths.map((w) => `<w:gridCol w:w="${w}"/>`).join("")}</w:tblGrid>${rows}</w:tbl>`;
  };
  const pages = [];
  let from = 0, pageSize = 14;
  while (from < totalRows) {
    const to = Math.min(from + pageSize, totalRows);
    pages.push(tableXml(from, to));
    from = to; pageSize = 16;
  }
  const dateText = t.matchStartDate
    ? `${t.matchStartDate}${t.matchEndDate && t.matchEndDate !== t.matchStartDate ? " ～ " + t.matchEndDate : ""}` : "";
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>` +
    para("羅東鎮體育會排球委員會", 52, { center: true }) +
    para(t.title, 52, { center: true }) +
    para(`日　　期：${dateText}`, 28) +
    para(`地　　點：${t.location}`, 28) +
    para("簽到單：", 28) +
    pages.join(`<w:p><w:r><w:br w:type="page"/></w:r></w:p>`) +
    `<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="720" w:right="720" w:bottom="360" w:left="720"/></w:sectPr>` +
    `</w:body></w:document>`;
  const blob = zipStore([
    ["[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`],
    ["_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`],
    ["word/document.xml", documentXml],
  ]);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `簽到單-${t.title}.docx`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast("簽到單已匯出");
}
function renderTournamentView() {
  renderTourneyCalendar();
  renderTourneyAnnouncements();
  const newBtn = $("#newTournamentBtn");
  if (newBtn) newBtn.hidden = !isAdmin();
  const list = [...state.tournaments]
    .filter((t) => isAdmin() || t.status !== "draft")
    .sort((a, b) => (tourneyOpen(b) - tourneyOpen(a)) || String(b.deadlineISO).localeCompare(String(a.deadlineISO)));
  $("#tourneyEmptyState").hidden = list.length > 0;
  $("#tournamentList").innerHTML = list.map(tourneyCard).join("");
  const tOf = (id) => state.tournaments.find((t) => t.id === id);
  const signupOf = (id) => state.tourneyPublic.find((x) => x.id === id);
  const bindAll = (sel, fn) => $("#tournamentList").querySelectorAll(sel).forEach((b) =>
    b.addEventListener("click", () => fn(b)));
  bindAll("[data-tourney-signup]", (b) => tourneySignupForm(tOf(b.dataset.tourneySignup)));
  bindAll("[data-tourney-manual]", (b) => tourneySignupForm(tOf(b.dataset.tourneyManual), null, true));
  bindAll("[data-tourney-edit]", (b) => tournamentForm(tOf(b.dataset.tourneyEdit)));
  bindAll("[data-tourney-draw]", (b) => openTourneyDraw(tOf(b.dataset.tourneyDraw)));
  bindAll("[data-tourney-schedule]", (b) => openTourneySchedule(tOf(b.dataset.tourneySchedule)));
  bindAll("[data-tourney-signin]", (b) => exportTourneySignin(tOf(b.dataset.tourneySignin)));
  bindAll("[data-tourney-announce]", async (b) => {
    await navigator.clipboard.writeText(tourneyAnnounceText(tOf(b.dataset.tourneyAnnounce)));
    toast("公告文已複製");
  });
  bindAll("[data-tourney-ai-announce]", (b) => aiTourneyAnnounce(tOf(b.dataset.tourneyAiAnnounce)));
  bindAll("[data-tourney-delete]", async (b) => {
    const t = tOf(b.dataset.tourneyDelete);
    if (!confirm(`確定刪除「${t.title}」與全部報名名單？此動作無法復原。`)) return;
    try { await opDeleteTournament(t); toast("比賽已刪除"); renderSeasonView(); }
    catch (e) { toast("刪除失敗：" + e.message); }
  });
  bindAll("[data-tourney-edit-signup]", (b) => {
    const x = signupOf(b.dataset.tourneyEditSignup);
    tourneySignupForm(tOf(x.tournamentId), x);
  });
  const cancel = async (b, mine) => {
    const x = signupOf(b.dataset.tourneyCancel || b.dataset.tourneyRemove);
    if (!confirm(mine ? "確定取消你的會內賽報名？" : `確定移除 ${x.name} 的會內賽報名？`)) return;
    try { await opTourneyCancel(x); toast("已取消報名，候補將自動遞補"); renderSeasonView(); }
    catch (e) { toast("取消失敗：" + e.message); }
  };
  bindAll("[data-tourney-cancel]", (b) => cancel(b, true));
  bindAll("[data-tourney-remove]", (b) => cancel(b, false));
  bindAll("[data-tourney-roster]", (b) => showTourneyRoster(tOf(b.dataset.tourneyRoster)));
  bindAll("[data-tourney-ics]", (b) => downloadTourneyICS(tOf(b.dataset.tourneyIcs)));
  bindAll("[data-tourney-share]", (b) => shareLineText(tourneyShareText(tOf(b.dataset.tourneyShare))));
  bindAll("[data-tourney-vacancy]", async (b) => {
    await navigator.clipboard.writeText(tourneyVacancyText(tOf(b.dataset.tourneyVacancy)));
    toast("催報文已複製");
  });
  bindAll("[data-tourney-pay]", (b) => openPayReport(b.dataset.tourneyPay, "tournament_signups_private"));
  $("#tournamentList").querySelectorAll("[data-tourney-paid]").forEach((cb) =>
    cb.addEventListener("change", async () => {
      try { await opTogglePrivateGeneric("tournament_signups_private", cb.dataset.tourneyPaid, "paid", cb.checked); }
      catch (e) { toast("更新失敗：" + e.message); cb.checked = !cb.checked; }
    }));
}
let unsubTourneyPub = null, unsubTourneyPriv = null, tourneySubscribedKey = "";
function subscribeTournament() {
  if (!fb) return;
  const { F, db } = fb;
  const ids = state.tournaments.slice(0, 10).map((t) => t.id);
  const key = ids.join(",") + "|" + (state.user ? state.user.uid + state.user.isAdmin : "");
  if (key === tourneySubscribedKey) return;
  tourneySubscribedKey = key;
  if (unsubTourneyPub) unsubTourneyPub();
  if (unsubTourneyPriv) unsubTourneyPriv();
  if (!ids.length) { state.tourneyPublic = []; state.tourneyPrivate = []; renderSeasonView(); return; }
  unsubTourneyPub = F.onSnapshot(
    F.query(F.collection(db, "tournament_signups_public"), F.where("tournamentId", "in", ids)),
    (snap) => { state.tourneyPublic = snap.docs.map((d) => ({ id: d.id, ...d.data() })); renderSeasonView(); },
    () => { /* 會內賽名單讀取失敗不影響其他頁 */ });
  if (!state.user) return;
  const q = state.user.isAdmin
    ? F.query(F.collection(db, "tournament_signups_private"), F.where("tournamentId", "in", ids))
    : F.query(F.collection(db, "tournament_signups_private"), F.where("uid", "==", state.user.uid));
  unsubTourneyPriv = F.onSnapshot(q, (snap) => {
    state.tourneyPrivate = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderSeasonView();
  }, () => { /* 非管理者讀不到別人的聯絡方式是正常現象 */ });
}

/* ---------- 季費行事曆 ---------- */
function renderSeasonCalendar() {
  const box = $("#seasonCalendarBox");
  if (!box) return;
  if (!state.seasonCalMonth) {
    const now = new Date();
    state.seasonCalMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  }
  const y = state.seasonCalMonth.getFullYear(), m = state.seasonCalMonth.getMonth();
  const firstDow = new Date(y, m, 1).getDay();
  const days = new Date(y, m + 1, 0).getDate();
  const p2 = (n) => String(n).padStart(2, "0");
  const dateKey = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
  const todayStr = dateKey(new Date());
  const byDate = {};
  const add = (dateStr, label, cls, id) => {
    (byDate[dateStr] = byDate[dateStr] || []).push({ label, cls, id });
  };
  state.seasonTerms.filter((t) => isAdmin() || t.status !== "draft").forEach((t) => {
    const regStart = new Date(t.startISO); regStart.setHours(0,0,0,0);
    const regEnd = new Date(t.deadlineISO); regEnd.setHours(0,0,0,0);
    for (let d = new Date(regStart); d <= regEnd; d.setDate(d.getDate() + 1)) {
      const key = dateKey(d);
      const label = key === dateKey(regStart) ? `📝 ${t.title} 報名開始`
        : key === dateKey(regEnd) ? `⏰ ${t.title} 報名截止`
        : `📝 ${t.title} 報名中`;
      add(key, label, key === dateKey(regEnd) ? "deadline" : "reg", t.id);
    }
    termActivityDates(t).forEach((ds) => add(ds, `🏐 ${t.title} 活動日`, "match", t.id));
  });
  let cells = WEEK.map((w) => `<div class="cal-dow">${w}</div>`).join("");
  for (let i = 0; i < firstDow; i++) cells += `<div class="cal-cell empty-cell"></div>`;
  for (let d = 1; d <= days; d++) {
    const dateStr = `${y}-${p2(m + 1)}-${p2(d)}`;
    const list = byDate[dateStr] || [];
    cells += `<div class="cal-cell ${dateStr === todayStr ? "today" : ""}">
      <span class="cal-day">${d}</span>
      ${list.map((e) => `<span class="cal-event tourney-${e.cls}">${esc(e.label)}</span>`).join("")}
    </div>`;
  }
  box.innerHTML = `
    <div class="cal-head">
      <button class="btn btn-small" data-scal-nav="-1" type="button">‹ 上月</button>
      <strong>${y} 年 ${m + 1} 月</strong>
      <button class="btn btn-small" data-scal-nav="1" type="button">下月 ›</button>
    </div>
    <div class="cal-grid">${cells}</div>
    <p class="muted">📝 季費報名期間・⏰ 報名截止・🏐 活動日。</p>`;
  box.querySelectorAll("[data-scal-nav]").forEach((b) => b.addEventListener("click", () => {
    state.seasonCalMonth = new Date(y, m + Number(b.dataset.scalNav), 1);
    renderSeasonCalendar();
  }));
}

/* ---------- 季費公告文 ---------- */
function termAnnounceText(term) {
  const t = normalizeTerm(term);
  const female = t.netType === "female";
  const d = (iso) => { const x = new Date(iso); return `${x.getMonth() + 1}月${x.getDate()}日${String(x.getHours()).padStart(2,"0")}${String(x.getMinutes()).padStart(2,"0")}`; };
  return `【徵求】羅東排委會
${t.title}排球推廣季租活動
(1)時間：${t.scheduleDesc || ""}
如有意外延期辦理。
(2)網高：${female ? "女網224cm" : "男網243cm"}
(3)員額：${t.capacity}位
(4)地點：${t.location}
(5)使用器材：V300W、標竿、飲水機、廁所、停車空間🏐
(6)費用：（含部分場地負擔費用及相關設備器材費用）
  非會員價：${(t.feeFemaleNonMember ?? t.feeFemale) === (t.feeMaleNonMember ?? t.feeMale) ? `${t.feeMaleNonMember ?? t.feeMale}元/時段/季` : `女${t.feeFemaleNonMember ?? t.feeFemale}元/時段/季、男${t.feeMaleNonMember ?? t.feeMale}元/時段/季`}
  會員價：${t.feeFemale === t.feeMale ? `${t.feeMale}元/時段/季` : `女${t.feeFemale}元/時段/季、男${t.feeMale}元/時段/季`}
(7)賽制：3隊18人循環賽，或視當週人數情況做調整。
(8)報名時間：
⏰${d(t.startISO)}－${d(t.deadlineISO)}截止
報名網址：
${location.origin}${location.pathname}#season
${termActivityDates(t).length ? `預計本季日期：${termActivityDatesText(t)}\n` : ""}⚠️⚠️⚠️注意事項⚠️⚠️⚠️
${female ? "(1)報名時，優先錄取女性。\n" : ""}(${female ? 2 : 1})成員無法如期參加時，可自行尋找替補人員代為參加，但須告知幹部知悉；亦可由排委統一向外徵請臨打，尤不額外退費。
(${female ? 3 : 2})當週活動該時段若未滿18人，將由排委統一向外徵請臨打。
(${female ? 4 : 3})後續臨打費用將採${(t.dropinFeeFemale ?? (female ? 120 : 150)) === (t.dropinFeeMale ?? 150) ? `${t.dropinFeeMale ?? 150}元/單次（不分男女）` : `${t.dropinFeeFemale ?? 120}元(女)/單次、${t.dropinFeeMale ?? 150}元(男)/單次`}，可斟酌考慮。
(${female ? 5 : 4})填寫表單後，實際報名成功需完成繳費（匯款後回報帳號末5碼或私訊粉專），經確認後始完成報名。
(${female ? 6 : 5})請務必同意遵守場地使用規範。
(${female ? 7 : 6})活動最終解釋權力歸本會所有。
(${female ? 8 : 7})如有任何疑慮，歡迎私訊粉專。`;
}
async function aiTermAnnounce(term) {
  openModal("✨ AI 季費公告", `<p class="muted">生成中…</p>`);
  try {
    const text = await callAi("announce", { context:
      `請把以下季費招募公告改寫得更吸引人、排版清楚，保留所有數字與資訊不要增減：\n${termAnnounceText(term)}` });
    openModal("✨ AI 季費公告", `
      <textarea id="aiTermText" rows="16" style="width:100%;border:1px solid #f3d7e0;border-radius:14px;padding:10px;font-size:15px;font-family:inherit">${esc(text)}</textarea>
      <div class="form-actions"><button class="btn btn-primary" id="aiTermCopy" type="button">複製公告</button></div>`);
    $("#aiTermCopy").addEventListener("click", async () => {
      await navigator.clipboard.writeText($("#aiTermText").value);
      toast("公告已複製");
    });
  } catch (err) { openModal("✨ AI 季費公告", `<p>抱歉，${esc(err.message)}</p>`); }
}

/* ---------- 季費／會內賽功能對齊（查看名單/行事曆/分享/催報/末五碼） ---------- */
function shareLineText(text) {
  const isMobile = /Android|iPhone|iPad/i.test(navigator.userAgent);
  if (isMobile && navigator.share) navigator.share({ title: "羅東排委會季租活動", text }).catch(() => {});
  else window.open("https://line.me/R/share?text=" + encodeURIComponent(text), "_blank");
}
const pageLink = (hash) => `${location.origin}${location.pathname}${hash}`;
const calStamp = (d) => {
  const p2 = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}T${p2(d.getHours())}${p2(d.getMinutes())}00`;
};
const calDay = (dateStr) => dateStr.replace(/-/g, "");
function genericCalUrl({ title, start, end, allDay, location: loc, details }) {
  const dates = allDay ? `${calDay(start)}/${calDay(end)}` : `${calStamp(start)}/${calStamp(end)}`;
  const params = new URLSearchParams({ action: "TEMPLATE", text: title, dates, ctz: "Asia/Taipei",
    location: loc || "", details: details || "" });
  return "https://calendar.google.com/calendar/render?" + params.toString();
}
function downloadGenericICS({ uid, title, start, end, allDay, location: loc, details, filename }) {
  const escIcs = (s) => String(s || "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
  const dt = (label, v) => allDay ? `${label};VALUE=DATE:${calDay(v)}` : `${label};TZID=Asia/Taipei:${calStamp(v)}`;
  const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//ldvc-season//volleyball-signup//ZH",
    "BEGIN:VEVENT", `UID:${uid}@ldvc-season`, dt("DTSTART", start), dt("DTEND", end),
    `SUMMARY:${escIcs(title)}`, `LOCATION:${escIcs(loc)}`, `DESCRIPTION:${escIcs(details)}`,
    "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([ics], { type: "text/calendar;charset=utf-8" }));
  a.download = filename; a.click(); URL.revokeObjectURL(a.href);
}
/* 季費：行事曆事件＝報名截止提醒（截止前 1 小時），說明含活動時間與費用 */
function termCalEvent(term) {
  const end = new Date(term.deadlineISO);
  return { title: `👥 季費報名截止：${term.title}`, start: new Date(end.getTime() - 3600000), end,
    location: term.location,
    details: `活動：${term.scheduleDesc || "—"}\n季費：${termFeeText(term)}\n報名期間：${fmtDateTime(term.startISO)} ～ ${fmtDateTime(term.deadlineISO)}\n報名頁：${pageLink("#season")}` };
}
const termCalUrl = (term) => genericCalUrl(termCalEvent(term));
const downloadTermICS = (term) => downloadGenericICS({ ...termCalEvent(term),
  uid: `term-${term.id}`, filename: `季費報名截止-${term.title}.ics` });
function termShareText(term) {
  const { confirmed } = seasonRoster(term);
  const remaining = Math.max(0, term.capacity - confirmed.length);
  return `👥 季費會員報名 ${term.title}（${termNetText(term)}）${term.scheduleDesc || ""} @${term.location} 季費：${termFeeText(term)} 缺額${remaining}名，報名截止 ${fmtDateTime(term.deadlineISO)}，報名：${pageLink("#season")}`;
}
function termVacancyText(term) {
  const { confirmed } = seasonRoster(term);
  const remaining = Math.max(0, term.capacity - confirmed.length);
  return remaining
    ? `👥 ${term.title}（${termNetText(term)}）季費招募還缺 ${remaining} 名，${term.scheduleDesc || ""} @${term.location}，季費：${termFeeText(term)}，${fmtDateTime(term.deadlineISO)} 截止，歡迎報名！${pageLink("#season")}`
    : `👥 ${term.title}（${termNetText(term)}）季費招募已額滿，可排候補：${pageLink("#season")}`;
}
/* 會內賽：行事曆事件＝比賽日（全天），無比賽日則用報名截止提醒 */
function tourneyCalEvent(t) {
  if (t.matchStartDate) {
    const endDay = new Date((t.matchEndDate || t.matchStartDate) + "T00:00:00");
    endDay.setDate(endDay.getDate() + 1);
    const p2 = (n) => String(n).padStart(2, "0");
    const endStr = `${endDay.getFullYear()}-${p2(endDay.getMonth() + 1)}-${p2(endDay.getDate())}`;
    return { title: `🏆 會內賽：${t.title}`, start: t.matchStartDate, end: endStr, allDay: true,
      location: t.location,
      details: `費用：${tourneyFeeText(t)}\n報名截止：${fmtDateTime(t.deadlineISO)}\n報名頁：${pageLink("#tournament")}` };
  }
  const end = new Date(t.deadlineISO);
  return { title: `🏆 會內賽報名截止：${t.title}`, start: new Date(end.getTime() - 3600000), end,
    location: t.location, details: `費用：${tourneyFeeText(t)}\n報名頁：${pageLink("#tournament")}` };
}
const tourneyCalUrl = (t) => genericCalUrl(tourneyCalEvent(t));
const downloadTourneyICS = (t) => downloadGenericICS({ ...tourneyCalEvent(t),
  uid: `tourney-${t.id}`, filename: `會內賽-${t.title}.ics` });
function tourneyShareText(t) {
  const { confirmed } = tourneyRoster(t);
  const remaining = Math.max(0, t.capacity - confirmed.length);
  const when = t.matchStartDate ? `比賽 ${fmtDate(t.matchStartDate)}${t.matchEndDate && t.matchEndDate !== t.matchStartDate ? "～" + fmtDate(t.matchEndDate) : ""}` : `報名截止 ${fmtDateTime(t.deadlineISO)}`;
  return `🏆 會內賽 ${t.title} ${when} @${t.location} 費用：${tourneyFeeText(t)} 缺額${remaining}名，報名：${pageLink("#tournament")}`;
}
function tourneyVacancyText(t) {
  const { confirmed } = tourneyRoster(t);
  const remaining = Math.max(0, t.capacity - confirmed.length);
  return remaining
    ? `🏆 會內賽 ${t.title} 還缺 ${remaining} 名，${t.matchStartDate ? "比賽 " + fmtDate(t.matchStartDate) : ""} @${t.location}，費用：${tourneyFeeText(t)}，${fmtDateTime(t.deadlineISO)} 報名截止，歡迎報名！${pageLink("#tournament")}`
    : `🏆 會內賽 ${t.title} 已額滿，可排候補：${pageLink("#tournament")}`;
}
async function opTogglePrivateGeneric(collection, signupId, field, value) {
  if (DEMO) {
    const arr = collection === "season_signups_private" ? state.seasonPrivate : state.tourneyPrivate;
    const rec = arr.find((x) => x.id === signupId); if (rec) rec[field] = value;
    demoPersist(); renderSeasonView(); return;
  }
  const { F, db } = fb;
  await F.updateDoc(F.doc(db, collection, signupId), { [field]: value, updatedAt: F.serverTimestamp() });
}
/* 名單彈窗（比照臨打 showRoster）：繳費統計、未繳名單、一鍵核對末五碼 */
function alignedRosterModal({ title, meta, confirmed, waitlist, capacity, privOf, feeFor, collection, rowHTML, refresh }) {
  const feeStats = (() => {
    if (!isAdmin()) return "";
    let due = 0, got = 0; const unpaid = [];
    confirmed.forEach((s) => { const f = feeFor(s); if (f <= 0) return; due += f;
      if (privOf(s.id)?.paid) got += f; else unpaid.push(s.name); });
    return `<p class="muted">💰 應收 ${due} 元・已收 ${got} 元・未收 ${due - got} 元
      ${unpaid.length ? `<button class="btn btn-small" id="alignedCopyUnpaid" type="button">複製未繳名單</button>` : ""}
      <button class="btn btn-small" id="alignedReconcile" type="button">✅ 一鍵核對末五碼</button></p>`;
  })();
  openModal("報名名單", `<div class="roster">
    <p class="muted">${meta}</p>${feeStats}
    <h4>正式名單（${confirmed.length}／${capacity}）</h4>
    ${confirmed.length ? `<ol>${confirmed.map(rowHTML).join("")}</ol>` : `<p class="muted">尚無人報名</p>`}
    <h4>候補名單（${waitlist.length}）</h4>
    ${waitlist.length ? `<ol>${waitlist.map(rowHTML).join("")}</ol>` : `<p class="muted">目前沒有候補</p>`}
  </div>`);
  $("#alignedCopyUnpaid")?.addEventListener("click", async () => {
    const names = confirmed.filter((s) => feeFor(s) > 0 && !privOf(s.id)?.paid).map((s) => s.name);
    await navigator.clipboard.writeText(`🏐 ${title} 尚未繳費：${names.join("、")}，請記得繳費喔，謝謝！`);
    toast("未繳名單已複製");
  });
  $("#alignedReconcile")?.addEventListener("click", async () => {
    const targets = confirmed.filter((s) => { const p = privOf(s.id); return feeFor(s) > 0 && p && !p.paid && p.payLast5; });
    if (!targets.length) { toast("沒有已回報末五碼的未繳者"); return; }
    if (!confirm(`將 ${targets.length} 位已回報末五碼者標記已繳費？`)) return;
    for (const s of targets) await opTogglePrivateGeneric(collection, s.id, "paid", true);
    toast(`已核對 ${targets.length} 位`); refresh();
  });
}
function showTermRoster(term) {
  const { confirmed, waitlist } = seasonRoster(term);
  const rowHTML = (x) => {
    const priv = seasonPrivateOf(x.id);
    const isMine = state.user && x.uid === state.user.uid;
    return `<li class="${isMine ? "mine" : ""}">
      <span class="row-actions">
        ${isMine || isAdmin() ? `<button class="btn btn-small" data-m-term-edit="${esc(x.id)}" type="button">編輯</button>` : ""}
        ${isMine ? `<button class="btn btn-small" data-m-term-pay="${esc(x.id)}" type="button">💳 回報繳費</button>` : ""}
      </span>
      ${esc(x.name)} <span class="tag ${x.gender === "female" ? "f" : "m"}">${x.gender === "female" ? "女" : "男"}</span>${isAdmin() && priv?.level ? ` <span class="tag">${esc(priv.level)}</span>` : ""}
      ${isAdmin() && priv ? `<div class="sub">聯絡：${esc(priv.contact || "—")}${priv.note ? `・備註：${esc(priv.note)}` : ""}</div>
      <div class="checks"><label><input type="checkbox" data-m-term-paid="${esc(x.id)}" ${priv.paid ? "checked" : ""}> 已繳費（會員價 ${feeOf(normalizeTerm(term), x.gender)} 元）</label>
      ${priv.payLast5 ? `<span class="tag">末五碼 ${esc(priv.payLast5)}</span>` : ""}</div>` : ""}
    </li>`;
  };
  alignedRosterModal({ title: term.title, confirmed, waitlist, capacity: term.capacity,
    meta: `${esc(term.title)}・${termNetText(term)}・${esc(term.scheduleDesc || "")}・${esc(term.location)}・季費 ${termFeeText(term)}`,
    privOf: seasonPrivateOf, feeFor: (s) => feeOf(normalizeTerm(term), s.gender),
    collection: "season_signups_private", rowHTML, refresh: () => showTermRoster(term) });
  $("#modalBody").querySelectorAll("[data-m-term-paid]").forEach((cb) =>
    cb.addEventListener("change", async () => {
      try { await opTogglePrivateGeneric("season_signups_private", cb.dataset.mTermPaid, "paid", cb.checked); }
      catch (e) { toast("更新失敗：" + e.message); cb.checked = !cb.checked; }
    }));
  $("#modalBody").querySelectorAll("[data-m-term-pay]").forEach((b) =>
    b.addEventListener("click", () => openPayReport(b.dataset.mTermPay, "season_signups_private")));
  $("#modalBody").querySelectorAll("[data-m-term-edit]").forEach((b) =>
    b.addEventListener("click", () => {
      const x = state.seasonPublic.find((s) => s.id === b.dataset.mTermEdit);
      seasonSignupForm(term, x);
    }));
}
function showTourneyRoster(t) {
  const { confirmed, waitlist } = tourneyRoster(t);
  const rowHTML = (x) => {
    const priv = tourneyPrivateOf(x.id);
    const isMine = state.user && x.uid === state.user.uid;
    return `<li class="${isMine ? "mine" : ""}">
      <span class="row-actions">
        ${isMine || isAdmin() ? `<button class="btn btn-small" data-m-tourney-edit="${esc(x.id)}" type="button">編輯</button>` : ""}
        ${isMine && tourneyMemberType(priv) !== "member" ? `<button class="btn btn-small" data-m-tourney-pay="${esc(x.id)}" type="button">💳 回報繳費</button>` : ""}
      </span>
      ${esc(x.name)} <span class="tag ${x.gender === "female" ? "f" : "m"}">${x.gender === "female" ? "女" : "男"}</span>${isAdmin() && priv?.level ? ` <span class="tag">${esc(priv.level)}</span>` : ""}${isAdmin() && priv ? ` <span class="tag">${MEMBER_TYPE_LABEL[tourneyMemberType(priv)]}</span>` : ""}
      ${isAdmin() && priv ? `<div class="sub">聯絡：${esc(priv.contact || "—")}${priv.note ? `・備註：${esc(priv.note)}` : ""}</div>
      ${tourneyMemberType(priv) === "member" ? `<div class="checks"><span class="tag">🎫 會員免費</span></div>`
        : `<div class="checks"><label><input type="checkbox" data-m-tourney-paid="${esc(x.id)}" ${priv.paid ? "checked" : ""}> 已繳費（${tourneyFeeFor(t, x)} 元）</label>
      ${priv.payLast5 ? `<span class="tag">末五碼 ${esc(priv.payLast5)}</span>` : ""}</div>`}` : ""}
    </li>`;
  };
  alignedRosterModal({ title: t.title, confirmed, waitlist, capacity: t.capacity,
    meta: `${esc(t.title)}・${esc(t.location)}・費用 ${tourneyFeeText(t)}${t.matchStartDate ? "・比賽 " + fmtDate(t.matchStartDate) : ""}`,
    privOf: tourneyPrivateOf, feeFor: (s) => tourneyFeeFor(t, s),
    collection: "tournament_signups_private", rowHTML, refresh: () => showTourneyRoster(t) });
  $("#modalBody").querySelectorAll("[data-m-tourney-paid]").forEach((cb) =>
    cb.addEventListener("change", async () => {
      try { await opTogglePrivateGeneric("tournament_signups_private", cb.dataset.mTourneyPaid, "paid", cb.checked); }
      catch (e) { toast("更新失敗：" + e.message); cb.checked = !cb.checked; }
    }));
  $("#modalBody").querySelectorAll("[data-m-tourney-pay]").forEach((b) =>
    b.addEventListener("click", () => openPayReport(b.dataset.mTourneyPay, "tournament_signups_private")));
  $("#modalBody").querySelectorAll("[data-m-tourney-edit]").forEach((b) =>
    b.addEventListener("click", () => {
      const x = state.tourneyPublic.find((s) => s.id === b.dataset.mTourneyEdit);
      tourneySignupForm(t, x);
    }));
}

/* ---------- 會內賽公告文 ---------- */
function tourneyAnnounceText(t) {
  const d = (iso) => { const x = new Date(iso); return `${x.getMonth() + 1}月${x.getDate()}日${String(x.getHours()).padStart(2,"0")}${String(x.getMinutes()).padStart(2,"0")}`; };
  const match = t.matchStartDate ? `${t.matchStartDate}${t.matchEndDate && t.matchEndDate !== t.matchStartDate ? " 至 " + t.matchEndDate : ""}` : "待公布";
  return `【會內賽】羅東排委會
🏆 ${t.title}
(1)比賽日期：${match}
(2)地點：${t.location || ""}
(3)員額：${t.capacity}位（6人一組抽籤分組）
(4)費用：季費會員／羅東排委會會員免費；非會員${t.feeFemale === t.feeMale ? t.feeMale + "元" : `女${t.feeFemale}元／男${t.feeMale}元`}；也可選擇現場入會（入會費${JOIN_FEE}元＋常年會費0元），會員可自動通關參與會內辦理的各項賽事（鎮長盃、會內賽、年終賽）、以優惠價格參與活動（排球季打優惠價、周邊商品優惠）、免費參加年末餐敘。入會表單：${JOIN_FORM_URL}
(5)報名時間：
⏰${d(t.startISO)}－${d(t.deadlineISO)}截止，額滿候補
報名網址：
${location.origin}${location.pathname}#tournament
${t.note ? `(6)備註：${t.note}\n` : ""}⚠️⚠️⚠️注意事項⚠️⚠️⚠️
(1)非會員與現場入會者報名成功需完成繳費（匯款後回報帳號末5碼或私訊粉專，現場入會也可現場繳），經確認後始完成報名；季費會員／排委會會員免費。
(2)請務必同意遵守場地使用規範。
(3)活動最終解釋權力歸本會所有。
(4)如有任何疑慮，歡迎私訊粉專。`;
}
async function aiTourneyAnnounce(t) {
  openModal("✨ AI 會內賽公告", `<p class="muted">生成中…</p>`);
  try {
    const text = await callAi("announce", { context:
      `請把以下會內賽招募公告改寫得更吸引人、排版清楚，保留所有數字與資訊不要增減：\n${tourneyAnnounceText(t)}` });
    openModal("✨ AI 會內賽公告", `
      <textarea id="aiTourneyText" rows="16" style="width:100%;border:1px solid #f3d7e0;border-radius:14px;padding:10px;font-size:15px;font-family:inherit">${esc(text)}</textarea>
      <div class="form-actions"><button class="btn btn-primary" id="aiTourneyCopy" type="button">複製公告</button></div>`);
    $("#aiTourneyCopy").addEventListener("click", async () => {
      await navigator.clipboard.writeText($("#aiTourneyText").value);
      toast("公告已複製");
    });
  } catch (err) { openModal("✨ AI 會內賽公告", `<p>抱歉，${esc(err.message)}</p>`); }
}
