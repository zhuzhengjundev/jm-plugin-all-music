// Qianqian Music (千千音乐, the former Baidu Music): signed search and
// tracklink endpoints. Plenty of its catalog is VIP-only; free previews are
// labelled by the API and still play.

import { getJSON, getText, qs, clean, extOf, md5, unavailable } from './http.js';

const SEARCH = 'https://music.91q.com/v1/search';
const LINK = 'https://music.91q.com/v1/song/tracklink';
const APPID = '16073360';
const SECRET = '0b50b02fd0d73a9c4c8c3a781c30845f';

const H = {
  Accept: '*/*',
  from: 'web',
  Referer: 'https://music.91q.com/player',
};

function sign(params) {
  const stamped = { ...params, timestamp: String(Math.floor(Date.now() / 1000)) };
  const string = Object.keys(stamped)
    .sort()
    .map((key) => `${key}=${stamped[key]}`)
    .join('&');
  return { ...stamped, sign: md5(string + SECRET) };
}

export async function search(query, limit) {
  const payload = await getJSON(`${SEARCH}?${qs(sign({
    word: query,
    type: '1',
    pageNo: '1',
    pageSize: String(limit),
    appid: APPID,
  }))}`, { headers: H, timeout: 15000 });

  const items = payload?.data?.typeTrack || [];
  return items
    .slice(0, limit)
    .filter((item) => item?.TSID)
    .map((item) => ({
      id: `q1:${item.TSID}`,
      name: clean(item.title) || '未知曲目',
      artists: (item.artist || [])
        .filter((singer) => singer?.name)
        .map((singer) => ({ id: `q1-artist:${singer.id || ''}`, name: clean(singer.name) })),
      album: { id: String(item.albumId || ''), name: clean(item.albumTitle) || '', imageUrl: item.pic || '' },
      duration: Number(item.duration || 0) > 0 ? Number(item.duration) * 1000 : undefined,
      lyricUrl: item.lyric || '',
    }));
}

function rateOrder(quality) {
  if (quality === 'lossless') return ['3000', '320', '128', '64'];
  if (quality === 'standard') return ['128', '64', '320'];
  return ['320', '128', '64'];
}

export async function stream(id, quality) {
  const tsid = id.slice(3);
  for (const rate of rateOrder(quality)) {
    let payload;
    try {
      payload = await getJSON(`${LINK}?${qs(sign({ TSID: tsid, appid: APPID, rate }))}`, {
        headers: H,
        timeout: 9000,
      });
    } catch {
      continue;
    }
    const data = payload?.data || {};
    const url = String(data.path || data.trail_audio_info?.path || '');
    if (!/^https?:/.test(url)) continue;
    return {
      url,
      type: extOf(url),
      bitRate: rate === '3000' ? undefined : Number(rate),
    };
  }
  throw unavailable('千千这首没有公开音源（可能是会员曲目）');
}

export async function lyrics(id, track) {
  if (!track?.lyricUrl) return {};
  const text = await getText(track.lyricUrl, { headers: H, timeout: 12000 }).catch(() => '');
  const lrc = String(text || '').replace(/\r/g, '');
  return lrc.trim() ? { lrc } : {};
}
