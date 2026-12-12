// NetEase Cloud Music catalog, through the public endpoints that need no
// sign-in (the same ones MusicDock uses). Audio lives in gateway.js.

import { getJSON, postForm, qs, clean } from './http.js';

const BASE = 'https://music.163.com';
const HEADERS = { Referer: 'https://music.163.com/' };

const SEARCH_KIND = { tracks: 1, albums: 10, artists: 100, playlists: 1000 };

function cover(url, size = 300) {
  if (!url) return '';
  return url.includes('?') ? url : `${url}?param=${size}y${size}`;
}

/** Track ids carry their source so stream() can dispatch: "ne:347230". */
export function toTrack(song) {
  const al = song.al || song.album || {};
  const ar = song.ar || song.artists || [];
  const duration = Number(song.dt || song.duration || 0);
  return {
    id: `ne:${song.id}`,
    name: clean(song.name) || '未知曲目',
    artists: ar.filter(Boolean).map((a) => ({ id: `ne-artist:${a.id ?? ''}`, name: clean(a.name) })),
    album: {
      id: String(al.id ?? ''),
      name: clean(al.name) || '',
      imageUrl: cover(al.picUrl),
    },
    duration: duration > 0 ? duration : undefined,
  };
}

function toAlbum(al) {
  return {
    id: String(al.id ?? ''),
    name: clean(al.name) || '未知专辑',
    imageUrl: cover(al.picUrl),
    artists: (al.artists || (al.artist ? [al.artist] : []))
      .filter(Boolean)
      .map((a) => ({ id: `ne-artist:${a.id ?? ''}`, name: clean(a.name) })),
    trackCount: al.size || al.trackCount || undefined,
  };
}

function toArtist(ar) {
  return {
    id: String(ar.id ?? ''),
    name: clean(ar.name) || '未知艺人',
    imageUrl: cover(ar.picUrl || ar.img1v1Url),
  };
}

function toPlaylist(p) {
  return {
    id: String(p.id ?? ''),
    name: clean(p.name) || '未知歌单',
    imageUrl: cover(p.coverImgUrl || p.picUrl),
    owner: clean(p.creator?.nickname) || undefined,
    trackCount: p.trackCount || undefined,
    plays: p.playCount || undefined,
  };
}

export async function search(query, kind, offset = 0) {
  const limit = 30;
  const payload = await postForm(
    `${BASE}/api/cloudsearch/pc`,
    { s: query, type: SEARCH_KIND[kind] || 1, limit, offset },
    { headers: HEADERS, timeout: 15000 },
  );
  const result = payload?.result || {};
  const total = result.songCount ?? result.albumCount ?? result.artistCount ?? result.playlistCount ?? 0;
  const more = total ? offset + limit < total : false;
  if (kind === 'albums') {
    return { albums: (result.albums || []).map(toAlbum), more };
  }
  if (kind === 'artists') {
    return { artists: (result.artists || []).map(toArtist), more };
  }
  if (kind === 'playlists') {
    return { playlists: (result.playlists || []).map(toPlaylist), more };
  }
  return { tracks: (result.songs || []).map(toTrack), more };
}

// ───────────── Discover pages (anonymous) ─────────────

export async function recommendedPlaylists(limit = 12) {
  const payload = await getJSON(`${BASE}/api/personalized/playlist?${qs({ limit })}`, {
    headers: HEADERS,
    timeout: 15000,
  });
  return (payload?.result || []).map(toPlaylist);
}

export async function newSongs(limit = 10) {
  const payload = await getJSON(`${BASE}/api/personalized/newsong?${qs({ limit })}`, {
    headers: HEADERS,
    timeout: 15000,
  });
  return (payload?.result || [])
    .map((item) => (item.song ? toTrack(item.song) : null))
    .filter(Boolean);
}

export async function topPlaylists(limit = 6) {
  const payload = await getJSON(`${BASE}/api/toplist`, { headers: HEADERS, timeout: 15000 });
  return (payload?.list || []).slice(0, limit).map(toPlaylist);
}

export async function newAlbums(limit = 24) {
  const payload = await getJSON(`${BASE}/api/discovery/newAlbum?${qs({ limit })}`, {
    headers: HEADERS,
    timeout: 15000,
  });
  return (payload?.albums || []).slice(0, limit).map(toAlbum);
}

export async function squarePlaylists(cat = '全部', limit = 48) {
  const payload = await getJSON(`${BASE}/api/playlist/list?${qs({
    cat,
    order: 'hot',
    limit,
    offset: 0,
    total: true,
  })}`, { headers: HEADERS, timeout: 15000 });
  return (payload?.playlists || []).map(toPlaylist);
}

export async function highQualityPlaylists(cat = '全部', limit = 12) {
  const payload = await getJSON(`${BASE}/api/playlist/highquality/list?${qs({ cat, limit })}`, {
    headers: HEADERS,
    timeout: 15000,
  });
  return (payload?.playlists || []).map(toPlaylist);
}

/** Chart groups from the anonymous v2 endpoint, with their first three entries. */
export async function chartGroups() {
  const payload = await getJSON(`${BASE}/api/toplist/detail/v2`, { headers: HEADERS, timeout: 15000 });
  return (payload?.data || [])
    .map((group) => ({
      name: clean(group?.name) || '',
      displayType: String(group?.displayType || ''),
      playlists: (group?.list || [])
        .filter((item) => item?.id)
        .map((item) => ({
          id: String(item.id),
          name: clean(item.name) || '',
          imageUrl: cover(item.coverUrl || item.firstCoverUrl),
          description: clean(item.updateFrequency) || undefined,
          tracks: (item.tracks || []).slice(0, 3).map((song, index) => ({
            // Preview rows only; the card opens the real chart playlist.
            id: `chart:${item.id}:${index}`,
            name: clean(song.first) || '',
            artists: song.second ? [{ id: '', name: clean(song.second) }] : [],
          })),
        })),
    }))
    .filter((group) => group.playlists.length);
}

export async function album(id) {
  const payload = await getJSON(`${BASE}/api/v1/album/${id}`, { headers: HEADERS, timeout: 15000 });
  const al = payload?.album || {};
  return {
    album: { ...toAlbum(al), description: clean(al.description) || undefined },
    tracks: (payload?.songs || []).map(toTrack),
  };
}

export async function artist(id) {
  const [detail, albums] = await Promise.all([
    getJSON(`${BASE}/api/v1/artist/${id}`, { headers: HEADERS, timeout: 15000 }),
    getJSON(`${BASE}/api/artist/albums/${id}?${qs({ limit: 12, offset: 0 })}`, {
      headers: HEADERS,
      timeout: 15000,
    }).catch(() => ({})),
  ]);
  const ar = detail?.artist || {};
  const list = albums?.hotAlbums || [];
  return {
    artist: {
      ...toArtist(ar),
      // The artist portrait is a different field than the plain picUrl.
      imageUrl: cover(ar.picUrl || ar.img1v1Url, 500),
    },
    tracks: (detail?.hotSongs || []).map(toTrack),
    albums: list.map(toAlbum),
    related: [],
  };
}

export async function playlist(id) {
  const payload = await getJSON(`${BASE}/api/v6/playlist/detail?${qs({ id })}`, {
    headers: HEADERS,
    timeout: 15000,
  });
  const p = payload?.playlist || {};

  // The detail endpoint only inlines the first ten tracks; the full order lives
  // in trackIds, so fetch the song objects in batches and keep the given order.
  const ids = (p.trackIds || []).map((t) => t.id).filter(Boolean);
  let tracks = [];
  if (ids.length > (p.tracks || []).length) {
    const batches = [];
    for (let i = 0; i < ids.length; i += 400) batches.push(ids.slice(i, i + 400));
    const pages = await Promise.all(
      batches.map((batch) =>
        getJSON(`${BASE}/api/song/detail?${qs({ ids: JSON.stringify(batch) })}`, {
          headers: HEADERS,
          timeout: 20000,
        }).catch(() => ({})),
      ),
    );
    const byId = new Map();
    for (const page of pages) {
      for (const song of page?.songs || []) byId.set(String(song.id), toTrack(song));
    }
    tracks = ids.map((songId) => byId.get(String(songId))).filter(Boolean);
  }
  if (!tracks.length) tracks = (p.tracks || []).map(toTrack);

  return {
    ...toPlaylist(p),
    description: clean(p.description) || undefined,
    tracks,
  };
}

async function safe(promise, fallback) {
  try {
    return await promise;
  } catch {
    return fallback;
  }
}

export async function home() {
  const [recommended, fresh, charts] = await Promise.all([
    safe(getJSON(`${BASE}/api/personalized/playlist?${qs({ limit: 6 })}`, {
      headers: HEADERS,
      timeout: 15000,
    }), {}),
    safe(getJSON(`${BASE}/api/personalized/newsong?${qs({ limit: 6 })}`, {
      headers: HEADERS,
      timeout: 15000,
    }), {}),
    safe(getJSON(`${BASE}/api/toplist`, { headers: HEADERS, timeout: 15000 }), {}),
  ]);

  const sections = [];
  const playlists = (recommended?.result || []).map(toPlaylist);
  if (playlists.length) {
    sections.push({ title: '推荐歌单', style: 'shelf', playlists });
  }
  const tracks = (fresh?.result || [])
    .map((item) => (item.song ? toTrack(item.song) : null))
    .filter(Boolean);
  if (tracks.length) {
    sections.push({ title: '新歌速递', style: 'songs', tracks });
  }
  const tops = (charts?.list || []).slice(0, 6).map(toPlaylist);
  if (tops.length) {
    sections.push({ title: '排行榜', style: 'shelf', playlists: tops });
  }
  return { sections };
}

export async function lyrics(songId) {
  const payload = await getJSON(
    `${BASE}/api/song/lyric?${qs({ id: songId, lv: 1, kv: 1, tv: -1 })}`,
    { headers: HEADERS, timeout: 15000 },
  );
  const lrc = String(payload?.lrc?.lyric || '').replace(/\r/g, '');
  const translation = String(payload?.tlyric?.lyric || '').replace(/\r/g, '');
  if (!lrc) return {};
  return { lrc, translation: translation || undefined };
}
