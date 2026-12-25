import type { Language } from '../types/index.ts';
import { zh } from './locales/zh.ts';
import { hi } from './locales/hi.ts';
import { ar } from './locales/ar.ts';
import { fr } from './locales/fr.ts';
import { pt } from './locales/pt.ts';
import { ko } from './locales/ko.ts';
import { ja } from './locales/ja.ts';

export const LANGUAGE_OPTIONS: readonly { id: Language; label: string; badge: string }[] = [
  { id: 'es', label: 'Español', badge: 'ES' },
  { id: 'en', label: 'English', badge: 'EN' },
  { id: 'zh', label: '中文', badge: 'ZH' },
  { id: 'hi', label: 'हिन्दी', badge: 'HI' },
  { id: 'ar', label: 'العربية', badge: 'AR' },
  { id: 'fr', label: 'Français', badge: 'FR' },
  { id: 'pt', label: 'Português', badge: 'PT' },
  { id: 'ko', label: '한국어', badge: 'KO' },
  { id: 'ja', label: '日本語', badge: 'JA' },
];

export function normalizeLanguage(raw?: string | null): Language {
  if (raw && LANGUAGE_OPTIONS.some((opt) => opt.id === raw)) {
    return raw as Language;
  }
  return 'en';
}

export interface TranslationSchema {
  common: {
    downloading: string;
    calculating: string;
    openFolder: string;
    play: string;
    close: string;
    pickFolderTitle: string;
  };
  app: {
    downloadComplete: string;
    downloadCompleteNamed: (title: string) => string;
    downloadError: (error: string) => string;
    downloadErrorNamed: (title: string, error: string) => string;
    downloadStartError: string;
    analyzeSuccess: string;
    analyzeError: string;
    addedToQueue: string;
    clearedCompleted: string;
    clearedCancelled: string;
  };
  navbar: {
    minimize: string;
    maximize: string;
    close: string;
    switchLanguageTitle: string;
  };
  sidebar: {
    navigation: string;
    download: string;
    queue: string;
    library: string;
    settings: string;
    about: string;
    engineTitle: string;
    engineReady: string;
    engineName: string;
    engineQuality: string;
    ffmpegReady: string;
    ffmpegMissing: string;
  };
  analyzer: {
    inputPlaceholder: string;
    clearTitle: string;
    pasteTitle: string;
    searching: string;
    search: string;
    validationEmpty: string;
    validationProtocol: string;
    validationInvalidUrl: string;
    emptyTitle: string;
    emptyDescription: string;
    loadingInfo: string;
    fileNameLabel: string;
    restoreOriginal: string;
    uploadedOn: (date: string) => string;
    whatToDownload: string;
    videoMp4: string;
    audioMp3: string;
    videoQuality: string;
    qualityBest: string;
    compatibility: string;
    codecH264: string;
    codecVp9: string;
    codecAv1: string;
    saveTo: string;
    downloadsFolderFallback: string;
    change: string;
    downloadNow: string;
    playlistBadge: (count: number) => string;
    playlistAnalyzeSuccess: (count: number) => string;
    playlistAddedToQueue: (count: number) => string;
    playlistSubfolderLabel: string;
    playlistOnlyThisVideo: string;
    playlistLoadFull: string;
    playlistSelectAll: string;
    playlistDeselectAll: string;
    playlistSelectedCount: (selected: number, total: number) => string;
    playlistDownloadSelected: (count: number) => string;
    trimClipToggle: string;
    trimStartLabel: string;
    trimEndLabel: string;
    trimInvalidError: string;
    splitChaptersLabel: (count: number) => string;
    splitChaptersHint: string;
    subtitlesLabel: string;
    subtitlesNone: string;
    subtitlesSelectAll: string;
    playlistSubtitlesAll: string;
    batchDetectedTitle: (count: number) => string;
    batchQueueAll: (count: number) => string;
    batchClear: string;
    batchDropHint: string;
    batchAddedToast: (count: number) => string;
    importPlaylistButton: string;
  };
  queue: {
    speedLabel: string;
    remainingTimeLabel: string;
    inProgressLabel: string;
    completedLabel: string;
    filterAll: string;
    filterActive: string;
    filterPending: string;
    filterCompleted: string;
    filterError: string;
    clearCompleted: string;
    clearCancelled: string;
    pauseAll: string;
    resumeAll: string;
    cancelAll: string;
    emptyMessage: string;
    newDownload: string;
    audioMp3: string;
    videoPrefix: string;
    remainingPrefix: (eta: string) => string;
    waiting: string;
    completed: string;
    downloadErrorFallback: string;
    queuedStatus: string;
    pausedStatus: string;
    downloadingStatus: string;
    mergingStatus: string;
    cancelledStatus: string;
    cancelTitle: string;
    pauseTitle: string;
    resumeTitle: string;
    retryTitle: string;
    removeTitle: string;
    moveToTopTitle: string;
    moveUpTitle: string;
    moveDownTitle: string;
  };
  library: {
    searchPlaceholder: string;
    filterAll: string;
    filterVideos: string;
    filterAudio: string;
    groupFlatten: string;
    groupByPlaylist: string;
    groupCustom: string;
    singleDownloadsFolder: string;
    allPlaylistsBack: string;
    itemsCount: (count: number) => string;
    playPlaylist: string;
    gridViewTitle: string;
    listViewTitle: string;
    refreshTitle: string;
    folderButton: string;
    emptySearch: string;
    emptyLibrary: string;
    currentFolder: string;
    downloadsFallback: string;
    downloadSomething: string;
    typeAudio: string;
    typeVideo: string;
    customNewPlaceholder: string;
    customCreate: string;
    customDelete: string;
    deleteFileTitle: string;
    deleteFileConfirm: (title: string) => string;
    deleteFileConfirmBtn: string;
    holdToDeleteHint: string;
    selectModeBtn: string;
    selectModeCancel: string;
    moveFolderBtn: string;
    moveFolderRoot: string;
    missingLyricsBadge: string;
    downloadAllLyricsBtn: (count: number) => string;
    downloadingLyricsProgress: (done: number, total: number) => string;
    lyricsBatchTitle: string;
    lyricsBatchSummary: (found: number, missing: number) => string;
    lyricsBatchAllFound: (found: number) => string;
    selectAllBtn: string;
    selectNoneBtn: string;
    selectCountLabel: (count: number) => string;
    bulkDeleteSelected: (count: number) => string;
    deleteFileCancelBtn: string;
    customRename: string;
    customAddTo: string;
    customRemoveFromPlaylist: string;
    customEmptyPlaylists: string;
    customEmptyTracks: string;
    sortLabel: string;
    sortPlaylistOrder: string;
    sortNewest: string;
    sortOldest: string;
    sortName: string;
    sortSize: string;
    editOrderJson: string;
    editOrderJsonTitle: string;
    editOrderJsonHint: string;
    editOrderJsonSave: string;
    editOrderJsonCancel: string;
    editOrderJsonInvalid: string;
    editOrderJsonSaved: string;
    editOrderVisualTab: string;
    editOrderJsonTab: string;
    editOrderDragHint: string;
    editOrderSortAZ: string;
    editOrderReverse: string;
    editOrderMoveUp: string;
    editOrderMoveDown: string;
  };
  mediaModal: {
    closeTitle: string;
    localAudioPlayback: string;
    noPreview: string;
    openFolder: string;
    close: string;
  };
  player: {
    muted: string;
    pipLabel: string;
    unsupportedTitle: string;
    unsupportedDesc: string;
    openWithSystemPlayer: string;
    pipActiveBadge: string;
    pauseTitle: string;
    playTitle: string;
    previousTitle: string;
    nextTitle: string;
    unmuteTitle: string;
    muteTitle: string;
    volumeTitle: (pct: number) => string;
    normalSpeed: string;
    pipTitle: string;
    exitFullscreenTitle: string;
    fullscreenTitle: string;
    resumePromptQuestion: (time: string) => string;
    resumeContinue: string;
    resumeStartOver: string;
    shuffleTitle: string;
    repeatOffTitle: string;
    repeatAllTitle: string;
    repeatOneTitle: string;
    maximizeTitle: string;
    ccTitle: string;
    ccOff: string;
    lyricsTitle: string;
    lyricsLoading: string;
    lyricsNotFound: string;
    lyricsFetchBtn: string;
    lyricsFullscreenTitle: string;
    lyricsExitFullscreenTitle: string;
    lyricsOffsetMinusTitle: string;
    lyricsOffsetPlusTitle: string;
    lyricsOffsetResetTitle: string;
    lyricsManualSearchTitle: string;
    lyricsTranslateTitle: string;
    lyricsTranslateOriginal: string;
    lyricsTranslateDual: string;
    lyricsTranslateOnly: string;
    lyricsTranslating: string;
    lyricsTranslateOffline: string;
    lyricsImportLrcBtn: string;
    lyricsSearchPlaceholder: string;
    lyricsSearchBtn: string;
    lyricsSearchEmpty: string;
    lyricsApplyBtn: string;
    switchToAudioLabel: string;
    switchToVideoLabel: string;
    switchToAudioTitle: string;
    switchToVideoTitle: string;
    settingsTitle: string;
    subtitlesMenuLabel: string;
    speedMenuLabel: string;
    qualityMenuLabel: string;
    subOptionsBtn: string;
    subNoTracks: string;
    subFontFamily: string;
    subFontColor: string;
    subFontSize: string;
    subBgColor: string;
    subBgOpacity: string;
    subWindowColor: string;
    subWindowOpacity: string;
    subEdgeStyle: string;
    subFontOpacity: string;
    subReset: string;
    qualityAuto: string;
    subValueLabels: Record<string, string>;
  };
  settings: {
    appearanceTitle: string;
    appearanceLightActive: string;
    appearanceDarkActive: string;
    appearanceThemeActive: (themeLabel: string) => string;
    appearanceSystemActive: (resolvedLabel: string) => string;
    themeTooltip: (label: string) => string;
    themeSwitchAria: (label: string) => string;
    darkLabel: string;
    lightLabel: string;
    icecreamLabel: string;
    oledLabel: string;
    midnightLabel: string;
    forestLabel: string;
    amethystLabel: string;
    systemLabel: string;
    languageTitle: string;
    languageSubtitle: string;
    languageSpanish: string;
    languageEnglish: string;
    resumePlaybackTitle: string;
    resumePlaybackSubtitle: string;
    resumeOff: string;
    resumeNonMusic: string;
    resumeOn: string;
    folderSectionTitle: string;
    systemDownloadsFallback: string;
    changeFolder: string;
    preferencesTitle: string;
    concurrentLabel: string;
    unlimited: string;
    concurrentOption: (n: number) => string;
    speedLimitLabel: string;
    speedLimitPlaceholder: string;
    embedMetadataTitle: string;
    embedMetadataDesc: string;
    sponsorBlockTitle: string;
    sponsorBlockSubtitle: string;
    sponsorBlockOff: string;
    sponsorBlockSponsor: string;
    sponsorBlockMusic: string;
    sponsorBlockAll: string;
    cookiesBrowserTitle: string;
    cookiesBrowserSubtitle: string;
    cookiesBrowserNone: string;
    cookiesBrowserFirefoxRecommended: string;
    cookiesFileTitle: string;
    cookiesFileSubtitle: string;
    cookiesFilePlaceholder: string;
    cookiesFilePickBtn: string;
    cookiesTestBtn: string;
    cookiesTestingBtn: string;
    cookiesTestOk: string;
    cookiesTestNone: string;
    clearWebviewLoginsTitle: string;
    clearWebviewLoginsSubtitle: string;
    clearWebviewLoginsBtn: string;
    clearWebviewLoginsDone: string;
    engineTitle: string;
    engineDesc: string;
    updatingEngine: string;
    updateEngine: string;
    engineUpdatedToast: string;
    engineUpdateErrorToast: string;
    autoSavedHint: string;
  };
  about: {
    version: (version: string) => string;
    descriptionPrefix: string;
    descriptionSuffix: string;
    technologies: string;
    checkUpdates: string;
    checkingUpdates: string;
    upToDate: string;
    updateAvailable: (version: string) => string;
    installUpdate: string;
    downloadingUpdate: (percent: number | null) => string;
    updateInstalled: string;
    restartNow: string;
    updateCheckFailed: string;
    techDescriptions: {
      rust: string;
      tauri: string;
      react: string;
      typescript: string;
      tailwind: string;
    };
  };
  importModal: {
    title: string;
    subtitle: string;
    tabUrl: string;
    tabText: string;
    urlPlaceholder: string;
    fetchBtn: string;
    fetching: string;
    supportedSourcesHint: string;
    textPlaceholder: string;
    pickFileBtn: string;
    parseTextBtn: string;
    modeLabel: string;
    modeAudio: string;
    modeAudioHint: string;
    modeVideo: string;
    modeVideoHint: string;
    matchingProgress: (completed: number, total: number) => string;
    cancelMatch: string;
    rematchBtn: string;
    folderNameLabel: string;
    matchedBadge: string;
    unmatchedBadge: string;
    selectAll: string;
    deselectAll: string;
    downloadSelected: (count: number) => string;
    backToInput: string;
    truncatedBanner: string;
    truncatedBannerPartial: (loaded: number, total: number) => string;
    truncatedCsvBtn: string;
    officialMvBadge: string;
    fallbackAudioBadge: string;
    alreadyInLibraryBadge: string;
    skipExistingLabel: (count: number) => string;
    includeExistingLabel: (count: number) => string;
    swapMatchBtn: string;
    pickMatchBtn: string;
    alternativesTitle: string;
    signInAmazonBtn: string;
    signInSpotifyBtn: string;
    signInAppleBtn: string;
    retryLoadBtn: string;
    incompleteMatchError: (completed: number, total: number) => string;
    errors: {
      ERR_IMPORT_URL_EMPTY: string;
      ERR_IMPORT_URL_INVALID: string;
      ERR_IMPORT_URL_HTTPS_ONLY: string;
      ERR_IMPORT_URL_CREDENTIALS: string;
      ERR_IMPORT_URL_LOCAL_BLOCKED: string;
      ERR_IMPORT_UNSUPPORTED_SOURCE: string;
      ERR_IMPORT_SPOTIFY_PATH: string;
      ERR_IMPORT_AMAZON_PATH: string;
      ERR_IMPORT_APPLE_PATH: string;
      ERR_IMPORT_DEEZER_PATH: string;
      ERR_AMAZON_AUTH_REQUIRED: string;
      ERR_AMAZON_EMPTY_PLAYLIST: string;
      ERR_AMAZON_TIMEOUT: string;
      ERR_AMAZON_WEBVIEW_CLOSED: string;
      ERR_AMAZON_WEBVIEW_INIT: string;
      ERR_AMAZON_INVALID_URL: string;
      ERR_AMAZON_PARSE_FAILED: string;
      ERR_SPOTIFY_AUTH_REQUIRED: string;
      ERR_SPOTIFY_PRIVATE_OR_EMPTY: string;
      ERR_SPOTIFY_TIMEOUT: string;
      ERR_SPOTIFY_WEBVIEW_CLOSED: string;
      ERR_SPOTIFY_WEBVIEW_INIT: string;
      ERR_SPOTIFY_INVALID_URL: string;
      ERR_SPOTIFY_PARSE_FAILED: string;
      ERR_DEEZER_EMPTY: string;
      ERR_APPLE_EMPTY: string;
      ERR_APPLE_AUTH_REQUIRED: string;
      ERR_APPLE_TIMEOUT: string;
      ERR_APPLE_WEBVIEW_CLOSED: string;
      ERR_APPLE_WEBVIEW_INIT: string;
      ERR_APPLE_INVALID_URL: string;
      ERR_APPLE_PARSE_FAILED: string;
      ERR_TEXT_EMPTY: string;
      ERR_TEXT_NO_TRACKS: string;
      genericImport: string;
      genericParse: string;
      genericMatch: string;
    };
  };
}

export const translations: Record<Language, TranslationSchema> = {
  es: {
    common: {
      downloading: 'Descargando...',
      calculating: 'Calculando...',
      openFolder: 'Abrir carpeta',
      play: 'Reproducir',
      close: 'Cerrar',
      pickFolderTitle: 'Seleccionar carpeta de descargas',
    },
    app: {
      downloadComplete: '¡Descarga completada y guardada con éxito!',
      downloadCompleteNamed: (title) => `¡Descarga completada con éxito: ${title}!`,
      downloadError: (error) => `Error en la descarga: ${error}`,
      downloadErrorNamed: (title, error) => `Error en ${title}: ${error}`,
      downloadStartError: 'Error al iniciar la descarga',
      analyzeSuccess: 'Video analizado y metadatos extraídos con éxito.',
      analyzeError: 'No se pudo obtener información del enlace. Revisa la URL.',
      addedToQueue: 'Añadido a la cola de descargas.',
      clearedCompleted: 'Descargas completadas eliminadas de la lista.',
      clearedCancelled: 'Descargas canceladas eliminadas de la lista.',
    },
    navbar: {
      minimize: 'Minimizar',
      maximize: 'Maximizar',
      close: 'Cerrar',
      switchLanguageTitle: 'Cambiar idioma',
    },
    sidebar: {
      navigation: 'Navegación',
      download: 'Descargar',
      queue: 'Cola',
      library: 'Biblioteca',
      settings: 'Ajustes',
      about: 'Acerca de',
      engineTitle: 'Motor de descarga',
      engineReady: 'Listo',
      engineName: 'yt-dlp Engine',
      engineQuality: 'Hasta 4K UHD',
      ffmpegReady: 'FFmpeg listo',
      ffmpegMissing: 'Falta FFmpeg',
    },
    analyzer: {
      inputPlaceholder: 'Pega aquí el enlace del video o música...',
      clearTitle: 'Limpiar',
      pasteTitle: 'Pegar enlace',
      searching: 'Buscando...',
      search: 'Buscar',
      validationEmpty: 'Pega un enlace para comenzar.',
      validationProtocol: 'El enlace debe empezar por http:// o https://',
      validationInvalidUrl: 'Ingresa una URL válida con dominio (ej. https://youtube.com/...).',
      emptyTitle: 'Listo para descargar',
      emptyDescription:
        'Pega el enlace de YouTube, TikTok, Instagram, Facebook o cualquier sitio compatible y presiona Buscar.',
      loadingInfo: 'Obteniendo información del video...',
      fileNameLabel: 'Nombre del archivo',
      restoreOriginal: 'Restaurar original',
      uploadedOn: (date) => `Subido el ${date}`,
      whatToDownload: '¿Qué deseas descargar?',
      videoMp4: 'Video (MP4)',
      audioMp3: 'Solo Audio (MP3)',
      videoQuality: 'Calidad del video',
      qualityBest: 'Máxima',
      compatibility: 'Compatibilidad',
      codecH264: 'Estándar (Compatible con todo)',
      codecVp9: 'Alta calidad',
      codecAv1: 'Máxima compresión',
      saveTo: 'Guardar en',
      downloadsFolderFallback: 'Carpeta de Descargas',
      change: 'Cambiar',
      downloadNow: 'Descargar ahora',
      playlistBadge: (count) => `Lista (${count} videos)`,
      playlistAnalyzeSuccess: (count) => `Lista detectada con ${count} videos.`,
      playlistAddedToQueue: (count) => `${count} videos de la lista añadidos a la cola.`,
      playlistSubfolderLabel: 'Subcarpeta de la lista',
      playlistOnlyThisVideo: 'Descargar solo este video',
      playlistLoadFull: 'Cargar lista completa',
      playlistSelectAll: 'Seleccionar todo',
      playlistDeselectAll: 'Deseleccionar todo',
      playlistSelectedCount: (selected, total) => `${selected} de ${total} seleccionados`,
      playlistDownloadSelected: (count) => `Descargar seleccionados (${count})`,
      trimClipToggle: 'Recortar fragmento (rango de tiempo)',
      trimStartLabel: 'Inicio',
      trimEndLabel: 'Fin',
      trimInvalidError: 'Revisa el rango: usa formato MM:SS o HH:MM:SS y asegúrate que Fin > Inicio.',
      splitChaptersLabel: (count) => `Dividir en ${count} capítulos`,
      splitChaptersHint: 'Guarda cada capítulo como un archivo separado en una subcarpeta.',
      subtitlesLabel: 'Subtítulos',
      subtitlesNone: 'Sin subtítulos',
      subtitlesSelectAll: 'Seleccionar todos',
      playlistSubtitlesAll: 'Todos disponibles',
      batchDetectedTitle: (count) => `Lote detectado (${count} enlaces)`,
      batchQueueAll: (count) => `Poner los ${count} enlaces en cola`,
      batchClear: 'Descartar lote',
      batchDropHint: 'Pega varios enlaces o arrastra un archivo .txt aquí.',
      batchAddedToast: (count) => `${count} enlaces añadidos a la cola de descargas.`,
      importPlaylistButton: 'Importar lista',
    },
    queue: {
      speedLabel: 'Velocidad',
      remainingTimeLabel: 'Tiempo restante',
      inProgressLabel: 'En curso',
      completedLabel: 'Completadas',
      filterAll: 'Todas',
      filterActive: 'Descargando',
      filterPending: 'En espera',
      filterCompleted: 'Finalizadas',
      filterError: 'Con error',
      clearCompleted: 'Limpiar completadas',
      clearCancelled: 'Limpiar canceladas',
      pauseAll: 'Pausar todo',
      resumeAll: 'Reanudar todo',
      cancelAll: 'Cancelar todo',
      emptyMessage: 'No hay descargas en esta vista',
      newDownload: 'Nueva descarga',
      audioMp3: 'Audio MP3',
      videoPrefix: 'Video',
      remainingPrefix: (eta) => `Falta ${eta}`,
      waiting: 'En espera...',
      completed: 'Completado',
      downloadErrorFallback: 'Error al descargar',
      queuedStatus: 'En cola',
      pausedStatus: 'Pausado',
      downloadingStatus: 'Descargando',
      mergingStatus: 'Procesando...',
      cancelledStatus: 'Cancelado',
      cancelTitle: 'Cancelar descarga',
      pauseTitle: 'Pausar descarga',
      resumeTitle: 'Reanudar descarga',
      retryTitle: 'Reintentar descarga',
      removeTitle: 'Quitar de la lista',
      moveToTopTitle: 'Mover al inicio de espera',
      moveUpTitle: 'Subir en la cola',
      moveDownTitle: 'Bajar en la cola',
    },
    library: {
      searchPlaceholder: 'Buscar en tu biblioteca...',
      filterAll: 'Todos',
      filterVideos: 'Videos',
      filterAudio: 'Audio',
      groupFlatten: 'Todo junto',
      groupByPlaylist: 'Por lista',
      groupCustom: 'Personalizadas',
      singleDownloadsFolder: 'Descargas sueltas',
      allPlaylistsBack: 'Todas las listas',
      itemsCount: (count) => `${count} ${count === 1 ? 'elemento' : 'elementos'}`,
      playPlaylist: 'Reproducir lista',
      gridViewTitle: 'Vista de cuadrícula',
      listViewTitle: 'Vista de lista',
      refreshTitle: 'Actualizar',
      folderButton: 'Carpeta',
      emptySearch: 'No se encontraron archivos con ese nombre',
      emptyLibrary: 'Tu biblioteca está vacía',
      currentFolder: 'Carpeta actual:',
      downloadsFallback: 'Descargas',
      downloadSomething: 'Descargar algo',
      typeAudio: 'Audio',
      typeVideo: 'Video',
      customNewPlaceholder: 'Nueva lista...',
      customCreate: 'Crear',
      customDelete: 'Eliminar lista',
      deleteFileTitle: 'Eliminar archivo',
      deleteFileConfirm: (title: string) => `¿Mover "${title}" a la papelera de reciclaje?`,
      deleteFileConfirmBtn: 'Eliminar',
      holdToDeleteHint: 'Mantén 3s',
      selectModeBtn: 'Seleccionar',
      selectModeCancel: 'Cancelar',
      moveFolderBtn: 'Mover a carpeta',
      moveFolderRoot: 'Carpeta principal',
      missingLyricsBadge: 'Sin letra',
      downloadAllLyricsBtn: (count: number) => `Descargar letras (${count})`,
      downloadingLyricsProgress: (done: number, total: number) => `Letras ${done}/${total}...`,
      lyricsBatchTitle: 'Resultado de descarga de letras',
      lyricsBatchSummary: (found: number, missing: number) =>
        `${found} descargadas • ${missing} sin encontrar`,
      lyricsBatchAllFound: (found: number) => `¡Listo! Se descargaron ${found} letras.`,
      selectAllBtn: 'Seleccionar todo',
      selectNoneBtn: 'Deseleccionar',
      selectCountLabel: (count: number) => `${count} seleccionados`,
      bulkDeleteSelected: (count: number) => `Eliminar (${count})`,
      deleteFileCancelBtn: 'Cancelar',
      customRename: 'Renombrar lista',
      customAddTo: 'Añadir a lista personalizada',
      customRemoveFromPlaylist: 'Quitar de la lista',
      customEmptyPlaylists: 'Aún no tienes listas personalizadas. Crea una arriba o usa el botón + en cualquier archivo.',
      customEmptyTracks: 'Esta lista aún no tiene archivos disponibles.',
      sortLabel: 'Ordenar',
      sortPlaylistOrder: 'Orden importado',
      sortNewest: 'Más recientes',
      sortOldest: 'Más antiguos',
      sortName: 'Nombre',
      sortSize: 'Tamaño',
      editOrderJson: 'Editar orden',
      editOrderJsonTitle: 'Editar orden importado',
      editOrderJsonHint: 'Arrastra o usa las flechas para reordenar. Al guardar se actualiza .downplay-order.json.',
      editOrderJsonSave: 'Guardar',
      editOrderJsonCancel: 'Cancelar',
      editOrderJsonInvalid: 'JSON inválido: debe ser un objeto con valores enteros no negativos.',
      editOrderJsonSaved: 'Orden guardado',
      editOrderVisualTab: 'Visual',
      editOrderJsonTab: 'JSON',
      editOrderDragHint: 'Arrastra para reordenar',
      editOrderSortAZ: 'A–Z',
      editOrderReverse: 'Invertir',
      editOrderMoveUp: 'Subir',
      editOrderMoveDown: 'Bajar',
    },
    mediaModal: {
      closeTitle: 'Cerrar (Esc)',
      localAudioPlayback: 'Reproducción de audio local',
      noPreview: 'No hay previsualización disponible',
      openFolder: 'Abrir Carpeta',
      close: 'Cerrar',
    },
    player: {
      muted: 'Silenciado',
      pipLabel: 'Picture in Picture',
      unsupportedTitle: 'No se pudo reproducir en el visor integrado',
      unsupportedDesc:
        'El archivo tiene un códec o formato no decodificable por el motor interno. Puedes reproducirlo sin problemas con el reproductor multimedia de tu equipo (VLC, Windows Media Player, etc.).',
      openWithSystemPlayer: 'Abrir con Reproductor del Sistema',
      pipActiveBadge: 'Ventana Flotante Activa',
      pauseTitle: 'Pausar (Espacio)',
      playTitle: 'Reproducir (Espacio)',
      previousTitle: 'Anterior (Shift+P)',
      nextTitle: 'Siguiente (Shift+N)',
      unmuteTitle: 'Activar sonido (M)',
      muteTitle: 'Silenciar (M)',
      volumeTitle: (pct) => `Volumen: ${pct}%`,
      normalSpeed: 'Normal (1x)',
      pipTitle: 'Picture in Picture (P) - Ventana flotante',
      exitFullscreenTitle: 'Salir de pantalla completa (F)',
      fullscreenTitle: 'Pantalla completa (F)',
      resumePromptQuestion: (time) => `¿Continuar desde ${time}?`,
      resumeContinue: 'Continuar',
      resumeStartOver: 'Desde el inicio',
      shuffleTitle: 'Aleatorio',
      repeatOffTitle: 'Repetir: Desactivado',
      repeatAllTitle: 'Repetir lista',
      repeatOneTitle: 'Repetir pista',
      maximizeTitle: 'Maximizar reproductor',
      ccTitle: 'Subtítulos (CC)',
      ccOff: 'Desactivados',
      lyricsTitle: 'Letra sincronizada',
      lyricsLoading: 'Buscando letra...',
      lyricsNotFound: 'No se encontró letra sincronizada para esta pista.',
      lyricsFetchBtn: 'Buscar letra',
      lyricsFullscreenTitle: 'Letra en pantalla completa (F)',
      lyricsExitFullscreenTitle: 'Salir de pantalla completa (Esc)',
      lyricsOffsetMinusTitle: 'Atrasar letra 0.5 s',
      lyricsOffsetPlusTitle: 'Adelantar letra 0.5 s',
      lyricsOffsetResetTitle: 'Restablecer desfase de letra',
      lyricsManualSearchTitle: 'Buscar otra letra en LRCLIB',
      lyricsTranslateTitle: 'Traducir letra',
      lyricsTranslateOriginal: 'Original',
      lyricsTranslateDual: 'Ambos',
      lyricsTranslateOnly: 'Traducida',
      lyricsTranslating: 'Traduciendo...',
      lyricsTranslateOffline: 'Sin conexión a internet para traducir.',
      lyricsImportLrcBtn: 'Importar .lrc',
      lyricsSearchPlaceholder: 'Título o artista...',
      lyricsSearchBtn: 'Buscar',
      lyricsSearchEmpty: 'No se encontraron letras sincronizadas.',
      lyricsApplyBtn: 'Usar',
      switchToAudioLabel: 'Audio',
      switchToVideoLabel: 'Video',
      switchToAudioTitle: 'Cambiar a modo audio y letra (Shift+L)',
      switchToVideoTitle: 'Volver a modo video (Shift+L)',
      settingsTitle: 'Configuración',
      subtitlesMenuLabel: 'Subtítulos',
      speedMenuLabel: 'Velocidad de reproducción',
      qualityMenuLabel: 'Calidad',
      subOptionsBtn: 'Opciones',
      subNoTracks: 'Sin subtítulos disponibles',
      subFontFamily: 'Familia de fuentes',
      subFontColor: 'Color de fuente',
      subFontSize: 'Tamaño de fuente',
      subBgColor: 'Color de fondo',
      subBgOpacity: 'Opacidad de fondo',
      subWindowColor: 'Color de ventana',
      subWindowOpacity: 'Opacidad de ventana',
      subEdgeStyle: 'Estilo de borde',
      subFontOpacity: 'Opacidad de fuente',
      subReset: 'Restablecer',
      qualityAuto: 'Auto',
      subValueLabels: {
        white: 'Blanco',
        yellow: 'Amarillo',
        green: 'Verde',
        cyan: 'Cian',
        blue: 'Azul',
        magenta: 'Magenta',
        red: 'Rojo',
        black: 'Negro',
        'mono-serif': 'Monoespaciada con serifa',
        'prop-serif': 'Proporcional con serifa',
        'mono-sans': 'Monoespaciada sin serifa',
        'prop-sans': 'Proporcional sin serifa',
        casual: 'Casual',
        cursive: 'Cursiva',
        'small-caps': 'Versalitas',
        none: 'Ninguno',
        'drop-shadow': 'Sombra',
        raised: 'Relieve',
        depressed: 'Hundido',
        outline: 'Contorno',
      },
    },
    settings: {
      appearanceTitle: 'Apariencia',
      appearanceLightActive: 'Modo Claro activo',
      appearanceDarkActive: 'Modo Oscuro activo',
      appearanceThemeActive: (themeLabel) => `Tema ${themeLabel} activo`,
      appearanceSystemActive: (resolvedLabel) => `Modo Sistema activo (${resolvedLabel})`,
      themeTooltip: (label) => `Tema: ${label}`,
      themeSwitchAria: (label) => `Cambiar tema (actual: ${label})`,
      darkLabel: 'Oscuro',
      lightLabel: 'Claro',
      icecreamLabel: 'Helado',
      oledLabel: 'OLED',
      midnightLabel: 'Medianoche',
      forestLabel: 'Bosque',
      amethystLabel: 'Amatista',
      systemLabel: 'Sistema',
      languageTitle: 'Idioma',
      languageSubtitle: 'Elige el idioma de la interfaz',
      languageSpanish: 'Español',
      languageEnglish: 'English',
      resumePlaybackTitle: 'Continuar reproducción',
      resumePlaybackSubtitle: 'Preguntar si continuar desde donde dejaste un video',
      resumeOff: 'Desactivado',
      resumeNonMusic: 'No música',
      resumeOn: 'Activado',
      folderSectionTitle: 'Carpeta donde se guardan tus descargas',
      systemDownloadsFallback: 'Carpeta de Descargas del sistema',
      changeFolder: 'Cambiar carpeta',
      preferencesTitle: 'Preferencias de descarga',
      concurrentLabel: 'Descargas al mismo tiempo',
      unlimited: 'Sin límite',
      concurrentOption: (n) => `${n} ${n === 1 ? 'descarga a la vez' : 'descargas a la vez'}`,
      speedLimitLabel: 'Límite de velocidad',
      speedLimitPlaceholder: 'Ej. 10',
      embedMetadataTitle: 'Guardar portada e información en el archivo',
      embedMetadataDesc: 'Incluye la miniatura y título dentro del video o canción',
      sponsorBlockTitle: 'SponsorBlock',
      sponsorBlockSubtitle: 'Recorta automáticamente anuncios e intros no musicales',
      sponsorBlockOff: 'Desactivado',
      sponsorBlockSponsor: 'Solo patrocinios',
      sponsorBlockMusic: 'Música limpia',
      sponsorBlockAll: 'Todo',
      cookiesBrowserTitle: 'Cookies del navegador',
      cookiesBrowserSubtitle: 'Usa tu sesión del navegador para videos con restricción o listas privadas',
      cookiesBrowserNone: 'No usar',
      cookiesBrowserFirefoxRecommended: 'Firefox (Recomendado)',
      cookiesFileTitle: 'Archivo cookies.txt',
      cookiesFileSubtitle: 'Alternativa para Edge/Chrome: exporta tus cookies de YouTube y selecciona el archivo .txt',
      cookiesFilePlaceholder: 'Sin archivo seleccionado',
      cookiesFilePickBtn: 'Elegir .txt',
      cookiesTestBtn: 'Probar cookies',
      cookiesTestingBtn: 'Probando...',
      cookiesTestOk: 'Cookies funcionando correctamente',
      cookiesTestNone: 'Selecciona un navegador o un archivo cookies.txt primero.',
      clearWebviewLoginsTitle: 'Sesiones web guardadas (Amazon / Apple / Spotify)',
      clearWebviewLoginsSubtitle: 'Elimina las cookies y sesiones iniciadas dentro del navegador integrado de Down-Play.',
      clearWebviewLoginsBtn: 'Borrar sesiones',
      clearWebviewLoginsDone: 'Sesiones borradas',
      engineTitle: 'Motor de descarga (yt-dlp)',
      engineDesc:
        'Se actualiza automáticamente al iniciar, o puedes buscar actualizaciones manualmente.',
      updatingEngine: 'Actualizando...',
      updateEngine: 'Actualizar motor',
      engineUpdatedToast: 'Motor actualizado.',
      engineUpdateErrorToast: 'No se pudo actualizar yt-dlp.',
      autoSavedHint: 'Los cambios se guardan automáticamente',
    },
    about: {
      version: (version) => `Versión ${version}`,
      descriptionPrefix: 'Aplicación de escritorio sencilla y rápida para descargar videos y música desde',
      descriptionSuffix:
        'y cientos de sitios más, organizarlos en tu biblioteca y reproducirlos sin complicaciones.',
      technologies: 'Tecnologías',
      checkUpdates: 'Buscar actualizaciones',
      checkingUpdates: 'Buscando...',
      upToDate: 'Tienes la versión más reciente.',
      updateAvailable: (version) => `Nueva versión disponible: v${version}`,
      installUpdate: 'Descargar e instalar',
      downloadingUpdate: (percent) =>
        percent !== null ? `Descargando actualización (${percent}%)...` : 'Descargando actualización...',
      updateInstalled: 'Actualización instalada. Reinicia para aplicar los cambios.',
      restartNow: 'Reiniciar ahora',
      updateCheckFailed: 'No se pudo comprobar actualizaciones ahora.',
      techDescriptions: {
        rust: 'Motor interno para descargas rápidas, seguras y eficientes.',
        tauri: 'Empaquetado ligero de la aplicación de escritorio sin consumir mucha memoria.',
        react: 'Construcción de toda la interfaz interactiva y sus vistas.',
        typescript: 'Lógica ordenada y segura para evitar errores en la interfaz.',
        tailwind: 'Estilos visuales, temas claro/oscuro y acentos modernos.',
      },
    },
    importModal: {
      title: 'Importar playlist externa',
      subtitle: 'Importa canciones desde Spotify, Amazon Music, Apple Music, Deezer o archivos CSV/M3U/TXT.',
      tabUrl: 'Enlace de streaming',
      tabText: 'Archivo / Texto',
      urlPlaceholder: 'https://open.spotify.com/playlist/... o music.amazon.com/playlists/...',
      fetchBtn: 'Cargar lista',
      fetching: 'Leyendo lista...',
      supportedSourcesHint: 'Soporta enlaces públicos de Spotify, Amazon Music, Apple Music y Deezer.',
      textPlaceholder: 'Pega aquí Exportify CSV, #EXTM3U o líneas tipo:\nThe Weeknd - Blinding Lights\nKavinsky - Nightcall',
      pickFileBtn: 'Elegir .csv / .m3u / .txt',
      parseTextBtn: 'Procesar canciones',
      modeLabel: 'Tipo de descarga y búsqueda',
      modeAudio: 'Audio (MP3 • YT Music)',
      modeAudioHint: 'Busca canciones de estudio oficiales ("Artist - Topic") en lugar de videoclips.',
      modeVideo: 'Video (MP4 • Video Oficial)',
      modeVideoHint: 'Prioriza videoclips oficiales (M/V, Official Video, VEVO).',
      matchingProgress: (completed, total) => `Buscando coincidencias (${completed} / ${total})...`,
      cancelMatch: 'Cancelar búsqueda',
      rematchBtn: 'Re-buscar',
      folderNameLabel: 'Subcarpeta de destino',
      matchedBadge: 'Coincidencia',
      unmatchedBadge: 'Sin resultado',
      selectAll: 'Seleccionar todo',
      deselectAll: 'Deseleccionar todo',
      downloadSelected: (count) => `Descargar seleccionados (${count})`,
      backToInput: 'Cambiar fuente',
      truncatedBanner: 'Spotify limita la vista pública previa a 100 canciones. Para cargar más canciones: inicia sesión en Spotify o importa un archivo CSV/TXT (Exportify / Tune My Music).',
      truncatedBannerPartial: (loaded, total) =>
        `Se cargaron ${loaded} de ${total} canciones de la lista. Si faltan pistas, puedes importar el CSV/TXT completo desde Tune My Music o Soundiiz.`,
      truncatedCsvBtn: 'Importar CSV / TXT',
      officialMvBadge: 'MV Oficial',
      fallbackAudioBadge: 'YT Music',
      alreadyInLibraryBadge: 'En biblioteca',
      skipExistingLabel: (count) => `Omitir existentes (${count})`,
      includeExistingLabel: (count) => `Incluir existentes (${count})`,
      swapMatchBtn: 'Cambiar',
      pickMatchBtn: 'Elegir',
      alternativesTitle: 'Resultados alternativos en YouTube',
      signInAmazonBtn: 'Iniciar sesión en Amazon Music',
      signInSpotifyBtn: 'Iniciar sesión en Spotify',
      signInAppleBtn: 'Iniciar sesión en Apple Music',
      retryLoadBtn: 'Reintentar',
      incompleteMatchError: (completed, total) =>
        `La búsqueda se detuvo en ${completed} de ${total} pistas. Pulsa "Re-buscar" para reintentar.`,
      errors: {
        ERR_IMPORT_URL_EMPTY: 'La URL de la lista no puede estar vacía.',
        ERR_IMPORT_URL_INVALID: 'URL inválida.',
        ERR_IMPORT_URL_HTTPS_ONLY: 'Solo se permiten enlaces HTTPS seguros.',
        ERR_IMPORT_URL_CREDENTIALS: 'La URL no puede incluir credenciales.',
        ERR_IMPORT_URL_LOCAL_BLOCKED: 'No se permiten direcciones IP ni hosts locales.',
        ERR_IMPORT_UNSUPPORTED_SOURCE:
          'Fuente no soportada. Usa enlaces públicos de Spotify, Amazon Music, Apple Music o Deezer.',
        ERR_IMPORT_SPOTIFY_PATH: 'El enlace de Spotify debe apuntar a una playlist o álbum público.',
        ERR_IMPORT_AMAZON_PATH: 'El enlace de Amazon Music debe apuntar a una playlist o álbum público.',
        ERR_IMPORT_APPLE_PATH: 'El enlace de Apple Music debe apuntar a una playlist o álbum público.',
        ERR_IMPORT_DEEZER_PATH: 'El enlace de Deezer debe apuntar a una playlist o álbum público.',
        ERR_AMAZON_AUTH_REQUIRED:
          'Amazon Music requiere iniciar sesión o verificar tu cuenta para abrir esta lista. Pulsa "Iniciar sesión en Amazon Music" abajo y selecciona tu perfil, o expórtala a CSV/TXT desde Tune My Music o Soundiiz e impórtala en la pestaña Archivo / Texto.',
        ERR_AMAZON_EMPTY_PLAYLIST:
          'Amazon Music no mostró pistas públicas para este enlace (puede ser una playlist privada, restringida por región o requerir verificación). Si es tuya o privada, pulsa "Iniciar sesión en Amazon Music" abajo y selecciona tu perfil, o expórtala a CSV/TXT desde Tune My Music o Soundiiz e impórtala en la pestaña Archivo / Texto.',
        ERR_AMAZON_TIMEOUT:
          'Tiempo de espera agotado al cargar la lista de Amazon Music. Intenta de nuevo o impórtala como CSV/TXT desde Tune My Music o Soundiiz.',
        ERR_AMAZON_WEBVIEW_CLOSED:
          'El visor oculto de Amazon Music se cerró antes de completar la lectura.',
        ERR_AMAZON_WEBVIEW_INIT: 'No se pudo abrir el visor oculto para Amazon Music.',
        ERR_AMAZON_INVALID_URL: 'URL de Amazon Music inválida.',
        ERR_AMAZON_PARSE_FAILED: 'No se pudo leer la respuesta extraída de Amazon Music.',
        ERR_SPOTIFY_AUTH_REQUIRED:
          'Spotify solicitó iniciar sesión o la lista es privada. Inicia sesión y pulsa "Reintentar".',
        ERR_SPOTIFY_PRIVATE_OR_EMPTY:
          'No se pudieron leer los datos públicos de la lista de Spotify (puede estar vacía o ser privada). Si es privada, pulsa "Iniciar sesión en Spotify" abajo y luego "Reintentar", o impórtala como CSV/TXT en la pestaña Archivo / Texto.',
        ERR_SPOTIFY_TIMEOUT: 'Tiempo de espera agotado al cargar la lista de Spotify.',
        ERR_SPOTIFY_WEBVIEW_CLOSED: 'El visor oculto de Spotify se cerró antes de completar la lectura.',
        ERR_SPOTIFY_WEBVIEW_INIT: 'No se pudo abrir el visor oculto para Spotify.',
        ERR_SPOTIFY_INVALID_URL: 'URL de Spotify inválida.',
        ERR_SPOTIFY_PARSE_FAILED: 'No se pudo leer la respuesta extraída de Spotify.',
        ERR_DEEZER_EMPTY: 'La lista pública de Deezer no contiene pistas visibles.',
        ERR_APPLE_EMPTY:
          'No se encontraron pistas públicas en la página de Apple Music (puede ser privada o requerir verificación). Si es tuya o privada, pulsa "Iniciar sesión en Apple Music" abajo, o expórtala a CSV/TXT desde Tune My Music o Soundiiz e impórtala en la pestaña Archivo / Texto.',
        ERR_APPLE_AUTH_REQUIRED:
          'Apple Music requiere iniciar sesión o verificar tu cuenta para abrir esta lista. Pulsa "Iniciar sesión en Apple Music" abajo, o expórtala a CSV/TXT desde Tune My Music o Soundiiz e impórtala en la pestaña Archivo / Texto.',
        ERR_APPLE_TIMEOUT: 'Tiempo de espera agotado al cargar la lista de Apple Music.',
        ERR_APPLE_WEBVIEW_CLOSED: 'El visor oculto de Apple Music se cerró antes de completar la lectura.',
        ERR_APPLE_WEBVIEW_INIT: 'No se pudo abrir el visor oculto para Apple Music.',
        ERR_APPLE_INVALID_URL: 'URL de Apple Music inválida.',
        ERR_APPLE_PARSE_FAILED: 'No se pudo leer la respuesta extraída de Apple Music.',
        ERR_TEXT_EMPTY: 'El archivo o texto de la lista está vacío.',
        ERR_TEXT_NO_TRACKS: 'No se pudieron extraer canciones del texto proporcionado.',
        genericImport: 'Error importando playlist',
        genericParse: 'Error leyendo el texto o archivo de canciones',
        genericMatch: 'Error buscando coincidencias',
      },
    },
  },
  en: {
    common: {
      downloading: 'Downloading...',
      calculating: 'Calculating...',
      openFolder: 'Open folder',
      play: 'Play',
      close: 'Close',
      pickFolderTitle: 'Select downloads folder',
    },
    app: {
      downloadComplete: 'Download completed and saved successfully!',
      downloadCompleteNamed: (title) => `Download completed: ${title}!`,
      downloadError: (error) => `Download error: ${error}`,
      downloadErrorNamed: (title, error) => `Error in ${title}: ${error}`,
      downloadStartError: 'Failed to start download',
      analyzeSuccess: 'Video analyzed and metadata extracted successfully.',
      analyzeError: 'Could not retrieve link info. Check the URL.',
      addedToQueue: 'Added to download queue.',
      clearedCompleted: 'Completed downloads removed from the list.',
      clearedCancelled: 'Cancelled downloads removed from the list.',
    },
    navbar: {
      minimize: 'Minimize',
      maximize: 'Maximize',
      close: 'Close',
      switchLanguageTitle: 'Switch language',
    },
    sidebar: {
      navigation: 'Navigation',
      download: 'Download',
      queue: 'Queue',
      library: 'Library',
      settings: 'Settings',
      about: 'About',
      engineTitle: 'Download engine',
      engineReady: 'Ready',
      engineName: 'yt-dlp Engine',
      engineQuality: 'Up to 4K UHD',
      ffmpegReady: 'FFmpeg ready',
      ffmpegMissing: 'FFmpeg missing',
    },
    analyzer: {
      inputPlaceholder: 'Paste video or music link here...',
      clearTitle: 'Clear',
      pasteTitle: 'Paste link',
      searching: 'Searching...',
      search: 'Search',
      validationEmpty: 'Paste a link to get started.',
      validationProtocol: 'The link must start with http:// or https://',
      validationInvalidUrl: 'Enter a valid URL with a domain (e.g. https://youtube.com/...).',
      emptyTitle: 'Ready to download',
      emptyDescription:
        'Paste a link from YouTube, TikTok, Instagram, Facebook, or any supported site and press Search.',
      loadingInfo: 'Fetching video information...',
      fileNameLabel: 'File name',
      restoreOriginal: 'Restore original',
      uploadedOn: (date) => `Uploaded on ${date}`,
      whatToDownload: 'What would you like to download?',
      videoMp4: 'Video (MP4)',
      audioMp3: 'Audio Only (MP3)',
      videoQuality: 'Video quality',
      qualityBest: 'Best',
      compatibility: 'Compatibility',
      codecH264: 'Standard (Most compatible)',
      codecVp9: 'High quality',
      codecAv1: 'Maximum compression',
      saveTo: 'Save to',
      downloadsFolderFallback: 'Downloads Folder',
      change: 'Change',
      downloadNow: 'Download now',
      playlistBadge: (count) => `Playlist (${count} videos)`,
      playlistAnalyzeSuccess: (count) => `Playlist loaded with ${count} videos.`,
      playlistAddedToQueue: (count) => `${count} playlist videos added to queue.`,
      playlistSubfolderLabel: 'Playlist subfolder',
      playlistOnlyThisVideo: 'Download only this video',
      playlistLoadFull: 'Load full playlist',
      playlistSelectAll: 'Select all',
      playlistDeselectAll: 'Deselect all',
      playlistSelectedCount: (selected, total) => `${selected} of ${total} selected`,
      playlistDownloadSelected: (count) => `Download selected (${count})`,
      trimClipToggle: 'Trim clip (time range)',
      trimStartLabel: 'Start',
      trimEndLabel: 'End',
      trimInvalidError: 'Invalid range: use MM:SS or HH:MM:SS and make sure End > Start.',
      splitChaptersLabel: (count) => `Split into ${count} chapters`,
      splitChaptersHint: 'Saves each chapter as its own numbered file in a subfolder.',
      subtitlesLabel: 'Subtitles',
      subtitlesNone: 'No subtitles',
      subtitlesSelectAll: 'Select all',
      playlistSubtitlesAll: 'All available',
      batchDetectedTitle: (count) => `Batch detected (${count} links)`,
      batchQueueAll: (count) => `Queue all ${count} links`,
      batchClear: 'Clear batch',
      batchDropHint: 'Paste multiple links or drop a .txt URL list here.',
      batchAddedToast: (count) => `${count} links added to the download queue.`,
      importPlaylistButton: 'Import playlist',
    },
    queue: {
      speedLabel: 'Speed',
      remainingTimeLabel: 'Time remaining',
      inProgressLabel: 'In progress',
      completedLabel: 'Completed',
      filterAll: 'All',
      filterActive: 'Downloading',
      filterPending: 'Waiting',
      filterCompleted: 'Done',
      filterError: 'Errors',
      clearCompleted: 'Clear completed',
      clearCancelled: 'Clear cancelled',
      pauseAll: 'Pause all',
      resumeAll: 'Resume all',
      cancelAll: 'Cancel all',
      emptyMessage: 'No downloads in this view',
      newDownload: 'New download',
      audioMp3: 'MP3 Audio',
      videoPrefix: 'Video',
      remainingPrefix: (eta) => `${eta} left`,
      waiting: 'Waiting...',
      completed: 'Completed',
      downloadErrorFallback: 'Download error',
      queuedStatus: 'Queued',
      pausedStatus: 'Paused',
      downloadingStatus: 'Downloading',
      mergingStatus: 'Merging...',
      cancelledStatus: 'Cancelled',
      cancelTitle: 'Cancel download',
      pauseTitle: 'Pause download',
      resumeTitle: 'Resume download',
      retryTitle: 'Retry download',
      removeTitle: 'Remove from list',
      moveToTopTitle: 'Move to top of queue',
      moveUpTitle: 'Move up',
      moveDownTitle: 'Move down',
    },
    library: {
      searchPlaceholder: 'Search your library...',
      filterAll: 'All',
      filterVideos: 'Videos',
      filterAudio: 'Audio',
      groupFlatten: 'Flatten',
      groupByPlaylist: 'By playlist',
      groupCustom: 'Custom',
      singleDownloadsFolder: 'Single downloads',
      allPlaylistsBack: 'All playlists',
      itemsCount: (count) => `${count} ${count === 1 ? 'item' : 'items'}`,
      playPlaylist: 'Play playlist',
      gridViewTitle: 'Grid view',
      listViewTitle: 'List view',
      refreshTitle: 'Refresh',
      folderButton: 'Folder',
      emptySearch: 'No files found with that name',
      emptyLibrary: 'Your library is empty',
      currentFolder: 'Current folder:',
      downloadsFallback: 'Downloads',
      downloadSomething: 'Download something',
      typeAudio: 'Audio',
      typeVideo: 'Video',
      customNewPlaceholder: 'New playlist...',
      customCreate: 'Create',
      customDelete: 'Delete playlist',
      deleteFileTitle: 'Delete file',
      deleteFileConfirm: (title: string) => `Move "${title}" to the Recycle Bin?`,
      deleteFileConfirmBtn: 'Delete',
      holdToDeleteHint: 'Hold 3s',
      selectModeBtn: 'Select',
      selectModeCancel: 'Cancel',
      moveFolderBtn: 'Move to folder',
      moveFolderRoot: 'Main folder',
      missingLyricsBadge: 'No lyrics',
      downloadAllLyricsBtn: (count: number) => `Download lyrics (${count})`,
      downloadingLyricsProgress: (done: number, total: number) => `Lyrics ${done}/${total}...`,
      lyricsBatchTitle: 'Lyrics download results',
      lyricsBatchSummary: (found: number, missing: number) =>
        `${found} downloaded • ${missing} not found`,
      lyricsBatchAllFound: (found: number) => `Done! Downloaded ${found} lyrics.`,
      selectAllBtn: 'Select all',
      selectNoneBtn: 'Deselect all',
      selectCountLabel: (count: number) => `${count} selected`,
      bulkDeleteSelected: (count: number) => `Delete (${count})`,
      deleteFileCancelBtn: 'Cancel',
      customRename: 'Rename playlist',
      customAddTo: 'Add to custom playlist',
      customRemoveFromPlaylist: 'Remove from playlist',
      customEmptyPlaylists: 'You have no custom playlists yet. Create one above or click + on any item.',
      customEmptyTracks: 'This playlist has no available tracks yet.',
      sortLabel: 'Sort',
      sortPlaylistOrder: 'Imported order',
      sortNewest: 'Newest',
      sortOldest: 'Oldest',
      sortName: 'Name',
      sortSize: 'Size',
      editOrderJson: 'Edit order',
      editOrderJsonTitle: 'Edit imported order',
      editOrderJsonHint: 'Drag or use arrows to reorder tracks. Saving updates .downplay-order.json.',
      editOrderJsonSave: 'Save',
      editOrderJsonCancel: 'Cancel',
      editOrderJsonInvalid: 'Invalid JSON: expected an object with non-negative integer values.',
      editOrderJsonSaved: 'Order saved',
      editOrderVisualTab: 'Visual',
      editOrderJsonTab: 'JSON',
      editOrderDragHint: 'Drag to reorder',
      editOrderSortAZ: 'A–Z',
      editOrderReverse: 'Reverse',
      editOrderMoveUp: 'Move up',
      editOrderMoveDown: 'Move down',
    },
    mediaModal: {
      closeTitle: 'Close (Esc)',
      localAudioPlayback: 'Local audio playback',
      noPreview: 'No preview available',
      openFolder: 'Open Folder',
      close: 'Close',
    },
    player: {
      muted: 'Muted',
      pipLabel: 'Picture in Picture',
      unsupportedTitle: 'Unable to play in the built-in viewer',
      unsupportedDesc:
        'This file uses a codec or format not supported by the built-in engine. You can still play it with your system media player (VLC, Windows Media Player, etc.).',
      openWithSystemPlayer: 'Open with System Player',
      pipActiveBadge: 'Floating Window Active',
      pauseTitle: 'Pause (Space)',
      playTitle: 'Play (Space)',
      previousTitle: 'Previous (Shift+P)',
      nextTitle: 'Next (Shift+N)',
      unmuteTitle: 'Unmute (M)',
      muteTitle: 'Mute (M)',
      volumeTitle: (pct) => `Volume: ${pct}%`,
      normalSpeed: 'Normal (1x)',
      pipTitle: 'Picture in Picture (P) - Floating window',
      exitFullscreenTitle: 'Exit fullscreen (F)',
      fullscreenTitle: 'Fullscreen (F)',
      resumePromptQuestion: (time) => `Continue from ${time}?`,
      resumeContinue: 'Continue',
      resumeStartOver: 'Start over',
      shuffleTitle: 'Shuffle',
      repeatOffTitle: 'Repeat: Off',
      repeatAllTitle: 'Repeat playlist',
      repeatOneTitle: 'Repeat track',
      maximizeTitle: 'Maximize player',
      ccTitle: 'Subtitles (CC)',
      ccOff: 'Off',
      lyricsTitle: 'Synced lyrics',
      lyricsLoading: 'Fetching lyrics...',
      lyricsNotFound: 'No synced lyrics found for this track.',
      lyricsFetchBtn: 'Search lyrics',
      lyricsFullscreenTitle: 'Fullscreen lyrics (F)',
      lyricsExitFullscreenTitle: 'Exit fullscreen (Esc)',
      lyricsOffsetMinusTitle: 'Delay lyrics by 0.5s',
      lyricsOffsetPlusTitle: 'Advance lyrics by 0.5s',
      lyricsOffsetResetTitle: 'Reset lyrics offset',
      lyricsManualSearchTitle: 'Search other lyrics on LRCLIB',
      lyricsTranslateTitle: 'Translate lyrics',
      lyricsTranslateOriginal: 'Original',
      lyricsTranslateDual: 'Dual',
      lyricsTranslateOnly: 'Translated',
      lyricsTranslating: 'Translating...',
      lyricsTranslateOffline: 'No internet connection to translate.',
      lyricsImportLrcBtn: 'Import .lrc',
      lyricsSearchPlaceholder: 'Track title or artist...',
      lyricsSearchBtn: 'Search',
      lyricsSearchEmpty: 'No synced lyrics found.',
      lyricsApplyBtn: 'Use',
      switchToAudioLabel: 'Audio',
      switchToVideoLabel: 'Video',
      switchToAudioTitle: 'Switch to audio & lyrics mode (Shift+L)',
      switchToVideoTitle: 'Switch back to video mode (Shift+L)',
      settingsTitle: 'Settings',
      subtitlesMenuLabel: 'Subtitles/CC',
      speedMenuLabel: 'Playback speed',
      qualityMenuLabel: 'Quality',
      subOptionsBtn: 'Options',
      subNoTracks: 'No subtitles available',
      subFontFamily: 'Font family',
      subFontColor: 'Font color',
      subFontSize: 'Font size',
      subBgColor: 'Background color',
      subBgOpacity: 'Background opacity',
      subWindowColor: 'Window color',
      subWindowOpacity: 'Window opacity',
      subEdgeStyle: 'Character edge style',
      subFontOpacity: 'Font opacity',
      subReset: 'Reset',
      qualityAuto: 'Auto',
      subValueLabels: {
        white: 'White',
        yellow: 'Yellow',
        green: 'Green',
        cyan: 'Cyan',
        blue: 'Blue',
        magenta: 'Magenta',
        red: 'Red',
        black: 'Black',
        'mono-serif': 'Monospaced Serif',
        'prop-serif': 'Proportional Serif',
        'mono-sans': 'Monospaced Sans-Serif',
        'prop-sans': 'Proportional Sans-Serif',
        casual: 'Casual',
        cursive: 'Cursive',
        'small-caps': 'Small Caps',
        none: 'None',
        'drop-shadow': 'Drop shadow',
        raised: 'Raised',
        depressed: 'Depressed',
        outline: 'Outline',
      },
    },
    settings: {
      appearanceTitle: 'Appearance',
      appearanceLightActive: 'Light Mode active',
      appearanceDarkActive: 'Dark Mode active',
      appearanceThemeActive: (themeLabel) => `${themeLabel} theme active`,
      appearanceSystemActive: (resolvedLabel) => `System Mode active (${resolvedLabel})`,
      themeTooltip: (label) => `Theme: ${label}`,
      themeSwitchAria: (label) => `Switch theme (current: ${label})`,
      darkLabel: 'Dark',
      lightLabel: 'Light',
      icecreamLabel: 'Ice Cream',
      oledLabel: 'OLED',
      midnightLabel: 'Midnight',
      forestLabel: 'Forest',
      amethystLabel: 'Amethyst',
      systemLabel: 'System',
      languageTitle: 'Language',
      languageSubtitle: 'Choose the interface language',
      languageSpanish: 'Español',
      languageEnglish: 'English',
      resumePlaybackTitle: 'Resume playback',
      resumePlaybackSubtitle: 'Ask to continue where you left off when reopening a video',
      resumeOff: 'Off',
      resumeNonMusic: 'Non-music',
      resumeOn: 'On',
      folderSectionTitle: 'Folder where your downloads are saved',
      systemDownloadsFallback: 'System Downloads folder',
      changeFolder: 'Change folder',
      preferencesTitle: 'Download preferences',
      concurrentLabel: 'Simultaneous downloads',
      unlimited: 'Unlimited',
      concurrentOption: (n) => `${n} ${n === 1 ? 'download at a time' : 'downloads at a time'}`,
      speedLimitLabel: 'Speed limit',
      speedLimitPlaceholder: 'e.g. 10',
      embedMetadataTitle: 'Embed cover art and info in file',
      embedMetadataDesc: 'Includes the thumbnail and title inside the video or audio file',
      sponsorBlockTitle: 'SponsorBlock',
      sponsorBlockSubtitle: 'Automatically strip sponsored segments and non-music intros',
      sponsorBlockOff: 'Off',
      sponsorBlockSponsor: 'Sponsors',
      sponsorBlockMusic: 'Clean Music',
      sponsorBlockAll: 'All',
      cookiesBrowserTitle: 'Browser cookies',
      cookiesBrowserSubtitle: 'Use your browser session for age-restricted videos and private playlists',
      cookiesBrowserNone: 'None',
      cookiesBrowserFirefoxRecommended: 'Firefox (Recommended)',
      cookiesFileTitle: 'cookies.txt file',
      cookiesFileSubtitle: 'Alternative for Edge/Chrome: export your YouTube cookies and select the .txt file',
      cookiesFilePlaceholder: 'No file selected',
      cookiesFilePickBtn: 'Pick .txt',
      cookiesTestBtn: 'Test cookies',
      cookiesTestingBtn: 'Testing...',
      cookiesTestOk: 'Cookies working properly',
      cookiesTestNone: 'Select a browser or a cookies.txt file first.',
      clearWebviewLoginsTitle: 'Saved web logins (Amazon / Apple / Spotify)',
      clearWebviewLoginsSubtitle: 'Clear cookies and signed-in sessions stored inside Down-Play’s built-in WebView.',
      clearWebviewLoginsBtn: 'Clear logins',
      clearWebviewLoginsDone: 'Logins cleared',
      engineTitle: 'Download engine (yt-dlp)',
      engineDesc:
        'Updates automatically on startup, or you can check for updates manually.',
      updatingEngine: 'Updating...',
      updateEngine: 'Update engine',
      engineUpdatedToast: 'Engine updated.',
      engineUpdateErrorToast: 'Could not update yt-dlp.',
      autoSavedHint: 'Changes are saved automatically',
    },
    about: {
      version: (version) => `Version ${version}`,
      descriptionPrefix: 'Simple and fast desktop application to download videos and music from',
      descriptionSuffix:
        'and hundreds of other sites, organize them in your library, and play them effortlessly.',
      technologies: 'Technologies',
      checkUpdates: 'Check for updates',
      checkingUpdates: 'Checking...',
      upToDate: 'You are up to date.',
      updateAvailable: (version) => `Update available: v${version}`,
      installUpdate: 'Download & Install',
      downloadingUpdate: (percent) =>
        percent !== null ? `Downloading update (${percent}%)...` : 'Downloading update...',
      updateInstalled: 'Update installed. Restart the app to finish applying it.',
      restartNow: 'Restart now',
      updateCheckFailed: 'Could not check for updates right now.',
      techDescriptions: {
        rust: 'Internal engine for fast, safe, and efficient downloads.',
        tauri: 'Lightweight desktop packaging with low memory usage.',
        react: 'Interactive user interface and all application views.',
        typescript: 'Structured and type-safe logic to prevent UI bugs.',
        tailwind: 'Visual styling, light/dark themes, and modern accents.',
      },
    },
    importModal: {
      title: 'Import external playlist',
      subtitle: 'Import tracks from Spotify, Amazon Music, Apple Music, Deezer, or CSV/M3U/TXT files.',
      tabUrl: 'Streaming URL',
      tabText: 'File / Text',
      urlPlaceholder: 'https://open.spotify.com/playlist/... or music.amazon.com/playlists/...',
      fetchBtn: 'Load playlist',
      fetching: 'Fetching playlist...',
      supportedSourcesHint: 'Supports public playlists from Spotify, Amazon Music, Apple Music, and Deezer.',
      textPlaceholder: 'Paste Exportify CSV, #EXTM3U, or lines like:\nThe Weeknd - Blinding Lights\nKavinsky - Nightcall',
      pickFileBtn: 'Choose .csv / .m3u / .txt',
      parseTextBtn: 'Parse tracks',
      modeLabel: 'Download & match mode',
      modeAudio: 'Audio (MP3 • YT Music)',
      modeAudioHint: 'Matches clean studio audio ("Artist - Topic") instead of music videos.',
      modeVideo: 'Video (MP4 • Official MV)',
      modeVideoHint: 'Prefers Official Music Videos (M/V, Official Video, VEVO).',
      matchingProgress: (completed, total) => `Matching tracks (${completed} / ${total})...`,
      cancelMatch: 'Cancel matching',
      rematchBtn: 'Re-match',
      folderNameLabel: 'Destination subfolder',
      matchedBadge: 'Matched',
      unmatchedBadge: 'No match',
      selectAll: 'Select all',
      deselectAll: 'Deselect all',
      downloadSelected: (count) => `Download selected (${count})`,
      backToInput: 'Change source',
      truncatedBanner: 'Spotify caps its public embed preview at 100 tracks. To load more tracks: sign in to Spotify or import a CSV/TXT file (Exportify / Tune My Music).',
      truncatedBannerPartial: (loaded, total) =>
        `Loaded ${loaded} of ${total} tracks from this playlist. If tracks are missing, you can import the full list via CSV/TXT from Tune My Music or Soundiiz.`,
      truncatedCsvBtn: 'Import CSV / TXT',
      officialMvBadge: 'Official MV',
      fallbackAudioBadge: 'YT Music',
      alreadyInLibraryBadge: 'In library',
      skipExistingLabel: (count) => `Skip existing (${count})`,
      includeExistingLabel: (count) => `Include existing (${count})`,
      swapMatchBtn: 'Swap',
      pickMatchBtn: 'Pick',
      alternativesTitle: 'Alternate YouTube matches',
      signInAmazonBtn: 'Sign in to Amazon Music',
      signInSpotifyBtn: 'Sign in to Spotify',
      signInAppleBtn: 'Sign in to Apple Music',
      retryLoadBtn: 'Retry',
      incompleteMatchError: (completed, total) =>
        `Matching stopped early at ${completed} of ${total} tracks. Click "Re-match" to retry.`,
      errors: {
        ERR_IMPORT_URL_EMPTY: 'The playlist URL cannot be empty.',
        ERR_IMPORT_URL_INVALID: 'Invalid URL.',
        ERR_IMPORT_URL_HTTPS_ONLY: 'Only secure HTTPS links are allowed.',
        ERR_IMPORT_URL_CREDENTIALS: 'The URL must not contain credentials.',
        ERR_IMPORT_URL_LOCAL_BLOCKED: 'IP addresses and local hosts are not allowed.',
        ERR_IMPORT_UNSUPPORTED_SOURCE:
          'Unsupported source. Use public links from Spotify, Amazon Music, Apple Music, or Deezer.',
        ERR_IMPORT_SPOTIFY_PATH: 'The Spotify link must point to a public playlist or album.',
        ERR_IMPORT_AMAZON_PATH: 'The Amazon Music link must point to a public playlist or album.',
        ERR_IMPORT_APPLE_PATH: 'The Apple Music link must point to a public playlist or album.',
        ERR_IMPORT_DEEZER_PATH: 'The Deezer link must point to a public playlist or album.',
        ERR_AMAZON_AUTH_REQUIRED:
          'Amazon Music requires signing in or account verification to view this playlist. Click "Sign in to Amazon Music" below and select your profile, or export it to CSV/TXT via Tune My Music or Soundiiz and import it in the File / Text tab.',
        ERR_AMAZON_EMPTY_PLAYLIST:
          'Amazon Music did not expose public tracks for this link (it may be private, region-restricted, or require verification). If it is private, click "Sign in to Amazon Music" below and select your profile, or export it to CSV/TXT via Tune My Music or Soundiiz and import it in the File / Text tab.',
        ERR_AMAZON_TIMEOUT:
          'Timed out loading the Amazon Music playlist. Please try again, or import it as CSV/TXT via Tune My Music or Soundiiz.',
        ERR_AMAZON_WEBVIEW_CLOSED:
          'The hidden Amazon Music viewer closed before finishing.',
        ERR_AMAZON_WEBVIEW_INIT: 'Could not open the hidden Amazon Music viewer.',
        ERR_AMAZON_INVALID_URL: 'Invalid Amazon Music URL.',
        ERR_AMAZON_PARSE_FAILED: 'Could not read the extracted Amazon Music playlist data.',
        ERR_SPOTIFY_AUTH_REQUIRED:
          'Spotify asked to sign in or this playlist is private. Sign in and click "Retry".',
        ERR_SPOTIFY_PRIVATE_OR_EMPTY:
          'Could not read public tracks from this Spotify link (it may be empty or private). If it is private, click "Sign in to Spotify" below and then "Retry", or import it as CSV/TXT in the File / Text tab.',
        ERR_SPOTIFY_TIMEOUT: 'Timed out loading the Spotify playlist.',
        ERR_SPOTIFY_WEBVIEW_CLOSED: 'The hidden Spotify viewer closed before finishing.',
        ERR_SPOTIFY_WEBVIEW_INIT: 'Could not open the hidden Spotify viewer.',
        ERR_SPOTIFY_INVALID_URL: 'Invalid Spotify URL.',
        ERR_SPOTIFY_PARSE_FAILED: 'Could not read the extracted Spotify playlist data.',
        ERR_DEEZER_EMPTY: 'The public Deezer playlist contains no visible tracks.',
        ERR_APPLE_EMPTY:
          'No public tracks were found on the Apple Music page (it may be private or require verification). If it is private, click "Sign in to Apple Music" below, or export it to CSV/TXT via Tune My Music or Soundiiz and import it in the File / Text tab.',
        ERR_APPLE_AUTH_REQUIRED:
          'Apple Music requires signing in or account verification to view this playlist. Click "Sign in to Apple Music" below, or export it to CSV/TXT via Tune My Music or Soundiiz and import it in the File / Text tab.',
        ERR_APPLE_TIMEOUT: 'Timed out loading the Apple Music playlist.',
        ERR_APPLE_WEBVIEW_CLOSED: 'The hidden Apple Music viewer closed before finishing.',
        ERR_APPLE_WEBVIEW_INIT: 'Could not open the hidden Apple Music viewer.',
        ERR_APPLE_INVALID_URL: 'Invalid Apple Music URL.',
        ERR_APPLE_PARSE_FAILED: 'Could not read the extracted Apple Music playlist data.',
        ERR_TEXT_EMPTY: 'The playlist file or text is empty.',
        ERR_TEXT_NO_TRACKS: 'Could not extract any tracks from the provided text.',
        genericImport: 'Error importing playlist',
        genericParse: 'Error parsing tracks',
        genericMatch: 'Error matching tracks',
      },
    },
  },
  zh,
  hi,
  ar,
  fr,
  pt,
  ko,
  ja,
};
