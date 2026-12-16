import { useEffect, useState, useCallback, useRef } from 'react';

const UPDATE_EVENT_NAME = 'wms:app-update-detected';
const CHECK_INTERVAL_MS = 60_000; // 60 seconds

export interface VersionPayload {
  version: string;
  buildId: string;
  buildTime: string;
}

/**
 * Manually signal that an update was detected (e.g. from chunk load error).
 */
export function triggerAppUpdate(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(UPDATE_EVENT_NAME));
  }
}

/**
 * Hook to detect new deployments via static /version.json.
 * Polls on startup, on tab visibility change/focus, and every 60s.
 */
export function useUpdateDetector() {
  const [hasUpdate, setHasUpdate] = useState<boolean>(false);
  const [latestVersion, setLatestVersion] = useState<string | null>(null);
  /** The build the server now serves: the key of the one automatic reload per new build. */
  const [latestBuildId, setLatestBuildId] = useState<string | null>(null);
  const checkingRef = useRef<boolean>(false);

  const currentBuildId = typeof __APP_BUILD_ID__ !== 'undefined' ? __APP_BUILD_ID__ : '';

  const checkForUpdate = useCallback(async (): Promise<boolean> => {
    if (!currentBuildId || checkingRef.current) return false;
    checkingRef.current = true;
    try {
      // Cache-busting query parameter + no-store header to bypass browser and proxy caches
      const res = await fetch(`/version.json?t=${Date.now()}`, {
        cache: 'no-store',
        headers: {
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          Pragma: 'no-cache',
        },
      });

      if (!res.ok) return false;

      const data = (await res.json()) as VersionPayload;
      if (data && typeof data.buildId === 'string' && data.buildId !== currentBuildId) {
        setHasUpdate(true);
        setLatestBuildId(data.buildId);
        if (data.version) {
          setLatestVersion(data.version);
        }
        return true;
      }
      return false;
    } catch {
      // Server might be temporarily restarting or offline; quietly ignore.
      return false;
    } finally {
      checkingRef.current = false;
    }
  }, [currentBuildId]);

  useEffect(() => {
    // 1. Initial check on mount
    void checkForUpdate();

    // 2. Listen to internal update signals (e.g. dynamic chunk loading failure)
    const onManualUpdate = () => {
      setHasUpdate(true);
    };
    window.addEventListener(UPDATE_EVENT_NAME, onManualUpdate);

    // 3. Check when user switches back to this tab
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void checkForUpdate();
      }
    };
    const onFocus = () => {
      void checkForUpdate();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('focus', onFocus);

    // 4. Periodic polling every 60s
    const interval = setInterval(() => {
      void checkForUpdate();
    }, CHECK_INTERVAL_MS);

    return () => {
      window.removeEventListener(UPDATE_EVENT_NAME, onManualUpdate);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('focus', onFocus);
      clearInterval(interval);
    };
  }, [checkForUpdate]);

  const refreshApp = useCallback(() => {
    // Hard reload to pull the new index.html and fresh bundles.
    // Auth tokens in sessionStorage / localStorage and cookies remain intact.
    window.location.reload();
  }, []);

  return {
    hasUpdate,
    latestVersion,
    latestBuildId,
    refreshApp,
    checkForUpdate,
  };
}
