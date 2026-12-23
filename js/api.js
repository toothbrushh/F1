// ============================================================
// api.js — 資料層：負責「去哪裡拿資料、怎麼快取、失敗怎麼辦」
//
// 資料來源：Jolpica F1 API（舊 Ergast API 的接班人，免費、免金鑰）
//   https://github.com/jolpica/jolpica-f1
//
// 資料來源的優先順序：
//   0. 過去賽季的存檔 data/history/{年份}.json
//      （過去的成績不會再變，由 GitHub Actions 事先整理好，跟網站一起部署，讀一個檔案就好）
//   1. localStorage 快取（還沒過期就直接用，不打 API）
//   2. 即時呼叫 API
//   3. API 失敗時，改讀 data/snapshot.json
//      （這份快照由 GitHub Actions 每幾小時自動抓一次，跟網站一起部署）
//
// 畫面層（main.js / profile.js）只呼叫 loadSeason()、loadDriverProfile()…，
// 不需要知道資料是從哪一層來的。這就是「分層」的好處。
// ============================================================

export const API_BASE = 'https://api.jolpi.ca/ergast/f1';
const CACHE_PREFIX = 'f1cache:v1:';
const PAGE_SIZE = 100; // Jolpica 一次最多回傳 100 筆

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

// ---------- 可被外部設定的部分（給 Node 的快照腳本用） ----------
const config = {
  // 在 Node（GitHub Actions 的腳本）執行時帶一個一般的 User-Agent：
  // Jolpica 會用 HTTP 403 擋掉 Node 預設的 User-Agent（"node"）。瀏覽器裡維持原樣。
  fetchImpl: typeof window === 'undefined'
    ? (url, opts = {}) => fetch(url, { ...opts, headers: { 'User-Agent': 'f1-season-site (data script)', ...opts.headers } })
    : (...args) => fetch(...args),
  onResponse: null, // (path, json) => void，快照腳本用來記錄每個回應
  onError: null, // (path, err) => void，存檔腳本用來發現「有請求失敗、資料不完整」
  snapshotUrl: 'data/snapshot.json',
  historyDir: 'data/history/',
  maxConcurrent: 2, // 同時最多幾個請求
  minGapMs: 350, // 每個請求之間至少間隔幾毫秒（GitHub Actions 的腳本會調得更慢）
  // Jolpica 還沒更新剛比完的正賽時，先用 OpenF1 補上暫定成績（只在瀏覽器開；快照 / 存檔腳本不需要）
  provisionalResults: typeof window !== 'undefined',
};
export function configure(options) {
  Object.assign(config, options);
}

// ============================================================
// 1. 請求佇列：限制同時發出的請求數
// Jolpica 有速率限制（每秒約 4 次、每小時約 500 次），一口氣發 20 個請求會被擋（HTTP 429）。
// 所以我們排隊：同時最多 config.maxConcurrent 個，且每個請求之間至少間隔 config.minGapMs。
// ============================================================
let active = 0;
let lastStart = 0;
const waiting = [];

function runQueue() {
  if (active >= config.maxConcurrent || waiting.length === 0) return;
  const wait = Math.max(0, lastStart + config.minGapMs - Date.now());
  if (wait > 0) {
    setTimeout(runQueue, wait);
    return;
  }
  const job = waiting.shift();
  active++;
  lastStart = Date.now();
  job().finally(() => {
    active--;
    runQueue();
  });
  runQueue();
}

function enqueue(task) {
  return new Promise((resolve, reject) => {
    waiting.push(() => task().then(resolve, reject));
    runQueue();
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchJson(path, attempt = 1) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const res = await config.fetchImpl(API_BASE + path, { signal: controller.signal });
    if (res.status === 429 && attempt < 5) {
      // 被限速了：照伺服器說的秒數（Retry-After）等，沒說就越等越久
      const retryAfter = Number(res.headers.get('Retry-After'));
      await sleep(retryAfter > 0 ? retryAfter * 1000 : 2000 * attempt);
      return fetchJson(path, attempt + 1);
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}：${path}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

// ============================================================
// 2. localStorage 快取
// 注意：無痕模式或 Node 環境可能沒有 localStorage，所以全部包 try/catch。
// ============================================================
function cacheRead(path) {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + path);
    return raw ? JSON.parse(raw) : null; // { t: 存入時間, data }
  } catch {
    return null;
  }
}

function cacheWrite(path, data) {
  const value = JSON.stringify({ t: Date.now(), data });
  try {
    localStorage.setItem(CACHE_PREFIX + path, value);
  } catch {
    // 空間滿了：清掉所有舊快取再試一次
    clearCache();
    try { localStorage.setItem(CACHE_PREFIX + path, value); } catch { /* 放棄快取 */ }
  }
}

/** 清除快取；給 prefix 就只清符合的（例如某個賽季） */
export function clearCache(pathPrefix = '') {
  try {
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(CACHE_PREFIX + pathPrefix)) keys.push(k);
    }
    keys.forEach((k) => localStorage.removeItem(k));
  } catch { /* 沒有 localStorage */ }
}

// ============================================================
// 3. 快照備援
// ============================================================
let snapshotPromise = null;
function loadSnapshot() {
  if (!snapshotPromise) {
    snapshotPromise = fetch(config.snapshotUrl, { cache: 'no-cache' })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
  }
  return snapshotPromise;
}

// 記錄這一輪載入資料時，實際用到了哪些來源（顯示在頁首讓使用者知道）
const sourceLog = { archive: 0, live: 0, cache: 0, snapshot: 0, snapshotTime: null, oldest: null };
function resetSourceLog() {
  Object.assign(sourceLog, { archive: 0, live: 0, cache: 0, snapshot: 0, snapshotTime: null, oldest: null });
}

// ============================================================
// 0. 過去賽季的存檔
// 存檔裡記的是「API 路徑 → API 回應」，跟即時查詢拿到的格式一模一樣，
// 所以只要把存檔放進 archive，get() 就會優先從這裡拿，其他程式完全不用改。
// ============================================================
const archive = new Map();
const archiveLoaded = new Map(); // 年份 → Promise<boolean>（有沒有存檔）

function loadArchive(season) {
  if (!archiveLoaded.has(season)) {
    archiveLoaded.set(season, fetch(`${config.historyDir}${season}.json`)
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (!json?.responses) return false;
        for (const [path, data] of Object.entries(json.responses)) archive.set(path, data);
        return true;
      })
      .catch(() => false));
  }
  return archiveLoaded.get(season);
}
function noteTime(t) {
  if (!sourceLog.oldest || t < sourceLog.oldest) sourceLog.oldest = t;
}

/**
 * 取得一個 API 路徑的 JSON（核心函式）
 * @param {string} path  例如 "/2026/driverstandings/"
 * @param {number} ttl   快取有效時間（毫秒）
 */
export async function get(path, ttl = 10 * MIN) {
  if (archive.has(path)) {
    sourceLog.archive++;
    return archive.get(path);
  }
  const cached = cacheRead(path);
  if (cached && Date.now() - cached.t < ttl) {
    sourceLog.cache++;
    noteTime(cached.t);
    return cached.data;
  }
  try {
    const data = await enqueue(() => fetchJson(path));
    cacheWrite(path, data);
    config.onResponse?.(path, data);
    sourceLog.live++;
    noteTime(Date.now());
    return data;
  } catch (err) {
    config.onError?.(path, err);
    // API 失敗：先用過期的快取，再不行就用快照
    if (cached) {
      sourceLog.cache++;
      noteTime(cached.t);
      return cached.data;
    }
    const snap = await loadSnapshot();
    if (snap?.responses?.[path]) {
      sourceLog.snapshot++;
      sourceLog.snapshotTime = snap.generatedAt;
      noteTime(new Date(snap.generatedAt).getTime());
      return snap.responses[path];
    }
    throw err;
  }
}

/**
 * 分頁抓取：API 一次最多 100 筆，一整季的正賽成績約 480 筆，
 * 所以先抓第一頁看總數（MRData.total），再把剩下的頁數一起抓。
 */
async function getAllPages(basePath, ttl, read = get) {
  const first = await read(`${basePath}?limit=${PAGE_SIZE}&offset=0`, ttl);
  const total = Number(first.MRData.total);
  const rest = [];
  for (let offset = PAGE_SIZE; offset < total; offset += PAGE_SIZE) {
    rest.push(read(`${basePath}?limit=${PAGE_SIZE}&offset=${offset}`, ttl));
  }
  return [first, ...(await Promise.all(rest))];
}

/** 把多頁的 Races 合併：同一站可能被切在兩頁，要依 round 接起來 */
function mergeRacePages(pages, key) {
  const byRound = new Map();
  for (const page of pages) {
    for (const race of page.MRData.RaceTable.Races) {
      const round = Number(race.round);
      if (!byRound.has(round)) byRound.set(round, []);
      byRound.get(round).push(...(race[key] || []));
    }
  }
  return byRound;
}

const ttlForSeason = (season) => (Number(season) >= new Date().getFullYear() ? 10 * MIN : 7 * DAY);

// 賽程裡各個賽段的欄位名稱（依時間順序）
const SESSION_KEYS = ['FirstPractice', 'SecondPractice', 'ThirdPractice', 'SprintShootout', 'SprintQualifying', 'Sprint', 'Qualifying'];

// ============================================================
// 4. 對外的高階函式：一次載入整個賽季
// ============================================================
export async function loadSeason(season) {
  resetSourceLog();
  // 過去的賽季：先試著讀存檔（沒有存檔就照常即時查詢）
  if (Number(season) < new Date().getFullYear()) await loadArchive(season);
  const data = await buildSeason(season, get);
  if (config.provisionalResults) await fillProvisionalResults(season, data.races);
  return { ...data, meta: { ...sourceLog } };
}

/**
 * 只用快照（data/snapshot.json）組出整個賽季，完全不問 API。
 * 主頁一開啟就先畫這一份，最新資料抓到後再換上去，訪客不用對著轉圈圈等。
 * @returns {Promise<object|null>} 快照不是這一季、或內容不完整時回傳 null
 */
export async function loadSeasonFromSnapshot(season) {
  const snap = await loadSnapshot();
  if (!snap || Number(snap.season) !== Number(season)) return null;
  const read = async (path) => {
    if (!snap.responses?.[path]) throw new Error(`快照沒有 ${path}`);
    return snap.responses[path];
  };
  try {
    const data = await buildSeason(season, read);
    return { ...data, meta: { snapshotFirst: true, snapshotTime: snap.generatedAt } };
  } catch {
    return null;
  }
}

/** 只用存檔（data/history/{年份}.json）組出某個過去的賽季；沒有存檔時回傳 null */
export async function loadSeasonFromArchive(season) {
  if (!(await loadArchive(season))) return null;
  const read = async (path) => {
    if (!archive.has(path)) throw new Error(`存檔沒有 ${path}`);
    return archive.get(path);
  };
  return buildSeason(season, read).catch(() => null);
}

/** 快照目前收錄的是哪一季（GitHub Actions 用 resolveDefaultSeason() 決定的） */
export async function snapshotSeason() {
  return Number((await loadSnapshot())?.season) || null;
}

/** 把 API 回應組合成畫面好用的形狀；read(path, ttl) 決定資料從哪裡來 */
async function buildSeason(season, read) {
  const ttl = ttlForSeason(season);
  // Promise.all：這幾個請求彼此獨立，可以同時進行（實際上會經過佇列排隊）
  const [schedule, driverSt, constructorSt, resultPages, qualiPages, sprintPages] = await Promise.all([
    read(`/${season}/races/?limit=${PAGE_SIZE}`, ttl),
    read(`/${season}/driverstandings/`, ttl).catch(() => null), // 還沒開賽的賽季可能沒有積分榜
    read(`/${season}/constructorstandings/`, ttl).catch(() => null), // 1958 年以前沒有車隊積分
    getAllPages(`/${season}/results/`, ttl, read),
    getAllPages(`/${season}/qualifying/`, ttl, read).catch(() => []),
    getAllPages(`/${season}/sprint/`, ttl, read).catch(() => []),
  ]);

  const results = mergeRacePages(resultPages, 'Results');
  const qualifying = mergeRacePages(qualiPages, 'QualifyingResults');
  const sprint = mergeRacePages(sprintPages, 'SprintResults');

  // 把「賽程」和「成績」組合成畫面好用的形狀
  const races = schedule.MRData.RaceTable.Races.map((r) => {
    const round = Number(r.round);
    const sessions = SESSION_KEYS.filter((k) => r[k]).map((k) => ({
      key: k,
      date: r[k].date,
      time: r[k].time,
    }));
    sessions.push({ key: 'Race', date: r.date, time: r.time });
    const raceResults = results.get(round) || [];
    return {
      round,
      name: r.raceName,
      date: r.date,
      time: r.time,
      circuit: r.Circuit,
      sessions,
      hasSprint: Boolean(r.Sprint) || sprint.has(round),
      results: raceResults,
      qualifying: qualifying.get(round) || [],
      sprint: sprint.get(round) || [],
      completed: raceResults.length > 0,
    };
  });

  const dList = driverSt?.MRData.StandingsTable.StandingsLists[0];
  const cList = constructorSt?.MRData.StandingsTable.StandingsLists[0];

  return {
    season: Number(season),
    races,
    driverStandings: dList?.DriverStandings || [],
    constructorStandings: cList?.ConstructorStandings || [],
    standingsRound: Number(dList?.round || 0),
  };
}

/**
 * 某個未來賽季的賽程公布了沒？回傳已公布的站數（0 = 還沒公布或查詢失敗）
 * 只問 1 筆資料（limit=1），看 MRData.total 就知道總共幾站；結果快取 6 小時。
 */
export async function scheduledRaceCount(season) {
  try {
    const json = await get(`/${season}/races/?limit=1`, 6 * HOUR);
    return Number(json.MRData.total) || 0;
  } catch {
    return 0;
  }
}

// ============================================================
// 首頁預設要看哪一季？
//
//   ‧ 今年的賽程查得到       → 今年
//   ‧ 今年比完、明年賽程公布了 → 明年（賽程一出現，新賽季就長出來，不用等開幕戰比完）
//     唯一的例外：最後一站比完後的 30 天內先留在剛結束的賽季（跨年也一樣），讓大家看得到收官戰和冠軍
//   ‧ 跨年了但新賽季還沒賽程   → 留在上一季的最終結果
//
// 查詢失敗（不是「查到 0 站」）時回傳 null，讓呼叫的人維持原本的賽季，不要亂跳。
// ============================================================
async function scheduleOf(season) {
  const json = await get(`/${season}/races/?limit=${PAGE_SIZE}`, HOUR);
  return json.MRData.RaceTable.Races;
}

const FINALE_HOLD = 30 * DAY;

/** 這一季的最後一站開賽後，是否還在保留期內（或根本還沒比完） */
function stillShowing(races, now) {
  const last = races[races.length - 1];
  return Boolean(last) && now.getTime() < new Date(`${last.date}T${last.time || '12:00:00Z'}`).getTime() + FINALE_HOLD;
}

export async function resolveDefaultSeason(now = new Date()) {
  const year = now.getFullYear();
  try {
    const races = await scheduleOf(year);
    if (!races.length) return year - 1;
    // 收官戰通常在 12 月，保留期會跨到 1 月，所以 1 月要先看上一季的保留期過了沒
    if (now.getMonth() === 0 && stillShowing(await scheduleOf(year - 1), now)) return year - 1;
    if (stillShowing(races, now)) return year;
    return (await scheduleOf(year + 1)).length ? year + 1 : year;
  } catch {
    return null;
  }
}

/** 某一季的最終冠軍（新賽季還沒開始時，總覽頁用來回顧上一季） */
export async function loadFinalLeaders(season) {
  const [d, c] = await Promise.all([
    get(`/${season}/driverstandings/`, 6 * HOUR).catch(() => null),
    get(`/${season}/constructorstandings/`, 6 * HOUR).catch(() => null),
  ]);
  return {
    season,
    driver: d?.MRData.StandingsTable.StandingsLists[0]?.DriverStandings[0] || null,
    team: c?.MRData.StandingsTable.StandingsLists[0]?.ConstructorStandings[0] || null,
  };
}

/** Podcast 單集清單（data/podcast.json，由 scripts/podcast.mjs 自動產生） */
let podcastPromise = null;
export function loadPodcast() {
  if (!podcastPromise) podcastPromise = fetchJsonFile('data/podcast.json');
  return podcastPromise;
}

// ============================================================
// 5. 車手 / 車隊介紹頁用的資料
// 用 Promise.allSettled：就算其中一項失敗，其他資料還是能顯示。
//
// 注意：Jolpica 不允許「不指定賽季」查積分榜（會回 HTTP 400），
// 所以歷年成績要先查出參加過哪些賽季，再一季一季查。
// 已經存檔的賽季直接查 data/history/standings.json（每季的完整年度積分榜），
// 沒存檔的賽季才即時查；為了不要一次發太多請求，即時查詢最多 HISTORY_LIMIT 季。
// ============================================================
const HISTORY_LIMIT = 20;
const total = (json) => Number(json?.MRData?.total || 0);
const settledValue = (r) => (r.status === 'fulfilled' ? r.value : null);

const fetchJsonFile = (url) => fetch(url).then((r) => (r.ok ? r.json() : null)).catch(() => null);

/** 已存檔賽季的年度積分榜索引（data/history/standings.json） */
let indexPromise = null;
function loadStandingsIndex() {
  if (!indexPromise) indexPromise = fetchJsonFile(`${config.historyDir}standings.json`);
  return indexPromise;
}

const rowId = (kind, row) => (kind === 'drivers' ? row.Driver?.driverId : row.Constructor?.constructorId);

/**
 * 歷屆冠軍名單：
 *   data/champions.json（GitHub Actions 逐年查的）＋ 存檔索引裡每季的第一名
 */
let championsPromise = null;
export function loadChampions() {
  if (!championsPromise) {
    championsPromise = Promise.all([fetchJsonFile('data/champions.json'), loadStandingsIndex()])
      .then(([champions, index]) => {
        if (!champions && !index) return null;
        const merged = { drivers: { ...champions?.drivers }, constructors: { ...champions?.constructors } };
        for (const kind of ['drivers', 'constructors']) {
          for (const [year, rows] of Object.entries(index?.[kind] || {})) {
            const winner = rows.find((r) => r.position === '1');
            if (winner && Number(year) < new Date().getFullYear()) merged[kind][year] = rowId(kind, winner);
          }
        }
        return merged;
      });
  }
  return championsPromise;
}

/** 先查參加過的賽季；已存檔的賽季查索引，其餘逐季即時查（最多 HISTORY_LIMIT 季） */
async function loadHistory(kind, id) {
  const p = `/${kind}/${encodeURIComponent(id)}`;
  const [seasonsJson, index] = await Promise.all([
    get(`${p}/seasons/?limit=${PAGE_SIZE}`, DAY),
    loadStandingsIndex(),
  ]);
  const seasons = seasonsJson.MRData.SeasonTable.Seasons.map((s) => Number(s.season));

  const fromIndex = [];
  const missing = [];
  for (const y of seasons) {
    const rows = index?.[kind]?.[y];
    if (!rows) {
      missing.push(y);
      continue;
    }
    const row = rows.find((r) => rowId(kind, r) === id);
    if (row) fromIndex.push({ season: y, ...row });
  }

  const recent = missing.slice(-HISTORY_LIMIT);
  const table = kind === 'drivers' ? 'driverstandings' : 'constructorstandings';
  const listKey = kind === 'drivers' ? 'DriverStandings' : 'ConstructorStandings';
  const live = await Promise.all(recent.map(async (y) => {
    try {
      const json = await get(`/${y}${p}/${table}/`, ttlForSeason(y));
      const row = json.MRData.StandingsTable.StandingsLists[0]?.[listKey]?.[0];
      return row ? { season: y, ...row } : null;
    } catch {
      return null;
    }
  }));
  const history = [...fromIndex, ...live.filter(Boolean)].sort((a, b) => a.season - b.season);
  return { seasons, history, truncated: missing.length > recent.length };
}

function countTitles(champions, kind, id, history) {
  const map = champions?.[kind];
  if (map) return Object.values(map).filter((x) => x === id).length;
  // 沒有冠軍名單時，退而用抓到的歷年成績計算（可能不完整）
  const currentYear = new Date().getFullYear();
  return history.filter((h) => h.position === '1' && h.season < currentYear).length;
}

/**
 * 只用本站自己的檔案組出介紹頁，一個 API 請求都不用：
 *   生涯統計 ← data/profiles.json（scripts/profiles.mjs 從歷年成績算好的）
 *   歷年成績 ← data/history/standings.json + 快照裡的本季積分
 *   本季每站 ← 快照（本季）或存檔（過去的賽季）
 * 回傳值多一個 fresh：true 表示這份就是最新的，不必再向 API 確認。
 * 缺任何一塊就回傳 null，改用下面的即時查詢。
 */
export async function loadLocalProfile(kind, id, season) {
  const [index, standings, snap, champions] = await Promise.all([
    fetchJsonFile('data/profiles.json'), loadStandingsIndex(), loadSnapshot(), loadChampions(),
  ]);
  const career = index?.[kind]?.[id];
  if (!career || !standings || !snap) return null;
  const current = await loadSeasonFromSnapshot(snap.season);
  const shown = Number(season) === Number(snap.season) ? current : await loadSeasonFromArchive(season);
  if (!current || !shown) return null;

  const history = Object.entries(standings[kind] || {})
    .filter(([y]) => Number(y) !== current.season)
    .map(([y, rows]) => ({ season: Number(y), row: rows.find((r) => rowId(kind, r) === id) }))
    .concat({
      season: current.season,
      row: (kind === 'drivers' ? current.driverStandings : current.constructorStandings).find((r) => rowId(kind, r) === id),
    })
    .filter((x) => x.row)
    .map((x) => ({ season: x.season, ...x.row }))
    .sort((a, b) => a.season - b.season);

  // 換成跟 API 一樣的欄位名稱，畫面那邊就不用管資料從哪裡來
  const seasonRaces = shown.races.map((r) => ({
    round: String(r.round),
    raceName: r.name,
    Circuit: r.circuit,
    Results: r.results.filter((x) => rowId(kind, x) === id),
  })).filter((r) => r.Results.length);

  const now = Date.now();
  const raceMissing = current.races.some((r) => !r.completed && new Date(`${r.date}T${r.time || '12:00:00Z'}`) < now);
  return {
    [kind === 'drivers' ? 'driver' : 'team']: career.info,
    champions: champions?.[kind] || null,
    history,
    historyTruncated: false,
    firstSeason: career.seasons[0],
    stats: {
      titles: countTitles(champions, kind, id, history),
      seasons: career.seasons.length,
      starts: career.starts,
      races: career.races,
      wins: career.wins,
      podiums: career.podiums,
      poles: career.seasons.at(-1) < 1994 ? null : career.poles, // 排位資料從 1994 年才有，之前的車手顯示「—」
    },
    drivers: [...new Map(seasonRaces.flatMap((r) => r.Results).map((r) => [r.Driver.driverId, r.Driver])).values()],
    seasonRaces,
    // 比完的比賽都收錄了、而且快照是兩天內的
    fresh: index.complete && Number(index.through) >= current.season && !raceMissing
      && now - new Date(snap.generatedAt).getTime() < 2 * DAY,
  };
}

export async function loadDriverProfile(id, season) {
  const ttl = DAY;
  const p = `/drivers/${encodeURIComponent(id)}`;
  const results = await Promise.allSettled([
    get(`${p}/`, ttl),
    loadHistory('drivers', id),
    get(`${p}/results/?limit=1`, ttl),
    get(`${p}/results/1/?limit=1`, ttl),
    get(`${p}/results/2/?limit=1`, ttl),
    get(`${p}/results/3/?limit=1`, ttl),
    get(`${p}/qualifying/1/?limit=1`, ttl),
    get(`/${season}${p}/results/?limit=${PAGE_SIZE}`, ttlForSeason(season)),
    loadChampions(),
  ]);
  const [info, hist, starts, p1, p2, p3, poles, seasonRes, champions] = results.map(settledValue);
  if (!info) throw results[0].reason;

  const history = hist?.history || [];
  return {
    driver: info.MRData.DriverTable.Drivers[0],
    champions: champions?.drivers || null,
    history,
    historyTruncated: hist?.truncated,
    firstSeason: hist?.seasons[0],
    stats: {
      titles: countTitles(champions, 'drivers', id, history),
      seasons: hist?.seasons.length ?? null,
      starts: starts ? total(starts) : null,
      wins: p1 ? total(p1) : null,
      podiums: p1 && p2 && p3 ? total(p1) + total(p2) + total(p3) : null,
      poles: poles ? total(poles) : null,
    },
    seasonRaces: seasonRes?.MRData.RaceTable.Races || [],
  };
}

export async function loadTeamProfile(id, season) {
  const ttl = DAY;
  const p = `/constructors/${encodeURIComponent(id)}`;
  const results = await Promise.allSettled([
    get(`${p}/`, ttl),
    loadHistory('constructors', id),
    get(`${p}/races/?limit=1`, ttl),
    get(`${p}/results/1/?limit=1`, ttl),
    get(`${p}/qualifying/1/?limit=1`, ttl),
    get(`/${season}${p}/results/?limit=${PAGE_SIZE}`, ttlForSeason(season)),
    loadChampions(),
  ]);
  const [info, hist, races, wins, poles, seasonRes, champions] = results.map(settledValue);
  const seasonRaces = seasonRes?.MRData.RaceTable.Races || [];
  // 本季車手：直接從本季成績裡找出替這隊出賽過的人（省一次 API 請求）
  const drivers = [...new Map(seasonRaces.flatMap((r) => r.Results || [])
    .map((r) => [r.Driver.driverId, r.Driver])).values()];
  if (!info) throw results[0].reason;

  const history = hist?.history || [];
  return {
    team: info.MRData.ConstructorTable.Constructors[0],
    champions: champions?.constructors || null,
    history,
    historyTruncated: hist?.truncated,
    firstSeason: hist?.seasons[0],
    stats: {
      titles: countTitles(champions, 'constructors', id, history),
      seasons: hist?.seasons.length ?? null,
      races: races ? total(races) : null,
      wins: wins ? total(wins) : null,
      poles: poles ? total(poles) : null,
    },
    drivers,
    seasonRaces,
  };
}

/** 車手/車隊故事（自己寫的中文內容） */
let storiesPromise = null;
// 中文故事在 data/stories.json，其他語言在 data/stories.{lang}.json（例如 stories.en.json）
export function loadStories(lang = 'zh') {
  if (!storiesPromise) {
    const file = lang === 'zh' ? 'data/stories.json' : `data/stories.${lang}.json`;
    storiesPromise = fetch(file)
      .then((r) => (r.ok ? r.json() : { drivers: {}, teams: {} }))
      .catch(() => ({ drivers: {}, teams: {} }));
  }
  return storiesPromise;
}

// ============================================================
// 5b. 賽道介紹（data/circuits.json，中英文都在同一個檔案）
// ============================================================
let circuitsPromise;
export function loadCircuits() {
  if (!circuitsPromise) {
    circuitsPromise = fetch('data/circuits.json')
      .then((r) => (r.ok ? r.json() : { circuits: {} }))
      .then((json) => json.circuits || {})
      .catch(() => ({}));
  }
  return circuitsPromise;
}

/** 賽道平面圖資料（data/circuit-maps.json，由 scripts/circuit-maps.mjs 產生） */
let circuitMapsPromise;
export function loadCircuitMaps() {
  if (!circuitMapsPromise) {
    circuitMapsPromise = fetch('data/circuit-maps.json')
      .then((r) => (r.ok ? r.json() : { maps: {} }))
      .then((json) => json.maps || {})
      .catch(() => ({}));
  }
  return circuitMapsPromise;
}

/**
 * 找某條賽道的介紹：先用 circuitId，再用 aliases，最後用城市名稱（新賽道的代號還不確定時）
 * @returns {{ id: string, info: object } | null}
 */
export function findCircuit(circuits, id, locality) {
  if (circuits[id]) return { id, info: circuits[id] };
  for (const [key, info] of Object.entries(circuits)) {
    if (info.aliases?.includes(id)) return { id: key, info };
  }
  if (locality) {
    for (const [key, info] of Object.entries(circuits)) {
      if (info.match?.includes(locality)) return { id: key, info };
    }
  }
  return null;
}

/** 賽道基本資料（名稱、地點、經緯度）；這一季沒在這裡比賽時才需要問 API */
export async function loadCircuitInfo(id) {
  const json = await get(`/circuits/${encodeURIComponent(id)}/`, 30 * DAY);
  return json.MRData.CircuitTable.Circuits[0] || null;
}

/** 這條賽道歷屆的正賽冠軍（每一站只有第 1 名那一筆），依年份由舊到新 */
export async function loadCircuitWinners(id) {
  const json = await get(`/circuits/${encodeURIComponent(id)}/results/1/?limit=${PAGE_SIZE}`, DAY);
  const first = json.MRData.RaceTable.Races;
  const total = Number(json.MRData.total) || first.length;
  if (total <= PAGE_SIZE) return first;
  // 比賽次數超過 100 場的話，最近的比賽在最後一頁
  const last = await get(`/circuits/${encodeURIComponent(id)}/results/1/?limit=${PAGE_SIZE}&offset=${total - PAGE_SIZE}`, DAY);
  return last.MRData.RaceTable.Races;
}

/**
 * 比賽週末的天氣預報（Open-Meteo，免費、不需要金鑰）
 * 只有比賽在 14 天內才查得到預報；回傳每天的 { date, max, min, rain, code }
 */
export async function loadForecast(lat, lon, fromDate, toDate) {
  const url = 'https://api.open-meteo.com/v1/forecast'
    + `?latitude=${lat}&longitude=${lon}`
    + '&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code'
    + `&timezone=auto&start_date=${fromDate}&end_date=${toDate}`;
  const res = await config.fetchImpl(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  const d = json.daily || {};
  return (d.time || []).map((date, i) => ({
    date,
    max: d.temperature_2m_max?.[i],
    min: d.temperature_2m_min?.[i],
    rain: d.precipitation_probability_max?.[i],
    code: d.weather_code?.[i],
  }));
}

// ============================================================
// 6. 輪胎策略（OpenF1 API）
// Jolpica 沒有輪胎資料，所以改問另一個免費資料庫 OpenF1：
//   https://openf1.org
// 它記錄了每位車手每一段「stint」（同一套輪胎連續跑的圈數）用的是哪種胎。
// OpenF1 從 2023 年開始才有資料。
// ============================================================
export const OPENF1_BASE = 'https://api.openf1.org/v1';
export const TYRE_DATA_FROM = 2023;

async function openf1Get(path, ttl) {
  const key = `openf1:${path}`;
  const cached = cacheRead(key);
  if (cached && Date.now() - cached.t < ttl) return cached.data;
  try {
    const res = await config.fetchImpl(OPENF1_BASE + path);
    // OpenF1 查不到資料時會回 404，當成「沒有資料」
    if (res.status === 404) return [];
    // F1 賽事進行中，OpenF1 會暫停所有免費查詢（連過去的比賽也查不到），回 401
    if (res.status === 401) {
      const err = new Error('F1 賽事進行中，OpenF1 暫停免費查詢');
      err.code = 'LIVE_SESSION';
      throw err;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}：${path}`);
    const data = await res.json();
    cacheWrite(key, data);
    return data;
  } catch (err) {
    if (cached) return cached.data; // 失敗時用過期的快取
    throw err;
  }
}

/**
 * OpenF1 的賽事代號（session_key）跟 Jolpica 不一樣，所以用「比賽開始時間」來配對同一場比賽。
 * 正賽：開始時間相差 1 天以內；衝刺賽在正賽前 1～2 天。（存檔腳本也用這個函式）
 */
export function matchSession(sessions, race, sessionName = 'Race') {
  const start = new Date(`${race.date}T${race.time || '12:00:00Z'}`);
  const maxGap = sessionName === 'Race' ? DAY : 3 * DAY;
  return (Array.isArray(sessions) ? sessions : [])
    .filter((s) => Math.abs(new Date(s.date_start) - start) < maxGap)
    .sort((a, b) => Math.abs(new Date(a.date_start) - start) - Math.abs(new Date(b.date_start) - start))[0] || null;
}

/** 輪胎資料存檔（data/tyres/{年份}.json，由 GitHub Actions 在 OpenF1 開放時存好） */
const tyreArchive = new Map();
function loadTyreArchive(season) {
  if (!tyreArchive.has(season)) tyreArchive.set(season, fetchJsonFile(`data/tyres/${season}.json`));
  return tyreArchive.get(season);
}

/**
 * 取得某一站正賽的輪胎 stint 資料：先找存檔，沒有才即時問 OpenF1
 * @returns {Promise<{ stints: Array, sessionKey: number } | null>} 找不到這場比賽時回傳 null
 */
export async function loadTyreStints(season, race, sessionName = 'Race') {
  const archived = (await loadTyreArchive(season))?.races?.[race.round];
  if (archived?.stints?.length) return archived;

  const start = new Date(`${race.date}T${race.time || '12:00:00Z'}`);
  const ttl = Date.now() - start > 2 * DAY ? 7 * DAY : 10 * MIN;
  const sessions = await openf1Get(`/sessions?year=${season}&session_name=${encodeURIComponent(sessionName)}`, ttl);
  const session = matchSession(sessions, race, sessionName);
  if (!session) return null;

  const stints = await openf1Get(`/stints?session_key=${session.session_key}`, ttl);
  return { stints: Array.isArray(stints) ? stints : [], sessionKey: session.session_key };
}

// ============================================================
// 7. 暫定正賽成績（OpenF1）
// Jolpica 是社群維護的，正賽成績常常要等幾個小時、甚至隔天才會更新。
// 這段期間先向 OpenF1 要「剛比完那一站」的成績，轉成跟 Jolpica 一樣的格式，
// 並標記 race.provisional = true。等 Jolpica 有資料了，就自動換回正式成績。
// 車手 / 車隊資料直接借用同一站 Jolpica 的排位賽成績（用車號對應）。
// ============================================================
const PROVISIONAL_AFTER = 2 * HOUR; // 正賽開始 2 小時後（大概比完了）才去問
const PROVISIONAL_UNTIL = 7 * DAY; // 超過一週還沒有正式成績，就不再補

async function fillProvisionalResults(season, races) {
  const now = Date.now();
  const todo = races.filter((r) => {
    if (r.completed || !r.qualifying.length) return false;
    const age = now - new Date(`${r.date}T${r.time || '12:00:00Z'}`);
    return age > PROVISIONAL_AFTER && age < PROVISIONAL_UNTIL;
  });
  for (const race of todo) {
    try {
      const results = await loadProvisionalResults(season, race);
      if (results?.length) {
        race.results = results;
        race.completed = true;
        race.provisional = true;
      }
    } catch (err) {
      console.warn('暫定成績載入失敗', err); // 失敗就維持原樣（顯示「成績尚未公布」）
    }
  }
}

/** 秒數 → "1:32:45.123" 或 "12.345" */
function fmtSeconds(sec) {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = (sec % 60).toFixed(3).padStart(6, '0');
  if (h) return `${h}:${String(m).padStart(2, '0')}:${s}`;
  if (m) return `${m}:${s}`;
  return String(Number(s).toFixed(3));
}

const first = (v) => (Array.isArray(v) ? v[v.length - 1] : v); // 有些欄位在排位賽是陣列

async function loadProvisionalResults(season, race) {
  const ttl = 10 * MIN;
  const sessions = await openf1Get(`/sessions?year=${season}&session_name=Race`, ttl);
  const session = matchSession(sessions, race);
  if (!session) return null;
  const key = session.session_key;
  const rows = await openf1Get(`/session_result?session_key=${key}`, ttl);
  if (!Array.isArray(rows) || !rows.length) return null;
  const grid = await openf1Get(`/starting_grid?session_key=${key}`, ttl).catch(() => []);

  // 車號 → Jolpica 的車手 / 車隊資料
  const byNumber = new Map(race.qualifying.map((q) => [String(q.number), q]));
  let drivers = null;
  if (rows.some((r) => !byNumber.has(String(r.driver_number)))) {
    drivers = await openf1Get(`/drivers?session_key=${key}`, ttl).catch(() => []);
  }
  const gridPos = new Map((Array.isArray(grid) ? grid : []).map((g) => [String(g.driver_number), g.position]));

  const sorted = [...rows].sort((a, b) =>
    (a.position ?? 999) - (b.position ?? 999) || (b.number_of_laps ?? 0) - (a.number_of_laps ?? 0));

  return sorted.map((r, i) => {
    const num = String(r.driver_number);
    const q = byNumber.get(num);
    let Driver = q?.Driver;
    let Constructor = q?.Constructor;
    if (!Driver) {
      const d = drivers?.find((x) => String(x.driver_number) === num) || {};
      Driver = {
        driverId: String(d.last_name || num).toLowerCase().normalize('NFD').replace(/[^a-z]/g, ''),
        givenName: d.first_name || '', familyName: d.last_name || `#${num}`,
        code: d.name_acronym, permanentNumber: num,
      };
      Constructor = { constructorId: String(d.team_name || '').toLowerCase().replace(/\s+/g, '_'), name: d.team_name || '' };
    }

    const gap = first(r.gap_to_leader);
    const duration = first(r.duration);
    const lapsDown = typeof gap === 'string' ? Number(/\d+/.exec(gap)?.[0]) : 0;
    let positionText = String(r.position ?? i + 1);
    let status = 'Finished';
    let Time;
    if (r.dsq) { positionText = 'D'; status = 'Disqualified'; }
    else if (r.dns) { positionText = 'W'; status = 'Did not start'; }
    else if (r.dnf) { positionText = 'R'; status = 'Retired'; }
    else if (lapsDown) status = `+${lapsDown} Lap${lapsDown > 1 ? 's' : ''}`;
    else if (i === 0 && duration) Time = { time: fmtSeconds(duration) };
    else if (typeof gap === 'number') Time = { time: `+${fmtSeconds(gap)}` };

    return {
      number: num,
      position: String(i + 1),
      positionText,
      points: String(r.points ?? 0),
      Driver,
      Constructor,
      grid: String(gridPos.get(num) ?? q?.position ?? ''),
      laps: String(r.number_of_laps ?? ''),
      status,
      ...(Time ? { Time } : {}),
    };
  });
}
