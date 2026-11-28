#!/usr/bin/env node
/**
 * 依 d2r-translation-data/platforms.json 為每個平台產生「單一檔案字典」，並在打包前驗證資料品質。
 *
 *   node scripts/build-bundle.mjs             驗證並產生所有平台的 *.bundle.json、item/items.json，並同步腳本版號
 *   node scripts/build-bundle.mjs --validate  只驗證資料（PR 使用：不要求生成檔是最新的，貢獻者不必先在本機建置）
 *   node scripts/build-bundle.mjs --check     驗證 + 確認所有生成檔都是最新的（不寫檔；維護者本機或 main 上的檢查）
 *
 * 來源（人類編輯這些，路徑為既有契約，請勿搬動或改名）：
 *   通用層：item/categories/ 底下所有 *.json（自動掃描、合併成 item/items.json，新增分類不需登記）
 *           · Platform/tr_affixes.json                         （與平台無關的遊戲文字）
 *   平台層：各平台自己的 UI 字典與更新日誌（見 platforms.json）
 * 產物（機器產生，請勿手動編輯）：
 *   item/items.json（所有分類合併後的扁平字典）
 *   各平台主體腳本的 @version 與 const VERSION（唯一來源 = 該平台 changelog 的 latest，發版只需改 changelog）
 *   platforms.json 中每個平台的 `out`，內容 = 通用層 + 該平台的 UI + changelog，分區存放
 *
 * 輸出是決定性的（不含時間戳），資料沒變就不會產生多餘的 commit。只用 Node 內建模組，Node >= 18。
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(REPO, 'd2r-translation-data');
const SCHEMA = 1;                       // bundle 頂層欄位（items/affixes/ui/changelog）的版本；只加欄位不需遞增
const VALIDATE_ONLY = process.argv.includes('--validate');   // 只驗證資料，不比對、不寫入生成檔
const CHECK_ONLY = process.argv.includes('--check') || VALIDATE_ONLY;
const DISPLAY_FORMATS = new Set(['zh', 'zh(en)']);

const errors = [], warnings = [];
let scope = '';
const err  = (m) => errors.push(`${scope}${m}`);
const warn = (m) => warnings.push(`${scope}${m}`);

// 詞綴占位符：依「出現順序」對應腳本捕獲到的數字（名稱只是標籤），所以譯文的順序必須與英文一致
const PLACEHOLDER = /\{\{(?:value|level|charges|duration)\}\}/g;

/** JSON.parse 遇到重複鍵會「靜默採用最後一個」，所以對扁平 {key: "value"} 檔案另外掃一次 */
function findDuplicateKeys(text) {
  const seen = new Set(), dups = [];
  const re = /"((?:[^"\\]|\\.)*)"\s*:\s*"(?:[^"\\]|\\.)*"/g;
  let m;
  while ((m = re.exec(text))) {
    const key = JSON.parse(`"${m[1]}"`);
    if (seen.has(key)) dups.push(key); else seen.add(key);
  }
  return dups;
}

function loadFlat(name, rel) {
  const path = join(DATA, rel);
  if (!existsSync(path)) { err(`${name}: 找不到檔案 ${rel}`); return {}; }
  const text = readFileSync(path, 'utf8');
  let obj;
  try { obj = JSON.parse(text); } catch (e) { err(`${name}: JSON 語法錯誤 — ${e.message}`); return {}; }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) { err(`${name}: 必須是 {英文: 中文} 物件`); return {}; }
  for (const k of findDuplicateKeys(text)) err(`${name}: 重複的鍵 "${k}"（後者會靜默覆蓋前者）`);
  return obj;
}

function validateFlat(name, obj, { affix = false, allowBlank = [] } = {}) {
  const lower = new Map();
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v !== 'string') { err(`${name}: "${k}" 的值不是字串`); continue; }
    if (!k.trim()) err(`${name}: 出現空白的鍵`);
    if (!v.trim() && !allowBlank.includes(k)) err(`${name}: "${k}" 的譯文是空的`);
    if (k !== k.trim()) warn(`${name}: 鍵 "${k}" 前後有空白（若是刻意的片段比對可忽略）`);
    if (v.trim() && !/[\u4e00-\u9fff]/.test(v) && k.trim().toLowerCase() !== v.trim().toLowerCase())
      warn(`${name}: "${k}" 的譯文不含中文："${v}"`);
    const lk = k.toLowerCase();
    if (lower.has(lk) && lower.get(lk) !== k) warn(`${name}: "${k}" 與 "${lower.get(lk)}" 只差大小寫（比對不分大小寫，其一多餘）`);
    else lower.set(lk, k);
    if (affix) {
      const en = k.match(PLACEHOLDER) || [], zh = v.match(PLACEHOLDER) || [];
      // 位置對應：譯文第 i 個占位符對應英文第 i 個；譯文可以少（例如 "(X/X Charges)" 只取一次），但不能多、不能換順序
      if (zh.length > en.length) err(`${name}: "${k}" 的譯文占位符比英文多`);
      else zh.forEach((p, i) => { if (p !== en[i]) err(`${name}: "${k}" 第 ${i + 1} 個占位符應為 ${en[i]}，譯文是 ${p}（順序必須與英文一致，否則數字會填錯位置）`); });
      try {
        const esc = k.split(PLACEHOLDER).map(x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('([\\d.,+\\-]+)');
        new RegExp(esc, 'gi');
      } catch (e) { err(`${name}: "${k}" 無法編譯成正則 — ${e.message}`); }
    }
  }
}

function checkItemCollisions(items, allowZh = []) {
  const byZh = new Map();
  for (const [en, zh] of Object.entries(items)) {
    const c = zh.replace(/\(.*?\)/g, '').trim();
    if (!byZh.has(c)) byZh.set(c, []);
    byZh.get(c).push(en);
  }
  for (const [zh, ens] of byZh) if (ens.length > 1 && !allowZh.includes(zh)) warn(`items: 「${zh}」同時對應多個道具：${ens.join(' / ')}（搜尋會全部列出，但顯示上無法區分）`);
}

function validateChangelog(cl) {
  if (!cl || !Array.isArray(cl.versions) || !cl.versions.length) return err('changelog: 缺少 versions 陣列');
  if (cl.latest !== cl.versions[0].version) err(`changelog: latest(${cl.latest}) 必須等於 versions[0].version(${cl.versions[0].version})`);
  const seen = new Set();
  for (const v of cl.versions) {
    if (!v.version || !v.title || !v.content) err(`changelog: 版本項目缺少 version/title/content：${JSON.stringify(v).slice(0, 60)}`);
    if (seen.has(v.version)) err(`changelog: 版本號重複 ${v.version}`);
    seen.add(v.version);
  }
}

// ── 讀取設定 ──────────────────────────────────────────────────────────────
let manifest;
try { manifest = JSON.parse(readFileSync(join(DATA, 'platforms.json'), 'utf8')); }
catch (e) { console.error('❌ 無法讀取 d2r-translation-data/platforms.json：' + e.message); process.exit(1); }

const display = manifest.display || {};
for (const k of ['items', 'affixes', 'ui']) if (!DISPLAY_FORMATS.has(display[k])) err(`platforms.json: display.${k} 必須是 ${[...DISPLAY_FORMATS].join(' 或 ')}`);
if (!Array.isArray(manifest.platforms) || !manifest.platforms.length) err('platforms.json: 缺少 platforms 陣列');

// ── 通用層（只驗證一次）──────────────────────────────────────────────────
scope = '[core] ';
// items：core.itemsDir 底下「所有」*.json（含子資料夾）依檔名排序後合併（人類只編輯這些分類檔，新增分類＝新增檔案，不需登記）
const items = {};
const itemOwner = new Map();      // 英文鍵 → 來源分類，用來抓跨檔重複
const itemLower = new Map();      // 小寫鍵 → 原鍵，用來警告跨檔只差大小寫
const itemsOutRel = manifest.core?.items || '';
const itemsDirRel = manifest.core?.itemsDir || '';
if (!itemsOutRel) err('platforms.json: core.items（合併後輸出路徑）未設定');
if (!itemsDirRel) err('platforms.json: core.itemsDir（分類檔資料夾）未設定');

/** 遞迴列出資料夾內所有 .json（相對於 baseDir 的路徑，統一用 / ，依小寫檔名排序以確保各平台輸出一致） */
function listJson(baseDir, sub = '') {
  const dir = join(baseDir, sub);
  if (!existsSync(dir)) return [];
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const rel = sub ? `${sub}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...listJson(baseDir, rel));
    else if (e.isFile() && /\.json$/i.test(e.name)) out.push(rel);
  }
  return out.sort((x, y) => { const a = x.toLowerCase(), b = y.toLowerCase(); return a < b ? -1 : a > b ? 1 : 0; });
}

const itemFiles = itemsDirRel ? listJson(join(DATA, itemsDirRel)) : [];
if (itemsDirRel && !itemFiles.length) err(`items: 在 ${itemsDirRel} 底下找不到任何 .json 分類檔`);
for (const f of itemFiles) {
  const id = f.replace(/\.json$/i, '');
  const part = loadFlat(`items/${id}`, `${itemsDirRel}/${f}`);
  validateFlat(`items/${id}`, part);
  for (const [k, v] of Object.entries(part)) {
    if (itemOwner.has(k)) { err(`items: \"${k}\" 同時出現在分類 ${itemOwner.get(k)} 與 ${id}（請只保留一處）`); continue; }
    itemOwner.set(k, id);
    const lk = k.toLowerCase();
    if (itemLower.has(lk)) warn(`items: \"${k}\"（${id}）與 \"${itemLower.get(lk)}\"（${itemOwner.get(itemLower.get(lk))}）只差大小寫`);
    else itemLower.set(lk, k);
    items[k] = v;
  }
}
const affixes = loadFlat('affixes', manifest.core?.affixes || '');
validateFlat('affixes', affixes, { affix: true });
checkItemCollisions(items, manifest.core?.allowDuplicateZh || []);   // 白名單：遊戲本身就用同一個譯名的道具（見 platforms.json）

// ── 各平台 ────────────────────────────────────────────────────────────────
const jobs = [];
const seenIds = new Set(), seenOut = new Set(), seenBase = new Set();
for (const p of manifest.platforms || []) {
  scope = `[${p.id || '?'}] `;
  if (!p.id || !/^[a-z0-9-]+$/.test(p.id)) { err('platform.id 必須是小寫英數與連字號'); continue; }
  if (seenIds.has(p.id)) { err('platform.id 重複'); continue; } seenIds.add(p.id);
  const out = resolve(REPO, p.out || '');
  const rel = relative(REPO, out);
  if (!p.out || rel.startsWith('..') || isAbsolute(rel) || !/\.bundle\.json$/.test(out)) { err(`out 必須在倉庫內且檔名以 .bundle.json 結尾（CI 靠這個樣式 commit）：${p.out}`); continue; }
  if (seenOut.has(out)) { err('out 與其他平台重複'); continue; } seenOut.add(out);
  const base = out.split(/[\\/]/).pop();
  if (seenBase.has(base)) { err(`out 檔名 ${base} 與其他平台重複（GitHub Pages 以檔名平鋪發布，檔名必須唯一）`); continue; } seenBase.add(base);

  const ui = loadFlat('ui', p.ui || '');
  validateFlat('ui', ui, { allowBlank: p.allowBlankUi || [] });
  let changelog = null;
  if (p.changelog) {
    try { changelog = JSON.parse(readFileSync(join(DATA, p.changelog), 'utf8')); validateChangelog(changelog); }
    catch (e) { err(`changelog: ${e.message}`); }
  }
  let script = null;
  if (p.script) {
    const sp = resolve(REPO, p.script);
    const srel = relative(REPO, sp);
    if (srel.startsWith('..') || isAbsolute(srel) || !existsSync(sp)) err(`script 必須是倉庫內存在的檔案：${p.script}`);
    else if (!changelog) err('設定了 script 就必須同時設定 changelog（版號以 changelog.latest 為準）');
    else script = sp;
  }
  jobs.push({ p, out, ui, changelog, script });
}

scope = '';
for (const w of warnings) console.warn('⚠️  ' + w);
if (errors.length) {
  for (const e of errors) console.error('❌ ' + e);
  console.error(`\n驗證失敗：${errors.length} 個錯誤、${warnings.length} 個警告`);
  process.exit(1);
}

// ── 產生合併後的 item/items.json（機器產生，請勿手動編輯）─────────────────
let stale = 0;
// --validate 不要求生成檔是最新的（由 main 上的 CI 重新產生），所以只在 --check 時才算「過期」
const markStale = (msg) => { if (VALIDATE_ONLY) return; stale++; console.error(msg); };
{
  const out = join(DATA, itemsOutRel);
  const output = JSON.stringify(items, null, 2) + '\n';
  const rel = relative(REPO, out).replace(/\\/g, '/');
  const current = existsSync(out) ? readFileSync(out, 'utf8') : null;
  if (current === output) console.log(`✅ [items] ${rel} 為最新（${Object.keys(items).length} 筆）`);
  else if (CHECK_ONLY) markStale(`❌ [items] ${rel} 不是最新的，請執行：node scripts/build-bundle.mjs`);
  else { mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, output); console.log(`✅ [items] 已產生 ${rel}（${Object.keys(items).length} 筆）`); }
}

// ── 同步主體腳本版號（唯一來源 = changelog.latest）─────────────────────────
// 只改 `// @version` 與 `const VERSION = '…'` 兩處；找不到任何一處就報錯，避免靜默失去同步
function syncScriptVersion(file, version) {
  const text = readFileSync(file, 'utf8');
  const reMeta = /^(\/\/\s*@version\s+)\S+/m, reConst = /^(\s*const VERSION\s*=\s*')[^']*(';)/m;
  if (!reMeta.test(text) || !reConst.test(text)) return { error: '找不到 // @version 或 const VERSION' };
  const next = text.replace(reMeta, `$1${version}`).replace(reConst, `$1${version}$2`);
  return { text, next };
}
for (const { p, script, changelog } of jobs) {
  if (!script) continue;
  scope = `[${p.id}] `;
  const r = syncScriptVersion(script, changelog.latest);
  const rel = relative(REPO, script).replace(/\\/g, '/');
  if (r.error) { err(`${rel}: ${r.error}`); continue; }
  if (r.text === r.next) console.log(`✅ [${p.id}] ${rel} 版號 ${changelog.latest} 已同步`);
  else if (CHECK_ONLY) markStale(`❌ [${p.id}] ${rel} 的版號與 changelog.latest（${changelog.latest}）不一致，請執行：node scripts/build-bundle.mjs`);
  else { writeFileSync(script, r.next); console.log(`✅ [${p.id}] 已把 ${rel} 的版號同步為 ${changelog.latest}`); }
}
scope = '';
if (errors.length) { for (const e of errors) console.error('❌ ' + e); process.exit(1); }

// ── 打包 ──────────────────────────────────────────────────────────────────
// hash 只由「字典內容與顯示設定」決定（不含 changelog），腳本與其他消費者可據此判斷快取是否需要更新
for (const { p, out, ui, changelog } of jobs) {
  const hash = createHash('sha256').update(JSON.stringify({ items, affixes, ui, display })).digest('hex').slice(0, 12);
  const bundle = {
    schema: SCHEMA,
    hash,
    meta: {
      platform: p.id,
      license: manifest.license || null,
      display,                                   // items 顯示「中文(English)」；affixes / ui 純中文。資料本身保持乾淨，格式由消費者決定
      counts: { items: Object.keys(items).length, affixes: Object.keys(affixes).length, ui: Object.keys(ui).length },
    },
    items, affixes, ui, changelog,
  };
  const output = JSON.stringify(bundle) + '\n';
  const rel = relative(REPO, out).replace(/\\/g, '/');
  const current = existsSync(out) ? readFileSync(out, 'utf8') : null;
  const kb = (Buffer.byteLength(output) / 1024).toFixed(1);

  if (current === output) console.log(`✅ [${p.id}] ${rel} 為最新（${kb} KB · hash ${hash}）`);
  else if (CHECK_ONLY) markStale(`❌ [${p.id}] ${rel} 不是最新的，請執行：node scripts/build-bundle.mjs`);
  else { mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, output); console.log(`✅ [${p.id}] 已產生 ${rel}（${kb} KB · hash ${hash}）`); }
}
console.log(`   items ${Object.keys(items).length} · affixes ${Object.keys(affixes).length} · 警告 ${warnings.length}${VALIDATE_ONLY ? '（僅驗證模式，未比對生成檔）' : ''}`);
if (stale) process.exit(1);
