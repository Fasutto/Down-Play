import type { Language } from '../types';

export type AppErrorCode =
  | 'ERR_NO_INTERNET'
  | 'ERR_TIMEOUT'
  | 'ERR_SSL_FAILED'
  | 'ERR_COOKIE_LOCKED'
  | 'ERR_PLAYLIST_AUTH'
  | 'ERR_YT_AUTH_REQUIRED'
  | 'ERR_AUTH_REQUIRED'
  | 'ERR_YT_BLOCKED'
  | 'ERR_RATE_LIMITED'
  | 'ERR_FORMAT_UNAVAILABLE'
  | 'ERR_GEO_RESTRICTED'
  | 'ERR_VIDEO_UNAVAILABLE'
  | 'ERR_NOT_FOUND'
  | 'ERR_FORBIDDEN'
  | 'ERR_FORBIDDEN_GENERIC'
  | 'ERR_UNSUPPORTED_URL'
  | 'ERR_UNREACHABLE_URL'
  | 'ERR_DISK_FULL'
  | 'ERR_ENGINE_IO'
  | 'ERR_GENERIC_DOWNLOAD';

const ERROR_MESSAGES: Record<Language, Record<AppErrorCode, string>> = {
  en: {
    ERR_NO_INTERNET: 'No internet connection. Check your network and try again.',
    ERR_TIMEOUT: 'Connection timed out. Check your internet and try again.',
    ERR_SSL_FAILED: 'Secure connection (SSL) failed. Check the link or your network.',
    ERR_COOKIE_LOCKED: 'Browser cookies could not be read. Sign in or pick a different browser in Settings.',
    ERR_PLAYLIST_AUTH: 'Could not load playlist. Check the link or sign in via Settings.',
    ERR_YT_AUTH_REQUIRED: 'YouTube requires sign-in to access this video.',
    ERR_AUTH_REQUIRED: 'This video is private or requires authentication on the source site.',
    ERR_YT_BLOCKED: 'YouTube temporarily blocked this request. Try again or sign in.',
    ERR_RATE_LIMITED: 'Too many requests (429). Wait a moment and try again.',
    ERR_FORMAT_UNAVAILABLE: 'Selected quality or format is not available for this video.',
    ERR_GEO_RESTRICTED: 'This video is not available in your region.',
    ERR_VIDEO_UNAVAILABLE: 'This video is unavailable or has been removed.',
    ERR_NOT_FOUND: 'Page not found (404). Check that the link is valid.',
    ERR_FORBIDDEN: 'Access denied (403). Sign in or update yt-dlp in Settings.',
    ERR_FORBIDDEN_GENERIC: 'Access denied (403). Please retry or sign in on the source site.',
    ERR_UNSUPPORTED_URL: 'This link is not supported.',
    ERR_UNREACHABLE_URL: 'Could not open this link. Check that the URL is valid.',
    ERR_DISK_FULL: 'Not enough storage space on your device.',
    ERR_ENGINE_IO: 'Temporary download engine error. Please try again.',
    ERR_GENERIC_DOWNLOAD: 'Could not complete the download. Please try again.',
  },
  es: {
    ERR_NO_INTERNET: 'Sin conexión a internet. Verifica tu red e inténtalo de nuevo.',
    ERR_TIMEOUT: 'Se agotó el tiempo de conexión. Revisa tu internet e inténtalo de nuevo.',
    ERR_SSL_FAILED: 'Error de conexión segura (SSL). Revisa el enlace o tu red.',
    ERR_COOKIE_LOCKED: 'No se pudieron leer las cookies del navegador. Inicia sesión o prueba otro navegador en Ajustes.',
    ERR_PLAYLIST_AUTH: 'No se pudo cargar la playlist. Revisa el enlace o inicia sesión en Ajustes.',
    ERR_YT_AUTH_REQUIRED: 'YouTube requiere iniciar sesión para acceder a este video.',
    ERR_AUTH_REQUIRED: 'Este video es privado o requiere iniciar sesión en el sitio de origen.',
    ERR_YT_BLOCKED: 'YouTube bloqueó temporalmente la solicitud. Intenta de nuevo o inicia sesión.',
    ERR_RATE_LIMITED: 'Demasiadas solicitudes (429). Espera un momento e inténtalo de nuevo.',
    ERR_FORMAT_UNAVAILABLE: 'La calidad o formato seleccionado no está disponible para este video.',
    ERR_GEO_RESTRICTED: 'Este video no está disponible en tu región.',
    ERR_VIDEO_UNAVAILABLE: 'Este video no está disponible o fue eliminado.',
    ERR_NOT_FOUND: 'Página no encontrada (404). Verifica que el enlace sea válido.',
    ERR_FORBIDDEN: 'Acceso denegado (403). Inicia sesión o actualiza yt-dlp en Ajustes.',
    ERR_FORBIDDEN_GENERIC: 'Acceso denegado (403). Intenta de nuevo o inicia sesión en el sitio de origen.',
    ERR_UNSUPPORTED_URL: 'Este enlace no es compatible.',
    ERR_UNREACHABLE_URL: 'No se pudo acceder a este enlace. Verifica que sea válido.',
    ERR_DISK_FULL: 'No hay suficiente espacio de almacenamiento en tu dispositivo.',
    ERR_ENGINE_IO: 'Error temporal del motor de descargas. Inténtalo de nuevo.',
    ERR_GENERIC_DOWNLOAD: 'No se pudo completar la descarga. Inténtalo de nuevo.',
  },
  pt: {
    ERR_NO_INTERNET: 'Sem conexão com a internet. Verifique sua rede e tente novamente.',
    ERR_TIMEOUT: 'Tempo de conexão esgotado. Verifique sua internet e tente novamente.',
    ERR_SSL_FAILED: 'Falha na conexão segura (SSL). Verifique o link ou sua rede.',
    ERR_COOKIE_LOCKED: 'Não foi possível ler os cookies. Faça login novamente em Configurações.',
    ERR_PLAYLIST_AUTH: 'Não foi possível carregar a playlist. Verifique o link ou faça login em Configurações.',
    ERR_YT_AUTH_REQUIRED: 'O YouTube exige login para acessar este vídeo.',
    ERR_AUTH_REQUIRED: 'Este vídeo é privado ou exige autenticação no site de origem.',
    ERR_YT_BLOCKED: 'O YouTube bloqueou temporariamente a solicitação. Tente novamente ou faça login.',
    ERR_RATE_LIMITED: 'Muitas solicitações (429). Aguarde um momento e tente novamente.',
    ERR_FORMAT_UNAVAILABLE: 'A qualidade ou formato selecionado não está disponível para este vídeo.',
    ERR_GEO_RESTRICTED: 'Este vídeo não está disponível na sua região.',
    ERR_VIDEO_UNAVAILABLE: 'Este vídeo está indisponível ou foi removido.',
    ERR_NOT_FOUND: 'Página não encontrada (404). Verifique se o link é válido.',
    ERR_FORBIDDEN: 'Acesso negado (403). Faça login ou atualize o yt-dlp em Configurações.',
    ERR_FORBIDDEN_GENERIC: 'Acesso negado (403). Tente novamente ou faça login no site de origem.',
    ERR_UNSUPPORTED_URL: 'Este link não é suportado.',
    ERR_UNREACHABLE_URL: 'Não foi possível acessar este link. Verifique se a URL é válida.',
    ERR_DISK_FULL: 'Espaço de armazenamento insuficiente no dispositivo.',
    ERR_ENGINE_IO: 'Erro temporário no motor de download. Tente novamente.',
    ERR_GENERIC_DOWNLOAD: 'Não foi possível concluir o download. Tente novamente.',
  },
  fr: {
    ERR_NO_INTERNET: 'Aucune connexion internet. Vérifiez votre réseau et réessayez.',
    ERR_TIMEOUT: 'Délai de connexion dépassé. Vérifiez votre réseau et réessayez.',
    ERR_SSL_FAILED: 'Échec de la connexion sécurisée (SSL). Vérifiez le lien ou le réseau.',
    ERR_COOKIE_LOCKED: 'Impossible de lire les cookies. Reconnectez-vous dans Paramètres.',
    ERR_PLAYLIST_AUTH: 'Impossible de charger la playlist. Vérifiez le lien ou connectez-vous dans Paramètres.',
    ERR_YT_AUTH_REQUIRED: 'YouTube nécessite une connexion pour accéder à cette vidéo.',
    ERR_AUTH_REQUIRED: 'Cette vidéo est privée ou nécessite une connexion sur le site source.',
    ERR_YT_BLOCKED: 'YouTube a temporairement bloqué cette requête. Réessayez ou connectez-vous.',
    ERR_RATE_LIMITED: 'Trop de requêtes (429). Patientez un instant et réessayez.',
    ERR_FORMAT_UNAVAILABLE: 'La qualité ou le format sélectionné est indisponible pour cette vidéo.',
    ERR_GEO_RESTRICTED: 'Cette vidéo n’est pas disponible dans votre région.',
    ERR_VIDEO_UNAVAILABLE: 'Cette vidéo est indisponible ou a été supprimée.',
    ERR_NOT_FOUND: 'Page introuvable (404). Vérifiez que le lien est valide.',
    ERR_FORBIDDEN: 'Accès refusé (403). Connectez-vous ou mettez à jour yt-dlp dans Paramètres.',
    ERR_FORBIDDEN_GENERIC: 'Accès refusé (403). Réessayez ou connectez-vous sur le site source.',
    ERR_UNSUPPORTED_URL: 'Ce lien n’est pas pris en charge.',
    ERR_UNREACHABLE_URL: 'Impossible d’ouvrir ce lien. Vérifiez que l’URL est valide.',
    ERR_DISK_FULL: 'Espace de stockage insuffisant sur votre appareil.',
    ERR_ENGINE_IO: 'Erreur temporaire du moteur de téléchargement. Veuillez réessayer.',
    ERR_GENERIC_DOWNLOAD: 'Impossible de terminer le téléchargement. Veuillez réessayer.',
  },
  ja: {
    ERR_NO_INTERNET: 'インターネット接続がありません。ネットワークを確認して再試行してください。',
    ERR_TIMEOUT: '接続がタイムアウトしました。ネットワークを確認して再試行してください。',
    ERR_SSL_FAILED: '安全な接続（SSL）に失敗しました。リンクまたはネットワークを確認してください。',
    ERR_COOKIE_LOCKED: 'Cookie を読み取れませんでした。設定から再ログインしてください。',
    ERR_PLAYLIST_AUTH: 'プレイリストを読み込めませんでした。リンクを確認するか設定からログインしてください。',
    ERR_YT_AUTH_REQUIRED: 'この動画にアクセスするには YouTube へのログインが必要です。',
    ERR_AUTH_REQUIRED: 'この動画は非公開または元のサイトでの認証が必要です。',
    ERR_YT_BLOCKED: 'YouTube がリクエストを一時的にブロックしました。再試行するかログインしてください。',
    ERR_RATE_LIMITED: 'リクエストが多すぎます（429）。しばらく待ってから再試行してください。',
    ERR_FORMAT_UNAVAILABLE: '選択した画質または形式はこの動画では利用できません。',
    ERR_GEO_RESTRICTED: 'この動画はお住まいの地域では利用できません。',
    ERR_VIDEO_UNAVAILABLE: 'この動画は利用できないか削除されています。',
    ERR_NOT_FOUND: 'ページが見つかりません（404）。リンクを確認してください。',
    ERR_FORBIDDEN: 'アクセスが拒否されました（403）。ログインするか設定から yt-dlp を更新してください。',
    ERR_FORBIDDEN_GENERIC: 'アクセスが拒否されました（403）。再試行するか元のサイトにログインしてください。',
    ERR_UNSUPPORTED_URL: 'このリンクには対応していません。',
    ERR_UNREACHABLE_URL: 'このリンクにアクセスできませんでした。URL を確認してください。',
    ERR_DISK_FULL: 'デバイスの空き容量が不足しています。',
    ERR_ENGINE_IO: 'ダウンロードエンジンの一時的なエラーです。もう一度お試しください。',
    ERR_GENERIC_DOWNLOAD: 'ダウンロードを完了できませんでした。もう一度お試しください。',
  },
  ko: {
    ERR_NO_INTERNET: '인터넷에 연결되어 있지 않습니다. 네트워크를 확인하고 다시 시도하세요.',
    ERR_TIMEOUT: '연결 시간이 초과되었습니다. 인터넷 상태를 확인하고 다시 시도하세요.',
    ERR_SSL_FAILED: '보안 연결(SSL)에 실패했습니다. 링크나 네트워크를 확인하세요.',
    ERR_COOKIE_LOCKED: '쿠키를 읽을 수 없습니다. 설정에서 다시 로그인하세요.',
    ERR_PLAYLIST_AUTH: '재생목록을 불러올 수 없습니다. 링크를 확인하거나 설정에서 로그인하세요.',
    ERR_YT_AUTH_REQUIRED: '이 동영상에 접근하려면 YouTube 로그인이 필요합니다.',
    ERR_AUTH_REQUIRED: '이 동영상은 비공개이거나 원본 사이트의 로그인이 필요합니다.',
    ERR_YT_BLOCKED: 'YouTube가 요청을 일시적으로 차단했습니다. 다시 시도하거나 로그인하세요.',
    ERR_RATE_LIMITED: '요청이 너무 많습니다(429). 잠시 후 다시 시도하세요.',
    ERR_FORMAT_UNAVAILABLE: '선택한 화질이나 형식은 이 동영상에서 사용할 수 없습니다.',
    ERR_GEO_RESTRICTED: '이 동영상은 현재 지역에서 시청할 수 없습니다.',
    ERR_VIDEO_UNAVAILABLE: '이 동영상은 사용할 수 없거나 삭제되었습니다.',
    ERR_NOT_FOUND: '페이지를 찾을 수 없습니다(404). 링크가 올바른지 확인하세요.',
    ERR_FORBIDDEN: '접근이 거부되었습니다(403). 로그인하거나 설정에서 yt-dlp를 업데이트하세요.',
    ERR_FORBIDDEN_GENERIC: '접근이 거부되었습니다(403). 다시 시도하거나 원본 사이트에 로그인하세요.',
    ERR_UNSUPPORTED_URL: '지원하지 않는 링크입니다.',
    ERR_UNREACHABLE_URL: '링크에 접근할 수 없습니다. URL이 올바른지 확인하세요.',
    ERR_DISK_FULL: '기기의 저장 공간이 부족합니다.',
    ERR_ENGINE_IO: '다운로드 엔진의 일시적인 오류입니다. 다시 시도해 주세요.',
    ERR_GENERIC_DOWNLOAD: '다운로드를 완료하지 못했습니다. 다시 시도해 주세요.',
  },
  zh: {
    ERR_NO_INTERNET: '无网络连接。请检查网络后重试。',
    ERR_TIMEOUT: '连接超时。请检查网络后重试。',
    ERR_SSL_FAILED: '安全连接 (SSL) 失败。请检查链接或网络。',
    ERR_COOKIE_LOCKED: '无法读取 Cookie。请在设置中重新登录。',
    ERR_PLAYLIST_AUTH: '无法加载播放列表。请检查链接或在设置中登录。',
    ERR_YT_AUTH_REQUIRED: '需要登录 YouTube 才能访问此视频。',
    ERR_AUTH_REQUIRED: '此视频为私密视频或需要在原网站登录。',
    ERR_YT_BLOCKED: 'YouTube 暂时拦截了此请求。请重试或登录。',
    ERR_RATE_LIMITED: '请求过于频繁 (429)。请稍后再试。',
    ERR_FORMAT_UNAVAILABLE: '此视频不支持所选画质或格式。',
    ERR_GEO_RESTRICTED: '此视频在您所在的地区不可用。',
    ERR_VIDEO_UNAVAILABLE: '此视频不可用或已被删除。',
    ERR_NOT_FOUND: '未找到页面 (404)。请检查链接是否有效。',
    ERR_FORBIDDEN: '访问被拒绝 (403)。请登录或在设置中更新 yt-dlp。',
    ERR_FORBIDDEN_GENERIC: '访问被拒绝 (403)。请重试或在原网站登录。',
    ERR_UNSUPPORTED_URL: '不支持此链接。',
    ERR_UNREACHABLE_URL: '无法访问此链接。请检查网址是否正确。',
    ERR_DISK_FULL: '设备存储空间不足。',
    ERR_ENGINE_IO: '下载引擎发生临时错误，请重试。',
    ERR_GENERIC_DOWNLOAD: '无法完成下载，请重试。',
  },
  hi: {
    ERR_NO_INTERNET: 'इंटरनेट कनेक्शन नहीं है। अपना नेटवर्क जांचें और पुनः प्रयास करें।',
    ERR_TIMEOUT: 'कनेक्शन का समय समाप्त हो गया। इंटरनेट जांचें और पुनः प्रयास करें।',
    ERR_SSL_FAILED: 'सुरक्षित कनेक्शन (SSL) विफल रहा। लिंक या नेटवर्क जांचें।',
    ERR_COOKIE_LOCKED: 'कुकीज़ पढ़ी नहीं जा सकीं। सेटिंग्स में फिर से साइन इन करें।',
    ERR_PLAYLIST_AUTH: 'प्लेलिस्ट लोड नहीं हो सकी। लिंक जांचें या सेटिंग्स में साइन इन करें।',
    ERR_YT_AUTH_REQUIRED: 'इस वीडियो को एक्सेस करने के लिए YouTube में साइन इन आवश्यक है।',
    ERR_AUTH_REQUIRED: 'यह वीडियो निजी है या स्रोत साइट पर लॉगिन की आवश्यकता है।',
    ERR_YT_BLOCKED: 'YouTube ने इस अनुरोध को अस्थायी रूप से ब्लॉक किया है। फिर प्रयास करें या साइन इन करें।',
    ERR_RATE_LIMITED: 'बहुत अधिक अनुरोध (429)। थोड़ी देर बाद पुनः प्रयास करें।',
    ERR_FORMAT_UNAVAILABLE: 'चुनी गई गुणवत्ता या प्रारूप इस वीडियो के लिए उपलब्ध नहीं है।',
    ERR_GEO_RESTRICTED: 'यह वीडियो आपके क्षेत्र में उपलब्ध नहीं है।',
    ERR_VIDEO_UNAVAILABLE: 'यह वीडियो उपलब्ध नहीं है या हटा दिया गया है।',
    ERR_NOT_FOUND: 'पेज नहीं मिला (404)। लिंक की जांच करें।',
    ERR_FORBIDDEN: 'पहुंच अस्वीकृत (403)। साइन इन करें या सेटिंग्स में yt-dlp अपडेट करें।',
    ERR_FORBIDDEN_GENERIC: 'पहुंच अस्वीकृत (403)। पुनः प्रयास करें या स्रोत साइट पर साइन इन करें।',
    ERR_UNSUPPORTED_URL: 'यह लिंक समर्थित नहीं है।',
    ERR_UNREACHABLE_URL: 'इस लिंक तक नहीं पहुंचा जा सका। URL की जांच करें।',
    ERR_DISK_FULL: 'डिवाइस में पर्याप्त स्टोरेज स्थान नहीं है।',
    ERR_ENGINE_IO: 'डाउनलोड इंजन में अस्थायी त्रुटि हुई। कृपया पुनः प्रयास करें।',
    ERR_GENERIC_DOWNLOAD: 'डाउनलोड पूरा नहीं हो सका। कृपया पुनः प्रयास करें।',
  },
  ar: {
    ERR_NO_INTERNET: 'لا يوجد اتصال بالإنترنت. تحقق من الشبكة وحاول مرة أخرى.',
    ERR_TIMEOUT: 'انتهت مهلة الاتصال. تحقق من الإنترنت وحاول مرة أخرى.',
    ERR_SSL_FAILED: 'فشل الاتصال الآمن (SSL). تحقق من الرابط أو الشبكة.',
    ERR_COOKIE_LOCKED: 'تعذر قراءة ملفات تعريف الارتباط. سجل الدخول مجدداً من الإعدادات.',
    ERR_PLAYLIST_AUTH: 'تعذر تحميل قائمة التشغيل. تحقق من الرابط أو سجل الدخول من الإعدادات.',
    ERR_YT_AUTH_REQUIRED: 'يتطلب YouTube تسجيل الدخول للوصول إلى هذا الفيديو.',
    ERR_AUTH_REQUIRED: 'هذا الفيديو خاص أو يتطلب تسجيل الدخول في الموقع المصدر.',
    ERR_YT_BLOCKED: 'حظر YouTube هذا الطلب مؤقتاً. حاول مجدداً أو سجل الدخول.',
    ERR_RATE_LIMITED: 'طلبات كثيرة جداً (429). انتظر لحظة وحاول مجدداً.',
    ERR_FORMAT_UNAVAILABLE: 'الجودة أو الصيغة المحددة غير متوفرة لهذا الفيديو.',
    ERR_GEO_RESTRICTED: 'هذا الفيديو غير متاح في منطقتك.',
    ERR_VIDEO_UNAVAILABLE: 'هذا الفيديو غير متاح أو تمت إزالته.',
    ERR_NOT_FOUND: 'الصفحة غير موجودة (404). تحقق من صحة الرابط.',
    ERR_FORBIDDEN: 'تم رفض الوصول (403). سجل الدخول أو حدّث yt-dlp من الإعدادات.',
    ERR_FORBIDDEN_GENERIC: 'تم رفض الوصول (403). حاول مجدداً أو سجل الدخول في الموقع المصدر.',
    ERR_UNSUPPORTED_URL: 'هذا الرابط غير مدعوم.',
    ERR_UNREACHABLE_URL: 'تعذر الوصول إلى هذا الرابط. تحقق من صحته.',
    ERR_DISK_FULL: 'لا توجد مساحة تخزين كافية على جهازك.',
    ERR_ENGINE_IO: 'حدث خطأ مؤقت في محرك التنزيل. يرجى المحاولة مرة أخرى.',
    ERR_GENERIC_DOWNLOAD: 'تعذر إكمال التنزيل. يرجى المحاولة مرة أخرى.',
  },
};

const KNOWN_CODES = new Set<string>(Object.keys(ERROR_MESSAGES.en));

const YOUTUBE_HOST_RE = /(?:^|\.)(?:youtube\.com|youtu\.be|youtube-nocookie\.com)$/i;
const NON_YOUTUBE_EXTRACTOR_RE =
  /\b(?:tiktok|instagram|twitter|x\.com|facebook|fb\.watch|reddit|vimeo|twitch|soundcloud|bilibili|dailymotion|pinterest|threads\.net|bsky\.app)\b/i;

export function isYouTubeUrl(url?: string): boolean {
  if (!url || !url.trim()) return false;
  try {
    const host = new URL(url.trim()).hostname.toLowerCase();
    return YOUTUBE_HOST_RE.test(host);
  } catch {
    return /youtu\.be|youtube\.com/i.test(url);
  }
}

function isNonYouTubeContext(rawLower: string, sourceUrl?: string): boolean {
  if (sourceUrl && sourceUrl.trim()) {
    return !isYouTubeUrl(sourceUrl);
  }
  if (rawLower.includes('youtube') || rawLower.includes('youtu.be')) {
    return false;
  }
  return NON_YOUTUBE_EXTRACTOR_RE.test(rawLower);
}

export function classifyAppError(raw: string, sourceUrl?: string): AppErrorCode | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  const nonYouTube = isNonYouTubeContext(lower, sourceUrl);

  if (KNOWN_CODES.has(trimmed)) {
    const code = trimmed as AppErrorCode;
    if (nonYouTube) {
      if (code === 'ERR_FORBIDDEN') return 'ERR_FORBIDDEN_GENERIC';
      if (code === 'ERR_YT_AUTH_REQUIRED') return 'ERR_AUTH_REQUIRED';
      if (code === 'ERR_YT_BLOCKED') return 'ERR_GENERIC_DOWNLOAD';
    }
    return code;
  }
  const prefixed = /^(ERR_[A-Z0-9_]+)/.exec(trimmed);
  if (prefixed && KNOWN_CODES.has(prefixed[1])) {
    const code = prefixed[1] as AppErrorCode;
    if (nonYouTube) {
      if (code === 'ERR_FORBIDDEN') return 'ERR_FORBIDDEN_GENERIC';
      if (code === 'ERR_YT_AUTH_REQUIRED') return 'ERR_AUTH_REQUIRED';
      if (code === 'ERR_YT_BLOCKED') return 'ERR_GENERIC_DOWNLOAD';
    }
    return code;
  }

  if (
    lower.includes('no internet') ||
    lower.includes('offline') ||
    lower.includes('no address associated with hostname') ||
    lower.includes('getaddrinfo failed') ||
    lower.includes('failed to resolve') ||
    lower.includes('failed to lookup address') ||
    lower.includes('name or service not known') ||
    lower.includes('temporary failure in name resolution') ||
    lower.includes('nodename nor servname') ||
    lower.includes('network is unreachable') ||
    lower.includes('no route to host') ||
    lower.includes('[errno 7]') ||
    lower.includes('[errno 101]') ||
    lower.includes('dns error') ||
    lower.includes('error sending request') ||
    lower.includes('failed to fetch')
  ) {
    return 'ERR_NO_INTERNET';
  }
  if (lower.includes('timed out') || lower.includes('connect timeout') || lower.includes('timeout')) {
    return 'ERR_TIMEOUT';
  }
  if (lower.includes('ssl:') || lower.includes('[ssl:') || lower.includes('unexpected_eof') || lower.includes('certificate verify')) {
    return 'ERR_SSL_FAILED';
  }
  if (lower.includes('cookie database') || lower.includes('failed to decrypt') || lower.includes('dpapi')) {
    return 'ERR_COOKIE_LOCKED';
  }
  if (lower.includes('playlists that require authentication') || lower.includes('could not load playlist')) {
    return 'ERR_PLAYLIST_AUTH';
  }
  if (
    lower.includes('sign in to confirm') ||
    lower.includes('not a bot') ||
    lower.includes('private video') ||
    lower.includes('members-only') ||
    lower.includes('confirm your age') ||
    lower.includes('sign in to youtube') ||
    lower.includes('login required') ||
    lower.includes('log in for access') ||
    lower.includes('not be comfortable for some audiences') ||
    lower.includes('use --cookies-from-browser') ||
    lower.includes('use --cookies for the authentication') ||
    lower.includes('sign in to view') ||
    lower.includes('must be logged in') ||
    lower.includes('account required') ||
    lower.includes('private account') ||
    lower.includes('private post') ||
    lower.includes('age-restricted') ||
    lower.includes('requires authentication')
  ) {
    return nonYouTube ? 'ERR_AUTH_REQUIRED' : 'ERR_YT_AUTH_REQUIRED';
  }
  if (
    lower.includes('needs to be reloaded') ||
    lower.includes('failed to extract any player response') ||
    lower.includes('youtube blocked')
  ) {
    return nonYouTube ? 'ERR_GENERIC_DOWNLOAD' : 'ERR_YT_BLOCKED';
  }
  if (lower.includes('429') || lower.includes('too many requests') || lower.includes('rate limited')) {
    return 'ERR_RATE_LIMITED';
  }
  if (lower.includes('requested format is not available') || lower.includes('selected quality or format')) {
    return 'ERR_FORMAT_UNAVAILABLE';
  }
  if (lower.includes('not made this video available in your country') || lower.includes('not available in your region') || (lower.includes('geo') && lower.includes('restrict'))) {
    return 'ERR_GEO_RESTRICTED';
  }
  if (lower.includes('video unavailable') || lower.includes('has been removed')) {
    return 'ERR_VIDEO_UNAVAILABLE';
  }
  if (lower.includes('404') || lower.includes('page not found')) {
    return 'ERR_NOT_FOUND';
  }
  if (lower.includes('403') || lower.includes('forbidden') || lower.includes('access denied')) {
    return nonYouTube ? 'ERR_FORBIDDEN_GENERIC' : 'ERR_FORBIDDEN';
  }
  if (lower.includes('unsupported url') || lower.includes('url is not supported')) {
    return 'ERR_UNSUPPORTED_URL';
  }
  if (
    lower.includes('unable to download webpage') ||
    lower.includes('unable to download api page') ||
    lower.includes('could not access this url') ||
    lower.includes('could not reach this website')
  ) {
    return 'ERR_UNREACHABLE_URL';
  }
  if (lower.includes('no space left') || lower.includes('enospc') || lower.includes('disk full')) {
    return 'ERR_DISK_FULL';
  }
  if (
    lower.includes('i/o operation on closed file') ||
    lower.includes('broken pipe') ||
    lower.includes('[errno 32]') ||
    lower.includes('yt-dlp finalizó con código') ||
    lower.includes('descarga finalizó con código') ||
    lower.includes('no se pudo ejecutar yt-dlp') ||
    lower.includes('yt-dlp execution failed')
  ) {
    return 'ERR_ENGINE_IO';
  }

  return null;
}

const RAW_INTERNAL_TRACE_RE =
  /traceback|exception|at com\.|at java\.|at androidx\.|errno\s*-?\d+|valueerror|typeerror|oserror|urllib|socket\.|http\.client|yt_dlp|panicked at|exit status/i;

export function localizeAppError(
  raw: unknown,
  language: Language = 'en',
  fallbackCode: AppErrorCode = 'ERR_GENERIC_DOWNLOAD',
  sourceUrl?: string
): string {
  const dict = ERROR_MESSAGES[language] || ERROR_MESSAGES.en;
  const text =
    typeof raw === 'string'
      ? raw.trim()
      : raw && typeof raw === 'object' && 'message' in raw
        ? String((raw as { message?: unknown }).message ?? '').trim()
        : '';

  if (!text) return dict[fallbackCode];

  const code = classifyAppError(text, sourceUrl);
  if (code) return dict[code];

  if (RAW_INTERNAL_TRACE_RE.test(text) || text.length > 160 || text.includes('\n')) {
    return dict[fallbackCode];
  }

  return dict[fallbackCode];
}

export interface AuthPromptTarget {
  domain: string;
  label: string;
  loginUrl: string;
}

const KNOWN_SITE_AUTH: readonly {
  match: (host: string) => boolean;
  domain: string;
  label: string;
  loginUrl: string;
}[] = [
  {
    match: (h) => h === 'youtu.be' || h === 'youtube.com' || h.endsWith('.youtube.com'),
    domain: 'youtube.com',
    label: 'YouTube',
    loginUrl: 'https://accounts.google.com/ServiceLogin?service=youtube',
  },
  {
    match: (h) => h === 'tiktok.com' || h.endsWith('.tiktok.com'),
    domain: 'tiktok.com',
    label: 'TikTok',
    loginUrl: 'https://www.tiktok.com/login',
  },
  {
    match: (h) => h === 'instagram.com' || h.endsWith('.instagram.com'),
    domain: 'instagram.com',
    label: 'Instagram',
    loginUrl: 'https://www.instagram.com/accounts/login/',
  },
  {
    match: (h) => h === 'x.com' || h.endsWith('.x.com') || h === 'twitter.com' || h.endsWith('.twitter.com'),
    domain: 'x.com',
    label: 'X',
    loginUrl: 'https://x.com/i/flow/login',
  },
  {
    match: (h) => h === 'fb.watch' || h === 'facebook.com' || h.endsWith('.facebook.com'),
    domain: 'facebook.com',
    label: 'Facebook',
    loginUrl: 'https://www.facebook.com/login/',
  },
  {
    match: (h) => h === 'reddit.com' || h.endsWith('.reddit.com'),
    domain: 'reddit.com',
    label: 'Reddit',
    loginUrl: 'https://www.reddit.com/login/',
  },
  {
    match: (h) => h === 'twitch.tv' || h.endsWith('.twitch.tv'),
    domain: 'twitch.tv',
    label: 'Twitch',
    loginUrl: 'https://www.twitch.tv/login',
  },
  {
    match: (h) => h === 'vimeo.com' || h.endsWith('.vimeo.com'),
    domain: 'vimeo.com',
    label: 'Vimeo',
    loginUrl: 'https://vimeo.com/log_in',
  },
];

function extractRootDomain(host: string): string {
  const parts = host.split('.').filter(Boolean);
  if (parts.length <= 2) return host;
  return parts.slice(-2).join('.');
}

function isAuthErrorCode(code: AppErrorCode | null): boolean {
  return (
    code === 'ERR_AUTH_REQUIRED' ||
    code === 'ERR_YT_AUTH_REQUIRED' ||
    code === 'ERR_YT_BLOCKED' ||
    code === 'ERR_FORBIDDEN' ||
    code === 'ERR_COOKIE_LOCKED'
  );
}

export function detectAuthPromptTarget(
  rawError: string,
  sourceUrl?: string
): AuthPromptTarget | null {
  if (!sourceUrl || !sourceUrl.trim()) return null;
  let parsed: URL;
  try {
    parsed = new URL(sourceUrl.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  const host = parsed.hostname.toLowerCase();
  if (!host) return null;

  const code = classifyAppError(rawError, sourceUrl);
  const lower = rawError.toLowerCase();
  const isLocalizedAuth =
    isAuthErrorCode(code) ||
    lower.includes('inicia sesión') ||
    lower.includes('iniciar sesión') ||
    lower.includes('sign in') ||
    lower.includes('log in') ||
    lower.includes('faça login') ||
    lower.includes('connectez-vous') ||
    lower.includes('ログイン') ||
    lower.includes('로그인') ||
    lower.includes('登录') ||
    lower.includes('साइन इन') ||
    lower.includes('تسجيل الدخول');

  if (!isLocalizedAuth) return null;

  for (const known of KNOWN_SITE_AUTH) {
    if (known.match(host)) {
      return { domain: known.domain, label: known.label, loginUrl: known.loginUrl };
    }
  }

  const root = extractRootDomain(host);
  const base = root.split('.')[0] || host;
  const label = base.charAt(0).toUpperCase() + base.slice(1);
  return {
    domain: root,
    label,
    loginUrl: `https://${host}/`,
  };
}
