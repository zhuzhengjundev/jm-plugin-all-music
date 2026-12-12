// 5sing: a Chinese original/cover community. Search is public; playback only
// exists for tracks the uploader left public.

import { getJSON, qs, clean, extOf, unavailable } from './http.js';

const SEARCH = 'http://search.5sing.kugou.com/home/json';
const URL = 'http://mobileapi.5sing.kugou.com/song/getSongUrl';
const INFO = 'http://mobileapi.5sing.kugou.com/song/newget';

export async function search(query, limit) {
  const payload = await getJSON(
    `${SEARCH}?${qs({ keyword: query, sort: 1, page: 1, filter: 0, type: 0 })}`,
    { headers: { Referer: 'http://5sing.kugou.com/' }, timeout: 12000 },
  );
  return (payload?.list || [])
    .slice(0, limit)
    .filter((item) => item?.songId)
    .map((item) => {
      const type = String(item.typeEname || 'yc');
      return {
        id: `5s:${item.songId}:${type}`,
        name: clean(item.songName) || '未知曲目',
        artists: [{ id: `5s-artist:${clean(item.singer)}`, name: clean(item.singer) || '未知歌手' }],
        album: { id: '', name: clean(item.typeName) || '5sing' },
        duration: undefined,
      };
    });
}

export async function stream(id) {
  const [, songId, type] = id.split(':');
  const payload = await getJSON(`${URL}?${qs({ songid: songId, songtype: type || 'yc' })}`, {
    timeout: 12000,
  });
  const data = payload?.data;
  if (!data || typeof data !== 'object') throw unavailable('5sing 这首没有公开地址');
  for (const [key, fallback] of [
    ['squrl', '320k'],
    ['hqurl', '320k'],
    ['lqurl', '128k'],
  ]) {
    const url = data[key] || data[`${key}_backup`];
    if (!/^https?:/.test(url || '')) continue;
    return {
      url,
      type: extOf(url),
      bitRate: fallback === '320k' ? 320 : 128,
    };
  }
  throw unavailable('5sing 这首没有公开地址');
}

export async function lyrics(id) {
  const [, songId, type] = id.split(':');
  const payload = await getJSON(
    `${INFO}?${qs({ songid: songId, songtype: type || 'yc', songfields: '', userfields: '' })}`,
    { timeout: 12000 },
  );
  const lrc = String(payload?.data?.dynamicWords || '').replace(/\r/g, '');
  return lrc.trim() ? { lrc } : {};
}
