import { describe, expect, it } from 'vitest';
import {
  LANGUAGE_STORAGE_KEY,
  applyDocumentLanguage,
  detectDeviceLanguage,
  nextLanguage,
  normalizeLanguage,
  readStoredLanguage,
  writeStoredLanguage,
  type Language,
} from './i18n';

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
}

describe('language preference persistence', () => {
  it('treats missing or unknown values as first run', () => {
    expect(readStoredLanguage(memoryStorage())).toBeNull();
    expect(readStoredLanguage(memoryStorage({ [LANGUAGE_STORAGE_KEY]: 'fr' }))).toBeNull();
    expect(normalizeLanguage('ko')).toBe('ko');
    expect(normalizeLanguage('en')).toBe('en');
    expect(normalizeLanguage('ja')).toBe('ja');
    expect(normalizeLanguage('KO')).toBeNull();
  });

  it('persists Korean, English and Japanese and restores them on relaunch', () => {
    const storage = memoryStorage();
    for (const language of ['ko', 'en', 'ja'] as Language[]) {
      expect(writeStoredLanguage(language, storage)).toBe(true);
      expect(readStoredLanguage(storage)).toBe(language);
    }
  });

  it('detects Korean, English and Japanese device locales with a Korean fallback', () => {
    expect(detectDeviceLanguage('ko-KR')).toBe('ko');
    expect(detectDeviceLanguage('en-US')).toBe('en');
    expect(detectDeviceLanguage('ja-JP')).toBe('ja');
    expect(detectDeviceLanguage('ja')).toBe('ja');
    expect(detectDeviceLanguage('fr-FR')).toBe('ko');
    expect(detectDeviceLanguage('')).toBe('ko');
  });

  it('cycles through all supported languages in the language toggle', () => {
    expect(nextLanguage('ko')).toBe('en');
    expect(nextLanguage('en')).toBe('ja');
    expect(nextLanguage('ja')).toBe('ko');
  });

  it('does not throw when storage is unavailable', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(readStoredLanguage(broken)).toBeNull();
    expect(writeStoredLanguage('en', broken)).toBe(false);
    expect(readStoredLanguage(null)).toBeNull();
    expect(writeStoredLanguage('en', null)).toBe(false);
  });

  it('updates document lang without changing internal identifiers', () => {
    const doc = { documentElement: { lang: 'ko' } };
    applyDocumentLanguage('en', doc);
    expect(doc.documentElement.lang).toBe('en');
    applyDocumentLanguage('ja', doc);
    expect(doc.documentElement.lang).toBe('ja');
    applyDocumentLanguage('ko', doc);
    expect(doc.documentElement.lang).toBe('ko');
  });

  it('keeps storage key stable and language codes minimal', () => {
    const storage = memoryStorage();
    const languages: Language[] = ['ko', 'en', 'ja'];
    for (const language of languages) {
      writeStoredLanguage(language, storage);
      expect(storage.getItem(LANGUAGE_STORAGE_KEY)).toBe(language);
    }
  });
});
