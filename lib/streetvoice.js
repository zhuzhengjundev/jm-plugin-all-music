// StreetVoice (街声): independent Chinese/Taiwanese artists. Search is an HTML
// page, playback is an HLS playlist served through a POST endpoint.

import { getText, getJSON, qs, clean, unavailable } from './http.js';

const SITE = 'https://www.streetvoice.cn';
const H = { Referer: `${SITE}/` };

function between(text, start, end) {
  const from = text.indexOf(start);
  if (from < 0) return '';
  const begin = from + start.length;
  const to = text.indexOf(end, begin);
  return to < 0 ? '' : text.slice(begin, to);
}

function blocks(html) {
  const marker = 'work-item item_box';
  const starts = [];
  for (let i = html.indexOf(marker); i >= 0; i = html.indexOf(marker, i + marker.length)) {
    starts.push(i);
  }
  return starts.map((start, index) => html.slice(start, starts[index + 1] ?? html.length));
}

export async function search(query, limit) {
  const html = await getText(`${SITE}/search/?${qs({ page: 1, q: query, type: 'song' })}`, {
    headers: H,
    timeout: 15000,
  });

  const tracks = [];
  for (const block of blocks(html)) {
    const id = block.match(/data-id="(\d+)"/)?.[1];
    if (!id) continue;
    const title = block.match(/<h4[^>]*>\s*<a href="[^"]*\/songs\/\d+\/">([\s\S]*?)<\/a>/)?.[1];
    const artist = block.match(/<h5[^>]*>\s*<a[^>]*>([\s\S]*?)<\/a>/)?.[1];
    const image = block.match(/<img src="([^"]+)"/)?.[1];
    tracks.push({
      id: `sv:${id}`,
      name: clean(title) || '未知曲目',
      artists: [{ id: '', name: clean(artist) || '街声' }],
      album: { id: '', name: '街声', imageUrl: image || '' },
      duration: undefined,
    });
    if (tracks.length >= limit) break;
  }
  return tracks;
}

async function detail(songId) {
  return getJSON(`${SITE}/api/v5/song/${songId}/?${qs({ _: Date.now() })}`, {
    headers: H,
    timeout: 15000,
  });
}

export async function stream(id) {
  const songId = id.slice(3);
  let response;
  try {
    response = await fetch(`${SITE}/api/v5/song/${songId}/hls/file/`, {
      method: 'POST',
      headers: { ...H, 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw unavailable('街声这首暂时取不到播放地址');
  }
  if (!response.ok) throw unavailable('街声这首暂时取不到播放地址');
  const payload = await response.json().catch(() => ({}));
  const url = String(payload?.file || '');
  if (!/^https?:/.test(url)) throw unavailable('街声这首暂时没有公开音源');
  return { url, type: 'm3u8' };
}

export async function lyrics(id, track) {
  const payload = await detail(id.slice(3)).catch(() => null);
  const lrc = String(payload?.lyrics || track?.lyrics || '').replace(/\r/g, '');
  return lrc.trim() ? { lrc } : {};
}
