# d2r-translation-data：字典格式說明

這個資料夾是**與平台無關的翻譯資料**（純 JSON，MIT 授權），給腳本、其他網站或專案整合使用。
倉庫總覽、安裝方式與維護流程請見[根目錄 README](../README.md)。

> 人工維護的是「原始字典」；`item/items.json` 與各平台的 `*.bundle.json` 是由 `scripts/build-bundle.mjs` 產生，**請勿手動編輯**。

---

## 檔案一覽

| 路徑 | 性質 | 說明 |
|------|------|------|
| `item/categories/*.json` | 人工維護 | 道具字典，依類別分檔（符文、符文之語、獨特、套裝、基礎裝備、咒符、特殊道具、技能、寶石、珠寶、雜物）。**資料夾內所有 `.json` 都會自動合併**，新增分類＝新增一個檔案，不需登記 |
| `item/items.json` | 自動產生 | 上述分類合併後的扁平字典 |
| `affixes/affixes.js` | 參考字典 | 單純的屬性詞綴字典，不參與打包、不會被驗證 |
| `Platform/tr_affixes.json` | 人工維護 | 屬性詞綴字典（占位符格式，見下方） |
| `Platform/tr_ui.json` | 人工維護 | Traderie 平台的介面文字 |
| `Platform/tr_changelog.json` | 人工維護 | 更新歷程；同時是**腳本版號的唯一來源** |
| `platforms.json` | 設定 | 打包設定：顯示格式、各平台的來源與輸出位置 |

---

## 字典的共通格式

所有字典都是扁平的 `{ "英文": "中文" }` 物件：

```json
{
  "Harlequin Crest": "諧角之冠",
  "Stone of Jordan": "喬丹之石"
}
```

- **資料只放中文**，不含括號英文。顯示成「中文(English)」還是純中文，由使用端依 bundle 的 `meta.display` 決定。
- 比對**不分大小寫**，所以只差大小寫的兩個鍵其中一個是多餘的。
- 同一個英文鍵不能同時出現在兩個道具分類檔。
- 道具與介面的比對是「整詞」比對（前後不能緊接英數字、`'`、`-`），且**長詞優先**；道具與介面同長度時道具優先。

### 顯示約定

| 區塊 | `meta.display` | 範例 |
|------|----------------|------|
| `items` 道具 | `zh(en)` | `諧角之冠(Harlequin Crest)` |
| `affixes` 屬性詞綴 | `zh` | `+2 所有技能` |
| `ui` 平台介面 | `zh` | `登出` |

### 介面字典（`tr_ui.json`）的特殊寫法

- 鍵可以刻意帶前後空白，用來比對「被其他元素切開的句子片段」（例如 `"buyer agreed to "`）。驗證會對此給出警告，確認是刻意的即可忽略。
- 譯文可以刻意保留英文括號（例如 `天梯組隊招募(Ladder Team Finder)`），驗證不會擋。
- 譯文可以刻意留白時，需在 `platforms.json` 的 `allowBlankUi` 列出該鍵。

---

## 屬性詞綴與占位符

詞綴的鍵用占位符表示數值，腳本會把占位符轉成正則去匹配頁面上的實際數字（含 `10-20` 這類範圍）：

```json
{
  "+{{value}} to All Skills": "+{{value}} 所有技能",
  "{{value}}% Chance to cast level {{level}} Frost Nova when you Level Up": "升級時有 {{value}}% 機率施放 {{level}} 級冰霜新星"
}
```

可用的占位符：`{{value}}`、`{{level}}`、`{{charges}}`、`{{duration}}`。

**規則：**
1. 占位符依「出現順序」對應英文裡捕獲到的數字，名稱只是標籤。因此譯文的第 *i* 個占位符必須與英文的第 *i* 個相同，**順序不能與英文不同**，否則數字會填到錯的位置。
2. 譯文的占位符可以比英文**少**（例如只取其中一個數字），但不能**多**。
3. 沒有占位符的詞綴（`X` 型）以純文字比對。
4. 詞綴長的優先比對。

以上規則在打包前都會被驗證，違反會讓 CI 失敗。

---

## bundle 格式（`*.bundle.json`）

每個平台各產生一個單檔 bundle，腳本只需一次請求：

```jsonc
{
  "schema": 1,              // 頂層欄位的版本；只加欄位不需遞增，改動既有欄位才遞增
  "hash": "b384f5ddccb2",   // items + affixes + ui + display 內容的 SHA-256 前 12 碼（不含 changelog）
  "meta": {
    "platform": "traderie",
    "license": "MIT",
    "display": { "items": "zh(en)", "affixes": "zh", "ui": "zh" },
    "counts": { "items": 1546, "affixes": 637, "ui": 676 }
  },
  "items": { },             // 道具（所有分類合併）
  "affixes": { },           // 屬性詞綴
  "ui": { },                // 該平台的介面文字
  "changelog": { }          // 該平台的更新歷程
}
```

三個字典區塊**分開存放、不攤平**。輸出是決定性的（不含時間戳），資料沒變就不會產生多餘的 commit。
`hash` 可用來判斷快取是否需要更新。

---

## 更新歷程與版號（`tr_changelog.json`）

```json
{
  "latest": "2.6.1",
  "versions": [
    { "version": "2.6.1", "title": "更新說明 v2.6.1", "content": "• 第一點\n• 第二點" }
  ]
}
```

- `versions` 最新的在最前面，且 `latest` 必須等於 `versions[0].version`。
- **這是腳本版號的唯一來源**：建置時會自動把 `latest` 寫入主體腳本的 `// @version` 與 `const VERSION`。發版只需在這裡新增一筆並更新 `latest`，不必手動改腳本。

---

## `platforms.json`

```jsonc
{
  "schema": 1,
  "license": "MIT",
  "core": {
    "items": "item/items.json",          // 合併後的輸出位置
    "itemsDir": "item/categories",       // 道具分類檔所在資料夾
    "affixes": "Platform/tr_affixes.json",
    "allowDuplicateZh": ["鉤斧"]          // 白名單：遊戲本身就用同一個譯名的道具（避免重複譯名警告）
  },
  "display": { "items": "zh(en)", "affixes": "zh", "ui": "zh" },
  "platforms": [
    {
      "id": "traderie",                  // 小寫英數與連字號，不可重複
      "ui": "Platform/tr_ui.json",
      "changelog": "Platform/tr_changelog.json",
      "allowBlankUi": ["Diablo II: Resurrected"],
      "script": "d2r-traderie-translation/D2r_traderie_translation_main.user.js",  // 選填：要同步版號的主體腳本
      "out": "d2r-traderie-translation/traderie.bundle.json"   // 必須以 .bundle.json 結尾，且檔名不可與其他平台重複
    }
  ]
}
```

### 新增一個平台

1. 在 `Platform/` 新增該平台的 UI 字典（以及選填的更新歷程）。
2. 在 `platforms.json` 的 `platforms` 加一筆，`out` 放在該平台自己的資料夾。
3. 執行 `node scripts/build-bundle.mjs`，會產生新的 bundle。CI 會把所有 `*.bundle.json` 以**檔名**平鋪部署到 GitHub Pages，所以檔名必須唯一。

> `out` 的路徑一旦有腳本在使用就是對外契約，已發布的版本會一直去抓它，不要搬動或改名。

---

## 驗證與建置

```bash
node scripts/build-bundle.mjs             # 驗證並產生所有生成檔（含同步腳本版號）
node scripts/build-bundle.mjs --validate  # 只驗證資料（PR 用，不要求生成檔是最新的）
node scripts/build-bundle.mjs --check     # 驗證，並確認生成檔都是最新的（不寫檔）
```

**錯誤（會讓 CI 失敗）**：JSON 語法、重複的鍵、空白譯文、詞綴占位符順序或數量不符、詞綴無法編譯成正則、跨分類檔重複的道具鍵、更新日誌格式、設定檔欄位錯誤。
**警告（不擋）**：大小寫重複、鍵前後空白、譯文不含中文、不同道具共用同一譯名（可用 `allowDuplicateZh` 豁免）。

需要 Node.js 18 以上，無外部依賴。
