# 排球臨打報名

公開連結版臨打報名網頁：GitHub Pages 放網頁、Firebase（Firestore + Authentication）存名單。球友不用註冊帳號，開啟連結即可報名。

## 功能

- 管理者建立場次：日期時間、地點、男網／女網、名額、男女費用、賽制、報名截止
- 球友報名：姓名、性別、聯絡方式、備註；額滿自動排候補，取消後依順序自動遞補
- 公開名單只顯示姓名與性別；聯絡方式、繳費與到場狀態只有管理者看得到
- 球友可用同一台裝置取消或編輯自己的報名（匿名登入識別，不用註冊）
- 管理者：手動加人、移除報名、標記繳費／到場、匯出名單 CSV
- 一鍵產生 LINE 公告文（缺額依即時名單計算）
- 場次行事曆月檢視；每場可加入 Google 行事曆或下載 ICS
- 管理者開啟頁面時，新報名會跳提示與桌面通知（需授權），並顯示未看新報名橫幅

## 檔案

| 檔案 | 用途 | 放 GitHub repo 根目錄 |
|---|---|---|
| `index.html` | 網頁主體 | 是 |
| `styles.css` | 樣式 | 是 |
| `app.js` | 程式邏輯 | 是 |
| `firebase-config.js` | Firebase 設定與管理者 email | 是 |
| `firestore.rules` | Firestore 安全規則（貼到 Firebase 主控台） | 可放，方便版控 |
| `SETUP.md` | 上線設定步驟 | 可放 |
| `README.md` | 本說明 | 可放 |

## 示範模式

`firebase-config.js` 未填入真實設定時，網站自動進入示範模式：內建兩場示範場次與虛構名單，資料只存在瀏覽器 localStorage，可先試介面與流程。填入設定後即為正式版，示範資料不會被帶過去。

## 資料與費用

- 名單存在管理者自己的 Firebase 專案（Firestore），公開名單與私密聯絡方式分開存放，權限由 `firestore.rules` 控制。
- Firebase 免費方案（Spark）即可，不需綁信用卡；臨打報名的用量遠低於免費額度。
- `firebase-config.js` 裡的 apiKey 不是密碼，公開在網頁中是 Firebase 的正常用法。

上線步驟見 [SETUP.md](SETUP.md)。
