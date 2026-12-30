import { useEffect, useState } from 'react';
import { useI18n } from '../../context/LocaleContext';
import { pedometer } from '../../lib/pedometer';

type BatteryStatus = 'granted' | 'denied' | 'unknown';

/**
 * A1.5 — Exemption de batterie.
 *
 * Avant : `requestBatteryExemption` était appelé **automatiquement** par
 * `lib/pedometer.ts` au démarrage du service, sans aucune interface —
 * l'utilisateur voyait un dialogue système sans contexte.
 *
 * Désormais :
 *  - une **feuille d'explication** explique pourquoi ElyWalk doit rester
 *    active (comptage des pas en arrière-plan) ;
 *  - le bouton « Autoriser » déclenche la demande ;
 *  - le **statut** est consultable dans Réglages, avec un raccourci vers les
 *    réglages système si l'utilisateur a refusé ;
 *  - si le constructeur a verrouillé l'app, des **instructions par
 *    constructeur** sont proposées.
 */
export default function BatterySection() {
  const { t, locale } = useI18n();
  const [status, setStatus] = useState<BatteryStatus>('unknown');
  const [busy, setBusy] = useState(false);

  const refresh = async () => {
    setStatus(await pedometer.batteryExemptionStatus());
  };

  useEffect(() => {
    void refresh();
    // Ré-évaluation quand l'application revient au premier plan : l'utilisateur
    // peut avoir changé l'exemption dans les réglages système.
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  const grant = async () => {
    setBusy(true);
    try {
      await pedometer.requestBatteryExemption();
      // Laisser le temps au système d'appliquer l'exemption avant la lecture.
      await new Promise((resolve) => setTimeout(resolve, 400));
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const isFr = locale === 'fr';
  const granted = status === 'granted';
  const denied = status === 'denied';

  return (
    <div className="card" data-testid="settings-battery">
      <div className="card-title">{t('battery.title')}</div>
      <p className="card-help" style={{ marginBottom: 12 }}>{t('battery.intro')}</p>
      <p className="card-help" style={{ marginBottom: 12 }}>{t('battery.body')}</p>

      <div
        className={`battery-status ${granted ? 'battery-status-ok' : denied ? 'battery-status-warn' : ''}`}
        data-testid="battery-status"
        data-status={status}
        style={{
          display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px',
          borderRadius: 10, background: 'var(--surface-2)', marginBottom: 12,
        }}
      >
        <span aria-hidden="true">{granted ? '✅' : denied ? '⚠️' : '❔'}</span>
        <strong style={{ fontSize: 14 }}>
          {granted ? t('battery.granted') : denied ? t('battery.notGranted') : t('battery.notGranted')}
        </strong>
      </div>

      {!granted && (
        <button
          className="btn btn-gold"
          onClick={() => void grant()}
          disabled={busy || denied}
          data-testid="battery-grant-button"
        >
          {busy ? (isFr ? 'Demande…' : 'Requesting…') : t('battery.grant')}
        </button>
      )}

      {!granted && denied && (
        <>
          <div className="section-gap" />
          <button
            className="btn btn-outline"
            onClick={() => void pedometer.openBatterySettings()}
            data-testid="battery-open-settings"
          >
            {t('battery.openSettings')}
          </button>
          <p className="card-help" style={{ marginTop: 10 }} data-testid="battery-locked-note">
            {t('battery.locked')} {t('battery.instructions')}
          </p>
        </>
      )}

      {granted && (
        <button className="btn btn-outline" onClick={() => void refresh()} data-testid="battery-refresh">
          {t('battery.check')}
        </button>
      )}
    </div>
  );
}
