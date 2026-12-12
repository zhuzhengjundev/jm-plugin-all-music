# jm-plugin-all-music

[简体中文](README.md) | English

A community plugin for [YesPlayMusic](https://github.com/qier222/YesPlayMusic) 3.0.0 and later. Not an official plugin.

The catalog (home, Discover, albums, artists, playlists, lyrics) comes from NetEase Cloud Music's anonymous endpoints and needs no sign-in. Track search starts with NetEase and then merges results from Migu, Qianqian, Kugou, QQ, Qishui, Bilibili, StreetVoice, 5sing and Bodian; each result plays from its own source. When a source cannot provide a URL, the same title is looked up on Kuwo and then QQ Music (configurable).

The source list follows the domestic sources in [musicdl](https://github.com/CharlesPikachu/musicdl). Every protocol is reimplemented for the QuickJS plugin runtime; Python is not required.

## Sources

| Source | Search | Audio | Lyrics | Notes |
| --- | --- | --- | --- | --- |
| NetEase Cloud Music | ✅ catalog | GDStudio mirror (FLAC / 320 / 128) | ✅ plus translation | The official playback API no longer answers anonymous clients |
| Kuwo | ✅ | mobile endpoint / Bodian proxy | ✅ | Always on |
| Migu Music | ✅ | listen-url (LQ/PQ/HQ/SQ, best available) | ✅ | Paid tracks have no public URL |
| Qianqian Music | ✅ | tracklink (3000/320/128/64) | ✅ | Most of the catalog is paid; free previews still play |
| Kugou Music | ✅ | legacy CDN (free tracks) + public mirror | ✅ | Paid tracks usually fail |
| QQ Music | ✅ | vkeys mirror (FLAC/320/128) | ✅ | Paid tracks may fail |
| Qishui / Soda | best effort | share-page preview | ✅ per line | The search API often returns nothing; the share page may only expose a preview |
| Bilibili | ✅ video search | DASH audio track | — | Needs a Referer; videos without a separate audio track fail |
| StreetVoice | ✅ | HLS | ✅ | Mostly independent artists |
| 5sing | ✅ | ✅ | ✅ | Plays only tracks the uploader left public |
| Bodian | ✅ | signed Bodian API | ✅ | Needs `freeSign`, cached with the search result |

## Discover

The Discover page is built from NetEase's anonymous endpoints and needs no sign-in:

- **Featured**: recommended playlists, new songs and charts.
- **Playlists**: browse by category (all, Chinese, Western, pop, rock, folk, electronic, hip-hop, easy listening, jazz, classical, soundtracks), plus a best-playlists shelf.
- **Charts**: every NetEase chart; open one for its full playlist.
- **New albums**: a grid of recent releases.

## Install

Open Settings → Plugins → Install and paste the repository URL, or download this folder and use "Install from local folder":

```
https://github.com/zhuzhengjundev/jm-plugin-all-music
```

## Settings

- **Quality**: follow the player / lossless / 320 kbps / 128 kbps. Sources fall back automatically.
- **Cross-source fallback**: when a source fails, look the same recording up on Kuwo and then QQ Music: a candidate must share an artist, be within eight seconds of the original, and carry the same version markers. On by default.
- **Per-source switches**: each source can be removed from search results individually.
- **Skip pre-playback check**: troubleshooting only.

## What happens in the background

- Every direct link is probed with `HEAD`, then re-checked with a one-byte `Range` GET when the server refuses `HEAD`; expired signatures and error pages never reach the player.
- The NetEase and Kuwo audio routes have independent circuit breakers: after repeated failures they cool down for 30 seconds, 2 minutes, then 10 minutes. Links are cached for 5 minutes.
- Each extra search source gets at most 6 seconds; a timeout or error only skips that source.
- Local playlists and Liked Songs live in the app. Playback still goes through the source, so a saved track only plays while its source can still serve it.

## Notes

- Every source uses public, sign-in-free endpoints. Paywalls are not bypassed: paid tracks either report an error or return a preview.
- Qishui's anonymous search currently returns empty for most queries. When it does return results, playback goes through the public share page and may be a preview.
- This plugin only resolves and plays links that the public services already provide. It does not download, store or relay audio files.

## License

MIT
