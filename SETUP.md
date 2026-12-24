# 上線設定步驟（約 15 分鐘）

順序：先建 Firebase 專案拿設定 → 填設定與規則 → 上傳 GitHub → 開 GitHub Pages → 實測。

## 1. 建立 Firebase 專案

1. 到 https://console.firebase.google.com 用你的 Google 帳號登入，點「新增專案」，名稱例如 `volleyball-signup`。
2. Google Analytics 可關閉（不需要），建立專案。免費方案（Spark）即可，**不要**升級 Blaze、不用綁卡。

## 2. 建立網頁應用程式，取得設定

1. 專案首頁點「</>」（網頁）圖示，應用程式暱稱填 `volleyball-signup`，**不要**勾選 Firebase Hosting。
2. 畫面會顯示 `firebaseConfig`，把裡面的值抄下來，填進本資料夾的 `firebase-config.js`（取代所有 `REPLACE_WITH_...`）。
3. 同一個檔案把 `ADMIN_EMAILS` 的 `REPLACE_WITH_ADMIN_GMAIL` 換成你的 Gmail。

## 3. 開啟登入方式

左側選單「建構 > Authentication」>「開始使用」，在「登入供應商」啟用兩個：

- **Google**：管理者登入用，支援電子郵件填你的 Gmail。
- **匿名**：球友報名用（不用註冊，系統自動給身分以便取消自己的報名）。

再到「Authentication > 設定 > 授權網域」，新增你的 GitHub Pages 網域：`g11224465-blip.github.io`（若 repo 帳號不同，改成你的帳號）。沒加這步，管理者 Google 登入會被擋。

## 4. 建立 Firestore 並貼上規則

1. 左側選單「建構 > Firestore Database」>「建立資料庫」。
2. 位置選 `asia-east1`（台灣），模式選「正式版模式」。
3. 建立後進「規則」分頁，把本資料夾 `firestore.rules` 的內容整份貼上，先把裡面的 `REPLACE_WITH_ADMIN_GMAIL` 換成你的 Gmail，再按「發布」。

規則的保護範圍：所有人可讀場次與公開名單（姓名、性別）；聯絡方式只有本人與管理者可讀；只有管理者可建立／編輯／刪除場次與移除他人報名；球友只能建立、修改、取消自己的報名，且只能在截止前報名。

## 5. 上傳 GitHub 並開啟 Pages

1. 在 GitHub 建新 repo，例如 `volleyball-signup`（公開），**不要**用舊的記帳本或命盤 repo。
2. 把本資料夾檔案放進 repo 根目錄：`index.html`、`styles.css`、`app.js`、`firebase-config.js` 必須在根目錄；`firestore.rules`、`README.md`、`SETUP.md` 可一起放方便版控。
   - 若已授權 Fairy 存取這個 repo，可請 Fairy 直接 push，之後更新也由 Fairy 上傳。
3. repo 的「Settings > Pages」，Source 選「Deploy from a branch」，Branch 選 `main`、資料夾 `/ (root)`，儲存。
4. 等 1–2 分鐘，網址會是 `https://g11224465-blip.github.io/volleyball-signup/`。

## 6. 上線實測（重要）

1. 用無痕視窗開網址：應看到「球友報名頁」（不是示範模式），且沒有場次。
2. 回一般視窗點「管理模式」，用你的 Gmail 登入，新增一場測試場次。
3. 無痕視窗重新整理，報名一筆測試資料；確認名單出現、且看不到聯絡方式。
4. 在無痕視窗取消該筆報名，確認名單移除；再報名一次後由管理者移除。
5. 用另一個非管理者 Google 帳號點「管理模式」，應被告知不是管理者。
6. 測試完成後刪除測試場次，再把網址與 LINE 公告文發到群組。

## 日常使用

- 每週開場：管理模式新增場次 → 點「複製 LINE 公告」貼到群組（缺額會依即時名單計算，發文前複製即可）。
- 現場收費：在名單頁勾選「已繳費／已到場」，或匯出 CSV 對帳。
- 球友換裝置無法取消時，由管理者在名單頁移除。

## 費用

Firebase Spark 免費方案：Firestore 每日讀寫額度對臨打報名綽綽有餘，Authentication 免費。不綁卡就不會被收費，超額只會暫時被擋。

## 新報名 email 提醒（Apps Script，選用）

有人報名成功時，自動寄一封提醒信到管理員 Gmail。免費，不用升級 Firebase。

1. 到 https://script.google.com 用管理員 Gmail 登入，點「新增專案」。
2. 把編輯器裡的內容刪掉，貼上 repo 裡 `apps-script/Code.gs` 的整份內容，按儲存。
3. 右上角「部署」>「新增部署作業」，類型選「網頁應用程式」：
   - 執行身分：**我**（你的帳號）
   - 誰可以存取：**任何人**
4. 按「部署」，依提示授權（會要求寄信與外部連線權限，這是寄提醒信和查證報名用的）。
5. 複製部署產生的網頁應用程式網址（`https://script.google.com/macros/s/.../exec`），把網址給 Fairy 填進 `firebase-config.js` 的 `NOTIFY_ENDPOINT`，或自己填好 push。
6. 測試：自己報名一筆，管理員信箱應收到「【排球臨打】新報名」信件（同一筆只寄一次；測試報名記得取消或移除）。

安全設計：Apps Script 寄信前會先向 Firestore 查證該筆報名真的存在、同一筆只寄一次、每日上限 50 封，收件人固定為管理員信箱，所以網址公開也無法拿來亂寄信。

## Facebook 登入（選用）

網頁已內建 Facebook 登入按鈕，但要先在 Meta 和 Firebase 兩邊設定，球友才能用：

1. 到 https://developers.facebook.com 用你的 Facebook 帳號登入，「我的應用程式」>「建立應用程式」，類型選「消費者」，名稱例如 `ldvc-season`。
2. 在應用程式主控台新增產品「Facebook 登入」，平台選「網站」，網站網址填 `https://g11224465-blip.github.io/ldvc-season/`。
3. 「Facebook 登入 > 設定」的「有效的 OAuth 重新導向 URI」填 `https://ldvc-season.firebaseapp.com/__/auth/handler`，儲存。
4. 「設定 > 基本資料」記下「應用程式編號」和「應用程式密鑰」；同時填「應用程式網域」`g11224465-blip.github.io` 和「隱私政策網址」（必填才能切換為上線模式，可用報名頁網址或另建一頁說明）。
5. Firebase 主控台「安全性 > Authentication > 登入方法」，啟用 **Facebook**，貼上應用程式編號和密鑰，儲存。
6. 回 Meta 應用程式主控台，把上方模式從「開發中」切換為「上線」；未上線時只有你和測試人員能登入。
7. 測試：無痕視窗開報名頁，用 Facebook 登入一次，確認成功且「我的報名」可管理。

注意：同一個信箱若先用 Google 註冊，之後用 Facebook 登入會提示改用原本方式，這是 Firebase 的帳號保護機制。
