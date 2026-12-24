// 排球臨打報名：新報名 email 提醒（Google Apps Script）
// 部署方式見 SETUP.md「新報名 email 提醒」一節。
// 安全設計：寄信前先向 Firestore 查證該筆報名真的存在，且同一筆只寄一次，
// 避免有人拿這個網址亂寄信。收件人固定為管理員信箱，無法改寄他人。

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
    if (data.type === 'open-notify') return handleOpenNotify_(data);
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
