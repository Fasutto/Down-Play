import type { Plugin } from 'vite';
import { spawn, spawnSync } from 'child_process';
import crypto from 'crypto';
import type { IncomingMessage, ServerResponse } from 'http';
import path from 'path';
import fs from 'fs';
import os from 'os';

const APP_VERSION: string = (() => {
  try {
    const pkgPath = path.resolve(__dirname, '..', 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    return typeof pkg?.version === 'string' && pkg.version ? pkg.version : '1.8.3';
  } catch {
    return '1.8.3';
  }
})();

function findInSystemPath(exeName: string): string | null {
  const pathEnv = process.env.PATH || '';
  for (const dir of pathEnv.split(path.delimiter)) {
    if (!dir || !path.isAbsolute(dir)) continue;
    const candidate = path.join(dir, exeName);
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

function getBinaryPaths() {
  const isWin = process.platform === 'win32';
  const ytExe = isWin ? 'yt-dlp.exe' : 'yt-dlp';
  const ffExe = isWin ? 'ffmpeg.exe' : 'ffmpeg';

  const projectRoot = path.resolve(__dirname, '..');
  const localBin = path.join(projectRoot, 'bin');

  const localYtDlp = path.join(localBin, ytExe);
  const ytDlpPath = fs.existsSync(localYtDlp)
    ? localYtDlp
    : findInSystemPath(ytExe);

  const localFfmpeg = path.join(localBin, ffExe);
  const ffmpegPath = fs.existsSync(localFfmpeg)
    ? localFfmpeg
    : findInSystemPath(ffExe);

  return { ytDlpPath, ffmpegPath };
}

function validateSponsorBlockMode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  switch (raw.trim().toLowerCase()) {
    case 'sponsor':
      return 'sponsor';
    case 'music':
      return 'sponsor,music_offtopic';
    case 'all':
      return 'sponsor,selfpromo,interaction,intro,outro,music_offtopic';
    default:
      return null;
  }
}

function validateCookiesFile(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('-') || /[\x00-\x1f\x7f]/.test(trimmed)) return null;
  if (!trimmed.toLowerCase().endsWith('.txt')) return null;
  try { return fs.statSync(trimmed).isFile() ? trimmed : null; } catch { return null; }
}

function validateCookiesBrowser(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const v = raw.trim().toLowerCase();
  return ['chrome', 'edge', 'firefox', 'brave', 'opera'].includes(v) ? v : null;
}

function isCookieDbLockError(raw: string): boolean {
  const lower = raw.toLowerCase();
  return (
    (lower.includes('could not copy') && lower.includes('cookie database')) ||
    lower.includes('failed to decrypt') ||
    lower.includes('dpapi') ||
    (lower.includes('cookie') && lower.includes('database') && lower.includes('lock'))
  );
}

function stripCookiesArgs(args: string[]): string[] {
  const cleaned: string[] = [];
  let skipNext = false;
  for (const arg of args) {
    if (skipNext) {
      skipNext = false;
      continue;
    }
    if (arg === '--cookies-from-browser') {
      skipNext = true;
      continue;
    }
    cleaned.push(arg);
  }
  return cleaned;
}

function enrichYtDlpError(raw: string): string {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    lines.push(trimmed);
  }
  const deduped = lines.join('\n');
  if (!deduped) return '';
  if (isCookieDbLockError(deduped)) {
    return 'Browser cookie database is locked or encrypted. Close the browser, use Firefox, or select a cookies.txt file.';
  }
  const lower = deduped.toLowerCase();
  if (lower.includes('timed out') || lower.includes('connect timeout')) {
    return 'Connection timed out. Check the URL or your internet connection.';
  }
  if (
    lower.includes('getaddrinfo failed') ||
    lower.includes('failed to resolve') ||
    lower.includes('name or service not known')
  ) {
    return 'Could not reach this website. Check that the URL is valid.';
  }
  if (lower.includes('[ssl:') || lower.includes('ssl:') || lower.includes('unexpected_eof')) {
    return 'Secure connection (SSL) failed. Check that the URL is valid.';
  }
  if (lower.includes('playlists that require authentication') || lower.includes('skip=authcheck')) {
    return 'Could not load playlist. Check that the URL is valid or your cookies are active.';
  }
  if (lower.includes('sign in to confirm') || lower.includes('private video') || lower.includes('members-only')) {
    return 'This content requires sign-in or valid cookies.';
  }
  if (lower.includes('video unavailable')) {
    return 'Video unavailable.';
  }
  if (lower.includes('http error 404') || lower.includes('404: not found')) {
    return 'Page not found (404). Check that the URL is valid.';
  }
  if (lower.includes('http error 403') || lower.includes('403: forbidden')) {
    return 'Access denied (403).';
  }
  if (lower.includes('unsupported url')) {
    return 'This URL is not supported.';
  }
  if (lower.includes('unable to download webpage')) {
    return 'Could not access this URL. Check that the link is valid.';
  }
  const firstLine = deduped.split('\n')[0]?.trim() || deduped;
  const withoutPrefix = firstLine.replace(/^ERROR:\s*(?:\[[^\]]+\]\s*(?:[^:]+:\s*)?)?/i, '').trim();
  const clean = withoutPrefix.split(' (caused by ')[0].split('; please report')[0].trim();
  return clean.length > 140 ? `${clean.slice(0, 137)}...` : clean;
}

function validateSubtitleLang(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || /^(off|none)$/i.test(trimmed)) return null;
  if (/^all$/i.test(trimmed)) return 'all';
  const re = /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9_]{2,24}){0,3}$/;
  const parts: string[] = [];
  const seen = new Set<string>();
  for (const seg of trimmed.split(',')) {
    const s = seg.trim();
    if (!s) continue;
    if (!re.test(s)) return null;
    const key = s.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      parts.push(s);
      if (parts.length >= 200) break;
    }
  }
  return parts.length > 0 ? parts.join(',') : null;
}

function parseAvailableSubtitles(data: any): string[] | undefined {
  const langs = new Set<string>();
  const manualMap = data?.subtitles;
  if (manualMap && typeof manualMap === 'object') {
    for (const k of Object.keys(manualMap)) {
      const clean = k.trim();
      if (clean && clean.toLowerCase() !== 'live_chat') {
        langs.add(clean);
      }
    }
  }
  const autoMap = data?.automatic_captions;
  if (autoMap && typeof autoMap === 'object') {
    const validAuto = Object.keys(autoMap)
      .map((k) => k.trim())
      .filter((k) => k && k.toLowerCase() !== 'live_chat');
    const origAuto = validAuto.filter((k) => k.toLowerCase().endsWith('-orig'));
    if (origAuto.length > 0) {
      for (const k of origAuto) langs.add(k);
    } else if (typeof data?.language === 'string' && data.language.trim()) {
      const target = data.language.trim().toLowerCase();
      const found = validAuto.find((k) => k.toLowerCase() === target);
      if (found) langs.add(found);
    } else if (validAuto.length <= 5) {
      for (const k of validAuto) langs.add(k);
    }
  }
  if (langs.size === 0) return undefined;
  const priority = ['es', 'en', 'pt', 'fr', 'de', 'ja', 'ko'];
  const ordered: string[] = [];
  for (const p of priority) {
    if (langs.delete(p)) ordered.push(p);
  }
  ordered.push(...Array.from(langs).sort());
  return ordered.slice(0, 50);
}

function parseVttToLrcNode(vtt: string): string | null {
  const parseTs = (raw: string): number | null => {
    const parts = raw.trim().replace(',', '.').split(':');
    if (parts.length === 2) {
      const m = parseFloat(parts[0]);
      const s = parseFloat(parts[1]);
      return Number.isFinite(m) && Number.isFinite(s) ? m * 60 + s : null;
    }
    if (parts.length === 3) {
      const h = parseFloat(parts[0]);
      const m = parseFloat(parts[1]);
      const s = parseFloat(parts[2]);
      return Number.isFinite(h) && Number.isFinite(m) && Number.isFinite(s) ? h * 3600 + m * 60 + s : null;
    }
    return null;
  };
  const fmtTs = (sec: number) => {
    const totalCentis = Math.round(Math.max(0, sec) * 100);
    const mins = Math.floor(totalCentis / 6000);
    const secs = Math.floor((totalCentis % 6000) / 100);
    const centis = totalCentis % 100;
    return `[${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(centis).padStart(2, '0')}]`;
  };
  const out: string[] = [];
  let prev = '';
  let curStart: number | null = null;
  let texts: string[] = [];
  const flush = () => {
    if (curStart !== null) {
      const clean = texts.join(' ').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
      if (clean && clean !== prev) {
        out.push(`${fmtTs(curStart)} ${clean}`);
        prev = clean;
      }
    }
    curStart = null;
    texts = [];
  };
  for (const rawLine of vtt.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) {
      flush();
      continue;
    }
    if (line === 'WEBVTT' || line.startsWith('Kind:') || line.startsWith('Language:')) continue;
    const arrowIdx = line.indexOf('-->');
    if (arrowIdx !== -1) {
      flush();
      curStart = parseTs(line.slice(0, arrowIdx));
      continue;
    }
    if (curStart !== null) texts.push(line);
  }
  flush();
  return out.length > 0 ? out.join('\n') : null;
}

function discoverSidecarsNode(mediaPath: string): { subtitles: { lang: string; filePath: string }[]; lrcPath: string | null } {
  const parent = path.dirname(mediaPath);
  const ext = path.extname(mediaPath);
  const stem = path.basename(mediaPath, ext);
  const prefix = `${stem}.`;
  const subtitles: { lang: string; filePath: string }[] = [];
  let lrcPath: string | null = null;
  try {
    for (const name of fs.readdirSync(parent)) {
      if (!name.startsWith(prefix)) continue;
      const full = path.join(parent, name);
      try {
        if (!fs.statSync(full).isFile()) continue;
      } catch {
        continue;
      }
      const lowerExt = path.extname(name).toLowerCase();
      if (lowerExt === '.vtt') {
        const mid = name.slice(prefix.length, name.length - lowerExt.length).trim();
        subtitles.push({ lang: mid || 'sub', filePath: full });
      } else if (lowerExt === '.lrc' && !lrcPath) {
        lrcPath = full;
      }
    }
  } catch {}
  subtitles.sort((a, b) => a.lang.localeCompare(b.lang));
  return { subtitles, lrcPath };
}

const CJK_OR_HANGUL_RE = /[\u1100-\u11ff\u3040-\u30ff\u3130-\u318f\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/;

function pickBestLrclibNode(list: any[], cleanTrack: string, cleanArtist: string, durationSecs?: number): string | null {
  const norm = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const compact = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  const cleanTitle = (s: string) => s.replace(/[\(\[](?:official\s*(?:music\s*)?(?:video|audio|lyric\s*video)|m\/v|mv|hd|4k|lyrics?|audio)[\)\]]/gi, ' ').replace(/\s+/g, ' ').trim();
  const overlap = (a: string, b: string) => {
    const ca = compact(a), cb = compact(b);
    if (ca && ca === cb) return 1;
    const ta = norm(a), tb = new Set(norm(b));
    if (!ta.length || !tb.size) return ca && cb && (ca.includes(cb) || cb.includes(ca)) ? 0.75 : 0;
    return ta.filter((t) => tb.has(t)).length / ta.length;
  };
  const artistMatch = (a: string, b: string) => {
    if (!a) return true;
    if (!b) return false;
    const ca = compact(a), cb = compact(b);
    if (ca && cb && (cb.includes(ca) || ca.includes(cb))) return true;
    const tb = new Set(norm(b));
    return norm(a).some((t) => tb.has(t));
  };

  let bestScore = -Infinity;
  let bestLyrics: string | null = null;
  for (const rec of list) {
    const synced = typeof rec?.syncedLyrics === 'string' ? rec.syncedLyrics.trim() : '';
    if (!synced) continue;
    const candTrack = typeof rec?.trackName === 'string' ? cleanTitle(rec.trackName) : '';
    const candArtist = typeof rec?.artistName === 'string' ? rec.artistName.trim() : '';
    const trackRatio = cleanTrack && candTrack ? overlap(cleanTrack, candTrack) : 0.5;
    if (cleanTrack && candTrack && trackRatio < 0.5) continue;
    if (cleanArtist) {
      if (!artistMatch(cleanArtist, candArtist)) continue;
    } else if (candTrack && trackRatio < 0.8) {
      continue;
    }
    const candDur = typeof rec?.duration === 'number' && rec.duration > 0 ? rec.duration : undefined;
    const diff = durationSecs && durationSecs > 0 && candDur ? Math.abs(durationSecs - candDur) : undefined;
    if (diff !== undefined && (diff > 12 || (!cleanArtist && diff > 4))) continue;
    const scriptBonus = CJK_OR_HANGUL_RE.test(synced) ? 8 : 0;
    const score = trackRatio * 50 + (cleanArtist ? 30 : 0) + scriptBonus - (diff ?? 5);
    if (score > bestScore) { bestScore = score; bestLyrics = synced; }
  }
  return bestLyrics;
}

async function fetchLrclibSyncedNode(track: string, artist: string, durationSecs?: number): Promise<string | null> {
  const cleanTrack = track
    .replace(/[\(\[](?:official\s*(?:music\s*)?(?:video|audio|lyric\s*video)|m\/v|mv|hd|4k|lyrics?|audio)[\)\]]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleanTrack) return null;
  const cleanArtist = artist.trim().replace(/\s*-\s*Topic$/, '').trim();
  const headers = { 'User-Agent': `Down-Play/${APP_VERSION}` };
  const signal = AbortSignal.timeout(10000);
  let getFallback: any = null;
  if (cleanArtist) {
    try {
      const qs = new URLSearchParams({ track_name: cleanTrack, artist_name: cleanArtist });
      if (durationSecs && durationSecs > 0) qs.set('duration', String(Math.round(durationSecs)));
      const resp = await fetch(`https://lrclib.net/api/get?${qs.toString()}`, { headers, signal });
      if (resp.ok) {
        const data: any = await resp.json();
        if (typeof data?.syncedLyrics === 'string' && data.syncedLyrics.trim()) {
          if (CJK_OR_HANGUL_RE.test(data.syncedLyrics)) {
            return data.syncedLyrics;
          }
          getFallback = data;
        }
      }
    } catch {}
    try {
      const qs = new URLSearchParams({ track_name: cleanTrack, artist_name: cleanArtist });
      const resp = await fetch(`https://lrclib.net/api/search?${qs.toString()}`, { headers, signal });
      if (resp.ok) {
        const list: any[] = await resp.json();
        if (Array.isArray(list)) {
          const candidates = getFallback ? [...list, getFallback] : list;
          const hit = pickBestLrclibNode(candidates, cleanTrack, cleanArtist, durationSecs);
          if (hit) return hit;
        }
      }
    } catch {}
  }
  try {
    const q = cleanArtist ? `${cleanArtist} ${cleanTrack}` : cleanTrack;
    const resp = await fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(q)}`, { headers, signal });
    if (resp.ok) {
      const list: any[] = await resp.json();
      if (Array.isArray(list)) {
        const candidates = getFallback ? [...list, getFallback] : list;
        const hit = pickBestLrclibNode(candidates, cleanTrack, cleanArtist, durationSecs);
        if (hit) return hit;
      }
    }
  } catch {}
  return typeof getFallback?.syncedLyrics === 'string' && getFallback.syncedLyrics.trim()
    ? getFallback.syncedLyrics
    : null;
}

function mediaCacheHashNode(mediaPath: string): string {
  let extra = '';
  try {
    const st = fs.statSync(mediaPath);
    extra = `|${st.size}|${Math.floor(st.mtimeMs)}`;
  } catch {}
  return crypto.createHash('sha1').update(`${mediaPath}${extra}`).digest('hex').slice(0, 16);
}

function parseFfmpegSubtitleStreamsNode(stderr: string): { idx: number; lang: string }[] {
  const re = /Stream #0:\d+(?:\[[^\]]+\])?(?:\(([^)]+)\))?: Subtitle:/g;
  const out: { idx: number; lang: string }[] = [];
  const counts = new Map<string, number>();
  let match: RegExpExecArray | null;
  let idx = 0;
  while ((match = re.exec(stderr)) !== null) {
    const raw = (match[1] || '').trim();
    const base = raw && raw.toLowerCase() !== 'und' ? raw : `sub${idx + 1}`;
    const key = base.toLowerCase();
    const c = (counts.get(key) || 0) + 1;
    counts.set(key, c);
    out.push({ idx, lang: c > 1 ? `${base}-${c}` : base });
    idx++;
  }
  return out;
}

function probeEmbeddedSubtitleStreamsNode(ffmpegPath: string | null, videoPath: string): { idx: number; lang: string }[] {
  if (!ffmpegPath) return [];
  try {
    const res = spawnSync(ffmpegPath, ['-hide_banner', '-i', videoPath], {
      encoding: 'utf8',
      timeout: 8000,
      stdio: ['ignore', 'ignore', 'pipe']
    });
    return parseFfmpegSubtitleStreamsNode(res.stderr || '');
  } catch {
    return [];
  }
}

function extractEmbeddedSubtitlesNode(
  ffmpegPath: string | null,
  videoPath: string,
  cacheDir: string
): { lang: string; filePath: string }[] {
  if (!ffmpegPath) return [];
  try { fs.mkdirSync(cacheDir, { recursive: true }); } catch {}
  const hash = mediaCacheHashNode(videoPath);
  const manifestPath = path.join(cacheDir, `v2_${hash}.json`);
  try {
    if (fs.existsSync(manifestPath)) {
      const entries = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as [string, string][];
      if (Array.isArray(entries)) {
        const valid: { lang: string; filePath: string }[] = [];
        let ok = true;
        for (const [lang, fname] of entries) {
          const fp = path.join(cacheDir, fname);
          if (fs.existsSync(fp)) valid.push({ lang, filePath: fp });
          else { ok = false; break; }
        }
        if (ok) return valid;
      }
    }
  } catch {}

  const streams = probeEmbeddedSubtitleStreamsNode(ffmpegPath, videoPath);
  if (streams.length === 0) {
    try { fs.writeFileSync(manifestPath, '[]', 'utf8'); } catch {}
    return [];
  }

  const args = ['-y', '-loglevel', 'error', '-i', videoPath];
  const targets: { lang: string; fname: string; outPath: string }[] = [];
  for (const s of streams) {
    const safeLang = s.lang.replace(/[^a-zA-Z0-9_-]/g, '_');
    const fname = `${hash}_${s.idx}_${safeLang}.vtt`;
    const outPath = path.join(cacheDir, fname);
    args.push('-map', `0:s:${s.idx}`, '-c:s', 'webvtt', outPath);
    targets.push({ lang: s.lang, fname, outPath });
  }
  try {
    spawnSync(ffmpegPath, args, { timeout: 20000, stdio: 'ignore' });
  } catch {}

  const manifest: [string, string][] = [];
  const results: { lang: string; filePath: string }[] = [];
  for (const t of targets) {
    try {
      if (fs.existsSync(t.outPath) && fs.statSync(t.outPath).size > 0) {
        manifest.push([t.lang, t.fname]);
        results.push({ lang: t.lang, filePath: t.outPath });
      } else {
        fs.unlinkSync(t.outPath);
      }
    } catch {}
  }
  try { fs.writeFileSync(manifestPath, JSON.stringify(manifest), 'utf8'); } catch {}
  return results;
}

function escapeFfmetadataNode(val: string): string {
  return val
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\\/g, '\\\\')
    .replace(/=/g, '\\=')
    .replace(/;/g, '\\;')
    .replace(/#/g, '\\#')
    .replace(/\n/g, '\\\n');
}

function embedLyricsInAudioNode(ffmpegPath: string | null, audioPath: string, lrcText: string): boolean {
  if (!ffmpegPath) return false;
  const dir = path.dirname(audioPath);
  const ext = path.extname(audioPath) || '.mp3';
  const stem = path.basename(audioPath, ext);
  const metaPath = path.join(os.tmpdir(), `downplay_ffmeta_${process.pid}_${Date.now()}.txt`);
  const tmpOut = path.join(dir, `.${stem}.lyrics_tmp${ext}`);
  try {
    fs.writeFileSync(metaPath, `;FFMETADATA1\nlyrics=${escapeFfmetadataNode(lrcText)}\n`, 'utf8');
    const args = [
      '-y', '-loglevel', 'error', '-i', audioPath, '-i', metaPath,
      '-map', '0', '-map_metadata', '0', '-map_metadata', '1', '-c', 'copy'
    ];
    if (ext.toLowerCase() === '.mp3') args.push('-id3v2_version', '3');
    args.push(tmpOut);
    const res = spawnSync(ffmpegPath, args, { timeout: 15000, stdio: 'ignore' });
    if (res.status !== 0 || !fs.existsSync(tmpOut) || fs.statSync(tmpOut).size === 0) {
      try { fs.unlinkSync(tmpOut); } catch {}
      return false;
    }
    try {
      fs.renameSync(tmpOut, audioPath);
      return true;
    } catch {
      fs.copyFileSync(tmpOut, audioPath);
      try { fs.unlinkSync(tmpOut); } catch {}
      return true;
    }
  } catch {
    try { fs.unlinkSync(tmpOut); } catch {}
    return false;
  } finally {
    try { fs.unlinkSync(metaPath); } catch {}
  }
}

function readEmbeddedLyricsNode(ffmpegPath: string | null, audioPath: string): string | null {
  if (!ffmpegPath) return null;
  try {
    const res = spawnSync(ffmpegPath, ['-v', 'error', '-i', audioPath, '-f', 'ffmetadata', '-'], {
      encoding: 'utf8',
      timeout: 8000,
      stdio: ['ignore', 'pipe', 'ignore']
    });
    if (res.status !== 0 || !res.stdout) return null;
    const lines = res.stdout.split(/\r?\n/);
    let collecting = false;
    let buf = '';
    for (const line of lines) {
      if (!collecting) {
        const lower = line.toLowerCase();
        if (lower.startsWith('lyrics=') || lower.startsWith('lyrics-')) {
          const eq = line.indexOf('=');
          if (eq !== -1) {
            collecting = true;
            const rest = line.slice(eq + 1);
            if (rest.endsWith('\\')) buf += `${rest.slice(0, -1)}\n`;
            else { buf += rest; break; }
          }
        }
      } else if (line.endsWith('\\')) {
        buf += `${line.slice(0, -1)}\n`;
      } else {
        buf += line;
        break;
      }
    }
    if (!buf.trim()) return null;
    const unescaped = buf
      .replace(/\\=/g, '=')
      .replace(/\\;/g, ';')
      .replace(/\\#/g, '#')
      .replace(/\\\\/g, '\\');
    return unescaped.includes('[') && unescaped.includes(':') && unescaped.includes(']') ? unescaped : null;
  } catch {
    return null;
  }
}

async function saveAutoLyricsNode(
  mediaPath: string,
  track: string,
  artist: string,
  durationSecs?: number,
  ffmpegPath?: string | null,
  lyricsCacheDir?: string
): Promise<string | null> {
  const lrcPath = mediaPath.replace(/\.[^.]+$/, '') + '.lrc';
  try {
    if (fs.existsSync(lrcPath) && fs.statSync(lrcPath).isFile()) return lrcPath;
  } catch {}
  const cacheFile = lyricsCacheDir ? path.join(lyricsCacheDir, `${mediaCacheHashNode(mediaPath)}.lrc`) : null;
  if (cacheFile && fs.existsSync(cacheFile)) return cacheFile;

  let synced = await fetchLrclibSyncedNode(track, artist, durationSecs);
  if (!synced) {
    const { subtitles } = discoverSidecarsNode(mediaPath);
    for (const sub of subtitles) {
      try {
        const parsed = parseVttToLrcNode(fs.readFileSync(sub.filePath, 'utf-8'));
        if (parsed) {
          synced = parsed;
          break;
        }
      } catch {}
    }
  }
  if (!synced) return null;
  if (ffmpegPath) {
    embedLyricsInAudioNode(ffmpegPath, mediaPath, synced);
  }
  if (cacheFile && lyricsCacheDir) {
    try {
      fs.mkdirSync(lyricsCacheDir, { recursive: true });
      fs.writeFileSync(cacheFile, synced, 'utf-8');
      return cacheFile;
    } catch {}
  }
  return null;
}

function cleanArtistTagNode(raw: string): string | undefined {
  const trimmed = raw.replace(/\0/g, '').trim();
  if (!trimmed) return undefined;
  const cleaned = / - topic$/i.test(trimmed)
    ? trimmed.slice(0, trimmed.length - ' - topic'.length).trim()
    : trimmed;
  return cleaned || undefined;
}

function decodeId3TextFrameNode(payload: Buffer): string | undefined {
  if (!payload.length) return undefined;
  const enc = payload[0];
  const data = payload.subarray(1);
  let raw = '';
  if (enc === 0) {
    raw = data.toString('latin1');
  } else if (enc === 1) {
    if (data.length < 2) return undefined;
    let isLe = true;
    let body = data;
    if (data[0] === 0xff && data[1] === 0xfe) {
      isLe = true;
      body = data.subarray(2);
    } else if (data[0] === 0xfe && data[1] === 0xff) {
      isLe = false;
      body = data.subarray(2);
    }
    if (!isLe) {
      const swapped = Buffer.allocUnsafe(body.length - (body.length % 2));
      for (let i = 0; i + 1 < body.length; i += 2) {
        swapped[i] = body[i + 1];
        swapped[i + 1] = body[i];
      }
      raw = swapped.toString('utf16le');
    } else {
      raw = body.subarray(0, body.length - (body.length % 2)).toString('utf16le');
    }
  } else if (enc === 2) {
    const swapped = Buffer.allocUnsafe(data.length - (data.length % 2));
    for (let i = 0; i + 1 < data.length; i += 2) {
      swapped[i] = data[i + 1];
      swapped[i + 1] = data[i];
    }
    raw = swapped.toString('utf16le');
  } else if (enc === 3) {
    raw = data.toString('utf8');
  } else {
    return undefined;
  }
  const joined = raw
    .split('\0')
    .map((s) => s.trim())
    .filter(Boolean)
    .join(', ');
  return cleanArtistTagNode(joined);
}

function readMp3Id3ArtistNode(filePath: string): string | undefined {
  if (path.extname(filePath).toLowerCase() !== '.mp3') return undefined;
  let fd: number | undefined;
  try {
    fd = fs.openSync(filePath, 'r');
    const header = Buffer.allocUnsafe(10);
    if (fs.readSync(fd, header, 0, 10, 0) < 10) return undefined;
    if (header.toString('ascii', 0, 3) !== 'ID3') return undefined;
    const ver = header[3];
    if (ver !== 3 && ver !== 4) return undefined;
    const flags = header[5];
    const tagSize =
      ((header[6] & 0x7f) << 21) |
      ((header[7] & 0x7f) << 14) |
      ((header[8] & 0x7f) << 7) |
      (header[9] & 0x7f);
    if (tagSize <= 0) return undefined;

    const readLen = Math.min(tagSize, 512 * 1024);
    const buf = Buffer.allocUnsafe(readLen);
    const n = fs.readSync(fd, buf, 0, readLen, 10);
    const tagBuf = buf.subarray(0, n);

    let pos = 0;
    if ((flags & 0x40) !== 0 && tagBuf.length >= 4) {
      const extSize =
        ver === 4
          ? ((tagBuf[0] & 0x7f) << 21) | ((tagBuf[1] & 0x7f) << 14) | ((tagBuf[2] & 0x7f) << 7) | (tagBuf[3] & 0x7f)
          : tagBuf.readUInt32BE(0) + 4;
      pos += extSize;
    }

    let fallbackTpe2: string | undefined;
    while (pos + 10 <= tagBuf.length) {
      const frameId = tagBuf.toString('ascii', pos, pos + 4);
      if (!/^[A-Za-z0-9]{4}$/.test(frameId)) break;
      const frameSize =
        ver === 4
          ? ((tagBuf[pos + 4] & 0x7f) << 21) |
            ((tagBuf[pos + 5] & 0x7f) << 14) |
            ((tagBuf[pos + 6] & 0x7f) << 7) |
            (tagBuf[pos + 7] & 0x7f)
          : tagBuf.readUInt32BE(pos + 4);
      if (frameSize <= 0 || pos + 10 + frameSize > tagBuf.length) break;
      const payload = tagBuf.subarray(pos + 10, pos + 10 + frameSize);
      if (frameId === 'TPE1') {
        const artist = decodeId3TextFrameNode(payload);
        if (artist) return artist;
      } else if (frameId === 'TPE2' && !fallbackTpe2) {
        fallbackTpe2 = decodeId3TextFrameNode(payload);
      }
      pos += 10 + frameSize;
    }
    return fallbackTpe2;
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch {}
    }
  }
}

function inferArtistFromStemNode(stem: string): string | undefined {
  for (const sep of [' - ', ' – ', ' — ']) {
    const idx = stem.indexOf(sep);
    if (idx > 0) {
      const left = stem.slice(0, idx).trim();
      if (left) return left;
    }
  }
  return undefined;
}

const AMAZON_MUSIC_HOSTS_NODE = new Set([
  'music.amazon.com', 'music.amazon.es', 'music.amazon.com.mx', 'music.amazon.co.uk',
  'music.amazon.de', 'music.amazon.fr', 'music.amazon.it', 'music.amazon.co.jp',
  'music.amazon.ca', 'music.amazon.com.br', 'music.amazon.in', 'music.amazon.com.au'
]);

const matchCancelMapNode = new Map<string, { cancelled: boolean }>();

function isAllowedImportHostNode(host: string): boolean {
  const lower = host.trim().toLowerCase();
  return (
    lower === 'open.spotify.com' ||
    lower === 'music.apple.com' ||
    lower === 'deezer.com' ||
    lower === 'www.deezer.com' ||
    lower === 'api.deezer.com' ||
    AMAZON_MUSIC_HOSTS_NODE.has(lower)
  );
}

function validateExternalPlaylistUrlNode(rawUrl: string): { source: string; parsed: URL } {
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol !== 'https:') throw new Error('Solo se permiten enlaces HTTPS seguros.');
  if (parsed.username || parsed.password) throw new Error('La URL no puede incluir credenciales.');
  const host = parsed.hostname.toLowerCase();
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(':') || host === 'localhost' || !isAllowedImportHostNode(host)) {
    throw new Error('Fuente no soportada. Usa enlaces públicos de Spotify, Amazon Music, Apple Music o Deezer.');
  }
  const p = parsed.pathname.toLowerCase();
  if (host === 'open.spotify.com' && (p.includes('/playlist/') || p.includes('/album/'))) {
    return { source: 'spotify', parsed };
  }
  if (AMAZON_MUSIC_HOSTS_NODE.has(host) && (p.includes('/playlists/') || p.includes('/user-playlists/') || p.includes('/albums/'))) {
    return { source: 'amazon', parsed };
  }
  if (host === 'music.apple.com' && (p.includes('/playlist/') || p.includes('/album/'))) {
    return { source: 'apple', parsed };
  }
  if ((host === 'deezer.com' || host === 'www.deezer.com' || host === 'api.deezer.com') && (p.includes('/playlist/') || p.includes('/album/'))) {
    return { source: 'deezer', parsed };
  }
  throw new Error('El enlace debe apuntar a una playlist o álbum público.');
}

async function fetchExternalSafeText(url: string): Promise<string> {
  let currentUrl = url;
  for (let hop = 0; hop < 5; hop++) {
    const parsed = new URL(currentUrl);
    if (parsed.protocol !== 'https:' || !isAllowedImportHostNode(parsed.hostname)) {
      throw new Error('Redirección bloqueada fuera de dominios permitidos.');
    }
    const resp = await fetch(currentUrl, {
      redirect: 'manual',
      signal: AbortSignal.timeout(12000),
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
      }
    });
    if (resp.status >= 300 && resp.status < 400) {
      const loc = resp.headers.get('location');
      if (!loc) throw new Error('Redirección inválida.');
      currentUrl = new URL(loc, currentUrl).toString();
      continue;
    }
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return await resp.text();
  }
  throw new Error('Demasiadas redirecciones.');
}

function parseIsoDurNode(raw: unknown): number | undefined {
  if (typeof raw !== 'string') return undefined;
  const m = raw.trim().match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/i);
  if (!m) return undefined;
  const total = (Number(m[1] || 0) * 3600) + (Number(m[2] || 0) * 60) + Number(m[3] || 0);
  return total > 0 ? total : undefined;
}

function extractScriptJsonNode(html: string, marker: string): any[] {
  const out: any[] = [];
  const lower = html.toLowerCase();
  const mLower = marker.toLowerCase();
  let from = 0;
  while (true) {
    const idx = lower.indexOf(mLower, from);
    if (idx === -1) break;
    const gt = html.indexOf('>', idx);
    if (gt === -1) break;
    const end = lower.indexOf('</script>', gt + 1);
    if (end === -1) break;
    const raw = html.slice(gt + 1, end).trim();
    try { out.push(JSON.parse(raw)); } catch {}
    from = end + 9;
  }
  return out;
}

function collectTracksRecNode(node: any, out: any[], seen: Set<string>) {
  if (!node || typeof node !== 'object' || out.length >= 2000) return;
  if (Array.isArray(node)) {
    for (const item of node) collectTracksRecNode(item, out, seen);
    return;
  }
  const t = typeof node.title === 'string' ? node.title.trim()
    : typeof node.trackTitle === 'string' ? node.trackTitle.trim()
    : typeof node.songName === 'string' ? node.songName.trim() : '';
  const aRaw = node.artistName ?? node.primaryArtistName ?? node.artist ?? node.byArtist ?? node.subtitle;
  const a = typeof aRaw === 'string' ? aRaw.trim()
    : typeof aRaw?.name === 'string' ? aRaw.name.trim()
    : Array.isArray(aRaw) ? aRaw.map((x: any) => (typeof x === 'string' ? x : x?.name || '')).filter(Boolean).join(', ') : '';
  if (t && a) {
    const key = `${a.toLowerCase()}|${t.toLowerCase()}`;
    if (!seen.has(key)) {
      seen.add(key);
      let dur = typeof node.durationSeconds === 'number' ? node.durationSeconds
        : typeof node.durationInSeconds === 'number' ? node.durationInSeconds
        : typeof node.durationInMillis === 'number' ? node.durationInMillis / 1000
        : typeof node.durationMs === 'number' ? node.durationMs / 1000
        : typeof node.duration === 'number' ? (node.duration > 3600 ? node.duration / 1000 : node.duration)
        : undefined;
      if (!dur || dur <= 10 || dur >= 3600) dur = undefined;
      out.push({ title: t, artist: a, durationSecs: dur, album: node.albumName || node.albumTitle });
    }
  }
  for (const val of Object.values(node)) {
    if (val && typeof val === 'object') collectTracksRecNode(val, out, seen);
  }
}

async function importExternalPlaylistNode(rawUrl: string) {
  const { source, parsed } = validateExternalPlaylistUrlNode(rawUrl);
  const segs = parsed.pathname.split('/').filter(Boolean);
  if (source === 'spotify') {
    const idx = segs.findIndex((s) => s === 'playlist' || s === 'album');
    const kind = segs[idx];
    const id = segs[idx + 1];
    if (!kind || !id) throw new Error('URL de Spotify inválida.');
    const html = await fetchExternalSafeText(`https://open.spotify.com/embed/${kind}/${id}`);
    const block = extractScriptJsonNode(html, 'id="__NEXT_DATA__"')[0];
    const entity = block?.props?.pageProps?.state?.data?.entity;
    const trackList = entity?.trackList;
    if (!Array.isArray(trackList) || trackList.length === 0) {
      throw new Error('La lista de Spotify está vacía o es privada.');
    }
    const coverUrl = entity?.coverArt?.sources?.[0]?.url;
    const tracks = trackList
      .filter((tr: any) => tr?.title)
      .map((tr: any) => ({
        title: String(tr.title).trim(),
        artist: String(tr.subtitle || '').trim(),
        durationSecs: typeof tr.duration === 'number' && tr.duration > 0 ? tr.duration / 1000 : undefined,
        coverUrl
      }));
    return {
      source: 'spotify',
      title: entity?.name || entity?.title || 'Spotify Playlist',
      coverUrl,
      truncated: tracks.length >= 100 ? true : undefined,
      tracks
    };
  }
  if (source === 'deezer') {
    const idx = segs.findIndex((s) => s === 'playlist' || s === 'album');
    const kind = segs[idx];
    const id = segs[idx + 1];
    if (!kind || !id) throw new Error('URL de Deezer inválida.');
    const raw = JSON.parse(await fetchExternalSafeText(`https://api.deezer.com/${kind}/${id}`));
    if (raw?.error?.message) throw new Error(raw.error.message);
    const arr = raw?.tracks?.data;
    if (!Array.isArray(arr) || arr.length === 0) throw new Error('Lista de Deezer vacía.');
    const coverUrl = raw.picture_xl || raw.picture_big || raw.cover_big;
    const mapDeezer = (list: any[]) =>
      list.map((tr: any) => ({
        title: String(tr.title || '').trim(),
        artist: String(tr.artist?.name || '').trim(),
        album: tr.album?.title,
        durationSecs: typeof tr.duration === 'number' && tr.duration > 0 ? tr.duration : undefined,
        coverUrl: tr.album?.cover_big || coverUrl,
        isrc: tr.isrc
      })).filter((tr: any) => tr.title);
    const tracks = mapDeezer(arr);
    let nextUrl: string | null = raw?.tracks?.next || null;
    let pages = 0;
    while (nextUrl && pages < 20 && tracks.length < 2000) {
      const u = new URL(nextUrl);
      if (u.protocol !== 'https:' || u.hostname !== 'api.deezer.com') break;
      pages++;
      try {
        const pg = JSON.parse(await fetchExternalSafeText(u.toString()));
        if (Array.isArray(pg?.data)) tracks.push(...mapDeezer(pg.data));
        nextUrl = pg?.next || null;
      } catch {
        break;
      }
    }
    return {
      source: 'deezer',
      title: raw.title || 'Deezer Playlist',
      coverUrl,
      tracks
    };
  }
  const html = await fetchExternalSafeText(parsed.toString());
  for (const ld of extractScriptJsonNode(html, 'application/ld+json')) {
    if (['MusicPlaylist', 'MusicAlbum', 'CollectionPage'].includes(ld?.['@type'])) {
      const arr = ld.track || ld.tracks;
      if (Array.isArray(arr) && arr.length > 0) {
        const tracks = arr.map((item: any) => {
          const obj = item?.['@type'] === 'ListItem' && item.item ? item.item : item;
          const by = obj?.byArtist;
          const artist = typeof by === 'string' ? by
            : Array.isArray(by) ? by.map((x: any) => x?.name || '').filter(Boolean).join(', ')
            : by?.name || '';
          return {
            title: String(obj?.name || '').trim(),
            artist: String(artist).trim(),
            durationSecs: parseIsoDurNode(obj?.duration)
          };
        }).filter((tr: any) => tr.title);
        if (tracks.length > 0) {
          return {
            source,
            title: ld.name || (source === 'apple' ? 'Apple Music Playlist' : 'Amazon Music Playlist'),
            tracks
          };
        }
      }
    }
  }
  const tracks: any[] = [];
  const seen = new Set<string>();
  for (const marker of ['serialized-server-data', 'id="__NEXT_DATA__"', 'type="application/json"']) {
    for (const val of extractScriptJsonNode(html, marker)) {
      collectTracksRecNode(val, tracks, seen);
    }
  }
  if (tracks.length > 0) {
    return {
      source,
      title: source === 'apple' ? 'Apple Music Playlist' : 'Amazon Music Playlist',
      tracks
    };
  }
  throw new Error(
    source === 'amazon'
      ? 'Amazon Music bloqueó o ocultó esta lista. Exporta a CSV/TXT desde Tune My Music o Soundiiz e impórtala en Archivo / Texto.'
      : 'No se encontraron pistas públicas en la página.'
  );
}

function parseCsvRowNode(line: string, delim: string): string[] {
  const fields: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') inQuotes = false;
      else cur += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === delim) { fields.push(cur.trim()); cur = ''; }
    else cur += ch;
  }
  fields.push(cur.trim());
  return fields;
}

function parsePlaylistTextNode(content: string, filenameHint?: string) {
  const clean = content.replace(/^\ufeff/, '');
  const lines = clean.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) throw new Error('El texto está vacío.');
  const titleBase = filenameHint ? path.basename(filenameHint, path.extname(filenameHint)) : 'Imported Playlist';
  if (/\.m3u8?$/i.test(filenameHint || '') || lines.some((l) => l.startsWith('#EXTINF:'))) {
    const tracks: any[] = [];
    for (const line of lines) {
      if (!line.startsWith('#EXTINF:')) continue;
      const comma = line.indexOf(',');
      if (comma === -1) continue;
      const dur = parseFloat(line.slice(8, comma).trim());
      const meta = line.slice(comma + 1).trim();
      const dash = meta.indexOf(' - ');
      const artist = dash > 0 ? meta.slice(0, dash).trim() : '';
      const title = dash > 0 ? meta.slice(dash + 3).trim() : meta;
      if (title) tracks.push({ title, artist, durationSecs: Number.isFinite(dur) && dur > 0 ? dur : undefined });
    }
    if (tracks.length > 0) return { source: 'm3u', title: titleBase, tracks };
  }
  const hdr = lines[0];
  const delim = (hdr.match(/;/g)?.length || 0) > (hdr.match(/,/g)?.length || 0) ? ';' : ',';
  const hdrCols = parseCsvRowNode(hdr, delim).map((c) => c.toLowerCase());
  const tCol = hdrCols.findIndex((c) => ['track name', 'track', 'title', 'song', 'song name', 'name'].includes(c));
  if (tCol !== -1 && (/\.csv$/i.test(filenameHint || '') || hdrCols.length >= 2)) {
    const aCol = hdrCols.findIndex((c) => ['artist name(s)', 'artist name', 'artist', 'artists', 'artist(s)'].includes(c));
    const alCol = hdrCols.findIndex((c) => ['album name', 'album', 'album title'].includes(c));
    const dCol = hdrCols.findIndex((c) => c.includes('duration') || c === 'length' || c === 'time');
    const isMs = dCol !== -1 && hdrCols[dCol].includes('ms');
    const tracks: any[] = [];
    for (const rowLine of lines.slice(1)) {
      const row = parseCsvRowNode(rowLine, delim);
      const t = (row[tCol] || '').trim();
      if (!t) continue;
      const durRaw = dCol !== -1 ? row[dCol] : '';
      const durNum = parseFloat(durRaw);
      let dur = Number.isFinite(durNum) && durNum > 0 ? (isMs || durNum > 3600 ? durNum / 1000 : durNum) : undefined;
      if (!dur && durRaw.includes(':')) {
        const p = durRaw.split(':').map(Number);
        if (p.length === 2 && p.every(Number.isFinite)) dur = p[0] * 60 + p[1];
      }
      tracks.push({
        title: t,
        artist: aCol !== -1 ? (row[aCol] || '').trim() : '',
        album: alCol !== -1 ? (row[alCol] || '').trim() || undefined : undefined,
        durationSecs: dur
      });
    }
    if (tracks.length > 0) return { source: 'csv', title: titleBase, tracks };
  }
  const txtTracks = lines
    .filter((l) => !l.startsWith('#'))
    .map((l) => l.replace(/^\d+[.)]\s+/, '').trim())
    .map((l) => {
      const sep = l.includes(' - ') ? ' - ' : l.includes(' — ') ? ' — ' : '';
      if (sep) {
        const i = l.indexOf(sep);
        return { title: l.slice(i + sep.length).trim(), artist: l.slice(0, i).trim() };
      }
      return { title: l, artist: '' };
    })
    .filter((tr) => tr.title);
  if (txtTracks.length === 0) throw new Error('No se pudieron extraer canciones.');
  return { source: 'txt', title: titleBase, tracks: txtTracks };
}

const FAN_WORDS_NODE = ['fmv', 'fan', 'lyrics', 'lyric', 'evolution', 'subs', 'sub', 'translations', 'translation', 'edits', 'color coded', 'karaoke'];
const OFFICIAL_LABELS_NODE = [
  'jyp entertainment', 'hybe labels', 'smtown', 'yg entertainment', '1thek', 'stone music entertainment',
  'starship', 'starshiptv', 'cube entertainment', 'rbw', 'kq entertainment', 'fantagio', 'pledis',
  'ador', 'source music', 'bighit', 'wakeone', 'warner music', 'sony music', 'universal music',
  'atlantic records', 'republic records', 'interscope', 'columbia records', 'rca records',
  'capitol records', 'def jam', 'avex', 'king records', 'lantis', 'aniplex', 'twice japan official youtube channel'
];

function compactAlnumNode(s: string): string {
  return s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

function stripParentheticalMetadataNode(raw: string): string {
  return raw.replace(/\s*[\(\[][^\)\]]*[\)\]]\s*/g, ' ').replace(/\s+/g, ' ').trim();
}

function hasOfficialMvTagNode(title: string): boolean {
  const lower = title.toLowerCase();
  if (['official music video', 'official video', 'official m/v', 'official mv', 'music video'].some((p) => lower.includes(p))) {
    return true;
  }
  return /(?:^|[^a-z])m\/?v(?:$|[^a-z])/i.test(title);
}

function isFanMadeNode(title: string, uploader: string, srcTitle: string): boolean {
  const tLower = title.toLowerCase();
  const uLower = uploader.trim().toLowerCase();
  const sLower = srcTitle.toLowerCase();
  const markers = [
    'fm/v', 'fmv', 'fan made', 'fanmade', 'fan-made', 'fan mv', 'fan m/v', 'fan video',
    'amv', 'gmv', 'unofficial', 'color coded', 'han/rom/eng', 'han|rom|eng', 'line distribution',
    'karaoke', 'nightcore', 'sped up', 'slowed', '8d', 'reaction', 'cover', 'parody',
    'teaser', 'trailer', 'behind the scenes', 'making film', 'fancam', 'dance practice', 'mirrored',
    'live stage', 'm countdown', 'music bank', 'inkigayo', 'show champion', 'music core',
    'fanmeeting', 'concert', 'lyrics', 'subtitulada', 'sub español', 'sub. español', 'sub esp',
    'traducida', 'empty arena', 'reverb', 'bass boosted', 'audio edit', 'slowed + reverb'
  ];
  if (markers.some((kw) => tLower.includes(kw) && !sLower.includes(kw))) return true;
  if (/\blive\b/i.test(title) && !/\blive\b/i.test(srcTitle)) return true;
  return FAN_WORDS_NODE.some((kw) => uLower.includes(kw) && !sLower.includes(kw));
}

function hasUnrequestedEditionNode(candTitle: string, srcTitle: string): boolean {
  const cLower = candTitle.toLowerCase();
  const sLower = srcTitle.toLowerCase();
  const editions = [
    'japanese ver', 'jp ver', 'jpn ver', 'english ver', 'eng ver', 'korean ver', 'kr ver',
    'chinese ver', 'chn ver', 'spanish ver', 'acoustic', 'remix', 'orchestra', 'piano ver',
    'instrumental', 'inst.', 'demo', 'special video', 'dance ver', 'performance ver', 'choreography'
  ];
  return editions.some((kw) => cLower.includes(kw) && !sLower.includes(kw));
}

function isGenericTopicNode(uploaderLower: string): boolean {
  return uploaderLower === 'release - topic' || uploaderLower === 'various artists - topic' || uploaderLower.startsWith('release - topic');
}

function isExactArtistChannelNode(uploader: string, artist: string): boolean {
  const uLower = uploader.trim().toLowerCase();
  if (!uLower || isGenericTopicNode(uLower)) return false;
  if (FAN_WORDS_NODE.some((kw) => uLower.includes(kw))) return false;
  const cleaned = uLower.replace(/\s*-\s*topic$/, '').replace(/\s+official$/, '').replace(/\s*vevo$/, '').trim();
  const uComp = compactAlnumNode(cleaned);
  if (!uComp) return false;
  return artist.split(/[,&/]/).some((p) => {
    const aComp = compactAlnumNode(p);
    return aComp && uComp === aComp;
  });
}

function isOfficialLabelOrArtistNode(uploader: string, artist: string): boolean {
  const uLower = uploader.trim().toLowerCase();
  if (!uLower || isGenericTopicNode(uLower)) return false;
  if (FAN_WORDS_NODE.some((kw) => uLower.includes(kw))) return false;
  if (isExactArtistChannelNode(uploader, artist) || uLower.endsWith('vevo')) return true;
  return OFFICIAL_LABELS_NODE.some((l) => uLower.includes(l));
}

function isTopicUploadNode(cand: any): boolean {
  const uLower = (cand.uploader || '').trim().toLowerCase();
  const dLower = (cand.description || '').toLowerCase();
  return (uLower.endsWith(' - topic') && !isGenericTopicNode(uLower)) ||
    dLower.includes('auto-generated by youtube') ||
    dLower.includes('provided to youtube');
}

function scoreYoutubeCandidateNode(track: any, cand: any, mode: string): number {
  const norm = (s: string) => {
    const parts = s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    const multi = parts.filter((x) => x.length >= 2);
    return multi.length > 0 ? multi : parts;
  };
  const candTitleLower = (cand.title || '').toLowerCase();
  const uploaderLower = (cand.uploader || '').trim().toLowerCase();
  const srcTitleLower = (track.title || '').toLowerCase();
  const isYtmSong = String(cand.url || '').startsWith('https://music.youtube.com/');

  const rawTitle = track.title || '';
  const coreTitle = stripParentheticalMetadataNode(rawTitle);
  const fullTokens = norm(rawTitle);
  const coreTokens = norm(coreTitle);
  const cSet = new Set(norm(cand.title || ''));
  let score = 0;

  const fullRatio = fullTokens.length > 0
    ? fullTokens.filter((t) => cSet.has(t)).length / fullTokens.length
    : 0;
  const coreRatio = coreTokens.length > 0
    ? coreTokens.filter((t) => cSet.has(t)).length / coreTokens.length
    : 0;
  let bestRatio = Math.max(fullRatio, coreRatio);

  const fullComp = compactAlnumNode(rawTitle);
  const coreComp = compactAlnumNode(coreTitle || rawTitle);
  const candComp = compactAlnumNode(cand.title || '');
  let exactTitleMatch = false;
  if (coreComp && (candComp === coreComp || (fullComp && candComp === fullComp))) {
    bestRatio = 1;
    exactTitleMatch = true;
  } else if (coreComp.length >= 4 && candComp.includes(coreComp)) {
    bestRatio = Math.max(bestRatio, coreComp.length / Math.max(1, candComp.length));
  }

  if (fullTokens.length > 0 || coreTokens.length > 0 || coreComp) {
    score += bestRatio * 50;
    if (exactTitleMatch) score += 15;
    if (bestRatio === 0) score -= 120;
  }

  const aTokens = norm(track.artist || '');
  if (aTokens.length > 0) {
    const combined = `${candTitleLower} ${uploaderLower}`;
    const aHits = aTokens.filter((t) => combined.includes(t)).length;
    if (aHits > 0) score += 20 * (aHits / aTokens.length);
  }
  if (isYtmSong) {
    if (hasUnrequestedEditionNode(cand.title || '', rawTitle)) score -= 45;
    if (/\blive\b/i.test(cand.title || '') && !/\blive\b/i.test(rawTitle)) score -= 45;
  } else {
    if (isFanMadeNode(cand.title || '', cand.uploader || '', rawTitle)) score -= 70;
    if (hasUnrequestedEditionNode(cand.title || '', rawTitle)) score -= 45;
  }
  if (typeof cand.viewCount === 'number' && cand.viewCount > 0) {
    score += Math.min(Math.max(Math.log10(cand.viewCount), 0), 6) * 2;
  }
  const isTopic = isTopicUploadNode(cand);
  const isMv = hasOfficialMvTagNode(cand.title || '');
  if (mode === 'video') {
    if (isMv) score += 40;
    if (isOfficialLabelOrArtistNode(cand.uploader || '', track.artist || '')) score += 30;
    if (isYtmSong || isTopic) score -= 35;
  } else {
    if (isYtmSong) score += 45;
    else if (isGenericTopicNode(uploaderLower)) score -= 25;
    else if (uploaderLower.endsWith(' - topic') || (isExactArtistChannelNode(cand.uploader || '', track.artist || '') && !isMv)) score += 45;
    else if (isTopic) score += 30;
    else if (candTitleLower.includes('official audio') || candTitleLower.includes('audio')) score += 15;
    if (typeof track.durationSecs === 'number' && typeof cand.durationSecs === 'number') {
      const diff = Math.abs(track.durationSecs - cand.durationSecs);
      if (diff <= 3) score += 30;
      else if (diff <= 8) score += 15;
      else if (diff > 25) score -= 25;
    }
    if ((isMv || candTitleLower.includes('track video')) && !srcTitleLower.includes('video')) score -= 30;
  }
  return score;
}

function extractBalancedJsonNode(raw: string): string | null {
  const start = raw.indexOf('{');
  if (start === -1) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < raw.length; i++) {
    const ch = raw[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
    } else {
      if (ch === '"') inStr = true;
      else if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) return raw.slice(start, i + 1);
      }
    }
  }
  return null;
}

function parseYtClockDurNode(raw: string): number | undefined {
  const parts = raw.trim().split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return undefined;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return undefined;
}

function parseYoutubeSearchHtmlNode(html: string): any[] {
  const m1 = html.indexOf('var ytInitialData = ');
  const m2 = m1 !== -1 ? m1 + 'var ytInitialData = '.length : html.indexOf('ytInitialData = ') + 'ytInitialData = '.length;
  if (m1 === -1 && m2 < 'ytInitialData = '.length) return [];
  const slice = extractBalancedJsonNode(html.slice(m2));
  if (!slice) return [];
  let data: any;
  try {
    data = JSON.parse(slice);
  } catch {
    return [];
  }
  const sections = data?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents;
  if (!Array.isArray(sections)) return [];
  const getRuns = (v: any) =>
    typeof v?.simpleText === 'string'
      ? v.simpleText.trim()
      : Array.isArray(v?.runs)
        ? v.runs.map((r: any) => r?.text || '').join('').trim()
        : '';
  const cands: any[] = [];
  for (const sec of sections) {
    const items = sec?.itemSectionRenderer?.contents;
    if (!Array.isArray(items)) continue;
    for (const item of items) {
      const vr = item?.videoRenderer;
      if (!vr || typeof vr !== 'object') continue;
      const id = String(vr.videoId || '').trim();
      const title = getRuns(vr.title);
      if (!id || !title) continue;
      const uploader = getRuns(vr.ownerText) || getRuns(vr.longBylineText);
      const durationSecs = parseYtClockDurNode(getRuns(vr.lengthText));
      const viewDigits = getRuns(vr.viewCountText).replace(/\D+/g, '');
      const viewCount = viewDigits ? Number(viewDigits) : undefined;
      const thumbs = vr.thumbnail?.thumbnails;
      const thumbnail = Array.isArray(thumbs) && thumbs.length > 0 ? thumbs[thumbs.length - 1]?.url : undefined;
      cands.push({
        id,
        title,
        url: `https://www.youtube.com/watch?v=${id}`,
        uploader,
        durationSecs,
        thumbnail,
        viewCount: Number.isFinite(viewCount) ? viewCount : undefined
      });
      if (cands.length >= 6) return cands;
    }
  }
  return cands;
}

function parseShorthandPlayCountNode(raw: string): number | undefined {
  const m = String(raw || '').trim().match(/([\d.,]+)\s*([KMB])?/i);
  if (!m) return undefined;
  const num = parseFloat(m[1].replace(/,/g, ''));
  if (!Number.isFinite(num) || num <= 0) return undefined;
  const multMap: Record<string, number> = { K: 1e3, M: 1e6, B: 1e9 };
  const mult = multMap[(m[2] || '').toUpperCase()] || 1;
  return Math.round(num * mult);
}

function upgradeYtmThumbnailUrl(url?: string): string | undefined {
  if (!url || !url.includes('googleusercontent.com/')) return url;
  const m = url.match(/=w(\d+)-h(\d+)[^/?&]*$/);
  if (!m) return url;
  if (Number(m[1]) >= 600 && Number(m[2]) >= 600) return url;
  return url.slice(0, m.index) + '=w1000-h1000-l90-rj';
}

function parseYtMusicSearchJsonNode(data: any): any[] {
  const items: any[] = [];
  const walk = (o: any) => {
    if (!o || typeof o !== 'object' || items.length >= 6) return;
    if (o.musicResponsiveListItemRenderer) {
      const r = o.musicResponsiveListItemRenderer;
      const id = String(
        r.playlistItemData?.videoId ||
        r.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.videoId ||
        ''
      ).trim();
      const cols = Array.isArray(r.flexColumns)
        ? r.flexColumns.map((c: any) => {
            const runs = c?.musicResponsiveListItemFlexColumnRenderer?.text?.runs;
            return Array.isArray(runs) ? runs.map((x: any) => x?.text || '').join('').trim() : '';
          })
        : [];
      const title = cols[0] || '';
      if (id && title) {
        const metaParts = (cols[1] || '').split('•').map((s: string) => s.trim()).filter(Boolean);
        let durationSecs: number | undefined;
        for (let i = metaParts.length - 1; i >= 0; i--) {
          const d = parseYtClockDurNode(metaParts[i]);
          if (d !== undefined) {
            durationSecs = d;
            metaParts.splice(i, 1);
            break;
          }
        }
        if (metaParts[0] && /^(song|video)$/i.test(metaParts[0])) metaParts.shift();
        const uploader = metaParts[0] || '';
        const viewCount = parseShorthandPlayCountNode(cols[2] || '');
        const thumbs = r.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails;
        const thumbnail = upgradeYtmThumbnailUrl(Array.isArray(thumbs) && thumbs.length > 0 ? thumbs[thumbs.length - 1]?.url : undefined);
        items.push({
          id,
          title,
          url: `https://music.youtube.com/watch?v=${id}`,
          uploader,
          durationSecs,
          thumbnail,
          viewCount
        });
      }
      return;
    }
    if (Array.isArray(o)) {
      for (const item of o) walk(item);
    } else {
      for (const val of Object.values(o)) walk(val);
    }
  };
  walk(data);
  return items;
}

async function searchYtMusicSongsNode(query: string): Promise<any[]> {
  try {
    const resp = await fetch('https://music.youtube.com/youtubei/v1/search?prettyPrint=false', {
      method: 'POST',
      signal: AbortSignal.timeout(12000),
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        'Origin': 'https://music.youtube.com',
        'Referer': 'https://music.youtube.com/',
        'X-YouTube-Client-Name': '67',
        'X-YouTube-Client-Version': '1.20241201.01.00'
      },
      body: JSON.stringify({
        context: {
          client: {
            clientName: 'WEB_REMIX',
            clientVersion: '1.20241201.01.00',
            hl: 'en',
            gl: 'US'
          }
        },
        query,
        params: 'EgWKAQIIAWoKEAMQBBAJEAoQBQ%3D%3D'
      })
    });
    if (!resp.ok) return [];
    const data = await resp.json();
    return parseYtMusicSearchJsonNode(data);
  } catch {
    return [];
  }
}

async function searchYoutubeHttpNode(query: string): Promise<any[]> {
  try {
    const resp = await fetch(
      `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`,
      {
        signal: AbortSignal.timeout(12000),
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          'Accept-Language': 'en-US,en;q=0.9'
        }
      }
    );
    if (!resp.ok) return [];
    const html = await resp.text();
    return parseYoutubeSearchHtmlNode(html);
  } catch {
    return [];
  }
}

function isCredibleOfficialMvNode(track: any, cand: any): boolean {
  if (String(cand.url || '').startsWith('https://music.youtube.com/')) return false;
  if (isFanMadeNode(cand.title || '', cand.uploader || '', track.title || '')) return false;
  if (hasUnrequestedEditionNode(cand.title || '', track.title || '')) return false;
  if (isTopicUploadNode(cand) || isGenericTopicNode((cand.uploader || '').trim().toLowerCase())) return false;
  if (!hasOfficialMvTagNode(cand.title || '')) return false;
  const norm = (s: string) => {
    const p = s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    const m = p.filter((x) => x.length >= 2);
    return m.length > 0 ? m : p;
  };
  const rawTitle = track.title || '';
  const coreTitle = stripParentheticalMetadataNode(rawTitle);
  const fullT = norm(rawTitle), coreT = norm(coreTitle);
  const cSet = new Set(norm(cand.title || ''));
  const fR = fullT.length ? fullT.filter((t) => cSet.has(t)).length / fullT.length : 0;
  const cR = coreT.length ? coreT.filter((t) => cSet.has(t)).length / coreT.length : 0;
  let ratio = Math.max(fR, cR);
  const coreC = compactAlnumNode(coreTitle || rawTitle), candC = compactAlnumNode(cand.title || '');
  if (coreC && candC === coreC) ratio = 1;
  else if (coreC.length >= 4 && candC.includes(coreC)) ratio = Math.max(ratio, coreC.length / Math.max(1, candC.length));
  if ((fullT.length || coreT.length || coreC) && ratio < 0.6) return false;
  const aTokens = norm(track.artist || '');
  if (aTokens.length) {
    const combined = `${String(cand.title || '').toLowerCase()} ${String(cand.uploader || '').toLowerCase()}`;
    if (!aTokens.some((t) => combined.includes(t))) return false;
  }
  const trusted = isOfficialLabelOrArtistNode(cand.uploader || '', track.artist || '') ||
    (String(cand.title || '').toLowerCase().includes('official') && (cand.viewCount || 0) >= 250000);
  if (!trusted) return false;
  return scoreYoutubeCandidateNode(track, cand, 'video') >= 45;
}

function isValidHttpUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('-') || /[\x00-\x1f\x7f]/.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

function normalizeValidatedSpeedLimit(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let trimmed = raw.trim();
  if (!trimmed || trimmed.toLowerCase() === 'unlimited') return null;
  if (/^\d+(?:\.\d+)?mb$/i.test(trimmed)) {
    trimmed = trimmed.slice(0, -2).trim() + 'M';
  } else if (/^\d+(?:\.\d+)?kb$/i.test(trimmed)) {
    trimmed = trimmed.slice(0, -2).trim() + 'K';
  }
  return /^\d+(?:\.\d+)?[KMG]?$/i.test(trimmed) ? trimmed : null;
}

const ALLOWED_ORIGIN_RE = /^(?:https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?|https?:\/\/tauri\.localhost|tauri:\/\/localhost)$/;

function checkLocalRequest(
  req: IncomingMessage,
  res: ServerResponse,
  requireJsonPost = false
): string | null {
  const hostHeader = (req.headers.host || '').split(':')[0].toLowerCase();
  if (hostHeader && hostHeader !== 'localhost' && hostHeader !== '127.0.0.1') {
    res.statusCode = 403;
    res.end('Forbidden host');
    return null;
  }

  const origin = req.headers.origin;
  if (origin && !ALLOWED_ORIGIN_RE.test(origin)) {
    res.statusCode = 403;
    res.end('Forbidden origin');
    return null;
  }

  if (requireJsonPost) {
    const ct = (req.headers['content-type'] || '').toLowerCase();
    if (!ct.startsWith('application/json')) {
      res.statusCode = 415;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: 'Content-Type must be application/json' }));
      return null;
    }
  }

  return origin && ALLOWED_ORIGIN_RE.test(origin) ? origin : 'http://localhost:5173';
}

function isSafeUserDir(targetPath: string): boolean {
  const trimmed = targetPath.trim();
  if (!trimmed || /[\x00-\x1f"]/.test(trimmed)) return false;
  if ((trimmed.startsWith('\\\\') && !trimmed.startsWith('\\\\?\\')) || trimmed.startsWith('//')) {
    return false;
  }
  if (/^\\\\\?\\unc\\/i.test(trimmed)) return false;

  const segments = path.normalize(trimmed).split(/[\\/]+/).filter(Boolean);
  if (segments.length === 0) return false;
  if (segments.some((s) => s === '..' || s.startsWith('.') || s.toLowerCase() === 'appdata')) {
    return false;
  }

  const blockedTop = new Set([
    'windows',
    'program files',
    'program files (x86)',
    'programdata',
    'system volume information',
    '$recycle.bin',
    'etc',
    'proc',
    'sys',
    'dev',
    'boot',
    'sbin'
  ]);
  const firstNonDrive = /^[a-zA-Z]:$/.test(segments[0]) ? segments[1] : segments[0];
  if (firstNonDrive && blockedTop.has(firstNonDrive.toLowerCase())) {
    return false;
  }

  return true;
}

function isSubPathOrSame(childReal: string, rootReal: string): boolean {
  const rel = path.relative(rootReal, childReal);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

export function ytDownloaderApiPlugin(): Plugin {
  return {
    name: 'yt-downloader-api',
    configureServer(server) {
      const { ytDlpPath, ffmpegPath } = getBinaryPaths();
      const defaultDownloads = path.join(os.homedir(), 'Downloads');
      const allowedRoots = new Set<string>();

      const registerAllowedRoot = (dirPath: string): string | null => {
        if (!isSafeUserDir(dirPath)) return null;
        try {
          const real = fs.realpathSync(dirPath);
          if (!fs.statSync(real).isDirectory() || !isSafeUserDir(real)) return null;
          allowedRoots.add(real);
          return real;
        } catch {
          return null;
        }
      };

      const ensureAndRegisterRoot = (dirPath: string): string | null => {
        if (!isSafeUserDir(dirPath)) return null;
        try {
          fs.mkdirSync(dirPath, { recursive: true });
          return registerAllowedRoot(dirPath);
        } catch {
          return null;
        }
      };

      const resolveWithinAllowedRoots = (candidatePath: string): string | null => {
        if (/[\x00-\x1f"]/.test(candidatePath)) return null;
        if ((candidatePath.startsWith('\\\\') && !candidatePath.startsWith('\\\\?\\')) || candidatePath.startsWith('//')) {
          return null;
        }
        try {
          const real = fs.realpathSync(candidatePath);
          for (const root of allowedRoots) {
            if (isSubPathOrSame(real, root)) {
              return real;
            }
          }
          return null;
        } catch {
          return null;
        }
      };

      const thumbsCacheDir = path.join(os.tmpdir(), 'downplay-thumbs');
      const subsCacheDir = path.join(os.tmpdir(), 'downplay-subs');
      const lyricsCacheDir = path.join(os.tmpdir(), 'downplay-lyrics');
      for (const d of [thumbsCacheDir, subsCacheDir, lyricsCacheDir]) {
        try {
          fs.mkdirSync(d, { recursive: true });
          allowedRoots.add(fs.realpathSync(d));
        } catch {
          // ignore if tmpdir unavailable
        }
      }

      if (fs.existsSync(defaultDownloads)) {
        registerAllowedRoot(defaultDownloads);
      }

      server.middlewares.use('/api/engine-status', (req, res) => {
        if (!checkLocalRequest(req, res, false)) return;
        let ytDlpVersion: string | null = null;
        if (ytDlpPath) {
          try {
            const out = spawnSync(ytDlpPath, ['--version'], { timeout: 4000, encoding: 'utf8' });
            if (out.status === 0 && out.stdout) {
              ytDlpVersion = out.stdout.trim();
            }
          } catch {}
        }
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ ytDlpVersion, ffmpegReady: Boolean(ffmpegPath) }));
      });

      server.middlewares.use('/api/translate-lyrics', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end('Method Not Allowed');
          return;
        }
        if (!checkLocalRequest(req, res, true)) return;
        let body = '';
        req.on('data', (chunk) => { body += chunk; });
        req.on('end', async () => {
          try {
            const parsed = JSON.parse(body || '{}');
            const lines: string[] = Array.isArray(parsed.lines) ? parsed.lines.map((l: unknown) => String(l ?? '')) : [];
            const rawLang = typeof parsed.targetLang === 'string' ? parsed.targetLang.trim() : '';
            const tl = rawLang.toLowerCase() === 'zh' ? 'zh-CN' : rawLang;
            if (!tl || !/^[a-zA-Z0-9-]{2,10}$/.test(tl)) {
              res.statusCode = 400;
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ error: 'Invalid target language.' }));
              return;
            }
            const result = [...lines];
            const nonEmpty = lines
              .map((text, idx) => ({ idx, text: text.trim() }))
              .filter((e) => e.text.length > 0);
            let cursor = 0;
            while (cursor < nonEmpty.length) {
              const chunk: { idx: number; text: string }[] = [];
              let chars = 0;
              while (cursor < nonEmpty.length && chunk.length < 60) {
                const entry = nonEmpty[cursor];
                if (chunk.length > 0 && chars + entry.text.length + 1 > 2500) break;
                chunk.push(entry);
                chars += entry.text.length + 1;
                cursor++;
              }
              const joined = chunk.map((c) => c.text).join('\n');
              const headers = {
                'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
              };
              const formBody = new URLSearchParams({ q: joined }).toString();
              let blob = '';
              try {
                const c5Resp = await fetch(
                  `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=auto&tl=${encodeURIComponent(tl)}`,
                  { method: 'POST', headers, body: formBody }
                );
                if (c5Resp.ok) {
                  const data = await c5Resp.json();
                  const first = Array.isArray(data) ? data[0] : null;
                  if (typeof first === 'string') blob = first;
                  else if (Array.isArray(first) && typeof first[0] === 'string') blob = first[0];
                }
              } catch {}
              if (!blob) {
                const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(tl)}&dt=t`;
                const resp = await fetch(url, { method: 'POST', headers, body: formBody });
                if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
                const data = await resp.json();
                const sentences = Array.isArray(data?.[0]) ? data[0] : [];
                blob = sentences.map((s: unknown) => (Array.isArray(s) && typeof s[0] === 'string' ? s[0] : '')).join('');
              }
              const translatedLines = blob.split('\n');
              chunk.forEach((entry, pos) => {
                const tLine = translatedLines[pos]?.trim();
                if (tLine) result[entry.idx] = tLine;
              });
            }
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ lines: result }));
          } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : '';
            const isNetErr = /fetch failed|enotfound|econnrefused|network|etimedout/i.test(msg);
            res.statusCode = 502;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: isNetErr ? 'ERR_NO_INTERNET' : (msg || 'Translation failed') }));
          }
        });
      });

      server.middlewares.use('/api/test-cookies', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end('Method Not Allowed');
          return;
        }
        if (!checkLocalRequest(req, res, true)) return;
        let body = '';
        req.on('data', (chunk) => { body += chunk; });
        req.on('end', () => {
          let cookiesBrowser: unknown;
          let cookiesFile: unknown;
          try {
            const parsed = JSON.parse(body || '{}');
            cookiesBrowser = parsed.cookiesBrowser;
            cookiesFile = parsed.cookiesFile;
          } catch {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ ok: false, source: 'none', message: 'Invalid JSON body' }));
            return;
          }

          if (!ytDlpPath) {
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ ok: false, source: 'none', message: 'yt-dlp binary not found.' }));
            return;
          }

          const rawFile = typeof cookiesFile === 'string' ? cookiesFile.trim() : '';
          let source = 'none';
          const cookieArgs: string[] = [];
          if (rawFile) {
            const validFile = validateCookiesFile(rawFile);
            if (!validFile) {
              res.statusCode = 200;
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ ok: false, source: 'file', message: 'Invalid or missing .txt cookies file.' }));
              return;
            }
            source = 'file';
            cookieArgs.push('--cookies', validFile);
          } else {
            const validBrowser = validateCookiesBrowser(cookiesBrowser);
            if (!validBrowser) {
              res.statusCode = 200;
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ ok: false, source: 'none', message: 'No browser or cookies.txt configured.' }));
              return;
            }
            source = validBrowser;
            cookieArgs.push('--cookies-from-browser', validBrowser);
          }

          const child = spawn(
            ytDlpPath,
            [
              '--simulate',
              '--skip-download',
              '--no-playlist',
              '--no-warnings',
              '--js-runtimes',
              `node:${process.execPath}`,
              ...cookieArgs,
              '--',
              'https://www.youtube.com/watch?v=jNQXAC9IVRw'
            ],
            { windowsHide: true }
          );
          let stderr = '';
          let stdout = '';
          child.stdout?.on('data', (d) => { stdout += String(d); });
          child.stderr?.on('data', (d) => { stderr += String(d); });
          child.on('error', (err) => {
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ ok: false, source, message: `Failed to run yt-dlp: ${err.message}` }));
          });
          child.on('close', (code) => {
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json');
            if (code === 0) {
              res.end(JSON.stringify({ ok: true, source, message: '' }));
            } else {
              const rawErr = stderr.trim() ? stderr : stdout;
              const enriched = enrichYtDlpError(rawErr);
              res.end(JSON.stringify({
                ok: false,
                source,
                message: enriched || `yt-dlp exited with code ${code}`
              }));
            }
          });
        });
      });

      server.middlewares.use('/api/update-engine', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end('Method Not Allowed');
          return;
        }
        if (!checkLocalRequest(req, res, true)) return;
        if (!ytDlpPath) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'No se encontró el binario yt-dlp' }));
          return;
        }
        const proc = spawn(ytDlpPath, ['-U'], {
          env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' }
        });
        let stdout = '';
        let stderr = '';
        proc.stdout.on('data', (d) => (stdout += d.toString()));
        proc.stderr.on('data', (d) => (stderr += d.toString()));
        proc.on('close', (code) => {
          res.setHeader('Content-Type', 'application/json');
          if (code === 0) {
            res.statusCode = 200;
            const lines = stdout.trim().split('\n').filter(Boolean);
            res.end(JSON.stringify({ message: lines[lines.length - 1] || 'yt-dlp actualizado.' }));
          } else {
            res.statusCode = 500;
            res.end(JSON.stringify({ error: stderr.trim() || stdout.trim() || 'Error actualizando yt-dlp' }));
          }
        });
      });

      // Middleware for /api/info
      server.middlewares.use('/api/info', (req, res) => {
        if (!checkLocalRequest(req, res, false)) return;

        const urlObj = new URL(req.url || '', `http://${req.headers.host || 'localhost'}`);
        const rawUrl = urlObj.searchParams.get('url');
        const noPlaylist = urlObj.searchParams.get('noPlaylist') === 'true';
        const cookiesBrowser = validateCookiesBrowser(urlObj.searchParams.get('cookiesBrowser'));
            const cookiesFile = validateCookiesFile(urlObj.searchParams.get('cookiesFile'));

        if (!isValidHttpUrl(rawUrl)) {
          res.statusCode = 400;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'URL http/https válida es requerida' }));
          return;
        }
        const videoUrl = rawUrl.trim();

        if (!ytDlpPath) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'No se encontró el binario yt-dlp' }));
          return;
        }

        const baseArgs = [
          '--dump-single-json', '--js-runtimes', `node:${process.execPath}`,
          '--no-warnings',
          noPlaylist ? '--no-playlist' : '--flat-playlist',
          ...(cookiesFile ? ['--cookies', cookiesFile] : cookiesBrowser ? ['--cookies-from-browser', cookiesBrowser] : []),
          '--',
          videoUrl
        ];
        const runMetadata = (runArgs: string[], allowCookieRetry: boolean) => {
          const proc = spawn(ytDlpPath, runArgs, {
            env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' }
          });

          let stdout = '';
          let stderr = '';
          let responded = false;

          proc.stdout.on('data', (d) => (stdout += d.toString()));
          proc.stderr.on('data', (d) => (stderr += d.toString()));

          proc.on('error', (err) => {
            if (responded) return;
            responded = true;
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: `No se pudo ejecutar yt-dlp: ${err.message}` }));
          });

          proc.on('close', (code) => {
            if (responded) return;
            responded = true;
            if (code !== 0 && allowCookieRetry && isCookieDbLockError(stderr)) {
              runMetadata(stripCookiesArgs(runArgs), false);
              return;
            }
            res.setHeader('Content-Type', 'application/json');
            if (code === 0) {
              try {
                const data = JSON.parse(stdout);
                res.statusCode = 200;

                if (data._type === 'playlist' && Array.isArray(data.entries)) {
                  const extractor = String(data.extractor_key || data.extractor || '').toLowerCase();
                  const entries = data.entries
                    .filter((e: any) => e && e.title && e.title !== '[Deleted video]' && e.title !== '[Private video]')
                    .map((e: any) => {
                      const id = e.id || '';
                      const entryUrl = e.url || e.webpage_url || (id && extractor.includes('youtube') ? `https://www.youtube.com/watch?v=${id}` : '');
                      const thumb = e.thumbnail || (Array.isArray(e.thumbnails) && e.thumbnails.length > 0 ? e.thumbnails[e.thumbnails.length - 1]?.url : undefined);
                      return {
                        id,
                        title: String(e.title).trim(),
                        url: entryUrl,
                        duration: typeof e.duration === 'number' ? e.duration : undefined,
                        thumbnail: thumb,
                        uploader: e.uploader || e.channel || undefined
                      };
                    })
                    .filter((e: any) => isValidHttpUrl(e.url))
                    .filter(function (this: Set<string>, e: any) {
                      // YouTube Mixes (RD...) return overlapping pages: skip repeated videos
                      const key = e.id || e.url;
                      if (this.has(key)) return false;
                      this.add(key);
                      return true;
                    }, new Set<string>());

                  const playlistThumb =
                    data.thumbnail ||
                    (Array.isArray(data.thumbnails) && data.thumbnails.length > 0 ? data.thumbnails[data.thumbnails.length - 1]?.url : undefined) ||
                    entries[0]?.thumbnail ||
                    '';

                  res.end(JSON.stringify({
                    id: data.id || '',
                    title: (data.title && String(data.title).trim()) || 'Playlist',
                    thumbnail: playlistThumb,
                    duration: entries.reduce((acc: number, e: any) => acc + (e.duration || 0), 0),
                    uploader: data.uploader || data.channel || 'YouTube',
                    formats: [],
                    isPlaylist: true,
                    entries
                  }));
                  return;
                }

                const chapters = Array.isArray(data.chapters)
                  ? data.chapters
                      .filter((c: any) => c && Number.isFinite(c.start_time) && Number.isFinite(c.end_time) && c.end_time > c.start_time)
                      .map((c: any) => ({
                        title: (c.title && String(c.title).trim()) || 'Chapter',
                        startTime: c.start_time,
                        endTime: c.end_time
                      }))
                  : undefined;

                res.end(JSON.stringify({
                  id: data.id,
                  title: data.title,
                  thumbnail: data.thumbnail,
                  duration: data.duration,
                  uploader: data.uploader || 'YouTube',
                  chapters: chapters && chapters.length > 0 ? chapters : undefined,
                  availableSubtitles: parseAvailableSubtitles(data),
                  isPlaylist: false,
                  formats: (data.formats || []).map((f: any) => ({
                    formatId: f.format_id,
                    resolution: f.resolution || (f.height ? `${f.height}p` : 'audio'),
                    ext: f.ext,
                    hasVideo: f.vcodec !== 'none' && f.vcodec !== 'images' && f.ext !== 'mhtml',
                    hasAudio: f.acodec !== 'none',
                    filesizeApprox: f.filesize || f.filesize_approx,
                    width: f.width,
                    height: f.height,
                    fps: f.fps,
                    formatNote: f.format_note
                  }))
                }));
              } catch {
                res.statusCode = 500;
                res.end(JSON.stringify({ error: 'Error procesando metadatos del video' }));
              }
            } else {
              res.statusCode = 500;
              res.end(JSON.stringify({ error: enrichYtDlpError(stderr) || 'yt-dlp no pudo procesar el enlace' }));
            }
          });
        };
        runMetadata(baseArgs, Boolean(!cookiesFile && cookiesBrowser));
      });

      // Middleware for /api/default-dir
      server.middlewares.use('/api/default-dir', (req, res) => {
        if (!checkLocalRequest(req, res, false)) return;
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ path: defaultDownloads }));
      });

      // Middleware for /api/open-location
      server.middlewares.use('/api/open-location', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end('Method Not Allowed');
          return;
        }
        if (!checkLocalRequest(req, res, true)) return;

        let body = '';
        req.on('data', (chunk) => {
          if (body.length < 16_384) body += chunk;
        });
        req.on('end', () => {
          try {
            const parsed = body ? JSON.parse(body) : {};
            let targetPath = typeof parsed.path === 'string' ? parsed.path.trim() : '';
            if (!targetPath || ((targetPath === 'Descargas' || targetPath === 'Downloads') && !fs.existsSync(targetPath))) {
              targetPath = defaultDownloads;
            }

            const safeRealPath = resolveWithinAllowedRoots(targetPath);
            if (!safeRealPath) {
              res.statusCode = 403;
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ error: 'Ruta no autorizada o inexistente' }));
              return;
            }

            const isFile = fs.statSync(safeRealPath).isFile();
            let child;
            if (process.platform === 'win32') {
              const args = isFile ? [`/select,"${safeRealPath}"`] : [`"${safeRealPath}"`];
              child = spawn('explorer.exe', args, {
                detached: true,
                stdio: 'ignore',
                windowsVerbatimArguments: true
              });
            } else if (process.platform === 'darwin') {
              const args = isFile ? ['-R', safeRealPath] : [safeRealPath];
              child = spawn('open', args, { detached: true, stdio: 'ignore' });
            } else {
              const dir = isFile ? path.dirname(safeRealPath) : safeRealPath;
              child = spawn('xdg-open', [dir], { detached: true, stdio: 'ignore' });
            }
            child.unref();

            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ success: true }));
          } catch (err: any) {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: err?.message || 'Error abriendo ubicación' }));
          }
        });
      });

      // Middleware for /api/pick-folder
      server.middlewares.use('/api/pick-folder', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end('Method Not Allowed');
          return;
        }
        if (!checkLocalRequest(req, res, true)) return;

        let body = '';
        req.on('data', (chunk) => {
          if (body.length < 16_384) body += chunk;
        });
        req.on('end', () => {
          let title = 'Seleccionar carpeta de descargas';
          try {
            const parsed = body ? JSON.parse(body) : {};
            if (typeof parsed.title === 'string' && parsed.title.trim()) {
              title = parsed.title.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 120);
            }
          } catch {
            // ignore malformed JSON
          }

          let responded = false;
          const finish = (selectedPath: string | null) => {
            if (responded) return;
            responded = true;
            if (selectedPath) {
              registerAllowedRoot(selectedPath);
            }
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ path: selectedPath }));
          };

          if (process.platform === 'win32') {
            const safeTitle = title.replace(/'/g, "''");
            const script = [
              'Add-Type -AssemblyName System.Windows.Forms',
              '$form = New-Object System.Windows.Forms.Form',
              '$form.TopMost = $true',
              '$dlg = New-Object System.Windows.Forms.FolderBrowserDialog',
              `$dlg.Description = '${safeTitle}'`,
              '$dlg.ShowNewFolderButton = $true',
              'if ($dlg.ShowDialog($form) -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dlg.SelectedPath }',
              '$form.Dispose()',
            ].join('; ');
            const proc = spawn('powershell.exe', ['-NoProfile', '-STA', '-Command', script]);
            let stdout = '';
            proc.stdout.on('data', (d) => (stdout += d.toString()));
            proc.on('error', () => finish(null));
            proc.on('close', () => finish(stdout.trim() || null));
          } else if (process.platform === 'darwin') {
            const safeTitle = title.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
            const proc = spawn('osascript', ['-e', `POSIX path of (choose folder with prompt "${safeTitle}")`]);
            let stdout = '';
            proc.stdout.on('data', (d) => (stdout += d.toString()));
            proc.on('error', () => finish(null));
            proc.on('close', (code) => finish(code === 0 ? stdout.trim() || null : null));
          } else {
            const proc = spawn('zenity', ['--file-selection', '--directory', `--title=${title}`]);
            let stdout = '';
            proc.stdout.on('data', (d) => (stdout += d.toString()));
            proc.on('error', () => finish(null));
            proc.on('close', (code) => finish(code === 0 ? stdout.trim() || null : null));
          }
        });
      });

      // Middleware for /api/import-playlist, /api/parse-playlist-text, /api/match-tracks, /api/cancel-match
      server.middlewares.use('/api/import-playlist', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end('Method Not Allowed');
          return;
        }
        if (!checkLocalRequest(req, res, true)) return;
        let body = '';
        req.on('data', (c) => { if (body.length < 32_768) body += c; });
        req.on('end', async () => {
          res.setHeader('Content-Type', 'application/json');
          try {
            const { url } = JSON.parse(body);
            const result = await importExternalPlaylistNode(String(url || ''));
            res.statusCode = 200;
            res.end(JSON.stringify(result));
          } catch (err: any) {
            res.statusCode = 400;
            res.end(JSON.stringify({ error: err?.message || 'Error importando playlist' }));
          }
        });
      });

      server.middlewares.use('/api/parse-playlist-text', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end('Method Not Allowed');
          return;
        }
        if (!checkLocalRequest(req, res, true)) return;
        let body = '';
        req.on('data', (c) => { if (body.length < 2_000_000) body += c; });
        req.on('end', () => {
          res.setHeader('Content-Type', 'application/json');
          try {
            const { content, filename } = JSON.parse(body);
            const result = parsePlaylistTextNode(String(content || ''), filename);
            res.statusCode = 200;
            res.end(JSON.stringify(result));
          } catch (err: any) {
            res.statusCode = 400;
            res.end(JSON.stringify({ error: err?.message || 'Error leyendo texto' }));
          }
        });
      });

      server.middlewares.use('/api/cancel-match', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end('Method Not Allowed');
          return;
        }
        if (!checkLocalRequest(req, res, true)) return;
        let body = '';
        req.on('data', (c) => { if (body.length < 4096) body += c; });
        req.on('end', () => {
          res.setHeader('Content-Type', 'application/json');
          try {
            const { sessionId } = JSON.parse(body);
            const token = matchCancelMapNode.get(String(sessionId || ''));
            if (token) token.cancelled = true;
            res.end(JSON.stringify({ cancelled: Boolean(token) }));
          } catch {
            res.end(JSON.stringify({ cancelled: false }));
          }
        });
      });

      server.middlewares.use('/api/match-tracks', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end('Method Not Allowed');
          return;
        }
        if (!checkLocalRequest(req, res, true)) return;
        req.setTimeout(0);
        res.setTimeout(0);
        let body = '';
        req.on('data', (c) => { if (body.length < 2_000_000) body += c; });
        req.on('end', async () => {
          let keepaliveTimer: ReturnType<typeof setInterval> | null = null;
          try {
            const { tracks = [], mode = 'audio', sessionId = `vite_${Date.now()}`, cookiesBrowser, cookiesFile } = JSON.parse(body);
            if (!ytDlpPath) {
              res.statusCode = 500;
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ error: 'No se encontró el binario yt-dlp' }));
              return;
            }
            res.writeHead(200, {
              'Content-Type': 'text/event-stream',
              'Cache-Control': 'no-cache',
              'Connection': 'keep-alive',
            });
            const sendEvent = (data: any) => {
              if (!res.writableEnded) res.write(`data: ${JSON.stringify(data)}\n\n`);
            };
            keepaliveTimer = setInterval(() => {
              if (!res.writableEnded) res.write(': keepalive\n\n');
            }, 15000);

            const cancelToken = { cancelled: false };
            matchCancelMapNode.set(sessionId, cancelToken);
            res.on('close', () => {
              if (!res.writableEnded) cancelToken.cancelled = true;
            });

            const validCookies = validateCookiesBrowser(cookiesBrowser);
            const validCookiesFile = validateCookiesFile(cookiesFile);
            const modeNorm = String(mode).toLowerCase() === 'video' ? 'video' : 'audio';
            const killSearchProc = (p: any) => {
              try {
                if (process.platform === 'win32' && p.pid) {
                  spawn('taskkill', ['/F', '/T', '/PID', String(p.pid)], { stdio: 'ignore' });
                } else {
                  p.kill('SIGKILL');
                }
              } catch {}
            };
            const runYtDlpFallbackSearch = (query: string) =>
              new Promise<any[]>((resolveSearch) => {
                const sArgs = [
                  '--dump-json', '--flat-playlist', '--no-warnings',
                  ...(validCookiesFile ? ['--cookies', validCookiesFile] : validCookies ? ['--cookies-from-browser', validCookies] : []),
                  '--', query
                ];
                const p = spawn(ytDlpPath, sArgs, { env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' } });
                let out = '';
                const timer = setTimeout(() => { killSearchProc(p); resolveSearch([]); }, 15000);
                p.stdout.on('data', (d) => (out += d.toString()));
                p.on('error', () => { clearTimeout(timer); resolveSearch([]); });
                p.on('close', () => {
                  clearTimeout(timer);
                  const cands: any[] = [];
                  for (const line of out.split('\n')) {
                    const tr = line.trim();
                    if (!tr) continue;
                    try {
                      const raw = JSON.parse(tr);
                      if (!raw.id || !raw.title) continue;
                      cands.push({
                        id: raw.id,
                        title: String(raw.title).trim(),
                        url: raw.webpage_url || raw.url || `https://www.youtube.com/watch?v=${raw.id}`,
                        uploader: String(raw.uploader || raw.channel || '').trim(),
                        durationSecs: typeof raw.duration === 'number' && raw.duration > 0 ? raw.duration : undefined,
                        thumbnail: raw.thumbnail || (Array.isArray(raw.thumbnails) ? raw.thumbnails[raw.thumbnails.length - 1]?.url : undefined),
                        description: raw.description,
                        viewCount: typeof raw.view_count === 'number' ? raw.view_count : undefined
                      });
                    } catch {}
                  }
                  resolveSearch(cands);
                });
              });
            const searchCandidates = async (rawQuery: string) => {
              const httpRes = await searchYoutubeHttpNode(rawQuery);
              if (httpRes.length > 0) return httpRes;
              return await runYtDlpFallbackSearch(`ytsearch5:${rawQuery}`);
            };
            const mergeUniqueCands = (base: any[], extra: any[]) => {
              const seenIds = new Set(base.map((x) => x.id));
              for (const item of extra) {
                if (!seenIds.has(item.id)) {
                  seenIds.add(item.id);
                  base.push(item);
                }
              }
            };
            const pickBestYtm = (track: any, ytmCands: any[]) => {
              let bestS = -Infinity;
              let bestC: any = null;
              for (let r = 0; r < ytmCands.length; r++) {
                const c = ytmCands[r];
                const s = scoreYoutubeCandidateNode(track, c, 'audio') + Math.max(0, 12 - r * 4);
                if (s > bestS) { bestS = s; bestC = c; }
              }
              return { bestS, bestC };
            };
            const findBestAudioWithYtm = async (track: any, baseQ: string, extraPool: any[], includeAudioRetry: boolean) => {
              const ytmCands = await searchYtMusicSongsNode(baseQ);
              let picked = pickBestYtm(track, ytmCands);
              if ((!picked.bestC || picked.bestS < 45) && !cancelToken.cancelled) {
                const cleanTitle = stripParentheticalMetadataNode(track.title || '');
                if (cleanTitle && cleanTitle !== String(track.title || '').trim()) {
                  const cleanQ = track.artist ? `${track.artist} ${cleanTitle}` : cleanTitle;
                  const retryCands = await searchYtMusicSongsNode(cleanQ);
                  mergeUniqueCands(ytmCands, retryCands);
                  picked = pickBestYtm(track, ytmCands);
                }
              }
              let bestS = picked.bestS;
              let bestC = picked.bestC;
              if ((!bestC || bestS < 30) && !cancelToken.cancelled) {
                const fbPool = [...extraPool];
                const topicCands = await searchCandidates(`${baseQ} topic`);
                mergeUniqueCands(fbPool, topicCands);
                if (includeAudioRetry && !cancelToken.cancelled) {
                  const topTopic = fbPool.reduce((mx, c) => Math.max(mx, scoreYoutubeCandidateNode(track, c, 'audio')), -Infinity);
                  const fallbackThreshold = typeof track.durationSecs === 'number' ? 65 : 45;
                  if (fbPool.length === 0 || topTopic < fallbackThreshold) {
                    const audioCands = await searchCandidates(`${baseQ} audio`);
                    mergeUniqueCands(fbPool, audioCands);
                  }
                }
                for (const c of fbPool) {
                  const s = scoreYoutubeCandidateNode(track, c, 'audio');
                  if (s > bestS) { bestS = s; bestC = c; }
                }
              }
              return { bestScore: bestS, bestCand: bestC };
            };

            const list = Array.isArray(tracks) ? tracks : [];
            const total = list.length;
            let completed = 0;
            let nextIdx = 0;
            const results: any[] = new Array(total);

            const worker = async () => {
              while (true) {
                const idx = nextIdx++;
                if (idx >= total || cancelToken.cancelled) return;
                const track = list[idx];
                const baseQ = track.artist ? `${track.artist} ${track.title}` : track.title;
                let resolvedMode = modeNorm;
                let bestScore = -Infinity;
                let bestCand: any = null;

                if (modeNorm === 'video') {
                  const mvCands = await searchCandidates(`${baseQ} official music video`);
                  for (const c of mvCands) {
                    if (!isCredibleOfficialMvNode(track, c)) continue;
                    const s = scoreYoutubeCandidateNode(track, c, 'video');
                    if (s > bestScore) { bestScore = s; bestCand = c; }
                  }
                  if (!bestCand && !cancelToken.cancelled) {
                    const fb = await findBestAudioWithYtm(track, baseQ, mvCands, false);
                    if (fb.bestCand && fb.bestScore >= 10) {
                      bestScore = fb.bestScore;
                      bestCand = fb.bestCand;
                      resolvedMode = 'audio-fallback';
                    }
                  }
                } else {
                  const resAudio = await findBestAudioWithYtm(track, baseQ, [], true);
                  bestScore = resAudio.bestScore;
                  bestCand = resAudio.bestCand;
                }
                const matched = bestCand && bestScore >= 10
                  ? {
                      id: bestCand.id,
                      title: bestCand.title,
                      url: bestCand.url,
                      duration: bestCand.durationSecs,
                      thumbnail: bestCand.thumbnail,
                      uploader: bestCand.uploader || undefined
                    }
                  : undefined;
                const item = {
                  index: idx,
                  source: track,
                  matched,
                  confidence: matched ? bestScore : 0,
                  matchMode: resolvedMode
                };
                results[idx] = item;
                completed += 1;
                sendEvent({ type: 'progress', completed, total, item });
              }
            };

            try {
              const workers = Array.from({ length: Math.min(6, Math.max(1, total)) }, () => worker());
              await Promise.all(workers);
              sendEvent({ type: 'complete', matches: results.filter(Boolean) });
              res.end();
            } finally {
              matchCancelMapNode.delete(sessionId);
            }
          } catch {
            if (!res.headersSent) {
              res.statusCode = 400;
              res.end(JSON.stringify({ error: 'JSON inválido' }));
            } else if (!res.writableEnded) {
              res.end();
            }
          } finally {
            if (keepaliveTimer) clearInterval(keepaliveTimer);
          }
        });
      });

      // Middleware for /api/sidecars and /api/lyrics
      server.middlewares.use('/api/sidecars', (req, res) => {
        if (!checkLocalRequest(req, res, false)) return;
        const urlObj = new URL(req.url || '', `http://${req.headers.host || 'localhost'}`);
        const rawPath = urlObj.searchParams.get('path');
        res.setHeader('Content-Type', 'application/json');
        if (!rawPath) {
          res.end(JSON.stringify({ subtitles: [], lrcUrl: null }));
          return;
        }
        const safePath = resolveWithinAllowedRoots(decodeURIComponent(rawPath));
        if (!safePath) {
          res.end(JSON.stringify({ subtitles: [], lrcUrl: null }));
          return;
        }
        const discovered = discoverSidecarsNode(safePath);
        let subtitles = discovered.subtitles;
        let lrcPath = discovered.lrcPath;
        const ext = path.extname(safePath).toLowerCase();
        const isVideo = ['.mp4', '.mkv', '.webm', '.avi', '.mov'].includes(ext);
        const isAudio = ['.mp3', '.m4a', '.wav', '.flac', '.aac', '.ogg'].includes(ext);

        if (subtitles.length === 0 && isVideo) {
          subtitles = extractEmbeddedSubtitlesNode(ffmpegPath, safePath, subsCacheDir);
        }
        if (!lrcPath && isAudio) {
          const cachedLrc = path.join(lyricsCacheDir, `${mediaCacheHashNode(safePath)}.lrc`);
          if (fs.existsSync(cachedLrc)) {
            lrcPath = cachedLrc;
          } else {
            const embedded = readEmbeddedLyricsNode(ffmpegPath, safePath);
            if (embedded) {
              try {
                fs.mkdirSync(lyricsCacheDir, { recursive: true });
                fs.writeFileSync(cachedLrc, embedded, 'utf8');
                lrcPath = cachedLrc;
              } catch {}
            }
          }
        }

        res.end(JSON.stringify({
          subtitles: subtitles.map((s) => ({
            lang: s.lang,
            url: `/api/stream?path=${encodeURIComponent(s.filePath)}`
          })),
          lrcUrl: lrcPath ? `/api/stream?path=${encodeURIComponent(lrcPath)}` : null
        }));
      });

      server.middlewares.use('/api/lyrics', async (req, res) => {
        if (!checkLocalRequest(req, res, false)) return;
        const urlObj = new URL(req.url || '', `http://${req.headers.host || 'localhost'}`);
        const rawPath = urlObj.searchParams.get('path');
        res.setHeader('Content-Type', 'application/json');
        if (!rawPath) {
          res.statusCode = 400;
          res.end(JSON.stringify({ lrcUrl: null }));
          return;
        }
        const safePath = resolveWithinAllowedRoots(decodeURIComponent(rawPath));
        if (!safePath || !fs.existsSync(safePath)) {
          res.statusCode = 403;
          res.end(JSON.stringify({ lrcUrl: null }));
          return;
        }
        const stem = path.basename(safePath, path.extname(safePath)).replace(/_/g, ' ').trim();
        const splitIdx = stem.indexOf(' - ');
        const fbArtist = splitIdx > 0 ? stem.slice(0, splitIdx).trim() : '';
        const fbTrack = splitIdx > 0 ? stem.slice(splitIdx + 3).trim() : stem;
        const track = (urlObj.searchParams.get('track') || '').trim() || fbTrack;
        const artist = (urlObj.searchParams.get('artist') || '').trim() || fbArtist;
        const durRaw = parseFloat(urlObj.searchParams.get('duration') || '');
        const duration = Number.isFinite(durRaw) && durRaw > 0 ? durRaw : undefined;
        const embedded = readEmbeddedLyricsNode(ffmpegPath, safePath);
        if (embedded) {
          const cachedLrc = path.join(lyricsCacheDir, `${mediaCacheHashNode(safePath)}.lrc`);
          try {
            fs.mkdirSync(lyricsCacheDir, { recursive: true });
            fs.writeFileSync(cachedLrc, embedded, 'utf8');
            res.end(JSON.stringify({ lrcUrl: `/api/stream?path=${encodeURIComponent(cachedLrc)}` }));
            return;
          } catch {}
        }
        const saved = await saveAutoLyricsNode(safePath, track, artist, duration, ffmpegPath, lyricsCacheDir);
        res.end(JSON.stringify({ lrcUrl: saved ? `/api/stream?path=${encodeURIComponent(saved)}` : null }));
      });

      // Middleware for /api/stream (Local video/audio range streaming)
      server.middlewares.use('/api/stream', (req, res) => {
        try {
          const allowedOrigin = checkLocalRequest(req, res, false);
          if (!allowedOrigin) return;

          const urlObj = new URL(req.url || '', `http://${req.headers.host || 'localhost'}`);
          const rawPath = urlObj.searchParams.get('path');
          if (!rawPath) {
            res.statusCode = 400;
            res.end('Missing file path');
            return;
          }

          const decodedPath = decodeURIComponent(rawPath);
          const ext = path.extname(decodedPath).toLowerCase();

          const mimeMap: Record<string, string> = {
            '.mp4': 'video/mp4',
            '.m4v': 'video/mp4',
            '.webm': 'video/webm',
            '.mkv': 'video/x-matroska',
            '.avi': 'video/x-msvideo',
            '.mov': 'video/quicktime',
            '.mp3': 'audio/mpeg',
            '.m4a': 'audio/mp4',
            '.aac': 'audio/aac',
            '.wav': 'audio/wav',
            '.flac': 'audio/flac',
            '.ogg': 'audio/ogg',
            '.opus': 'audio/ogg',
            '.jpg': 'image/jpeg',
            '.jpeg': 'image/jpeg',
            '.png': 'image/png',
            '.webp': 'image/webp',
            '.vtt': 'text/vtt; charset=utf-8',
            '.lrc': 'text/plain; charset=utf-8'
          };
          const contentType = mimeMap[ext];
          if (!contentType) {
            res.statusCode = 403;
            res.end('Forbidden file type');
            return;
          }

          const filePath = resolveWithinAllowedRoots(decodedPath);
          if (!filePath) {
            res.statusCode = 403;
            res.end('Path outside allowed media directories');
            return;
          }

          const stat = fs.statSync(filePath);
          if (!stat.isFile()) {
            res.statusCode = 400;
            res.end('Path is not a file');
            return;
          }

          const fileSize = stat.size;
          const range = req.headers.range;

          if (req.method === 'HEAD') {
            res.writeHead(200, {
              'Content-Length': fileSize,
              'Content-Type': contentType,
              'Accept-Ranges': 'bytes',
              'Cache-Control': 'private, max-age=3600',
              'Access-Control-Allow-Origin': allowedOrigin,
              'Vary': 'Origin'
            });
            res.end();
            return;
          }

          const MAX_CHUNK_SIZE = 4 * 1024 * 1024;
          const attachCleanup = (stream: fs.ReadStream) => {
            const destroy = () => {
              if (!stream.destroyed) stream.destroy();
            };
            req.on('close', destroy);
            res.on('close', destroy);
            stream.on('error', () => {
              if (!res.headersSent) {
                res.statusCode = 500;
                res.end('Stream error');
              } else if (!res.writableEnded) {
                res.end();
              }
            });
          };

          if (range) {
            const spec = range.replace(/^bytes=/i, '');
            const [startStr, endStr] = spec.split('-');
            let start: number;
            let end: number;

            if (startStr === '') {
              const suffix = parseInt(endStr, 10);
              if (!Number.isFinite(suffix) || suffix <= 0) {
                res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
                res.end();
                return;
              }
              start = Math.max(0, fileSize - Math.min(suffix, MAX_CHUNK_SIZE));
              end = fileSize - 1;
            } else {
              start = parseInt(startStr, 10);
              const requestedEnd = endStr ? parseInt(endStr, 10) : start + MAX_CHUNK_SIZE - 1;
              if (!Number.isFinite(start) || !Number.isFinite(requestedEnd)) {
                res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
                res.end();
                return;
              }
              end = Math.min(requestedEnd, fileSize - 1, start + MAX_CHUNK_SIZE - 1);
            }

            if (start < 0 || start >= fileSize || start > end) {
              res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
              res.end();
              return;
            }

            const chunkSize = end - start + 1;
            const fileStream = fs.createReadStream(filePath, { start, end });
            attachCleanup(fileStream);

            res.writeHead(206, {
              'Content-Range': `bytes ${start}-${end}/${fileSize}`,
              'Accept-Ranges': 'bytes',
              'Content-Length': chunkSize,
              'Content-Type': contentType,
              'Cache-Control': 'private, max-age=3600',
              'Access-Control-Allow-Origin': allowedOrigin,
              'Vary': 'Origin'
            });
            fileStream.pipe(res);
          } else {
            const fileStream = fs.createReadStream(filePath);
            attachCleanup(fileStream);

            res.writeHead(200, {
              'Content-Length': fileSize,
              'Content-Type': contentType,
              'Accept-Ranges': 'bytes',
              'Cache-Control': 'private, max-age=3600',
              'Access-Control-Allow-Origin': allowedOrigin,
              'Vary': 'Origin'
            });
            fileStream.pipe(res);
          }
        } catch (err: any) {
          res.statusCode = 500;
          res.end(err.message || 'Stream error');
        }
      });

      // Middleware for /api/library (Scan local folder for video/audio)
      server.middlewares.use('/api/audio-pip-video', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end('Method Not Allowed');
          return;
        }
        if (!checkLocalRequest(req, res, true)) return;
        let body = '';
        req.on('data', (c) => { if (body.length < 4096) body += c; });
        req.on('end', () => {
          res.setHeader('Content-Type', 'application/json');
          try {
            const { path: filePath } = JSON.parse(body);
            if (!filePath || typeof filePath !== 'string' || !ffmpegPath || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
              res.end(JSON.stringify({ url: null }));
              return;
            }
            const stat = fs.statSync(filePath);
            const hash = crypto.createHash('sha1').update(`${filePath}|${stat.size}|${Math.floor(stat.mtimeMs)}`).digest('hex').slice(0, 16);
            const mp4Path = path.join(thumbsCacheDir, `pip_v4_${hash}.mp4`);
            if (fs.existsSync(mp4Path) && fs.statSync(mp4Path).size > 0) {
              res.end(JSON.stringify({ url: `/api/stream?path=${encodeURIComponent(mp4Path)}` }));
              return;
            }
            const stem = path.basename(filePath, path.extname(filePath));
            const dir = path.dirname(filePath);
            let coverPath = '';
            for (const imgExt of ['.jpg', '.jpeg', '.png', '.webp']) {
              const cand = path.join(dir, `${stem}${imgExt}`);
              if (fs.existsSync(cand) && fs.statSync(cand).isFile()) { coverPath = cand; break; }
            }
            if (!coverPath) {
              const cachedThumb = path.join(thumbsCacheDir, `thumb_a2_${hash}.jpg`);
              if (!fs.existsSync(cachedThumb) || fs.statSync(cachedThumb).size === 0) {
                spawnSync(ffmpegPath, ['-y', '-loglevel', 'error', '-i', filePath, '-an', '-frames:v', '1', '-vf', "scale='min(1600,iw)':-2", '-q:v', '2', cachedThumb], { timeout: 5000, stdio: 'ignore' });
              }
              if (fs.existsSync(cachedThumb) && fs.statSync(cachedThumb).size > 0) coverPath = cachedThumb;
            }
            const tmpPath = path.join(thumbsCacheDir, `pip_v4_${hash}_${process.pid}_${Date.now()}.tmp.mp4`);
            const extLower = path.extname(filePath).toLowerCase();
            const ffArgs = ['-y', '-loglevel', 'error'];
            if (coverPath) ffArgs.push('-loop', '1', '-framerate', '2', '-i', coverPath);
            else ffArgs.push('-f', 'lavfi', '-i', 'color=c=#0b0d14:s=480x480:r=2');
            ffArgs.push('-i', filePath);
            if (extLower === '.m4a') ffArgs.push('-c:a', 'copy');
            else ffArgs.push('-c:a', 'aac', '-b:a', '192k');
            ffArgs.push('-map', '0:v:0', '-map', '1:a:0', '-vf', "crop=min(iw\\,ih):min(iw\\,ih),scale=480:480,format=yuv420p", '-c:v', 'libx264', '-profile:v', 'main', '-level', '3.1', '-preset', 'ultrafast', '-tune', 'stillimage', '-r', '2', '-g', '2', '-pix_fmt', 'yuv420p', '-shortest', '-movflags', '+faststart', tmpPath);
            const r = spawnSync(ffmpegPath, ffArgs, { timeout: 15000, stdio: 'ignore' });
            if (r.status === 0 && fs.existsSync(tmpPath) && fs.statSync(tmpPath).size > 0) {
              fs.renameSync(tmpPath, mp4Path);
              res.end(JSON.stringify({ url: `/api/stream?path=${encodeURIComponent(mp4Path)}` }));
              return;
            }
            try { fs.unlinkSync(tmpPath); } catch {}
            res.end(JSON.stringify({ url: null }));
          } catch {
            res.end(JSON.stringify({ url: null }));
          }
        });
      });
      server.middlewares.use('/api/delete-folder', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end('Method Not Allowed');
          return;
        }
        if (!checkLocalRequest(req, res, true)) return;
        let body = '';
        req.on('data', (c) => { if (body.length < 4096) body += c; });
        req.on('end', () => {
          res.setHeader('Content-Type', 'application/json');
          try {
            const { path: folderPath } = JSON.parse(body);
            if (!folderPath || typeof folderPath !== 'string' || !fs.existsSync(folderPath) || !fs.statSync(folderPath).isDirectory()) {
              res.statusCode = 404;
              res.end(JSON.stringify({ error: 'Folder not found' }));
              return;
            }
            if (process.platform === 'win32') {
              const r = spawnSync(
                'powershell.exe',
                [
                  '-NoProfile',
                  '-NonInteractive',
                  '-Command',
                  "Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($env:DOWNPLAY_TRASH_PATH, 'OnlyErrorDialogs', 'SendToRecycleBin')"
                ],
                { env: { ...process.env, DOWNPLAY_TRASH_PATH: folderPath }, windowsHide: true, stdio: 'ignore' }
              );
              if (r.status !== 0) throw new Error('Recycle failed');
            } else {
              fs.rmSync(folderPath, { recursive: true, force: true });
            }
            res.end(JSON.stringify({ ok: true }));
          } catch (err: any) {
            res.statusCode = 500;
            res.end(JSON.stringify({ error: err?.message || 'Delete failed' }));
          }
        });
      });

      server.middlewares.use('/api/playlist-order', (req, res) => {
        if (!checkLocalRequest(req, res, true)) return;
        const manifestName = '.downplay-order.json';
        if (req.method === 'GET') {
          const urlObj = new URL(req.url || '', 'http://localhost');
          const dirPath = urlObj.searchParams.get('dirPath') || '';
          res.setHeader('Content-Type', 'application/json');
          if (!dirPath.trim() || !fs.existsSync(dirPath) || !fs.statSync(dirPath).isDirectory()) {
            res.statusCode = 400;
            res.end(JSON.stringify({ error: 'Invalid directory path' }));
            return;
          }
          const manifestPath = path.join(dirPath, manifestName);
          if (!fs.existsSync(manifestPath)) {
            res.end(JSON.stringify({ json: '{\n}\n' }));
            return;
          }
          try {
            const content = fs.readFileSync(manifestPath, 'utf-8');
            res.end(JSON.stringify({ json: content }));
          } catch (err: any) {
            res.statusCode = 500;
            res.end(JSON.stringify({ error: err?.message || 'Failed to read playlist order' }));
          }
          return;
        }
        if (req.method === 'POST') {
          let body = '';
          req.on('data', (c) => { if (body.length < 1024 * 1024) body += c; });
          req.on('end', () => {
            res.setHeader('Content-Type', 'application/json');
            try {
              const { dirPath, json } = JSON.parse(body);
              if (!dirPath || typeof dirPath !== 'string' || !fs.existsSync(dirPath) || !fs.statSync(dirPath).isDirectory()) {
                res.statusCode = 400;
                res.end(JSON.stringify({ error: 'Invalid directory path' }));
                return;
              }
              if (typeof json !== 'string') {
                res.statusCode = 400;
                res.end(JSON.stringify({ error: 'Missing json string' }));
                return;
              }
              const parsed = JSON.parse(json);
              if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                res.statusCode = 400;
                res.end(JSON.stringify({ error: 'Invalid JSON object' }));
                return;
              }
              const entries: [string, number][] = [];
              for (const [k, v] of Object.entries(parsed)) {
                if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) {
                  res.statusCode = 400;
                  res.end(JSON.stringify({ error: `Invalid index for "${k}": expected non-negative integer` }));
                  return;
                }
                entries.push([k.toLowerCase(), v]);
              }
              entries.sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]));
              const sortedObj: Record<string, number> = {};
              for (const [k, v] of entries) sortedObj[k] = v;
              const manifestPath = path.join(dirPath, manifestName);
              const tmpPath = path.join(dirPath, '.downplay-order.json.tmp');
              fs.writeFileSync(tmpPath, JSON.stringify(sortedObj, null, 2) + '\n', 'utf-8');
              fs.renameSync(tmpPath, manifestPath);
              res.end(JSON.stringify({ ok: true }));
            } catch (err: any) {
              res.statusCode = 400;
              res.end(JSON.stringify({ error: err?.message || 'Failed to save playlist order' }));
            }
          });
          return;
        }
        res.statusCode = 405;
        res.end('Method Not Allowed');
      });

      server.middlewares.use('/api/move-file', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end('Method Not Allowed');
          return;
        }
        if (!checkLocalRequest(req, res, true)) return;
        let body = '';
        req.on('data', (c) => { if (body.length < 4096) body += c; });
        req.on('end', () => {
          res.setHeader('Content-Type', 'application/json');
          try {
            const { path: filePath, targetFolder } = JSON.parse(body);
            if (!filePath || typeof filePath !== 'string' || !targetFolder || typeof targetFolder !== 'string') {
              res.statusCode = 400;
              res.end(JSON.stringify({ error: 'Missing path or targetFolder' }));
              return;
            }
            const ext = path.extname(filePath).toLowerCase();
            if (!['.mp4', '.mkv', '.webm', '.avi', '.mp3', '.m4a', '.wav', '.flac', '.opus', '.ogg'].includes(ext)) {
              res.statusCode = 403;
              res.end(JSON.stringify({ error: 'Forbidden file type' }));
              return;
            }
            if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
              res.statusCode = 404;
              res.end(JSON.stringify({ error: 'File not found' }));
              return;
            }
            if (!fs.existsSync(targetFolder) || !fs.statSync(targetFolder).isDirectory()) {
              res.statusCode = 404;
              res.end(JSON.stringify({ error: 'Target folder not found' }));
              return;
            }
            if (path.resolve(path.dirname(filePath)) === path.resolve(targetFolder)) {
              res.statusCode = 200;
              res.end(JSON.stringify({ ok: true, path: filePath }));
              return;
            }
            const stem = path.basename(filePath, ext);
            let destPath = path.join(targetFolder, `${stem}${ext}`);
            let counter = 1;
            while (fs.existsSync(destPath)) {
              destPath = path.join(targetFolder, `${stem} (${counter})${ext}`);
              counter++;
            }
            const removeOrderEntry = (fp: string) => {
              try {
                const manifest = path.join(path.dirname(fp), '.downplay-order.json');
                if (!fs.existsSync(manifest)) return;
                const map = JSON.parse(fs.readFileSync(manifest, 'utf8'));
                const key = path.basename(fp).toLowerCase();
                if (map && typeof map === 'object' && key in map) {
                  delete map[key];
                  fs.writeFileSync(manifest, JSON.stringify(map, null, 2) + '\n', 'utf8');
                }
              } catch {}
            };
            fs.renameSync(filePath, destPath);
            removeOrderEntry(filePath);
            for (const sideExt of ['.lrc', '.jpg', '.jpeg', '.png', '.webp']) {
              const sideSrc = path.join(path.dirname(filePath), `${stem}${sideExt}`);
              if (fs.existsSync(sideSrc) && fs.statSync(sideSrc).isFile()) {
                const destStem = path.basename(destPath, ext);
                const sideDst = path.join(targetFolder, `${destStem}${sideExt}`);
                try { fs.renameSync(sideSrc, sideDst); } catch {}
              }
            }
            res.statusCode = 200;
            res.end(JSON.stringify({ ok: true, path: destPath }));
          } catch (err: unknown) {
            res.statusCode = 500;
            res.end(JSON.stringify({ error: err instanceof Error ? err.message : 'Move failed' }));
          }
        });
      });

      server.middlewares.use('/api/delete-file', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end('Method Not Allowed');
          return;
        }
        if (!checkLocalRequest(req, res, true)) return;
        let body = '';
        req.on('data', (c) => { if (body.length < 4096) body += c; });
        req.on('end', () => {
          res.setHeader('Content-Type', 'application/json');
          try {
            const { path: filePath } = JSON.parse(body);
            if (!filePath || typeof filePath !== 'string') {
              res.statusCode = 400;
              res.end(JSON.stringify({ error: 'Missing path' }));
              return;
            }
            const ext = path.extname(filePath).toLowerCase();
            if (!['.mp4', '.mkv', '.webm', '.avi', '.mp3', '.m4a', '.wav', '.flac'].includes(ext)) {
              res.statusCode = 403;
              res.end(JSON.stringify({ error: 'Forbidden file type' }));
              return;
            }
            if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
              res.statusCode = 404;
              res.end(JSON.stringify({ error: 'File not found' }));
              return;
            }
            const moveToTrash = (p: string) => {
              if (process.platform === 'win32') {
                const r = spawnSync(
                  'powershell.exe',
                  [
                    '-NoProfile',
                    '-NonInteractive',
                    '-Command',
                    "Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($env:DOWNPLAY_TRASH_PATH, 'OnlyErrorDialogs', 'SendToRecycleBin')"
                  ],
                  { env: { ...process.env, DOWNPLAY_TRASH_PATH: p }, windowsHide: true, stdio: 'ignore' }
                );
                if (r.status !== 0) throw new Error('Recycle failed');
              } else {
                fs.unlinkSync(p);
              }
            };
            moveToTrash(filePath);
            const lrc = filePath.replace(/\.[^.]+$/, '') + '.lrc';
            try { if (fs.existsSync(lrc) && fs.statSync(lrc).isFile()) moveToTrash(lrc); } catch {}
            res.end(JSON.stringify({ ok: true }));
          } catch (err: any) {
            res.statusCode = 500;
            res.end(JSON.stringify({ error: err?.message || 'Delete failed' }));
          }
        });
      });
      server.middlewares.use('/api/library', (req, res) => {
        try {
          if (!checkLocalRequest(req, res, false)) return;

          const urlObj = new URL(req.url || '', `http://${req.headers.host || 'localhost'}`);
          let dirPath = urlObj.searchParams.get('dir') || defaultDownloads;
          dirPath = decodeURIComponent(dirPath);

          const safeDir = registerAllowedRoot(dirPath);
          if (!safeDir) {
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify([]));
            return;
          }

          const videoExts = ['.mp4', '.mkv', '.webm', '.avi', '.mov'];
          const audioExts = ['.mp3', '.m4a', '.wav', '.flac', '.aac', '.ogg'];
          const items: any[] = [];

          const scanDir = (currentDir: string, recurseSubdirs: boolean, subfolderName?: string) => {
            let orderMap: Record<string, number> = {};
            try {
              const orderPath = path.join(currentDir, '.downplay-order.json');
              if (fs.existsSync(orderPath)) {
                const raw = JSON.parse(fs.readFileSync(orderPath, 'utf-8'));
                if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
                  for (const [k, v] of Object.entries(raw)) {
                    if (typeof v === 'number' && Number.isInteger(v) && v >= 0) {
                      orderMap[k.toLowerCase()] = v;
                    }
                  }
                }
              }
            } catch {
              // ignore invalid manifest
            }
            const entries = fs.readdirSync(currentDir, { withFileTypes: true });
            for (const entry of entries) {
              if (entry.isSymbolicLink()) continue;
              const fullPath = path.join(currentDir, entry.name);
              if (entry.isDirectory() && recurseSubdirs) {
                if (isSafeUserDir(fullPath)) {
                  scanDir(fullPath, false, entry.name);
                }
                continue;
              }
              if (entry.isFile()) {
                const ext = path.extname(entry.name).toLowerCase();
                const isVideo = videoExts.includes(ext);
                const isAudio = audioExts.includes(ext);

                if (isVideo || isAudio) {
                  const stat = fs.statSync(fullPath);
                  const cleanTitle = path.basename(entry.name, ext);

                  let thumbUrl = '';
                  const imageExts = ['.jpg', '.jpeg', '.png', '.webp'];
                  for (const imgExt of imageExts) {
                    const possibleImgPath = path.join(currentDir, `${cleanTitle}${imgExt}`);
                    if (fs.existsSync(possibleImgPath)) {
                      thumbUrl = `/api/stream?path=${encodeURIComponent(possibleImgPath)}`;
                      break;
                    }
                  }

                  if (!thumbUrl && ffmpegPath) {
                    const hash = crypto
                      .createHash('sha1')
                      .update(`${fullPath}|${stat.size}|${Math.floor(stat.mtimeMs)}`)
                      .digest('hex')
                      .slice(0, 16);
                    const thumbPrefix = isVideo ? 'thumb' : 'thumb_a2';
                    const cachedJpg = path.join(thumbsCacheDir, `${thumbPrefix}_${hash}.jpg`);
                    const missFile = path.join(thumbsCacheDir, `${thumbPrefix}_${hash}.miss`);
                    if (fs.existsSync(cachedJpg) && fs.statSync(cachedJpg).size > 0) {
                      thumbUrl = `/api/stream?path=${encodeURIComponent(cachedJpg)}`;
                    } else if (!fs.existsSync(missFile)) {
                      const ffArgs = ['-y', '-loglevel', 'error'];
                      if (isVideo) ffArgs.push('-ss', '1');
                      ffArgs.push('-i', fullPath, '-an', '-frames:v', '1', '-vf', isVideo ? "scale='min(480,iw)':-2" : "scale='min(1600,iw)':-2", '-q:v', isVideo ? '5' : '2', cachedJpg);
                      try {
                        const r = spawnSync(ffmpegPath, ffArgs, { timeout: 5000, stdio: 'ignore' });
                        if (r.status === 0 && fs.existsSync(cachedJpg) && fs.statSync(cachedJpg).size > 0) {
                          thumbUrl = `/api/stream?path=${encodeURIComponent(cachedJpg)}`;
                        } else {
                          fs.writeFileSync(missFile, '');
                        }
                      } catch {
                        // ignore extraction errors
                      }
                    }
                  }

                  const artist = isAudio
                    ? (readMp3Id3ArtistNode(fullPath) || inferArtistFromStemNode(cleanTitle))
                    : undefined;

                  const orderKey = entry.name.toLowerCase();
                  const playlistIndex = Object.prototype.hasOwnProperty.call(orderMap, orderKey)
                    ? orderMap[orderKey]
                    : undefined;

                  items.push({
                    id: `local_${stat.ino || Math.random().toString(36).slice(2, 11)}_${stat.mtimeMs}_${items.length}`,
                    title: cleanTitle,
                    artist,
                    fileName: entry.name,
                    filePath: fullPath,
                    thumbnail: thumbUrl,
                    format: isVideo ? 'video' : 'audio',
                    playlistIndex,
                    quality: isVideo ? ext.replace('.', '').toUpperCase() : 'Audio',
                    ext: ext.replace('.', '').toUpperCase(),
                    sizeBytes: stat.size,
                    createdAt: stat.mtimeMs,
                    folderName: subfolderName
                  });
                }
              }
            }
          };

          scanDir(safeDir, true);
          items.sort((a, b) => b.createdAt - a.createdAt);

          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(items));
        } catch (err: any) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: err.message }));
        }
      });

      server.middlewares.use('/api/download', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end('Method Not Allowed');
          return;
        }
        if (!checkLocalRequest(req, res, true)) return;

        let body = '';
        req.on('data', (chunk) => {
          if (body.length < 32_768) body += chunk;
        });
        req.on('end', () => {
          try {
            const {
              url,
              format = 'video',
              quality = 'best',
              codec = 'H264',
              outputDir,
              speedLimit,
              embedMetadata,
              embedThumbnails,
              customTitle,
              sponsorBlock,
              cookiesBrowser,
              cookiesFile,
              clipStart,
              clipEnd,
              splitChapters,
              subtitleLang
            } = JSON.parse(body);

            if (!isValidHttpUrl(url)) {
              res.statusCode = 400;
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ error: 'URL http/https válida es requerida' }));
              return;
            }

            if (!ytDlpPath) {
              res.statusCode = 500;
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ error: 'No se encontró el binario yt-dlp' }));
              return;
            }

            const requestedDir = outputDir && typeof outputDir === 'string' && outputDir.trim() && outputDir !== 'Descargas'
              ? outputDir.trim()
              : defaultDownloads;

            const targetDir = ensureAndRegisterRoot(requestedDir);
            if (!targetDir) {
              res.statusCode = 403;
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ error: 'Directorio de destino no permitido' }));
              return;
            }

            const sanitizedCustomStem =
              typeof customTitle === 'string'
                ? customTitle
                    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
                    .replace(/\s+/g, ' ')
                    .trim()
                    .replace(/[. ]+$/g, '')
                    .slice(0, 140)
                : '';

            const outputTemplate = sanitizedCustomStem && sanitizedCustomStem !== '.' && sanitizedCustomStem !== '..'
              ? path.join(targetDir, `${sanitizedCustomStem}.%(ext)s`)
              : path.join(targetDir, '%(title)s.%(ext)s');

            res.writeHead(200, {
              'Content-Type': 'text/event-stream',
              'Cache-Control': 'no-cache',
              'Connection': 'keep-alive',
            });

            const sendEvent = (data: any) => {
              res.write(`data: ${JSON.stringify(data)}\n\n`);
            };

            const progressTemplate =
              'download:DOWNPLAY_PROGRESS|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s|%(progress._percent_str)s';
            const metaPrintTemplate =
              'before_dl:DOWNPLAY_META:%(categories)j|%(track)s|%(artist)s|%(genre)s|%(channel)s|%(duration)s|%(title)s';

            const args = [
              '--no-warnings',
              '--newline',
              '--progress',
              '--progress-delta', '0.5',
              '--progress-template', progressTemplate,
              '--no-simulate', '--no-quiet', '--js-runtimes', `node:${process.execPath}`,
              '--print', metaPrintTemplate,
              '--no-playlist',
              '--windows-filenames',
              '--trim-filenames', '150',
              '--output', outputTemplate
            ];

            if (ffmpegPath) {
              args.push('--ffmpeg-location', ffmpegPath);
            }

            const validSpeed = normalizeValidatedSpeedLimit(speedLimit);
            if (validSpeed) {
              args.push('--limit-rate', validSpeed);
            }

            const validCookiesBrowser = validateCookiesBrowser(cookiesBrowser);
            const validCookiesFile = validateCookiesFile(cookiesFile);
            if (validCookiesFile) {
              args.push('--cookies', validCookiesFile);
            } else if (validCookiesBrowser) {
              args.push('--cookies-from-browser', validCookiesBrowser);
            }

            const hasClipRange =
              !splitChapters &&
              typeof clipStart === 'number' &&
              typeof clipEnd === 'number' &&
              Number.isFinite(clipStart) &&
              Number.isFinite(clipEnd) &&
              clipStart >= 0 &&
              clipEnd > clipStart;

            const validSponsorBlock = hasClipRange ? null : validateSponsorBlockMode(sponsorBlock);
            if (validSponsorBlock) {
              args.push('--sponsorblock-remove', validSponsorBlock);
            }

            if (splitChapters) {
              const chapterTpl = path.join(targetDir, '%(section_number)02d - %(section_title)s.%(ext)s');
              args.push('--split-chapters', '-o', `chapter:${chapterTpl}`);
            } else if (hasClipRange) {
              const fmt = (n: number) => Number(n.toFixed(3)).toString();
              args.push('--download-sections', `*${fmt(clipStart)}-${fmt(clipEnd)}`, '--force-keyframes-at-cuts');
            }

            if (embedMetadata) {
              args.push('--embed-metadata');
            }
            if (embedThumbnails ?? embedMetadata) {
              args.push('--embed-thumbnail', '--convert-thumbnails', 'jpg', '--ppa', 'ThumbnailsConvertor+ffmpeg_o:-q:v 2');
            }

            if (format === 'audio') {
              args.push('-x', '--audio-format', 'mp3', '--audio-quality', '0');
            } else {
              let formatFilter = 'bestvideo+bestaudio/best';
              if (quality !== 'best') {
                const h = parseInt(String(quality), 10) || 720;
                formatFilter = `bestvideo[height=${h}]+bestaudio/bestvideo[height<=${h}]+bestaudio/best[height<=${h}]/best`;
              }

              args.push('-f', formatFilter, '--merge-output-format', 'mp4');
              if (codec === 'H264') {
                args.push('-S', 'res,fps,vcodec:h264');
              } else if (codec === 'VP9') {
                args.push('-S', 'res,fps,vcodec:vp9');
              } else if (codec === 'AV1') {
                args.push('-S', 'res,fps,vcodec:av01');
              }
              const validSubLang = validateSubtitleLang(subtitleLang);
              if (validSubLang === 'all') {
                args.push('--write-subs', '--sub-langs', 'all,-live_chat', '--convert-subs', 'vtt', '--embed-subs', '--sleep-subtitles', '2');
              } else if (validSubLang) {
                args.push('--write-subs', '--write-auto-subs', '--sub-langs', validSubLang, '--convert-subs', 'vtt', '--embed-subs');
                if (validSubLang.includes(',')) {
                  args.push('--sleep-subtitles', '2');
                }
              }
            }

            args.push('--', url.trim());

            const isAudio = format === 'audio';
            let activeProc: ReturnType<typeof spawn> | null = null;

            const parseIsMusicMeta = (line: string): { isMusic: boolean; track: string; artist: string; durationSecs?: number } | null => {
              const marker = 'DOWNPLAY_META:';
              const idx = line.indexOf(marker);
              if (idx === -1) return null;
              const parts = line.slice(idx + marker.length).split('|');
              const catsPart = (parts[0] || '').trim();
              const isMeaningful = (v?: string) => {
                const s = (v || '').trim();
                return Boolean(s) && !/^na$/i.test(s) && !/^none$/i.test(s) && !/^null$/i.test(s);
              };
              const trackRaw = (parts[1] || '').trim();
              const artistRaw = (parts[2] || '').trim();
              const genreRaw = parts[3] || '';
              const channelRaw = (parts[4] || '').trim();
              const durVal = parseFloat((parts[5] || '').trim());
              const durationSecs = Number.isFinite(durVal) && durVal > 0 ? durVal : undefined;
              const titleRaw = parts.slice(6).join('|').trim();
              let isMusic = false;
              try {
                const cats = JSON.parse(catsPart);
                if (Array.isArray(cats) && cats.some((c) => typeof c === 'string' && c.trim().toLowerCase() === 'music')) {
                  isMusic = true;
                }
              } catch {}
              if (!isMusic && (isMeaningful(trackRaw) || isMeaningful(artistRaw) || isMeaningful(genreRaw))) {
                isMusic = true;
              }
              if (!isMusic && (channelRaw.endsWith(' - Topic') || channelRaw.toLowerCase().endsWith('vevo'))) {
                isMusic = true;
              }
              return {
                isMusic,
                track: isMeaningful(trackRaw) ? trackRaw : (isMeaningful(titleRaw) ? titleRaw : ''),
                artist: isMeaningful(artistRaw) ? artistRaw : (isMeaningful(channelRaw) ? channelRaw.replace(/\s*-\s*Topic$/, '').trim() : ''),
                durationSecs
              };
            };

            const runDownload = (runArgs: string[], allowCookieRetry: boolean) => {
              const proc = spawn(ytDlpPath, runArgs, {
                env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' }
              });
              activeProc = proc;
              let stderr = '';
              let savedPath = '';
            let printedPath = '';
              let streamPass = 0;
              let maxProgress = 0;
              let detectedIsMusic = false;
              let parsedTrackMeta: { isMusic: boolean; track: string; artist: string; durationSecs?: number } | null = null;

              proc.on('error', (err) => {
                sendEvent({
                  type: 'error',
                  error: `No se pudo iniciar yt-dlp: ${err.message}`
                });
                res.end();
              });

              proc.stdout.on('data', (d) => {
                const text = d.toString();
                const lines = text.split('\n');

                for (const line of lines) {
                  const trimmed = line.trim();
                  if (!trimmed) continue;

                  if (trimmed.startsWith('DOWNPLAY_FILEPATH:')) {
                    const fp = trimmed.slice('DOWNPLAY_FILEPATH:'.length).trim().replace(/^"|"$/g, '');
                    if (fp) printedPath = fp;
                    continue;
                  }

                  const parsedMusic = parseIsMusicMeta(trimmed);
                  if (parsedMusic !== null) {
                    parsedTrackMeta = parsedMusic;
                    detectedIsMusic = parsedMusic.isMusic;
                    continue;
                  }

                  if (trimmed.startsWith('[download] Destination:')) {
                    streamPass += 1;
                  }

                  if (
                    trimmed.startsWith('[Merger]') ||
                    trimmed.startsWith('[ExtractAudio]') ||
                    trimmed.startsWith('[EmbedThumbnail]') ||
                    trimmed.startsWith('[Metadata]') ||
                    trimmed.startsWith('[ModifyChapters]') ||
                    trimmed.startsWith('[SplitChapters]')
                  ) {
                    maxProgress = Math.max(maxProgress, 99);
                    sendEvent({
                      type: 'progress',
                      progress: maxProgress,
                      speed: '',
                      eta: '',
                      stage: 'merging'
                    });
                  }

                  const pipeIdx = trimmed.indexOf('DOWNPLAY_PROGRESS|');
                  if (pipeIdx !== -1) {
                    const parts = trimmed.slice(pipeIdx + 'DOWNPLAY_PROGRESS|'.length).split('|');
                    if (parts.length >= 6) {
                      const parseIntOpt = (s: string) => {
                        const n = parseInt(s.trim(), 10);
                        return Number.isFinite(n) && n > 0 ? n : undefined;
                      };
                      const parseFloatOpt = (s: string) => {
                        const n = parseFloat(s.trim());
                        return Number.isFinite(n) && n >= 0 ? n : undefined;
                      };
                      const downloadedBytes = parseIntOpt(parts[0]);
                      const totalBytes = parseIntOpt(parts[1]) ?? parseIntOpt(parts[2]);
                      const speedBytes = parseFloatOpt(parts[3]);
                      const etaSecs = parseIntOpt(parts[4]);
                      const pctRaw = parseFloat(parts[5].replace('%', '').trim());

                      let rawProgress = Number.isFinite(pctRaw) ? Math.min(pctRaw, 100) : 0;
                      if (rawProgress <= 0 && downloadedBytes && totalBytes) {
                        rawProgress = Math.min((downloadedBytes / totalBytes) * 100, 100);
                      }
                      const scaled = isAudio
                        ? rawProgress * 0.98
                        : streamPass <= 1
                          ? rawProgress * 0.9
                          : 90 + rawProgress * 0.09;
                      maxProgress = Math.max(maxProgress, Math.min(scaled, 99));

                      const speedStr = speedBytes
                        ? speedBytes >= 1048576
                          ? `${(speedBytes / 1048576).toFixed(2)} MiB/s`
                          : `${(speedBytes / 1024).toFixed(0)} KiB/s`
                        : 'Calculando...';
                      const etaStr = etaSecs !== undefined
                        ? `${String(Math.floor(etaSecs / 60)).padStart(2, '0')}:${String(etaSecs % 60).padStart(2, '0')}`
                        : '--:--';

                      sendEvent({
                        type: 'progress',
                        progress: maxProgress,
                        speed: speedStr,
                        eta: etaStr,
                        downloadedBytes,
                        totalBytes,
                        speedBytes,
                        stage: 'downloading'
                      });
                      continue;
                    }
                  }

                  const progressMatch = trimmed.match(/\[download\]\s+(\d+\.?\d*)%(?:.*?at\s+([^\s]+))?(?:.*?ETA\s+([^\s]+))?/);
                  if (progressMatch) {
                    sendEvent({
                      type: 'progress',
                      progress: parseFloat(progressMatch[1]),
                      speed: progressMatch[2] || 'Calculando...',
                      eta: progressMatch[3] || '--:--'
                    });
                  }

                  const destMatch = trimmed.match(/\[download\] Destination:\s+(.+)/) ||
                                    trimmed.match(/\[Merger\] Merging formats into "(.+)"/) ||
                                    trimmed.match(/\[ExtractAudio\] Destination:\s+(.+)/);
                  if (destMatch) {
                    savedPath = destMatch[1].trim();
                  }

                  const alreadyMatch = trimmed.match(/\[download\]\s+(.+)\s+has already been downloaded/);
                  if (alreadyMatch) {
                    savedPath = alreadyMatch[1].trim();
                  }
                }
              });

              proc.stderr.on('data', (d) => {
                const str = d.toString();
                if (!str.includes('WARNING:')) {
                  stderr += str;
                }
              });

              proc.on('close', async (code) => {
                if (code !== 0 && allowCookieRetry && !res.writableEnded && isCookieDbLockError(stderr)) {
                  runDownload(stripCookiesArgs(runArgs), false);
                  return;
                }
                if (code === 0) {
                  const resolvedFile = (printedPath && fs.existsSync(printedPath)) ? printedPath : savedPath;
                  const finalPath = resolvedFile || path.join(targetDir, 'descarga_completada');
                  savedPath = resolvedFile;
                  if (!isAudio && savedPath && fs.existsSync(savedPath)) {
                    const streams = probeEmbeddedSubtitleStreamsNode(ffmpegPath, savedPath);
                    if (streams.length > 0) {
                      const { subtitles } = discoverSidecarsNode(savedPath);
                      for (const sub of subtitles) {
                        try { fs.unlinkSync(sub.filePath); } catch {}
                      }
                    }
                  }
                  if (isAudio && savedPath && fs.existsSync(savedPath)) {
                    const stem = path.basename(savedPath, path.extname(savedPath)).replace(/_/g, ' ').trim();
                    const trackName = parsedTrackMeta?.track || stem;
                    const artistName = parsedTrackMeta?.artist || '';
                    if (trackName) {
                      const savedLrc = await saveAutoLyricsNode(savedPath, trackName, artistName, parsedTrackMeta?.durationSecs, ffmpegPath, lyricsCacheDir);
                      if (!savedLrc && ytDlpPath) {
                        const captionCookies = allowCookieRetry ? validCookiesBrowser : null;
                        const capTmpDir = path.join(os.tmpdir(), `downplay_ytcaps_${process.pid}_${Date.now()}`);
                        try { fs.mkdirSync(capTmpDir, { recursive: true }); } catch {}
                        await new Promise<void>((resolveCap) => {
                          const outTpl = path.join(capTmpDir, 'cap.%(ext)s');
                          const capArgs = [
                            '--skip-download', '--write-subs', '--write-auto-subs',
                            '--sub-langs', 'es,en', '--convert-subs', 'vtt',
                            '--no-warnings', '--no-playlist', '-o', outTpl,
                            ...(captionCookies ? ['--cookies-from-browser', captionCookies] : []),
                            '--', url.trim()
                          ];
                          const capProc = spawn(ytDlpPath, capArgs, { stdio: 'ignore' });
                          const timer = setTimeout(() => { try { capProc.kill(); } catch {} resolveCap(); }, 5000);
                          capProc.on('close', () => {
                            clearTimeout(timer);
                            try {
                              for (const fname of fs.readdirSync(capTmpDir)) {
                                if (!fname.toLowerCase().endsWith('.vtt')) continue;
                                const parsed = parseVttToLrcNode(fs.readFileSync(path.join(capTmpDir, fname), 'utf-8'));
                                if (parsed) {
                                  embedLyricsInAudioNode(ffmpegPath, savedPath, parsed);
                                  break;
                                }
                              }
                            } catch {}
                            try { fs.rmSync(capTmpDir, { recursive: true, force: true }); } catch {}
                            resolveCap();
                          });
                          capProc.on('error', () => { clearTimeout(timer); try { fs.rmSync(capTmpDir, { recursive: true, force: true }); } catch {} resolveCap(); });
                        });
                      }
                    }
                  }
                  sendEvent({
                    type: 'complete',
                    filePath: finalPath,
                    isMusic: isAudio || detectedIsMusic
                  });
                } else {
                  sendEvent({
                    type: 'error',
                    error: enrichYtDlpError(stderr) || `Error en yt-dlp (código ${code})`
                  });
                }
                res.end();
              });
            };

            res.on('close', () => {
              if (!res.writableEnded && activeProc) {
                try {
                  if (process.platform === 'win32' && activeProc.pid) {
                    spawn('taskkill', ['/F', '/T', '/PID', String(activeProc.pid)], { stdio: 'ignore' });
                  } else {
                    activeProc.kill('SIGKILL');
                  }
                } catch {}
              }
            });

            runDownload(args, Boolean(!validCookiesFile && validCookiesBrowser));
          } catch {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'JSON inválido' }));
          }
        });
      });
    }
  };
}