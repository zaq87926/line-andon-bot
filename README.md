# 🏭 LINE 群組產線安燈統計 & 個人待辦機器人（Node.js + LIFF + Google Sheets）

專為工廠 / 產線團隊設計的 LINE 群組機器人，整合 **LINE 聊天室互動卡片（Flex Message）**、**LINE LIFF 個人互動看板** 與 **Google 試算表即時同步**。

## ✨ 核心功能

1. **群組置頂指揮中心卡片（建議設為群組公告）**
   - 解決 LINE 群組不支援底部圖文選單（Rich Menu）的限制。
   - 每位成員點擊卡片上的 **「👤 查看我的剩餘待辦」** 或 **「📱 開啟 LIFF 個人看板」**，系統自動辨識點擊者身分，只顯示他尚未完成的待辦與負責安燈（並支援優先透過 **1 對 1 私訊**傳送，避免洗版群組）。
2. **免指令智慧偵測安燈 + 誤判「非安燈」排除統計**
   - 現場人員在群組直接輸入含異常名詞（如 `異常`、`SOP1`、`無法裝配`、`掉漆`、`刮傷`、`卡料`、`停線`、`缺料`、`NG`…）或求助詞（如 `請協助處理`、`請幫忙`、`請支援`…）的訊息，Bot 會**自動擷取站別與分類並開啟安燈**。
   - 若屬誤判，點擊卡片上的 **「🚫 非安燈(不統計)」** 或直接在群組回覆 **`非安燈`** / **`不是安燈`** / **`誤判`**（或 `/非安燈 AD-006`），即立即排除且**完全不計入統計與 Google 試算表報表**（誤按也可一鍵還原）。
   - 支援在群組輸入 `/加關鍵字 關鍵字` 或於 LIFF「🤖 偵測關鍵字」隨時增減自訂觸發詞。
3. **聊天室快速打字指令**
   - `看板` / `選單`：呼叫群組總覽互動卡片
   - `我的待辦`：查看自己剩餘的待辦、負責安燈與待追蹤改善對策
   - `/安燈 產線 類別 異常說明 [@負責人]`：例 `/安燈 SMT-A線 設備異常 吸嘴卡料停線 @王大明`
   - `/真因 AD-001 真因說明`：記錄安燈真因分析
   - `/對策 AD-001 [暫時/永久/水平] 對策內容 [@負責人] [期限]`：建立改善對策並追蹤進度
   - `/驗證 CM-001 驗證結果說明`：記錄效果確認數據並驗證結案
   - `對策追蹤`：查看所有未結案（含逾期警示）的改善對策輪播卡片，可直接點按鈕推進「執行中 → 效果確認 → 驗證結案」
   - `/待辦 [@負責人] 內容 [期限]`：例 `/待辦 @陳小美 補充M3防鬆螺絲 12/10`
   - `/接手 AD-001`、`/復歸 AD-001 已更換零件`、`/完成 TD-001`
   - `安燈列表`、`統計`：查看未結案安燈、類別分佈、對策結案率、MTTR 與各成員負荷
3. **LINE LIFF 手機互動看板（`/liff.html`）**
   - 五大頁籤：**👤 我的待辦**、**🚨 安燈看板**（含嵌入式對策追蹤進度）、**🛠️ 改善對策（PDCA 四階段追蹤 + 逾期警示 + 效果確認紀錄）**、**📋 全組待辦**、**📊 統計匯出**（支援安燈 / 改善對策 / 待辦 CSV 下載）。
4. **Google 試算表雙模式即時同步**
   - 每次新增/修改安燈、改善對策或待辦自動同步至試算表的四個工作表：`安燈紀錄`、`改善對策追蹤`、`待辦事項`、`統計總覽`。
   - 支援 **Apps Script（1 分鐘零金鑰設定）** 與 **Google Sheets API v4 Service Account** 兩種模式。
5. **零外部套件依賴 + 本機雙視窗模擬測試台**
   - 純 Node.js 18+ 原生模組開發，免 `npm install`，啟動即測。

---

## 🚀 本機快速啟動與測試

```bash
cd line-andon-bot
node server.js
```

啟動後開啟瀏覽器：
- **LINE 群組雙視窗模擬測試台**：`http://localhost:3000/simulator.html`
  - 可自由切換成員（林志明、王大明、陳小美、張育誠），點擊 Flex 卡片按鈕、測試斜線指令、查看 1 對 1 私訊箱與右側即時連動的 LIFF 看板。
- **獨立 LIFF 看板頁面**：`http://localhost:3000/liff.html`

---

## 🔗 正式串接 LINE 群組與 LIFF（4 步驟）

### 步驟 1：部署到公開 HTTPS 伺服器（推薦免費 Render）
1. 將 `line-andon-bot` 上傳至 GitHub。
2. 到 [Render](https://render.com) 建立 **Web Service**（或直接匯入 `render.yaml`），Start Command 填 `node server.js`。
3. 取得公開 HTTPS 網址，例如 `https://your-andon-bot.onrender.com`。

### 步驟 2：設定 LINE Messaging API（群組機器人）
1. 前往 [LINE Developers Console](https://developers.line.biz/console/) 建立一個 **Messaging API Channel**。
2. 在 **Basic settings** 複製 `Channel secret` → 填入環境變數 `LINE_CHANNEL_SECRET`。
3. 在 **Messaging API** 頁面：
   - 發行並複製 `Channel access token (long-lived)` → 填入 `LINE_CHANNEL_ACCESS_TOKEN`。
   - **Webhook URL** 填入：`https://你的網域/webhook`，並開啟 **Use webhook**。
   - **Allow bot to join group chats** 設為 **Enabled（允許加入群組）**。
   - 建議將 **Auto-reply messages（自動回覆訊息）** 關閉，避免干擾機器人。
4. 將此官方帳號邀請加入您的產線 LINE 群組，機器人會自動貼出置頂總覽卡（點長按訊息 → 設為公告）。
   > 💡 **貼心提醒**：請群組成員各自先加這個 Bot 為好友，之後點擊群組卡片「查看我的待辦」時，Bot 就能直接用 **1 對 1 私訊**推播個人待辦清單，完全不洗版群組！

### 步驟 3：建立 LINE LIFF（點卡片開內嵌看板）
1. 在同一個 LINE Developers Provider 下建立（或使用現有）**LINE Login Channel**。
2. 切到 **LIFF** 頁籤 → 點 **Add**：
   - Size：`Full` 或 `Tall`
   - Endpoint URL：`https://你的網域/liff.html`
   - Scopes：勾選 `profile`
3. 複製產生的 `LIFF ID`（格式如 `1234567890-xxxxxxxx`）→ 填入環境變數 `LIFF_ID` 與 `BASE_URL=https://你的網域`。

### 步驟 4：串接 Google 試算表同步（二選一）

#### 方式 A：Google Apps Script（最簡單，1 分鐘完成）
1. 建立一個新的 Google 試算表。
2. 上方選單點 **擴充功能 → Apps Script**。
3. 將專案中的 [`google-apps-script.gs`](./google-apps-script.gs) 程式碼全部貼上並儲存。
4. 點右上角 **部署 → 新增部署作業 → 類型選「網頁應用程式」**：
   - 執行身分：**我**
   - 誰可以存取：**所有人**
5. 複製部署網址，填入環境變數 `GOOGLE_APPS_SCRIPT_URL` 即可！

#### 方式 B：Google Sheets API v4（Service Account 企業正式版）
1. 至 Google Cloud Console 啟用 **Google Sheets API**，建立 Service Account 並下載 JSON 金鑰。
2. 將您的 Google 試算表「共用」給該 Service Account Email（權限設為**編輯者**）。
3. 填入三個環境變數：
   - `GOOGLE_SHEETS_ID`（試算表網址中 `/d/` 與 `/edit` 之間那串 ID）
   - `GOOGLE_SERVICE_ACCOUNT_EMAIL`
   - `GOOGLE_PRIVATE_KEY`（保留 `\n`）

### 步驟 5：上線防護與 0 元穩定運作檢核清單 ✅

- [ ] **防止免費主機重啟掉資料**：完成上述「步驟 4（Google 試算表同步）」後，每次異動會自動寫入 `_系統備份` 工作表，Render 休眠重啟時會**自動無損回載**全部安燈、對策、待辦與自訂關鍵字。
- [ ] **保持 Render 不休眠（防 Reply Token 逾時）**：到免費的 [UptimeRobot](https://uptimerobot.com/) 新增 HTTP Monitor，每 10 分鐘 ping 一次 `https://你的網域/api/health`。
- [ ] **0 元省額度設定**：維持 `PREFER_PRIVATE_TODO_PUSH=false`（日常操作走無限免費的 Reply + LIFF）；若開啟 `DAILY_REPORT_TIME=08:30`（週一～五），每月僅用 ~22 則免費 Push 額度（遠低於 200 則免費上限）。
- [ ] **鎖定公司群組（防外人亂加）**：Bot 進群後輸入 `/群組ID` 取得 ID，填入 `ALLOWED_GROUP_IDS` 與 `REPORT_GROUP_IDS`。
- [ ] **群組導入首日動作**：將 Bot 貼出的總覽卡長按 **設為公告**，並請所有群組成員點一次 **「📱 開啟 LIFF 看板」**（系統即自動完成全員建檔）。

---

## 📁 專案結構

```text
line-andon-bot/
├── server.js               # HTTP 主伺服器、REST API 與 LINE Webhook
├── src/
│   ├── config.js           # 環境變數管理
│   ├── store.js            # 資料儲存、統計計算與 CSV 匯出
│   ├── googleSheets.js     # Google Sheets 雙模式同步引擎
│   ├── lineClient.js       # LINE Messaging API 封裝與簽章驗證
│   ├── flexTemplates.js    # LINE Flex Message 互動卡片模板
│   └── botHandler.js       # 群組指令解析與 Postback 互動邏輯
├── public/
│   ├── simulator.html      # LINE 群組雙視窗模擬測試台
│   ├── liff.html           # LINE LIFF 個人待辦 & 安燈看板
│   └── styles.css          # 共用介面樣式
├── google-apps-script.gs   # 選用：1 分鐘 Apps Script 同步接收器
├── render.yaml             # Render 一鍵部署設定
└── .env.example            # 環境變數範本
```
