// QQ Music (QQ音乐): search through the public soso CGI, playback through the
// vkeys mirror, which accepts numeric quality ids. Returned URLs are short
// lived, so they are never cached past the plugin's link cache.

import { getJSON, qs, clean, extOf, unavailable } from './http.js';

const SEARCH = 'https://c.y.qq.com/soso/fcgi-bin/client_search_cp';
const LINK = 'https://api.vkeys.cn/music/tencent/song/link';
const LYRIC = 'https://api.vkeys.cn/v2/music/tencent/lyric';
// The soso CGI answers 400 when an Origin header is present, so only the
// referer is sent.
const H = { Referer: 'https://y.qq.com/' };

const QUALITY = {
  lossless: [10, 9, 8, 6],
  high: [8, 9, 10, 6],
  standard: [6, 8],
};
const BITRATE = { 6: 128, 8: 320, 9: 306, 10: undefined };

function coverOf(albummid) {
  return albummid ? `https://y.gtimg.cn/music/photo_new/T002R800x800M000${albummid}.jpg` : '';
}

export async function search(query, limit) {
  const payload = await getJSON(`${SEARCH}?${qs({
    p: 1,
    n: limit,
    w: query,
    format: 'json',
    cr: 1,
    new_json: 1,
  })}`, { headers: H, timeout: 15000 });

  return (payload?.data?.song?.list || [])
    .slice(0, limit)
    .filter((item) => item?.songmid || item?.mid)
    .map((item) => {
      const songmid = String(item.songmid || item.mid);
      const albummid = String(item.albummid || item.album?.mid || '');
      return {
        id: `qq:${songmid}`,
        name: clean(item.songname || item.title || item.name) || '未知曲目',
        artists: (item.singer || [])
          .filter((singer) => singer?.name)
          .map((singer) => ({ id: `qq-artist:${singer.mid || singer.id || ''}`, name: clean(singer.name) })),
        album: {
          id: String(item.albumid || item.album?.id || ''),
          name: clean(item.albumname || item.album?.title || item.album?.name) || '',
          imageUrl: coverOf(albummid),
        },
        duration: Number(item.interval || 0) > 0 ? Number(item.interval) * 1000 : undefined,
        albummid,
      };
    });
}

export async function stream(id, quality) {
  const songmid = id.slice(3);
  for (const level of QUALITY[quality] || QUALITY.high) {
    const payload = await getJSON(`${LINK}?${qs({ mid: songmid, quality: level })}`, {
      headers: H,
      timeout: 15000,
    }).catch(() => null);
    const url = String(payload?.data?.url || '');
    if (!/^https?:/.test(url)) continue;
    return {
      url,
      type: extOf(url),
      bitRate: BITRATE[level],
    };
  }
  throw unavailable('QQ音乐这首没有公开音源（可能是会员曲目）');
}

export async function lyrics(id) {
  const songmid = id.slice(3);
  const payload = await getJSON(`${LYRIC}?${qs({ mid: songmid })}`, {
    headers: H,
    timeout: 15000,
  }).catch(() => null);
  const lrc = String(payload?.data?.lrc || '').replace(/\r/g, '');
  return lrc.trim() ? { lrc } : {};
}
