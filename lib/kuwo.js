// Kuwo Music: the public r.s search endpoint and the lyric page.
// Audio itself is resolved by gateway.js.

import { getJSON, qs, kuwoItems } from './http.js';

const SEARCH = 'http://search.kuwo.cn/r.s';
const LYRIC = 'https://m.kuwo.cn/newh5/singles/songinfoandlrc';
const FIELDS = [
  'DC_TARGETID',
  'MUSICRID',
  'SONGNAME',
  'NAME',
  'ARTIST',
  'ALBUM',
  'DURATION',
  'FORMATS',
  'web_albumpic_short',
  'PICPATH',
];

function cover(item) {
  const pic = item.web_albumpic_short || item.PICPATH || '';
  if (!pic) return '';
  return /^https?:/.test(pic) ? pic : `https://img1.kuwo.cn/star/albumcover/${pic.replace(/^\/+/, '')}`;
}

export async function search(query, limit) {
  const text = await fetch(
    `${SEARCH}?${qs({
      all: query,
      ft: 'music',
      itemset: 'web_2013',
      client: 'kt',
      pn: 0,
      rn: limit,
      rformat: 'json',
      encoding: 'utf8',
    })}`,
    {
      headers: {
        Referer: 'http://www.kuwo.cn/',
        'User-Agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/126 Mobile Safari/537.36',
      },
      signal: AbortSignal.timeout(15000),
    },
  ).then((r) => {
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.text();
  });

  // Kuwo answers with single-quoted pseudo-JSON, so it is parsed by hand.
  return kuwoItems(text, FIELDS)
    .map((item) => {
      const rid = String(item.DC_TARGETID || item.MUSICRID || '').replace('MUSIC_', '');
      if (!rid) return null;
      return {
        id: `kw:${rid}`,
        name: item.SONGNAME || item.NAME || '未知曲目',
        artists: [{ id: '', name: item.ARTIST || '未知艺人' }],
        album: { id: '', name: item.ALBUM || '', imageUrl: cover(item) },
        duration: Number(item.DURATION || 0) > 0 ? Number(item.DURATION) * 1000 : undefined,
      };
    })
    .filter(Boolean);
}

export async function lyrics(rid) {
  const payload = await getJSON(`${LYRIC}?${qs({ musicId: rid })}`, {
    headers: { Referer: `https://m.kuwo.cn/yinyue/${rid}` },
    timeout: 15000,
  }).catch(() => null);
  const lines = payload?.data?.lrclist || [];
  if (!lines.length) return {};
  const rendered = [];
  for (const line of lines) {
    const seconds = Number(line.time || 0);
    if (!Number.isFinite(seconds)) continue;
    const minutes = Math.floor(seconds / 60);
    const rest = (seconds - minutes * 60).toFixed(2).padStart(5, '0');
    rendered.push(`[${String(minutes).padStart(2, '0')}:${rest}]${String(line.line || '').trim()}`);
  }
  const lrc = rendered.join('\n');
  return lrc.trim() ? { lrc } : {};
}
