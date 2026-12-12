// jm-plugin-all-music for YesPlayMusic / JMusic.
//
// Catalog: NetEase Cloud Music (home, album, artist, playlist, lyrics), the
// same anonymous endpoints the app itself uses. Every other source only
// contributes to track search and plays from itself, mirroring the domestic
// sources that musicdl supports: Migu, Qianqian, Kugou, QQ, Qishui/Soda,
// Bilibili, StreetVoice, 5sing and Bodian.
//
// Ids carry their source ("mg:600929…", "qq:0039MnYb0qxYhV"…), which is all
// stream() and lyrics() need to route a request. Local playlists and Liked
// Songs live in host.storage (see lib/store.js).

import * as ne from './lib/netease.js';
import * as kw from './lib/kuwo.js';
import * as migu from './lib/migu.js';
import * as qianqian from './lib/qianqian.js';
import * as kugou from './lib/kugou.js';
import * as qq from './lib/qq.js';
import * as soda from './lib/soda.js';
import * as bilibili from './lib/bilibili.js';
import * as streetvoice from './lib/streetvoice.js';
import * as five from './lib/extra.js';
import * as bodian from './lib/bodian.js';
import * as store from './lib/store.js';
import { streamNetease, streamKuwo, resetRoutes } from './lib/gateway.js';
import { unavailable } from './lib/http.js';

const QUALITIES = ['standard', 'high', 'lossless'];

/** The plugin setting wins over the quality the player asked for. */
function qualityOf(requested) {
  const pref = host.setting('quality');
  if (QUALITIES.includes(pref)) return pref;
  return QUALITIES.includes(requested) ? requested : 'high';
}

function split(id) {
  const at = String(id).indexOf(':');
  return at < 0 ? [String(id), ''] : [String(id).slice(0, at), String(id).slice(at + 1)];
}

/**
 * Caps how long an optional source may hold up the search page. A host that
 * cannot reach a service usually hangs on connect instead of failing, and
 * `AbortSignal` is not honoured everywhere.
 */
function bounded(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms)),
  ]);
}

// Each entry says how to search, play and fetch lyrics for one id scheme.
const SOURCES = {
  mg: {
    setting: 'src_migu',
    limit: 6,
    search: migu.search,
    stream: (id, quality, track) => migu.stream(id, quality, track),
    lyrics: (id, track) => migu.lyrics(id, track),
  },
  q1: {
    setting: 'src_qianqian',
    limit: 5,
    search: qianqian.search,
    stream: qianqian.stream,
    lyrics: qianqian.lyrics,
  },
  kg: {
    setting: 'src_kugou',
    limit: 5,
    search: kugou.search,
    stream: kugou.stream,
    lyrics: kugou.lyrics,
  },
  qq: {
    setting: 'src_qq',
    limit: 5,
    search: qq.search,
    stream: qq.stream,
    lyrics: qq.lyrics,
  },
  sd: {
    setting: 'src_soda',
    limit: 4,
    search: soda.search,
    stream: soda.stream,
    lyrics: soda.lyrics,
  },
  bi: {
    setting: 'src_bilibili',
    limit: 4,
    search: bilibili.search,
    stream: bilibili.stream,
  },
  sv: {
    setting: 'src_streetvoice',
    limit: 4,
    search: streetvoice.search,
    stream: streetvoice.stream,
    lyrics: streetvoice.lyrics,
  },
  '5s': {
    setting: 'src_5sing',
    limit: 5,
    search: five.search,
    stream: (id) => five.stream(id),
    lyrics: (id) => five.lyrics(id),
  },
  bd: {
    setting: 'src_bodian',
    limit: 5,
    search: bodian.search,
    stream: bodian.stream,
    lyrics: bodian.lyrics,
  },
};

/** Per-source switches are selects: an empty value means enabled. */
function enabled(scheme) {
  try {
    return host.setting(SOURCES[scheme].setting) !== 'off';
  } catch {
    return true;
  }
}

function fallbackEnabled() {
  try {
    return host.setting('fallback') !== 'off';
  } catch {
    return true;
  }
}

// ───────────── Discovery ─────────────

export async function home() {
  const browse = await ne.home();
  for (const section of browse.sections) {
    if (section.tracks) store.indexTracks(section.tracks);
  }
  return {
    sections: browse.sections.map((section) => ({
      ...section,
      title: section.title ? host.t(section.title) : undefined,
    })),
  };
}

export async function search({ query, kind = 'tracks', offset = 0 }) {
  const text = String(query || '').trim();
  if (!text) return { tracks: [] };

  if (kind === 'albums' || kind === 'artists' || kind === 'playlists') {
    return ne.search(text, kind, offset);
  }

  let main;
  try {
    main = await ne.search(text, 'tracks', offset);
  } catch {
    main = { tracks: [], more: false };
  }
  // The extra sources only have a first page; paging stays NetEase-only.
  if (offset > 0) {
    store.indexTracks(main.tracks);
    return main;
  }

  const schemes = Object.keys(SOURCES).filter(enabled);
  const lists = await Promise.all(
    schemes.map((scheme) =>
      bounded(SOURCES[scheme].search(text, SOURCES[scheme].limit), 6000)
        .then((list) => (Array.isArray(list) ? list : []))
        .catch(() => []),
    ),
  );
  const tracks = [...main.tracks, ...lists.flat()];
  store.indexTracks(tracks);
  return { tracks, more: main.more };
}

// ───────────── Detail pages ─────────────

export async function album({ id }) {
  const detail = await ne.album(id);
  store.indexTracks(detail.tracks);
  return detail;
}

export async function artist({ id }) {
  const detail = await ne.artist(id);
  store.indexTracks(detail.tracks);
  return detail;
}

export async function playlist({ id }) {
  if (id === store.LIKED_ID || String(id).startsWith('lp:')) {
    const local = store.detail(id);
    if (!local) throw unavailable('这个歌单已经不存在了');
    return local;
  }
  const detail = await ne.playlist(id);
  store.indexTracks(detail.tracks);
  return detail;
}

// ───────────── Local playlists and likes ─────────────

export function playlists() {
  const liked = store.likedPlaylist();
  return [...(liked ? [liked] : []), ...store.all().map(store.toPublic)];
}

export const createPlaylist = ({ name }) => store.create(name);
export const renamePlaylist = ({ id, name }) => store.rename(id, name);
export const deletePlaylist = ({ id }) => store.remove(id);
export const addToPlaylist = ({ id, trackIds }) => store.addTracks(id, trackIds);
export const removeFromPlaylist = ({ id, trackIds }) => store.removeTracks(id, trackIds);
export const movePlaylistTrack = ({ id, from, to }) => store.moveTrack(id, from, to);

export const liked = ({ offset = 0 }) => store.likedPage(offset);
export const isLiked = ({ ids }) => store.isLiked(ids);
export const like = ({ id, on }) => store.setLiked(id, on);

// ───────────── Cross-source playback fallback ─────────────

function loose(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[（(\[【].*?[）)\]】]/g, '')
    .replace(/[^\u4e00-\u9fffa-z0-9]+/g, '');
}

function sameTitle(want, got) {
  return !!want && !!got && (got.includes(want) || want.includes(got));
}

/**
 * When a source cannot serve its own track, the same title is looked up on
 * Kuwo and then QQ Music. Both are searched through their public endpoints and
 * verified before being returned.
 */
async function playElsewhere(track, quality, exclude) {
  if (!track?.name) return null;
  const query = [track.name, track.artists?.[0]?.name].filter(Boolean).join(' ').trim();
  if (!query) return null;
  const want = loose(track.name);

  if (exclude !== 'kw') {
    const list = await bounded(kw.search(query, 6), 6000).catch(() => []);
    for (const candidate of list) {
      if (!sameTitle(want, loose(candidate.name))) continue;
      try {
        return await streamKuwo(candidate.id.slice(3), quality);
      } catch {
        // Try the next candidate.
      }
    }
  }

  if (exclude !== 'qq' && enabled('qq')) {
    const list = await bounded(qq.search(query, 6), 6000).catch(() => []);
    for (const candidate of list) {
      if (!sameTitle(want, loose(candidate.name))) continue;
      try {
        return await qq.stream(candidate.id, quality);
      } catch {
        // Try the next candidate.
      }
    }
  }
  return null;
}

// ───────────── Playback ─────────────

async function play(id, quality) {
  const [scheme, rest] = split(id);
  const track = store.trackById(id);

  if (scheme === 'ne') {
    try {
      return await streamNetease(rest, quality);
    } catch (e) {
      const fallback = fallbackEnabled() ? await playElsewhere(track, quality, 'ne') : null;
      if (fallback) return fallback;
      throw e;
    }
  }
  if (scheme === 'kw') return streamKuwo(rest, quality);

  const source = SOURCES[scheme];
  if (!source) throw unavailable('未知音源');
  try {
    return await source.stream(id, quality, track);
  } catch (e) {
    const fallback = fallbackEnabled() ? await playElsewhere(track, quality, scheme) : null;
    if (fallback) return fallback;
    throw e;
  }
}

export async function stream({ id, quality }) {
  return play(String(id), qualityOf(quality));
}

export async function lyrics({ id }) {
  const [scheme, rest] = split(id);
  if (scheme === 'ne') return ne.lyrics(rest);
  if (scheme === 'kw') return kw.lyrics(rest);
  const source = SOURCES[scheme];
  if (!source?.lyrics) return {};
  try {
    return await source.lyrics(id, store.trackById(id));
  } catch {
    return {};
  }
}

// ───────────── Self-test ─────────────

// Fixed, verified samples for the two routes every install uses.
const SAMPLES = { 'GD 音乐台（网易云音频）': 'ne:347230', '酷我': 'kw:51685512' };
const PROBE = '晴天';

export async function testConnection({ settings } = {}) {
  const quality = settings?.quality || 'high';
  const results = [];
  // The self-test doubles as a reset, so a route stuck in cool-down recovers.
  resetRoutes();
  for (const [label, id] of Object.entries(SAMPLES)) {
    try {
      await play(id, quality);
      results.push(`${label} ✓`);
    } catch (e) {
      results.push(`${label} ✗ ${String(e?.message || '').slice(0, 40)}`);
    }
  }
  const schemes = Object.keys(SOURCES).filter(enabled);
  const checks = await Promise.all(
    schemes.map((scheme) =>
      bounded(SOURCES[scheme].search(PROBE, 1), 7000)
        .then((list) => (Array.isArray(list) ? (list.length ? '✓' : '空') : '✗'))
        .catch(() => '✗'),
    ),
  );
  const map = schemes.map((scheme, i) => `${scheme} ${checks[i]}`).join(' ');
  return `${results.join(' · ')} · 搜索源：${map}`;
}
