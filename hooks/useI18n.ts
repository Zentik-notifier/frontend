import { Translation } from '@/types/translations.generated';
import { useSyncExternalStore } from 'react';
import { settingsService } from '@/services/settings-service';
import enTranslations from '@/locales/en-EN.json';

export type Locale = 'en-EN' | 'it-IT';

// Date picker locale type (react-native-paper-dates)
export type DatePickerLocale = 'en' | 'it';

// Map app locale to date picker locale
export const localeToDatePickerLocale: Record<Locale, DatePickerLocale> = {
  'en-EN': 'en',
  'it-IT': 'it',
};

const translationsCache: Record<Locale, Translation | null> = {
  'en-EN': enTranslations,
  'it-IT': null,
};

const loadPromises: Partial<Record<Locale, Promise<void>>> = {};

export function loadLocale(locale: Locale): Promise<void> {
  if (translationsCache[locale]) return Promise.resolve();
  if (locale === 'en-EN') return Promise.resolve();

  if (loadPromises[locale]) return loadPromises[locale]!;

  loadPromises[locale] =
    locale === 'it-IT'
      ? import('@/locales/it-IT.json').then((mod) => {
        translationsCache['it-IT'] = mod.default;
        delete loadPromises['it-IT'];
      })
      : Promise.resolve();

  return loadPromises[locale]!;
}

export async function ensureLocaleLoaded(locale: Locale): Promise<void> {
  await loadLocale(locale);
}

function getTranslationForLocale(locale: Locale): Translation {
  return translationsCache[locale] ?? translationsCache['en-EN']!;
}

// Helper type to get the value type for a given translation key path
export type GetTranslationValue<T extends string> = T extends keyof Translation
  ? Translation[T] extends string
  ? string
  : Translation[T]
  : string;

type Join<K, P> = K extends string | number
  ? P extends string | number
  ? `${K}.${P}`
  : never
  : never;

type PathType<T> = {
  [K in keyof T]: T[K] extends object
  ? K extends string | number
  ? T[K] extends any[]
  ? K
  : K | Join<K, PathType<T[K]>>
  : never
  : K;
}[keyof T];

export type TranslationKeyPath = PathType<Translation>;

export interface UseI18nReturn {
  locale: Locale;
  t: <T extends TranslationKeyPath>(key: T, params?: Record<string, string | number>) => GetTranslationValue<T>;
  availableLocales: Locale[];
  getLocaleDisplayName: (locale: Locale) => string;
}

function getNestedValue(obj: any, path: string): any {
  return path.split('.').reduce((current, key) => {
    return current && current[key] !== undefined ? current[key] : undefined;
  }, obj);
}

function replaceParams(translation: string, params: Record<string, string | number>): string {
  return Object.entries(params).reduce((result, [key, value]) => {
    return result.replace(new RegExp(`{{${key}}}`, 'g'), String(value));
  }, translation);
}

// ---------------------------------------------------------------------------
// Shared i18n store
// ---------------------------------------------------------------------------
// useI18n() used to open two RxJS subscriptions and hold four pieces of state in EVERY component
// that called it (160+ files), and each settings emission re-rendered all of them. There is now ONE
// subscription to settingsService for the whole app; components subscribe to this store with
// useSyncExternalStore and only re-render when the effective locale (or its loaded catalog) changes.

type TranslateFn = UseI18nReturn['t'];

interface I18nSnapshot {
  locale: Locale;
  t: TranslateFn;
}

const AVAILABLE_LOCALES: Locale[] = ['en-EN', 'it-IT'];
const LOCALE_DISPLAY_NAMES: Record<Locale, string> = {
  'en-EN': 'English',
  'it-IT': 'Italiano',
};

function getLocaleDisplayName(loc: Locale): string {
  return LOCALE_DISPLAY_NAMES[loc] || loc;
}

function makeSnapshot(locale: Locale): I18nSnapshot {
  const t: TranslateFn = (key, params) => translateInstant(locale, key, params);
  return { locale, t };
}

let snapshot: I18nSnapshot = makeSnapshot('en-EN');
let storeInitialized = false;
const listeners = new Set<() => void>();
let settingsSubscribed = false;

function emit(next: I18nSnapshot) {
  snapshot = next;
  listeners.forEach((l) => l());
}

function applyLocale(locale: Locale) {
  if (locale === snapshot.locale) return;
  emit(makeSnapshot(locale));
  if (locale !== 'en-EN') {
    // The catalog loads lazily; re-emit once it is in the cache so `t` returns real strings.
    loadLocale(locale).then(() => {
      if (snapshot.locale === locale) emit(makeSnapshot(locale));
    });
  }
}

function ensureSettingsSubscription() {
  if (settingsSubscribed) return;
  settingsSubscribed = true;

  settingsService.isInitialized$.subscribe((initialized) => {
    storeInitialized = initialized;
    if (initialized) applyLocale(settingsService.getSettings().locale as Locale);
  });
  settingsService.userSettings$.subscribe((settings) => {
    if (storeInitialized) applyLocale(settings.locale as Locale);
  });
}

function subscribe(listener: () => void): () => void {
  ensureSettingsSubscription();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const getSnapshot = () => snapshot;

export function useI18n(): UseI18nReturn {
  const { locale, t } = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return { locale, t, availableLocales: AVAILABLE_LOCALES, getLocaleDisplayName };
}

export function translateInstant<T extends TranslationKeyPath>(
  locale: Locale,
  key: T,
  params?: Record<string, string | number>
): GetTranslationValue<T> {
  const currentLocale: Locale = locale || 'en-EN';
  const translationObj = getTranslationForLocale(currentLocale);
  const translation = getNestedValue(translationObj, key);

  if (typeof translation !== 'string') {
    console.warn(`Translation not found for key: ${key}`);
    return key as unknown as GetTranslationValue<T>;
  }

  if (params) {
    return replaceParams(translation, params) as GetTranslationValue<T>;
  }

  return translation as GetTranslationValue<T>;
}
