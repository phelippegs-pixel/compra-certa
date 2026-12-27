import { useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    const ua = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(ua));

    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const handleInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, []);

  const install = async (): Promise<boolean> => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return { isInstallable: Boolean(deferredPrompt), isInstalled, isIOS, install };
}

export function useOnlineStatus() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  return isOnline;
}

export async function prepareAppForOfflineMarket(): Promise<{
  ok: boolean;
  message: string;
  checks: {
    indexedDb: boolean;
    serviceWorker: boolean;
    cacheReady: boolean;
    persistentStorage: boolean;
  };
}> {
  const checks = {
    indexedDb: false,
    serviceWorker: false,
    cacheReady: false,
    persistentStorage: false,
  };

  try {
    const { db, requestPersistentStorage } = await import('../db/database.ts');
    await db.settings.get('main');
    checks.indexedDb = true;
    checks.persistentStorage = await requestPersistentStorage();
  } catch {
    checks.indexedDb = false;
  }

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && (reg.active || reg.installing || reg.waiting)) {
        checks.serviceWorker = true;
      } else {
        // Attempt registering manifest/SW in production builds
        const regNew = await navigator.serviceWorker.register('/sw.js').catch(() => null);
        checks.serviceWorker = Boolean(regNew);
      }
    }
  } catch {
    checks.serviceWorker = false;
  }

  try {
    if ('caches' in window) {
      const keys = await caches.keys();
      if (keys.length > 0) {
        let count = 0;
        for (const k of keys) {
          const cache = await caches.open(k);
          const entries = await cache.keys();
          count += entries.length;
        }
        checks.cacheReady = count > 0;
      } else {
        // Prime critical core resources in a dedicated cache so offline open is verified
        const cache = await caches.open('compra-certa-core-v1');
        const urls = ['/', '/icon.svg', '/pwa-192x192.png'];
        await Promise.allSettled(
          urls.map((u) => fetch(u, { cache: 'reload' }).then((r) => (r.ok ? cache.put(u, r) : undefined))),
        );
        const entries = await cache.keys();
        checks.cacheReady = entries.length > 0;
      }
    }
  } catch {
    checks.cacheReady = false;
  }

  if (checks.indexedDb && checks.cacheReady) {
    const { db } = await import('../db/database.ts');
    await db.settings.update('main', { lastOfflineReadyAt: new Date().toISOString() });
    return {
      ok: true,
      message: 'Tudo pronto! Você pode utilizar o aplicativo sem internet.',
      checks,
    };
  }

  return {
    ok: false,
    message:
      'Não foi possível confirmar todos os recursos offline agora. Verifique sua conexão e tente novamente.',
    checks,
  };
}
