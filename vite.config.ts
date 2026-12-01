import { defineConfig, Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';
import { spawn } from 'child_process';
import path from 'path';
import fs from 'fs';
import os from 'os';

function getBinaryPaths() {
  const localBin = path.join(__dirname, 'bin');
  const parentDir = path.resolve(__dirname, '..');
  
  const localYtDlp = path.join(localBin, 'yt-dlp.exe');
  const venvYtDlp = path.join(parentDir, 'download-from-yt', '.venv', 'Scripts', 'yt-dlp.exe');
  const directYtDlp = path.join(parentDir, 'download-from-yt', 'yt-dlp.exe');
  const ytDlpPath = fs.existsSync(localYtDlp) 
    ? localYtDlp 
    : (fs.existsSync(venvYtDlp) ? venvYtDlp : (fs.existsSync(directYtDlp) ? directYtDlp : 'yt-dlp'));

  const localFfmpeg = path.join(localBin, 'ffmpeg.exe');
  const directFfmpeg = path.join(parentDir, 'download-from-yt', 'ffmpeg.exe');
  const ffmpegPath = fs.existsSync(localFfmpeg) 
    ? localFfmpeg 
    : (fs.existsSync(directFfmpeg) ? directFfmpeg : 'ffmpeg');

  return { ytDlpPath, ffmpegPath };
}

function ytDownloaderApiPlugin(): Plugin {
  return {
    name: 'yt-downloader-api',
    configureServer(server) {
      const { ytDlpPath, ffmpegPath } = getBinaryPaths();
      const defaultDownloads = path.join(os.homedir(), 'Downloads');

      // Middleware for /api/info
      server.middlewares.use('/api/info', (req, res) => {
        const urlObj = new URL(req.url || '', `http://${req.headers.host}`);
        const videoUrl = urlObj.searchParams.get('url');
        const noPlaylist = urlObj.searchParams.get('noPlaylist') === 'true';

        if (!videoUrl) {
          res.statusCode = 400;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'URL es requerida' }));
          return;
        }

        console.log(`[YT-INFO] Analizando URL: ${videoUrl} (noPlaylist=${noPlaylist})`);
        const args = [
          '--dump-single-json',
          '--no-warnings',
          noPlaylist ? '--no-playlist' : '--flat-playlist',
          videoUrl
        ];
        const proc = spawn(ytDlpPath, args, {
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
                  .filter((e: any) => Boolean(e.url));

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

              res.end(JSON.stringify({
                id: data.id,
                title: data.title,
                thumbnail: data.thumbnail,
                duration: data.duration,
                uploader: data.uploader || 'YouTube',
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
            } catch (err: any) {
              res.statusCode = 500;
              res.end(JSON.stringify({ error: 'Error procesando metadatos del video' }));
            }
          } else {
            res.statusCode = 500;
            res.end(JSON.stringify({ error: stderr || 'yt-dlp no pudo procesar el enlace' }));
          }
        });
      });

      // Middleware for /api/default-dir
      server.middlewares.use('/api/default-dir', (_req, res) => {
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

        let body = '';
        req.on('data', (chunk) => (body += chunk));
        req.on('end', () => {
          try {
            const parsed = body ? JSON.parse(body) : {};
            let targetPath = typeof parsed.path === 'string' ? parsed.path.trim() : '';
            if (!targetPath || ((targetPath === 'Descargas' || targetPath === 'Downloads') && !fs.existsSync(targetPath))) {
              targetPath = defaultDownloads;
            }

            if (!fs.existsSync(targetPath)) {
              res.statusCode = 404;
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ error: 'Ruta no encontrada' }));
              return;
            }

            const isFile = fs.statSync(targetPath).isFile();
            const normalized = path.normalize(targetPath);
            let child;
            if (process.platform === 'win32') {
              const args = isFile ? [`/select,"${normalized}"`] : [`"${normalized}"`];
              child = spawn('explorer.exe', args, {
                detached: true,
                stdio: 'ignore',
                windowsVerbatimArguments: true
              });
            } else if (process.platform === 'darwin') {
              const args = isFile ? ['-R', normalized] : [normalized];
              child = spawn('open', args, { detached: true, stdio: 'ignore' });
            } else {
              const dir = isFile ? path.dirname(normalized) : normalized;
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

        let body = '';
        req.on('data', (chunk) => (body += chunk));
        req.on('end', () => {
          let title = 'Seleccionar carpeta de descargas';
          try {
            const parsed = body ? JSON.parse(body) : {};
            if (typeof parsed.title === 'string' && parsed.title.trim()) {
              title = parsed.title.trim();
            }
          } catch {
            // ignore malformed JSON
          }

          let responded = false;
          const finish = (selectedPath: string | null) => {
            if (responded) return;
            responded = true;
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
            const safeTitle = title.replace(/"/g, '\\"');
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

      // Middleware for /api/stream (Local video/audio range streaming)
      server.middlewares.use('/api/stream', (req, res) => {
        try {
          const urlObj = new URL(req.url || '', `http://${req.headers.host}`);
          let filePath = urlObj.searchParams.get('path');
          if (!filePath) {
            res.statusCode = 400;
            res.end('Missing file path');
            return;
          }

          filePath = decodeURIComponent(filePath);
          if (!fs.existsSync(filePath)) {
            res.statusCode = 404;
            res.end('File not found');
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
          const ext = path.extname(filePath).toLowerCase();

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
            '.webp': 'image/webp'
          };
          const contentType = mimeMap[ext] || 'application/octet-stream';

          if (req.method === 'HEAD') {
            res.writeHead(200, {
              'Content-Length': fileSize,
              'Content-Type': contentType,
              'Accept-Ranges': 'bytes',
              'Cache-Control': 'public, max-age=3600',
              'Access-Control-Allow-Origin': '*'
            });
            res.end();
            return;
          }

          const MAX_CHUNK_SIZE = 4 * 1024 * 1024; // 4 MB cap per range request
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
              start = Math.max(0, fileSize - suffix);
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
              'Cache-Control': 'public, max-age=3600',
              'Access-Control-Allow-Origin': '*'
            });
            fileStream.pipe(res);
          } else {
            const fileStream = fs.createReadStream(filePath);
            attachCleanup(fileStream);

            res.writeHead(200, {
              'Content-Length': fileSize,
              'Content-Type': contentType,
              'Accept-Ranges': 'bytes',
              'Cache-Control': 'public, max-age=3600',
              'Access-Control-Allow-Origin': '*'
            });
            fileStream.pipe(res);
          }
        } catch (err: any) {
          res.statusCode = 500;
          res.end(err.message || 'Stream error');
        }
      });

      // Middleware for /api/library (Scan local folder for video/audio)
      server.middlewares.use('/api/library', (req, res) => {
        try {
          const urlObj = new URL(req.url || '', `http://${req.headers.host}`);
          let dirPath = urlObj.searchParams.get('dir') || defaultDownloads;
          dirPath = decodeURIComponent(dirPath);

          if (!fs.existsSync(dirPath)) {
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify([]));
            return;
          }

          const videoExts = ['.mp4', '.mkv', '.webm', '.avi', '.mov'];
          const audioExts = ['.mp3', '.m4a', '.wav', '.flac', '.aac', '.ogg'];
          const items: any[] = [];

          const scanDir = (currentDir: string, recurseSubdirs: boolean) => {
            const entries = fs.readdirSync(currentDir, { withFileTypes: true });
            for (const entry of entries) {
              const fullPath = path.join(currentDir, entry.name);
              if (entry.isDirectory() && recurseSubdirs) {
                scanDir(fullPath, false);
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

                  items.push({
                    id: `local_${stat.ino || Math.random().toString(36).substr(2, 9)}_${stat.mtimeMs}_${items.length}`,
                    title: cleanTitle,
                    fileName: entry.name,
                    filePath: fullPath,
                    thumbnail: thumbUrl,
                    format: isVideo ? 'video' : 'audio',
                    quality: isVideo ? ext.replace('.', '').toUpperCase() : 'Audio',
                    ext: ext.replace('.', '').toUpperCase(),
                    sizeBytes: stat.size,
                    createdAt: stat.mtimeMs
                  });
                }
              }
            }
          };

          scanDir(dirPath, true);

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

        let body = '';
        req.on('data', (chunk) => (body += chunk));
        req.on('end', () => {
          try {
            const { 
              url, 
              format = 'video', 
              quality = 'best', 
              codec = 'H264', 
              outputDir,
              speedLimit,
              embedMetadata
            } = JSON.parse(body);

            const targetDir = outputDir && outputDir.trim() && outputDir !== 'Descargas'
              ? outputDir.trim()
              : defaultDownloads;
            fs.mkdirSync(targetDir, { recursive: true });
            const outputTemplate = path.join(targetDir, '%(title)s.%(ext)s');

            console.log(`[YT-DOWNLOAD] Solicitud: ${url}`);
            console.log(`[YT-DOWNLOAD] Formato: ${format}, Calidad: ${quality}, Códec: ${codec}, Destino: ${targetDir}, Límite: ${speedLimit || 'unlimited'}`);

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

            const args = [
              '--no-warnings',
              '--newline',
              '--progress',
              '--progress-delta', '0.25',
              '--progress-template', progressTemplate,
              '--no-playlist',
              '--windows-filenames',
              '--trim-filenames', '150',
              '--output', outputTemplate
            ];

            if (ffmpegPath !== 'ffmpeg') {
              args.push('--ffmpeg-location', ffmpegPath);
            }

            // Apply speed limit
            if (speedLimit && speedLimit !== 'unlimited') {
              let limitArg = speedLimit.trim();
              if (/^\d+(?:\.\d+)?mb$/i.test(limitArg)) {
                limitArg = limitArg.slice(0, -2).trim() + 'M';
              } else if (/^\d+(?:\.\d+)?kb$/i.test(limitArg)) {
                limitArg = limitArg.slice(0, -2).trim() + 'K';
              }
              args.push('--limit-rate', limitArg);
            }

            // Embed metadata
            if (embedMetadata) {
              args.push('--embed-metadata', '--embed-thumbnail');
            }

            if (format === 'audio') {
              args.push('-x', '--audio-format', 'mp3', '--audio-quality', '0');
            } else {
              let formatFilter = 'bestvideo+bestaudio/best';
              if (quality === 'best') {
                if (codec === 'H264') {
                  formatFilter = 'bestvideo[vcodec^=avc1]+bestaudio/bestvideo+bestaudio/best';
                } else if (codec === 'VP9') {
                  formatFilter = 'bestvideo[vcodec^=vp9]+bestaudio/bestvideo+bestaudio/best';
                } else if (codec === 'AV1') {
                  formatFilter = 'bestvideo[vcodec^=av01]+bestaudio/bestvideo+bestaudio/best';
                } else {
                  formatFilter = 'bestvideo+bestaudio/best';
                }
              } else {
                const h = parseInt(quality, 10) || 720;
                if (codec === 'H264') {
                  formatFilter = `bestvideo[vcodec^=avc1][height=${h}]+bestaudio/bestvideo[height=${h}]+bestaudio/bestvideo[vcodec^=avc1][height<=${h}]+bestaudio/bestvideo[height<=${h}]+bestaudio/best[height<=${h}]/best`;
                } else if (codec === 'VP9') {
                  formatFilter = `bestvideo[vcodec^=vp9][height=${h}]+bestaudio/bestvideo[height=${h}]+bestaudio/bestvideo[vcodec^=vp9][height<=${h}]+bestaudio/bestvideo[height<=${h}]+bestaudio/best[height<=${h}]/best`;
                } else if (codec === 'AV1') {
                  formatFilter = `bestvideo[vcodec^=av01][height=${h}]+bestaudio/bestvideo[height=${h}]+bestaudio/bestvideo[vcodec^=av01][height<=${h}]+bestaudio/bestvideo[height<=${h}]+bestaudio/best[height<=${h}]/best`;
                } else {
                  formatFilter = `bestvideo[height=${h}]+bestaudio/bestvideo[height<=${h}]+bestaudio/best[height<=${h}]/best`;
                }
              }

              args.push('-f', formatFilter, '--merge-output-format', 'mp4');
            }

            args.push(url);

            const proc = spawn(ytDlpPath, args, {
              env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' }
            });
            let stderr = '';
            let savedPath = '';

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
                const cleanLine = line.trim();
                if (cleanLine.startsWith('DOWNPLAY_PROGRESS|')) {
                  const parts = cleanLine.slice('DOWNPLAY_PROGRESS|'.length).split('|');
                  if (parts.length >= 6) {
                    const parseNum = (v: string) => {
                      const t = v.trim();
                      if (!t || /^na$/i.test(t) || /^none$/i.test(t)) return undefined;
                      const n = Number(t);
                      return Number.isFinite(n) && n >= 0 ? n : undefined;
                    };
                    const downloadedBytes = parseNum(parts[0]);
                    const totalBytes = parseNum(parts[1]) ?? parseNum(parts[2]);
                    const rawSpeed = parseNum(parts[3]);
                    const speedBytes = rawSpeed && rawSpeed > 0 ? rawSpeed : undefined;
                    const progress =
                      downloadedBytes !== undefined && totalBytes && totalBytes > 0
                        ? Math.min(100, Math.max(0, (downloadedBytes / totalBytes) * 100))
                        : Math.min(100, Math.max(0, parseFloat(parts[5].replace('%', '').trim()) || 0));

                    sendEvent({
                      type: 'progress',
                      progress,
                      speed: '',
                      eta: '',
                      downloadedBytes,
                      totalBytes,
                      speedBytes
                    });
                  }
                  continue;
                }

                // Fallback regex: [download]  45.2% of 25.00MiB at 3.12MiB/s ETA 00:04
                const progressMatch = cleanLine.match(/\[download\]\s+([\d.]+)%\s+of\s+~?([\d.]+\w+)\s+at\s+([\d.]+\w+\/s)\s+ETA\s+([\d:]+)/);
                if (progressMatch) {
                  const percent = parseFloat(progressMatch[1]);
                  const speed = progressMatch[3];
                  const eta = progressMatch[4];
                  sendEvent({ type: 'progress', progress: percent, speed, eta });
                }

                // Parse destination file
                const destMatch = line.match(/\[download\] Destination: (.+)/) || 
                                  line.match(/\[Merger\] Merging formats into "(.+)"/) ||
                                  line.match(/\[ExtractAudio\] Destination: (.+)/);
                if (destMatch) {
                  savedPath = destMatch[1];
                  sendEvent({ type: 'status', message: 'Finalizando archivo...' });
                }
              }
            });

            proc.stderr.on('data', (d) => {
              const str = d.toString();
              // Only record non-warning errors
              if (!str.includes('WARNING:')) {
                stderr += str;
              }
            });

            proc.on('close', (code) => {
              if (code === 0) {
                console.log(`[YT-DOWNLOAD] Éxito: ${savedPath || targetDir}`);
                sendEvent({
                  type: 'complete',
                  filePath: savedPath || path.join(targetDir, 'descarga_completada')
                });
              } else {
                console.error(`[YT-DOWNLOAD] Fallo (código ${code}): ${stderr}`);
                sendEvent({
                  type: 'error',
                  error: stderr.trim() || `Error en yt-dlp (código ${code})`
                });
              }
              res.end();
            });

            res.on('close', () => {
              if (!res.writableEnded) {
                try {
                  proc.kill();
                } catch (e) {}
              }
            });

          } catch (e: any) {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'JSON inválido' }));
          }
        });
      });
    }
  };
}

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [
    react(),
    ytDownloaderApiPlugin()
  ],
  css: {
    postcss: {
      plugins: [
        tailwindcss(),
        autoprefixer(),
      ],
    },
  },
  base: './',
  server: {
    port: 5173,
    strictPort: true,
    watch: {
      ignored: ['**/bin/**', '**/electron/dist/**', '**/.venv/**', '**/release/**', '**/src-tauri/**']
    }
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true
  }
});
