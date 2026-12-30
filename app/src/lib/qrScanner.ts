import { registerPlugin, Capacitor } from '@capacitor/core';

/**
 * A1.1 — Scan de codes QR.
 *
 * L'application génère et partage des QR codes (ajout d'ami, lien de
 * rencontre, code de parrainage) mais n'en avait **aucun scan**. Ce module
 * fournit la lecture, avec deux implémentations :
 *
 *  1. `BarcodeDetector` (API web, supporté par les WebView Android récents et
 *     les navigateurs modernes) : scan en direct dans le `<video>`.
 *  2. Repli sur un plugin natif (`QRScanner`) si le WebView ne propose pas
 *     `BarcodeDetector` (appareils anciens, WebView sans support). Le plugin
 *     natif est déclaré dans `QRScannerPlugin.java` ; le module JS fait
 *     abstraction des deux chemins.
 *
 * Le résultat est une chaîne (contenu du code). La décodification de l'URL
 * d'invitation/rencontre et le routage vers le même traitement que le
 * deep-link sont faits par `handleScannedValue` (voir `app/src/lib/scanDeeplink.ts`).
 */

export interface ScanResult {
  /** Contenu brut du code QR. */
  value: string;
  /** Source utilisée : web (BarcodeDetector) ou natif (ML Kit). */
  source: 'web' | 'native';
}

/** Interface du plugin natif de scan (implémentation Android `QRScannerPlugin`). */
interface NativeQrScannerPlugin {
  startScan(): Promise<void>;
  stopScan(): Promise<void>;
  addListener(
    eventName: 'code-detected',
    listenerFunc: (data: { value: string }) => void,
  ): Promise<{ remove: () => void }>;
  isSupported(): Promise<{ supported: boolean }>;
}

const Native = registerPlugin<NativeQrScannerPlugin>('QRScanner');

/**
 * Démarre le flux de la caméra (chemin web : `getUserMedia`).
 * Le chemin natif gère sa propre caméra via le plugin ; cette fonction est
 * inutilisée dans ce cas, mais reste exposée pour les environnements web.
 */
export async function startCamera(): Promise<MediaStream> {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: 'environment' },
    audio: false,
  });
  return stream;
}

/** Arrête le flux de caméra (chemin web). */
export function stopCamera(stream: MediaStream | null): void {
  if (!stream) return;
  stream.getTracks().forEach((track) => track.stop());
}

/** `BarcodeDetector` est une API web optionnelle (pas dans le TS DOM lib). */
interface BarcodeDetectorCtor {
  new (options?: { formats?: string[] }): {
    detect(source: CanvasImageSource | HTMLVideoElement): Promise<{ rawValue: string }[]>;
  };
}

/** Le WebView fournit-il `BarcodeDetector` ? */
export function hasBarcodeDetector(): boolean {
  return typeof window !== 'undefined'
    && typeof (window as unknown as { BarcodeDetector?: unknown }).BarcodeDetector === 'function';
}

/** Le plugin natif est-il disponible et fonctionnel ? */
export async function hasNativeScanner(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false;
  try {
    const r = await Native.isSupported();
    return !!r?.supported;
  } catch {
    return false;
  }
}

/** Capacité de scan globale (web ou natif). */
export async function isScanSupported(): Promise<boolean> {
  if (hasBarcodeDetector()) return true;
  return hasNativeScanner();
}

/** Source préférentielle : web d'abord, puis natif. */
export async function preferredScanSource(): Promise<'web' | 'native' | null> {
  if (hasBarcodeDetector()) return 'web';
  if (await hasNativeScanner()) return 'native';
  return null;
}

/**
 * Démarre un scan en continu sur un élément `<video>`.
 *
 * Pour le chemin web : l'utilisateur lance la caméra via `startCamera`, et
 * cette fonction boucle sur `BarcodeDetector.detect` jusqu'à ce que
 * `onResult` retourne `true` (code trouvé) ou `stop` soit appelée.
 *
 * Pour le chemin natif : le plugin gère la caméra ; on se contente d'écouter
 * `code-detected`.
 *
 * @param onResult callback pour chaque valeur scannée ; retourner `true`
 *       arrête le scan (valeur déjà consommée).
 * @returns une fonction d'arrêt du scan.
 */
export async function startScan(
  onResult: (result: ScanResult) => boolean | Promise<boolean>,
): Promise<() => Promise<void>> {
  const source = await preferredScanSource();
  if (source === 'web') {
    return startWebScan(onResult);
  }
  if (source === 'native') {
    return startNativeScan(onResult);
  }
  throw new Error('Scan non supporté sur cet appareil.');
}

/** Boucle de détection web sur la vidéo. */
async function startWebScan(onResult: (result: ScanResult) => boolean | Promise<boolean>): Promise<() => Promise<void>> {
  const Ctor = (window as unknown as { BarcodeDetector: BarcodeDetectorCtor }).BarcodeDetector;
  const detector = new Ctor({ formats: ['qr_code'] });
  const video = document.getElementById('qr-scan-video') as HTMLVideoElement | null;
  if (!video || video.readyState < 2) {
    throw new Error('Vidéo de scan non prête.');
  }
  let stopped = false;
  const tick = async () => {
    if (stopped) return;
    try {
      const codes = await detector.detect(video);
      for (const code of codes) {
        if (code.rawValue) {
          const handled = await onResult({ value: code.rawValue, source: 'web' });
          if (handled) return;
        }
      }
    } catch {
      // La vidéo n'est pas encore lisible : on réessaie au tick suivant.
    }
    window.setTimeout(() => void tick(), 400);
  };
  await tick();
  return async () => { stopped = true; };
}

/** Écoute du plugin natif. */
async function startNativeScan(onResult: (result: ScanResult) => boolean | Promise<boolean>): Promise<() => Promise<void>> {
  const handle = await Native.addListener('code-detected', (data) => {
    void Promise.resolve(onResult({ value: data.value, source: 'native' }))
      .then((handled) => {
        if (handled) void Native.stopScan().catch(() => undefined);
      })
      .catch(() => undefined);
  });
  await Native.startScan();
  return async () => {
    await Native.stopScan().catch(() => undefined);
    try { handle.remove(); } catch { /* ignore */ }
  };
}
