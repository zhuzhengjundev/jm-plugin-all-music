// Shared HTTP helpers: JSON/text requests, plugin error objects, and the text
// utilities these services need (HTML entities, pseudo-JSON, extensions).

const UA =
  'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';

export class HttpError extends Error {
  constructor(status, url) {
    super(`HTTP ${status}`);
    this.status = status;
    this.url = url;
  }
}

export function unavailable(message) {
  const e = new Error(message);
  e.code = 'unavailable';
  return e;
}

export function setup(message) {
  const e = new Error(message);
  e.code = 'setup';
  return e;
}

async function send(url, { method = 'GET', headers = {}, body, timeout = 12000 } = {}) {
  const init = { method, headers: { 'User-Agent': UA, ...headers } };
  if (body !== undefined) init.body = body;
  if (timeout) init.signal = AbortSignal.timeout(timeout);
  let r;
  let timer;
  try {
    const work = fetch(url, init);
    // AbortSignal is not honoured by every host, so race a timer as well:
    // one unreachable host must never stall a whole search page.
    r = timeout
      ? await Promise.race([
          work,
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error('timeout')), timeout);
          }),
        ])
      : await work;
  } catch {
    throw new HttpError(0, url);
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (!r.ok) throw new HttpError(r.status, url);
  return r;
}

export async function getRaw(url, options = {}) {
  return send(url, options);
}

export async function getText(url, options = {}) {
  const r = await send(url, options);
  return r.text();
}

export async function getJSON(url, options = {}) {
  const text = await getText(url, options);
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(0, url);
  }
}

export async function postForm(url, params, options = {}) {
  const body = Object.entries(params)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
  return getJSON(url, {
    ...options,
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      ...(options.headers || {}),
    },
    body,
  });
}

export function qs(params) {
  return Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
}

/** Decodes the entities these services leave in titles, plus literal \uXXXX. */
export function clean(value) {
  let s = value == null ? '' : String(value);
  s = s.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  s = s.replace(/\\\//g, '/').replace(/\\&/g, '&');
  s = s.replace(/<[^>]+>/g, '');
  return s
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Reads one field out of a depth-1 pseudo-JSON object, ignoring anything inside
 * nested objects and strings.
 */
function readField(objectText, name) {
  const key = `'${name}':`;
  let depth = 0;
  let inQuote = false;
  let quote = '';
  for (let i = 0; i < objectText.length; i++) {
    const c = objectText[i];
    if (inQuote) {
      if (c === '\\') { i++; continue; }
      if (c === quote) inQuote = false;
      continue;
    }
    if (c === "'" || c === '"') {
      if (depth === 1 && objectText.startsWith(key, i)) {
        let j = i + key.length;
        const q = objectText[j];
        if (q === "'" || q === '"') {
          let value = '';
          j++;
          while (j < objectText.length) {
            const ch = objectText[j];
            if (ch === '\\') { value += objectText[j + 1] ?? ''; j += 2; continue; }
            if (ch === q) break;
            value += ch;
            j++;
          }
          return value;
        }
        let value = '';
        while (j < objectText.length && !',}'.includes(objectText[j])) { value += objectText[j]; j++; }
        return value.trim();
      }
      inQuote = true;
      quote = c;
      continue;
    }
    if (c === '{') depth++;
    else if (c === '}') depth--;
  }
  return undefined;
}

/** Splits the abslist array into its depth-1 song objects. */
function kuwoObjects(text, start) {
  const objects = [];
  let depth = 0;
  let begin = -1;
  let inQuote = false;
  let quote = '';
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inQuote) {
      if (c === '\\') { i++; continue; }
      if (c === quote) inQuote = false;
      continue;
    }
    if (c === "'" || c === '"') { inQuote = true; quote = c; continue; }
    if (c === '{') {
      depth++;
      if (depth === 1) begin = i;
    } else if (c === '}') {
      depth--;
      if (depth === 0 && begin >= 0) { objects.push(text.slice(begin, i + 1)); begin = -1; }
    } else if (c === ']' && depth === 0) {
      break;
    }
  }
  return objects;
}

/**
 * Kuwo's older endpoints answer with almost-JSON: single-quoted keys and
 * values, HTML entities and nested objects. Song titles may contain
 * apostrophes, so a blanket quote swap is unsafe — walk the abslist array by
 * brace depth and read the flat fields we need.
 */
export function kuwoItems(text, fields) {
  const at = text.indexOf("'abslist':");
  if (at < 0) return [];
  const items = [];
  for (const object of kuwoObjects(text, at)) {
    const item = {};
    let hit = false;
    for (const field of fields) {
      const value = readField(object, field);
      if (value) {
        item[field] = clean(value);
        hit = true;
      }
    }
    if (hit) items.push(item);
  }
  return items;
}

export function extOf(url) {
  const path = String(url).split('?')[0];
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  return ['mp3', 'flac', 'm4a', 'aac', 'ogg', 'wav', 'aiff', 'ape', 'wma'].includes(ext)
    ? ext
    : 'mp3';
}

/** md5 through the host, which QuickJS does not provide by itself. */
export function md5(text) {
  return String(host.crypto.md5(String(text))).toLowerCase();
}
