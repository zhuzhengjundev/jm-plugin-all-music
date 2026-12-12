// Qishui/Soda (汽水音乐): the anonymous search endpoint is unreliable and the
// official playback API needs an account. What does work is the public share
// page, which exposes a streaming URL for known track ids.

import { getJSON, getText, qs, clean, unavailable } from './http.js';

const SEARCH = 'https://api.qishui.com/luna/search/track';
const SHARE = 'https://music.douyin.com/qishui/share/track';
const ANDROID = {
  device_platform: 'android',
  os: 'android',
  ssmix: 'a',
  channel: 'xiaomi_8478_64',
  aid: '386088',
  app_name: 'luna',
  version_code: '100198030',
  version_name: '19.8.0',
  manifest_version_code: '100198030',
  update_version_code: '100198030',
  resolution: '1080*1920',
  dpi: '480',
  device_type: 'ABR-AL80',
  device_brand: 'HUAWEI',
  language: 'zh',
  os_api: '35',
  os_version: '15',
  ac: 'wifi',
  device_model: 'ABR-AL80',
  package: 'com.luna.music',
};
const H = { Referer: 'https://music.douyin.com/' };

function trackOf(item) {
  return item?.entity?.track || item?.track || item;
}

function coverOf(track) {
  const cover = track?.album?.url_cover || {};
  const base = String((cover.urls || [])[0] || cover.uri || '');
  return base ? `${base}~c5_500x500.jpg` : '';
}

function durationOf(value) {
  const n = Number(value || 0);
  if (!n) return undefined;
  return n > 10000 ? n : n * 1000;
}

export async function search(query, limit) {
  const payload = await getJSON(`${SEARCH}?${qs({
    ...ANDROID,
    q: query,
    cursor: 0,
    count: limit,
    _rticket: String(Date.now()),
  })}`, { timeout: 15000, headers: { Referer: 'https://www.qishui.com/' } }).catch(() => null);

  const groups = payload?.result_groups || [];
  const items = groups.flatMap((group) => group?.data || []);
  return items
    .map(trackOf)
    .filter((track) => track?.id)
    .slice(0, limit)
    .map((track) => ({
      id: `sd:${track.id}`,
      name: clean(track.name) || '未知曲目',
      artists: (track.artists || [])
        .filter((artist) => artist?.name)
        .map((artist) => ({ id: '', name: clean(artist.name) })),
      album: { id: '', name: clean(track.album?.name) || '', imageUrl: coverOf(track) },
      duration: durationOf(track.duration),
    }));
}

async function sharePage(trackId) {
  const html = await getText(`${SHARE}?${qs({ track_id: trackId })}`, {
    headers: {
      ...H,
      'User-Agent':
        'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1',
    },
    timeout: 15000,
  });
  const at = html.indexOf('_ROUTER_DATA');
  if (at < 0) return {};
  const start = html.indexOf('{', at);
  if (start < 0) return {};
  // Balanced-brace scan: the payload embeds nested objects and strings.
  let depth = 0;
  let inString = false;
  let escaped = false;
  let end = -1;
  for (let i = start; i < html.length; i++) {
    const c = html[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    else if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) {
        end = i + 1;
        break;
      }
    }
  }
  if (end < 0) return {};
  try {
    return JSON.parse(html.slice(start, end));
  } catch {
    return {};
  }
}

function decodeUrl(value) {
  return String(value || '')
    .replace(/\\u002F/g, '/')
    .replace(/%7C/gi, '|')
    .replace(/%3D/gi, '=');
}

function lrcFrom(sentences) {
  const lines = [];
  for (const sentence of sentences || []) {
    if (!sentence) continue;
    const ms = Number(sentence.startMs || 0);
    const minutes = String(Math.floor(ms / 60000)).padStart(2, '0');
    const rest = String(Math.floor((ms % 60000) / 1000)).padStart(2, '0');
    const text = (sentence.words || []).map((word) => word?.text || '').join('').trim();
    if (text) lines.push(`[${minutes}:${rest}.${String(ms % 1000).padStart(3, '0')}]${text}`);
  }
  return lines.join('\n');
}

export async function stream(id) {
  const data = await sharePage(id.slice(3));
  const url = decodeUrl(data?.loaderData?.track_page?.audioWithLyricsOption?.url);
  if (!/^https?:/.test(url)) throw unavailable('汽水这首没有公开试听地址');
  return { url, type: 'mp3', headers: H };
}

export async function lyrics(id) {
  const data = await sharePage(id.slice(3));
  const sentences = data?.loaderData?.track_page?.audioWithLyricsOption?.lyrics?.sentences || [];
  const lrc = lrcFrom(sentences);
  return lrc.trim() ? { lrc } : {};
}
