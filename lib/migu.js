// Migu Music (咪咕音乐): anonymous search, and playback through the H5
// listen-url endpoint. The response is either plain JSON or an obfuscated
// binary payload that must be unwrapped before use.

import { getJSON, getRaw, getText, qs, clean, extOf, unavailable } from './http.js';

const SEARCH = 'https://c.musicapp.migu.cn/v1.0/content/search_all.do';
const LISTEN = 'https://c.musicapp.migu.cn/strategy/listen-url/h5/v2.4';
const H = {
  Origin: 'https://h5.nf.migu.cn',
  Referer: 'https://h5.nf.migu.cn/',
  Accept: 'application/json, text/plain, */*',
  ua: 'Android_migu',
  version: '6.8.8',
  channel: '014021I',
  subchannel: '014021I',
};
const KEY = 'Jk8qzuePiJ1qE3mDYhLQ3T73DtDoAhLP';

const LOSSLESS = new Set(['SQ', 'ZQ', 'ZQ24', 'ZQ32']);

function seconds(value) {
  const text = String(value ?? '');
  if (text.includes(':')) {
    const parts = text.split(':').map(Number);
    if (!parts.some(Number.isNaN)) return parts.reduce((acc, v) => acc * 60 + v, 0);
    return 0;
  }
  const n = Number(text);
  return Number.isFinite(n) ? n : 0;
}

function sizeOf(format) {
  const raw = String(format.size || format.iosSize || format.androidSize || '0').replace(/MB/i, '');
  const n = parseFloat(raw);
  return Number.isFinite(n) ? n : 0;
}

function coverOf(item) {
  const items = Array.isArray(item.imgItems) ? item.imgItems : [];
  const last = items.length ? items[items.length - 1] : null;
  let url = last?.img || item.img3 || item.img2 || item.img1 || '';
  if (url && !/^https?:/.test(url)) url = `https://d.musicapp.migu.cn${url}`;
  return url;
}

function bitRateOf(formatType) {
  if (LOSSLESS.has(formatType)) return undefined;
  if (formatType === 'HQ') return 320;
  if (formatType === 'PQ') return 128;
  return 64;
}

function formatsOf(item) {
  const all = [...(item.rateFormats || []), ...(item.newRateFormats || []), ...(item.audioFormats || [])];
  const seen = new Set();
  const list = [];
  for (const format of all) {
    if (!format || format.formatType === 'Z3D') continue;
    const formatType = String(format.formatType || '');
    const resourceType = String(format.resourceType || '');
    if (!formatType || !resourceType || seen.has(formatType)) continue;
    seen.add(formatType);
    list.push({ formatType, resourceType, size: sizeOf(format) });
  }
  return list;
}

export async function search(query, limit) {
  const payload = await getJSON(`${SEARCH}?${qs({
    text: query,
    pageNo: 1,
    pageSize: limit,
    isCopyright: 1,
    sort: 1,
    searchSwitch: JSON.stringify({
      song: 1, album: 0, singer: 0, tagSong: 1, mvSong: 0, bestShow: 1,
    }),
  })}`, { headers: H, timeout: 15000 });

  const items = payload?.songResultData?.result || [];
  return items
    .slice(0, limit)
    .filter((item) => item?.contentId && item?.copyrightId)
    .map((item) => {
      const secondsValue = seconds(item.duration);
      return {
        id: `mg:${item.contentId}`,
        name: clean(item.name || item.songName) || '未知曲目',
        artists: (item.singers || item.singerList || [])
          .filter((singer) => singer?.name)
          .map((singer) => ({ id: '', name: clean(singer.name) })),
        album: {
          id: String((item.albums || [])[0]?.id || ''),
          name: clean((item.albums || [])[0]?.name || item.album) || '',
          imageUrl: coverOf(item),
        },
        duration: secondsValue > 0 ? secondsValue * 1000 : undefined,
        // Kept on the track so playback does not need a second search.
        copyrightId: item.copyrightId,
        formats: formatsOf(item),
        lyricUrl: item.lyricUrl || '',
      };
    });
}

function orderFormats(formats, quality) {
  const rank = (formatType) => {
    if (quality === 'lossless') {
      if (LOSSLESS.has(formatType)) return 0;
      if (formatType === 'HQ') return 1;
      if (formatType === 'PQ') return 2;
      return 3;
    }
    if (quality === 'standard') {
      if (formatType === 'PQ') return 0;
      if (formatType === 'LQ') return 1;
      if (formatType === 'HQ') return 2;
      return 3;
    }
    if (formatType === 'HQ') return 0;
    if (formatType === 'PQ') return 1;
    if (LOSSLESS.has(formatType)) return 2;
    return 3;
  };
  return [...formats].sort((a, b) => rank(a.formatType) - rank(b.formatType) || b.size - a.size);
}

async function decrypt(response) {
  const buffer = await response.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  if (bytes[0] === 0xab && bytes[1] === 0xcd) {
    const seed = bytes[3];
    const out = new Uint8Array(bytes.length - 4);
    for (let i = 0; i < out.length; i++) {
      out[i] = (bytes[i + 4] + seed - KEY.charCodeAt(i % KEY.length)) & 0xff;
    }
    return JSON.parse(new TextDecoder().decode(out));
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}

export async function stream(id, quality, track) {
  const contentId = id.slice(3);
  const formats = track?.formats || [];
  const copyrightId = track?.copyrightId;
  if (!copyrightId || !formats.length) throw unavailable('咪咕这首缺少播放信息，请重新搜索');

  for (const format of orderFormats(formats, quality)) {
    let payload;
    try {
      const response = await getRaw(`${LISTEN}?${qs({
        contentId,
        copyrightId,
        resourceType: format.resourceType,
        netType: '01',
        toneFlag: format.formatType,
        scene: '',
        lowerQualityContentId: contentId,
      })}`, {
        headers: {
          ...H,
          'Content-Type': 'application/json;charset=UTF-8',
          birth: 'h5page',
          signature: '1',
        },
        timeout: 9000,
      });
      payload = await decrypt(response);
    } catch {
      continue;
    }
    let url = String(payload?.data?.url || '');
    // The 128 kbps filename appears in higher-quality URLs too; nudge it so the
    // CDN serves the bitrate the format actually promises.
    url = url.replace(/\/MP3_128_16_Stero\//, '/MP3_320_16_Stero/');
    if (!/^https?:/.test(url)) continue;
    return {
      url,
      type: LOSSLESS.has(format.formatType) ? 'flac' : extOf(url),
      bitRate: bitRateOf(format.formatType),
    };
  }
  throw unavailable('咪咕这首没有公开音源（可能是会员曲目）');
}

export async function lyrics(id, track) {
  if (!track?.lyricUrl) return {};
  const text = await getText(track.lyricUrl, {
    headers: { Referer: 'https://y.migu.cn/' },
    timeout: 12000,
  }).catch(() => '');
  const lrc = String(text || '').replace(/\r/g, '');
  return lrc.trim() ? { lrc } : {};
}
