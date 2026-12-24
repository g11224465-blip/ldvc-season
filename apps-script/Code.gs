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
  var url = 'https://firestore.googleapis.com/v1/projects/' + PROJECT_ID +
    '/databases/(default)/documents/sessions?pageSize=100&key=' + FIREBASE_API_KEY;
  var res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  var docs = (JSON.parse(res.getContentText()).documents) || [];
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
    var signupId = String(data.signupId || '');
    if (!/^[A-Za-z0-9_-]{3,200}$/.test(signupId)) return reply_('bad id');

    // 同一筆報名只提醒一次
    var props = PropertiesService.getScriptProperties();
    if (props.getProperty('notified:' + signupId)) return reply_('already notified');

    // 向 Firestore 查證報名存在（公開名單可讀）
    var url = 'https://firestore.googleapis.com/v1/projects/' + PROJECT_ID +
      '/databases/(default)/documents/signups_public/' + encodeURIComponent(signupId) +
      '?key=' + FIREBASE_API_KEY;
    var res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) return reply_('signup not found');
    var doc = JSON.parse(res.getContentText());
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
