(function() {
  if (window.top !== window) return;
  if (window.__dpSpotifyScraperStarted) return;
  window.__dpSpotifyScraperStarted = true;

  const NONCE = "__DOWNPLAY_NONCE__";
  const state = {
    title: "",
    coverUrl: "",
    totalTracksHint: null,
    domMap: new Map(),
    apiMap: new Map(),
    sent: false
  };

  function cleanText(v) {
    return String(v || "").replace(/\s+/g, " ").trim();
  }

  function extractSpotifyApi(obj) {
    if (!obj || typeof obj !== "object") return;
    try {
      const pl = (obj.data && (obj.data.playlistV2 || obj.data.albumUnion))
        || (typeof obj.uri === "string" && /^spotify:(playlist|album):/i.test(obj.uri) ? obj : null);
      if (!pl) return;
      if (typeof pl.name === "string" && !state.title) {
        state.title = cleanText(pl.name);
      }
      const content = pl.content || pl.tracks || pl.tracksV2;
      if (content && typeof content.totalCount === "number" && content.totalCount > 0) {
        state.totalTracksHint = content.totalCount;
      } else if (content && typeof content.total === "number" && content.total > 0) {
        state.totalTracksHint = content.total;
      }
      const items = Array.isArray(content && content.items) ? content.items : null;
      if (!items) return;
      for (const item of items) {
        const track = (item && (item.itemV2 && item.itemV2.data)) || (item && item.track) || item;
        if (!track || typeof track.name !== "string") continue;
        const title = cleanText(track.name);
        if (!title) continue;
        let artist = "";
        if (track.artists && Array.isArray(track.artists.items)) {
          artist = track.artists.items.map((a) => cleanText((a && a.profile && a.profile.name) || (a && a.name))).filter(Boolean).join(", ");
        } else if (Array.isArray(track.artists)) {
          artist = track.artists.map((a) => cleanText((a && a.profile && a.profile.name) || (a && a.name))).filter(Boolean).join(", ");
        } else if (track.firstArtist || track.otherArtists) {
          const first = Array.isArray(track.firstArtist && track.firstArtist.items) ? track.firstArtist.items : [];
          const other = Array.isArray(track.otherArtists && track.otherArtists.items) ? track.otherArtists.items : [];
          artist = first.concat(other).map((a) => cleanText((a && a.profile && a.profile.name) || (a && a.name))).filter(Boolean).join(", ");
        }
        const album = cleanText((track.albumOfTrack && track.albumOfTrack.name) || (track.album && track.album.name) || "");
        const ms = (track.duration && track.duration.totalMilliseconds) || track.duration_ms || 0;
        const dur = ms > 0 ? Math.round(ms / 1000) : null;
        const key = (artist.toLowerCase() + "|" + title.toLowerCase());
        if (!state.apiMap.has(key)) {
          state.apiMap.set(key, { title, artist, album, duration: dur, order: state.apiMap.size + 1 });
        }
      }
    } catch (_) {}
  }

  if (typeof window.fetch === "function") {
    const origFetch = window.fetch;
    window.fetch = async function(...args) {
      const resp = await origFetch.apply(this, args);
      try {
        const u = String((args[0] && args[0].url) || args[0] || "");
        if (/spotify\.com/i.test(u)) {
          resp.clone().json().then(extractSpotifyApi).catch(() => {});
        }
      } catch (_) {}
      return resp;
    };
  }

  function scanSpotifyDom() {
    if (!state.title) {
      const h1 = document.querySelector('h1[data-encore-id="text"], span[data-testid="entityTitle"] h1, h1');
      if (h1) state.title = cleanText(h1.textContent);
    }
    if (!state.coverUrl) {
      const img = document.querySelector('img[data-testid="playlist-image"], img[data-testid="entity-image"]');
      if (img && img.src) state.coverUrl = img.src;
    }
    const tracklistRoot = document.querySelector('[data-testid="playlist-tracklist"], [data-testid="track-list"]') || document;
    const rows = Array.from(tracklistRoot.querySelectorAll('[data-testid="tracklist-row"]')).filter(
      (row) => !row.closest('[data-testid*="recommend" i], [aria-label*="Recommend" i], [aria-label*="Recomendad" i]')
    );
    for (const row of rows) {
      const titleEl = row.querySelector('a[data-testid="internal-track-link"] div, a[data-testid="internal-track-link"], [data-testid="tracklist-row"] a div');
      const title = cleanText(titleEl && titleEl.textContent);
      if (!title) continue;
      let artistLinks = row.querySelectorAll('a[href*="/artist/"]');
      if (!artistLinks.length) {
        const titleCell = row.querySelector('[aria-colindex="2"]') || (titleEl && titleEl.closest('[role="gridcell"]')) || row;
        artistLinks = titleCell.querySelectorAll('a:not([data-testid="internal-track-link"]):not([href*="/album/"]):not([href*="/track/"])');
      }
      let artist = Array.from(artistLinks).map((a) => cleanText(a.textContent)).filter(Boolean).join(", ");
      if (!artist) {
        const titleCell = row.querySelector('[aria-colindex="2"]') || (titleEl && titleEl.closest('[role="gridcell"]'));
        if (titleCell) {
          const candidates = Array.from(titleCell.querySelectorAll('span'))
            .map((s) => cleanText(s.textContent))
            .filter((txt) => txt && txt !== title && txt !== "E" && !/^\d{1,2}:\d{2}$/.test(txt));
          if (candidates.length > 0) {
            artist = candidates[candidates.length - 1];
          }
        }
      }
      const albumEl = row.querySelector('a[href*="/album/"]');
      const album = cleanText(albumEl && albumEl.textContent) || undefined;
      const cols = row.querySelectorAll('[role="gridcell"]');
      let duration = "";
      if (cols.length > 0) {
        const lastTxt = cleanText(cols[cols.length - 1].textContent);
        if (/^\d{1,2}:\d{2}$/.test(lastTxt)) duration = lastTxt;
      }
      const emptyKey = "|" + title.toLowerCase();
      if (artist && state.domMap.has(emptyKey)) {
        const prev = state.domMap.get(emptyKey);
        state.domMap.delete(emptyKey);
        const key = artist.toLowerCase() + "|" + title.toLowerCase();
        state.domMap.set(key, {
          title,
          artist,
          album: album || prev.album,
          duration: duration || prev.duration,
          order: prev.order
        });
        continue;
      }
      const key = artist.toLowerCase() + "|" + title.toLowerCase();
      if (!state.domMap.has(key) && (!state.totalTracksHint || state.domMap.size < state.totalTracksHint)) {
        state.domMap.set(key, { title, artist, album, duration: duration || undefined, order: state.domMap.size + 1 });
      }
    }
    return rows;
  }

  function send(errorCode) {
    if (state.sent) return;
    state.sent = true;
    const payload = {
      title: state.title,
      coverUrl: state.coverUrl,
      totalTracksHint: state.totalTracksHint,
      domTracks: Array.from(state.domMap.values()),
      apiTracks: Array.from(state.apiMap.values()),
      error: errorCode || null
    };
    window.__dpSendBridgePayload(NONCE, payload);
  }

  const startedAt = Date.now();
  let lastCount = 0;
  let stale = 0;
  const timer = setInterval(() => {
    if (state.sent) { clearInterval(timer); return; }
    const elapsed = Date.now() - startedAt;
    const rows = scanSpotifyDom();
    const count = Math.max(state.domMap.size, state.apiMap.size);
    if (count === 0) {
      const txt = (document.body && document.body.innerText) || "";
      if (elapsed > 3500 && (/\/login/i.test(location.pathname || "") || /couldn.?t\s+find|page\s+not\s+available|no\s+se\s+pudo\s+encontrar|privad/i.test(txt))) {
        clearInterval(timer);
        send("AUTH_REQUIRED");
        return;
      }
      if (elapsed > 20000) {
        clearInterval(timer);
        send("EMPTY_PLAYLIST");
      }
      return;
    }
    if (state.totalTracksHint && count >= state.totalTracksHint) {
      clearInterval(timer);
      send(null);
      return;
    }
    if (rows.length > 0) {
      try { rows[rows.length - 1].scrollIntoView({ block: "end" }); } catch (_) {}
    }
    if (count > lastCount) {
      lastCount = count;
      stale = 0;
    } else {
      stale++;
    }
    if (stale >= 8 || elapsed > 55000) {
      clearInterval(timer);
      send(null);
    }
  }, 500);
})();
