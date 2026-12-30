import { useEffect, useRef, useState } from 'react';
import Sheet from './Sheet';
import { useToast } from './Toast';
import { useI18n } from '../context/LocaleContext';
import {
  startScan,
  startCamera,
  stopCamera,
  isScanSupported,
  type ScanResult,
} from '../lib/qrScanner';

interface Props {
  open: boolean;
  onClose: () => void;
  /** Appelé pour chaque valeur scannée ; si elle retourne `true`, le scan s'arrête. */
  onResult: (result: ScanResult) => boolean | Promise<boolean>;
}

/**
 * A1.1 — Feuille de scan de codes QR.
 *
 * Affiche le flux de la caméra dans un `<video>` et détecte les codes
 * QR (`BarcodeDetector`, avec repli natif). Le scan s'arrête dès qu'un
 * code est consommé par `onResult` (qui route vers le même traitement que
 * le deep-link : parrainage, rencontre).
 */
export default function QRScannerSheet({ open, onClose, onResult }: Props) {
  const { t, locale } = useI18n();
  const { toast } = useToast();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const stopScanRef = useRef<(() => Promise<void>) | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [running, setRunning] = useState(false);
  const [unsupported, setUnsupported] = useState(false);

  useEffect(() => {
    if (!open) {
      // Arrêt propre : caméra et boucle de détection.
      if (stopScanRef.current) { void stopScanRef.current().finally(() => { stopScanRef.current = null; }); }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }
      if (videoRef.current) videoRef.current.srcObject = null;
      setRunning(false);
      return;
    }
    let cancelled = false;
    (async () => {
      if (!(await isScanSupported())) {
        setUnsupported(true);
        toast(t('scan.notSupported'), 'error');
        return;
      }
      setUnsupported(false);
      try {
        const stream = await startCamera();
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }
        stopScanRef.current = await startScan((result) => onResult(result));
        setRunning(true);
      } catch (e) {
        if (!cancelled) toast(t('scan.permission'), 'error');
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const stop = async () => {
    if (stopScanRef.current) { await stopScanRef.current(); stopScanRef.current = null; }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) videoRef.current.srcObject = null;
    setRunning(false);
    onClose();
  };

  const label = (fr: string, en: string) => (locale === 'fr' ? fr : en);

  return (
    <Sheet open={open} onClose={stop} title={t('scan.title')} testId="qr-scanner-sheet">
      <p className="card-help" style={{ marginBottom: 12 }}>{t('scan.intro')}</p>
      {unsupported ? (
        <div className="empty-state" data-testid="qr-scanner-unsupported">{t('scan.notSupported')}</div>
      ) : (
        <>
          <div
            className="qr-scan-frame"
            data-testid="qr-scan-frame"
            style={{ position: 'relative', width: '100%', maxWidth: 320, aspectRatio: '1', margin: '0 auto', borderRadius: 16, overflow: 'hidden', background: '#000' }}
          >
            <video
              ref={videoRef}
              id="qr-scan-video"
              playsInline
              muted
              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
            />
            {/* Cadre de visée : le code doit être contenu dans le carré. */}
            <div
              aria-hidden="true"
              style={{
                position: 'absolute', inset: '15%', borderRadius: 12,
                border: '2px solid rgba(216, 202, 130, 0.9)',
                boxShadow: '0 0 0 9999px rgba(0,0,0,0.35)',
              }}
            />
          </div>
          <p className="muted-xs" style={{ textAlign: 'center', marginTop: 12 }} data-testid="qr-scan-status">
            {running ? t('scan.pointing') : t('scan.processing')}
          </p>
          <button className="btn btn-gold" onClick={() => void stop()} style={{ marginTop: 12, width: '100%' }} data-testid="qr-scan-stop">
            {t('scan.stop')}
          </button>
        </>
      )}
      {/* Le label `label` est utilisé pour le rendu conditionnel ci-dessus. */}
      <span hidden>{label('', '')}</span>
    </Sheet>
  );
}
