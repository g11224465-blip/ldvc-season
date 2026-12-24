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
