export type Language = 'ko' | 'en' | 'ja';

export const LANGUAGES: readonly Language[] = ['ko', 'en', 'ja'];
export const DEFAULT_LANGUAGE: Language = 'ko';
export const LANGUAGE_STORAGE_KEY = 'montacut.language.v1';

export const LANGUAGE_LABELS: Record<Language, string> = {
  ko: '한국어',
  en: 'English',
  ja: '日本語',
};

export const LANGUAGE_LOCALES: Record<Language, string> = {
  ko: 'ko-KR',
  en: 'en-US',
  ja: 'ja-JP',
};

type LanguageStorage = Pick<Storage, 'getItem' | 'setItem'>;

function defaultStorage(): LanguageStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function normalizeLanguage(value: unknown): Language | null {
  return value === 'ko' || value === 'en' || value === 'ja' ? value : null;
}

/** Maps a BCP-47 device/browser locale (e.g. ja-JP) to a supported UI language. */
export function detectDeviceLanguage(locale: unknown = typeof navigator === 'undefined' ? undefined : navigator.language): Language {
  const raw = typeof locale === 'string' ? locale.trim().toLowerCase() : '';
  if (raw.startsWith('ko')) return 'ko';
  if (raw.startsWith('ja')) return 'ja';
  if (raw.startsWith('en')) return 'en';
  return DEFAULT_LANGUAGE;
}

export function nextLanguage(current: Language): Language {
  const index = LANGUAGES.indexOf(current);
  return LANGUAGES[(index + 1) % LANGUAGES.length] ?? DEFAULT_LANGUAGE;
}

/** Reads the saved UI language. Returns null on first run or unreadable storage. */
export function readStoredLanguage(storage: LanguageStorage | null = defaultStorage()): Language | null {
  try {
    return normalizeLanguage(storage?.getItem(LANGUAGE_STORAGE_KEY));
  } catch {
    return null;
  }
}

/** Persists the UI language without touching project/API/recipe storage formats. */
export function writeStoredLanguage(
  language: Language,
  storage: LanguageStorage | null = defaultStorage()
): boolean {
  try {
    if (!storage) return false;
    storage.setItem(LANGUAGE_STORAGE_KEY, language);
    return true;
  } catch {
    return false;
  }
}

export interface DocumentLanguageTarget {
  documentElement: { lang: string } | null;
}

export function applyDocumentLanguage(
  language: Language,
  doc: DocumentLanguageTarget | null =
    typeof document === 'undefined' ? null : (document as unknown as DocumentLanguageTarget)
): void {
  if (doc?.documentElement) doc.documentElement.lang = language;
}
