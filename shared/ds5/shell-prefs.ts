/**
 * Theme and language for the portal shells, switched smoothly (one cross-fade, no loading screen).
 * Same storage keys, `<html>` classes/attributes and change event as the shared useUiTheme / useUiLanguage,
 * so every page that reads them keeps working; only the overlay and its artificial delay are gone.
 */
import { useCallback, useEffect, useState } from 'react';

import { applyUiLanguage, applyUiTheme, type UiLanguage, type UiTheme, type UiThemePreference } from '@ds';

import { smoothSwitch } from './motion';

const THEME_ROOTS = ['#client-portal-root', '#admin-root'];
export const LANGUAGE_KEY = 'wms-ui-language';
export const LANGUAGE_EVENT = 'wms-ui-language-changed';

function systemDark(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-color-scheme: dark)').matches;
}

function readThemePreference(themeKey: string): UiThemePreference {
  try {
    const v = window.localStorage.getItem(themeKey);
    if (v === 'light' || v === 'dark' || v === 'system') return v;
  } catch {
    /* storage unavailable */
  }
  return 'system';
}

function resolve(pref: UiThemePreference): UiTheme {
  return pref === 'system' ? (systemDark() ? 'dark' : 'light') : pref;
}

/** `themeKey`: admin-ui-theme (admin portal) or client-ui-theme (client portal). */
export function useShellTheme(themeKey: string) {
  const [preference, setPreference] = useState<UiThemePreference>(() => readThemePreference(themeKey));
  const [systemIsDark, setSystemIsDark] = useState(systemDark);
  const theme: UiTheme = preference === 'system' ? (systemIsDark ? 'dark' : 'light') : preference;

  useEffect(() => {
    applyUiTheme(theme, THEME_ROOTS);
  }, [theme]);

  useEffect(() => {
    try {
      window.localStorage.setItem(themeKey, preference);
    } catch {
      /* the choice is just not remembered */
    }
  }, [preference, themeKey]);

  useEffect(() => {
    if (preference !== 'system' || !window.matchMedia) return;
    const mql = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => setSystemIsDark(mql.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, [preference]);

  const toggle = useCallback(() => {
    const next: UiTheme = resolve(preference) === 'dark' ? 'light' : 'dark';
    smoothSwitch(() => {
      applyUiTheme(next, THEME_ROOTS);
      setPreference(next);
    });
  }, [preference]);

  return { theme, isDark: theme === 'dark', toggle };
}

function readLanguage(): UiLanguage {
  try {
    for (const key of [LANGUAGE_KEY, 'client-ui-language']) {
      const v = window.localStorage.getItem(key);
      if (v === 'AR' || v === 'EN') return v;
    }
  } catch {
    /* storage unavailable */
  }
  return 'EN';
}

export function useShellLanguage() {
  const [language, setLanguageState] = useState<UiLanguage>(readLanguage);

  useEffect(() => {
    applyUiLanguage(language, LANGUAGE_KEY, LANGUAGE_EVENT);
  }, [language]);

  const setLanguage = useCallback(
    (next: UiLanguage) => {
      if (next === language) return;
      smoothSwitch(() => {
        applyUiLanguage(next, LANGUAGE_KEY, LANGUAGE_EVENT);
        setLanguageState(next);
      });
    },
    [language],
  );

  return { language, isArabic: language === 'AR', setLanguage };
}
