import { useI18n, type Locale } from '../../context/LocaleContext';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../Toast';
import { updateProfileLocale } from '../../lib/db';

/**
 * Réglages → Langue (appliquée immédiatement, sans redémarrage).
 *
 * A1.4 — le choix est **sauvegardé sur le profil** (`users/{uid}.locale`),
 * pas seulement sur l'appareil : le worker utilise ce champ pour formater
 * les notifications push dans la langue du compte, et un retour sur un
 * autre téléphone du même compte retrouve la bonne langue.
 */
export default function LanguageSection() {
  const { locale, setLocale, t } = useI18n();
  const { profile } = useAuth();
  const { toast } = useToast();

  const change = async (next: Locale) => {
    await setLocale(next);
    // Enregistrement côté serveur : best effort — un échec (hors ligne)
    // ne bloque pas l'affichage, la préférence locale reste utilisable.
    if (profile) {
      try {
        await updateProfileLocale(profile.uid, next);
      } catch (e) {
        console.warn('[i18n] persistence du profil', e);
      }
    }
    toast(next === 'fr' ? 'Langue : français.' : 'Language: English.', 'info');
  };

  return (
    <div className="card" data-testid="settings-language">
      <div className="card-title">{t('settings.title')} — {t('settings.language')}</div>
      <div className="field">
        <label htmlFor="language-select">{t('settings.language')}</label>
        <select
          id="language-select"
          className="input"
          aria-label={t('settings.language')}
          value={locale}
          onChange={(e) => void change(e.target.value as Locale)}
          data-testid="language-select"
        >
          <option value="fr">{t('settings.french')}</option>
          <option value="en">{t('settings.english')}</option>
        </select>
        <small className="card-help">
          {t('settings.language')}. Les libellés traduits, dates et nombres utilisent cette langue,
          et les notifications push suivent la langue du profil.
        </small>
      </div>
    </div>
  );
}
