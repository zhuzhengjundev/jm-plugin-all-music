// Kugou (酷狗音乐): public search; playback is limited to tracks Kugou serves
// for free through its legacy CDN, plus one mirror that sometimes covers the
// rest. Lyrics come from the krcs endpoints.

import { getJSON, qs, clean, extOf, md5, unavailable } from './http.js';

const SEARCH = 'https://songsearch.kugou.com/song_search_v2';
const TRACKER = 'https://trackercdn.kugou.com/i';
const LRC_SEARCH = 'https://krcs.kugou.com/search';
const LRC_DOWNLOAD = 'https://lyrics.kugou.com/download';
const H = { Referer: 'https://www.kugou.com/' };

function coverOf(item) {
  const raw = item.trans_param?.union_cover || item.cover_url || item.Image || '';
  return String(raw).replace('{size}', '300');
}

function durationMs(item) {
  const seconds = Number(item.Duration || item.duration || 0);
  if (seconds > 0) return seconds * 1000;
  const millis = Number(item.timelen || 0);
  return millis > 0 ? millis : undefined;
}

export async function search(query, limit) {
  const payload = await getJSON(`${SEARCH}?${qs({
    format: 'json',
    keyword: query,
    platform: 'WebFilter',
    page: 1,
    pagesize: limit,
  })}`, { headers: H, timeout: 15000 });

  return (payload?.data?.lists || [])
    .slice(0, limit)
    .filter((item) => item?.FileHash || item?.hash)
    .map((item) => {
      const hash = String(item.FileHash || item.hash).toLowerCase();
      return {
        id: `kg:${hash}`,
        name: clean(item.SongName || item.songname || item.OriSongName || item.filename) || '未知曲目',
        artists: [{ id: '', name: clean(item.SingerName || item.singername) || '未知艺人' }],
        album: {
          id: String(item.AlbumID || item.album_id || ''),
          name: clean(item.AlbumName || item.album_name) || '',
          imageUrl: coverOf(item),
        },
        duration: durationMs(item),
        filename: String(item.FileName || item.filename || ''),
        albumId: String(item.AlbumID || item.album_id || ''),
        audioId: String(item.Audioid || item.audio_id || ''),
      };
    });
}

function firstUrl(value) {
  const url = Array.isArray(value) ? value[0] : value;
  return /^https?:/.test(String(url || '')) ? String(url) : '';
}

async function legacyUrl(hash) {
  // cmd=4 is the endpoint that still serves free tracks without a session.
  const payload = await getJSON(`${TRACKER}/?${qs({
    cmd: 4,
    pid: 1,
    forceDown: 0,
    vip: 1,
    hash,
    key: md5(`${hash}kgcloud`),
  })}`, { headers: H, timeout: 15000 }).catch(() => null);
  return { url: firstUrl(payload?.url), bitRate: Number(payload?.bitRate || 0) / 1000 || undefined };
}

async function v2Url(hash) {
  const payload = await getJSON(`${TRACKER}/v2/?${qs({
    cdnBackup: 1,
    behavior: 'download',
    pid: 1,
    cmd: 21,
    appid: 1001,
    hash,
    key: md5(`${hash}kgcloudv2`),
  })}`, { headers: H, timeout: 15000 }).catch(() => null);
  return firstUrl(payload?.url || payload?.backup_url || payload?.backupUrl || payload?.mp3Url);
}

async function songInfoUrl(hash) {
  const payload = await getJSON(`https://m.kugou.com/app/i/getSongInfo.php?${qs({
    cmd: 'playInfo',
    hash,
  })}`, { headers: H, timeout: 15000 }).catch(() => null);
  return firstUrl(payload?.url);
}

async function bakaUrl(hash) {
  // This mirror answers with a redirect; following it would cross hosts that
  // the plugin permission list does not name, so read the Location directly.
  const response = await fetch(
    `https://api.baka.plus/meting/?${qs({ server: 'kugou', type: 'url', id: hash, br: 2000 })}`,
    { headers: H, redirect: 'manual', signal: AbortSignal.timeout(12000) },
  ).catch(() => null);
  if (!response) return '';
  const location = response.headers.get('location') || '';
  if (/^https?:/.test(location)) return location;
  if (response.ok) {
    const text = (await response.text().catch(() => '')).trim();
    const match = text.match(/https?:\/\/[^\s"'<>]+/);
    if (match) return match[0];
  }
  return '';
}

export async function stream(id) {
  const hash = id.slice(3);
  const tries = [
    () => legacyUrl(hash),
    () => songInfoUrl(hash),
    () => v2Url(hash),
    async () => ({ url: await bakaUrl(hash) }),
  ];
  for (const resolve of tries) {
    const found = await resolve().catch(() => null);
    const url = typeof found === 'string' ? found : found?.url;
    if (!/^https?:/.test(url || '')) continue;
    return {
      url,
      type: extOf(url),
      bitRate: found?.bitRate,
    };
  }
  throw unavailable('酷狗这首需要会员或已下架，暂时无法播放');
}

export async function lyrics(id, track) {
  const hash = id.slice(3);
  const keyword = track?.filename || track?.name || '';
  const payload = await getJSON(`${LRC_SEARCH}?${qs({
    keyword,
    duration: track?.duration ? Math.round(track.duration / 1000) : '-1',
    hash,
    ver: 1,
    man: 'yes',
    client: 'mobi',
  })}`, { timeout: 15000 }).catch(() => null);

  const candidate = payload?.candidates?.[0];
  if (!candidate?.id || !candidate?.accesskey) return {};
  const result = await getJSON(`${LRC_DOWNLOAD}?${qs({
    ver: 1,
    client: 'pc',
    id: candidate.id,
    accesskey: candidate.accesskey,
    fmt: 'lrc',
    charset: 'utf8',
  })}`, { timeout: 15000 }).catch(() => null);

  const content = String(result?.content || '');
  if (!content) return {};
  let lrc = content;
  try {
    lrc = atob(content);
  } catch {
    // Some responses are already plain text.
  }
  lrc = String(lrc).replace(/\r/g, '');
  return lrc.trim() ? { lrc } : {};
}
