import { useEffect, useState } from 'react';
import { inspectOfflineShell, shellAssets } from '../lib/offline.ts';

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
    const settings = await db.settings.get('main');
    checks.indexedDb = !!settings;
    checks.persistentStorage = await requestPersistentStorage();
    try {
      const tags = document.querySelectorAll('script[src], link[rel="stylesheet"], link[rel="modulepreload"]');
      const urls = shellAssets(Array.from(tags, (tag) => tag.outerHTML).join('\n'), document.baseURI);
      const status = await inspectOfflineShell(navigator.serviceWorker, window.caches, urls);
      Object.assign(checks, status);
    } catch {
      // Browser storage and worker APIs can be disabled independently.
      checks.cacheReady = false;
    }

    if (settings) {
      const ready = checks.serviceWorker && checks.cacheReady;
      if (ready || settings.lastOfflineReadyAt) {
        const written = await db.settings.update('main', {
          lastOfflineReadyAt: ready ? new Date().toISOString() : undefined,
        });
        checks.indexedDb = written === 1;
      }
    }
  } catch {
    checks.indexedDb = false;
  }

  const ok = checks.indexedDb && checks.serviceWorker && checks.cacheReady;
  const message = !checks.indexedDb
    ? 'Não foi possível verificar os dados locais. Confira o espaço disponível no aparelho.'
    : !checks.serviceWorker
      ? 'O modo offline ainda não está ativo nesta página. Reabra o aplicativo com internet e verifique novamente.'
      : !checks.cacheReady
        ? 'Faltam arquivos da versão atual. Recarregue o aplicativo com internet e verifique novamente.'
        : 'Lista, despensa e compras disponíveis offline. A sincronização e a leitura por IA precisam de internet.';
  return { ok, checks, message };
}
