// ============================================================
// main.js — 主頁的「控制中心」
//
// 流程：
//   1. 讀網址決定賽季 (?season=2025) → loadSeason() 抓資料
//   2. 讀網址 hash 決定要看哪個畫面 (#drivers、#round/5/qualifying…) → render()
//   3. 使用者點任何連結只會改變 hash → 觸發 hashchange → 再 render() 一次
//
// 這種「網址就是狀態」的做法叫做 hash 路由：
// 重新整理不會跑掉、可以分享網址、瀏覽器「上一頁」也能用。
// ============================================================
import {
  loadSeason, loadSeasonFromSnapshot, snapshotSeason, resolveDefaultSeason, loadFinalLeaders, loadPodcast,
  clearCache, loadTyreStints, TYRE_DATA_FROM, scheduledRaceCount, loadCircuits, loadCircuitMaps, findCircuit,
} from './api.js';
import { renderTyreStrategy } from './tyres.js';
import { renderTimeline, raceStates, nextRace } from './timeline.js';
import { renderPointsChart } from './chart.js';
import { avatar, hydratePhotos } from './photos.js';
import {
  esc, toDate, formatDate, formatDateTime, formatTime, countdown, userTimeZone, lapToMs, formatGap,
  statusText, isFinished, nationalityFlag, countryFlag, driverLink, teamLink, teamColor, driverName,
  sessionLabel, circuitLink, circuitUrl,
} from './utils.js';
import { t, lang, applyStatic } from './i18n.js';
import { trackThumb } from './trackmap.js';
import { isSeasonOver, lapsBehind, seasonReview, teammateDuels, titlePicture } from './season.js';

const FIRST_SEASON = 1950;
const CURRENT_YEAR = new Date().getFullYear();
// 明年、後年的賽程公布後也能看（下拉選單只會在賽程真的公布後才出現這兩年）
// 注意：const 要先宣告才能用，所以放在 clampSeason() 被呼叫之前
const LAST_SEASON = CURRENT_YEAR + 2;
const params = new URLSearchParams(location.search);
// 網址有指定賽季就用它；沒指定時由 init() 決定（見 api.js 的 resolveDefaultSeason）
const requestedSeason = Number(params.get('season')) ? clampSeason(Number(params.get('season'))) : null;
let season = requestedSeason || CURRENT_YEAR;
let homeSeason = CURRENT_YEAR; // 首頁預設的賽季；跨年後新賽程還沒公布時會是去年

const state = { data: null, scheduleFilter: 'all', futureSeasons: [], circuits: null, circuitMaps: {}, lastChampions: null, podcast: null }; // futureSeasons：[{ year, races }] 已公布賽程的未來賽季
const $view = document.getElementById('view');
const $status = document.getElementById('data-status');

function clampSeason(y) {
  return Math.min(LAST_SEASON, Math.max(FIRST_SEASON, y));
}

// ============================================================
// 路由：把 hash 解析成 { view, round, tab }
// ============================================================
function parseRoute() {
  const [view = 'summary', round, tab] = location.hash.replace(/^#/, '').split('/');
  return { view: view || 'summary', round: round ? Number(round) : null, tab: tab || null };
}

function render() {
  if (!state.data) return;
  const route = parseRoute();

  // 分頁按鈕亮起目前那一個
  document.querySelectorAll('.tabs a').forEach((a) => {
    a.classList.toggle('active', a.dataset.view === route.view);
    a.setAttribute('aria-current', a.dataset.view === route.view ? 'page' : 'false');
    // 手機上分頁列比螢幕寬，把目前的分頁捲到看得見的位置（只捲這一列，不動整頁）
    if (a.dataset.view === route.view) a.parentElement.scrollLeft = a.offsetLeft - a.parentElement.offsetLeft - (a.parentElement.clientWidth - a.offsetWidth) / 2;
  });

  const views = {
    summary: viewSummary, drivers: viewDrivers, teams: viewTeams, duels: viewDuels, round: viewRound, schedule: viewSchedule, circuits: viewCircuits,
  };
  const fn = views[route.view] || viewSummary;
  $view.innerHTML = '';
  const activeRound = fn(route);
  renderTimeline(document.getElementById('timeline'), state.data, activeRound);
  hydratePhotos($view);
  updateCountdowns();
}

// ============================================================
// 每個分頁最上面的標題列：大標題 + 一行說明，放在框框外面；
// 右邊可以放這個分頁專用的控制項（例如賽程表的篩選按鈕）。六個分頁都用同一個樣式。
// ============================================================
function viewHead(title, hint, side = '') {
  return `<header class="view-head">
    <div class="view-head-text"><h2>${title}</h2>${hint ? `<p class="muted small">${hint}</p>` : ''}</div>
    ${side ? `<div class="view-head-side">${side}</div>` : ''}
  </header>`;
}

// ============================================================
// 畫面 1：總覽
// ============================================================
function viewSummary() {
  const d = state.data;
  const [p1, p2] = d.driverStandings;
  const [t1, t2] = d.constructorStandings;
  const states = raceStates(d.races);
  const lastDone = [...d.races].reverse().find((r) => r.completed);
  const next = nextRace(d.races);
  const doneCount = states.filter((s) => s === 'done').length;
  const over = isSeasonOver(d);

  const cards = [];
  if (p1) {
    cards.push(`
      <article class="card stat-card ${over ? 'is-champion' : ''}" style="--c:${teamColor(p1.Constructors?.at(-1)?.constructorId)}">
        <h3>${t(over ? 'summary.driverChampion' : 'summary.driverLeader', { season: d.season })}</h3>
        <div class="leader">${avatar(p1.Driver.url, driverName(p1.Driver), 'md')}
          <p class="big">${nationalityFlag(p1.Driver.nationality)} ${driverLink(p1.Driver, d.season)}</p></div>
        <p class="stat-line">${t('summary.statLine', { points: esc(p1.points), wins: esc(p1.wins) })}${p2 ? t('summary.lead', { gap: fmtPts(p1.points - p2.points) }) : ''}</p>
      </article>`);
  }
  if (t1) {
    cards.push(`
      <article class="card stat-card ${over ? 'is-champion' : ''}" style="--c:${teamColor(t1.Constructor.constructorId)}">
        <h3>${t(over ? 'summary.teamChampion' : 'summary.teamLeader', { season: d.season })}</h3>
        <div class="leader">${avatar(t1.Constructor.url, t1.Constructor.name, 'md', 'square')}
          <p class="big">${teamLink(t1.Constructor, d.season)}</p></div>
        <p class="stat-line">${t('summary.statLine', { points: esc(t1.points), wins: esc(t1.wins) })}${t2 ? t('summary.lead', { gap: fmtPts(t1.points - t2.points) }) : ''}</p>
      </article>`);
  }
  if (lastDone) {
    cards.push(`
      <article class="card">
        <h3>${t(over ? 'summary.finale' : 'summary.lastRace', { round: lastDone.round })} ${countryFlag(lastDone.circuit?.Location?.country)} ${esc(lastDone.name)}</h3>
        <ol class="podium">${lastDone.results.slice(0, 3).map((r, i) => `
          <li><span class="medal m${i + 1}">${i + 1}</span>${avatar(r.Driver.url, driverName(r.Driver))}
            <span class="podium-name">${driverLink(r.Driver, d.season)}<small>${esc(r.Constructor.name)}</small></span></li>`).join('')}
        </ol>
        <a class="more" href="#round/${lastDone.round}/race">${t('summary.fullResults')}</a>
      </article>`);
  }
  if (next) {
    const start = toDate(next.date, next.time);
    cards.push(`
      <article class="card next-card">
        <h3>${t('summary.nextRace', { round: next.round })}</h3>
        <p class="big">${countryFlag(next.circuit?.Location?.country)} ${esc(next.name)}</p>
        <p class="countdown" data-countdown="${start?.toISOString() || ''}">${start ? countdown(start) : ''}</p>
        <p class="muted">${t('summary.raceAt', { when: next.time ? formatDateTime(start) : t('summary.timeTbc', { date: formatDate(start) }) })}${next.hasSprint ? t('summary.sprintWeekend') : ''}</p>
        <a class="more" href="#schedule/${next.round}">${t('summary.fullSchedule')}</a>
        ${next.circuit?.circuitId ? `<a class="more" href="${circuitUrl(next.circuit.circuitId, d.season)}">${t('circuit.link')}</a>` : ''}
      </article>`);
  }

  // 休賽季：新賽程還沒公布時，告訴大家公布後會自動出現
  if (over && d.season === homeSeason && !state.futureSeasons.length) {
    cards.push(`
      <article class="card">
        <h3>${t('offseason.title')}</h3>
        <p>${t('offseason.body', { year: d.season + 1 })}</p>
        <a class="more" href="#duels">${t('offseason.duels')}</a>
      </article>`);
  }
  const hint = over ? 'summary.hintOver' : doneCount ? 'summary.hint' : 'summary.hintPre';

  $view.innerHTML = `
    ${viewHead(t('summary.title', { season: d.season }), t(hint))}
    ${seasonBanner(d)}
    ${upcomingCard(d)}
    <div class="card-grid">${cards.join('') || `<p class="muted">${t('summary.noData')}</p>`}</div>
    ${lastChampionsCard(d)}
    ${over ? reviewCard(d) : titleCard(d)}
    <p class="progress-text">${t('summary.progress', { done: doneCount, total: d.races.length })}${d.standingsRound ? t('summary.standingsRound', { round: d.standingsRound }) : ''}</p>
    ${doneCount ? `<div class="two-col">
      <article class="card">
        <div class="card-head"><h3>${t('summary.driversTop5')}</h3><a class="more" href="#drivers">${t('summary.all')}</a></div>
        ${driverTable(d.driverStandings.slice(0, 5), true)}
      </article>
      <article class="card">
        <div class="card-head"><h3>${t('summary.teamsTop5')}</h3><a class="more" href="#teams">${t('summary.all')}</a></div>
        ${teamTable(d.constructorStandings.slice(0, 5), true)}
      </article>
    </div>
    <article class="card">
      <div class="card-head"><h3>${t('summary.chartTitle')}</h3></div>
      <div id="points-chart"></div>
    </article>` : ''}`;
  const chart = document.getElementById('points-chart');
  if (chart) renderPointsChart(chart, d);
  return null;
}

const fmtPts = (n) => Number(n.toFixed(1));

/**
 * 賽季提示：
 *   - 賽季還沒開始：列出已公布幾站、第一站是哪裡
 *   - 其他時候：如果之後賽季的賽程已經公布，提供連結
 */
function seasonBanner(d) {
  const first = d.races[0];
  if (first && toDate(first.date, first.time) > new Date()) {
    return `<article class="card season-banner">
      <h3>${t('banner.notStarted', { season: d.season })}</h3>
      <p>${t('banner.notStartedBody', {
        count: d.races.length,
        opener: `${countryFlag(first.circuit?.Location?.country)} <b>${esc(first.name)}</b>`,
        date: formatDate(toDate(first.date, first.time)),
      })}</p>
      <a class="more" href="#schedule">${t('banner.viewSchedule')}</a>
    </article>`;
  }
  if (d.season === homeSeason && state.futureSeasons.length) {
    return `<article class="card season-banner">${state.futureSeasons.map(({ year, races }) => `
      <p>${t('banner.future', { year, count: races })}<a class="more" href="?season=${year}#schedule">${t('banner.futureLink', { year })}</a></p>`).join('')}
    </article>`;
  }
  return '';
}

// ============================================================
// 接下來的賽程：今天、明天、後天的所有賽段（練習、衝刺、排位、正賽）
// 這三天都沒有比賽時，改列出下一個比賽週末的賽程
// ============================================================
// 每個賽段大約進行多久（用來判斷「進行中」）
const SESSION_MINUTES = {
  FirstPractice: 60, SecondPractice: 60, ThirdPractice: 60,
  SprintQualifying: 45, SprintShootout: 45, Sprint: 60, Qualifying: 60, Race: 120,
};
const DAY_NAMES = t('upcoming.days');

/** 以「使用者當地的日期」計算相差幾天：0 = 今天、1 = 明天… */
function dayOffset(date, now) {
  const a = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const b = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  return Math.round((b - a) / 86400000);
}

function upcomingCard(d) {
  const now = new Date();
  const all = d.races.flatMap((race) => race.sessions
    .filter((s) => s.time) // 時間未定的賽段先不列
    .map((s) => {
      const start = toDate(s.date, s.time);
      const end = new Date(start.getTime() + (SESSION_MINUTES[s.key] || 60) * 60000);
      return { race, key: s.key, start, end };
    }))
    .filter((s) => s.end > now)
    .sort((a, b) => a.start - b.start);
  if (!all.length) return '';

  let list = all.filter((s) => dayOffset(s.start, now) <= 2);
  let title = esc(t('upcoming.title'));
  if (!list.length) {
    // 三天內沒有比賽 → 列出下一個比賽週末
    const nextRace = all[0].race;
    list = all.filter((s) => s.race === nextRace);
    title = t('upcoming.nextWeekend', { race: `${countryFlag(nextRace.circuit?.Location?.country)} ${esc(nextRace.name)}` });
  }
  const firstUpcoming = list.find((s) => s.start > now);

  // 依日期分組
  const groups = new Map();
  for (const s of list) {
    const off = dayOffset(s.start, now);
    const label = `${off >= 0 && off <= 2 ? `${DAY_NAMES[off]} · ` : ''}${formatDate(s.start)}`;
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(s);
  }

  return `<article class="card upcoming-card">
    <div class="card-head"><h3>🗓 ${title}</h3><a class="more" href="#schedule/${list[0].race.round}">${t('upcoming.fullSchedule')}</a></div>
    <div class="upcoming-days">${[...groups.entries()].map(([label, items]) => `
      <div class="upcoming-day">
        <h4>${esc(label)}</h4>
        <ul>${items.map((s) => {
          const live = s.start <= now && now < s.end;
          return `<li class="${live ? 'is-live' : ''} ${s.key === 'Race' ? 'is-race' : ''}">
            <span class="mono up-time">${formatTime(s.start)}</span>
            <span class="up-name">${esc(sessionLabel(s.key))}<small>${countryFlag(s.race.circuit?.Location?.country)} R${s.race.round} ${esc(s.race.circuit?.Location?.locality || '')}</small></span>
            ${live ? `<span class="live-badge">${t('upcoming.live')}</span>`
              : s === firstUpcoming ? `<span class="countdown small" data-countdown="${s.start.toISOString()}"></span>` : ''}
          </li>`;
        }).join('')}</ul>
      </div>`).join('')}
    </div>
    <p class="muted small">${t('upcoming.tzNote', { tz: esc(userTimeZone()) })}</p>
  </article>`;
}

// ============================================================
// 總覽的三張特別卡片：上季冠軍（季前）、爭冠試算（季中）、賽季回顧（季末）
// ============================================================
function lastChampionsCard(d) {
  const c = state.lastChampions;
  if (!c || c.season !== d.season - 1 || d.races.some((r) => r.completed)) return '';
  const item = (label, face, name, row) => `<div class="leader">${face}<div><small class="muted">${label}</small>
    <p class="big">${name}</p><small class="muted">${t('summary.statLine', { points: esc(row.points), wins: esc(row.wins) })}</small></div></div>`;
  return `<article class="card season-banner">
    <h3>${t('champions.last', { season: c.season })}</h3>
    <div class="champion-row">
      ${c.driver ? item(t('table.driver'), avatar(c.driver.Driver.url, driverName(c.driver.Driver), 'md'), driverLink(c.driver.Driver, c.season), c.driver) : ''}
      ${c.team ? item(t('table.team'), avatar(c.team.Constructor.url, c.team.Constructor.name, 'md', 'square'), teamLink(c.team.Constructor, c.season), c.team) : ''}
    </div>
    <a class="more" href="?season=${c.season}#summary">${t('champions.review', { season: c.season })}</a>
  </article>`;
}

function titleCard(d) {
  const block = (kind) => {
    const p = titlePicture(d, kind);
    if (!p) return '';
    const name = (x) => (kind === 'driver' ? driverLink(x.entity, d.season) : teamLink(x.entity, d.season));
    const heading = `<h4>${t(kind === 'driver' ? 'title.drivers' : 'title.teams')}</h4>`;
    const left = `<p class="muted small">${t('title.left', { races: p.raceCount, sprints: p.sprintCount, points: p.left })}</p>`;
    if (p.clinched) return `<div>${heading}<p>${t('title.clinched', { who: name(p.leader) })}</p>${left}</div>`;
    const shown = p.contenders.slice(0, 5);
    const rest = p.contenders.length - shown.length;
    return `<div>${heading}${left}
      <ol class="contenders">${shown.map((x) => `<li>
        <span class="c-name">${kind === 'driver' ? `<span class="team-dot" style="--c:${teamColor(x.team?.constructorId)}"></span>` : ''}${name(x)}</span>
        <span class="c-pts"><b>${fmtPts(x.points)}</b> <small class="muted">${x.gap ? `-${fmtPts(x.gap)}` : t('title.leading')}</small></span></li>`).join('')}</ol>
      <p class="small muted">${t('title.count', { n: p.contenders.length })}${rest > 0 ? t('title.rest', { n: rest }) : ''}</p>
      ${p.next ? `<p class="small">${p.next.lead > 0
        ? t('title.next', { race: esc(p.next.race.name), who: name(p.leader), lead: fmtPts(p.next.lead), now: fmtPts(p.next.currentLead) })
        : t('title.decider', { race: esc(p.next.race.name) })}</p>` : ''}</div>`;
  };
  const body = block('driver') + block('team');
  if (!body) return '';
  return `<article class="card title-card"><div class="card-head"><h3>${t('title.heading')}</h3></div>
    <div class="title-cols">${body}</div>
    <p class="muted small">${t('title.note')}</p></article>`;
}

function reviewCard(d) {
  const r = seasonReview(d);
  const raceRef = (race) => `<a class="name-link" href="#round/${race.round}/race">${countryFlag(race.circuit?.Location?.country)} R${race.round} ${esc(race.name.replace(' Grand Prix', ' GP'))}</a>`;
  const people = (list) => list.slice(0, 3).map((x) => driverLink(x, d.season)).join(t('table.listSep'));
  const tile = (label, value, sub) => `<div class="stat"><span>${label}</span><b>${value}</b><small>${sub}</small></div>`;
  const tiles = [
    r.clinch && tile(t('review.clinch'), `R${r.clinch.race.round}`, raceRef(r.clinch.race)),
    r.wins && tile(t('review.wins'), r.wins.n, people(r.wins.who)),
    r.poles && tile(t('review.poles'), r.poles.n, people(r.poles.who)),
    r.podiums && tile(t('review.podiums'), r.podiums.n, people(r.podiums.who)),
    r.closest && tile(t('review.closest'), t('review.seconds', { s: r.closest.gap.toFixed(3) }),
      `${driverLink(r.closest.driver, d.season)} · ${raceRef(r.closest.race)}`),
    r.climb && tile(t('review.climb'), `+${r.climb.n}`,
      `${driverLink(r.climb.driver, d.season)} P${r.climb.grid}→P${r.climb.pos} · ${raceRef(r.climb.race)}`),
  ].filter(Boolean);
  return `<article class="card"><div class="card-head"><h3>${t('review.heading', { season: d.season })}</h3></div>
    <div class="stats review-stats">${tiles.join('')}</div>
    <p class="small">${t('review.winners', { n: r.winners.length })}${r.winners.map((w) => `${driverLink(w.entity, d.season)} <b>${w.n}</b>`).join(t('table.listSep'))}</p>
  </article>`;
}

// ============================================================
// 畫面：隊友對決
// ============================================================
function viewDuels() {
  const d = state.data;
  const pairs = teammateDuels(d);
  const row = (label, [a, b], skipEmpty) => {
    if (!a && !b) return skipEmpty ? '' : `<div class="duel-row"><b>0</b><span>${label}</span><b>0</b></div>`;
    return `<div class="duel-row"><b class="${a > b ? 'lead' : ''}">${fmtPts(a)}</b><span>${label}</span><b class="${b > a ? 'lead' : ''}">${fmtPts(b)}</b>
      <i class="duel-bar" aria-hidden="true"><i style="width:${(a / (a + b)) * 100}%"></i></i></div>`;
  };
  const who = (x) => `<div>${avatar(x.url, driverName(x), 'md')}${driverLink(x, d.season)}</div>`;
  $view.innerHTML = `
    ${viewHead(t('duels.title', { season: d.season }), t('duels.hint'))}
    <div class="duel-grid">${pairs.map((p) => `
      <article class="card duel" style="--c:${teamColor(p.team.constructorId)}">
        <div class="card-head"><h3>${teamLink(p.team, d.season)}</h3><small class="muted">${t('duels.shared', { n: p.shared })}</small></div>
        <div class="duel-heads">${who(p.drivers[0])}<span class="muted">vs</span>${who(p.drivers[1])}</div>
        ${row(t('duels.quali'), p.quali, true)}
        ${row(t('duels.race'), p.race)}
        ${row(t('duels.points'), p.points)}
        ${row(t('duels.podiums'), p.podiums, true)}
      </article>`).join('') || `<p class="muted">${t('duels.none')}</p>`}</div>
    ${pairs.length ? `<p class="muted small">${t('duels.note')}</p>` : ''}`;
  return null;
}

// ============================================================
// 畫面 2、3：車手積分 / 車隊積分
// ============================================================
function driverTable(rows, compact = false) {
  if (!rows.length) return `<p class="muted">${t('table.noStandings')}</p>`;
  const leader = Number(rows[0].points) || 1;
  return `<div class="table-wrap"><table class="data ${compact ? '' : 'results'}">
    <thead><tr><th class="num">${t('table.pos')}</th><th>${t('table.driver')}</th><th class="hide-sm">${t('table.team')}</th>${compact ? '' : `<th class="num">${t('table.wins')}</th>`}
      <th class="num">${t('table.points')}</th>${compact ? '' : `<th class="num">${t('table.gap')}</th>`}</tr></thead>
    <tbody>${rows.map((s) => {
      const team = s.Constructors?.at(-1);
      return `<tr>
        <td class="num pos">${esc(s.positionText || s.position)}</td>
        <td><span class="car-no">${esc(s.Driver.permanentNumber || '')}</span>${avatar(s.Driver.url, driverName(s.Driver))}${nationalityFlag(s.Driver.nationality)} ${driverLink(s.Driver, state.data.season)}${team ? `<small class="only-sm sub">${esc(team.name)}</small>` : ''}</td>
        <td class="hide-sm">${team ? teamLink(team, state.data.season) : ''}</td>
        ${compact ? '' : `<td class="num">${esc(s.wins)}</td>`}
        <td class="num pts"><b>${esc(s.points)}</b>
          ${compact ? '' : `<span class="bar"><i style="width:${(Number(s.points) / leader) * 100}%;--c:${teamColor(team?.constructorId)}"></i></span>`}</td>
        ${compact ? '' : `<td class="num muted">${s.position === '1' ? '—' : `-${fmtPts(leader - Number(s.points))}`}</td>`}
      </tr>`;
    }).join('')}</tbody></table></div>`;
}

function teamTable(rows, compact = false) {
  if (!rows.length) return `<p class="muted">${t('table.noTeamStandings')}</p>`;
  const leader = Number(rows[0].points) || 1;
  // 從車手積分表反查每隊有哪些車手
  const driversOf = (id) => state.data.driverStandings
    .filter((s) => s.Constructors?.some((c) => c.constructorId === id))
    .map((s) => driverLink(s.Driver, state.data.season)).join(t('table.listSep'));
  return `<div class="table-wrap"><table class="data">
    <thead><tr><th class="num">${t('table.pos')}</th><th>${t('table.team')}</th>${compact ? '' : `<th class="hide-sm">${t('table.drivers')}</th><th class="num">${t('table.wins')}</th>`}
      <th class="num">${t('table.points')}</th>${compact ? '' : `<th class="num hide-sm">${t('table.gap')}</th>`}</tr></thead>
    <tbody>${rows.map((s) => `<tr>
        <td class="num pos">${esc(s.positionText || s.position)}</td>
        <td>${avatar(s.Constructor.url, s.Constructor.name, 'sm', 'square')}${nationalityFlag(s.Constructor.nationality)} ${teamLink(s.Constructor, state.data.season)}${compact ? '' : `<small class="only-sm sub">${state.data.driverStandings.filter((x) => x.Constructors?.some((c) => c.constructorId === s.Constructor.constructorId)).map((x) => esc(x.Driver.familyName)).join(t('table.listSep'))}</small>`}</td>
        ${compact ? '' : `<td class="small hide-sm">${driversOf(s.Constructor.constructorId)}</td><td class="num">${esc(s.wins)}</td>`}
        <td class="num pts"><b>${esc(s.points)}</b>
          ${compact ? '' : `<span class="bar"><i style="width:${(Number(s.points) / leader) * 100}%;--c:${teamColor(s.Constructor.constructorId)}"></i></span>`}</td>
        ${compact ? '' : `<td class="num muted hide-sm">${s.position === '1' ? '—' : `-${fmtPts(leader - Number(s.points))}`}</td>`}
      </tr>`).join('')}</tbody></table></div>`;
}

function viewDrivers() {
  $view.innerHTML = `${viewHead(t('drivers.title', { season: state.data.season }), t('drivers.hint'))}
    <article class="card">${driverTable(state.data.driverStandings)}</article>`;
  return null;
}

function viewTeams() {
  $view.innerHTML = `${viewHead(t('teams.title', { season: state.data.season }), t('teams.hint'))}
    <article class="card">${teamTable(state.data.constructorStandings)}</article>`;
  return null;
}

// ============================================================
// 畫面 4：分站成績（排位賽 / 衝刺賽 / 正賽）
// ============================================================
function viewRound(route) {
  const d = state.data;
  if (!d.races.length) {
    $view.innerHTML = `<p class="muted">${t('round.noSchedule')}</p>`;
    return null;
  }
  // 沒指定站 → 最近一站有成績的；都沒有 → 第一站
  const lastDone = [...d.races].reverse().find((r) => r.completed || r.qualifying.length);
  const race = d.races.find((r) => r.round === route.round) || lastDone || d.races[0];

  const tabs = [['qualifying', t('round.qualifying')]];
  if (race.hasSprint) tabs.push(['sprint', t('round.sprint')]);
  tabs.push(['race', t('round.race')]);
  // 輪胎資料（OpenF1）從 2023 年才有，而且比賽要比完才有意義
  if (race.completed && d.season >= TYRE_DATA_FROM) tabs.push(['tyres', t('round.tyres')]);
  let tab = route.tab;
  if (!tabs.some(([k]) => k === tab)) tab = race.completed ? 'race' : 'qualifying';

  const idx = d.races.indexOf(race);
  const prev = d.races[idx - 1];
  const next = d.races[idx + 1];
  const start = toDate(race.date, race.time);

  let body;
  if (tab === 'qualifying') body = qualifyingTable(race.qualifying);
  else if (tab === 'sprint') body = resultTable(race.sprint, true);
  else if (tab === 'tyres') body = `<div id="tyre-chart" data-round="${race.round}"><div class="loading"><div class="spinner"></div><p>${t('round.loadingTyres')}</p></div></div>`;
  else body = resultTable(race.results, false);
  if (body && tab === 'race' && race.provisional) {
    body = `<p class="muted small">${t('round.provisional')}</p>${body}`;
  }
  if (!body) {
    body = `<div class="empty">
      <p>${start > new Date() ? t('round.notStarted') : t('round.notPublished')}</p>
      <a class="btn" href="#schedule/${race.round}">${t('round.viewSchedule')}</a></div>`;
  }

  $view.innerHTML = `
    ${viewHead(t('round.title', { season: d.season }), t('round.hint'))}
    <article class="card">
      <div class="round-nav">
        ${prev ? `<a class="btn" href="#round/${prev.round}/${tab}" aria-label="${t('round.prev')}">‹</a>` : '<span class="btn disabled">‹</span>'}
        <select id="round-select" aria-label="${t('round.select')}">${d.races.map((r) => `
          <option value="${r.round}" ${r === race ? 'selected' : ''}>R${r.round} · ${countryFlag(r.circuit?.Location?.country)} ${esc(r.name)}</option>`).join('')}
        </select>
        ${next ? `<a class="btn" href="#round/${next.round}/${tab}" aria-label="${t('round.next')}">›</a>` : '<span class="btn disabled">›</span>'}
      </div>
      <p class="muted round-meta">🏟 ${circuitLink(race.circuit, d.season)} · ${esc(race.circuit?.Location?.locality || '')}, ${esc(race.circuit?.Location?.country || '')} · ${t('round.raceAt', { when: formatDateTime(start) })}</p>
      <div class="subtabs" role="tablist">${tabs.map(([k, label]) => `
        <a role="tab" href="#round/${race.round}/${k}" class="${k === tab ? 'active' : ''}" aria-selected="${k === tab}">${label}</a>`).join('')}
      </div>
      ${body}
    </article>
    ${episodeCard(race, next)}`;

  if (tab === 'tyres') loadTyreChart(race);

  document.getElementById('round-select').addEventListener('change', (e) => {
    location.hash = `round/${e.target.value}/${tab}`;
  });
  return race.round;
}

/**
 * 這一站的 podcast 單集。節目固定在賽後上架，所以用時間對應：
 * 正賽開始之後、下一站正賽之前（最多 10 天）上架的「EP###」就是這一站的賽後聊天。
 * EP00 前導集和 SP（特別篇）不算。
 */
function episodeCard(race, nextInCalendar) {
  const start = toDate(race.date, race.time);
  const limit = Math.min(start.getTime() + 10 * 86400000, toDate(nextInCalendar?.date, nextInCalendar?.time)?.getTime() ?? Infinity);
  const ep = state.podcast?.episodes?.find((e) => {
    const at = new Date(e.date).getTime();
    return /^EP0*[1-9]/.test(e.title) && at > start.getTime() && at < limit;
  });
  if (!ep) return '';
  return `<a class="card episode" href="${esc(ep.url)}" target="_blank" rel="noopener">
    <span class="podcast-icon" aria-hidden="true">🎧</span>
    <span><small class="muted">${t('podcast.thisRace')}</small><b>${esc(ep.title)}</b></span>
    <span class="more">${t('podcast.listen')}</span></a>`;
}

/** 輪胎資料要另外向 OpenF1 抓，所以先顯示「載入中」，抓到後再畫圖 */
async function loadTyreChart(race) {
  const season = state.data.season;
  // 抓資料要一點時間，期間使用者可能已經切到別頁；畫之前確認還在同一站的輪胎分頁
  const target = () => {
    const el = document.getElementById('tyre-chart');
    return el && Number(el.dataset.round) === race.round ? el : null;
  };
  try {
    const data = await loadTyreStints(season, race);
    const el = target();
    if (!el) return;
    if (!data) {
      el.innerHTML = `<p class="muted">${t('round.noTyres')}</p>`;
      return;
    }
    renderTyreStrategy(el, race.results, data.stints, season);
  } catch (err) {
    console.error(err);
    const el = target();
    if (!el) return;
    el.innerHTML = err.code === 'LIVE_SESSION'
      ? `<div class="empty"><p>${t('round.liveSession')}</p>
        <p class="muted small">${t('round.liveSessionNote')}</p></div>`
      : `<div class="empty"><p>${t('round.tyresFailed', { msg: esc(err.message) })}</p>
        <p class="muted small">${t('round.tryLater')}</p></div>`;
  }
}

// 非數字的名次代碼（API 用字母表示）
const POS_CODE = { R: 'DNF', D: 'DSQ', E: 'EX', W: 'DNS', F: 'DNQ', N: 'NC' };

function resultTable(rows, isSprint) {
  if (!rows.length) return '';
  const fastest = rows.find((r) => r.FastestLap?.rank === '1');
  return `
    ${fastest ? `<p class="fastest-note">${t('round.fastest', {
      driver: driverLink(fastest.Driver, state.data.season),
      time: esc(fastest.FastestLap.Time?.time),
      lap: esc(fastest.FastestLap.lap),
    })}</p>` : ''}
    <div class="table-wrap"><table class="data results">
    <thead><tr><th class="num">${t('table.pos')}</th><th>${t('table.driver')}</th><th class="hide-sm">${t('table.team')}</th><th class="num hide-sm">${t('round.grid')}</th><th class="num hide-sm">${t('round.change')}</th>
      <th class="num hide-sm">${t('round.laps')}</th><th>${t('round.timeGap')}</th>${isSprint ? '' : `<th class="hide-sm">${t('round.fastestLap')}</th>`}<th class="num">${t('round.scored')}</th></tr></thead>
    <tbody>${rows.map((r) => {
      const grid = Number(r.grid);
      const pos = Number(r.position);
      const classified = /^\d+$/.test(r.positionText);
      let change = '';
      if (classified && grid > 0) {
        const diff = grid - pos;
        change = diff > 0 ? `<span class="up">▲${diff}</span>` : diff < 0 ? `<span class="down">▼${-diff}</span>` : '<span class="muted">—</span>';
      }
      const finished = isFinished(r.status);
      // 被套圈的車手，API 的 Time 是「衝線時間差」，看起來會比同圈的人還近，所以改顯示落後幾圈。
      // 退賽的人偶爾也帶有 Time，同樣不能當成差距。
      const behind = finished ? lapsBehind(r, rows[0]) : 0;
      const gridText = grid === 0 ? `<span class="muted small">${t('round.pitLane')}</span>` : grid;
      const timeCell = behind
        ? `<span class="muted">${t('round.lapsBehind', { n: behind })}</span>`
        : r.Time?.time && finished
        ? esc(r.Time.time)
        : `<span class="${finished ? 'muted' : 'dnf'}">${esc(statusText(r.status))}</span>`;
      const fl = r.FastestLap;
      return `<tr class="${pos <= 3 && classified ? `top${pos}` : ''}">
        <td class="num pos">${classified ? esc(r.positionText) : `<span class="dnf" title="${esc(statusText(r.status))}">${POS_CODE[r.positionText] || esc(r.positionText)}</span>`}</td>
        <td><span class="car-no">${esc(r.number)}</span><span class="only-sm-inline team-dot" style="--c:${teamColor(r.Constructor.constructorId)}"></span>${driverLink(r.Driver, state.data.season)}
          <small class="only-sm sub">${t('round.gridShort')} ${gridText} ${change}</small></td>
        <td class="hide-sm">${teamLink(r.Constructor, state.data.season)}</td>
        <td class="num hide-sm">${gridText}</td>
        <td class="num hide-sm">${change}</td>
        <td class="num hide-sm">${esc(r.laps)}</td>
        <td class="mono">${timeCell}</td>
        ${isSprint ? '' : `<td class="mono hide-sm ${fl?.rank === '1' ? 'purple' : ''}">${esc(fl?.Time?.time || '')}</td>`}
        <td class="num pts"><b>${Number(r.points) ? esc(r.points) : ''}</b></td>
      </tr>`;
    }).join('')}</tbody></table></div>`;
}

function qualifyingTable(rows) {
  if (!rows.length) return '';
  // 每一節（Q1/Q2/Q3）找出最快時間，用紫色標示（F1 轉播的慣例）
  const best = {};
  for (const q of ['Q1', 'Q2', 'Q3']) {
    const times = rows.map((r) => lapToMs(r[q])).filter(Boolean);
    best[q] = times.length ? Math.min(...times) : null;
  }
  const bestOf = (r) => lapToMs(r.Q3) || lapToMs(r.Q2) || lapToMs(r.Q1);
  const pole = bestOf(rows[0]);
  const cell = (r, q) => {
    const ms = lapToMs(r[q]);
    return `<td class="mono ${ms && ms === best[q] ? 'purple' : ''}">${esc(r[q] || '')}</td>`;
  };
  return `<p class="muted small">${t('round.qualiNote')}</p>
    <div class="table-wrap"><table class="data results quali">
    <thead><tr><th class="num">${t('table.pos')}</th><th>${t('table.driver')}</th><th class="hide-sm">${t('table.team')}</th><th>Q1</th><th>Q2</th><th>Q3</th><th class="num hide-sm">${t('round.gapToPole')}</th></tr></thead>
    <tbody>${rows.map((r) => {
      const best = bestOf(r);
      return `<tr class="${Number(r.position) <= 3 ? `top${r.position}` : ''}">
        <td class="num pos">${esc(r.position)}</td>
        <td><span class="car-no">${esc(r.number)}</span><span class="only-sm-inline team-dot" style="--c:${teamColor(r.Constructor.constructorId)}"></span>${driverLink(r.Driver, state.data.season)}
          <small class="only-sm sub">${best && pole ? formatGap(best - pole) : ''}</small></td>
        <td class="hide-sm">${teamLink(r.Constructor, state.data.season)}</td>
        ${cell(r, 'Q1')}${cell(r, 'Q2')}${cell(r, 'Q3')}
        <td class="num mono muted hide-sm">${best && pole ? formatGap(best - pole) : ''}</td>
      </tr>`;
    }).join('')}</tbody></table></div>`;
}

// ============================================================
// 畫面 5：賽程表
// ============================================================
function viewSchedule(route) {
  const d = state.data;
  const states = raceStates(d.races);
  const now = new Date();
  const labels = { done: t('timeline.done'), pending: t('timeline.pending'), next: t('timeline.next'), todo: t('timeline.todo') };
  const filters = [['all', t('schedule.all')], ['todo', t('timeline.todo')], ['done', t('timeline.done')]];
  const visible = d.races.filter((r, i) => {
    if (state.scheduleFilter === 'done') return states[i] === 'done' || states[i] === 'pending';
    if (state.scheduleFilter === 'todo') return states[i] === 'next' || states[i] === 'todo';
    return true;
  });

  const chips = `<div class="chips">${filters.map(([k, label]) => `
    <button type="button" class="chip ${state.scheduleFilter === k ? 'active' : ''}" data-filter="${k}">${label}</button>`).join('')}
  </div>`;
  $view.innerHTML = `
    ${viewHead(t('schedule.title', { season: d.season }), t('schedule.hint', { tz: esc(userTimeZone()) }), chips)}
    <div class="schedule-list">${visible.map((race) => {
      const st = states[d.races.indexOf(race)];
      const loc = race.circuit?.Location || {};
      return `<article class="card race-card state-${st} ${race.round === route.round ? 'is-target' : ''}" id="race-${race.round}">
        <header>
          <span class="round-badge">R${race.round}</span>
          <div class="race-title">
            <h3>${countryFlag(loc.country)} ${esc(race.name)}</h3>
            <p class="muted small">${circuitLink(race.circuit, d.season)} · ${esc(loc.locality || '')}, ${esc(loc.country || '')}</p>
          </div>
          <span class="state-badge">${labels[st]}</span>
        </header>
        <table class="sessions">${race.sessions.map((s) => {
          const time = toDate(s.date, s.time);
          const past = time && time < now;
          return `<tr class="${past ? 'past' : ''} ${s.key === 'Race' ? 'is-race' : ''}">
            <td>${esc(sessionLabel(s.key))}</td>
            <td>${formatDate(time)}</td>
            <td class="mono">${s.time ? formatTime(time) : t('schedule.timeTbc')}</td>
          </tr>`;
        }).join('')}</table>
        ${st === 'done' ? `<a class="more" href="#round/${race.round}/race">${t('schedule.winner', { driver: esc(driverName(race.results[0].Driver)) })}</a>` : ''}
        ${st === 'next' ? `<p class="countdown small" data-countdown="${toDate(race.date, race.time)?.toISOString() || ''}"></p>` : ''}
      </article>`;
    }).join('') || `<p class="muted">${t('schedule.none')}</p>`}</div>`;

  $view.querySelectorAll('[data-filter]').forEach((btn) => btn.addEventListener('click', () => {
    state.scheduleFilter = btn.dataset.filter;
    render();
  }));

  if (route.round) {
    document.getElementById(`race-${route.round}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  return route.round;
}

// ============================================================
// 畫面 6：賽道 —— 這一季每一站的賽道卡片，點進去看賽道介紹頁
// ============================================================
function viewCircuits() {
  const d = state.data;
  if (!state.circuits) {
    $view.innerHTML = `<div class="loading"><div class="spinner"></div><p>${t('circuits.loading')}</p></div>`;
    return null;
  }
  if (!d.races.length) {
    $view.innerHTML = `<p class="muted">${t('round.noSchedule')}</p>`;
    return null;
  }
  $view.innerHTML = `
    ${viewHead(t('circuits.title', { season: d.season }), t('circuits.hint'))}
    <div class="circuit-grid">${d.races.map((race) => {
      const loc = race.circuit?.Location || {};
      const found = findCircuit(state.circuits, race.circuit?.circuitId, loc.locality);
      const info = found?.info;
      const c = info ? (info[lang] || info.zh) : null;
      const f = info?.facts || {};
      const facts = [
        f.lengthKm ? t('circuit.km', { n: f.lengthKm }) : '',
        f.turns ? t('circuit.turnsCount', { n: f.turns }) : '',
        f.type ? t(`circuit.type.${f.type}`) : '',
      ].filter(Boolean).join(' · ');
      return `<a class="card circuit-card" href="${circuitUrl(race.circuit?.circuitId, d.season)}">
        <div class="circuit-card-top"><span class="round-badge">R${race.round}</span>
          ${trackThumb(state.circuitMaps[race.circuit?.circuitId] || (found && state.circuitMaps[found.id]))}</div>
        <h3>${countryFlag(loc.country)} ${esc(race.circuit?.circuitName || race.name)}</h3>
        <p class="muted small">${esc(loc.locality || '')}, ${esc(loc.country || '')} · ${formatDate(toDate(race.date, race.time))}</p>
        ${facts ? `<p class="small circuit-facts">${facts}</p>` : ''}
        <p class="small">${c ? esc(c.tagline) : `<span class="muted">${t('circuits.noInfo')}</span>`}</p>
      </a>`;
    }).join('')}</div>`;
  return null;
}

// ============================================================
// 倒數計時：每 30 秒更新畫面上所有 data-countdown 的元素
// ============================================================
function updateCountdowns() {
  document.querySelectorAll('[data-countdown]').forEach((el) => {
    if (el.dataset.countdown) el.textContent = t('countdown.prefix', { time: countdown(new Date(el.dataset.countdown)) });
  });
}

// ============================================================
// 載入資料 + 顯示資料來源狀態
// ============================================================
function showStatus(meta) {
  const time = meta.oldest ? formatDateTime(new Date(meta.oldest)) : '';
  if (meta.snapshotFirst) {
    $status.textContent = t('status.updating', { time: formatDateTime(new Date(meta.snapshotTime)) });
  } else if (meta.archive > 0 && meta.snapshot === 0) {
    $status.textContent = t('status.archive');
  } else if (meta.snapshot > 0) {
    $status.innerHTML = `<span class="warn">${t('status.snapshot', { time: esc(formatDateTime(new Date(meta.snapshotTime))) })}</span>`;
  } else if (meta.live > 0) {
    $status.textContent = t('status.live', { time: formatDateTime(new Date()) });
  } else {
    $status.textContent = t('status.cached', { time });
  }
}

/** 換上新資料；內容沒變就不重畫，免得使用者捲到一半、選單開到一半被打斷 */
function show(data) {
  const { meta, ...rest } = data;
  const key = JSON.stringify(rest);
  showStatus(meta);
  state.data = data;
  if (key === state.dataKey) return;
  state.dataKey = key;
  render();
}

/** 第一次載入：快照和即時資料同時開始，誰先到就先畫誰；即時資料到了一定會蓋過快照 */
async function firstLoad() {
  const wanted = season;
  loadSeasonFromSnapshot(wanted).then((snap) => {
    if (snap && !state.data && season === wanted) show(snap);
  });
  await load();
}

async function load() {
  const wanted = season;
  let data;
  try {
    data = await loadSeason(wanted);
  } catch (err) {
    console.error(err);
    if (season !== wanted) return;
    if (state.data) { // 已經有畫面了（快照或上一次的資料）→ 留著，只提示更新失敗
      $status.innerHTML = `<span class="warn">${t('status.updateFailed')}</span>`;
      return;
    }
    $status.innerHTML = `<span class="warn">${t('status.failed')}</span>`;
    $view.innerHTML = `<div class="empty card"><p>${t('error.fetch', { msg: esc(err.message) })}</p>
      <p class="muted small">${t('error.fetchHint')}</p>
      <button class="btn" type="button" id="retry">${t('common.retry')}</button></div>`;
    document.getElementById('retry').addEventListener('click', () => location.reload());
    return;
  }
  // 畫面錯誤不要被當成「抓資料失敗」，所以 show() 放在 try 外面
  if (season === wanted) show(data);
}

/** 檢查之後兩年的賽程公布了沒，公布了就加進賽季選單，並在首頁賽季的總覽顯示提示 */
async function addFutureSeasons(select) {
  for (let y = homeSeason + 1; y <= LAST_SEASON; y++) {
    const races = await scheduledRaceCount(y);
    if (!races) break; // 明年都還沒公布，後年更不可能
    state.futureSeasons.push({ year: y, races });
    if (![...select.options].some((o) => o.value === String(y))) select.add(new Option(t('schedule.futureOption', { year: y }), String(y)), 0);
  }
  // 總覽頁的提示要等檢查完才知道要不要顯示，所以重畫一次
  if (state.futureSeasons.length && season === homeSeason && parseRoute().view === 'summary') render();
}

/** 賽季下拉選單：首頁賽季 → 1950；網址指定更後面的賽季（分享來的連結）時也放進去 */
function fillSeasonSelect(select) {
  select.replaceChildren();
  if (season > homeSeason) select.add(new Option(t('schedule.futureOption', { year: season }), String(season), false, true));
  for (let y = homeSeason; y >= FIRST_SEASON; y--) {
    select.add(new Option(String(y), String(y), false, y === season));
  }
}

/** 新賽季還沒開始時，總覽要放上一季的冠軍 */
async function loadLastChampions() {
  if (!state.data || state.data.races.some((r) => r.completed) || !state.data.races.length) return;
  state.lastChampions = await loadFinalLeaders(season - 1);
  if (parseRoute().view === 'summary') render();
}

async function init() {
  // 先把 HTML 裡固定的文字換成目前語言（頁尾的 #tz 也是在這裡產生的）
  applyStatic();
  const desc = document.querySelector('meta[name="description"]');
  if (desc) desc.content = t('site.description');
  const select = document.getElementById('season-select');
  select.addEventListener('change', () => {
    // 換賽季 = 換網址參數，頁面重新載入；保留目前的分頁 hash（分站編號可能不存在，路由會自動處理）
    const view = parseRoute().view;
    location.href = `?season=${select.value}#${view}`;
  });

  document.getElementById('tz').textContent = userTimeZone();
  document.getElementById('refresh-btn').addEventListener('click', async () => {
    clearCache(`/${season}/`);
    $status.textContent = t('status.refreshing');
    await load();
  });

  window.addEventListener('hashchange', render);
  // 視窗大小改變（例如手機轉橫向）時，重畫走勢圖以符合新寬度
  let resizeTimer;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      const el = document.getElementById('points-chart');
      if (el && state.data) renderPointsChart(el, state.data);
    }, 200);
  });
  setInterval(updateCountdowns, 30 * 1000);

  // 還沒比完的賽季：頁面開著的時候每 10 分鐘自動更新一次
  setInterval(() => { if (state.data && !isSeasonOver(state.data)) load(); }, 10 * 60 * 1000);

  // 賽道介紹是本站自己的檔案，跟 API 無關，可以同時載入；載入完如果正在看「賽道」分頁就重畫
  Promise.all([loadCircuits(), loadCircuitMaps()]).then(([circuits, maps]) => {
    state.circuits = circuits;
    state.circuitMaps = maps;
    if (parseRoute().view === 'circuits') render();
  });
  loadPodcast().then((podcast) => {
    state.podcast = podcast;
    if (podcast && parseRoute().view === 'round') render();
  });

  // 首頁要看哪一季：先相信快照（同一個網站上的檔案，很快），再向 API 確認一次
  homeSeason = (await snapshotSeason()) || CURRENT_YEAR;
  const start = () => {
    season = requestedSeason || homeSeason;
    fillSeasonSelect(select);
    document.title = t('site.titleSeason', { season });
    return firstLoad();
  };
  let loading = start();
  const confirmed = await resolveDefaultSeason();
  if (confirmed && confirmed !== homeSeason) { // 快照之後，新賽程剛好公布了（或剛跨年）
    homeSeason = confirmed;
    if (!requestedSeason) {
      state.data = null;
      state.dataKey = null;
      loading = start();
    } else {
      fillSeasonSelect(select);
    }
  }
  // 主要資料載入完再做次要的查詢，避免互相搶請求額度
  await loading;
  await loadLastChampions();
  await addFutureSeasons(select);
}

init();
