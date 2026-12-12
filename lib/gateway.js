// Audio routes for NetEase and Kuwo, plus the shared pre-playback probe.
//
// NetEase's own playback endpoints no longer answer anonymous clients
// (`url: null, code: -110`), so NetEase links come from the GDStudio mirror.
// Kuwo still answers directly through two independent routes: its mobile
// endpoint (which echoes the rid, so substitutions are detectable) and the older
// Bodian endpoint (which returns just a URL).
//
// Every candidate is probed before it is returned, and hard failures trip a
// per-route circuit breaker. Other sources reuse probeAudio()/cache helpers.

import { getJSON, qs, extOf, unavailable } from './http.js';

const GD = 'https://music-api.gdstudio.xyz/api.php';
const GD_HEADERS = {
  Referer: 'https://music.gdstudio.xyz/',
  Origin: 'https://music.gdstudio.xyz',
  Accept: 'application/json, text/plain, */*',
};

const KUWO_MOBI = 'http://mobi.kuwo.cn/mobi.s';
const KUWO_BODIAN = 'http://antiserver.kuwo.cn/anti.s';
// Kuwo only answers when the mobile client is named in the request.
const KUWO_SOURCE = 'kwplayer_ar_5.1.0.0_B_jiakong_vh.apk';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ───────────── Circuit breaker, persisted so it survives a restart ─────────────

const HEALTH_KEY = 'cn.health';
const COOLDOWN = [30000, 120000, 600000];

let healthCache = null;

function health() {
  if (!healthCache) {
    try {
      healthCache = host.storage.get(HEALTH_KEY) || {};
    } catch {
      healthCache = {};
    }
  }
  return healthCache;
}

function saveHealth() {
  try {
    host.storage.set(HEALTH_KEY, health());
  } catch {
    // Storage full or unavailable; the breaker simply becomes session-only.
  }
}

function cooling(source) {
  const entry = health()[source];
  return !!entry && Number(entry.until || 0) > Date.now();
}

function recordFailure(source) {
  const table = health();
  const entry = table[source] || { fails: 0, until: 0 };
  entry.fails = Number(entry.fails || 0) + 1;
  entry.until = Date.now() + COOLDOWN[Math.min(entry.fails - 1, COOLDOWN.length - 1)];
  table[source] = entry;
  saveHealth();
}

function recordSuccess(source) {
  const table = health();
  if (table[source]) {
    delete table[source];
    saveHealth();
  }
}

// ───────────── Link cache and all-sources-failed cache ─────────────

const CACHE_TTL = 300000;
const FAIL_TTL = 45000;
const links = new Map();
const misses = new Map();

export function cachedLink(key) {
  const hit = links.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL) {
    links.delete(key);
    return null;
  }
  return hit.value;
}

export function rememberLink(key, value) {
  if (links.size > 400) links.clear();
  links.set(key, { at: Date.now(), value });
}

function missedRecently(key) {
  const at = misses.get(key);
  if (!at) return false;
  if (Date.now() - at > FAIL_TTL) {
    misses.delete(key);
    return false;
  }
  return true;
}

function rememberMiss(key) {
  if (misses.size > 400) misses.clear();
  misses.set(key, Date.now());
}

/** Clears cool-downs and caches so a self-test can also recover a stuck route. */
export function resetRoutes() {
  healthCache = {};
  saveHealth();
  links.clear();
  misses.clear();
}

// ───────────── Pre-playback probe ─────────────

const BAD_TYPE = /(text\/html|application\/json|text\/xml|application\/xml)/i;

async function request(url, headers, method, extra = {}) {
  let timer;
  try {
    const work = fetch(url, {
      method,
      headers: { ...headers, ...extra },
      signal: AbortSignal.timeout(8000),
    });
    const r = await Promise.race([
      work,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), 8000);
      }),
    ]);
    // The body is never needed; dropping it keeps the response cheap.
    try {
      r.body?.cancel?.();
    } catch {}
    return r;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** True when the URL serves real audio rather than an error page or an expired signature. */
export async function probeAudio(url, headers = {}) {
  const head = await request(url, headers, 'HEAD');
  if (head) {
    if (head.status >= 200 && head.status < 300) {
      const type = head.headers.get('content-type') || '';
      if (BAD_TYPE.test(type)) return false;
      return true;
    }
    // 405/501: HEAD itself is unsupported. 403/404/410: the link may have
    // expired, so confirm with a one-byte GET before rejecting.
    if (![403, 404, 405, 410, 501].includes(head.status)) return false;
  }
  const ranged = await request(url, headers, 'GET', { Range: 'bytes=0-0' });
  // The probe itself failed on this network — accept the link and let the
  // player decide, rather than marking a healthy route as down.
  if (!ranged) return true;
  if (ranged.status === 206 || (ranged.status >= 200 && ranged.status < 300)) {
    const type = ranged.headers.get('content-type') || '';
    return !BAD_TYPE.test(type);
  }
  if ([401, 403, 404, 410].includes(ranged.status)) return false;
  if (ranged.status >= 500) return false;
  return true;
}

/** The skip setting only exists for troubleshooting; verification is on by default. */
export function probing() {
  try {
    return host.setting('skip_probe') !== 'true';
  } catch {
    return true;
  }
}

export async function verify(url, headers = {}) {
  return probing() ? probeAudio(url, headers) : true;
}

// ───────────── NetEase through the GDStudio mirror ─────────────

const GD_BR_ORDER = { lossless: [999, 320, 128], high: [320, 128], standard: [128, 320] };

async function gdUrl(songId, br) {
  const payload = await getJSON(`${GD}?${qs({ types: 'url', source: 'netease', id: songId, br })}`, {
    headers: GD_HEADERS,
    timeout: 20000,
  });
  const url = String(payload?.url || '');
  if (!/^https?:/.test(url)) return null;
  const bitrate = Number(payload.br || 0);
  return {
    url,
    type: extOf(url),
    bitRate: bitrate > 1000 ? undefined : bitrate,
    size: Number(payload.size || 0) || undefined,
  };
}

export async function streamNetease(songId, quality) {
  const key = `ne:${songId}:${quality}`;
  const hit = cachedLink(key);
  if (hit) return hit;
  if (missedRecently(key)) throw unavailable('网易云这首暂时没有可播放的地址');
  if (cooling('gd')) throw unavailable('GD 音乐台暂时不可用，请稍后再试');

  const order = GD_BR_ORDER[quality] || GD_BR_ORDER.high;
  for (const br of order) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const found = await gdUrl(songId, br);
        if (!found) break;
        if (await verify(found.url)) {
          recordSuccess('gd');
          rememberLink(key, found);
          return found;
        }
        recordFailure('gd');
        break;
      } catch {
        if (attempt === 0) {
          await sleep(700);
          continue;
        }
        recordFailure('gd');
      }
    }
  }
  rememberMiss(key);
  throw unavailable('网易云这首暂时没有可播放的地址');
}

// ───────────── Kuwo, two routes ─────────────

function audioTarget(url, requestedBr) {
  let type = url.toLowerCase().includes('.flac') ? 'flac' : extOf(url);
  if (!['mp3', 'flac', 'm4a', 'aac', 'ogg', 'wav'].includes(type)) type = 'mp3';
  return {
    url,
    type,
    bitRate: requestedBr === '128kmp3' ? 128 : type === 'flac' ? undefined : 320,
  };
}

async function kuwoMobi(rid, br) {
  const payload = await getJSON(`${KUWO_MOBI}?${qs({
    f: 'web',
    source: KUWO_SOURCE,
    type: 'convert_url_with_sign',
    br,
    rid,
  })}`, {
    headers: { 'User-Agent': 'okhttp/3.10.0' },
    timeout: 15000,
  });
  const data = payload?.data || {};
  const url = String(data.url || '');
  if (!/^https?:/.test(url)) return null;
  // Kuwo swaps in ads or previews for unlicensed tracks and reports the
  // substituted rid; anything but the id we asked for is treated as a miss.
  if (data.rid && String(data.rid) !== String(rid)) return null;
  const target = audioTarget(url, br);
  if (br === '2000kflac' && target.type !== 'flac') return null;
  return target;
}

async function kuwoBodian(rid, br) {
  const format = br === '2000kflac' ? 'flac' : 'mp3';
  const url = `${KUWO_BODIAN}?${qs({
    type: 'convert_url3',
    rid: `MUSIC_${rid}`,
    format,
    response: 'url',
    br,
  })}`;
  let payload;
  try {
    const text = await fetch(url, {
      headers: { Referer: 'http://www.kuwo.cn/' },
      signal: AbortSignal.timeout(15000),
    }).then((r) => (r.ok ? r.text() : ''));
    payload = text.trim();
  } catch {
    return null;
  }
  let link = payload;
  if (payload.startsWith('{')) {
    try {
      const data = JSON.parse(payload);
      if (Number(data.code) !== 200) return null;
      link = String(data.url || '');
    } catch {
      return null;
    }
  }
  if (!/^https?:/.test(link)) return null;
  const target = audioTarget(link, br);
  if (br === '2000kflac' && target.type !== 'flac') return null;
  return target;
}

export async function streamKuwo(rid, quality) {
  const key = `kw:${rid}:${quality}`;
  const hit = cachedLink(key);
  if (hit) return hit;
  if (missedRecently(key)) throw unavailable('酷我这首暂时没有可播放的地址');

  const order =
    quality === 'lossless'
      ? ['2000kflac', '320kmp3', '128kmp3']
      : quality === 'standard'
        ? ['128kmp3']
        : ['320kmp3', '128kmp3'];
  const routes = [
    ['kuwo-mobi', kuwoMobi],
    ['kuwo-bodian', kuwoBodian],
  ];

  for (const br of order) {
    for (const [name, resolve] of routes) {
      if (cooling(name)) continue;
      try {
        const found = await resolve(rid, br);
        if (!found) continue;
        if (await verify(found.url)) {
          recordSuccess(name);
          rememberLink(key, found);
          return found;
        }
        recordFailure(name);
      } catch {
        recordFailure(name);
      }
    }
  }
  rememberMiss(key);
  throw unavailable('酷我这首暂时没有可播放的地址');
}

/** Clears only the failure cache, e.g. after the user changed network. */
export function forgetMisses() {
  misses.clear();
}
