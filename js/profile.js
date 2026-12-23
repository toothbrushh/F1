// ============================================================
// profile.js — 車手 / 車隊介紹頁（driver.html 與 team.html 共用）
// 頁面用 <body data-kind="driver|team"> 告訴這支程式要畫哪一種
// 網址參數 ?id=hamilton&season=2026 決定要顯示誰
// ============================================================
import { loadDriverProfile, loadTeamProfile, loadLocalProfile, loadStories } from './api.js';
import { avatar, hydratePhotos } from './photos.js';
import {
  esc, nationalityFlag, countryFlag, teamColor, teamLink, driverLink, driverName, formatFullDate,
} from './utils.js';
import { t, lang, applyStatic } from './i18n.js';

const params = new URLSearchParams(location.search);
const id = params.get('id') || '';
const season = Number(params.get('season')) || new Date().getFullYear();
const kind = document.body.dataset.kind;
const $root = document.getElementById('profile');

applyStatic();
document.title = t(kind === 'driver' ? 'profile.driverPage' : 'profile.teamPage');

document.querySelectorAll('[data-back]').forEach((a) => {
  a.href = `./?season=${season}#${kind === 'driver' ? 'drivers' : 'teams'}`;
  a.textContent = t('profile.back', { season });
});

// 只有「已經結束」的賽季拿第一才算冠軍（還在比的賽季，第一名只是暫時領先）。
// 冠軍名單（champions）在最後一站比完後就會收錄那一季，不必等到跨年。
const isChampion = (p, h) => (p.champions?.[h.season]
  ? p.champions[h.season] === id
  : h.position === '1' && h.season < new Date().getFullYear());

function truncatedNote(p) {
  return p.historyTruncated ? `<p class="muted small">${t('profile.truncated')}</p>` : '';
}

function statCard(label, value, note = '') {
  return `<div class="stat"><b>${value ?? '—'}</b><span>${label}</span>${note ? `<small>${note}</small>` : ''}</div>`;
}

/** 故事區塊：內容來自 data/stories.json（中文）或 data/stories.en.json（英文） */
function storyBlock(story, wikiUrl, name) {
  const wiki = wikiUrl ? `<a class="more" href="${esc(wikiUrl)}" target="_blank" rel="noopener">${t('profile.wiki')}</a>` : '';
  if (!story) { // 還沒寫的話，到 data/stories.json（英文是 stories.en.json）加上去就會出現
    return `<article class="card story"><h2>${t('profile.story')}</h2>
      <p class="muted">${t('profile.noStory', { name: esc(name) })}</p>${wiki}</article>`;
  }
  return `<article class="card story">
    <h2>${t('profile.story')}${story.nickname ? ` <small>${t('profile.nickname', { nick: esc(story.nickname) })}</small>` : ''}</h2>
    ${story.tagline ? `<p class="tagline">${esc(story.tagline)}</p>` : ''}
    ${(story.paragraphs || []).map((p) => `<p>${esc(p)}</p>`).join('')}
    ${story.highlights?.length ? `<h3>${t('profile.highlights')}</h3><ul class="highlights">${story.highlights.map((h) => `<li>${esc(h)}</li>`).join('')}</ul>` : ''}
    ${wiki}
  </article>`;
}

/** 本季每站名次的小方塊 */
function seasonStrip(races, pickRows) {
  if (!races.length) return `<p class="muted">${t('profile.noRaces')}</p>`;
  return `<div class="result-strip">${races.map((race) => {
    const rows = pickRows(race);
    return rows.map((r) => {
      const pos = Number(r.position);
      const classified = /^\d+$/.test(r.positionText);
      const cls = !classified ? 'dnf' : pos === 1 ? 'p1' : pos <= 3 ? 'pod' : Number(r.points) > 0 ? 'pts' : '';
      return `<a class="strip-cell ${cls}" href="./?season=${season}#round/${race.round}/race"
        title="${t('profile.stripTip', { round: race.round, race: esc(race.raceName), result: classified ? t('profile.place', { pos }) : esc(r.status), points: esc(r.points) })}">
        <small>R${race.round} ${countryFlag(race.Circuit?.Location?.country)}</small>
        <b>${classified ? `P${pos}` : 'DNF'}</b></a>`;
    }).join('');
  }).join('')}</div>
  <p class="muted small">${t('profile.stripLegend')}</p>`;
}

function renderDriver(p, stories) {
  const d = p.driver;
  const story = stories.drivers?.[stories.aliases?.[id] || id];
  const lastTeam = p.seasonRaces.at(-1)?.Results[0]?.Constructor || p.history.at(-1)?.Constructors?.at(-1);
  const color = teamColor(lastTeam?.constructorId);
  const age = d.dateOfBirth ? Math.floor((Date.now() - new Date(d.dateOfBirth)) / (365.25 * 86400000)) : null;
  document.title = t('profile.driverTitle', { name: driverName(d) });

  const firstSeason = p.firstSeason;
  $root.innerHTML = `
    <section class="hero" style="--c:${color}">
      ${avatar(d.url, driverName(d), 'lg')}
      <div class="hero-text">
        ${d.permanentNumber ? `<span class="hero-no">${esc(d.permanentNumber)}</span>` : ''}
        <p class="muted">${nationalityFlag(d.nationality)} ${esc(d.nationality)}${d.code ? ` · ${esc(d.code)}` : ''}</p>
        <h1>${esc(driverName(d))}</h1>
        <p>${lastTeam ? teamLink(lastTeam, season) : ''}
          ${d.dateOfBirth ? `${t('profile.born', { date: formatFullDate(new Date(d.dateOfBirth)) })}${age ? t('profile.age', { age }) : ''}` : ''}</p>
      </div>
    </section>

    <section class="stats">
      ${statCard(t('profile.titles'), p.stats.titles)}
      ${statCard(t('profile.wins'), p.stats.wins)}
      ${statCard(t('profile.podiums'), p.stats.podiums)}
      ${statCard(t('profile.poles'), p.stats.poles, t('profile.polesNote'))}
      ${statCard(t('profile.starts'), p.stats.starts)}
      ${statCard(t('profile.seasons'), p.stats.seasons)}
    </section>

    ${storyBlock(story, d.url, driverName(d))}

    <article class="card">
      <h2>${t('profile.seasonResults', { season })}</h2>
      ${seasonStrip(p.seasonRaces, (race) => race.Results || [])}
    </article>

    <article class="card">
      <h2>${t('profile.history')}${firstSeason ? t('profile.debut', { year: firstSeason }) : ''}</h2>
      ${truncatedNote(p)}
      <div class="table-wrap"><table class="data">
        <thead><tr><th>${t('profile.season')}</th><th>${t('profile.team')}</th><th class="num">${t('profile.finalPos')}</th><th class="num">${t('table.wins')}</th><th class="num">${t('table.points')}</th></tr></thead>
        <tbody>${[...p.history].reverse().map((h) => `<tr class="${isChampion(p, h) ? 'champion' : ''}">
          <td><a class="name-link" href="./?season=${h.season}#drivers">${h.season}</a></td>
          <td>${(h.Constructors || []).map((c) => teamLink(c, h.season)).join(t('table.listSep'))}</td>
          <td class="num pos">${isChampion(p, h) ? '🏆 ' : ''}${esc(h.positionText || h.position || '—')}</td>
          <td class="num">${esc(h.wins)}</td>
          <td class="num"><b>${esc(h.points)}</b></td>
        </tr>`).join('')}</tbody>
      </table></div>
    </article>`;
}

function renderTeam(p, stories) {
  const team = p.team;
  const story = stories.teams?.[stories.aliases?.[id] || id];
  const color = teamColor(team.constructorId);
  document.title = t('profile.teamTitle', { name: team.name });

  // 本季每站：兩位車手的得分合計
  const perRace = p.seasonRaces.map((race) => ({
    race,
    points: (race.Results || []).reduce((s, r) => s + Number(r.points || 0), 0),
    best: Math.min(...(race.Results || []).map((r) => (/^\d+$/.test(r.positionText) ? Number(r.position) : 99))),
  }));
  const maxPts = Math.max(1, ...perRace.map((x) => x.points));

  $root.innerHTML = `
    <section class="hero team-hero" style="--c:${color}">
      ${avatar(team.url, team.name, 'lg', 'square')}
      <div class="hero-text">
        <p class="muted">${nationalityFlag(team.nationality)} ${esc(team.nationality)}</p>
        <h1>${esc(team.name)}</h1>
        <p>${t('profile.teamDrivers', { season })}${p.drivers.map((d) => `<span class="hero-driver">${avatar(d.url, driverName(d))}${driverLink(d, season)}</span>`).join('') || '—'}</p>
      </div>
    </section>

    <section class="stats">
      ${statCard(t('profile.teamTitles'), p.stats.titles, t('profile.teamTitlesNote'))}
      ${statCard(t('profile.wins'), p.stats.wins)}
      ${statCard(t('profile.poles'), p.stats.poles, t('profile.polesNote'))}
      ${statCard(t('profile.races'), p.stats.races)}
      ${statCard(t('profile.seasons'), p.stats.seasons, p.firstSeason ? t('profile.firstEntry', { year: p.firstSeason }) : '')}
    </section>

    ${storyBlock(story, team.url, team.name)}

    <article class="card">
      <h2>${t('profile.seasonPoints', { season })}</h2>
      ${perRace.length ? `<div class="team-bars">${perRace.map(({ race, points, best }) => `
        <a href="./?season=${season}#round/${race.round}/race" class="tbar" title="${t('profile.teamBarTip', { round: race.round, race: esc(race.raceName), points, best: best === 99 ? '—' : best })}">
          <span class="tbar-val">${points || ''}</span>
          <span class="tbar-fill" style="height:${(points / maxPts) * 100}%;--c:${color}"></span>
          <small>R${race.round}</small>
        </a>`).join('')}</div>` : `<p class="muted">${t('profile.noRaces')}</p>`}
    </article>

    <article class="card">
      <h2>${t('profile.teamHistory')}</h2>
      ${truncatedNote(p)}
      ${p.history.length ? `<div class="table-wrap"><table class="data">
        <thead><tr><th>${t('profile.season')}</th><th class="num">${t('profile.finalPos')}</th><th class="num">${t('table.wins')}</th><th class="num">${t('table.points')}</th></tr></thead>
        <tbody>${[...p.history].reverse().map((h) => `<tr class="${isChampion(p, h) ? 'champion' : ''}">
          <td><a class="name-link" href="./?season=${h.season}#teams">${h.season}</a></td>
          <td class="num pos">${isChampion(p, h) ? '🏆 ' : ''}${esc(h.positionText || h.position || '—')}</td>
          <td class="num">${esc(h.wins)}</td>
          <td class="num"><b>${esc(h.points)}</b></td>
        </tr>`).join('')}</tbody></table></div>` : `<p class="muted">${t('profile.noTeamHistory')}</p>`}
    </article>`;
}

/**
 * 先用本站的檔案畫出來（很快、不受 API 流量限制影響）；
 * 剛比完一站、檔案還沒跟上時，才在背景向 API 要最新的，拿到再換上。
 */
async function main() {
  const isDriver = kind === 'driver';
  const render = isDriver ? renderDriver : renderTeam;
  const [local, stories] = await Promise.all([
    loadLocalProfile(isDriver ? 'drivers' : 'constructors', id, season).catch(() => null), loadStories(lang),
  ]);
  if (local) {
    render(local, stories);
    hydratePhotos($root);
    if (local.fresh) return;
  }
  try {
    const live = await (isDriver ? loadDriverProfile : loadTeamProfile)(id, season);
    if (local) { // API 的參賽季數含只跑練習賽的年份，跟本站「有出賽才算」不同，統一用本站的
      live.stats.seasons = Math.max(local.stats.seasons, new Set([...local.history, ...live.history].map((h) => h.season)).size);
      live.firstSeason = local.firstSeason;
      // API 的 qualifying/1 會把「某一節最快、但最後不是第一」的場次也算進去，數字偏多，所以用本站算的
      live.stats.poles = local.stats.poles;
    }
    render(live, stories);
    hydratePhotos($root);
  } catch (err) {
    if (!local) throw err;
    console.warn('最新資料載入失敗，保留本站的資料', err);
  }
}

main().catch((err) => {
  console.error(err);
  $root.innerHTML = `<div class="card empty"><p>${t('profile.failed', { msg: esc(err.message) })}</p>
    <p class="muted small">${t('profile.failedHint')}</p>
    <button class="btn" type="button" onclick="location.reload()">${t('common.retry')}</button></div>`;
});
