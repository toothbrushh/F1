// ============================================================
// season.js — 從整季成績「算出來」的東西（不抓資料、也不碰畫面）
//   isSeasonOver()   這一季比完了嗎
//   seasonReview()   賽季回顧：最多勝、最多竿位、最接近的一場…
//   titlePicture()   爭冠試算：還剩幾分、誰還有機會、下一站能不能封王
//   clinchRound()    冠軍是在哪一站確定的
//   teammateDuels()  隊友對決
//   lapsBehind()     落後冠軍幾圈
// 都是「給資料、回傳結果」的純函式，所以很好測試：node scripts/check-season.mjs
// ============================================================

const isClassified = (r) => /^\d+$/.test(r?.positionText || '');

/** 每一站都有成績了 → 賽季結束。（取消的比賽 API 會直接從賽程拿掉） */
export function isSeasonOver(data) {
  return data.races.length > 0 && data.races.every((r) => r.completed && !r.provisional);
}

/** 完賽但被套圈的車手落後幾圈；同圈或沒有圈數資料時回傳 0 */
export function lapsBehind(row, winner) {
  const diff = Number(winner?.laps) - Number(row?.laps);
  return Number.isFinite(diff) && diff > 0 ? diff : 0;
}

// ---------- 積分累計 ----------
const KINDS = {
  driver: { key: (r) => r.Driver.driverId, entity: (r) => r.Driver },
  team: { key: (r) => r.Constructor.constructorId, entity: (r) => r.Constructor },
};

/** 把一場（正賽或衝刺賽）的積分加進 table：id → { id, entity, points, wins, team } */
function addPoints(table, rows, kind, isRace) {
  const { key, entity } = KINDS[kind];
  for (const r of rows) {
    const id = key(r);
    if (!table.has(id)) table.set(id, { id, entity: entity(r), points: 0, wins: 0 });
    const row = table.get(id);
    row.points += Number(r.points || 0);
    row.team = r.Constructor;
    if (isRace && r.position === '1') row.wins++;
  }
}
const ranked = (table) => [...table.values()].sort((a, b) => b.points - a.points || b.wins - a.wins);

// ---------- 積分制度：一站最多可以拿幾分 ----------
/** 2010 年起才試算（25-18-15 制）；更早的年代只取最佳幾站成績，算法完全不同 */
export const TITLE_MATH_FROM = 2010;

function maxPoints(season, kind, isSprint, isFinale) {
  if (isSprint) {
    if (season === 2021) return kind === 'driver' ? 3 : 5;
    return kind === 'driver' ? 8 : 15;
  }
  const fastestLap = season >= 2019 && season <= 2024 ? 1 : 0;
  const base = (kind === 'driver' ? 25 : 43) + fastestLap;
  return season === 2014 && isFinale ? base * 2 : base; // 2014 收官戰雙倍積分
}

/** 還沒比的正賽、衝刺賽各幾場，總共最多還能拿幾分 */
function remaining(data, kind, races) {
  const finale = data.races[data.races.length - 1];
  let points = 0;
  let raceCount = 0;
  let sprintCount = 0;
  for (const race of races) {
    if (!race.completed) {
      points += maxPoints(data.season, kind, false, race === finale);
      raceCount++;
    }
    if (race.hasSprint && !race.sprint.length) {
      points += maxPoints(data.season, kind, true);
      sprintCount++;
    }
  }
  return { points, raceCount, sprintCount };
}

/**
 * 冠軍在哪一站確定？一站一站往後加，第一次出現
 * 「領先第二名的分數 > 之後全部拿滿的分數」就是那一站。
 */
export function clinchRound(data, kind = 'driver') {
  if (data.season < TITLE_MATH_FROM) return null;
  const table = new Map();
  for (let i = 0; i < data.races.length; i++) {
    const race = data.races[i];
    if (!race.completed) return null;
    addPoints(table, race.sprint, kind, false);
    addPoints(table, race.results, kind, true);
    const later = data.races.slice(i + 1).map((r) => ({ ...r, completed: false, sprint: [] }));
    const left = remaining({ ...data, races: [...data.races.slice(0, i + 1), ...later] }, kind, later).points;
    const [a, b] = ranked(table);
    if (a && a.points - (b?.points ?? 0) > left) return { race, id: a.id };
  }
  // 最後一站比完同分 → 比勝場數，冠軍還是在收官戰決定
  return { race: data.races[data.races.length - 1], id: ranked(table)[0]?.id };
}

/**
 * 爭冠試算
 * @returns {null | { left, raceCount, sprintCount, contenders, out, leader, clinched, next }}
 *   contenders：數學上還有機會的人；next：下一站就封王的條件（不可能時是 null）
 */
export function titlePicture(data, kind = 'driver') {
  if (data.season < TITLE_MATH_FROM || !data.races.some((r) => r.completed)) return null;
  const table = new Map();
  for (const race of data.races) {
    addPoints(table, race.sprint, kind, false);
    addPoints(table, race.results, kind, true);
  }
  const rows = ranked(table);
  const [leader, second] = rows;
  const all = remaining(data, kind, data.races);
  if (!leader || !all.points) return null;

  const contenders = rows.filter((r) => r.points + all.points >= leader.points)
    .map((r) => ({ ...r, gap: leader.points - r.points }));
  const clinched = contenders.length === 1;

  // 下一站比完後，要領先第二名超過「再之後全部的分數」才算封王
  let next = null;
  const upcoming = data.races.find((r) => !r.completed);
  if (!clinched && upcoming && second) {
    const weekend = remaining(data, kind, [upcoming]).points;
    const after = all.points - weekend;
    const lead = leader.points - second.points;
    if (lead + weekend > after) next = { race: upcoming, lead: after, currentLead: lead };
  }
  return {
    left: all.points, raceCount: all.raceCount, sprintCount: all.sprintCount,
    leader, contenders, out: rows.length - contenders.length, clinched, next,
  };
}

// ---------- 賽季回顧 ----------
/** 找出數量最多的人；同數量的都列出來 */
function most(counter) {
  const max = Math.max(0, ...[...counter.values()].map((x) => x.n));
  return max ? { n: max, who: [...counter.values()].filter((x) => x.n === max).map((x) => x.entity) } : null;
}
function count(counter, driver) {
  const cur = counter.get(driver.driverId) || { n: 0, entity: driver };
  cur.n++;
  counter.set(driver.driverId, cur);
}
/** "+1.672" → 1.672、"+1:02.3" → 62.3 */
function gapSeconds(time) {
  const m = /^\+?(?:(\d+):)?(\d+(?:\.\d+)?)/.exec(String(time || ''));
  return m ? Number(m[1] || 0) * 60 + Number(m[2]) : null;
}

export function seasonReview(data) {
  const wins = new Map();
  const poles = new Map();
  const podiums = new Map();
  let closest = null;
  let climb = null;
  for (const race of data.races) {
    const pole = race.qualifying.find((q) => q.position === '1');
    if (pole) count(poles, pole.Driver);
    for (const r of race.results) {
      if (!isClassified(r)) continue;
      const pos = Number(r.position);
      const grid = Number(r.grid);
      if (pos === 1) count(wins, r.Driver);
      if (pos <= 3) count(podiums, r.Driver);
      if (grid > 0 && grid - pos > (climb?.n ?? 0)) climb = { n: grid - pos, grid, pos, driver: r.Driver, race };
    }
    const [first, second] = race.results;
    if (first && second && !lapsBehind(second, first)) {
      const gap = gapSeconds(second.Time?.time);
      if (gap != null && (!closest || gap < closest.gap)) closest = { gap, driver: first.Driver, second: second.Driver, race };
    }
  }
  return {
    wins: most(wins), poles: most(poles), podiums: most(podiums),
    winners: [...wins.values()].sort((a, b) => b.n - a.n), closest, climb,
    clinch: clinchRound(data),
  };
}

// ---------- 隊友對決 ----------
const MIN_SHARED = 3; // 至少一起出賽 3 站才列出來

/**
 * 每隊的隊友兩兩比較，只算「兩人都替這隊出賽」的那幾站：
 *   排位：兩人都有排位名次的場次，誰在前面
 *   正賽：兩人都完賽的場次，誰在前面（一方退賽就不算，比較公平）
 *   積分：這幾站的正賽 + 衝刺賽得分
 */
export function teammateDuels(data) {
  const pairs = new Map();
  const rowsOf = (list, team) => new Map(list.filter((r) => r.Constructor.constructorId === team)
    .map((r) => [r.Driver.driverId, r]));

  for (const race of data.races) {
    const teams = new Map();
    for (const r of race.results) {
      const id = r.Constructor.constructorId;
      if (!teams.has(id)) teams.set(id, []);
      teams.get(id).push(r);
    }
    for (const [teamId, rows] of teams) {
      const quali = rowsOf(race.qualifying, teamId);
      const sprint = rowsOf(race.sprint, teamId);
      for (let i = 0; i < rows.length; i++) {
        for (let j = i + 1; j < rows.length; j++) {
          const [x, y] = [rows[i], rows[j]].sort((p, q) => (p.Driver.driverId < q.Driver.driverId ? -1 : 1));
          const key = `${teamId}|${x.Driver.driverId}|${y.Driver.driverId}`;
          if (!pairs.has(key)) {
            pairs.set(key, {
              team: x.Constructor, drivers: [x.Driver, y.Driver], shared: 0,
              quali: [0, 0], race: [0, 0], points: [0, 0], podiums: [0, 0],
            });
          }
          const p = pairs.get(key);
          p.shared++;
          const [qx, qy] = [quali.get(x.Driver.driverId), quali.get(y.Driver.driverId)];
          if (qx && qy) p.quali[Number(qx.position) < Number(qy.position) ? 0 : 1]++;
          if (isClassified(x) && isClassified(y)) p.race[Number(x.position) < Number(y.position) ? 0 : 1]++;
          [x, y].forEach((r, k) => {
            p.points[k] += Number(r.points || 0) + Number(sprint.get(r.Driver.driverId)?.points || 0);
            if (isClassified(r) && Number(r.position) <= 3) p.podiums[k]++;
          });
        }
      }
    }
  }

  const order = new Map(data.constructorStandings.map((s, i) => [s.Constructor.constructorId, i]));
  return [...pairs.values()].filter((p) => p.shared >= Math.min(MIN_SHARED, data.races.filter((r) => r.completed).length))
    .map((p) => {
      // 積分高的放左邊
      const swap = p.points[1] > p.points[0] || (p.points[1] === p.points[0] && p.race[1] > p.race[0]);
      if (!swap) return p;
      const r = (a) => [a[1], a[0]];
      return { ...p, drivers: r(p.drivers), quali: r(p.quali), race: r(p.race), points: r(p.points), podiums: r(p.podiums) };
    })
    .sort((a, b) => (order.get(a.team.constructorId) ?? 99) - (order.get(b.team.constructorId) ?? 99) || b.shared - a.shared);
}
