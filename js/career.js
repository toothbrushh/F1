// ============================================================
// career.js — 從整季成績累計「生涯統計」（純計算，不抓資料）
// scripts/profiles.mjs 用它把 1950 年至今的存檔算成 data/profiles.json，
// 車手 / 車隊介紹頁就不必每次都向 API 問十幾次。
// ============================================================

const KINDS = {
  drivers: { key: 'Driver', id: 'driverId' },
  constructors: { key: 'Constructor', id: 'constructorId' },
};

/**
 * 把一季加進累計表
 * @param {{drivers: object, constructors: object}} index
 * @param {{season: number, races: Array}} data  loadSeason() 的結果
 */
export function addSeason(index, data) {
  for (const [kind, { key, id }] of Object.entries(KINDS)) {
    const entry = (row) => {
      const rowId = row[key][id];
      if (!index[kind][rowId]) {
        index[kind][rowId] = { info: row[key], starts: 0, races: 0, wins: 0, podiums: 0, poles: 0, seasons: [] };
      }
      const e = index[kind][rowId];
      e.info = row[key]; // 用最近一季的資料（例如換了車號）
      return e;
    };
    for (const race of data.races) {
      const raced = new Set();
      for (const r of race.results) {
        const e = entry(r);
        e.starts++;
        raced.add(e);
        if (r.position === '1') e.wins++;
        if (['1', '2', '3'].includes(r.position)) e.podiums++;
        if (e.seasons.at(-1) !== data.season) e.seasons.push(data.season);
      }
      for (const e of raced) e.races++;
      for (const q of race.qualifying) if (q.position === '1') entry(q).poles++;
    }
  }
  return index;
}

export const emptyIndex = () => ({ drivers: {}, constructors: {} });
