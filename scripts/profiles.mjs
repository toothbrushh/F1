// ============================================================
// profiles.mjs — 由 GitHub Actions 執行，產生 data/profiles.json
// 內容：每位車手、每支車隊的生涯統計（出賽、勝場、頒獎台、竿位、參賽年份）
// 來源：data/history/ 的歷年存檔 + data/snapshot.json 的本季資料，完全不問 API。
// 所以要排在 history.mjs 和 snapshot.mjs 之後執行。
//
// 本機執行：node scripts/profiles.mjs
// ============================================================
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { addSeason, emptyIndex } from '../js/career.js';
import { configure, loadSeasonFromArchive, loadSeasonFromSnapshot } from '../js/api.js';

const root = new URL('../', import.meta.url);
// api.js 用 fetch 讀本站檔案；在 Node 裡改成讀硬碟
globalThis.fetch = async (url) => {
  try {
    const text = await readFile(new URL(String(url), root), 'utf8');
    return { ok: true, status: 200, json: async () => JSON.parse(text) };
  } catch {
    return { ok: false, status: 404, json: async () => null };
  }
};
configure({ provisionalResults: false });

const years = (await readdir(new URL('data/history/', root)))
  .map((f) => Number(/^(\d{4})\.json$/.exec(f)?.[1])).filter(Boolean).sort((a, b) => a - b);

const index = emptyIndex();
const covered = [];
for (const y of years) {
  const data = await loadSeasonFromArchive(y);
  if (!data) throw new Error(`讀不到 ${y} 年的存檔`);
  addSeason(index, data);
  covered.push(y);
}
const snap = JSON.parse(await readFile(new URL('data/snapshot.json', root), 'utf8').catch(() => 'null'));
if (snap && !covered.includes(snap.season)) {
  const data = await loadSeasonFromSnapshot(snap.season);
  if (data) {
    addSeason(index, data);
    covered.push(snap.season);
  }
}
// 年份中間有缺（例如剛跨年、上一季還沒存檔）就不能當成完整的生涯統計
const complete = covered.every((y, i) => y === 1950 + i);
await writeFile(new URL('data/profiles.json', root), JSON.stringify({ through: covered.at(-1), complete, ...index }));
console.log(`已寫入 data/profiles.json：${covered[0]}–${covered.at(-1)}${complete ? '' : '（有缺年份）'}，`
  + `${Object.keys(index.drivers).length} 位車手、${Object.keys(index.constructors).length} 支車隊`);
