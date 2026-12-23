// ============================================================
// check-season.mjs — 用真實的歷史賽季檢查 js/season.js 算得對不對
// 本機執行：node scripts/check-season.mjs（不連網，只讀 data/history/）
// ============================================================
import { readFile } from 'node:fs/promises';
import { configure, loadSeason } from '../js/api.js';
import { clinchRound, isSeasonOver, seasonReview, teammateDuels, titlePicture } from '../js/season.js';

// api.js 用 fetch 讀存檔；在 Node 裡改成讀硬碟
const root = new URL('../', import.meta.url);
globalThis.fetch = async (url) => {
  try {
    const text = await readFile(new URL(String(url), root), 'utf8');
    return { ok: true, status: 200, json: async () => JSON.parse(text) };
  } catch {
    return { ok: false, status: 404, json: async () => null };
  }
};
configure({ provisionalResults: false });

// 歷史上車手冠軍確定的那一站
const CLINCHED = {
  2011: ['vettel', 'Japanese'], 2012: ['vettel', 'Brazilian'], 2013: ['vettel', 'Indian'],
  2014: ['hamilton', 'Abu Dhabi'], 2015: ['hamilton', 'United States'], 2016: ['rosberg', 'Abu Dhabi'],
  2017: ['hamilton', 'Mexican'], 2018: ['hamilton', 'Mexican'], 2019: ['hamilton', 'United States'],
  2020: ['hamilton', 'Turkish'], 2021: ['max_verstappen', 'Abu Dhabi'], 2022: ['max_verstappen', 'Japanese'],
  2023: ['max_verstappen', 'Qatar'], 2024: ['max_verstappen', 'Las Vegas'], 2025: ['norris', 'Abu Dhabi'],
};
let bad = 0;
const check = (label, ok, extra = '') => { if (!ok) bad++; console.log(`${ok ? '✓' : '✗'} ${label}${extra ? ` — ${extra}` : ''}`); };

for (const [year, [id, name]] of Object.entries(CLINCHED)) {
  const c = clinchRound(await loadSeason(Number(year)));
  check(`${year} 封王站`, c?.id === id && c.race.name.startsWith(name), `${c?.id} @ ${c?.race.name}`);
}

const d = await loadSeason(2025);
check('2025 已結束', isSeasonOver(d) && titlePicture(d) === null);
const review = seasonReview(d);
for (const s of d.driverStandings) {
  const mine = review.winners.find((w) => w.entity.driverId === s.Driver.driverId)?.n || 0;
  if (mine !== Number(s.wins)) check(`2025 ${s.Driver.driverId} 勝場`, false, `${mine} vs ${s.wins}`);
}
const duel = teammateDuels(d).find((p) => p.team.constructorId === 'mclaren');
const official = Object.fromEntries(d.driverStandings.map((s) => [s.Driver.driverId, Number(s.points)]));
check('2025 McLaren 隊友積分', duel.drivers.every((x, i) => duel.points[i] === official[x.driverId]),
  `${duel.drivers.map((x) => x.familyName)} 積分 ${duel.points}、排位 ${duel.quali}、正賽 ${duel.race}`);

// 把 2025 倒回某一站，檢查爭冠試算
const rewind = (n) => ({ ...d, races: d.races.map((r) => (r.round <= n ? r : { ...r, completed: false, results: [], sprint: [], qualifying: [] })) });
for (const n of [1, 12, 20, 22, 23]) {
  const p = titlePicture(rewind(n));
  console.log(`  2025 R${n} 後：剩 ${p.raceCount} 正賽 ${p.sprintCount} 衝刺、最多 ${p.left} 分；有機會 ${p.contenders.length} 人；` +
    `下一站封王條件 ${p.next ? `領先 > ${p.next.lead}（現在 ${p.next.currentLead}）` : '不可能'}`);
}
const p23 = titlePicture(rewind(23));
check('2025 收官戰前三人爭冠', p23.contenders.map((x) => x.id).join() === 'norris,max_verstappen,piastri');
process.exit(bad ? 1 : 0);
