import { useEffect, useState } from 'react';
import { useI18n } from '../../context/LocaleContext';
import { useToast } from '../Toast';
import {
  getVoiceConfig,
  setVoiceEnabled,
  setVoiceLang,
  isVoiceSummaryEnabled,
  setVoiceSummaryEnabled,
  isSpeechSupported,
  announce,
} from '../../lib/voiceCoach';

/**
 * A1.7 — Coach vocal (Réglages → Sortie).
 *
 * Permet d'activer/désactiver les annonces vocales, de choisir la langue,
 * d'activer le résumé à l'arrivée, et de tester la synthèse vocale.
 */
export default function VoiceSection() {
  const { t, locale } = useI18n();
  const { toast } = useToast();

  const [enabled, setEnabled] = useState(true);
  const [summary, setSummary] = useState(true);
  const [lang, setLang] = useState('fr-FR');
  const [supported, setSupported] = useState(true);

  useEffect(() => {
    void (async () => {
      const cfg = await getVoiceConfig();
      setEnabled(cfg.enabled);
      setLang(cfg.lang);
      setSummary(await isVoiceSummaryEnabled());
      setSupported(isSpeechSupported());
    })();
  }, []);

  const toggle = async (next: boolean) => {
    await setVoiceEnabled(next);
    setEnabled(next);
    toast(next ? t('voice.enabled') : t('voice.disabled'), 'success');
  };

  const toggleSummary = async (next: boolean) => {
    await setVoiceSummaryEnabled(next);
    setSummary(next);
  };

  const changeLang = async (value: string) => {
    await setVoiceLang(value);
    setLang(value);
  };

  const test = () => {
    announce(
      locale === 'en'
        ? 'Voice coach is working. You just reached five thousand steps!'
        : 'Le coach vocal fonctionne. Vous venez de dépasser cinq mille pas !',
      lang
    );
  };

  return (
    <div className="card" data-testid="settings-voice">
      <div className="card-title">{t('voice.title')}</div>
      <p className="card-help" style={{ marginBottom: 12 }}>{t('voice.hint')}</p>

      {!supported && (
        <p className="card-help" style={{ color: 'var(--danger)' }} data-testid="voice-unsupported">
          {t('voice.unsupported')}
        </p>
      )}

      <div className="row-between" style={{ marginBottom: 12 }}>
        <span>{t('voice.enable')}</span>
        <label className="switch">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => void toggle(e.target.checked)}
            data-testid="voice-enable-toggle"
          />
          <span className="slider" />
        </label>
      </div>

      <div className="row-between" style={{ marginBottom: 12 }}>
        <span>{t('voice.summary')}</span>
        <label className="switch">
          <input
            type="checkbox"
            checked={summary}
            onChange={(e) => void toggleSummary(e.target.checked)}
            data-testid="voice-summary-toggle"
          />
          <span className="slider" />
        </label>
      </div>

      <div className="field">
        <label htmlFor="voice-lang">Langue</label>
        <select
          id="voice-lang"
          className="input"
          value={lang}
          onChange={(e) => void changeLang(e.target.value)}
          data-testid="voice-lang-select"
        >
          <option value="fr-FR">Français</option>
          <option value="en-GB">English</option>
        </select>
      </div>

      <div className="section-gap" />
      <button className="btn btn-outline" onClick={test} disabled={!supported} data-testid="voice-test">
        Tester le coach
      </button>
    </div>
  );
}
