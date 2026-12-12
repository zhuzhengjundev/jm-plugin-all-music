// Local playlists, Liked Songs and a small track index, all in host.storage.
// Playlists only ever hold metadata snapshots — playback still goes through the
// source gateway, so whether a stored track plays depends on its source.

const PLAYLISTS = 'cn.playlists';
const LIKED = 'cn.liked';
const INDEX = 'cn.tracks';
const MAX_INDEX = 6000;

export const LIKED_ID = 'liked';

function read(key, fallback) {
  try {
    const value = host.storage.get(key);
    return value === undefined || value === null ? fallback : value;
  } catch {
    return fallback;
  }
}

function write(key, value) {
  try {
    host.storage.set(key, value);
  } catch {
    // Out of space: keep going with what was already stored.
  }
}

// ───────────── Track index ─────────────

/** Remembers track metadata so addToPlaylist, which only receives ids, can store it. */
export function indexTracks(tracks) {
  if (!Array.isArray(tracks) || !tracks.length) return;
  const map = read(INDEX, {});
  for (const track of tracks) {
    if (track?.id) map[track.id] = track;
  }
  const keys = Object.keys(map);
  if (keys.length > MAX_INDEX) {
    for (const key of keys.slice(0, keys.length - MAX_INDEX)) delete map[key];
  }
  write(INDEX, map);
}

export function trackById(id) {
  return read(INDEX, {})[id] || null;
}

function tracksOf(ids) {
  const map = read(INDEX, {});
  return ids.map((id) => map[id]).filter(Boolean);
}

// ───────────── Playlists ─────────────

export function all() {
  return read(PLAYLISTS, []);
}

function saveAll(list) {
  write(PLAYLISTS, list);
}

export function toPublic(playlist) {
  return {
    id: playlist.id,
    name: playlist.name,
    imageUrl: playlist.imageUrl || undefined,
    mine: true,
    trackCount: playlist.trackIds.length,
    added: playlist.added,
  };
}

export function detail(id) {
  const playlist = all().find((p) => p.id === id);
  if (!playlist) return null;
  return { ...toPublic(playlist), tracks: tracksOf(playlist.trackIds) };
}

export function create(name) {
  const list = all();
  const playlist = {
    id: `lp:${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`,
    name: String(name || '').trim() || host.t('新建歌单'),
    imageUrl: '',
    trackIds: [],
    added: new Date().toISOString(),
  };
  list.push(playlist);
  saveAll(list);
  return toPublic(playlist);
}

export function rename(id, name) {
  const list = all();
  const playlist = list.find((p) => p.id === id);
  if (!playlist) return;
  const trimmed = String(name || '').trim();
  if (!trimmed) return;
  playlist.name = trimmed;
  saveAll(list);
}

export function remove(id) {
  saveAll(all().filter((p) => p.id !== id));
}

export function addTracks(id, trackIds) {
  const list = all();
  const playlist = list.find((p) => p.id === id);
  if (!playlist) return;
  const existing = new Set(playlist.trackIds);
  for (const trackId of trackIds) {
    if (existing.has(trackId)) continue;
    playlist.trackIds.push(trackId);
    existing.add(trackId);
  }
  // The first track's artwork makes an empty playlist card look finished.
  if (!playlist.imageUrl && playlist.trackIds.length) {
    const first = trackById(playlist.trackIds[0]);
    playlist.imageUrl = first?.album?.imageUrl || '';
  }
  saveAll(list);
}

export function removeTracks(id, trackIds) {
  const list = all();
  const playlist = list.find((p) => p.id === id);
  if (!playlist) return;
  const drop = new Set(trackIds);
  playlist.trackIds = playlist.trackIds.filter((trackId) => !drop.has(trackId));
  saveAll(list);
}

export function moveTrack(id, from, to) {
  const list = all();
  const playlist = list.find((p) => p.id === id);
  if (!playlist) return;
  const ids = playlist.trackIds;
  if (from < 0 || from >= ids.length) return;
  const clamped = Math.max(0, Math.min(to, ids.length - 1));
  const [moved] = ids.splice(from, 1);
  ids.splice(clamped, 0, moved);
  saveAll(list);
}

// ───────────── Liked Songs ─────────────

function likedIds() {
  return read(LIKED, []);
}

export function likedPage(offset = 0) {
  const ids = likedIds();
  const page = ids.slice(offset, offset + 200);
  return { tracks: tracksOf(page), more: offset + 200 < ids.length };
}

export function likedPlaylist() {
  const ids = likedIds();
  if (!ids.length) return null;
  const first = trackById(ids[0]);
  return {
    id: LIKED_ID,
    name: host.t('我喜欢的音乐'),
    imageUrl: first?.album?.imageUrl || '',
    mine: true,
    fixed: true,
    trackCount: ids.length,
  };
}

export function isLiked(ids) {
  const set = new Set(likedIds());
  const out = {};
  for (const id of ids) out[id] = set.has(id);
  return out;
}

export function setLiked(id, on) {
  const ids = likedIds();
  const at = ids.indexOf(id);
  if (on && at < 0) ids.unshift(id);
  if (!on && at >= 0) ids.splice(at, 1);
  write(LIKED, ids);
}

export function likedTrackIds() {
  return likedIds();
}
