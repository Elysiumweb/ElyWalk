import { useEffect, useState } from 'react';
import { useI18n } from '../../context/LocaleContext';
import { useToast } from '../Toast';
import {
  isLockEnabled,
  enableLock,
  disableLock,
  hasPin,
  setPin,
  verifyPin,
  getLockTimeout,
  setLockTimeout,
  isBiometricAvailable,
  LOCK_TIMEOUTS,
  type LockTimeout,
} from '../../lib/appLock';

/**
 * A1.6 — Réglages du verrouillage (Profil → Sécurité).
 *
 * Permet d'activer/désactiver le verrou, de définir/changer le PIN
 * (stocké haché), de choisir le timeout d'inactivité et de vérifier
 * la disponibilité du biométrique.
 */
export default function SecuritySection() {
  const { t } = useI18n();
  const { toast } = useToast();

  const [enabled, setEnabled] = useState(false);
  const [hasPinSet, setHasPinSet] = useState(false);
  const [timeout, setTimeoutValue] = useState<LockTimeout>('5');
  const [biometric, setBiometric] = useState(false);

  const [pinInput, setPinInput] = useState('');
  const [confirmInput, setConfirmInput] = useState('');
  const [pinBusy, setPinBusy] = useState(false);

  const refresh = async () => {
    setEnabled(await isLockEnabled());
    setHasPinSet(await hasPin());
    setTimeoutValue(await getLockTimeout());
    setBiometric(await isBiometricAvailable());
  };

  // Charge l'état initial.
  useEffect(() => { void refresh(); }, []);

  const toggle = async (next: boolean) => {
    if (next) {
      if (!hasPinSet) {
        toast(t('lock.setPin'), 'info');
        return;
      }
      await enableLock(timeout);
      await refresh();
      toast(t('lock.enabled'), 'success');
    } else {
      await disableLock();
      await refresh();
      toast(t('lock.disabled'), 'success');
    }
  };

  const savePin = async () => {
    if (pinInput.length < 4) {
      toast(t('lock.pinTooShort'), 'error');
      return;
    }
    if (pinInput !== confirmInput) {
      toast(t('lock.pinMismatch'), 'error');
      return;
    }
    setPinBusy(true);
    try {
      await setPin(pinInput);
      setPinInput('');
      setConfirmInput('');
      setHasPinSet(true);
      toast(t('lock.setPin'), 'success');
    } finally {
      setPinBusy(false);
    }
  };

  const changePin = async () => {
    if (!(await verifyPin(pinInput))) {
      toast(t('lock.pinMismatch'), 'error');
      return;
    }
    setPinInput('');
    setConfirmInput('');
    await savePin();
  };

  const pickTimeout = async (value: LockTimeout) => {
    await setLockTimeout(value);
    await refresh();
  };

  return (
    <div className="card" data-testid="settings-security">
      <div className="card-title">{t('lock.security')}</div>
      <p className="card-help" style={{ marginBottom: 12 }}>{t('lock.securityHint')}</p>

      <div className="row-between" style={{ marginBottom: 12 }}>
        <span>{t('lock.enable')}</span>
        <label className="switch">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => void toggle(e.target.checked)}
            data-testid="lock-enable-toggle"
          />
          <span className="slider" />
        </label>
      </div>

      {biometric && (
        <div className="card-help" style={{ marginBottom: 12 }} data-testid="lock-biometric-note">
          {t('lock.biometric')} — {t('lock.biometric')}
        </div>
      )}

      <div className="section-gap" />

      {/* Définition du PIN */}
      <div className="section-label">{hasPinSet ? t('lock.changePin') : t('lock.setPin')}</div>
      <div className="field">
        <label htmlFor="lock-pin">{t('lock.pin')}</label>
        <input
          id="lock-pin"
          className="input"
          type="password"
          inputMode="numeric"
          autoComplete="off"
          value={pinInput}
          onChange={(e) => setPinInput(e.target.value)}
          data-testid="lock-pin-input"
        />
      </div>
      <div className="field">
        <label htmlFor="lock-pin-confirm">{t('lock.pin')}</label>
        <input
          id="lock-pin-confirm"
          className="input"
          type="password"
          inputMode="numeric"
          autoComplete="off"
          value={confirmInput}
          onChange={(e) => setConfirmInput(e.target.value)}
          data-testid="lock-pin-confirm"
        />
      </div>
      <button
        className="btn btn-gold"
        onClick={() => void (hasPinSet ? changePin() : savePin())}
        disabled={pinBusy}
        data-testid="lock-save-pin"
      >
        {hasPinSet ? t('lock.changePin') : t('lock.setPin')}
      </button>

      <div className="section-gap" />

      <div className="section-label">{t('lock.inactivity')}</div>
      <div className="chip-row">
        {LOCK_TIMEOUTS.map((opt) => (
          <button
            key={opt.value}
            className={`chip ${timeout === opt.value ? 'chip-active' : ''}`}
            onClick={() => void pickTimeout(opt.value)}
            data-testid={`lock-timeout-${opt.value}`}
          >
            {t(opt.labelKey as never)}
          </button>
        ))}
      </div>
    </div>
  );
}
