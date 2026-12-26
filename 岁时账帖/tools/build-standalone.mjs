#!/usr/bin/env node
// 刷新「岁时账帖」独立页面的内嵌账本数据：
//   输入：岁时账帖/data/账本记录.csv（主数据） + 根目录 index.html（独立页面）
//   输出：写回根目录 index.html 中 id="ledger-data" 的 JSON 数据块（页面代码不变）
// 用法：node "岁时账帖/tools/build-standalone.mjs"
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const pagePath = path.join(root, "index.html");
const csvPath = path.join(root, "岁时账帖", "data", "账本记录.csv");

const EXPECTED = {
  count: 971,
  incomeCents: 18203508,
  expenseCents: 9950202,
  balanceCents: 8253306,
};

// <script id="ledger-data" type="application/json">\n{...}\n  </script>
const DATA_BLOCK = /(  <script id="ledger-data" type="application\/json">\r?\n)([\s\S]*?)(\r?\n  <\/script>)/;

function fail(message) {
  console.error("构建失败：" + message);
  process.exit(1);
}

function parseCsv(text) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field); field = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      rows.push(row); row = [];
    } else {
      field += ch;
    }
  }
  if (inQuotes) fail("CSV 中存在未闭合的引号");
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => !(r.length === 1 && r[0] === ""));
}

function toCents(value, label) {
  const text = String(value == null ? "" : value).trim();
  const m = /^([+-]?)(\d+)(?:\.(\d{1,2}))?$/.exec(text);
  if (!m) fail(`${label} 不是合法金额：${JSON.stringify(value)}`);
  const cents = Number(m[2]) * 100 + Number((m[3] || "").padEnd(2, "0"));
  return m[1] === "-" ? -cents : cents;
}

// ---------- 1. 读取并校验 CSV ----------
const csvText = fs.readFileSync(csvPath, "utf8");
const table = parseCsv(csvText);
if (table.length < 2) fail("CSV 没有数据行");
const header = table[0];
const expectedHeader = ["记录编号", "时间", "收支类型", "金额", "原始金额", "分类", "账本", "账户", "货币", "备注", "来源批次", "数据提示"];
if (header.join("|") !== expectedHeader.join("|")) fail("CSV 表头与预期不一致：" + header.join(","));
const records = table.slice(1);
for (const [index, record] of records.entries()) {
  if (record.length !== header.length) fail(`第 ${index + 2} 行有 ${record.length} 列，期望 ${header.length} 列`);
}

const rows = records.map((record) => {
  const row = {};
  header.forEach((name, i) => { row[name] = record[i]; });
  for (const key of ["金额", "原始金额"]) {
    const text = String(row[key]).trim();
    if (text === "") fail(`${row["记录编号"]} 缺少 ${key}`);
    row[key] = Number(text);
    if (!Number.isFinite(row[key])) fail(`${row["记录编号"]} 的 ${key} 不是数字`);
  }
  return row;
});

// ---------- 2. 校验数据完整性 ----------
const ids = new Set();
let incomeCents = 0, expenseCents = 0, otherCount = 0;
const timeFormats = new Set(), types = new Map(), tips = new Map();
let minDate = "9999-99-99", maxDate = "0000-00-00";
for (const row of rows) {
  const id = row["记录编号"];
  if (!id) fail("存在空记录编号");
  if (ids.has(id)) fail("记录编号重复：" + id);
  ids.add(id);
  const time = row["时间"];
  if (!/^\d{4}-\d{2}-\d{2}/.test(time)) fail(`${id} 的时间格式异常：${time}`);
  timeFormats.add(time.replace(/\d/g, "d"));
  const day = time.slice(0, 10);
  if (day < minDate) minDate = day;
  if (day > maxDate) maxDate = day;
  const cents = toCents(String(row["金额"]).trim(), `${id} 金额`);
  if (cents < 0) fail(`${id} 的金额应为绝对值`);
  const type = row["收支类型"];
  types.set(type, (types.get(type) || 0) + 1);
  tips.set(row["数据提示"] || "（空）", (tips.get(row["数据提示"] || "（空）") || 0) + 1);
  if (type === "收入") incomeCents += cents;
  else if (type === "支出") expenseCents += cents;
  else otherCount++;
}
const balanceCents = incomeCents - expenseCents;
const yuan = (cents) => (cents / 100).toFixed(2);
console.log(`记录数：${rows.length}（期望 ${EXPECTED.count}）`);
console.log(`收入合计：¥${yuan(incomeCents)}（期望 ¥${yuan(EXPECTED.incomeCents)}）`);
console.log(`支出合计：¥${yuan(expenseCents)}（期望 ¥${yuan(EXPECTED.expenseCents)}）`);
console.log(`净结余：¥${yuan(balanceCents)}（期望 ¥${yuan(EXPECTED.balanceCents)}）`);
console.log(`日期范围：${minDate} ~ ${maxDate}`);
console.log("收支类型分布：" + JSON.stringify(Object.fromEntries(types)));
console.log("日期时间格式：" + Array.from(timeFormats).join(", "));
console.log("数据提示分布：" + JSON.stringify(Object.fromEntries(tips)));
if (rows.length !== EXPECTED.count) fail("记录数与预期不一致");
if (incomeCents !== EXPECTED.incomeCents) fail("收入合计与预期不一致");
if (expenseCents !== EXPECTED.expenseCents) fail("支出合计与预期不一致");
if (balanceCents !== EXPECTED.balanceCents) fail("净结余与预期不一致");
if (otherCount) console.warn(`提示：有 ${otherCount} 笔非收入/支出的记录（页面统计不计入收支）。`);

// ---------- 3. 写回根目录 index.html 的内嵌 JSON ----------
const page = fs.readFileSync(pagePath, "utf8");
if (page.split('<script id="ledger-app">').length !== 2) fail("index.html 中应有且仅有一个 id=\"ledger-app\" 的脚本");
const dataBlocks = page.match(new RegExp(DATA_BLOCK.source, "g"));
if (!dataBlocks || dataBlocks.length !== 1) fail(`index.html 中应有且仅有一个内嵌账本数据块，实际 ${dataBlocks ? dataBlocks.length : 0} 个`);
const json = JSON.stringify(rows)
  .replace(/</g, "\\u003c")
  .replace(/\u2028/g, "\\u2028")
  .replace(/\u2029/g, "\\u2029");
if (/<\/script/i.test(json)) fail("内嵌 JSON 中出现 </script");
const nextPage = page.replace(DATA_BLOCK, (match, head, oldData, tail) => head + json + tail);
const updatedData = nextPage.match(DATA_BLOCK)[2];
if (JSON.parse(updatedData).length !== rows.length) fail("写回后的内嵌数据条数异常");
fs.writeFileSync(pagePath, nextPage, "utf8");
console.log(`已更新：${pagePath}`);
console.log(`大小：${Buffer.byteLength(nextPage, "utf8")} 字节`);
