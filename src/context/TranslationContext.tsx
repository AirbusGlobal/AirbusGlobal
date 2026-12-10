import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
} from 'react';
import { api } from '../api';
import { User } from '../types';

export interface LanguageOption {
  label: string;
  value: string;
  rtl?: boolean;
}

export const SUPPORTED_LANGUAGES: LanguageOption[] = [
  { label: 'English (Original)', value: 'English' },
  { label: 'Kiswahili (Swahili)', value: 'Swahili' },
  { label: 'Français (French)', value: 'French' },
  { label: 'Español (Spanish)', value: 'Spanish' },
  { label: 'العربية (Arabic)', value: 'Arabic', rtl: true },
  { label: '中文 (Chinese)', value: 'Chinese' },
  { label: 'Deutsch (German)', value: 'German' },
  { label: 'Português (Portuguese)', value: 'Portuguese' },
  { label: 'Italiano (Italian)', value: 'Italian' },
  { label: '日本語 (Japanese)', value: 'Japanese' },
  { label: 'हिन्दी (Hindi)', value: 'Hindi' },
  { label: 'Soomaali (Somali)', value: 'Somali' },
  { label: 'فارسی (Persian)', value: 'Persian', rtl: true },
  { label: 'اردو (Urdu)', value: 'Urdu', rtl: true },
];

const RTL_LANG_KEYWORDS = [
  'arabic',
  'ar',
  'العربية',
  'hebrew',
  'he',
  'iw',
  'persian',
  'farsi',
  'fa',
  'urdu',
  'ur',
];

export function isLanguageRtl(lang?: string | null): boolean {
  if (!lang) return false;
  const lower = lang.trim().toLowerCase();
  return RTL_LANG_KEYWORDS.some(k => lower === k || lower.startsWith(`${k}-`) || lower.includes(k));
}

export function isOriginalEnglish(lang?: string | null): boolean {
  if (!lang) return true;
  const lower = lang.trim().toLowerCase();
  return !lower || lower === 'english' || lower === 'en' || lower.startsWith('en-');
}

const STORAGE_KEY = 'airbus_preferred_language';
const SHOW_ORIGINAL_KEY = 'airbus_show_original';

interface TranslationContextValue {
  targetLanguage: string;
  showOriginal: boolean;
  isRtl: boolean;
  setPreferredLanguage: (lang: string) => Promise<void>;
  setShowOriginal: (val: boolean) => void;
  toggleShowOriginal: () => void;
  getCachedTranslation: (text: string, lang: string, protectedKey?: string) => string | undefined;
  setCachedTranslation: (text: string, lang: string, translated: string, protectedKey?: string) => void;
  rtlOverrideForLang: (lang: string, rtl: boolean) => void;
}

const TranslationContext = createContext<TranslationContextValue | null>(null);

export const TranslationProvider: React.FC<{
  user: User | null;
  onLanguageSynced?: (lang: string) => void;
  children: React.ReactNode;
}> = ({ user, onLanguageSynced, children }) => {
  const [targetLanguage, setTargetLanguage] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved && saved.trim()) return saved.trim();
    } catch {}
    return user?.preferredLanguage?.trim() || 'English';
  });

  const [showOriginal, setShowOriginalState] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SHOW_ORIGINAL_KEY) === 'true';
    } catch {
      return false;
    }
  });

  const [serverRtlMap, setServerRtlMap] = useState<Record<string, boolean>>({});
  const memoryCacheRef = useRef<Map<string, string>>(new Map());
  const syncedUserEmailRef = useRef<string | null>(null);

  // When user logs in, adopt their saved preferredLanguage if set
  useEffect(() => {
    const email = user?.email || null;
    if (!email) {
      syncedUserEmailRef.current = null;
      return;
    }
    if (syncedUserEmailRef.current !== email) {
      syncedUserEmailRef.current = email;
      const savedPref = user?.preferredLanguage?.trim();
      if (savedPref) {
        setTargetLanguage(savedPref);
        try {
          localStorage.setItem(STORAGE_KEY, savedPref);
        } catch {}
      }
    }
  }, [user?.email, user?.preferredLanguage]);

  const setShowOriginal = useCallback((val: boolean) => {
    setShowOriginalState(val);
    try {
      localStorage.setItem(SHOW_ORIGINAL_KEY, String(val));
    } catch {}
  }, []);

  const toggleShowOriginal = useCallback(() => {
    setShowOriginalState(prev => {
      const next = !prev;
      try {
        localStorage.setItem(SHOW_ORIGINAL_KEY, String(next));
      } catch {}
      return next;
    });
  }, []);

  const setPreferredLanguage = useCallback(
    async (lang: string) => {
      const clean = (lang || 'English').trim() || 'English';
      setTargetLanguage(clean);
      setShowOriginalState(false);
      try {
        localStorage.setItem(STORAGE_KEY, clean);
        localStorage.setItem(SHOW_ORIGINAL_KEY, 'false');
      } catch {}

      onLanguageSynced?.(clean);

      if (user) {
        try {
          await api.updateLanguagePreference(clean);
        } catch {
          // Keep client preference even if offline/transient failure
        }
      }
    },
    [user, onLanguageSynced]
  );

  const getCachedTranslation = useCallback((text: string, lang: string, protectedKey = '') => {
    return memoryCacheRef.current.get(`${lang.trim().toLowerCase()}::${protectedKey}::${text}`);
  }, []);

  const setCachedTranslation = useCallback(
    (text: string, lang: string, translated: string, protectedKey = '') => {
      memoryCacheRef.current.set(`${lang.trim().toLowerCase()}::${protectedKey}::${text}`, translated);
    },
    []
  );

  const rtlOverrideForLang = useCallback((lang: string, rtl: boolean) => {
    const key = lang.trim().toLowerCase();
    setServerRtlMap(prev => (prev[key] === rtl ? prev : { ...prev, [key]: rtl }));
  }, []);

  const isRtl = useMemo(() => {
    if (showOriginal || isOriginalEnglish(targetLanguage)) return false;
    const key = targetLanguage.trim().toLowerCase();
    if (key in serverRtlMap) return serverRtlMap[key];
    return isLanguageRtl(targetLanguage);
  }, [targetLanguage, showOriginal, serverRtlMap]);

  const value = useMemo<TranslationContextValue>(
    () => ({
      targetLanguage,
      showOriginal,
      isRtl,
      setPreferredLanguage,
      setShowOriginal,
      toggleShowOriginal,
      getCachedTranslation,
      setCachedTranslation,
      rtlOverrideForLang,
    }),
    [
      targetLanguage,
      showOriginal,
      isRtl,
      setPreferredLanguage,
      setShowOriginal,
      toggleShowOriginal,
      getCachedTranslation,
      setCachedTranslation,
      rtlOverrideForLang,
    ]
  );

  return <TranslationContext.Provider value={value}>{children}</TranslationContext.Provider>;
};

export function useTranslationContext(): TranslationContextValue {
  const ctx = useContext(TranslationContext);
  if (!ctx) {
    return {
      targetLanguage: 'English',
      showOriginal: false,
      isRtl: false,
      setPreferredLanguage: async () => {},
      setShowOriginal: () => {},
      toggleShowOriginal: () => {},
      getCachedTranslation: () => undefined,
      setCachedTranslation: () => {},
      rtlOverrideForLang: () => {},
    };
  }
  return ctx;
}

export interface UseCardTranslationResult {
  t: (text?: string | null) => string;
  loading: boolean;
  failed: boolean;
  error: string | null;
  retry: () => void;
  isRtl: boolean;
  isTranslatedActive: boolean;
}

export function useCardTranslation(
  rawTexts: Array<string | null | undefined>,
  options?: {
    protectedTokens?: Array<string | null | undefined>;
    disabled?: boolean;
  }
): UseCardTranslationResult {
  const {
    targetLanguage,
    showOriginal,
    isRtl,
    getCachedTranslation,
    setCachedTranslation,
    rtlOverrideForLang,
  } = useTranslationContext();

  const [translations, setTranslations] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryCounter, setRetryCounter] = useState(0);

  const normalizedProtected = useMemo(() => {
    const clean = (options?.protectedTokens || [])
      .map(s => (typeof s === 'string' ? s.trim() : ''))
      .filter(Boolean);
    return Array.from(new Set(clean)).sort();
  }, [JSON.stringify(options?.protectedTokens || [])]);

  const protectedKey = useMemo(() => normalizedProtected.join('|'), [normalizedProtected]);

  const uniqueTexts = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const raw of rawTexts) {
      if (typeof raw !== 'string') continue;
      const trimmed = raw.trim();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      list.push(trimmed);
    }
    return list;
  }, [JSON.stringify(rawTexts)]);

  const textsKey = useMemo(() => uniqueTexts.join('\u0001'), [uniqueTexts]);
  const isDisabled = Boolean(options?.disabled) || showOriginal || isOriginalEnglish(targetLanguage);

  useEffect(() => {
    if (isDisabled || uniqueTexts.length === 0) {
      setLoading(false);
      setFailed(false);
      setError(null);
      return;
    }

    const cached: Record<string, string> = {};
    const missing: string[] = [];
    for (const txt of uniqueTexts) {
      const hit = getCachedTranslation(txt, targetLanguage, protectedKey);
      if (hit !== undefined) {
        cached[txt] = hit;
      } else {
        missing.push(txt);
      }
    }

    if (Object.keys(cached).length > 0) {
      setTranslations(prev => ({ ...prev, ...cached }));
    }

    if (missing.length === 0) {
      setLoading(false);
      setFailed(false);
      setError(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setFailed(false);
    setError(null);

    api
      .translateBatch({
        targetLanguage,
        texts: missing,
        protectedTokens: normalizedProtected,
      })
      .then(res => {
        if (cancelled) return;
        if (typeof res?.rtl === 'boolean') {
          rtlOverrideForLang(targetLanguage, res.rtl);
        }
        const incoming = res?.translations || {};
        const nextMap: Record<string, string> = {};
        for (const m of missing) {
          const val = incoming[m];
          if (typeof val === 'string' && val.trim()) {
            nextMap[m] = val;
            if (!res.failed) {
              setCachedTranslation(m, targetLanguage, val, protectedKey);
            }
          }
        }
        if (Object.keys(nextMap).length > 0) {
          setTranslations(prev => ({ ...prev, ...nextMap }));
        }
        if (res?.failed) {
          setFailed(true);
          setError(res.error || 'Translation temporarily unavailable.');
        } else {
          setFailed(false);
          setError(null);
        }
      })
      .catch(err => {
        if (cancelled) return;
        setFailed(true);
        setError(err?.message || 'Translation temporarily unavailable.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    targetLanguage,
    isDisabled,
    textsKey,
    protectedKey,
    retryCounter,
    getCachedTranslation,
    setCachedTranslation,
    rtlOverrideForLang,
  ]);

  const retry = useCallback(() => {
    setRetryCounter(c => c + 1);
  }, []);

  const t = useCallback(
    (text?: string | null): string => {
      if (typeof text !== 'string') return '';
      if (isDisabled) return text;
      const trimmed = text.trim();
      if (!trimmed) return text;
      return translations[trimmed] ?? getCachedTranslation(trimmed, targetLanguage, protectedKey) ?? text;
    },
    [isDisabled, translations, getCachedTranslation, targetLanguage, protectedKey]
  );

  return {
    t,
    loading,
    failed,
    error,
    retry,
    isRtl: isDisabled ? false : isRtl,
    isTranslatedActive: !isDisabled,
  };
}
