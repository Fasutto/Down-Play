# Plan de Implementación: Cambio de Video a Modo Audio / Letras Sincronizadas (estilo Spotify)

> **Versión base del proyecto:** Down-Play `v1.12.2`  
> **Estado:** Propuesta técnica lista para ejecución  
> **Objetivo:** Permitir alternar en tiempo real y sin cortes de audio (`0 ms` de interrupción) entre **Video** y **Audio / Letras sincronizadas** al reproducir archivos de video locales (`.mp4`, `.mkv`, `.webm`, `.mov`, `.avi`), reutilizando la infraestructura de letras ya existente en la aplicación.

---

## 1. Diagnóstico del Estado Actual

Al auditar la base de código actual (`v1.12.2`), **~85% del motor de letras estilo Spotify ya está implementado y probado para pistas de audio**:

| Capacidad | Estado actual | Ubicación |
| :--- | :--- | :--- |
| Parseo LRC y búsqueda binaria de línea activa | Implementado y probado | `src/features/player/domain/lrcParser.ts`, `tests/lrcParser.test.ts` |
| Consulta automática a LRCLIB + búsqueda manual + fallback VTT | Implementado | `src-tauri/src/application/lyrics.rs` |
| Escenario de letras estilo Spotify (paleta dinámica, auto-scroll, click-to-seek, traducción dual/completa, import `.lrc`, desfase `±0.5s`) | Implementado | `src/features/player/ui/LyricsStage.tsx` |
| Persistencia de desfase por archivo (`±0.5s`) | Implementado y probado | `src/infrastructure/storage/lyricsOffset.ts`, `tests/lyricsOffset.test.ts` |
| Elemento `<video>` único y persistente (`sharedVideoRef`) para transiciones sin cortes | Implementado | `src/app/App.tsx`, `src/features/player/ui/MediaModal.tsx`, `src/features/player/ui/CustomVideoPlayer.tsx` |

### Bloqueos actuales que impiden usar Modo Audio / Letras en videos

1. **Hook de letras bloqueado por formato:**  
   `src/features/player/hooks/useSyncedLyrics.ts` (línea 74) retorna inmediatamente con `missing = true` si `format !== 'audio'`.
2. **Controles de UI restringidos a audio:**
   - `src/features/player/ui/CustomVideoPlayer.tsx` (líneas 131, 1373, 1399, 1681): fuerza `showAudioLyrics = false` y oculta el botón `Mic2` y `<LyricsStage>` cuando `!isAudio`.
   - `src/features/player/ui/AudioPlayerBar.tsx` (línea 564): oculta el botón `Mic2` si `task.format !== 'audio'`.
   - `src/app/App.tsx` (líneas 142, 150, 1186): cierra y deshabilita `lyricsActive` si `playbackSession.task.format !== 'audio'`.
3. **Riesgo crítico en Backend Rust (`embed_lyrics_in_audio`):**  
   - En `src-tauri/src/application/lyrics.rs` (líneas 592, 735 y 1091), tanto `save_auto_lyrics_for_file` como `save_manual_lyrics_for_file` invocan `embed_lyrics_in_audio()`, que ejecuta `ffmpeg -i <archivo> -map 0 -c copy` **sin verificar si la extensión es de audio**.
   - Si se invocara sobre un video `.mp4` de 500 MB mientras `<video>` lo está reproduciendo en WebView2:
     - Duplicaría cientos de MB en disco en un archivo temporal.
     - Fallaría al renombrar el archivo en Windows por bloqueo activo del handle de lectura (`sharing violation`).
   - Además, `find_sidecar_media` en `src-tauri/src/delivery/tauri.rs` (línea 575) solo consulta la caché `app_cache_dir/lyrics` cuando `is_audio` es verdadero, ignorando letras cacheadas previamente para un video.

---

## 2. Experiencia de Usuario (UX) Objetivo

### 2.1 Modelo de Modos para Archivos de Video

Para un archivo con `format === 'video'` y `filePath` válido, el reproductor soportará **dos modos de visualización** sin desmontar ni recargar el elemento `<video>`:

1. **Modo Video (por defecto):**
   - Muestra el stream `<video>` normalmente (`w-full h-full object-contain`).
   - Mantiene activos los subtítulos (`SubtitleOverlay` / botón `CC`), menú de calidad/velocidad, Picture-in-Picture y pantalla completa.
2. **Modo Audio / Letras (estilo Spotify):**
   - Oculta visualmente el `<video>` con la misma técnica que ya usa el reproductor para archivos de audio (`w-px h-px opacity-0 pointer-events-none absolute`), garantizando **0 ms de corte de audio**.
   - Oculta temporalmente `SubtitleOverlay` (sin borrar la preferencia de subtítulos del usuario, para restaurarla intacta al volver a Video).
   - Renderiza `<LyricsStage embedded />` sobre la superficie del reproductor, mostrando:
     - Fondo degradado extraído de la miniatura del video.
     - Letra sincronizada línea por línea con click-to-seek.
     - Controles de ajuste de desfase (`-0.5 s` / `+0.5 s` / reset) — **esencial en videoclips con intros largas sin música**.
     - Búsqueda manual en LRCLIB, importación de `.lrc` y traducción original/dual/traducida.
   - Permite alternar dentro del modo Audio entre **Letras** (`LyricsStage`) y **Carátula limpia** (opcional si el usuario cierra/desactiva letras sin volver al video, o directamente volver a **Video** con un clic).

### 2.2 Puntos de Entrada en la Interfaz

1. **Reproductor maximizado (`CustomVideoPlayer.tsx`):**
   - **Control principal (pill / switch estilo Spotify):** Botón segmentado compacto en la barra de controles o cabecera del reproductor:
     - En Modo Video: muestra botón **"Audio"** (ícono `Music` / `Mic2`) para cambiar a Modo Audio + Letras con un clic.
     - En Modo Audio/Letras: muestra botón **"Video"** (ícono `Film`) claramente visible para regresar al video instantáneamente.
   - **Botón `Mic2` (Letras):** Visible tanto para `audio` como para `video` (con `filePath`). En un video:
     - Si está en Modo Video y el usuario pulsa `Mic2`, cambia automáticamente a Modo Audio con Letras abiertas.
     - Si ya está en Modo Audio con Letras y pulsa `Mic2`, vuelve a Modo Video (o a carátula si está en modo audio explícito; ver sección de decisiones).
2. **Barra minimizada (`AudioPlayerBar.tsx` + `App.tsx`):**
   - Cuando el usuario minimiza un video a la barra inferior (`viewMode === 'bar'`), el botón `Mic2` queda habilitado.
   - Al pulsarlo, abre `<LyricsStage />` ocupando el área principal de la app mientras el video sigue reproduciendo su audio en segundo plano.
   - Al pulsar **Maximizar** desde la barra:
     - Si las letras estaban abiertas, abre el modal en Modo Audio/Letras (con el botón **Video** a un clic).
     - Si las letras estaban cerradas, abre el modal en Modo Video normal.

### 2.3 Diagrama de Estados de Visualización (Video)

```mermaid
stateDiagram-v2
    [*] --> ModalVideo: Abrir video local
    ModalVideo --> ModalAudioLyrics: Clic "Cambiar a Audio / Letras" o tecla L
    ModalAudioLyrics --> ModalVideo: Clic "Volver a Video" o tecla L / V
    ModalVideo --> BarMinimized: Minimizar / cerrar reproduciendo
    ModalAudioLyrics --> BarLyrics: Minimizar con letras activas
    BarMinimized --> BarLyrics: Clic Mic2 en AudioPlayerBar
    BarLyrics --> BarMinimized: Cerrar LyricsStage / clic Mic2
    BarMinimized --> ModalVideo: Maximizar
    BarLyrics --> ModalAudioLyrics: Maximizar
    ModalVideo --> PiPActive: Activar PiP
    ModalAudioLyrics --> ModalVideo: Activar PiP (sale de letras y muestra video en PiP)
    PiPActive --> ModalAudioLyrics: Clic "Modo Audio / Letras" (sale de PiP)
```

---

## 3. Arquitectura y Flujo de Datos (Cero Re-mux en Videos)

```mermaid
sequenceDiagram
    participant UI as CustomVideoPlayer / LyricsStage
    participant Hook as useSyncedLyrics
    participant IPC as Tauri Command (tauri.rs)
    participant Core as lyrics.rs
    participant Cache as app_cache_dir/lyrics

    UI->>Hook: Activa Modo Audio/Letras (enabled=true, format='video')
    Hook->>IPC: find_sidecar_media(videoPath)
    IPC->>Core: discover_sidecars() + read_cached_lrc_path()
    alt Existe .lrc sidecar o caché
        Core-->>IPC: Ruta .lrc
        IPC-->>Hook: lrcUrl (local-media://)
    else No existe aún
        Hook->>IPC: fetch_lyrics_for_file(videoPath, title, channel, duration)
        IPC->>Core: save_auto_lyrics_for_file(..., ffmpeg=None para video)
        Core->>Core: 1) LRCLIB get/search (limpieza de título)
        Core->>Core: 2) Fallback: .vtt sidecar o subtítulo extraído -> LRC
        Core->>Cache: Escribe <hash>.lrc (NO modifica el .mp4)
        Cache-->>IPC: Ruta cacheada
        IPC-->>Hook: lrcUrl (local-media://)
    end
    Hook->>UI: Líneas sincronizadas + offset guardado por archivo
```

### Principios de Diseño Obligatorios
- **Nunca tocar el contenedor de video:** Para extensiones de video (`mp4`, `mkv`, `webm`, `avi`, `mov`), las letras se leen y guardan exclusivamente en `app_cache_dir/lyrics/<hash>.lrc` (o actualizan un `.lrc` sidecar únicamente si el usuario ya tenía uno al lado del video). Jamás se ejecuta `embed_lyrics_in_audio` sobre un video.
- **Descarga bajo demanda (no automática en lote):** No se busca letra automáticamente al descargar videos ni se marca a los videos con el badge *"Sin letra"* en `LibraryView`, ya que muchos videos no son música (tutoriales, podcasts, clips, películas). La búsqueda ocurre solo cuando el usuario abre el Modo Audio/Letras.
- **Un único `<video>` en el DOM:** Al cambiar entre Video y Audio/Letras, el elemento `<video ref={bindVideoRef}>` nunca cambia de `key` ni se desmonta; solo cambia su `className`.

---

## 4. Plan de Implementación Detallado por Fases

### Fase 1 — Backend Rust (Caché segura para videos y protección de FFmpeg)

#### 1.1 `src-tauri/src/application/lyrics.rs`
- **Proteger `embed_lyrics_in_audio()` (línea 1091):**
  - Validar al inicio de la función que la extensión de `audio_path` sea estrictamente de audio (`crate::infrastructure::media_protocol::is_audio_ext(&ext_lower)`).
  - Si no es extensión de audio (por ejemplo `mp4`, `mkv`, `webm`, `mov`, `avi`), retornar `false` de inmediato sin crear archivos temporales ni invocar `ffmpeg`.
- **Fallback inteligente de subtítulos extraídos para videos (`save_auto_lyrics_for_file`):**
  - Orden de resolución cuando se llama sobre un video:
    1. Sidecar `.lrc` existente junto al archivo.
    2. Caché `<hash>.lrc` en `lyrics_cache_dir`.
    3. Consulta a LRCLIB (`fetch_lrclib_synced_lyrics`) limpiando ruido típico de videoclips (`(Official Music Video)`, `[4K]`, `(M/V)`, `(Video Oficial)`, `(Letra)`, etc.).
    4. Fallback local: `find_and_convert_sibling_vtt(media_path)` si existe un `.vtt` hermano (y opcionalmente revisar caché de subtítulos extraídos `app_cache_dir/subs` si el video tenía pistas de subtítulos incrustadas).
- **Ampliar regex `clean_track_query()` (línea 257):**
  - Añadir patrones comunes en videoclips de YouTube en español/inglés que hoy no se limpian: `video\s*oficial`, `letra\s*oficial`, `visualizer`, `official\s*visualizer`, `video\s*clip`, `videoclip`, `remastered`, `full\s*hd`, `1080p`, `60fps`.
- **Garantizar `save_manual_lyrics_for_file()` para videos:**
  - Al estar protegido `embed_lyrics_in_audio()`, cuando el usuario busque manualmente una letra en LRCLIB o importe un `.lrc` para un video, se persistirá de inmediato en `lyrics_cache_dir` (o sidecar `.lrc` si existía) sin bloquear ni re-muxear el archivo `.mp4`.

#### 1.2 `src-tauri/src/delivery/tauri.rs`
- **Actualizar `find_sidecar_media()` (línea 575):**
  - Cambiar `if lrc_path_opt.is_none() && is_audio` para separar la lectura de caché de la extracción embebida:
    - Para **audio y video** (`is_audio || is_video`): revisar siempre `lyrics::read_cached_lrc_path(&lyrics_cache, &canonical)` si `lrc_path_opt.is_none()`.
    - Solo si sigue siendo `None` **y** `is_audio`: ejecutar `lyrics::read_embedded_audio_lyrics(Some(&ffmpeg), &canonical_clone)`.
- **Optimizar `fetch_lyrics_for_file()` (línea 809):**
  - Calcular `let is_audio = media_protocol::is_audio_ext(&ext_lower);`.
  - Si `!is_audio`, pasar `None` en lugar de `ffmpeg.as_deref()` a `save_auto_lyrics_for_file` (doble defensa junto con el guard de `embed_lyrics_in_audio`) y evitar extraer `embedded_meta.lyrics` de audio cuando el contenedor es video, conservando solo `title`/`artist` si están en metadatos del contenedor y faltan en los parámetros.
- **Revisar `scan_library_folder()` (línea 267):**
  - Mantener `has_lyrics: None` para archivos de video para **no** contaminar el contador de *"Descargar letras faltantes"* ni mostrar badges *"Sin letra"* en videos que no son música.

#### 1.3 `src-tauri/src/bin/server.rs` (Modo servidor web opcional)
- Verificar en `/api/sidecars` y `/api/lyrics` que los archivos de video puedan resolver `.lrc` sidecar o buscar en LRCLIB y cachear sin restricciones de extensión.

---

### Fase 2 — Dominio Frontend y Hook de Letras

#### 2.1 Nuevo módulo de dominio puro: `src/features/player/domain/videoAudioMode.ts`
Crear un módulo sin dependencias de React (100% testeable con `node --test`) que centralice las reglas de negocio:
- `export type VideoPresentationMode = 'video' | 'audio-lyrics';` (o `'video' | 'audio-cover' | 'audio-lyrics'`, según preferencia final).
- `canUseAudioLyricsMode(task: { format?: string; filePath?: string } | null | undefined): boolean`  
  Retorna `true` para cualquier archivo local (`Boolean(task?.filePath)`) con `format === 'audio'` o `format === 'video'`.
- `resolveInitialPresentationMode(params: { isAudio: boolean; initialShowLyrics: boolean; isPipActive: boolean }): { showLyrics: boolean; hideVideoSurface: boolean }`
- `shouldRenderVideoSubtitles(params: { isAudio: boolean; isAudioLyricsMode: boolean; selectedSubLang: string; cuesCount: number }): boolean`  
  Retorna `false` cuando `isAudioLyricsMode` está activo para que `SubtitleOverlay` no se superponga sobre `LyricsStage`.
- `nextModeOnTrackChange(params: { prevFormat: string; nextFormat: string; wasShowingLyrics: boolean; keepModeAcrossVideos?: boolean }): boolean`  
  Define qué ocurre al pasar a la siguiente pista en una playlist mixta (por ejemplo: si estaba escuchando en modo letras y la siguiente pista es audio → mantiene letras; si es otro video musical → mantiene modo letras o resetea a video de forma predecible y testeada).

#### 2.2 Actualizar `src/features/player/hooks/useSyncedLyrics.ts`
- **Línea 74:** Cambiar la condición:
  ```ts
  // Antes:
  if (!filePath || format !== 'audio') {
  // Después:
  if (!filePath || (format !== 'audio' && format !== 'video')) {
  ```
- **Manejo de `duration` para videos:** Confirmar que si `videoRef.current?.duration` es finito y `> 0`, se envíe a `PlatformService.fetchLyricsForFile`, ya que la duración real ayuda a LRCLIB a descartar versiones incorrectas (ej. live vs estudio).
- **Caché en memoria:** `lyricsCache` ya está indexado por `filePath`, por lo que alternar **Video → Audio/Letras → Video → Audio/Letras** es instantáneo sin repetir peticiones HTTP ni IPC.

---

### Fase 3 — Reproductor Maximizado (`CustomVideoPlayer.tsx` + `MediaModal.tsx`)

#### 3.1 `src/features/player/ui/CustomVideoPlayer.tsx`
1. **Estado unificado de letras / modo audio:**
   - Renombrar conceptualmente `showAudioLyrics` a `showLyricsMode` (o mantener el nombre internamente pero habilitarlo para `filePath` sin exigir `isAudio`).
   - En `useLayoutEffect` (líneas 130–137):
     - Eliminar el reset forzado `if (!isAudio) setShowAudioLyrics(false);`.
     - Respetar `initialShowLyrics && !document.pictureInPictureElement` al maximizar desde la barra minimizada tanto para audio como para video.
   - Resetear o preservar estado al cambiar `filePath` siguiendo `nextModeOnTrackChange()`.
2. **Superficie `<video>` sin desmontaje (línea 1355):**
   - Calcular `const hideVideoSurface = isAudio || showLyricsMode;`.
   - Aplicar al `<video>`:
     ```tsx
     className={
       hideVideoSurface
         ? 'w-px h-px opacity-0 pointer-events-none absolute'
         : 'w-full h-full object-contain pointer-events-none'
     }
     ```
   - Esto garantiza **reproducción continua con 0 ms de salto** al alternar Video ↔ Audio/Letras.
3. **Subtítulos (`SubtitleOverlay`, línea 1360):**
   - Condicionar el render con `!hideVideoSurface && selectedSubLang && subCues.length > 0`.
   - El estado `selectedSubLang` permanece intacto: al volver a Modo Video, los subtítulos reaparecen exactamente como estaban.
4. **Render de `<LyricsStage embedded />` (línea 1399):**
   - Cambiar `{isAudio && !hasError && showAudioLyrics && (` por:
     ```tsx
     {filePath && !hasError && showLyricsMode && (
       <Suspense fallback={null}>
         <LyricsStage
           embedded
           track={{
             filePath,
             title: title || '',
             format: isAudio ? 'audio' : 'video',
             thumbnail: poster,
             channel
           }}
           videoRef={videoRef}
           onToggleFullscreen={toggleFullscreen}
         />
       </Suspense>
     )}
     ```
   - Asegurar que cuando `showLyricsMode` está activo, la capa de clic sobre el video (`z-10`) no bloquee los botones interactivos de `LyricsStage` (clics en versos, búsqueda manual, offset, traducción), igual que ya funciona hoy para audio.
5. **Control visual estilo Spotify en la barra de controles (líneas 1680–1705):**
   - **Para videos (`!isAudio && filePath`):** Mostrar un botón/pill claro y estilizado tipo Spotify:
     - Cuando está en **Video**: ícono `Mic2` (o `Music`) + etiqueta compacta (ej. *"Audio / Letra"* o pill compacta `Video | Audio`) que activa `showLyricsMode = true`.
     - Cuando está en **Audio / Letras**: botón activo resaltado con ícono `Film` + etiqueta *"Video"* (o pill `Video | Audio` con estado activo en Audio) que devuelve inmediatamente al video (`showLyricsMode = false`).
   - **Para audio (`isAudio && filePath`):** Conservar el botón `Mic2` exacto actual sin regresiones.
   - **Botón `CC` (Subtítulos):** Ocultarlo o mostrarlo atenuado mientras `showLyricsMode` esté activo en un video para evitar confusión entre subtítulos del video y letras sincronizadas.
6. **Interacción con Picture-in-Picture (`togglePictureInPicture`, línea 685):**
   - Si el usuario está en **Modo Audio/Letras** de un **video** y pulsa PiP:
     - Cerrar `showLyricsMode` (`setShowLyricsMode(false)`) antes de llamar a `video.requestPictureInPicture()`, para que la ventana PiP muestre el video real y al volver no quede una vista inconsistente.
   - Si el usuario está en **PiP** y pulsa el botón de **Modo Audio/Letras**:
     - Salir de PiP (`document.exitPictureInPicture()`) y activar `showLyricsMode = true` (mismo comportamiento limpio que ya tiene audio).
7. **Atajos de teclado (`onKeyDown` en `CustomVideoPlayer.tsx`):**
   - Agregar tecla `L` (sin modificadores y fuera de inputs editables) para alternar `showLyricsMode` en cualquier archivo local (`audio` o `video`).
   - Cuando `!isAudio && showLyricsMode`, desactivar temporalmente `C` (toggle subtítulos) para evitar acciones invisibles mientras las letras están en pantalla.
8. **Callback opcional hacia `MediaModal` / `App`:**
   - Agregar prop opcional `onLyricsModeChange?: (active: boolean) => void` para que al minimizar a la barra desde un video en Modo Audio/Letras, `App.tsx` sepa sincronizar `lyricsOpen` si se desea continuidad al minimizar.

#### 3.2 `src/features/player/ui/MediaModal.tsx`
- Conectar el estado/callback `onLyricsModeChange` si se decide sincronizar con `App.tsx`.
- **Opcional (mejora UX en el Header del modal, líneas 196–215):** Mostrar un badge discreto o switch pill `Video | Audio` en el encabezado del modal junto al título cuando `task.format === 'video' && task.filePath`, de modo que el usuario pueda cambiar entre Video y Audio/Letras incluso cuando la barra inferior de controles del reproductor esté auto-ocultada durante la reproducción.

---

### Fase 4 — Barra Minimizada y Orquestación Global (`App.tsx` + `AudioPlayerBar.tsx`)

#### 4.1 `src/app/App.tsx`
- **Habilitar `lyricsActive` para videos locales (líneas 139–142):**
  ```ts
  const lyricsActive =
    lyricsOpen &&
    Boolean(playbackSession?.task.filePath) &&
    playbackSession?.viewMode === 'bar';
  ```
- **Actualizar el `useEffect` de cierre automático (línea 150):**
  ```ts
  useEffect(() => {
    if (!playbackSession || !playbackSession.task.filePath) closeLyrics();
  }, [playbackSession, closeLyrics]);
  ```
- **Actualizar `handlePlayMedia` (línea 1186):**
  - Permitir `if (openLyrics && task.filePath)` (no solo `task.format === 'audio'`).
- **Actualizar `onMaximize` de `AudioPlayerBar` (líneas 1500–1520):**
  - Mantener el traspaso de `initialShowLyrics={lyricsOpen}` hacia `MediaModal` para que, si el usuario estaba leyendo la letra de un video desde la barra minimizada y maximiza, siga viendo la letra en el modal (y pueda pulsar *"Video"* cuando quiera ver el clip).
- **Añadir acción rápida en `LyricsStage` (barra minimizada):**
  - Opcionalmente pasar `onSwitchToVideo` cuando `playbackSession.task.format === 'video'` y `viewMode === 'bar'`, para que desde el propio `LyricsStage` se pueda saltar directo al modal en **Modo Video** (`setLyricsOpen(false)` + `viewMode: 'modal'`).

#### 4.2 `src/features/player/ui/AudioPlayerBar.tsx`
- **Línea 564:** Cambiar:
  ```tsx
  // Antes:
  {task.format === 'audio' && task.filePath && (
  // Después:
  {task.filePath && (
  ```
  Así cualquier video minimizado en la barra inferior también muestra el botón `Mic2` de letra sincronizada.

---

### Fase 5 — Internacionalización (`i18n` en los 9 idiomas)

Añadir claves nuevas en la interfaz `Translations['player']` en `src/shared/i18n/translations.ts` y completarlas en los 9 idiomas (`es`, `en` en `translations.ts`, más `ar.ts`, `fr.ts`, `hi.ts`, `ja.ts`, `ko.ts`, `pt.ts`, `zh.ts` en `src/shared/i18n/locales/`):

| Clave | Español (`es`) | Inglés (`en`) |
| :--- | :--- | :--- |
| `switchToAudioLabel` | `'Audio'` | `'Audio'` |
| `switchToVideoLabel` | `'Video'` | `'Video'` |
| `switchToAudioTitle` | `'Cambiar a modo audio y letra (L)'` | `'Switch to audio & lyrics mode (L)'` |
| `switchToVideoTitle` | `'Volver a modo video (L)'` | `'Switch back to video mode (L)'` |
| `videoLyricsOffsetHint` | `'¿El videoclip tiene intro? Ajusta la sincronización con -0.5 s / +0.5 s.'` | `'Music video has an intro? Adjust sync with -0.5s / +0.5s.'` |

*(Al ser TypeScript estricto con `tsc`, cualquier idioma al que le falte una clave será detectado inmediatamente al compilar).*

---

### Fase 6 — Pruebas y Validación

#### 6.1 Pruebas Unitarias Automatizadas
1. **Frontend (`tests/videoAudioMode.test.ts`):**
   - Verificar `canUseAudioLyricsMode()` para `video` con `filePath`, `audio` con `filePath`, URL embebida sin `filePath` y `null`.
   - Verificar `shouldRenderVideoSubtitles()` desactiva subtítulos en modo Audio/Letras y los reactiva en modo Video.
   - Verificar `resolveInitialPresentationMode()` con y sin PiP activo.
   - Verificar `nextModeOnTrackChange()` en playlists mixtas (video → video, video → audio, audio → video).
   - Comando: `node --test tests/*.test.ts`
2. **Backend Rust (`src-tauri/src/application/lyrics.rs`):**
   - Test `embed_lyrics_in_audio_skips_video_extensions`: confirmar que devuelve `false` de inmediato para `.mp4`, `.mkv`, `.webm`, `.mov`, `.avi` sin invocar `ffmpeg`.
   - Test `clean_track_query_strips_music_video_noise`: confirmar limpieza de `(Video Oficial)`, `(Official Visualizer)`, `[4K 60fps]`, `(Letra)`.
   - Test `save_manual_lyrics_for_video_uses_cache_only`: confirmar que guarda el `.lrc` en `lyrics_cache_dir` y no crea archivos `.lrc` ni temporales en la carpeta del video.
   - Comando: `cargo test --manifest-path src-tauri/Cargo.toml`
3. **Verificación de tipos y empaquetado:**
   - `pnpm build` (`tsc && vite build`) para validar cero errores TypeScript en los 9 locales y componentes modificados.

#### 6.2 Checklist de Verificación Manual (`pnpm tauri:dev`)
- [ ] Reproducir un video `.mp4` musical y alternar **Video → Audio/Letras → Video** repetidamente: confirmar **0 ms de corte de audio** y mismo `currentTime`.
- [ ] Confirmar que `LyricsStage` obtiene automáticamente la letra desde LRCLIB, aplica la paleta de la miniatura y permite click-to-seek.
- [ ] Ajustar el desfase `-0.5s / +0.5s` en un videoclip con intro larga, cerrar el reproductor, reabrirlo y confirmar que el desfase quedó persistido.
- [ ] Probar **búsqueda manual en LRCLIB**, **importación `.lrc`** y **traducción dual** sobre un archivo `.mp4` reproduciéndose activamente en Windows (confirmar que **no** hay errores de archivo bloqueado ni re-mux de FFmpeg).
- [ ] Activar subtítulos (`CC`) en un video, cambiar a **Audio/Letras** (verificar que los subtítulos desaparecen) y volver a **Video** (verificar que los subtítulos reaparecen sin perder el idioma seleccionado).
- [ ] Probar **Picture-in-Picture**:
  - Activar PiP en video → cambiar a Audio/Letras → PiP se cierra limpiamente.
  - Estando en Audio/Letras de un video → activar PiP → sale de letras y abre el video real en PiP.
- [ ] Minimizar un video a `AudioPlayerBar` → pulsar `Mic2` → ver `LyricsStage` sobre la app → pulsar **Maximizar** o **Volver a Video**.
- [ ] Reproducir una playlist mixta (canción `.mp3` + videoclip `.mp4`) avanzando con `Siguiente` / `Anterior` y verificar transiciones sin errores de consola.
- [ ] Probar en **Pantalla Completa** (`F`) y con atajo de teclado `L`.

---

## 5. Alcance Excluido (Non-Goals de esta iteración)

Para mantener el cambio enfocado, rápido y sin ruido para el usuario:
- **No** se descargarán letras automáticamente al terminar la descarga de un video en `downloader.rs` (se obtienen bajo demanda al abrir Modo Audio/Letras).
- **No** se mostrarán badges *"Sin letra"* en las tarjetas de video de `LibraryView` ni se incluirán videos en la descarga masiva de letras faltantes.
- **No** se convertirá ni extraerá un archivo `.mp3` físico al pulsar *"Audio"*: el cambio es un **modo de presentación instantáneo** sobre el mismo archivo de video.

---

## 6. Decisiones Rápidas Antes de Implementar

Antes de escribir código, conviene confirmar 2 preferencias menores de UX:

1. **Comportamiento del switch en un video:**
   - **Opción A (Recomendada — 1 clic):** Un switch segmentado **`Video | Audio`** (o botón **`Audio / Letra`**): al pasar a **Audio**, abre directamente `LyricsStage` (la vista tipo Spotify con carátula + letra sincronizada).
   - **Opción B (2 controles):** Un switch **`Video | Audio`** (donde Audio muestra primero la carátula limpia) **más** el botón `Mic2` aparte para abrir/cerrar las letras.
2. **Al cambiar de video en una playlist mientras estás en Modo Audio/Letras:**
   - **Opción A (Recomendada):** Mantener el Modo Audio/Letras activo (ideal para escuchar una playlist de videoclips como si fuera música).
   - **Opción B:** Regresar automáticamente a Modo Video en cada video nuevo.
