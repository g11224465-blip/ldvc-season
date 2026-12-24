// 排球臨打報名：GitHub Pages 靜態頁 + Firebase（Firestore + Auth）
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
  sessions: [],          // {id,title,date,startTime,endTime,location,netType,capacity,feeMale,feeFemale,formatDesc,note,status,deadlineISO,nextSeq}
  publicSignups: [],     // {id,sessionId,uid,name,gender,seq}
  privateSignups: [],    // {id,sessionId,uid,contact,note,paid,attended}（只有本人或管理者拿得到）
  user: null,            // {uid,email,isAdmin}
  demoAdmin: false,
  calMonth: null,        // 行事曆顯示月份（Date，當月 1 日）
  knownSignupIds: null,  // 已知的報名 id，用來偵測新報名
};

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg; t.hidden = false;
  clearTimeout(t._h); t._h = setTimeout(() => (t.hidden = true), 3200);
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
function signupsOf(sessionId) {
  return state.publicSignups.filter((s) => s.sessionId === sessionId).sort((a, b) => a.seq - b.seq);
}
function roster(session) {
  const all = signupsOf(session.id);
  return { confirmed: all.slice(0, session.capacity), waitlist: all.slice(session.capacity), all };
}
function isPast(session) {
  return new Date(`${session.date}T${session.endTime || "23:59"}:00`) < new Date();
}
function signupOpen(session) {
  return session.status === "open" && !isPast(session) && new Date(session.deadlineISO) > new Date();
}
function mySignup(sessionId) {
  if (!state.user) return null;
  return state.publicSignups.find((s) => s.sessionId === sessionId && s.uid === state.user.uid) || null;
}
function privateOf(id) { return state.privateSignups.find((s) => s.id === id) || null; }
function isAdmin() { return DEMO ? state.demoAdmin : !!(state.user && state.user.isAdmin); }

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
  return { sessions, publicSignups: pub, privateSignups: priv };
}
const DemoStore = {
  load() {
    try {
      const raw = localStorage.getItem(DEMO_KEY);
      if (raw) return JSON.parse(raw);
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
  DemoStore.save({ sessions: state.sessions, publicSignups: state.publicSignups, privateSignups: state.privateSignups });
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
    state.user = { uid: user.uid, email: user.email || "", isAnonymous: !!user.isAnonymous, isAdmin: ADMIN_EMAILS.includes(user.email || "") };
    subscribeSignups();
    render();
  });

  // 只訂閱近兩週起的場次與其名單，避免歷史資料累積後每次開頁讀取量暴增（免費額度保護）。
  const cutoff = new Date(Date.now() - 14 * 86400000);
  const p = (n) => String(n).padStart(2, "0");
  const cutoffStr = `${cutoff.getFullYear()}-${p(cutoff.getMonth() + 1)}-${p(cutoff.getDate())}`;
  F.onSnapshot(F.query(F.collection(db, "sessions"), F.where("date", ">=", cutoffStr), F.orderBy("date")), (snap) => {
    state.sessions = snap.docs.map((d) => {
      const v = d.data();
      return { id: d.id, ...v, deadlineISO: v.deadlineTs?.toDate ? v.deadlineTs.toDate().toISOString() : new Date().toISOString() };
    });
    subscribeSignups();
    render();
  }, (e) => toast("讀取場次失敗：" + e.message));
}
let unsubPublic = null, unsubPrivate = null, subscribedKey = "";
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
    : F.query(F.collection(db, "signups_private"), F.where("uid", "==", state.user.uid));
  unsubPrivate = F.onSnapshot(q, (snap) => {
    state.privateSignups = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    render();
  }, () => { /* 非管理者讀不到別人的聯絡方式是正常現象 */ });
}

/* ---------- 寫入操作（示範／正式共用介面） ---------- */
async function opSignup(session, { name, gender, level, contact, note }, manualUid = null) {
  const uid = manualUid || state.user.uid;
  const id = `${session.id}_${uid}`;
  if (DEMO) {
    if (state.publicSignups.some((s) => s.id === id)) throw new Error("你已經報名這場了");
    const seq = session.nextSeq;
    session.nextSeq += 1;
    state.publicSignups.push({ id, sessionId: session.id, uid, name, gender, level, seq });
    state.privateSignups.push({ id, sessionId: session.id, uid, contact, note, paid: false, attended: false });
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
    if (pubSnap.exists()) throw new Error("你已經報名這場了");
    seq = s.nextSeq;
    tx.set(pubRef, { sessionId: session.id, uid, name, gender, level: level || "中階", seq, createdAt: F.serverTimestamp(), updatedAt: F.serverTimestamp() });
    tx.set(privRef, { sessionId: session.id, uid, contact, note, email: (state.user && state.user.email) || "", paid: false, attended: false, noShow: false, createdAt: F.serverTimestamp(), updatedAt: F.serverTimestamp() });
    tx.update(sRef, { nextSeq: seq + 1 });
  });
  return seq;
}

async function opCancel(signup) {
  const session = state.sessions.find((s) => s.id === signup.sessionId);
  let promoted = null;
  if (session) {
    const { confirmed, waitlist } = roster(session);
    if (confirmed.some((s) => s.id === signup.id) && waitlist.length) promoted = waitlist[0];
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
  if (promoted && window.NOTIFY_ENDPOINT) {
    fetch(window.NOTIFY_ENDPOINT, { method: "POST", mode: "no-cors",
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify({ type: "promoted", signupId: promoted.id,
        sessionLabel: `${fmtDate(session.date)} ${session.startTime} ${netLabel(session.netType)}` }) }).catch(() => {});
  }
}

async function opUpdateSignup(signup, { name, gender, level, contact, note }) {
  if (DEMO) {
    Object.assign(signup, { name, gender, level });
    const p = privateOf(signup.id); if (p) Object.assign(p, { contact, note });
    demoPersist(); render(); return;
  }
  const { F, db } = fb;
  const batch = F.writeBatch(db);
  batch.update(F.doc(db, "signups_public", signup.id), { name, gender, level: level || "中階", updatedAt: F.serverTimestamp() });
  batch.update(F.doc(db, "signups_private", signup.id), { contact, note, updatedAt: F.serverTimestamp() });
  await batch.commit();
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
    : state.user && state.user.email ? `已登入：${state.user.email}` : "球友報名頁";
  $("#adminBtn").textContent = DEMO
    ? (state.demoAdmin ? "離開示範管理" : "示範管理模式")
    : isAdmin() ? "登出管理"
    : state.user && state.user.email ? "登出" : "登入／管理";
  $("#newSessionBtn").hidden = !isAdmin();
  const batchBtn = $("#batchSessionBtn"); if (batchBtn) batchBtn.hidden = !isAdmin();
  const aiBtn = $("#aiAnalyzeBtn"); if (aiBtn) aiBtn.hidden = !isAdmin();
  const statsBtn = $("#statsBtn"); if (statsBtn) statsBtn.hidden = !isAdmin();

  const list = [...state.sessions].sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime));
  const visible = list.filter((s) => !isPast(s) || isAdmin());
  $("#emptyState").hidden = visible.length > 0;
  $("#sessionList").innerHTML = visible.map(sessionCard).join("");
  renderCalendar();
  fillWeather();
  renderMySignups();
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
  const statusBadge = isPast(session)
    ? `<span class="badge badge-closed">已結束</span>`
    : session.status === "draft" ? `<span class="badge badge-draft">尚未開放</span>`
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
      <br>報名截止：${deadline.getMonth() + 1}/${deadline.getDate()} ${String(deadline.getHours()).padStart(2, "0")}:${String(deadline.getMinutes()).padStart(2, "0")}
      <span class="weather-line" data-weather="${session.date}"></span>
    </div>
    <div class="progress ${remaining === 0 ? "full" : ""}"><div style="width:${pct}%"></div></div>
    <div class="count-line">正式 ${confirmed.length}／${session.capacity} 人
      ${remaining > 0 ? `・缺額 ${remaining} 名` : `・<span class="wait">候補 ${waitlist.length} 名</span>`}
    </div>
    <div class="session-actions">
      ${open && !mine ? `<button class="btn btn-primary" data-act="signup" data-id="${session.id}">🏐 我要報名</button>` : ""}
      <button class="btn" data-act="roster" data-id="${session.id}">📋 查看名單</button>
      ${isAdmin() ? `<button class="btn" data-act="announce" data-id="${session.id}">📣 複製 LINE 公告</button>
      <button class="btn" data-act="ai-announce" data-id="${session.id}">✨ AI 公告</button>` : ""}
      <a class="btn" href="${googleCalUrl(session)}" target="_blank" rel="noopener">📅 加入 Google 行事曆</a>
      <button class="btn" data-act="ics" data-id="${session.id}">⬇️ 下載 ICS</button>
      <a class="btn" target="_blank" rel="noopener" href="https://line.me/R/share?text=${encodeURIComponent(`🏐 排球臨打 ${fmtDate(session.date)} ${session.startTime}–${session.endTime} ${netLabel(session.netType)} @${session.location} 缺額${remaining}名，報名：${location.origin}${location.pathname}`)}">💬 分享到 LINE</a>
      <a class="btn" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(session.location.includes("羅東高中") ? "羅東高中體育館 宜蘭縣羅東鎮公正路324號" : session.location)}">🧭 Google 導航</a>
      ${isAdmin() ? `
        <button class="btn ${session.status === "open" ? "" : "btn-teal"}" data-act="toggle-open" data-id="${session.id}">${session.status === "open" ? "🔒 關閉報名" : "🔓 開放報名"}</button>
        <button class="btn" data-act="manual" data-id="${session.id}">➕ 手動加人</button>
        <button class="btn" data-act="edit-session" data-id="${session.id}">✏️ 編輯場次</button>
        <button class="btn" data-act="export" data-id="${session.id}">📄 匯出名單 CSV</button>
        <button class="btn" data-act="signin-sheet" data-id="${session.id}">🖊️ 匯出簽到表</button>
        <button class="btn" data-act="teams" data-id="${session.id}">👥 分隊工具</button>
        <button class="btn btn-danger" data-act="delete-session" data-id="${session.id}">🗑️ 刪除場次</button>` : ""}
    </div>
  </article>`;
}

function openModal(title, html) {
  $("#modalTitle").textContent = title;
  $("#modalBody").innerHTML = html;
  $("#modalBackdrop").hidden = false;
}
function closeModal() { $("#modalBackdrop").hidden = true; $("#modalBody").innerHTML = ""; }
$("#modalClose").addEventListener("click", closeModal);
$("#modalBackdrop").addEventListener("click", (e) => { if (e.target.id === "modalBackdrop") closeModal(); });

function rosterHTML(session) {
  const { confirmed, waitlist } = roster(session);
  const row = (s, i) => {
    const mine = state.user && s.uid === state.user.uid;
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
      ${i + 1}. ${esc(s.name)} <span class="tag ${s.gender === "female" ? "f" : "m"}">${s.gender === "female" ? "女" : "男"}</span>${s.level ? ` <span class="tag">${esc(s.level)}</span>` : ""}
      ${mine ? `<span class="tag">我</span>` : ""}${adminBits}
    </li>`;
  };
  const feeStats = (() => {
    if (!isAdmin()) return "";
    let due = 0, got = 0; const unpaid = [];
    confirmed.forEach((s) => { const f = feeOf(session, s.gender); due += f;
      if (privateOf(s.id)?.paid) got += f; else unpaid.push(s.name); });
    return `<p class="muted">💰 應收 ${due} 元・已收 ${got} 元・未收 ${due - got} 元
      ${unpaid.length ? `<button class="btn btn-small" id="copyUnpaidBtn" type="button">複製未繳名單</button>` : ""}</p>`;
  })();
  return `<div class="roster">
    <p class="muted">${fmtDate(session.date)} ${session.startTime}–${session.endTime}・${esc(session.location)}・${netLabel(session.netType)}</p>
    ${feeStats}
    <h4>正式名單（${confirmed.length}／${session.capacity}）</h4>
    ${confirmed.length ? `<ol>${confirmed.map(row).join("")}</ol>` : `<p class="muted">尚無人報名</p>`}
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
  $("#modalBody").querySelectorAll("[data-toggle]").forEach((cb) =>
    cb.addEventListener("change", async () => {
      try { await opTogglePrivate(cb.dataset.id, cb.dataset.toggle, cb.checked); }
      catch (e) { toast("更新失敗：" + e.message); cb.checked = !cb.checked; }
    }));
  $("#modalBody").querySelectorAll("[data-act]").forEach((b) =>
    b.addEventListener("click", () => handleAction(b.dataset.act, b.dataset.id, session)));
}


/* ---------- 新報名 email 提醒（Apps Script） ---------- */
function notifyAdminByEmail(session, data, seq) {
  const endpoint = window.NOTIFY_ENDPOINT;
  if (!endpoint || DEMO) return;
  const payload = {
    signupId: `${session.id}_${state.user.uid}`,
    name: data.name,
    contact: data.contact,
    sessionText: `${fmtDate(session.date)} ${session.startTime}–${session.endTime} ${netLabel(session.netType)}`,
    statusText: seq <= session.capacity ? `正式名單（第 ${seq} 位）` : `候補（第 ${seq - session.capacity} 位）`,
  };
  // fire-and-forget：提醒失敗不影響報名結果
  fetch(endpoint, { method: "POST", mode: "no-cors",
    headers: { "Content-Type": "text/plain" }, body: JSON.stringify(payload) }).catch(() => {});
}

function signupForm(session, existing = null, manual = false) {
  const priv = existing ? privateOf(existing.id) : null;
  const { confirmed } = roster(session);
  const full = !existing && confirmed.length >= session.capacity;
  openModal(existing ? "編輯報名" : manual ? "手動加人" : "我要報名", `
  <p class="muted">${fmtDate(session.date)} ${session.startTime}–${session.endTime}・${esc(session.location)}・${netLabel(session.netType)}・費用 ${feeText(session)}
  ${full ? `<br><strong>目前額滿，送出後會排入候補。</strong>` : ""}</p>
  <form id="signupForm">
    <div class="field"><label>姓名（公開名單顯示）</label>
      <input type="text" name="name" required maxlength="30" value="${esc(existing?.name || "")}" placeholder="例：小明"></div>
    <div class="field"><label>性別（決定費用）</label>
      <div class="radio-row">
        <label><input type="radio" name="gender" value="female" ${existing?.gender === "female" ? "checked" : ""}>女（${session.feeFemale} 元）</label>
        <label><input type="radio" name="gender" value="male" ${!existing || existing.gender === "male" ? "checked" : ""}>男（${session.feeMale} 元）</label>
      </div></div>
    <div class="field"><label>程度（分隊參考）</label>
      <div class="radio-row">
        ${["初學","中階","進階"].map((l) => `<label><input type="radio" name="level" value="${l}" ${(existing?.level || "中階") === l ? "checked" : ""}>${l}</label>`).join("")}
      </div></div>
    <div class="field"><label>聯絡方式（只有管理者看得到）</label>
      <input type="text" name="contact" required maxlength="60" value="${esc(priv?.contact || "")}" placeholder="LINE ID 或手機"></div>
    <div class="field"><label>備註（選填）</label>
      <input type="text" name="note" maxlength="200" value="${esc(priv?.note || "")}" placeholder="例：晚到 10 分鐘"></div>
    <div class="form-actions">
      <button type="button" class="btn" data-close>取消</button>
      <button type="submit" class="btn btn-primary">${existing ? "儲存" : "送出報名"}</button>
    </div>
  </form>`);
  $("#modalBody [data-close]").addEventListener("click", closeModal);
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
        toast(seq <= session.capacity ? "報名成功，正式名單見！" : "已排入候補，有人取消會自動遞補");
      }
      closeModal(); render();
    } catch (err) { toast(err.message || "送出失敗，請再試一次"); btn.disabled = false; }
  });
}

function sessionForm(existing = null) {
  const d = existing || { date: nextSaturday(), startTime: "12:10", endTime: "15:10", location: "羅東高中體育館", netType: "female", capacity: 18, feeMale: 150, feeFemale: 120, formatDesc: "18人3隊循環賽或15人制分組（現場抽籤分組）", note: "", status: "open", deadlineISO: new Date(nextSaturday() + "T09:00:00").toISOString() };
  const deadlineLocal = new Date(new Date(d.deadlineISO).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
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
      <div class="field"><label>名額</label><input type="number" name="capacity" required min="1" max="100" value="${d.capacity}"></div>
      <div class="field"><label>狀態</label><select name="status">
        <option value="draft" ${d.status === "draft" ? "selected" : ""}>尚未開放（預建）</option>
        <option value="open" ${d.status === "open" ? "selected" : ""}>開放報名</option>
        <option value="closed" ${d.status === "closed" ? "selected" : ""}>關閉報名</option>
      </select></div>
      <div class="field"><label>費用（男）</label><input type="number" name="feeMale" required min="0" value="${d.feeMale}"></div>
      <div class="field"><label>費用（女）</label><input type="number" name="feeFemale" required min="0" value="${d.feeFemale}"></div>
    </div>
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
      deadlineISO: new Date(fd.get("deadline")).toISOString(),
    };
    if (data.endTime <= data.startTime) { toast("結束時間要晚於開始時間"); return; }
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

function exportSigninSheet(session) {
  const { confirmed, waitlist } = roster(session);
  const list = [...confirmed, ...waitlist];
  const totalRows = Math.max(30, list.length);
  const [y, m, d] = session.date.split("-").map(Number);
  const weekday = "日一二三四五六"[new Date(y, m - 1, d).getDay()];
  const place = session.location.includes("羅東高中")
    ? `${session.location}(宜蘭縣羅東鎮公正路324號)` : session.location;
  const rowHtml = (i) => {
    const s = list[i];
    let name = "";
    if (s) {
      name = s.gender === "female" ? `<b>${esc(s.name)}</b>` : esc(s.name);
      if (i >= confirmed.length) name += "（候補）";
    }
    return `<tr><td class="no">${i + 1}</td><td class="name">${name}</td><td class="sign"></td>${"<td class=\"note\"></td>".repeat(5)}</tr>`;
  };
  const tableHtml = (from, to) => `<table>
<tr><th class="no"></th><th class="name">姓　　名</th><th class="sign">簽　　名</th><th class="note" colspan="5">備　註</th></tr>
${Array.from({ length: to - from }, (_, k) => rowHtml(from + k)).join("")}
</table>`;
  const html = `<!DOCTYPE html><html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word">
<head><meta charset="utf-8"><title>簽到表</title>
<style>
  @page { size: A4; margin: 1.27cm 1.27cm 0.5cm 1.27cm; }
  body { font-family: "標楷體", "DFKai-SB", serif; font-size: 14pt; }
  h1 { text-align: center; font-size: 26pt; margin: 0; font-weight: normal; }
  h2 { text-align: center; font-size: 26pt; margin: 0 0 10pt; font-weight: normal; }
  p { margin: 2pt 0; font-size: 14pt; }
  table { border-collapse: collapse; width: 100%; margin-top: 6pt; }
  td, th { border: 1pt solid #000; padding: 3pt 6pt; height: 20pt; font-size: 14pt; }
  th { font-weight: normal; text-align: center; }
  .no { width: 5%; text-align: center; }
  .name { width: 21%; }
  .sign { width: 25%; }
  .note { width: 9.8%; }
  .page-break { page-break-before: always; }
</style></head><body>
<h1>羅東鎮體育會排球委員會</h1>
<h2>${y}基層排球推廣計畫</h2>
<p>日　　期：${y}年　${m}月 ${d}日（星期${weekday}）${session.netType === "female" ? "A" : "B"}</p>
<p>地　　點：${esc(place)}</p>
<p>簽到表：</p>
${tableHtml(0, Math.min(14, totalRows))}
${totalRows > 14 ? `<div class="page-break"></div>${tableHtml(14, totalRows)}` : ""}
</body></html>`;
  const blob = new Blob(["\ufeff" + html], { type: "application/msword" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `簽到表-${session.date}-${netLabel(session.netType)}.doc`;
  a.click();
  URL.revokeObjectURL(a.href);
  toast("簽到表已匯出");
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
    else if (act === "signin-sheet") exportSigninSheet(session);
    else if (act === "ai-announce") aiAnnounce(session);
    else if (act === "teams") openTeams(session);
    else if (act === "pay-report") openPayReport(id);
    else if (act === "ics") downloadICS(session);
    else if (act === "announce") {
      const text = announcement(session);
      openModal("LINE 公告文", `<div class="announce-box">${esc(text)}</div>
        <div class="form-actions"><button class="btn" data-close>關閉</button>
        <button class="btn btn-teal" id="copyAnnounce">複製公告</button></div>`);
      $("#modalBody [data-close]").addEventListener("click", closeModal);
      $("#copyAnnounce").addEventListener("click", async () => {
        try { await navigator.clipboard.writeText(text); toast("公告已複製，貼到 LINE 即可"); }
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
    try { await A.signInWithEmailAndPassword(fb.auth, email, password); toast("登入成功"); closeModal(); }
    catch (err) { toast("登入失敗：" + authErrorText(err)); }
  });
  $("#registerBtn").addEventListener("click", async () => {
    const { email, password } = creds();
    if (!email || !password) { toast("請先填信箱和密碼"); return; }
    try { await A.createUserWithEmailAndPassword(fb.auth, email, password); toast("註冊並登入成功"); closeModal(); }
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
  const mine = state.publicSignups.filter((s) => s.uid === state.user.uid);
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


function openTeams(session) {
  const { confirmed } = roster(session);
  if (!confirmed.length) { toast("尚無正式名單"); return; }
  openModal("分隊工具", `
    <p class="muted">依性別與程度均衡隨機分隊（正式 ${confirmed.length} 人）</p>
    <div style="display:flex;gap:8px;align-items:center;margin:10px 0">
      <label>隊數 <select id="teamCount">${[2,3,4].map((n) => `<option ${n === 3 ? "selected" : ""}>${n}</option>`).join("")}</select></label>
      <button class="btn btn-primary" id="teamGo" type="button">🎲 抽籤分隊</button>
    </div>
    <div id="teamResult"></div>`);
  const draw = () => {
    const n = Number($("#teamCount").value);
    const score = { "進階": 3, "中階": 2, "初學": 1 };
    const pool = [...confirmed].sort(() =>
      Math.random() - 0.5).sort((a, b) =>
      (score[b.level] || 2) - (score[a.level] || 2) ||
      (a.gender === b.gender ? 0 : a.gender === "female" ? -1 : 1));
    const teams = Array.from({ length: n }, () => []);
    pool.forEach((s, i) => {
      const round = Math.floor(i / n);
      const idx = round % 2 === 0 ? i % n : n - 1 - (i % n);
      teams[idx].push(s);
    });
    const order = [];
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) order.push(`${i + 1}隊 vs ${j + 1}隊`);
    const text = teams.map((t, i) =>
      `【${i + 1}隊】${t.map((s) => s.name).join("、")}`).join("\n") +
      `\n對戰順序：${order.join(" → ")}`;
    $("#teamResult").innerHTML =
      teams.map((t, i) => `<h4>${i + 1}隊（${t.length}人）</h4><p>${t.map((s) =>
        `${esc(s.name)}<span class="tag ${s.gender === "female" ? "f" : "m"}">${s.gender === "female" ? "女" : "男"}</span>`).join(" ")}</p>`).join("") +
      `<p class="muted">對戰順序：${order.join(" → ")}</p>
       <div class="form-actions"><button class="btn btn-teal" id="teamCopy" type="button">複製分隊結果</button></div>`;
    $("#teamCopy").addEventListener("click", async () => {
      await navigator.clipboard.writeText(`🏐 ${fmtDate(session.date)} ${netLabel(session.netType)} 分隊\n${text}`);
      toast("分隊結果已複製");
    });
  };
  $("#teamGo").addEventListener("click", draw);
  draw();
}

function openPayReport(signupId) {
  const info = window.PAY_INFO || "";
  openModal("回報繳費", `
    ${info ? `<p>繳費方式：<strong>${esc(info)}</strong></p>` : `<p class="muted">管理員尚未設定轉帳資訊，請現場繳費或洽管理員。</p>`}
    <form id="payForm">
      <div class="field"><label>轉帳末五碼</label>
        <input type="text" name="last5" required maxlength="5" pattern="[0-9]{5}" placeholder="例：12345"></div>
      <div class="form-actions"><button type="submit" class="btn btn-primary">送出回報</button></div>
    </form>`);
  $("#payForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const last5 = new FormData(e.target).get("last5").trim();
    try {
      const { F, db } = fb;
      await F.updateDoc(F.doc(db, "signups_private", signupId),
        { payLast5: last5, updatedAt: F.serverTimestamp() });
      toast("已回報，管理員核對後會標記已繳費");
      closeModal();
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
    const rows = Object.entries(byName).sort((a, b) => b[1].attended - a[1].attended)
      .map(([name, r], i) => `<li>${i + 1}. ${esc(name)}・報名 ${r.signup}・到場 ${r.attended}・放鳥 ${r.noShow}</li>`).join("");
    openModal("出席統計", `<div class="roster"><ol>${rows || "<li>尚無資料</li>"}</ol></div>`);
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
    feeMale, feeFemale, formatDesc, note, status, deadlineISO } = session;
  return { title: title || "", date, startTime, endTime, location, netType, capacity,
    feeMale, feeFemale, formatDesc, note, status, deadlineISO, ...overrides };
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
    batch.set(F.doc(F.collection(db, "sessions")), payload);
  });
  await batch.commit();
  return { created: fresh.length, skipped };
}
function batchSessionForm() {
  openModal("批次預建場次", `
  <p class="muted">依每週固定時段一次建好多週場次，狀態先設為「尚未開放」，之後在場次卡點「開放報名」逐場開放。已存在的同日同時段場次會自動跳過。</p>
  <form id="batchForm">
    <div class="grid2">
      <div class="field"><label>第一場日期</label><input type="date" name="startDate" required value="${nextSaturday()}"></div>
      <div class="field"><label>建立週數</label><input type="number" name="weeks" required min="1" max="26" value="4"></div>
    </div>
    <div class="field"><label>地點</label><input type="text" name="location" required maxlength="60" value="羅東高中體育館"></div>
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
  $("#modalBody [data-close]").addEventListener("click", closeModal);
  $("#batchForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const templates = [];
    if (fd.get("useFemale")) templates.push({ netType: "female", startTime: fd.get("fStart"), endTime: fd.get("fEnd"),
      feeFemale: Number(fd.get("fFeeFemale")), feeMale: Number(fd.get("fFeeMale")) });
    if (fd.get("useMale")) templates.push({ netType: "male", startTime: fd.get("mStart"), endTime: fd.get("mEnd"),
      feeFemale: Number(fd.get("mFeeFemale")), feeMale: Number(fd.get("mFeeMale")) });
    if (!templates.length) { toast("至少勾選一種網別"); return; }
    const list = [];
    const base = new Date(fd.get("startDate") + "T00:00:00");
    const p2 = (n) => String(n).padStart(2, "0");
    for (let w = 0; w < Number(fd.get("weeks")); w++) {
      const d = new Date(base); d.setDate(d.getDate() + w * 7);
      const dateStr = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
      templates.forEach((t) => list.push({
        title: "", date: dateStr, ...t,
        location: fd.get("location").trim(), capacity: Number(fd.get("capacity")),
        formatDesc: fd.get("formatDesc").trim(), note: "", status: "draft",
        deadlineISO: new Date(dateStr + "T09:00:00").toISOString(),
      }));
    }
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
      `狀態:${s.status === "open" ? "開放報名" : s.status === "draft" ? "尚未開放" : "已關閉"} 截止:${s.deadline || "無"}`;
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
    <div class="form-actions"><button class="btn btn-primary" id="aiAnnounceGo">生成公告</button></div>`);
  $("#aiAnnounceGo").addEventListener("click", async () => {
    const ids = [...document.querySelectorAll(".ai-session-check:checked")].map((c) => c.value);
    if (!ids.length) { toast("請至少勾選一場"); return; }
    const chosen = state.sessions.filter((s) => ids.includes(s.id));
    openModal("AI 公告文案", `<p class="muted">生成中…</p>`);
    try {
      const detail = chosen.map((s) => {
        const { confirmed, waitlist } = roster(s);
        return `${fmtDate(s.date)} ${s.startTime}–${s.endTime} ${netLabel(s.netType)} 地點:${s.location} 費用:女${s.feeFemale}/男${s.feeMale} ` +
          `正式${confirmed.length}/${s.capacity} 缺額${Math.max(0, s.capacity - confirmed.length)} 候補${waitlist.length} ` +
          `賽制:${s.formatDesc || "現場分組"} 狀態:${s.status === "open" ? "開放報名" : s.status === "draft" ? "尚未開放" : "已關閉"}`;
      }).join("\n");
      const text = await callAi("announce", { context:
        `共 ${chosen.length} 場:\n${detail}\n報名連結:${location.origin}${location.pathname}\n` +
        `請把這些場次寫在同一則公告裡,每場分段列出日期時間、網別、缺額和費用。` });
      openModal("AI 公告文案", `
        <textarea id="aiAnnounceText" rows="14" style="width:100%;border:1px solid #f3d7e0;border-radius:14px;padding:10px;font-size:15px;font-family:inherit">${esc(text)}</textarea>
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
    state.user = { uid: DemoStore.uid(), email: "", isAdmin: false };
    render();
  } else {
    try { await initFirebase(); }
    catch (e) { toast("Firebase 連線失敗，請檢查 firebase-config.js：" + e.message); }
  }
})();
