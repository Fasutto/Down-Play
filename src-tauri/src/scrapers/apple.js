(function() {
  if (window.top !== window) return;
  if (window.__dpAppleScraperStarted) return;
  window.__dpAppleScraperStarted = true;
  const NONCE = "__DOWNPLAY_NONCE__";
  let sent = false;

  function scanApple() {
    const titleEl = document.querySelector('[data-testid="non-editable-product-title"], h1');
    const title = (titleEl?.textContent || document.querySelector('meta[property="og:title"]')?.getAttribute("content") || document.title || "").trim();
    const coverEl = document.querySelector('[data-testid="artwork-component"] img[src], picture source[srcset]');
    const rawCover = coverEl?.getAttribute("src") || (coverEl?.getAttribute("srcset") || "").split(" ")[0] || "";
    const coverUrl = rawCover.startsWith("https://") ? rawCover : null;

    const rows = document.querySelectorAll('.songs-list-row, [data-testid="track-list-item"]');
    if (rows.length > 0) {
      try { rows[rows.length - 1].scrollIntoView({ block: "end" }); } catch (_) {}
    }
    const domTracks = [];
    const seen = new Set();
    for (const row of rows) {
      const tEl = row.querySelector('.songs-list-row__song-name, [data-testid="track-title"]');
      const songTitle = (tEl?.textContent || "").trim();
      if (!songTitle) continue;
      const artistLinks = Array.from(row.querySelectorAll('.songs-list-row__by-line a, [data-testid="track-column-secondary"] a'));
      const artist = artistLinks.map((a) => (a.textContent || "").trim()).filter(Boolean).join(", ");
      const albumEl = row.querySelector('.songs-list-row__column--album a, [data-testid="track-column-tertiary"] a');
      const album = (albumEl?.textContent || "").trim() || null;
      const durEl = row.querySelector('.songs-list-row__length, time');
      const duration = (durEl?.textContent || "").trim() || null;
      const key = artist.toLowerCase() + "|" + songTitle.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      domTracks.push({ title: songTitle, artist: artist || null, album, duration });
    }
    return { title, coverUrl, domTracks };
  }

  function send(payload) {
    if (sent) return;
    sent = true;
    window.__dpSendBridgePayload(NONCE, payload);
  }

  const startedAt = Date.now();
  let lastCount = 0;
  let stable = 0;
  const timer = setInterval(() => {
    const elapsed = Date.now() - startedAt;
    const data = scanApple();
    if (data.domTracks.length > 0) {
      if (data.domTracks.length > lastCount) {
        lastCount = data.domTracks.length;
        stable = 0;
      } else {
        stable++;
      }
      if (stable >= 4 || elapsed > 18000) {
        clearInterval(timer);
        send({ title: data.title, coverUrl: data.coverUrl, domTracks: data.domTracks, apiTracks: [] });
      }
      return;
    }
    if (elapsed > 4500) {
      const host = (location.hostname || "").toLowerCase();
      const bodyText = (document.body && document.body.innerText) || "";
      if (
        /idmsa\.apple\.com|appleid\.apple\.com/i.test(host) ||
        /sign\s+in|iniciar\s+sesi[oó]n|not\s+available|no\s+disponible/i.test(bodyText)
      ) {
        clearInterval(timer);
        send({ title: data.title, coverUrl: data.coverUrl, domTracks: [], apiTracks: [], error: "AUTH_REQUIRED" });
        return;
      }
    }
    if (elapsed > 20000) {
      clearInterval(timer);
      send({ title: data.title, coverUrl: data.coverUrl, domTracks: [], apiTracks: [] });
    }
  }, 400);
})();
