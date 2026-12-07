# Implementation Plan: 台股戰情看板可讀性

## Overview

1920×1080 戰情看板的卡片把「漲跌幅」和「週轉率」畫得太小，而且週轉率接在發行張數後面，研究時無法一眼掃到方向與換手。先改卡片的資訊層級、字級、對比與色階，再補上已對齊的觀察功能：釘選、只看異動、當日高低、一句研究備註，以及記住排序。資料來源與警示數學維持不變。

## 現況（為什麼難觀察）

卡片臉部由 `buildCard` / `applyQuoteToCard`（`src/main.ts`）與 `src/style.css` 決定。報價已含 `changePercent`、`volumeRatio`、`dayHigh`、`dayLow`，但卡片沒有使用當日高低。

以 `body` 13px 換算，研究時最需要的兩個數字最小：

| 元素 | 現況 | 問題 |
| --- | --- | --- |
| `.change` | `0.59rem`（約 8px） | 漲跌幅是次要尾巴 |
| `.turnover-rate` | 成交列的 `0.72em`（約 6px） | 包在括號裡 |
| `.momentum` | `0.48rem`（約 6px） | 速度箭頭幾乎看不見 |
| `.volume` | `0.65rem`，內容為 `成交張數/發行張數張 (週轉率 x%)` | 台積電這類發行張數會把週轉率擠出視線 |
| `.name` | `1.06rem`，但顏色 `rgba(110,150,205,0.72)` | 字不算小，對比被洗掉 |
| `.grid` | 6 欄、`gap: 0`、卡片 `overflow: hidden`、間距 3px | 30–36 張卡片時沒有留白可放大字 |

台股慣例已是紅漲（`--red: #ff1744`）綠跌（`--green: #00e676`），這一輪保留。呼吸燈仍由 `evaluateAlertStatus` 決定，優先順序不變：突破目標價 > 週轉率 ≥ 5% > 接近目標價。

## Architecture Decisions

- 漲跌幅與週轉率各自成為卡片上的獨立節點，不再是成交字串的後綴。成交列只留今日張數；發行張數改放到 `title`，滑過可看。
- 字級跟列數連動。5 列（每頁 30 檔）是預設研究密度：漲跌幅晶片至少 18px，週轉率至少 16px。4 列再放大約 15%。6 列可縮小留白與成交、目標價，但漲跌幅不低於 15px、週轉率不低於 13px。
- 色階只用 class，不改 `AlertEvaluator` 的 5% 週轉率門檻，也不改買賣目標價邏輯。
- 已對齊的色階：漲跌幅 `|Δ| < 1%` 安靜晶片、`1–3%` 中等、`3–7%` 強、`≥ 7%` 粗框（靠近 10% 漲跌停）。週轉率 `< 1%` 灰、`1–3%` 黃、`3–5%` 橙、`≥ 5%` 金，並保留現有金色脈衝。
- 已對齊的密度：預設維持 5 列、每頁 30 檔。4 列與 6 列仍可切，字級跟列數縮放。
- 名稱改為接近 `--text` 的 `#e4eefc`。掃描線與 HUD 外框保留，不拿來換字級。
- 頁首控制列這輪不重排。多出來的直向空間全部給卡片；格子間距改為 6px。
- 當日高低用現有 `dayHigh` / `dayLow`，畫成價格列與週轉列之間的 4px 區間，不另佔一行文字。
- 釘選與排序存在瀏覽器（與現有自訂順序相同）。研究備註存在 SQLite，與買賣目標價一起走 `PUT /api/stocks/:ticker`。
- 「只看異動」的入場門檻是色階的中段：`|漲跌幅| ≥ 3%` 或週轉率 `≥ 3%`，另外一律留下已突破買賣目標價、以及週轉率 ≥ 5% 的卡片。釘選的股票在篩選開啟時仍留在畫面上。

## 卡片目標結構

```
2330                          ✕
台積電
1,180                 [ +2.35% ▲ ]   ← 價格 20px；漲跌幅晶片 18px，紅漲綠跌
週轉 1.82%                           ← 獨立一行 16px，依色階上色
量 32,451 張                         ← 12px；發行張數只在 title
買 [    ]   賣 [    ]
```

盤中速度（相對上一筆報價）放在漲跌幅晶片裡，不再塞進成交列。

## Dependency Graph

```
卡片 DOM：漲跌幅晶片、週轉率獨立列、成交列只留今日張數
    │
    ├── 字級 / 間距 / 名稱對比（依 4、5、6 列縮放）
    │
    └── 漲跌幅與週轉率色階 class
            │
            └── Checkpoint：1920×1080 目視
                    │
                    ├── 記住排序（localStorage）
                    ├── 釘選（localStorage，插在各種排序之前）
                    │       │
                    │       └── 只看異動（釘選的股票仍顯示）
                    ├── 當日高低區間（沿用 QuoteData）
                    └── 研究備註（SQLite user_version 2 → API → 卡片）
```

記住排序、當日高低、研究備註彼此不依賴，但都改 `src/main.ts` 或 `src/style.css`，所以按上列順序做，避免同時改同一檔。

## Task List

### Phase 1: 讓漲跌幅與週轉率可被掃讀

- [ ] Task 1: 拆開卡片指標
- [ ] Task 2: 漲跌幅與週轉率色階
- [ ] Task 3: 對比、間距、依列數縮放

### Checkpoint: 1080p 可讀性

- [ ] `npm test` 通過（警示數學未被改到）
- [ ] `npm run build` 成功
- [ ] 1920×1080 上，5 列時漲跌幅與週轉率可在正常視距讀完，不必湊近
- [ ] 4 列與 6 列都不裁切晶片、週轉率、目標價輸入
- [ ] 紅漲綠跌、呼吸燈、拖曳排序、搜尋跳頁仍可用
- [ ] 使用者看過 5 列畫面後，才做 Task 5 之後的卡片加料

### Phase 1b: 開機就回到上次觀察方式

- [ ] Task 4: 記住排序模式

### Checkpoint: 排序記憶

- [ ] 重新整理後仍停在上次的「預設 / 漲幅 / 跌幅 / 量比」
- [ ] 拖曳改順序時仍會回到「預設」，與現有行為一致

### Phase 2: 把研究中的股票留在視線裡

- [ ] Task 5: 釘選
- [ ] Task 6: 只看異動

### Checkpoint: 觀察範圍

- [ ] 釘選的股票在四種排序下都在最前
- [ ] 只看異動時，釘選股票與達標股票同時在場
- [ ] 分頁與搜尋仍能跳到目標卡片

### Phase 3: 研究用的盤中脈絡

- [ ] Task 7: 當日高低區間
- [ ] Task 8: 一句研究備註

### Checkpoint: Complete

- [ ] 5 列卡片仍讀得到漲跌幅、週轉率、高低區間與備註，目標價未被裁切
- [ ] 備註重新整理後還在
- [ ] `npm test` 與 `npm run build` 通過

## Task 1: 拆開卡片指標

**Description:** 改卡片模板與報價填值，讓漲跌幅、週轉率、今日成交張數分成三個可獨立上樣式的節點。發行張數移到成交列的 `title`。速度箭頭移入漲跌幅晶片。目標是結構先對，字級與顏色交給後面的任務，但這一任務結束時兩個主數字就必須已經明顯大於現況。

**Acceptance criteria:**

- [ ] 漲跌幅不再與價格共用一個無法獨立放大的尾端；週轉率不再是成交字串裡的括號
- [ ] 5 列、1920×1080 下，漲跌幅字級 ≥ 18px，週轉率 ≥ 16px，今日張數約 12px
- [ ] 沒有 `volumeRatio` 時週轉列顯示「週轉 —」，版面不塌
- [ ] 買賣目標價輸入仍可改、可持久化

**Verification:**

- [ ] Tests pass: `npm test`
- [ ] Build succeeds: `npm run build`
- [ ] Manual check: 重新整理後抽一檔有週轉率、一檔無週轉率，確認三列都在，發行張數只在滑過成交列時出現

**Dependencies:** None

**Files likely touched:**

- `src/main.ts`
- `src/style.css`

**Estimated scope:** Medium: 2 files

## Task 2: 漲跌幅與週轉率色階

**Description:** 依漲跌幅絕對值與週轉率區間加上 class，用晶片底色與文字色表達強度。平盤用中性灰。台股紅漲綠跌維持。週轉率 ≥ 5% 時，卡片金色脈衝與週轉列金色並存，不改 `VOLUME_THRESHOLD`。

**Acceptance criteria:**

- [ ] `|Δ|` 的 `< 1%`、`1–3%`、`3–7%`、`≥ 7%` 四檔外觀可區分；正負只用紅／綠，不用尺寸區分方向
- [ ] 週轉率 `< 1%`、`1–3%`、`3–5%`、`≥ 5%` 四檔顏色可區分
- [ ] 突破買賣目標價的呼吸燈仍蓋過一般卡片底色；漲跌幅晶片在閃爍時仍可讀

**Verification:**

- [ ] Tests pass: `npm test`
- [ ] Build succeeds: `npm run build`
- [ ] Manual check: 用排序「漲幅↓」「跌幅↓」「量比↓」各看一頁，確認強弱可在不讀小數的情況下分開

**Dependencies:** Task 1

**Files likely touched:**

- `src/main.ts`
- `src/style.css`

**Estimated scope:** Small: 2 files

## Task 3: 對比、間距、依列數縮放

**Description:** 把名稱對比拉回可讀，格子間距改為 6px，並讓 4／5／6 列使用同一套階層、不同字級。6 列空間不夠時，先縮卡片內距、成交列與目標價，不把漲跌幅降到 15px 以下、週轉率降到 13px 以下。平板與手機斷點沿用現有欄數，同步放大這兩個數字，避免只修好桌面。

**Acceptance criteria:**

- [ ] 股票名稱在深色底上可讀，不再用 72% 透明度的中藍
- [ ] 4、5、6 列都不出現裁切；目標價輸入仍可點
- [ ] `≤1024px`、`≤768px`、`≤480px` 的欄數規則仍在，漲跌幅與週轉率仍是該斷點上最大的兩個研究數字

**Verification:**

- [ ] Tests pass: `npm test`
- [ ] Build succeeds: `npm run build`
- [ ] Manual check: 桌面 1920×1080 切 4／5／6 列；瀏覽器縮到約 768px 與 480px，確認卡片內容完整、頁首控制仍可操作

**Dependencies:** Task 1

**Files likely touched:**

- `src/style.css`
- `index.html`（僅在斷點需要微調標記時）

**Estimated scope:** Medium: 2–3 files

## Checkpoint: After Tasks 1–3

- [ ] All tests pass（`npm test`）
- [ ] Application builds without errors（`npm run build`）
- [ ] 使用者在 1080p 看板上能直接讀漲跌幅與週轉率
- [ ] Review with human before proceeding

## Task 4: 記住排序模式

**Description:** 把目前的排序（預設、漲幅、跌幅、量比）寫入 `localStorage`，進入頁面時還原。拖曳改順序時仍切回「預設」並寫回，避免下次開頁又被排序打散剛剛排好的位置。

**Acceptance criteria:**

- [ ] 重新整理後排序按鈕與卡片順序與離開前一致
- [ ] 拖曳後模式為「預設」，重新整理仍是「預設」加自訂順序
- [ ] 沒有存過排序的瀏覽器維持「預設」

**Verification:**

- [ ] Tests pass: `npm test`
- [ ] Build succeeds: `npm run build`
- [ ] Manual check: 選「漲幅↓」後重新整理；再拖一張卡片，確認回到「預設」

**Dependencies:** Checkpoint after Tasks 1–3

**Files likely touched:**

- `src/main.ts`

**Estimated scope:** Small: 1 file

## Risks and Mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| 6 列加上較大字級後卡片 `overflow: hidden` 裁切目標價 | High | 6 列先縮內距與次要列；主數字有下限。檢查點必須含 6 列 |
| 呼吸燈動畫改卡片背景，與漲跌幅晶片搶對比 | Med | 晶片使用實色底與明確文字色，不依賴卡片底色傳達漲跌 |
| 100 檔同時閃爍時再加晶片陰影造成掉幀 | Med | 色階用背景色與邊框，不用每張卡片額外的大範圍 blur |
| 5 列再加入高低區間與備註後裁切目標價 | High | 高低只用 4px 橫條；備註限制一行並省略。Task 7、8 的檢查含 5 列與 6 列 |
| 只看異動把釘選的研究股藏起來 | High | 篩選結果 = 釘選 ∪ 異動。釘選永遠留在畫面上 |
| 備註欄位遷移碰到既有 `stocks.db` | Med | `user_version` 從 1 升到 2，只 `ADD COLUMN note`，不改既有列 |

## Task 5: 釘選

**Description:** 每張卡片加釘選按鈕。釘選清單以順序存在 `localStorage`（`twstock-pins`）。任何排序下，釘選股票依釘選順序排在最前，其餘股票才套用目前排序或自訂順序。拖曳兩檔釘選股票會改釘選順序；拖曳未釘選股票仍改自訂順序，並切回「預設」。

**Acceptance criteria:**

- [ ] 釘選狀態在重新整理後還在
- [ ] 「漲幅↓」「跌幅↓」「量比↓」都不會把釘選股票排到後面
- [ ] 取消釘選後，該股回到未釘選區
- [ ] 釘選按鈕與移除按鈕分開，點釘選不會跳出移除確認

**Verification:**

- [ ] Tests pass: `npm test`
- [ ] Build succeeds: `npm run build`
- [ ] Manual check: 釘兩檔後切換三種排序，確認它們留在最前；重新整理後仍釘著

**Dependencies:** Checkpoint after Tasks 1–3

**Files likely touched:**

- `src/main.ts`
- `src/style.css`

**Estimated scope:** Medium: 2 files

## Task 6: 只看異動

**Description:** 頁首加「只看異動」切換。開啟後格子只留：釘選股票，或 `|changePercent| ≥ 3`，或 `volumeRatio ≥ 3`，或警示狀態為突破買價、突破賣價、週轉率異常。頁首股數改為可看出篩選結果與總檔數。搜尋先找目前畫面上的清單；找不到再搜全部，並關掉篩選、跳到該卡、用 toast 說明已顯示全部。

**Acceptance criteria:**

- [ ] 開啟篩選時，未達標且未釘選的股票不在格子裡
- [ ] 已釘選但漲跌與週轉都很小的股票仍在
- [ ] 篩選結果仍分頁；沒有任何卡片時格子顯示一句說明，而不是空白
- [ ] 重新整理後篩選開關維持上次狀態

**Verification:**

- [ ] Tests pass: `npm test`
- [ ] Build succeeds: `npm run build`
- [ ] Manual check: 開篩選後數一下留下的卡片是否符合門檻；搜尋一檔被藏起來的股票，確認篩選會關掉並跳到該卡

**Dependencies:** Task 5

**Files likely touched:**

- `src/main.ts`
- `src/style.css`
- `index.html`

**Estimated scope:** Medium: 3 files

## Checkpoint: After Tasks 5–6

- [ ] 釘選與篩選可同時使用
- [ ] 搜尋、分頁、拖曳仍可用
- [ ] 使用者看過「研究股留在最前、其餘只留異動」的畫面

## Task 7: 當日高低區間

**Description:** 在價格列與週轉列之間畫一條高低區間。左端是 `dayLow`，右端是 `dayHigh`，現價是區間上的位置。高低數字放在這條列的 `title`，卡片上不另寫一行。缺 `dayHigh` 或 `dayLow`，或高點等於低點時，不畫這條，版面高度保持一致。

**Acceptance criteria:**

- [ ] 有高低點的卡片能看出現價偏高還是偏低
- [ ] 滑過區間可看到高點與低點數字
- [ ] 5 列與 6 列都不因此裁切週轉率或目標價

**Verification:**

- [ ] Tests pass: `npm test`
- [ ] Build succeeds: `npm run build`
- [ ] Manual check: 挑一檔盤中價靠近高點、一檔靠近低點，確認位置方向正確

**Dependencies:** Checkpoint after Tasks 5–6

**Files likely touched:**

- `src/main.ts`
- `src/style.css`

**Estimated scope:** Small: 2 files

## Task 8: 一句研究備註

**Description:** `stocks` 表以 `user_version = 2` 新增 `note TEXT`。`GET` 回傳 `note`，`PUT` 接受 `note`（空字串存成 `null`，最長 80 字）。卡片名稱下方顯示一行備註，超出省略；點下去可改，失焦後寫回 API。沒有備註時顯示安靜的「備註」占位，避免每張卡片高度不一。

**Acceptance criteria:**

- [ ] 既有資料庫升級後，原有代號與目標價都在
- [ ] 寫入備註後重新整理仍顯示同一句
- [ ] 超過一行時以省略號顯示，完整句子在 `title`
- [ ] 清空備註後畫面上回到占位，資料庫該欄為 `null`

**Verification:**

- [ ] Tests pass: `npm test`
- [ ] Build succeeds: `npm run build`
- [ ] Manual check: 對一檔寫入、重新整理、清空；並確認另一檔的目標價沒有被清掉

**Dependencies:** Task 7

**Files likely touched:**

- `server/db.ts`
- `server/StocksRouter.ts`
- `src/ApiClient.ts`
- `src/main.ts`
- `src/style.css`

**Estimated scope:** Medium: 5 files

## 已對齊、不在這輪

- 預設密度：5 列，每頁 30 檔。
- 色階：漲跌 1% / 3% / 7%，週轉率 1% / 3% / 5%。
- 要做：釘選、只看異動、當日高低、研究備註、記住排序。
- 池／分組（主力、衛星）不做。一句備註不夠用時再另開一輪。

## Open Questions

沒有待拍板的產品問題。實作中若 6 列在加入高低區間與備註後仍裁切，先縮內距與目標價列，不把漲跌幅降到 15px 以下、週轉率降到 13px 以下；若還是放不下，再回來討論是否讓 6 列隱藏備註。
