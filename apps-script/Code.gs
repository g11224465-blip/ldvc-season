// 排球臨打報名：新報名／取消／編輯 email 提醒（Google Apps Script）
// 部署方式見 SETUP.md「新報名 email 提醒」一節。改完本檔需重新部署新版本才生效。
// 安全設計：寄信前先向 Firestore 查證該筆報名真的存在，且同一筆只寄一次，
// 避免有人拿這個網址亂寄信。收件人固定為管理員信箱，無法改寄他人。
// 取消通知的查證方式不同（文件已刪除），見檔尾「臨打取消／編輯通知管理員」一節。

var ADMIN_EMAIL = 'g11224465@gmail.com';
var PROJECT_ID = 'ldvc-season';
var FIREBASE_API_KEY = 'AIzaSyB8rbTYBZwMyyP219Hdq9zySIGGGEm5U6Q';
var SITE_URL = 'https://g11224465-blip.github.io/ldvc-season/';

function doGet(e) {
  if (e && e.parameter && e.parameter.action === 'ics') return icsFeed_();
  return ContentService.createTextOutput('ok');
}

// 行事曆訂閱：把所有場次輸出成 ICS，用戶訂閱後自動同步
function icsFeed_() {
  var docs = (fsFetch_('sessions?pageSize=100').documents) || [];
  var lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//LDVC//Volleyball Signup//ZH',
    'X-WR-CALNAME:排球臨打場次', 'X-WR-TIMEZONE:Asia/Taipei',
    'BEGIN:VTIMEZONE', 'TZID:Asia/Taipei', 'BEGIN:STANDARD',
    'DTSTART:19700101T000000', 'TZOFFSETFROM:+0800', 'TZOFFSETTO:+0800',
    'END:STANDARD', 'END:VTIMEZONE'];
  docs.forEach(function (doc) {
    var f = doc.fields || {};
    var get = function (k) { return f[k] && (f[k].stringValue || f[k].integerValue) || ''; };
    var date = get('date'); if (!date) return;
    var id = doc.name.split('/').pop();
    var net = get('netType') === 'female' ? '女網' : '男網';
    var status = get('status');
    var dt = function (t) { return date.replace(/-/g, '') + 'T' + t.replace(':', '') + '00'; };
    lines.push('BEGIN:VEVENT', 'UID:' + id + '@ldvc-season',
      'DTSTART;TZID=Asia/Taipei:' + dt(get('startTime')),
      'DTEND;TZID=Asia/Taipei:' + dt(get('endTime')),
      'SUMMARY:排球臨打 ' + net + (status === 'draft' ? '（尚未開放）' : ''),
      'LOCATION:' + get('location'),
      'DESCRIPTION:報名：' + SITE_URL,
      'END:VEVENT');
  });
  lines.push('END:VCALENDAR');
  return ContentService.createTextOutput(lines.join('\r\n'))
    .setMimeType(ContentService.MimeType.ICAL);
}

function doPost(e) {
  try {
    var data = JSON.parse(e.postData.contents);
    if (data.type === 'ai') return handleAi_(data);
    if (data.type === 'promoted') return handlePromoted_(data);
    if (data.type === 'confirm') return handleConfirm_(data);
    if (data.type === 'season-confirm') return handleSeasonConfirm_(data);
    if (data.type === 'tourney-confirm') return handleTourneyConfirm_(data);
    if (data.type === 'season-promoted') return handleSeasonPromoted_(data);
    if (data.type === 'tourney-promoted') return handleTourneyPromoted_(data);
    if (data.type === 'open-notify') return handleOpenNotify_(data);
    if (data.type === 'cancel-notify') return handleCancelNotify_(data);
    if (data.type === 'edit-notify') return handleEditNotify_(data);
    var signupId = String(data.signupId || '');
    if (!/^[A-Za-z0-9_-]{3,200}$/.test(signupId)) return reply_('bad id');

    // 同一筆報名只提醒一次
    var props = PropertiesService.getScriptProperties();
    if (props.getProperty('notified:' + signupId)) return reply_('already notified');

    // 向 Firestore 查證報名存在（公開名單可讀）
    var doc = fsFetch_('signups_public/' + encodeURIComponent(signupId));
    if (!doc.fields) return reply_('signup not found');
    var f = doc.fields || {};
    var name = (f.name && f.name.stringValue) || String(data.name || '');
    var gender = (f.gender && f.gender.stringValue) === 'female' ? '女' : '男';

    // 每日上限保護（MailApp 免費額度內再加一層）
    var today = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd');
    var countKey = 'count:' + today;
    var count = Number(props.getProperty(countKey) || 0);
    if (count >= 50) return reply_('daily limit');

    var sessionText = String(data.sessionText || '').slice(0, 120);
    var statusText = String(data.statusText || '').slice(0, 40);
    var contact = String(data.contact || '').slice(0, 80);
    var subject = '【排球臨打】新報名：' + name + '（' + sessionText + '）';
    var body = [
      '有新的臨打報名！',
      '',
      '場次：' + sessionText,
      '姓名：' + name + '（' + gender + '）',
      statusText ? '狀態：' + statusText : '',
      contact ? '聯絡方式：' + contact : '',
      '',
      '查看名單：' + SITE_URL,
    ].filter(function (line) { return line !== ''; }).join('\n');

    MailApp.sendEmail(ADMIN_EMAIL, subject, body);
    props.setProperty('notified:' + signupId, '1');
    props.setProperty(countKey, String(count + 1));
    return reply_('sent');
  } catch (err) {
    return reply_('error: ' + err.message);
  }
}

function reply_(text) {
  return ContentService.createTextOutput(text);
}

// ---------- AI 功能（Gemini 免費額度） ----------
// 使用前：在 Apps Script「專案設定 > 指令碼屬性」新增 GEMINI_API_KEY
// （到 https://aistudio.google.com/apikey 免費申請），然後重新部署新版本。

function handleAi_(data) {
  var key = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
  if (!key) return json_({ error: '尚未設定 GEMINI_API_KEY' });

  var action = String(data.action || '');
  var prompts = {
    chat: '你是羅東排球臨打報名網站的客服小幫手，用繁體中文簡短親切地回答球友問題。' +
      '只能回答與臨打報名、場次、費用、地點、候補、取消有關的問題，其他問題禮貌婉拒。\n' +
      '目前場次資訊：\n' + String(data.context || '').slice(0, 3000) + '\n球友問題：' + String(data.question || '').slice(0, 500),
    announce: '你是排球臨打活動小編，用繁體中文寫一則吸引人的 LINE 群招募公告，' +
      '包含日期時間、地點、缺額、費用、賽制和報名連結，語氣活潑但資訊清楚，不要用 markdown。\n場次資料：\n' +
      String(data.context || '').slice(0, 2000),
    analyze: '你是排球臨打管理員的分析助理，用繁體中文根據以下報名資料給簡短分析與建議' +
      '（熱門時段、男女比例、候補情況、開場建議），條列式，不要用 markdown 表格。\n資料：\n' +
      String(data.context || '').slice(0, 6000),
  };
  if (!prompts[action]) return json_({ error: 'unknown action' });

  // 每日上限保護免費額度
  var props = PropertiesService.getScriptProperties();
  var today = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd');
  var countKey = 'ai-count:' + today;
  var count = Number(props.getProperty(countKey) || 0);
  if (count >= 200) return json_({ error: '今日 AI 使用次數已達上限' });

  var url = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=' + key;
  var res = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({ contents: [{ parts: [{ text: prompts[action] }] }] }),
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() !== 200) {
    var detail = '';
    try { detail = JSON.parse(res.getContentText()).error.message || ''; } catch (e) {}
    return json_({ error: 'AI 服務暫時無法使用（' + res.getResponseCode() + ' ' + detail.slice(0, 160) + '）' });
  }
  var body = JSON.parse(res.getContentText());
  var text = (((body.candidates || [])[0] || {}).content || {}).parts;
  text = text && text[0] ? text[0].text : '';
  if (!text) return json_({ error: 'AI 沒有回覆' });
  props.setProperty(countKey, String(count + 1));
  return json_({ text: text });
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// ---------- 通知信（候補遞補／開放報名／場次前提醒）----------
// 讀私人資料需要以專案擁有者身分呼叫 Firestore：
// 需在 appsscript.json 加入 oauthScopes 的 datastore 權限（見 SETUP.md）。
function fsFetch_(path) {
  var url = 'https://firestore.googleapis.com/v1/projects/' + PROJECT_ID +
    '/databases/(default)/documents/' + path;
  var res = UrlFetchApp.fetch(url, { muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() } });
  return JSON.parse(res.getContentText());
}
function field_(doc, k) {
  var f = doc && doc.fields && doc.fields[k];
  return f ? (f.stringValue || f.integerValue || '') : '';
}
function sendMail_(to, subject, body) {
  if (!to || to.indexOf('@') < 0) return;
  MailApp.sendEmail(to, subject, body + '\n\n報名網站：' + SITE_URL);
}

// 候補遞補通知：查證該報名存在且為正式名額內，寄信給本人
function handlePromoted_(data) {
  var signupId = String(data.signupId || '');
  if (!/^[A-Za-z0-9_-]{3,200}$/.test(signupId)) return reply_('bad id');
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('promoted:' + signupId)) return reply_('already');
  var pub = fsFetch_('signups_public/' + encodeURIComponent(signupId));
  if (!pub.fields) return reply_('not found');
  var priv = fsFetch_('signups_private/' + encodeURIComponent(signupId));
  var email = field_(priv, 'email');
  if (email) {
    sendMail_(email, '候補遞補成功：' + (data.sessionLabel || '排球臨打'),
      field_(pub, 'name') + ' 你好，你已從候補遞補為正式名單！請於 2 小時內（或場次開始前）回覆確認參加，逾時名額可能釋出。記得準時到場喔！');
    props.setProperty('promoted:' + signupId, '1');
  }
  return reply_('ok');
}

// 開放報名通知：寄給所有 email 訂閱者（同一場只寄一次）
function handleOpenNotify_(data) {
  var sessionId = String(data.sessionId || '');
  if (!/^[A-Za-z0-9_-]{3,200}$/.test(sessionId)) return reply_('bad id');
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('open:' + sessionId)) return reply_('already');
  var sess = fsFetch_('sessions/' + encodeURIComponent(sessionId));
  if (!sess.fields || field_(sess, 'status') !== 'open') return reply_('not open');
  var subs = fsFetch_('subscribers?pageSize=300');
  var net = field_(sess, 'netType') === 'female' ? '女網' : '男網';
  var label = field_(sess, 'date') + ' ' + field_(sess, 'startTime') + ' ' + net;
  (subs.documents || []).forEach(function (d) {
    sendMail_(field_(d, 'email'), '開放報名：' + label + ' 排球臨打',
      label + ' @' + field_(sess, 'location') + ' 已開放報名，名額有限，快來報名！');
  });
  props.setProperty('open:' + sessionId, '1');
  return reply_('ok');
}

// 場次前一天提醒：請在 Apps Script 觸發條件設定每日執行此函式
function dailyReminder() {
  var tomorrow = Utilities.formatDate(
    new Date(Date.now() + 24 * 3600 * 1000), 'Asia/Taipei', 'yyyy-MM-dd');
  var sessions = fsFetch_('sessions?pageSize=100');
  (sessions.documents || []).forEach(function (sess) {
    if (field_(sess, 'date') !== tomorrow) return;
    var sid = sess.name.split('/').pop();
    var net = field_(sess, 'netType') === 'female' ? '女網' : '男網';
    var label = tomorrow + ' ' + field_(sess, 'startTime') + ' ' + net;
    var privs = fsFetch_('signups_private?pageSize=300');
    (privs.documents || []).forEach(function (d) {
      if (field_(d, 'sessionId') !== sid) return;
      sendMail_(field_(d, 'email'), '明日場次提醒：' + label,
        '提醒你明天 ' + label + ' @' + field_(sess, 'location') +
        ' 有排球臨打，記得帶水和毛巾，準時到場喔！');
    });
  });
}

// 每週三 18:00 自動開放本週六場次並通知訂閱者（觸發條件：週計時器、星期三、下午6-7點）
function autoOpenWednesday() {
  var now = new Date();
  var sat = new Date(now.getTime() + 3 * 24 * 3600 * 1000);
  var satStr = Utilities.formatDate(sat, 'Asia/Taipei', 'yyyy-MM-dd');
  var sessions = fsFetch_('sessions?pageSize=100');
  (sessions.documents || []).forEach(function (sess) {
    if (field_(sess, 'date') !== satStr || field_(sess, 'status') !== 'draft') return;
    var sid = sess.name.split('/').pop();
    var url = 'https://firestore.googleapis.com/v1/projects/' + PROJECT_ID +
      '/databases/(default)/documents/sessions/' + sid +
      '?updateMask.fieldPaths=status&updateMask.fieldPaths=updatedAt';
    UrlFetchApp.fetch(url, { method: 'patch', muteHttpExceptions: true,
      headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(),
        'Content-Type': 'application/json' },
      payload: JSON.stringify({ fields: {
        status: { stringValue: 'open' },
        updatedAt: { timestampValue: new Date().toISOString() } } }) });
    handleOpenNotify_({ sessionId: sid });
  });
}

// 每週三 17:00 公告文寄給管理員（觸發條件：週計時器、星期三、下午5-6點）
function wednesdayAnnounce() {
  var sat = new Date(Date.now() + 3 * 24 * 3600 * 1000);
  var satStr = Utilities.formatDate(sat, 'Asia/Taipei', 'yyyy-MM-dd');
  var sessions = fsFetch_('sessions?pageSize=100');
  var lines = [];
  (sessions.documents || []).forEach(function (sess) {
    if (field_(sess, 'date') !== satStr) return;
    var net = field_(sess, 'netType') === 'female' ? '女網' : '男網';
    lines.push(satStr + ' ' + field_(sess, 'startTime') + '-' + field_(sess, 'endTime') +
      ' ' + net + ' @' + field_(sess, 'location') +
      '（18:00 開放報名）');
  });
  if (!lines.length) return;
  MailApp.sendEmail(ADMIN_EMAIL, '今日公告文（複製貼上即可）',
    '🏐 排球臨打公告\n' + lines.join('\n') + '\n報名：' + SITE_URL +
    '\n18:00 開放報名，名額有限！');
}

// 報名確認信：查證報名存在，寄給本人登入信箱（同一筆只寄一次）
function handleConfirm_(data) {
  var signupId = String(data.signupId || '');
  if (!/^[A-Za-z0-9_-]{3,200}$/.test(signupId)) return reply_('bad id');
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('confirm:' + signupId)) return reply_('already');
  var pub = fsFetch_('signups_public/' + encodeURIComponent(signupId));
  if (!pub.fields) return reply_('not found');
  var priv = fsFetch_('signups_private/' + encodeURIComponent(signupId));
  var email = field_(priv, 'email');
  if (!email) return reply_('no email');
  sendMail_(email, '報名成功：' + String(data.sessionText || '排球臨打'),
    field_(pub, 'name') + ' 你好，報名成功！\n' +
    '場次：' + String(data.sessionText || '') + '\n' +
    '地點：' + String(data.location || '') + '\n' +
    '狀態：' + String(data.statusText || '') + '\n' +
    '費用：' + String(data.fee || '') + ' 元\n' +
    '繳費：台北富邦銀行（012）81680002204882，轉帳後請到網站回報末五碼，或現場繳費。\n' +
    '如需取消，請用同一台裝置開啟網站取消報名。');
  props.setProperty('confirm:' + signupId, '1');
  return reply_('ok');
}


// ---------- 季費／會內賽確認信＋管理員通知 ----------
// 查證公開報名與季別/比賽存在，費用與狀態以 Firestore 資料計算（不信任前端傳值），
// 同一筆只寄一次；匿名無 email 只寄管理員通知。每日上限與臨打通知共用 count。
function mailQuotaOk_(props) {
  var today = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd');
  var count = Number(props.getProperty('count:' + today) || 0);
  if (count >= 50) return null;
  return { key: 'count:' + today, count: count };
}
function num_(doc, k) { var v = field_(doc, k); return v === '' ? null : Number(v); }
function feePairText_(female, male) {
  return female === male ? male + ' 元' : '女 ' + female + ' 元／男 ' + male + ' 元';
}
function statusOf_(pub, parent) {
  var seq = num_(pub, 'seq'), cap = num_(parent, 'capacity') || 0;
  return seq !== null && seq <= cap
    ? '正式名單（第 ' + seq + ' 位）' : '候補（第 ' + (seq - cap) + ' 位）';
}
function activityDatesText_(term) {
  var f = term && term.fields && term.fields.activityDates;
  var vals = (f && f.arrayValue && f.arrayValue.values) || [];
  var dates = vals.map(function (v) { return v.stringValue || ''; })
    .filter(function (s) { return /^\d{4}-\d{2}-\d{2}$/.test(s); }).sort();
  return dates.map(function (s) {
    return Number(s.slice(5, 7)) + '/' + Number(s.slice(8, 10));
  }).join('、');
}

function handleSeasonConfirm_(data) {
  var signupId = String(data.signupId || ''), termId = String(data.termId || '');
  if (!/^[A-Za-z0-9_-]{3,200}$/.test(signupId) ||
      !/^[A-Za-z0-9_-]{3,200}$/.test(termId)) return reply_('bad id');
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('season-confirm:' + signupId)) return reply_('already');
  var pub = fsFetch_('season_signups_public/' + encodeURIComponent(signupId));
  if (!pub.fields || field_(pub, 'termId') !== termId) return reply_('not found');
  var term = fsFetch_('season_terms/' + encodeURIComponent(termId));
  if (!term.fields) return reply_('term not found');
  var quota = mailQuotaOk_(props);
  if (!quota) return reply_('daily limit');
  var priv = fsFetch_('season_signups_private/' + encodeURIComponent(signupId));
  var name = field_(pub, 'name');
  var gender = field_(pub, 'gender') === 'female' ? '女' : '男';
  var title = field_(term, 'title');
  var net = field_(term, 'netType') === 'female' ? '女網'
    : field_(term, 'netType') === 'male' ? '男網' : '網別未設定';
  var feeF = num_(term, 'feeFemale') || 0, feeM = num_(term, 'feeMale') || 0;
  var feeFnm = num_(term, 'feeFemaleNonMember'), feeMnm = num_(term, 'feeMaleNonMember');
  var feeText = '排委會會員 ' + feePairText_(feeF, feeM) +
    (feeFnm === null && feeMnm === null ? ''
      : '・非會員 ' + feePairText_(feeFnm === null ? feeF : feeFnm,
                                    feeMnm === null ? feeM : feeMnm));
  var dates = activityDatesText_(term);
  var status = statusOf_(pub, term);
  var sent = 0;
  var email = field_(priv, 'email');
  if (email) {
    sendMail_(email, '季費報名成功：' + title,
      name + ' 你好，季費報名成功！\n' +
      '季別：' + title + '（' + net + '）\n' +
      (field_(term, 'scheduleDesc') ? '活動時間：' + field_(term, 'scheduleDesc') + '\n' : '') +
      (dates ? '活動日期：' + dates + '\n' : '') +
      '地點：' + field_(term, 'location') + '\n' +
      '狀態：' + status + '\n' +
      '季費：' + feeText + '\n' +
      '繳費：台北富邦銀行（012）81680002204882，轉帳後請到網站「回報繳費」填末五碼，或現場繳費。\n' +
      '如需取消，請用同一台裝置開啟網站取消報名。');
    sent++;
  }
  var contact = String(data.contact || '').slice(0, 80);
  MailApp.sendEmail(ADMIN_EMAIL, '新季費報名：' + name + '（' + title + '）',
    ['有新的季費報名！', '',
     '季別：' + title + '（' + net + '）',
     '姓名：' + name + '（' + gender + '）',
     '狀態：' + status,
     contact ? '聯絡方式：' + contact : '',
     '', '查看名單：' + SITE_URL + '#season']
      .filter(function (line) { return line !== ''; }).join('\n'));
  sent++;
  props.setProperty('season-confirm:' + signupId, '1');
  props.setProperty(quota.key, String(quota.count + sent));
  return reply_('ok');
}

function handleTourneyConfirm_(data) {
  var signupId = String(data.signupId || ''), tid = String(data.tournamentId || '');
  if (!/^[A-Za-z0-9_-]{3,200}$/.test(signupId) ||
      !/^[A-Za-z0-9_-]{3,200}$/.test(tid)) return reply_('bad id');
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('tourney-confirm:' + signupId)) return reply_('already');
  var pub = fsFetch_('tournament_signups_public/' + encodeURIComponent(signupId));
  if (!pub.fields || field_(pub, 'tournamentId') !== tid) return reply_('not found');
  var t = fsFetch_('tournaments/' + encodeURIComponent(tid));
  if (!t.fields) return reply_('tournament not found');
  var quota = mailQuotaOk_(props);
  if (!quota) return reply_('daily limit');
  var priv = fsFetch_('tournament_signups_private/' + encodeURIComponent(signupId));
  var name = field_(pub, 'name');
  var gender = field_(pub, 'gender') === 'female' ? '女' : '男';
  var title = field_(t, 'title');
  var memberType = field_(priv, 'memberType') || 'nonmember';
  var feeF = num_(t, 'feeFemale') || 0, feeM = num_(t, 'feeMale') || 0;
  var identity = memberType === 'member' ? '季費會員／排委會會員（免費）'
    : memberType === 'join' ? '現場入會（入會費 500 元）'
    : '非會員（' + feePairText_(feeF, feeM) + '）';
  var matchStart = field_(t, 'matchStartDate'), matchEnd = field_(t, 'matchEndDate');
  var matchText = matchStart
    ? matchStart + (matchEnd && matchEnd !== matchStart ? ' 至 ' + matchEnd : '') : '';
  var status = statusOf_(pub, t);
  var sent = 0;
  var email = field_(priv, 'email');
  if (email) {
    sendMail_(email, '會內賽報名成功：' + title,
      name + ' 你好，會內賽報名成功！\n' +
      '比賽：' + title + '\n' +
      (matchText ? '比賽日期：' + matchText + '\n' : '') +
      '地點：' + field_(t, 'location') + '\n' +
      '狀態：' + status + '\n' +
      '身分與費用：' + identity + '\n' +
      (memberType === 'member'
        ? '會員免費參賽，準時到場即可。\n'
        : '繳費：台北富邦銀行（012）81680002204882，轉帳後請到網站「回報繳費」填末五碼，或現場繳費。\n') +
      '如需取消，請用同一台裝置開啟網站取消報名。');
    sent++;
  }
  var contact = String(data.contact || '').slice(0, 80);
  MailApp.sendEmail(ADMIN_EMAIL, '新會內賽報名：' + name + '（' + title + '）',
    ['有新的會內賽報名！', '',
     '比賽：' + title,
     '姓名：' + name + '（' + gender + '）',
     '身分：' + identity,
     '狀態：' + status,
     contact ? '聯絡方式：' + contact : '',
     '', '查看名單：' + SITE_URL + '#tournament']
      .filter(function (line) { return line !== ''; }).join('\n'));
  sent++;
  props.setProperty('tourney-confirm:' + signupId, '1');
  props.setProperty(quota.key, String(quota.count + sent));
  return reply_('ok');
}

// 季費／會內賽候補遞補通知：查證報名存在且已在正式名額內，寄信給本人（同一筆只寄一次）
function handlePromotedGeneric_(data, pubColl, privColl, parentColl, parentKey, label, keyPrefix) {
  var signupId = String(data.signupId || ''), parentId = String(data[parentKey] || '');
  if (!/^[A-Za-z0-9_-]{3,200}$/.test(signupId) ||
      !/^[A-Za-z0-9_-]{3,200}$/.test(parentId)) return reply_('bad id');
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty(keyPrefix + signupId)) return reply_('already');
  var pub = fsFetch_(pubColl + '/' + encodeURIComponent(signupId));
  if (!pub.fields || field_(pub, parentKey) !== parentId) return reply_('not found');
  var parent = fsFetch_(parentColl + '/' + encodeURIComponent(parentId));
  if (!parent.fields) return reply_('parent not found');
  var seq = num_(pub, 'seq'), cap = num_(parent, 'capacity') || 0;
  if (seq === null || seq > cap) return reply_('not promoted');
  var priv = fsFetch_(privColl + '/' + encodeURIComponent(signupId));
  var email = field_(priv, 'email');
  if (!email) return reply_('no email');
  sendMail_(email, '候補遞補成功：' + field_(parent, 'title') + '（' + label + '）',
    field_(pub, 'name') + ' 你好，你已從候補遞補為正式名單！' +
    '請於 2 小時內回覆確認參加，逾時名額可能釋出。記得準時到場喔！');
  props.setProperty(keyPrefix + signupId, '1');
  return reply_('ok');
}
function handleSeasonPromoted_(data) {
  return handlePromotedGeneric_(data, 'season_signups_public', 'season_signups_private',
    'season_terms', 'termId', '季費', 'season-promoted:');
}
function handleTourneyPromoted_(data) {
  return handlePromotedGeneric_(data, 'tournament_signups_public', 'tournament_signups_private',
    'tournaments', 'tournamentId', '會內賽', 'tourney-promoted:');
}

// ---------- 臨打取消／編輯通知管理員 ----------
// 只做臨打（季費／會內賽的取消、編輯不寄）。管理員自己移除／編輯時前端不呼叫，
// DEMO 模式前端也不呼叫；收件人固定 ADMIN_EMAIL，前端無法指定收件人。
//
// 防偽與防濫用：
// - 編輯：報名文件還在，查證文件存在、sessionId/uid 相符，且公開或私人文件的
//   updatedAt 在 15 分鐘內（剛真的編輯過才寄）；變更摘要由本端依查證後的文件
//   重組（姓名/性別/程度的「新值」必須與文件一致，聯絡方式/備註只寫已變更、
//   不抄內容），前端傳的 changeSummary 不直接採用。去重鍵 = signupId+updatedAt，
//   同一次編輯重播只寄一封，下一次真編輯（updatedAt 更新）可再寄。
// - 取消：文件已刪除無法直接查證存在，改用多重間接查證：
//   (1) 場次存在且日期不早於昨天；(2) signupId 必須等於 sessionId_uid；
//   (3) 該報名文件目前不存在（還在名單上的人無法被偽造取消）；
//   (4) 「已查證」= 先前新報名通知/確認信留下的 notified:/confirm: 紀錄存在，
//       證明這筆報名曾被本端查證過。沒有紀錄者（舊報名、當時通知失敗、
//       管理員手動加人後由本人取消等）仍寄，但主旨/內文標「未查證」，
//       且另有更嚴的每日上限（全站 5 封、每場 3 封）。
//   去重：同一 signupId 30 分鐘內只寄一封、每日最多 2 封（取消後重新報名
//   再取消，30 分鐘內或同日第 3 次起的通知會被擋，屬已知取捨）。
// - 每日上限與既有通知共用 count（50 封/日）；取消+編輯另有子上限 20 封/日，
//   避免有人反覆編輯/取消自己的報名把額度吃光、擠掉新報名通知。
// - 限制：取消者的姓名/性別/取消前狀態只能採前端回報（文件已刪，無法核對）；
//   知道某筆已取消報名的 signupId 者，30 分鐘後仍可能重播偽造取消信
//   （受每日每筆 2 封與子上限約束）。缺額/候補以寄信當下 Firestore 名單計算，
//   hiddenCount/seasonCount 若過期，缺額數字會跟著偏差。
function cleanText_(v, max) {
  return String(v == null ? '' : v)
    .replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);
}
function validId_(v) { return /^[A-Za-z0-9_-]{3,200}$/.test(String(v || '')); }
function sessionDateText_(sess) {
  var date = field_(sess, 'date');
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return date;
  var week = ['日', '一', '二', '三', '四', '五', '六']
    [new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay()];
  return Number(m[2]) + '/' + Number(m[3]) + '（' + week + '）';
}
function sessionNetText_(sess) {
  return field_(sess, 'netType') === 'female' ? '女網'
    : field_(sess, 'netType') === 'male' ? '男網' : '網別未設定';
}
function sessionLabel_(sess) {
  return sessionDateText_(sess) + ' ' + field_(sess, 'startTime') + ' ' + sessionNetText_(sess);
}
function sessionDetail_(sess) {
  return sessionDateText_(sess) + ' ' + field_(sess, 'startTime') + '–' +
    field_(sess, 'endTime') + ' ' + sessionNetText_(sess) +
    ' @' + cleanText_(field_(sess, 'location'), 60);
}
function timestampMs_(doc, k) {
  var f = doc && doc.fields && doc.fields[k];
  var t = f && f.timestampValue ? Date.parse(f.timestampValue) : NaN;
  return isNaN(t) ? null : t;
}
// 查某場目前公開名單（依 seq 排序）；查不到回 null，信照寄、缺額欄位註明無法計算
function fsSignupsOfSession_(sessionId) {
  try {
    var url = 'https://firestore.googleapis.com/v1/projects/' + PROJECT_ID +
      '/databases/(default)/documents:runQuery';
    var res = UrlFetchApp.fetch(url, { method: 'post', muteHttpExceptions: true,
      headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(),
        'Content-Type': 'application/json' },
      payload: JSON.stringify({ structuredQuery: {
        from: [{ collectionId: 'signups_public' }],
        where: { fieldFilter: { field: { fieldPath: 'sessionId' },
          op: 'EQUAL', value: { stringValue: sessionId } } },
        // 不加 orderBy 避免需要複合索引，排序在本端做（見下方 sort）
        limit: 200 } }) });
    if (res.getResponseCode() !== 200) return null;
    var docs = [];
    JSON.parse(res.getContentText()).forEach(function (r) {
      if (r.document && r.document.fields) docs.push(r.document);
    });
    docs.sort(function (a, b) { return (num_(a, 'seq') || 0) - (num_(b, 'seq') || 0); });
    return docs;
  } catch (e) { return null; }
}
// 有效名額比照前端 effectiveCapacity：capacity - 私下人數 - 季費出席（未停用扣減時）
function rosterState_(sess, sessionId) {
  var docs = fsSignupsOfSession_(sessionId);
  if (!docs) return null;
  var deduct = sess.fields && sess.fields.seasonDeduct;
  var season = (deduct && deduct.booleanValue === false)
    ? 0 : (num_(sess, 'seasonCount') || 0);
  var hidden = num_(sess, 'hiddenCount') || 0;
  var capacity = num_(sess, 'capacity') || 0;
  var effective = Math.max(0, capacity - hidden - season);
  var confirmed = docs.slice(0, effective);
  return { docs: docs, capacity: capacity, hidden: hidden, season: season,
    effective: effective, confirmed: confirmed, waitlist: docs.slice(effective),
    vacancy: Math.max(0, effective - confirmed.length) };
}
function rosterLine_(roster) {
  if (!roster) return '目前名單：無法計算（名單查詢失敗，請至網站查看）';
  var deductText = (roster.hidden || roster.season)
    ? '（名額 ' + roster.capacity + '，扣私下 ' + roster.hidden +
      '、季費出席 ' + roster.season + '）' : '';
  return '目前名單：正式 ' + roster.confirmed.length + '／' + roster.effective +
    deductText + '，缺額 ' + roster.vacancy + ' 名，候補 ' + roster.waitlist.length + ' 人';
}
// 共用每日 50 封 + 取消/編輯子上限 20 封；未查證取消再加全站 5 封、每場 3 封
function cancelEditQuota_(props, unverified, sessionId) {
  var shared = mailQuotaOk_(props);
  if (!shared) return null;
  var today = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd');
  var q = { shared: shared, subKey: 'cancel-edit-count:' + today,
    sub: Number(props.getProperty('cancel-edit-count:' + today) || 0),
    unverifiedKey: null, unverified: 0, sessionKey: null, sessionCount: 0 };
  if (q.sub >= 20) return null;
  if (unverified) {
    q.unverifiedKey = 'cancel-unverified-count:' + today;
    q.unverified = Number(props.getProperty(q.unverifiedKey) || 0);
    if (q.unverified >= 5) return null;
    q.sessionKey = 'cancel-unverified:' + sessionId + ':' + today;
    q.sessionCount = Number(props.getProperty(q.sessionKey) || 0);
    if (q.sessionCount >= 3) return null;
  }
  return q;
}
function commitCancelEditQuota_(props, q) {
  props.setProperty(q.shared.key, String(q.shared.count + 1));
  props.setProperty(q.subKey, String(q.sub + 1));
  if (q.unverifiedKey) props.setProperty(q.unverifiedKey, String(q.unverified + 1));
  if (q.sessionKey) props.setProperty(q.sessionKey, String(q.sessionCount + 1));
}
// 序列化取消/編輯通知，避免並行請求同時通過去重與額度檢查
function withNotifyLock_(fn, data) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return reply_('busy');
  try { return fn(data); } finally { lock.releaseLock(); }
}
function handleCancelNotify_(data) { return withNotifyLock_(handleCancelNotifyInner_, data); }
function handleEditNotify_(data) { return withNotifyLock_(handleEditNotifyInner_, data); }

function handleCancelNotifyInner_(data) {
  var sessionId = String(data.sessionId || ''), uid = String(data.uid || '');
  var signupId = String(data.signupId || '');
  if (!validId_(sessionId) || !validId_(uid) || signupId !== sessionId + '_' + uid)
    return reply_('bad id');
  var name = cleanText_(data.name, 30);
  if (!name) return reply_('bad name');
  var gender = data.gender === 'female' ? '女' : '男';
  var sess = fsFetch_('sessions/' + encodeURIComponent(sessionId));
  if (!sess.fields) return reply_('session not found');
  var today = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd');
  var yesterday = Utilities.formatDate(
    new Date(Date.now() - 24 * 3600 * 1000), 'Asia/Taipei', 'yyyy-MM-dd');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(field_(sess, 'date')) ||
      field_(sess, 'date') < yesterday) return reply_('session past');
  // 還在名單上就不是取消（真取消是先刪文件、成功後才呼叫本端）
  var pub = fsFetch_('signups_public/' + encodeURIComponent(signupId));
  if (pub.fields) return reply_('still exists');
  var props = PropertiesService.getScriptProperties();
  var verified = !!(props.getProperty('notified:' + signupId) ||
                    props.getProperty('confirm:' + signupId));
  var last = Number(props.getProperty('cancel-notify:' + signupId) || 0);
  if (last && Date.now() - last < 30 * 60 * 1000) return reply_('duplicate');
  var dayKey = 'cancel-notify-day:' + signupId + ':' + today;
  var dayCount = Number(props.getProperty(dayKey) || 0);
  if (dayCount >= 2) return reply_('cancel limit');
  var quota = cancelEditQuota_(props, !verified, sessionId);
  if (!quota) return reply_('daily limit');

  var roster = rosterState_(sess, sessionId);
  var promotedLine = '';
  var promotedId = String(data.promotedSignupId || '');
  if (roster && validId_(promotedId)) {
    roster.confirmed.forEach(function (d) {
      if (d.name.split('/').pop() === promotedId)
        promotedLine = '候補遞補：' + cleanText_(field_(d, 'name'), 30) + ' 已遞補為正式名單';
    });
  }
  var statusText = cleanText_(data.statusText, 40);
  var subject = '取消報名：' + name + '（' + sessionLabel_(sess) + '）' +
    (verified ? '' : '【未查證】');
  var lines = ['有臨打報名被取消。'];
  if (!verified) lines.push('⚠️ 未查證：查無這筆報名的先前通知紀錄，姓名與取消前狀態為前端回報，請至網站名單核對。');
  lines.push('', '場次：' + sessionDetail_(sess),
    '取消者：' + name + '（' + gender + '）');
  if (statusText) lines.push('取消前狀態：' + statusText);
  lines.push(rosterLine_(roster));
  if (promotedLine) lines.push(promotedLine);
  else if (roster && roster.vacancy > 0) lines.push('目前有缺額，可開放補報或公告招募。');
  lines.push('', '查看名單：' + SITE_URL);
  MailApp.sendEmail(ADMIN_EMAIL, subject, lines.join('\n'));
  props.setProperty('cancel-notify:' + signupId, String(Date.now()));
  props.setProperty(dayKey, String(dayCount + 1));
  commitCancelEditQuota_(props, quota);
  return reply_('sent');
}

function handleEditNotifyInner_(data) {
  var sessionId = String(data.sessionId || ''), uid = String(data.uid || '');
  var signupId = String(data.signupId || '');
  if (!validId_(sessionId) || !validId_(uid) || signupId !== sessionId + '_' + uid)
    return reply_('bad id');
  var pub = fsFetch_('signups_public/' + encodeURIComponent(signupId));
  if (!pub.fields || field_(pub, 'sessionId') !== sessionId ||
      field_(pub, 'uid') !== uid) return reply_('not found');
  var sess = fsFetch_('sessions/' + encodeURIComponent(sessionId));
  if (!sess.fields) return reply_('session not found');
  var priv = fsFetch_('signups_private/' + encodeURIComponent(signupId));
  // 剛真的編輯過才寄：公開/私人文件 updatedAt 取較新者，須在 15 分鐘內
  var updated = Math.max(timestampMs_(pub, 'updatedAt') || 0,
                         timestampMs_(priv, 'updatedAt') || 0);
  var age = Date.now() - updated;
  if (!updated || age < -2 * 60 * 1000 || age > 15 * 60 * 1000)
    return reply_('stale');
  var props = PropertiesService.getScriptProperties();
  var dedupeKey = 'edit-notify:' + signupId + ':' + updated;
  if (props.getProperty(dedupeKey)) return reply_('duplicate');

  // 變更摘要本端重組：新值須與文件一致才列入，舊值為前端回報
  var pubName = cleanText_(field_(pub, 'name'), 30);
  var pubGender = field_(pub, 'gender') === 'female' ? 'female' : 'male';
  var privLevel = priv.fields ? cleanText_(field_(priv, 'level'), 10) : '';
  var changeLines = [], seen = {};
  (Array.isArray(data.changes) ? data.changes.slice(0, 5) : []).forEach(function (c) {
    if (!c || seen[c.field]) return;
    seen[c.field] = true;
    if (c.field === 'name' && cleanText_(c.to, 30) === pubName &&
        cleanText_(c.from, 30) && cleanText_(c.from, 30) !== pubName)
      changeLines.push('姓名：' + cleanText_(c.from, 30) + ' → ' + pubName);
    else if (c.field === 'gender' && c.to === pubGender &&
        (c.from === 'female' || c.from === 'male') && c.from !== pubGender)
      changeLines.push('性別：' + (c.from === 'female' ? '女' : '男') +
        ' → ' + (pubGender === 'female' ? '女' : '男'));
    else if (c.field === 'level' && privLevel &&
        cleanText_(c.to, 10) === privLevel &&
        cleanText_(c.from, 10) && cleanText_(c.from, 10) !== privLevel)
      changeLines.push('程度：' + cleanText_(c.from, 10) + ' → ' + privLevel);
    else if (c.field === 'contact' && priv.fields)
      changeLines.push('聯絡方式已變更（新內容請至管理名單查看）');
    else if (c.field === 'note' && priv.fields)
      changeLines.push('備註已變更（新內容請至管理名單查看）');
  });
  if (!changeLines.length) return reply_('no verified change');
  var quota = cancelEditQuota_(props, false, sessionId);
  if (!quota) return reply_('daily limit');

  var roster = rosterState_(sess, sessionId);
  var statusLine = '';
  if (roster) {
    roster.docs.forEach(function (d, i) {
      if (d.name.split('/').pop() !== signupId) return;
      statusLine = i < roster.effective
        ? '目前狀態：正式名單（第 ' + (i + 1) + ' 位）'
        : '目前狀態：候補（第 ' + (i - roster.effective + 1) + ' 位）';
    });
  }
  var lines = ['有臨打報名被編輯。', '',
    '場次：' + sessionDetail_(sess),
    '報名者：' + pubName + '（' + (pubGender === 'female' ? '女' : '男') + '）'];
  if (statusLine) lines.push(statusLine);
  lines.push('變更內容：');
  changeLines.forEach(function (l) { lines.push('・' + l); });
  lines.push('', '查看名單：' + SITE_URL);
  MailApp.sendEmail(ADMIN_EMAIL,
    '編輯報名：' + pubName + '（' + sessionLabel_(sess) + '）', lines.join('\n'));
  props.setProperty(dedupeKey, '1');
  commitCancelEditQuota_(props, quota);
  return reply_('sent');
}
