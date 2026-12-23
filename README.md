# 🏁 F1 賽季成績網站

一個會自動更新的 F1 賽季成績網頁，用純 HTML、CSS、JavaScript 寫成，不用任何框架，也不需要 build 步驟。

**功能**
- **總覽**：接下來三天的所有賽段（今天／明天／後天，含進行中標示與倒數）、積分領先者、上一站頒獎台、下一站倒數、前 8 名車手積分走勢圖
- **車手積分 / 車隊積分**：完整積分榜
- **分站成績**：每一站的排位賽（Q1/Q2/Q3 秒數、與竿位的差距）、衝刺賽、正賽（名次、發車位置、名次升降、完賽時間或差距、最快圈、得分）；比完的比賽還有**輪胎策略**圖（2023 年起，資料來自 OpenF1）
- **賽程表**：每站所有賽段的時間，自動換算成看網頁的人所在的時區
- **賽季步驟圖**：一眼看出哪些站已經比完、下一站在哪裡。點一下就能跳到該站成績或時間表
- **車手 / 車隊介紹頁**：中文故事、生涯統計、歷年成績
- **隊友對決**：同隊兩人的排位、正賽勝負、積分與頒獎台比較
- **爭冠試算**（季中）：還剩幾分、誰數學上還有機會、下一站的封王條件（2010 年以後的積分制）
- **賽季回顧**（比完後）：世界冠軍、封王站、最多勝、最接近的勝差等
- **Podcast 單集**：分站成績頁會連到《彎道之間》聊那一站的那一集（賽後上架的 `EP###`，自動對應）
- **賽季下拉選單**：可以切換到 1950 年以後的任何賽季；之後賽季的賽程一公布就會自動出現在選單裡
- **自動換季**：首頁會在新賽季賽程公布後自動換成新賽季（最後一站後先保留 30 天）；還沒公布前，跨年了也會留在上一季的最終結果。規則在 `js/api.js` 的 `resolveDefaultSeason()`
- **賽道介紹**：「賽道」分頁列出本季每一條賽道（附賽道外形縮圖）；每條賽道有自己的介紹頁（賽道平面圖：官方彎道編號、計時區段 S1/S2/S3、起點/終點、行進方向、直線段與長度；國家與歷史、三個區段、特色、輪胎、天氣、賽道特性評分），再加上真實資料：本季賽程、上次在這裡的輪胎策略、最近 10 屆冠軍，比賽前 14 天內還有週末天氣預報（Open-Meteo）
- **中文 / English 雙語**：右上角按鈕切換語言，會記住選擇；第一次來會依瀏覽器語言自動判斷。也可以直接分享 `?lang=en` 或 `?lang=zh` 的網址

---

## 🚀 上線到 GitHub Pages（讓家人朋友都能看）

1. 把這個分支合併進 `main`（在 GitHub 開一個 Pull Request，然後按 Merge）。
2. 到 GitHub repo 的 **Settings → Pages**。
3. **Source** 選擇 **GitHub Actions**。
4. 到 **Actions** 分頁，確認 “Deploy to GitHub Pages” 有執行成功（綠色勾勾）。如果還沒開始跑，可以點 “Run workflow” 手動執行。
5. 網址會是 `https://<你的帳號>.github.io/F1/`，把這個網址傳給朋友就可以了。

> 如果 repo 是 private，免費帳號沒辦法用 GitHub Pages，需要先把 repo 改成 public。

之後每次 push 到 `main`，網站都會自動重新部署。另外 GitHub Actions 每 6 小時也會自動抓一份最新資料當作備份，並把過去賽季的成績存檔到 `data/history/`（commit 回 `main`），讓過去的賽季不用每次重新查詢。

## 💻 在自己電腦上執行

因為程式用了 ES Modules（`import` / `export`），直接雙擊 `index.html` 打不開，必須透過一個小型網頁伺服器：

```bash
cd F1
python3 -m http.server 8000
# 然後打開瀏覽器，前往 http://localhost:8000
```

---

## 📚 程式架構（學習導覽）

```
F1/
├── index.html            主頁骨架：頁首、步驟圖、分頁按鈕、內容區
├── driver.html           車手介紹頁 (driver.html?id=hamilton)
├── team.html             車隊介紹頁 (team.html?id=ferrari)
├── circuit.html          賽道介紹頁 (circuit.html?id=suzuka)
├── css/style.css         所有樣式（顏色都放在最上面的 CSS 變數）
├── js/
│   ├── api.js            資料層：呼叫 API、快取、備援
│   ├── utils.js          小工具：時間格式、國旗、車隊顏色、跳脫 HTML
│   ├── i18n.js           多語言：所有畫面文字的中英翻譯、語言切換
│   ├── main.js           主頁控制：路由 + 五個分頁的畫面
│   ├── season.js         爭冠試算、賽季回顧、隊友對決的計算
│   ├── timeline.js       賽季步驟圖
│   ├── chart.js          積分走勢圖（手寫 SVG）
│   ├── photos.js         車手 / 車隊照片（從 Wikipedia 取得）
│   ├── tyres.js          輪胎策略圖（資料來自 OpenF1）
│   ├── career.js         生涯統計的計算
│   ├── profile.js        車手 / 車隊介紹頁
│   ├── trackmap.js       賽道平面圖（SVG）
│   └── circuit.js        賽道介紹頁
├── data/stories.json     車手與車隊的中文故事（可以自己編輯！）
├── data/stories.en.json  同樣的故事的英文版
├── data/circuits.json    賽道介紹（中英文在同一個檔案，可以自己編輯！）
├── data/circuit-maps.json 賽道平面圖資料（由 scripts/circuit-maps.mjs 產生）
├── data/history/         過去賽季的存檔（由 GitHub Actions 自動產生，不要手動改）
├── data/tyres/           比完的比賽的輪胎資料存檔（由 GitHub Actions 自動產生）
├── scripts/history.mjs   由 GitHub Actions 執行，補齊過去賽季的存檔
├── scripts/circuit-maps.mjs 產生賽道平面圖資料（外形來自 bacinger/f1-circuits，MIT 授權）；有新賽道時手動執行一次
├── scripts/circuit-corners.mjs 在平面圖資料加上彎道編號（MultiViewer）與計時線、區段分界（OpenF1）；接在上一支後面執行
├── scripts/tyres.mjs     由 GitHub Actions 執行，在 OpenF1 開放時把輪胎資料存檔
├── data/podcast.json     Podcast 單集清單（自動產生）
├── img/og.png            分享到 LINE、社群時的預覽圖
├── scripts/podcast.mjs   由 GitHub Actions 執行，更新 podcast 單集清單
├── scripts/check-season.mjs 用歷史賽季檢查 season.js 的計算（node scripts/check-season.mjs）
├── scripts/profiles.mjs  由 GitHub Actions 執行，從歷年存檔算出車手 / 車隊生涯統計（data/profiles.json）
├── scripts/snapshot.mjs  由 GitHub Actions 執行，產生資料快照與歷屆冠軍名單
└── .github/workflows/pages.yml   自動部署設定
```

### 建議閱讀順序

1. **`index.html`**：先看頁面骨架。注意分頁按鈕其實就是 `<a href="#drivers">` 這種連結。
2. **`js/api.js`**：資料從哪裡來。重點觀念：
   - `fetch` + `async/await`：怎麼向 API 要資料
   - **請求佇列**：API 有速率限制，所以請求要排隊送出
   - **localStorage 快取**：10 分鐘內重複打開網頁不會重新抓資料
   - **分頁抓取**：API 一次最多回傳 100 筆，所以要分頁抓完再合併
   - **備援**：API 掛掉時改讀 `data/snapshot.json`
3. **`js/main.js`**：資料怎麼變成畫面。重點觀念：
   - **Hash 路由**：網址 `#round/5/qualifying` 就代表「第 5 站排位賽」。點任何連結只是改變網址，`hashchange` 事件觸發後重新畫面，所以上一頁、重新整理、分享網址都能正常運作
   - **樣板字串**：用 `` `...${變數}...` `` 組出 HTML
   - **`esc()` 跳脫**：外部資料放進 HTML 前一定要跳脫，避免 XSS
4. **`js/chart.js`**：不用圖表套件，自己用 SVG 畫折線圖，學習座標換算（scale）。
5. **`js/profile.js`**：`Promise.allSettled` 同時發多個請求，其中一個失敗也不會影響其他資料顯示。

### 資料流程圖

```
使用者打開網頁
   │
   ▼
main.js 讀網址 ?season=2026
   │
   ▼
api.js loadSeason(2026) ──► 過去賽季有存檔？──是──► 讀 data/history/{年份}.json
   │                          │否
   │                          ▼
   │                     快取有效？──是──► 用快取
   │                          │否
   │                          ▼
   │                     呼叫 Jolpica API ──失敗──► 讀 snapshot.json
   ▼
整理成 { races, driverStandings, constructorStandings }
   │
   ▼
main.js render() 依照 #hash 畫出對應的分頁
```

## ✏️ 自己動手改改看

- **新增 / 修改車手故事**：編輯 `data/stories.json`（中文）與 `data/stories.en.json`（英文）。key 是網址裡的 `id`，例如 `driver.html?id=hamilton` 對應 `"hamilton"`。
- **新增 / 修改賽道介紹**：編輯 `data/circuits.json`。key 是 API 的 `circuitId`（賽道頁網址的 `?id=`）；`facts` 是數字資料，`zh` / `en` 是兩種語言的文字。
- **修改畫面文字 / 加新語言**：所有介面文字都在 `js/i18n.js` 的 `DICT`。HTML 裡固定的文字用 `data-i18n="key"` 標記。想加日文之類的新語言，就在 `SUPPORTED` 加代號、在 `DICT` 加一份翻譯，再新增 `data/stories.{代號}.json`。
- **換主題色**：改 `css/style.css` 最上面的 `--accent`。
- **調整車隊顏色**：`js/utils.js` 的 `TEAM_COLORS`。
- **走勢圖顯示更多車手**：`js/chart.js` 的 `cumulativePoints(data, topN = 8)`。

## 更新賽道平面圖

有新賽道、或賽道改建後：

```bash
node scripts/circuit-maps.mjs      # 外形與直線段
node scripts/circuit-corners.mjs   # 彎道編號、計時線、區段分界（需要能連到 OpenF1 與 MultiViewer）
```

第二支程式會印出每條賽道的「對齊誤差」，通常在 10 公尺左右；超過 40 公尺的賽道不會採用。

## 資料來源

[Jolpica F1 API](https://github.com/jolpica/jolpica-f1)：社群維護的免費 F1 資料庫，是舊 Ergast API 的接班人。比賽結束後通常幾小時內就會更新成績。

本站為粉絲專案，與 Formula 1 官方無關。
