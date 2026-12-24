// 排球臨打報名：新報名 email 提醒（Google Apps Script）
// 部署方式見 SETUP.md「新報名 email 提醒」一節。
// 安全設計：寄信前先向 Firestore 查證該筆報名真的存在，且同一筆只寄一次，
// 避免有人拿這個網址亂寄信。收件人固定為管理員信箱，無法改寄他人。

var ADMIN_EMAIL = 'g11224465@gmail.com';
var PROJECT_ID = 'ldvc-season';
var FIREBASE_API_KEY = 'AIzaSyB8rbTYBZwMyyP219Hdq9zySIGGGEm5U6Q';
var SITE_URL = 'https://g11224465-blip.github.io/ldvc-season/';

function doGet() {
  return ContentService.createTextOutput('ok');
}

function doPost(e) {
  try {
    var data = JSON.parse(e.postData.contents);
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
