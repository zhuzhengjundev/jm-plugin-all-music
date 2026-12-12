// Bodian (波点音乐), a Kuwo client: its API signs requests with a fixed salt
// and accepts anonymous listeners. Free tracks answer with a full URL, licensed
// ones with an audition clip.

import { getJSON, qs, clean, extOf, md5, unavailable } from './http.js';

const BASE = 'https://bd-api.kuwo.cn';
const SEARCH = `${BASE}/api/search/music/list`;
const H = {
  'user-agent': 'Dart/3.3 (dart:io)',
  plat: 'win',
  channel: 'W1',
  brand: 'Windows 11 Pro for Workstations',
  net: 'wifi',
  'content-type': 'application/json',
  ver: '1.1.5',
  svrver: '13',
  'api-ver': 'application/json',
  accept: 'application/json',
};

const FORMATS = {
  lossless: [
    ['6', 'flac', '2000kflac'],
    ['2', 'mp3', '320kmp3'],
    ['1', 'mp3', '128kmp3'],
  ],
  high: [
    ['2', 'mp3', '320kmp3'],
    ['1', 'mp3', '128kmp3'],
  ],
  standard: [['1', 'mp3', '128kmp3']],
};

let cachedDevice = '';

function device() {
  if (cachedDevice) return cachedDevice;
  try {
    cachedDevice = host.storage.get('cn.bodian.device') || '';
  } catch {}
  if (!cachedDevice) {
    const raw = `${Date.now()}-${Math.random()}-${Math.random()}`;
    cachedDevice = md5(raw);
    try {
      host.storage.set('cn.bodian.device', cachedDevice);
    } catch {}
  }
  return cachedDevice;
}

// Python's urlencode encodes a few more characters than encodeURIComponent.
function pythonQuote(text) {
  return encodeURIComponent(text)
    .replace(/'/g, '%27')
    .replace(/!/g, '%21')
    .replace(/\(/g, '%28')
    .replace(/\)/g, '%29')
    .replace(/\*/g, '%2A')
    .replace(/%20/g, '+');
}

function encodedPairs(params) {
  return Object.keys(params)
    .map((key) => `${pythonQuote(key)}=${pythonQuote(String(params[key]))}`)
    .join('&');
}

function signQuery(path, params, body = '') {
  const encoded = encodedPairs(params);
  let seed = `kuwotest${encoded.split('').filter((ch) => /[a-zA-Z0-9]/.test(ch)).sort().join('')}`;
  if (body) seed += md5(`${body}kuwotest`);
  return md5(`${seed}${path}`);
}

async function postSigned(path, params, body) {
  const all = { ...params, sign: signQuery(path, params, body) };
  // Signed requests cannot drop empty values (token="" is part of the hash), so
  // build the query by hand instead of using qs().
  const query = Object.keys(all)
    .map((key) => `${encodeURIComponent(key)}=${encodeURIComponent(all[key])}`)
    .join('&');
  const url = `${BASE}${path}?${query}`;
  const options = {
    headers: { ...H, uid: params.uid, token: params.token },
    body,
    signal: AbortSignal.timeout(8000),
  };
  let response;
  try {
    // Bodian's client sends a body with GET; some runtimes refuse that.
    response = await fetch(url, { ...options, method: 'GET' });
  } catch {
    response = await fetch(url, { ...options, method: 'POST' });
  }
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

export async function search(query, limit) {
  const payload = await getJSON(`${SEARCH}?${qs({
    pn: 0,
    rn: limit,
    keyword: query,
    correct: 1,
    uid: '-1',
    token: '',
  })}`, {
    headers: { ...H, devid: device(), qimei36: device() },
    timeout: 15000,
  });

  return (payload?.data?.resultList || [])
    .slice(0, limit)
    .filter((item) => item?.id)
    .map((item) => ({
      id: `bd:${item.id}`,
      name: clean(item.name || item.songName) || '未知曲目',
      artists: [{ id: '', name: clean(item.artist) || '未知艺人' }],
      album: { id: '', name: clean(item.album) || '', imageUrl: item.albumPic || item.pic || '' },
      duration: Number(item.duration || 0) > 0 ? Number(item.duration) * 1000 : undefined,
      freeSign: item.freeSign || item.fsig || '',
    }));
}

async function official(song, quality) {
  for (const [id, format, br] of FORMATS[quality] || FORMATS.high) {
    const checkParams = {
      uid: '-1',
      token: '',
      timestamp: String(Date.now()),
      musicId: String(song.rid),
      freeSign: song.freeSign || '',
    };
    const checkBody = JSON.stringify({ musicId: Number(song.rid), freeSign: song.freeSign || '' });
    const check = await postSigned('/api/play/music/v2/checkRight', checkParams, checkBody).catch(() => null);
    if (!check) break;
    const status = check?.data?.status;
    if (String(status) === '3') {
      const audition = check?.data?.audition || {};
      const url = audition.https || audition.car_url_https || audition.url || audition.car_url;
      if (/^https?:/.test(url || '')) return { url, type: extOf(url), bitRate: 128 };
      continue;
    }

    const audioParams = {
      uid: '-1',
      token: '',
      timestamp: String(Date.now()),
      devId: device(),
      musicId: String(song.rid),
      format,
      br,
      freeSign: song.freeSign || '',
    };
    const audioBody = JSON.stringify({
      devId: device(),
      musicId: Number(song.rid),
      format,
      br,
      freeSign: song.freeSign || '',
    });
    const payload = await postSigned('/api/play/music/v2/audioUrl', audioParams, audioBody).catch(() => null);
    const url = payload?.data?.audioHttpsUrl || payload?.data?.audioUrl;
    if (/^https?:/.test(url || '')) {
      return { url, type: format === 'flac' ? 'flac' : extOf(url), bitRate: id === '1' ? 128 : 320 };
    }
  }
  return null;
}

async function mirror(song, endpoint, params, headers) {
  const payload = await getJSON(`${endpoint}?${qs(params)}`, { headers, timeout: 15000 }).catch(() => null);
  const url = payload?.data?.url;
  if (!/^https?:/.test(url || '')) return null;
  return { url, type: extOf(url), bitRate: 320 };
}

export async function stream(id, quality, track) {
  const rid = id.slice(3);
  if (track?.freeSign) {
    const found = await official({ rid, freeSign: track.freeSign }, quality);
    if (found) return found;
  }
  const found =
    (await mirror(rid, 'https://nmobi.kuwo.cn/mobi.s', {
      f: 'web',
      source: 'kwplayercar_ar_6.0.0.9_B_jiakong_vh.apk',
      type: 'convert_url_with_sign',
      rid,
      br: '2000kflac',
      user: Math.floor(Math.random() * 4294967295),
      loginUid: Math.floor(Math.random() * 4294967295),
    }, { Referer: 'http://www.kuwo.cn/' })) ||
    (await mirror(rid, 'https://mobi.kuwo.cn/mobi.s', {
      f: 'web',
      user: Math.floor(Math.random() * 9000000) + 1000000,
      source: 'kwplayerhd_ar_4.3.0.8_tianbao_T1A_qirui.apk',
      type: 'convert_url_with_sign',
      br: '2000kflac',
      rid,
    }, { 'User-Agent': 'Dart/2.19 (dart:io)', plat: 'ar', channel: 'aliopen' }));
  if (found) return found;
  throw unavailable('波点这首需要会员，且备用线路不可用');
}

function lyricLrc(songId) {
  const query = `type=lyric&req=2&lrcx=1&rid=${songId}&songname=&artist=&corp=kuwo&fromchannel=bodian`;
  const encoded = encodeURIComponent(query)
    .replace(/%3D/g, '=')
    .replace(/%26/g, '&');
  return btoa(encoded);
}

export async function lyrics(id) {
  const rid = id.slice(3);
  const payload = await getJSON(
    `http://mlyric.kuwo.cn/mobi.s?${qs({ f: 'bodian', q: lyricLrc(rid), uid: '-1', token: '' })}`,
    { timeout: 15000 },
  ).catch(() => null);
  const content = String(payload?.data?.content || '');
  if (!content) return {};
  let lrc = '';
  try {
    lrc = atob(content);
  } catch {
    return {};
  }
  lrc = lrc.replace(/<-?\d+,-?\d+>/g, '').replace(/\r/g, '');
  return lrc.trim() ? { lrc } : {};
}
