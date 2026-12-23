// ============================================================
// podcast.mjs — 由 GitHub Actions 執行，把《彎道之間》的單集清單存成 data/podcast.json
// 新的一集在 Apple Podcasts 上架後，下次自動更新就會出現在對應的分站成績頁。
// （單集怎麼對應到分站：見 js/main.js 的 episodeCard）
//
// 本機執行：node scripts/podcast.mjs
// ============================================================
import { writeFile } from 'node:fs/promises';

const SHOW_ID = 6825404943;
const res = await fetch(`https://itunes.apple.com/lookup?id=${SHOW_ID}&entity=podcastEpisode&limit=200`);
if (!res.ok) throw new Error(`HTTP ${res.status}`);
const { results } = await res.json();

const episodes = results.filter((r) => r.wrapperType === 'podcastEpisode' || r.kind === 'podcast-episode')
  .map((r) => ({
    title: r.trackName,
    date: r.releaseDate,
    url: `https://podcasts.apple.com/us/podcast/id${SHOW_ID}?i=${r.trackId}`,
  }))
  .sort((a, b) => a.date.localeCompare(b.date));

// 查不到單集多半是對方暫時有問題，保留原本的檔案
if (!episodes.length) throw new Error('沒有查到任何單集，保留原本的 data/podcast.json');
await writeFile(new URL('../data/podcast.json', import.meta.url), `${JSON.stringify({ episodes }, null, 1)}\n`);
console.log(`已寫入 data/podcast.json：${episodes.length} 集，最新一集「${episodes.at(-1).title}」`);
