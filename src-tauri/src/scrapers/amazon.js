(function() {
  if (window.top !== window) return;
  if (window.__dpAmazonScraperStarted) return;
  window.__dpAmazonScraperStarted = true;

  const NONCE = "__DOWNPLAY_NONCE__";
  const CLOCK_RE = /^(?:\d{1,2}:)?\d{1,2}:\d{2}$/;
  const COUNT_RE = /(\d[\d,.\s]*)\s+(?:songs?|tracks?|canciones|pistas|titres|titel|brani|m[úu]sicas|曲)/i;
  const API_URL_RE = /music\.a2z\.com|music\.amazon\.|\/api\/|showhome|gettemplate|graphql|playlist|album/i;
  const SKIP_INTERFACE_RE = /shoveler|carousel|horizontalitem|squareitem|banner|upsell|dialog|modal|nav|button|header/i;
  const TRACK_INTERFACE_RE = /imagerow|textrow|track|song|playlistitem|tablerow/i;

  const state = {
    title: null,
    coverUrl: null,
    headerArtist: null,
    totalTracksHint: null,
    domMap: new Map(),
    apiMap: new Map(),
    gqlPaginationStarted: false,
    gqlPaginating: false,
    gqlPaginationDone: false,
    sent: false
  };

  function strVal(v) {
    if (typeof v === "string") return v.trim();
    if (v && typeof v === "object") {
      return (
        (typeof v.text === "string" && v.text.trim()) ||
        (typeof v.label === "string" && v.label.trim()) ||
        (typeof v.displayText === "string" && v.displayText.trim()) ||
        (typeof v.name === "string" && v.name.trim()) ||
        ""
      );
    }
    return "";
  }

  function parseCountHint(text) {
    if (!text) return null;
    const m = String(text).match(COUNT_RE);
    if (!m) return null;
    const digits = m[1].replace(/[^\d]/g, "");
    const n = parseInt(digits, 10);
    return Number.isFinite(n) && n > 0 && n < 10000 ? n : null;
  }

  function addTrack(map, title, artist, album, duration, coverUrl, order) {
    const cleanTitle = (title || "").trim();
    if (!cleanTitle) return false;
    const cleanArtist = (artist || "").trim();
    const cleanOrder = (typeof order === "number" && Number.isFinite(order)) ? order : null;
    const key = cleanArtist.toLowerCase() + "|" + cleanTitle.toLowerCase();
    const existing = map.get(key);
    if (existing) {
      if (!existing.album && album) existing.album = album;
      if (!existing.duration && duration) existing.duration = duration;
      if (!existing.coverUrl && coverUrl) existing.coverUrl = coverUrl;
      if (cleanOrder != null && (existing.order == null || cleanOrder < existing.order)) {
        existing.order = cleanOrder;
      }
      return false;
    }
    map.set(key, {
      title: cleanTitle,
      artist: cleanArtist || null,
      album: album || null,
      duration: duration ?? null,
      coverUrl: (typeof coverUrl === "string" && coverUrl.startsWith("https://")) ? coverUrl : null,
      order: cleanOrder
    });
    return true;
  }

  function extractGqlArtists(edgesContainer) {
    const edges = edgesContainer && edgesContainer.edges;
    if (!Array.isArray(edges)) return "";
    const names = [];
    const seen = new Set();
    for (const edge of edges) {
      const name = strVal(edge && edge.node && edge.node.name);
      if (name && !seen.has(name.toLowerCase())) {
        seen.add(name.toLowerCase());
        names.push(name);
      }
    }
    return names.join(", ");
  }

  function pickGqlImage(images) {
    if (!Array.isArray(images)) return null;
    let fallback = null;
    for (const im of images) {
      const u = im && typeof im.url === "string" ? im.url.trim() : "";
      if (!u.startsWith("https://")) continue;
      if (!fallback) fallback = u;
      if (typeof im.width === "number" && im.width >= 300 && im.width <= 800) return u;
    }
    return fallback;
  }

  function extractGraphqlResponse(json) {
    const data = json && json.data;
    if (!data || typeof data !== "object") return { conn: null, added: 0 };

    const container = (data.playlist && typeof data.playlist === "object" && data.playlist)
      || (data.album && typeof data.album === "object" && data.album)
      || null;
    if (!container) return { conn: null, added: 0 };

    if ((!state.title || /^amazon music$/i.test(state.title)) && typeof container.title === "string" && container.title.trim()) {
      state.title = container.title.trim();
    }
    if (!state.totalTracksHint && typeof container.trackCount === "number" && container.trackCount > 0 && container.trackCount < 10000) {
      state.totalTracksHint = container.trackCount;
    }
    if (!state.coverUrl) {
      const img = pickGqlImage(container.images);
      if (img) state.coverUrl = img;
    }
    if (data.album && !state.headerArtist) {
      const ha = extractGqlArtists(data.album.contributingArtists);
      if (ha) state.headerArtist = ha;
    }

    const conn = container.tracks && Array.isArray(container.tracks.edges) ? container.tracks : null;
    if (!conn) return { conn: null, added: 0 };

    let added = 0;
    for (const edge of conn.edges) {
      const node = edge && edge.node;
      if (!node || typeof node !== "object") continue;
      const title = strVal(node.title);
      if (!title) continue;

      const artist =
        extractGqlArtists(node.contributingArtists) ||
        strVal(node.artistName || node.artist);
      const album = strVal((node.album && (node.album.title || node.album.name)) || "");
      const duration = node.duration ?? node.durationSeconds ?? node.durationMs ?? null;
      const cover = pickGqlImage(node.images);

      let order = state.apiMap.size;
      if (typeof edge.cursor === "string") {
        const cm = edge.cursor.match(/^(\d{1,5}):/);
        if (cm) order = parseInt(cm[1], 10);
      } else if (typeof node.trackNumber === "number" && Number.isFinite(node.trackNumber)) {
        order = node.trackNumber;
      }

      if (addTrack(state.apiMap, title, artist, album, duration, cover, order)) {
        added++;
      }
    }

    return { conn, added };
  }

  function headersToPlainObject(h) {
    const out = {};
    if (h && typeof Headers !== "undefined" && h instanceof Headers) {
      h.forEach((v, k) => {
        if (k.toLowerCase() !== "content-length" && k.toLowerCase() !== "host") {
          out[k] = v;
        }
      });
    } else if (Array.isArray(h)) {
      for (const pair of h) {
        if (Array.isArray(pair) && pair.length >= 2) {
          const k = String(pair[0]);
          if (k.toLowerCase() !== "content-length" && k.toLowerCase() !== "host") {
            out[k] = String(pair[1]);
          }
        }
      }
    } else if (h && typeof h === "object") {
      for (const [k, v] of Object.entries(h)) {
        if (k.toLowerCase() !== "content-length" && k.toLowerCase() !== "host" && v != null) {
          out[k] = String(v);
        }
      }
    }
    const hasCt = Object.keys(out).some((k) => k.toLowerCase() === "content-type");
    if (!hasCt) out["content-type"] = "application/json";
    return out;
  }

  async function paginateGraphql(origFetch, reqUrl, reqHeaders, reqBodyObj, initialCursor) {
    state.gqlPaginationStarted = true;
    state.gqlPaginating = true;
    try {
      let cursor = initialCursor;
      let pages = 0;
      let limit = 100;
      let retriedLowerLimit = false;

      while (cursor && pages < 30 && !state.sent) {
        pages++;
        const nextVars = Object.assign({}, reqBodyObj.variables || {}, {
          afterCursor: cursor,
          firstLimit: limit
        });
        const nextBody = Object.assign({}, reqBodyObj, { variables: nextVars });

        const resp = await origFetch(reqUrl, {
          method: "POST",
          headers: reqHeaders,
          body: JSON.stringify(nextBody),
          credentials: "include"
        });
        if (!resp || !resp.ok) break;

        const txt = await resp.text();
        if (!txt || (txt[0] !== "{" && txt[0] !== "[")) break;
        const json = JSON.parse(txt);
        const { conn } = extractGraphqlResponse(json);
        const edgeCount = conn && Array.isArray(conn.edges) ? conn.edges.length : 0;

        if (edgeCount === 0 && limit === 100 && !retriedLowerLimit) {
          limit = 50;
          retriedLowerLimit = true;
          continue;
        }
        if (edgeCount === 0 || !conn || !conn.pageInfo || !conn.pageInfo.hasNextPage) {
          break;
        }
        const nextCursor = conn.pageInfo.endCursor;
        if (!nextCursor || nextCursor === cursor) {
          break;
        }
        cursor = nextCursor;
      }
    } catch (_) {
    } finally {
      state.gqlPaginating = false;
      state.gqlPaginationDone = true;
    }
  }

  const SKIP_JSON_KEYS = new Set([
    "onCreated", "onBound", "onViewed", "onFirstViewed",
    "onInteraction", "onLeave", "onBackPressed", "onRefresh",
    "onItemSelected", "contextMenu", "metricsContext", "observer",
    "iconButton", "actionButton", "buttons", "badge"
  ]);

  function inspectApiJson(root) {
    if (!root || typeof root !== "object") return;
    const stack = [root];
    let visited = 0;
    while (stack.length > 0 && visited < 150000) {
      const node = stack.pop();
      visited++;
      if (!node || typeof node !== "object") continue;
      if (Array.isArray(node)) {
        for (let i = node.length - 1; i >= 0; i--) {
          if (node[i] && typeof node[i] === "object") stack.push(node[i]);
        }
        continue;
      }

      if (!state.title) {
        const ht = strVal(node.headerText) || strVal(node.headerPrimaryText) || strVal(node.headerImageAltText);
        if (ht) state.title = ht;
      }
      if (!state.coverUrl && typeof node.headerImage === "string" && node.headerImage.startsWith("https://")) {
        state.coverUrl = node.headerImage;
      }
      if (!state.headerArtist) {
        const ha = strVal(node.headerSecondaryText);
        if (ha) state.headerArtist = ha;
      }
      if (!state.totalTracksHint) {
        for (const k of ["totalCount", "trackCount", "itemCount"]) {
          const val = node[k];
          if (typeof val === "number" && val > 0 && val < 10000) {
            state.totalTracksHint = val;
            break;
          }
        }
        if (!state.totalTracksHint && node.headerTertiaryText) {
          state.totalTracksHint = parseCountHint(strVal(node.headerTertiaryText));
        }
      }

      const iface = typeof node.interface === "string" ? node.interface : "";
      if (!SKIP_INTERFACE_RE.test(iface)) {
        const primary = strVal(node.primaryText);
        const s1 = strVal(node.secondaryText1);
        const s2 = strVal(node.secondaryText2);
        const s3 = strVal(node.secondaryText3);
        const rawDur = node.durationSeconds ?? node.durationInSeconds ?? node.durationInMillis ?? node.durationMs ?? node.duration ?? null;
        if (primary && (TRACK_INTERFACE_RE.test(iface) || s1 || s3 || rawDur != null)) {
          let duration = rawDur;
          let album = "";
          if (!duration && s3 && CLOCK_RE.test(s3)) {
            duration = s3;
          } else if (!duration && s2 && CLOCK_RE.test(s2)) {
            duration = s2;
          } else if (s2 && !CLOCK_RE.test(s2)) {
            album = s2;
          }
          const img = typeof node.image === "string" ? node.image
            : (typeof node.imageSrc === "string" ? node.imageSrc
            : (typeof node.artworkUrl === "string" ? node.artworkUrl : null));
          addTrack(state.apiMap, primary, s1, album, duration, img);
          continue;
        } else {
          const gTitle = strVal(node.title || node.trackTitle || node.songName);
          const gArtist =
            strVal(node.artistName || node.primaryArtistName || node.artist) ||
            (node.__typename === "Track" ? extractGqlArtists(node.contributingArtists) : "");
          if (gTitle && gArtist) {
            const gAlbum = strVal(node.albumName || node.albumTitle || (node.album && node.album.title));
            const gImg = typeof node.image === "string" ? node.image
              : (typeof node.artworkUrl === "string" ? node.artworkUrl
              : (typeof node.primaryImage === "string" ? node.primaryImage : pickGqlImage(node.images)));
            addTrack(state.apiMap, gTitle, gArtist, gAlbum, rawDur, gImg);
            if (!Array.isArray(node.tracks) && !Array.isArray(node.items)) {
              continue;
            }
          }
        }
      }

      const entries = Object.entries(node);
      for (let i = entries.length - 1; i >= 0; i--) {
        const [k, v] = entries[i];
        if (!SKIP_JSON_KEYS.has(k) && v && typeof v === "object") {
          stack.push(v);
        }
      }
    }
  }

  try {
    const origFetch = window.fetch;
    if (typeof origFetch === "function") {
      window.fetch = function(input, init) {
        const reqUrl = typeof input === "string" ? input : (input && (input.url || input.href)) || String(input || "");
        let reqHeaders = {};
        let directBodyPromise = null;
        if (API_URL_RE.test(reqUrl) && !reqUrl.includes("__DOWNPLAY_BRIDGE_HOST__")) {
          try {
            reqHeaders = headersToPlainObject((init && init.headers) || (input && input.headers));
            if (init && typeof init.body === "string") {
              directBodyPromise = Promise.resolve(init.body);
            } else if (typeof Request !== "undefined" && input instanceof Request && input.method === "POST") {
              directBodyPromise = input.clone().text().catch(() => "");
            }
          } catch (_) {}
        }

        const promise = origFetch.apply(this, arguments);
        if (API_URL_RE.test(reqUrl) && !reqUrl.includes("__DOWNPLAY_BRIDGE_HOST__")) {
          promise.then((resp) => {
            try {
              if (!resp || typeof resp.clone !== "function") return;
              resp.clone().text().then((txt) => {
                try {
                  if (!txt || (txt[0] !== "{" && txt[0] !== "[")) return;
                  const parsed = JSON.parse(txt);
                  const gqlRes = extractGraphqlResponse(parsed);
                  if (gqlRes.conn) {
                    const pageInfo = gqlRes.conn.pageInfo;
                    if (!state.gqlPaginationStarted && pageInfo && pageInfo.hasNextPage && pageInfo.endCursor && directBodyPromise) {
                      directBodyPromise.then((reqBodyStr) => {
                        try {
                          if (!reqBodyStr || state.gqlPaginationStarted) return;
                          const reqBodyObj = JSON.parse(reqBodyStr);
                          if (reqBodyObj && reqBodyObj.variables && (reqBodyObj.extensions || reqBodyObj.query)) {
                            paginateGraphql(origFetch, reqUrl, reqHeaders, reqBodyObj, pageInfo.endCursor);
                          }
                        } catch (_) {}
                      }).catch(() => {});
                    } else if ((!pageInfo || !pageInfo.hasNextPage) && !state.gqlPaginationStarted) {
                      state.gqlPaginationDone = true;
                    }
                  } else {
                    inspectApiJson(parsed);
                  }
                } catch (_) {}
              }).catch(() => {});
            } catch (_) {}
          }).catch(() => {});
        }
        return promise;
      };
    }
  } catch (_) {}

  try {
    const origOpen = XMLHttpRequest.prototype.open;
    const origSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function(method, url) {
      try { this.__dpUrl = typeof url === "string" ? url : ""; } catch (_) {}
      return origOpen.apply(this, arguments);
    };
    XMLHttpRequest.prototype.send = function() {
      try {
        this.addEventListener("load", () => {
          try {
            const reqUrl = this.__dpUrl || "";
            if (!API_URL_RE.test(reqUrl) || reqUrl.includes("__DOWNPLAY_BRIDGE_HOST__")) return;
            if (this.responseType === "json" && this.response) {
              inspectApiJson(this.response);
            } else if ((!this.responseType || this.responseType === "text") && typeof this.responseText === "string") {
              const txt = this.responseText.trim();
              if (txt && (txt[0] === "{" || txt[0] === "[")) {
                inspectApiJson(JSON.parse(txt));
              }
            }
          } catch (_) {}
        });
      } catch (_) {}
      return origSend.apply(this, arguments);
    };
  } catch (_) {}

  function walkDeep(root, visitor) {
    if (!root) return;
    const stack = [root];
    let visited = 0;
    while (stack.length > 0 && visited < 100000) {
      const node = stack.pop();
      visited++;
      if (!node) continue;
      const tag = node.tagName ? node.tagName.toUpperCase() : "";
      if (tag === "MUSIC-SHOVELER" || tag === "MUSIC-CAROUSEL") continue;
      if (tag) visitor(node);
      if (tag === "MUSIC-IMAGE-ROW" || tag === "MUSIC-TEXT-ROW" || tag === "MUSIC-DETAIL-HEADER") continue;
      if (node.shadowRoot) stack.push(node.shadowRoot);
      const children = node.children;
      if (children) {
        for (let i = children.length - 1; i >= 0; i--) {
          stack.push(children[i]);
        }
      }
    }
  }

  function readPropOrAttr(el, prop, attr) {
    try {
      const p = el[prop];
      if (typeof p === "string" && p.trim()) return p.trim();
    } catch (_) {}
    try {
      if (typeof el.getAttribute === "function") {
        const a = el.getAttribute(attr);
        if (a && a.trim()) return a.trim();
      }
    } catch (_) {}
    return "";
  }

  function scanReactNativeWebDom(rowElements) {
    let added = 0;

    const headlineEl = document.querySelector('[data-testid="PageHeaderMetadata_Headline"]');
    if (headlineEl) {
      const hTitle = (headlineEl.getAttribute("aria-label") || headlineEl.textContent || "").trim();
      if (hTitle) state.title = hTitle;
    }

    const countEl = document.querySelector('[data-testid="PageHeaderMetadata_TertiaryBox_TrackCount"]');
    if (countEl && !state.totalTracksHint) {
      const countText = (countEl.textContent || "").trim();
      let hint = parseCountHint(countText);
      if (!hint) {
        const digits = countText.replace(/[^\d]/g, "");
        const n = parseInt(digits, 10);
        if (Number.isFinite(n) && n > 0 && n < 10000) hint = n;
      }
      if (hint) state.totalTracksHint = hint;
    }

    const primaryEl = document.querySelector('[data-testid="PageHeaderMetadata_Primary"]');
    if (primaryEl && !state.headerArtist) {
      const href = primaryEl.getAttribute("href") || "";
      if (href.includes("/artists/")) {
        const ha = (primaryEl.textContent || "").trim();
        if (ha && ha !== state.title) state.headerArtist = ha;
      }
    }

    if (!state.coverUrl) {
      const thumbs = document.querySelectorAll('[data-testid="ImageryThumbnail"] img[src]');
      for (const img of thumbs) {
        if (img.closest('[data-testid="ListItem"], [data-testid*="Tile"]')) continue;
        const src = (img.getAttribute("src") || "").trim();
        if (src.startsWith("https://")) {
          state.coverUrl = src;
          break;
        }
      }
    }
    if (!state.coverUrl) {
      const bgSrc = (document.querySelector('[data-testid="DetailPage_BackgroundImage"] img[src]')?.getAttribute("src") || "").trim();
      if (bgSrc.startsWith("https://")) state.coverUrl = bgSrc;
    }

    const listItems = document.querySelectorAll('[data-testid="ListItem"]');
    for (const row of listItems) {
      rowElements.push(row);

      let order = null;
      const divs = row.querySelectorAll("div");
      for (const d of divs) {
        if (d.children.length > 0) continue;
        const txt = (d.textContent || "").trim();
        if (/^\d{1,4}$/.test(txt)) {
          order = parseInt(txt, 10);
          break;
        }
      }

      const cover = (row.querySelector('[data-testid="ListItemImage"] img[src]')?.getAttribute("src") || "").trim();

      const titleEl = row.querySelector('div[tabindex="-1"][aria-label]') || row.querySelector('a[href*="/tracks/"]');
      let title = (titleEl?.getAttribute("aria-label") || titleEl?.textContent || "").trim();
      if (!title) {
        for (const d of row.querySelectorAll('div[dir="auto"]')) {
          if (d.children.length > 0) continue;
          const txt = (d.textContent || "").trim();
          if (txt && !/^\d{1,4}$/.test(txt) && !CLOCK_RE.test(txt)) {
            title = txt;
            break;
          }
        }
      }

      const artistParts = [];
      const seenArtists = new Set();
      for (const a of row.querySelectorAll('a[href*="/artists/"]')) {
        const name = (a.textContent || "").trim();
        if (name && !seenArtists.has(name.toLowerCase())) {
          seenArtists.add(name.toLowerCase());
          artistParts.push(name);
        }
      }
      if (artistParts.length === 0) {
        for (const sp of row.querySelectorAll("span")) {
          if (sp.children.length > 0) continue;
          const txt = (sp.textContent || "").trim();
          if (!txt || txt === title || txt === "," || /^\d{1,4}$/.test(txt) || CLOCK_RE.test(txt)) continue;
          if (!seenArtists.has(txt.toLowerCase())) {
            seenArtists.add(txt.toLowerCase());
            artistParts.push(txt);
          }
        }
      }
      const artist = artistParts.join(", ");

      let album = "";
      for (const a of row.querySelectorAll('a[href*="/albums/"]')) {
        const txt = (a.textContent || "").trim();
        if (txt) {
          album = txt;
          break;
        }
      }

      let duration = null;
      for (const el of row.querySelectorAll("div, span")) {
        if (el.children.length > 0) continue;
        const txt = (el.textContent || "").trim();
        if (CLOCK_RE.test(txt)) {
          duration = txt;
          break;
        }
      }

      if (addTrack(state.domMap, title, artist, album, duration, cover, order)) {
        added++;
      }
    }

    return added;
  }

  function processHornetElement(el, rowElements) {
    const tag = el.tagName ? el.tagName.toUpperCase() : "";
    if (tag === "MUSIC-DETAIL-HEADER") {
      const hTitle =
        readPropOrAttr(el, "headline", "headline") ||
        readPropOrAttr(el, "primaryText", "primary-text") ||
        (el.shadowRoot && el.shadowRoot.querySelector("h1, [class*='headline'], [class*='title']")?.textContent?.trim()) ||
        "";
      if (hTitle) state.title = hTitle;

      const hImg =
        readPropOrAttr(el, "imageSrc", "image-src") ||
        (el.shadowRoot && el.shadowRoot.querySelector("img[src]")?.getAttribute("src")) ||
        "";
      if (hImg.startsWith("https://")) state.coverUrl = hImg;

      const hArtist =
        readPropOrAttr(el, "secondaryText1", "secondary-text-1") ||
        readPropOrAttr(el, "primaryText", "primary-text") ||
        "";
      if (hArtist && hArtist !== state.title) state.headerArtist = hArtist;

      if (!state.totalTracksHint) {
        const hintSource = [
          readPropOrAttr(el, "tertiaryText", "tertiary-text"),
          readPropOrAttr(el, "secondaryText2", "secondary-text-2"),
          el.textContent || "",
          (el.shadowRoot && el.shadowRoot.textContent) || ""
        ].join(" ");
        state.totalTracksHint = parseCountHint(hintSource);
      }
      return 0;
    }

    if (tag === "MUSIC-IMAGE-ROW" || tag === "MUSIC-TEXT-ROW") {
      rowElements.push(el);
      const sr = el.shadowRoot;
      const title =
        readPropOrAttr(el, "primaryText", "primary-text") ||
        (sr && sr.querySelector(".col1, [class*='primary'], music-link")?.textContent?.trim()) ||
        "";
      const s1 =
        readPropOrAttr(el, "secondaryText1", "secondary-text-1") ||
        (sr && sr.querySelector(".col2, [class*='secondary'] music-link")?.textContent?.trim()) ||
        "";
      const s2 =
        readPropOrAttr(el, "secondaryText2", "secondary-text-2") ||
        (sr && sr.querySelector(".col3")?.textContent?.trim()) ||
        "";
      const s3 =
        readPropOrAttr(el, "secondaryText3", "secondary-text-3") ||
        (sr && sr.querySelector(".col4")?.textContent?.trim()) ||
        "";
      const cover = readPropOrAttr(el, "imageSrc", "image-src");

      let duration = null;
      let album = "";
      if (s3 && CLOCK_RE.test(s3)) {
        duration = s3;
      } else if (s2 && CLOCK_RE.test(s2)) {
        duration = s2;
      } else if (s2) {
        album = s2;
      }

      return addTrack(state.domMap, title, s1, album, duration, cover) ? 1 : 0;
    }

    return 0;
  }

  function scanDom() {
    let added = 0;
    const rowElements = [];

    added += scanReactNativeWebDom(rowElements);

    const hornetEls = document.querySelectorAll("music-detail-header, music-image-row, music-text-row");
    for (const el of hornetEls) {
      if (el.closest("music-shoveler, music-carousel")) continue;
      added += processHornetElement(el, rowElements);
    }

    if (rowElements.length === 0 && state.domMap.size === 0) {
      walkDeep(document.body || document.documentElement, (el) => {
        added += processHornetElement(el, rowElements);
      });
    }

    if (!state.title) {
      const og = document.querySelector('meta[property="og:title"]')?.getAttribute("content")?.trim();
      if (og) state.title = og;
      else if (document.title) state.title = document.title.trim();
    }

    return { added, rowElements };
  }

  function findScrollContainer(sampleRow) {
    let cur = sampleRow;
    while (cur && cur !== document.body && cur !== document.documentElement) {
      try {
        const style = window.getComputedStyle(cur);
        if (
          cur.scrollHeight > cur.clientHeight + 50 &&
          /(auto|scroll)/i.test(style.overflowY || "")
        ) {
          return cur;
        }
      } catch (_) {}
      cur = cur.parentElement || (cur.getRootNode && cur.getRootNode().host) || null;
    }
    return document.scrollingElement || document.documentElement;
  }

  function isLoaderVisible(elapsed) {
    if (document.querySelector(".config-json-spinner-container")) return true;
    const logo = document.getElementById("logo");
    if (logo && logo.style.display !== "none" && logo.style.opacity !== "0") return true;
    if (
      document.getElementById("expo-reset") &&
      !document.querySelector('[data-testid="PageHeaderMetadata"], [data-testid="ListItem"]') &&
      elapsed < 12000
    ) {
      return true;
    }
    return document.readyState !== "complete";
  }

  function isAuthWallVisible() {
    if (/\/ap\/signin|\/signin/i.test(location.pathname || "")) return true;
    if (document.querySelector('form[name="signIn"], input[name="email"][type="email"]')) return true;
    return false;
  }

  function isPrivateOrUnavailableVisible() {
    const txt = (document.body && document.body.innerText) || "";
    return /not\s+found|unavailable|private|couldn.?t\s+find|something\s+went\s+wrong|no\s+se\s+encontr|no\s+est[aá]\s+disponible|privad|algo\s+sali/i.test(txt);
  }

  function compactTrack(t) {
    const out = { title: t.title };
    if (t.artist) out.artist = t.artist;
    if (t.album) out.album = t.album;
    if (t.duration != null && t.duration !== "") out.duration = t.duration;
    if (t.coverUrl) out.coverUrl = t.coverUrl;
    return out;
  }

  function sendPayload(errorCode) {
    if (state.sent) return;
    state.sent = true;

    const byOrder = (a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER);
    const sortedDomRaw = Array.from(state.domMap.values()).sort(byOrder);
    const sortedApiRaw = Array.from(state.apiMap.values()).sort(byOrder);

    let domTracks = sortedDomRaw.map(compactTrack);
    let apiTracks = sortedApiRaw.map(compactTrack);

    if (
      (apiTracks.length > domTracks.length && apiTracks.length >= 100) ||
      (domTracks.length >= 100 && apiTracks.length >= 100)
    ) {
      const apiPrimary = apiTracks.length > domTracks.length;
      const primary = apiPrimary ? apiTracks : domTracks;
      const secondary = apiPrimary ? domTracks : apiTracks;
      const lookup = new Map();
      for (const item of secondary) {
        const k = (item.artist || "").toLowerCase() + "|" + (item.title || "").toLowerCase();
        if (!lookup.has(k)) lookup.set(k, item);
      }
      for (const item of primary) {
        const k = (item.artist || "").toLowerCase() + "|" + (item.title || "").toLowerCase();
        const extra = lookup.get(k);
        if (extra) {
          if (!item.album && extra.album) item.album = extra.album;
          if (!item.duration && extra.duration) item.duration = extra.duration;
          if (!item.coverUrl && extra.coverUrl) item.coverUrl = extra.coverUrl;
        }
      }
      if (apiPrimary) {
        domTracks = [];
        apiTracks = primary;
      } else {
        domTracks = primary;
        apiTracks = [];
      }
    }

    const payload = {
      title: state.title,
      coverUrl: state.coverUrl,
      headerArtist: state.headerArtist,
      totalTracksHint: state.totalTracksHint,
      domTracks,
      apiTracks,
      error: errorCode || null
    };

    window.__dpSendBridgePayload(NONCE, payload);
  }

  const startedAt = Date.now();
  let firstTrackAt = 0;
  let loaderGoneAt = 0;
  let bottomStaleTicks = 0;
  let scrollSteps = 0;
  let reachedHintAt = 0;
  let lastDomCount = 0;
  let lastApiCount = 0;

  const timer = setInterval(() => {
    if (state.sent) {
      clearInterval(timer);
      return;
    }
    const elapsed = Date.now() - startedAt;
    if (state.gqlPaginating && elapsed < 85000) {
      return;
    }
    if (state.gqlPaginationDone && state.apiMap.size > 0) {
      clearInterval(timer);
      sendPayload(null);
      return;
    }

    const loaderActive = isLoaderVisible(elapsed);
    if (!loaderActive && loaderGoneAt === 0) {
      loaderGoneAt = elapsed;
    }

    const { rowElements } = scanDom();
    const domCount = state.domMap.size;
    const apiCount = state.apiMap.size;
    const currentCount = Math.max(domCount, apiCount);

    if (currentCount === 0) {
      if (elapsed > 3500 && isAuthWallVisible()) {
        clearInterval(timer);
        sendPayload("AUTH_REQUIRED");
        return;
      }
      if (elapsed > 4000 && document.readyState === "complete" && isPrivateOrUnavailableVisible()) {
        clearInterval(timer);
        sendPayload("AUTH_REQUIRED");
        return;
      }
      if (elapsed > 22000 || (loaderGoneAt > 0 && elapsed - loaderGoneAt > 6000)) {
        clearInterval(timer);
        sendPayload("EMPTY_PLAYLIST");
        return;
      }
      return;
    }

    if (firstTrackAt === 0) {
      firstTrackAt = elapsed;
    }

    if (state.totalTracksHint && currentCount >= state.totalTracksHint) {
      if (reachedHintAt === 0) {
        reachedHintAt = elapsed;
        return;
      }
      clearInterval(timer);
      sendPayload(null);
      return;
    }

    const countsGrew = domCount > lastDomCount || apiCount > lastApiCount;
    if (countsGrew) {
      lastDomCount = domCount;
      lastApiCount = apiCount;
    }

    const maxScrollSteps = Math.max(
      45,
      Math.min(250, Math.ceil((state.totalTracksHint || 300) / 4))
    );
    let moved = false;
    if (rowElements.length > 0 && scrollSteps < maxScrollSteps) {
      const container = findScrollContainer(rowElements[rowElements.length - 1]);
      if (container) {
        const before = container.scrollTop;
        const maxTop = Math.max(0, container.scrollHeight - container.clientHeight);
        if (before < maxTop - 4) {
          const step = Math.max(800, Math.floor((container.clientHeight || 800) * 0.95));
          container.scrollTop = Math.min(maxTop, before + step);
          container.dispatchEvent(new Event("scroll"));
          if (container === document.documentElement || container === document.body || container === document.scrollingElement) {
            window.scrollBy(0, step);
          }
          scrollSteps++;
          moved = container.scrollTop > before;
        } else if (state.totalTracksHint && currentCount < state.totalTracksHint && maxTop > 8) {
          container.scrollTop = Math.max(0, maxTop - 2);
          container.scrollTop = maxTop;
          container.dispatchEvent(new Event("scroll"));
        }
      }
    }

    if (countsGrew || moved) {
      bottomStaleTicks = 0;
    } else {
      bottomStaleTicks++;
    }

    const hasMoreExpected = Boolean(
      state.totalTracksHint && currentCount < state.totalTracksHint - 2
    );
    const nearComplete = Boolean(
      state.totalTracksHint && currentCount >= state.totalTracksHint - 2
    );
    const bottomLimit = nearComplete ? 4 : (hasMoreExpected ? 16 : 8);

    if (
      elapsed > 85000 ||
      (elapsed - firstTrackAt > 55000) ||
      scrollSteps >= maxScrollSteps ||
      (!moved && bottomStaleTicks >= bottomLimit)
    ) {
      clearInterval(timer);
      sendPayload(null);
    }
  }, 250);
})();
