import type { AppLanguage } from '../types/media';

export interface LanguageOption {
  code: AppLanguage;
  nativeLabel: string;
  englishLabel: string;
}

export const APP_LANGUAGES: LanguageOption[] = [
  { code: 'en', nativeLabel: 'English', englishLabel: 'English' },
  { code: 'ta', nativeLabel: 'தமிழ்', englishLabel: 'Tamil' },
  { code: 'hi', nativeLabel: 'हिन्दी', englishLabel: 'Hindi' },
  { code: 'es', nativeLabel: 'Español', englishLabel: 'Spanish' },
  { code: 'ja', nativeLabel: '日本語', englishLabel: 'Japanese' },
];

export interface TranslationStrings {
  navFolders: string;
  navVideos: string;
  navMusic: string;
  navDownloader: string;
  navVault: string;
  navSettings: string;
  scanFolderCta: string;
  openFileBtn: string;
  streamUrlBtn: string;
  continueWatching: string;
  resumePlayback: string;
  playNow: string;
  localVideosTitle: string;
  mediaFoldersTitle: string;
  localMusicTitle: string;
  searchPlaceholder: string;
  storageBannerTitle: string;
  storageBannerDesc: string;
  connectStorageBtn: string;
  rescanStorageBtn: string;
  settingsTitle: string;
  settingsSubtitle: string;
  loadAudioFileBtn: string;
  audioTracksHeading: string;
}

export const TRANSLATIONS: Record<AppLanguage, TranslationStrings> = {
  en: {
    navFolders: 'Folders',
    navVideos: 'Videos',
    navMusic: 'Music',
    navDownloader: 'Download',
    navVault: 'Vault',
    navSettings: 'Settings',
    scanFolderCta: 'Scan Storage',
    openFileBtn: 'Open File',
    streamUrlBtn: 'Stream URL',
    continueWatching: 'Continue Watching',
    resumePlayback: 'Resume Playback',
    playNow: 'Play Now',
    localVideosTitle: 'All Local Videos',
    mediaFoldersTitle: 'Auto-Detected Folders',
    localMusicTitle: 'All-Format Audio Library',
    searchPlaceholder: 'Search folders, videos, audio codecs...',
    storageBannerTitle: 'Grant Full Storage Access',
    storageBannerDesc:
      'Allow storage folder access once to auto-scan all directories, group video folders automatically, and import every audio format.',
    connectStorageBtn: 'Allow Storage & Auto-Scan Folders',
    rescanStorageBtn: 'Re-Scan Connected Storage',
    settingsTitle: 'Player & Storage Settings',
    settingsSubtitle:
      'Configure multi-language UI, dubbed external audio tracks, smooth zero-lag decoding, and persistent storage scanning.',
    loadAudioFileBtn: 'Select Audio File (Dubbed Language)',
    audioTracksHeading: 'Audio Language Tracks & Sync',
  },
  ta: {
    navFolders: 'கோப்புறை',
    navVideos: 'வீடியோ',
    navMusic: 'இசை',
    navDownloader: 'டவுன்லோட்',
    navVault: 'ரகசியம்',
    navSettings: 'அமைப்புகள்',
    scanFolderCta: 'ஸ்டோரேஜ் ஸ்கேன்',
    openFileBtn: 'கோப்பு திற',
    streamUrlBtn: 'ஸ்ட்ரீம் URL',
    continueWatching: 'தொடர்ந்து பார்க்கவும்',
    resumePlayback: 'மீண்டும் இயக்கு',
    playNow: 'இப்போது இயக்கு',
    localVideosTitle: 'அனைத்து வீடியோக்கள்',
    mediaFoldersTitle: 'தானாக கண்டறிந்த கோப்புறைகள்',
    localMusicTitle: 'அனைத்து ஆடியோ வடிவங்கள்',
    searchPlaceholder: 'கோப்புறை, வீடியோ, ஆடியோ தேடு...',
    storageBannerTitle: 'முழு ஸ்டோரேஜ் அனுமதி வழங்கவும்',
    storageBannerDesc:
      'ஒருமுறை ஸ்டோரேஜ் அனுமதி கொடுத்தால் அனைத்து போல்டர்களும் தானாக ஸ்கேன் ஆகி வீடியோ கோப்புறைகளாக காட்டப்படும்.',
    connectStorageBtn: 'ஸ்டோரேஜ் அனுமதி கொடுத்து ஸ்கேன் செய்',
    rescanStorageBtn: 'மீண்டும் ஸ்கேன் செய்',
    settingsTitle: 'பிளேயர் & மொழி அமைப்புகள்',
    settingsSubtitle:
      'பல மொழிகள், வெளிப்புற ஆடியோ ஃபைல் தேர்வு, ஸ்மூத் பிளேபேக் மற்றும் ஆட்டோ போல்டர் ஸ்கேன் அமைக்கவும்.',
    loadAudioFileBtn: 'வெளிப்புற ஆடியோ ஃபைல் தேர்வு செய்',
    audioTracksHeading: 'ஆடியோ மொழி டிராக் & Sync',
  },
  hi: {
    navFolders: 'फ़ोल्डर',
    navVideos: 'वीडियो',
    navMusic: 'संगीत',
    navDownloader: 'डाउनलोड',
    navVault: 'वॉल्ट',
    navSettings: 'सेटिंग्स',
    scanFolderCta: 'स्टोरेज स्कैन',
    openFileBtn: 'फ़ाइल खोलें',
    streamUrlBtn: 'स्ट्रीम URL',
    continueWatching: 'देखना जारी रखें',
    resumePlayback: 'प्लेबैक जारी रखें',
    playNow: 'अभी चलाएं',
    localVideosTitle: 'सभी वीडियो',
    mediaFoldersTitle: 'ऑटो-डिटेक्ट फ़ोल्डर',
    localMusicTitle: 'सभी ऑडियो फ़ॉर्मेट',
    searchPlaceholder: 'फ़ोल्डर, वीडियो या कोडेक खोजें...',
    storageBannerTitle: 'फुल स्टोरेज एक्सेस दें',
    storageBannerDesc:
      'एक बार स्टोरेज अनुमति देने पर सभी फ़ोल्डर और ऑडियो-वीडियो अपने आप स्कैन होकर दिखाई देंगे।',
    connectStorageBtn: 'स्टोरेज अनुमति दें और स्कैन करें',
    rescanStorageBtn: 'फिर से स्कैन करें',
    settingsTitle: 'प्लेयर और भाषा सेटिंग्स',
    settingsSubtitle:
      'मल्टी-लैंग्वेज UI, बाहरी ऑडियो फ़ाइल चयन, स्मूथ वीडियो बफ़र और ऑटो-स्कैन सेट करें।',
    loadAudioFileBtn: 'बाहरी ऑडियो फ़ाइल चुनें',
    audioTracksHeading: 'ऑडियो भाषा ट्रैक और सिंक',
  },
  es: {
    navFolders: 'Carpetas',
    navVideos: 'Videos',
    navMusic: 'Música',
    navDownloader: 'Descargar',
    navVault: 'Bóveda',
    navSettings: 'Ajustes',
    scanFolderCta: 'Escanear',
    openFileBtn: 'Abrir Archivo',
    streamUrlBtn: 'Stream URL',
    continueWatching: 'Seguir Viendo',
    resumePlayback: 'Reanudar',
    playNow: 'Reproducir',
    localVideosTitle: 'Todos los Videos',
    mediaFoldersTitle: 'Carpetas Detectadas',
    localMusicTitle: 'Biblioteca de Audio',
    searchPlaceholder: 'Buscar carpetas, videos o códecs...',
    storageBannerTitle: 'Acceso Completo al Almacenamiento',
    storageBannerDesc:
      'Concede acceso una vez para detectar todas las carpetas y reproducir todos los formatos de audio y video.',
    connectStorageBtn: 'Permitir y Escanear Carpetas',
    rescanStorageBtn: 'Re-escanear Almacenamiento',
    settingsTitle: 'Ajustes del Reproductor',
    settingsSubtitle:
      'Configura idioma, pista de audio externa, reproducción fluida sin cortes y escaneo automático.',
    loadAudioFileBtn: 'Seleccionar Archivo de Audio',
    audioTracksHeading: 'Pistas de Audio y Sincronización',
  },
  ja: {
    navFolders: 'フォルダ',
    navVideos: '動画',
    navMusic: '音楽',
    navDownloader: '保存',
    navVault: '金庫',
    navSettings: '設定',
    scanFolderCta: 'スキャン',
    openFileBtn: 'ファイル',
    streamUrlBtn: 'ストリーム',
    continueWatching: '視聴を再開',
    resumePlayback: '再生を再開',
    playNow: '今すぐ再生',
    localVideosTitle: 'すべての動画',
    mediaFoldersTitle: '自動検出フォルダ',
    localMusicTitle: '全オーディオ形式',
    searchPlaceholder: 'フォルダ、動画、コーデックを検索...',
    storageBannerTitle: 'フルストレージアクセス許可',
    storageBannerDesc:
      '一度許可すると、すべてのサブフォルダと動画・音声ファイルを自動検出して表示します。',
    connectStorageBtn: 'ストレージを許可して自動スキャン',
    rescanStorageBtn: '再スキャン',
    settingsTitle: 'プレーヤー設定',
    settingsSubtitle:
      '多言語UI、外部音声ファイル選択、ゼロラグ再生、自動フォルダスキャンを設定します。',
    loadAudioFileBtn: '外部音声ファイルを選択',
    audioTracksHeading: '音声トラックと同期調整',
  },
};
