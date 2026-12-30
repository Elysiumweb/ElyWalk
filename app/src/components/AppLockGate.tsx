import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useI18n } from '../context/LocaleContext';
import {
  isLockEnabled,
  isInactivityExpired,
  verifyPin,
  markActive,
  hasPin,
  isBiometricAvailable,
  unlock,
} from '../lib/appLock';

/**
 * A1.6 — Verrouillage de l'application.
 *
 * Bloque l'arbre React jusqu'à ce que l'utilisateur se authentifie
 * (empreinte/face, ou PIN saisi dans la feuille). Le verrou est **optionnel**
 * : si l'utilisateur ne l'a pas activé, le `children` est rendu directement.
 *
 * Réarmement après inactivité : un `visibilitychange` / `pageshow` vérifie
 * si le timeout d'inactivité est écoulé et bloque à nouveau.
 */
export default function AppLockGate({ children }: { children: ReactNode }) {
  const { t, locale } = useI18n();
  const [locked, setLocked] = useState(true);
  const [checking, setChecking] = useState(true);
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pinConfigured, setPinConfigured] = useState(false);
  const [biometricAvailable, setBiometricAvailable] = useState(false);

  const check = useCallback(async () => {
    const enabled = await isLockEnabled();
    if (!enabled) {
      setLocked(false);
      setChecking(false);
      return;
    }
    const expired = await isInactivityExpired();
    // Premier lancement après activation : verrouiller (si déjà actif).
    setLocked(true);
    setChecking(false);
    if (expired) await markActive().catch(() => undefined);
  }, []);

  useEffect(() => {
    void check();
    // Marque l'activité dès le déverrouillage et à chaque interaction.
    const onActivity = () => { void markActive().catch(() => undefined); };
    window.addEventListener('click', onActivity);
    window.addEventListener('keydown', onActivity);
    return () => {
      window.removeEventListener('click', onActivity);
      window.removeEventListener('keydown', onActivity);
    };
  }, [check]);

  // Réarmement après retour au premier plan.
  useEffect(() => {
    const onShow = () => {
      void (async () => {
        if (!(await isLockEnabled())) return;
        if (await isInactivityExpired()) {
          setLocked(true);
          setPin('');
          setError(null);
        }
      })();
    };
    document.addEventListener('visibilitychange', onShow);
    window.addEventListener('pageshow', onShow);
    return () => {
      document.removeEventListener('visibilitychange', onShow);
      window.removeEventListener('pageshow', onShow);
    };
  }, []);

  // Charge l'état du PIN (pour le bouton biométrique / repli) et du biométrique.
  useEffect(() => {
    void Promise.all([
      hasPin().catch(() => false),
      isBiometricAvailable().catch(() => false),
    ]).then(([has, bio]) => {
      setPinConfigured(!!has);
      setBiometricAvailable(!!bio);
    });
  }, [locked]);

  const submit = async () => {
    const ok = await verifyPin(pin);
    if (ok) {
      setLocked(false);
      setPin('');
      setError(null);
      await markActive().catch(() => undefined);
    } else {
      setError(t('lock.pinMismatch'));
    }
  };

  const tryBiometric = async () => {
    const ok = await unlock();
    if (ok) {
      setLocked(false);
      setError(null);
    } else {
      setError(t('lock.biometricUnavailable'));
    }
  };

  const isFr = locale === 'fr';

  if (checking) {
    return (
      <div className="loading-screen" data-testid="app-lock-checking">
        <div className="spinner" />
      </div>
    );
  }

  if (!locked) return <>{children}</>;

  return (
    <div className="app-lock-overlay" data-testid="app-lock-overlay">
      <div className="app-lock-card">
        <div className="app-lock-emblem" aria-hidden="true">🔒</div>
        <h2 className="app-lock-title">{t('lock.title')}</h2>
        <p className="app-lock-sub">{t('lock.subtitle')}</p>

        {biometricAvailable && (
          <button
            className="btn btn-gold app-lock-bio"
            onClick={() => void tryBiometric()}
            data-testid="app-lock-biometric"
          >
            {t('lock.biometric')}
          </button>
        )}

        <div className="field">
          <label htmlFor="app-lock-pin">{t('lock.pin')}</label>
          <input
            id="app-lock-pin"
            className="input"
            type="password"
            inputMode="numeric"
            autoComplete="off"
            value={pin}
            onChange={(e) => { setPin(e.target.value); setError(null); }}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void submit(); } }}
            data-testid="app-lock-pin-input"
          />
        </div>
        {error && (
          <div role="alert" className="app-lock-error" data-testid="app-lock-error">{error}</div>
        )}
        <button
          className="btn btn-gold"
          onClick={() => void submit()}
          disabled={pin.length < 4}
          data-testid="app-lock-submit"
        >
          {t('common.confirm')}
        </button>
        {!pinConfigured && isFr && (
          <p className="muted-xs" style={{ marginTop: 10 }}>
            Aucun PIN défini : activez le verrouillage dans Réglages → Sécurité.
          </p>
        )}
      </div>
    </div>
  );
}
