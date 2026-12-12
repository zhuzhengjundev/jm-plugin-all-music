// Bilibili: video search doubles as a music search. Audio comes from the DASH
// manifest, so playback needs the bilibili Referer and no cookie.

import { getJSON, qs, clean, unavailable } from './http.js';

const API = 'https://api.bilibili.com';
// Bilibili returns 412 to the plugin's default mobile UA; a desktop UA plus the
// Referer is enough, but sending Accept headers breaks it again.
const H = {
  'User-Agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
  Referer: 'https://www.bilibili.com/',
};

function durationMs(value) {
  const parts = String(value || '').split(':').map(Number);
  if (parts.some(Number.isNaN)) return undefined;
  const seconds = parts.reduce((acc, v) => acc * 60 + v, 0);
  return seconds > 0 ? seconds * 1000 : undefined;
}

function picture(url) {
  const text = String(url || '');
  return text.startsWith('//') ? `https:${text}` : text;
}

export async function search(query, limit) {
  const payload = await getJSON(`${API}/x/web-interface/search/type?${qs({
    search_type: 'video',
    keyword: query,
    page: 1,
    page_size: limit,
    platform: 'pc',
  })}`, { headers: H, timeout: 15000 });

  return (payload?.data?.result || [])
    .slice(0, limit)
    .filter((item) => item?.bvid)
    .map((item) => ({
      id: `bi:${item.bvid}`,
      name: clean(item.title) || '未知曲目',
      artists: [{ id: '', name: clean(item.author) || '哔哩哔哩' }],
      album: { id: '', name: '哔哩哔哩', imageUrl: picture(item.pic) },
      duration: durationMs(item.duration),
    }));
}

async function cidOf(bvid) {
  const payload = await getJSON(`${API}/x/web-interface/view?${qs({ bvid })}`, {
    headers: H,
    timeout: 15000,
  });
  const cid = payload?.data?.pages?.[0]?.cid;
  if (!cid) throw unavailable('哔哩哔哩视频不可用');
  return cid;
}

function pickAudio(dash, quality) {
  const plain = [...(dash?.audio || [])].sort((a, b) => a.bandwidth - b.bandwidth);
  const flac = dash?.flac?.audio;
  const dolby = Array.isArray(dash?.dolby?.audio) ? dash.dolby.audio[0] : dash?.dolby?.audio;
  if (quality === 'lossless') return flac || dolby || plain[plain.length - 1];
  if (quality === 'standard') return plain[0];
  // 30280 is 192k; anything above it is usually Dolby.
  return plain.filter((a) => a.id === 30280)[0] || plain[plain.length - 1];
}

export async function stream(id, quality) {
  const bvid = id.slice(3);
  const cid = await cidOf(bvid);
  const payload = await getJSON(`${API}/x/player/playurl?${qs({
    fnval: 16,
    fourk: 1,
    bvid,
    cid,
  })}`, { headers: H, timeout: 15000 });

  const audio = pickAudio(payload?.data?.dash, quality);
  const url = String(audio?.baseUrl || audio?.base_url || '');
  if (!/^https?:/.test(url)) throw unavailable('哔哩哔哩这条视频没有独立音轨');
  const mime = String(audio.mimeType || '');
  return {
    url,
    type: mime.includes('flac') ? 'flac' : mime.includes('mp4') ? 'm4a' : 'mp3',
    bitRate: Math.round(Number(audio.bandwidth || 0) / 1000) || undefined,
    headers: H,
  };
}
