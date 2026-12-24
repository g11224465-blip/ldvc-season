// Firebase 網頁設定：到 Firebase 主控台 > 專案設定 > 你的應用程式（網頁）複製貼上。
// 這組設定不是密碼，公開在網頁裡是正常的；資料安全由 firestore.rules 控制。
// apiKey 留空或含 REPLACE 時，網站會以「示範模式」運作（資料只存本機瀏覽器）。
window.FIREBASE_CONFIG = {
  apiKey: "AIzaSyB8rbTYBZwMyyP219Hdq9zySIGGGEm5U6Q",
  authDomain: "ldvc-season.firebaseapp.com",
  projectId: "ldvc-season",
  storageBucket: "ldvc-season.firebasestorage.app",
  messagingSenderId: "98941094323",
  appId: "1:98941094323:web:91ef6b0ef25bac3c75e3c6"
};

// 管理者 Gmail（可填多個）。這裡只決定畫面是否顯示管理功能，
// 真正的權限在 firestore.rules 裡也要填同一組 email，兩邊都要改。
window.ADMIN_EMAILS = [
  "g11224465@gmail.com"
];

// 新報名 email 提醒的 Apps Script 網址（部署後填入，見 SETUP.md）。留空表示不寄提醒信。
window.NOTIFY_ENDPOINT = "https://script.google.com/macros/s/AKfycbwsj0FScUgGXmBvO-CcwgCF2DQaiJeHmDtXLuuLDh7M5WV9bENYm03pYSDOTodTwJGW/exec";

// 繳費資訊（轉帳帳號/LINE Pay），填好後球友回報繳費時會顯示
window.PAY_INFO = "台北富邦銀行（012）81680002204882";
