// ============================================================
// snapshot.mjs — 由 GitHub Actions 執行（Node.js），產生 data/snapshot.json
//
// 做法：直接重複使用網頁的 api.js 的 loadSeason()，
// 並透過 configure({ onResponse }) 把每一個 API 回應記錄下來。
// 網頁在 API 連不上時，就會改讀這份快照 → 網站永遠有資料可看。
//
// 本機執行：node scripts/snapshot.mjs [賽季]
// ============================================================
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { isSeasonOver } from '../js/season.js';
import { configure, get, loadSeason, resolveDefaultSeason, loadFinalLeaders, loadDriverProfile, loadTeamProfile, loadTyreStints } from '../js/api.js';

const responses = {};
// 腳本一次要問很多次，放慢速度（一次一個、間隔 0.9 秒），避免一直被 API 限速
configure({ maxConcurrent: 1, minGapMs: 900 });
configure({ onResponse: (path, json) => { responses[path] = json; } });

// 網頁首頁預設要顯示的賽季（例如明年賽程一公布，就換成明年）
const season = Number(process.argv[2]) || (await resolveDefaultSeason()) || new Date().getFullYear();
const data = await loadSeason(season);
// 新賽季還沒開始時，首頁會放上一季的冠軍，一起存進快照
if (!data.races.some((r) => r.completed)) await loadFinalLeaders(season - 1);

const done = data.races.filter((r) => r.completed);
const leader = data.driverStandings[0];
console.log(`賽季 ${season}：共 ${data.races.length} 站，已完賽 ${done.length} 站`);
console.log(`衝刺賽週末：${data.races.filter((r) => r.hasSprint).map((r) => `R${r.round}`).join(', ') || '無'}`);
if (leader) console.log(`積分領先：${leader.Driver.givenName} ${leader.Driver.familyName} ${leader.points} 分`);
console.log(`車隊：${data.constructorStandings.map((c) => c.Constructor.constructorId).join(', ')}`);
console.log(`車手：${data.driverStandings.map((s) => s.Driver.driverId).join(', ')}`);
console.log(`記錄了 ${Object.keys(responses).length} 個 API 回應`);

configure({ onResponse: null });

// ---------- 歷屆冠軍名單 → data/champions.json ----------
// Jolpica 不能一次查「某位車手的所有年度積分」，所以由這裡一年一年查好冠軍，
// 網頁的介紹頁直接讀這份名單來計算「世界冠軍」次數。
const champions = { generatedAt: new Date().toISOString(), drivers: {}, constructors: {} };
// 已經存檔的賽季（data/history/standings.json）網頁會自己從存檔算冠軍，這裡只查還沒存檔的年份
let archived = {};
try {
  archived = JSON.parse(await readFile(new URL('../data/history/standings.json', import.meta.url), 'utf8')).drivers || {};
} catch { /* 還沒有存檔 */ }
const years = [];
// 這一季已經比完的話，冠軍也確定了
const lastDecided = isSeasonOver(data) ? season : season - 1;
for (let y = 1950; y <= lastDecided; y++) if (!archived[y]) years.push(y);
console.log(`冠軍名單：${Object.keys(archived).length} 季已存檔，需要查詢 ${years.length} 季`);
const failed = [];
async function fetchChampion(y) {
  try {
    const d = await get(`/${y}/driverstandings/?limit=1`);
    const id = d.MRData.StandingsTable.StandingsLists[0]?.DriverStandings[0]?.Driver.driverId;
    if (id) champions.drivers[y] = id;
    if (y >= 1958) {
      const c = await get(`/${y}/constructorstandings/?limit=1`);
      const cid = c.MRData.StandingsTable.StandingsLists[0]?.ConstructorStandings[0]?.Constructor.constructorId;
      if (cid) champions.constructors[y] = cid;
    }
  } catch (err) {
    failed.push(y);
    console.log(`${y} 年冠軍查詢失敗：${err.message}`);
  }
}
await Promise.all(years.map(fetchChampion));
// 被限速而失敗的年份：休息一下，再一年一年慢慢重試
const retry = failed.splice(0);
for (const y of retry) {
  await new Promise((r) => setTimeout(r, 3000));
  await fetchChampion(y);
}
if (failed.length) console.log(`仍然失敗的年份：${failed.join(', ')}`);
const nDrivers = Object.keys(champions.drivers).length;
console.log(`冠軍名單：車手 ${nDrivers} 年、車隊 ${Object.keys(champions.constructors).length} 年；` +
  `最近：${champions.drivers[lastDecided]} / ${champions.constructors[lastDecided]}`);
if (nDrivers > 0 || years.length === 0) {
  await writeFile(new URL('../data/champions.json', import.meta.url), JSON.stringify(champions));
  console.log('已寫入 data/champions.json');
}

// 健康檢查：順便測試車手 / 車隊介紹頁用到的 API（結果不寫進快照）
if (leader) {
  try {
    const dp = await loadDriverProfile(leader.Driver.driverId, season);
    console.log(`車手頁檢查 ${leader.Driver.driverId}：冠軍 ${dp.stats.titles}、分站冠軍 ${dp.stats.wins}、頒獎台 ${dp.stats.podiums}、竿位 ${dp.stats.poles}、出賽 ${dp.stats.starts}、參賽 ${dp.stats.seasons} 季、歷年表 ${dp.history.length} 列、本季 ${dp.seasonRaces.length} 站`);
    const teamId = data.constructorStandings[0].Constructor.constructorId;
    const tp = await loadTeamProfile(teamId, season);
    console.log(`車隊頁檢查 ${teamId}：車隊冠軍 ${tp.stats.titles}、分站冠軍 ${tp.stats.wins}、竿位 ${tp.stats.poles}、參賽 ${tp.stats.races} 站、${tp.stats.seasons} 季、歷年表 ${tp.history.length} 列、車手 ${tp.drivers.map((d) => d.driverId).join('/')}、本季 ${tp.seasonRaces.length} 站`);
  } catch (err) {
    console.log('介紹頁 API 檢查失敗：', err.message);
  }
}

// 健康檢查：輪胎策略（OpenF1）—— 用最近一站比完的比賽，確認能配對到賽事、車號對得上
const lastDone = [...data.races].reverse().find((r) => r.completed);
if (lastDone) {
  try {
    const tyres = await loadTyreStints(season, lastDone);
    if (!tyres) {
      console.log(`輪胎檢查 R${lastDone.round}：OpenF1 找不到這場比賽`);
    } else {
      const numbers = new Set(lastDone.results.map((r) => String(r.number)));
      const matched = new Set(tyres.stints.map((s) => String(s.driver_number)).filter((n) => numbers.has(n)));
      const compounds = [...new Set(tyres.stints.map((s) => s.compound))].join('/');
      console.log(`輪胎檢查 R${lastDone.round}：session ${tyres.sessionKey}、${tyres.stints.length} 段 stint、` +
        `配對到 ${matched.size}/${numbers.size} 位車手、配方 ${compounds}`);
      console.log('  第一筆 stint：', JSON.stringify(tyres.stints[0]));
    }
  } catch (err) {
    console.log('輪胎檢查失敗：', err.message);
  }
}

if (Object.keys(responses).length === 0) {
  console.error('沒有抓到任何資料，不寫入快照');
  process.exit(1);
}

await mkdir(new URL('../data/', import.meta.url), { recursive: true });
await writeFile(
  new URL('../data/snapshot.json', import.meta.url),
  JSON.stringify({ generatedAt: new Date().toISOString(), season, responses }),
);
console.log('已寫入 data/snapshot.json');
