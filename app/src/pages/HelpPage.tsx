import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useI18n } from '../context/LocaleContext';
import { useToast } from '../components/Toast';
import NotificationBell from '../components/NotificationBell';

/**
 * A1.10 — Aide & support.
 *
 * Avant : l'utilisateur ne trouvait qu'un lien `mailto:` générique au bas du
 * profil. Celui-ci regroupe :
 *  - une **FAQ structurée** (validation des pas, plafonds, retraits, rencontres,
 *    annonces/consentement) ;
 *  - un **formulaire de contact** vers l'e-mail de support, avec
 *    catégorisation (bug / paiement / compte) ;
 *  - un accès depuis le profil **et** depuis les toasts d'erreur.
 */

interface FaqItem {
  qKey: string;
  aKey: string;
}

const FAQ_ITEMS: FaqItem[] = [
  { qKey: 'help.faq.validation.q', aKey: 'help.faq.validation.a' },
  { qKey: 'help.faq.caps.q', aKey: 'help.faq.caps.a' },
  { qKey: 'help.faq.withdrawals.q', aKey: 'help.faq.withdrawals.a' },
  { qKey: 'help.faq.meetups.q', aKey: 'help.faq.meetups.a' },
  { qKey: 'help.faq.ads.q', aKey: 'help.faq.ads.a' },
];

type SupportCategory = 'bug' | 'payment' | 'account' | 'other';

const CATEGORIES: { value: SupportCategory; labelKey: string }[] = [
  { value: 'bug', labelKey: 'help.cat.bug' },
  { value: 'payment', labelKey: 'help.cat.payment' },
  { value: 'account', labelKey: 'help.cat.account' },
  { value: 'other', labelKey: 'help.cat.other' },
];

const SUPPORT_EMAIL = 'support@elysium-esport.fr';

export default function HelpPage() {
  const { t, locale } = useI18n();
  const { toast } = useToast();
  const navigate = useNavigate();

  const [category, setCategory] = useState<SupportCategory>('bug');
  const [message, setMessage] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (message.trim().length < 5) {
      toast(t('help.messageTooShort'), 'error');
      return;
    }
    setBusy(true);
    try {
      const subject = `[ElyWalk · ${t(`help.cat.${category}` as never)}] ${message.trim().slice(0, 60)}`;
      const body = [
        `${t('help.field.name')}: ${name || '—'}`,
        `${t('help.field.email')}: ${email || '—'}`,
        `${t('help.field.category')}: ${t(`help.cat.${category}` as never)}`,
        '',
        message.trim(),
      ].join('\n');
      const href = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
      window.location.href = href;
      toast(t('help.sent'), 'success');
      setMessage('');
      setBusy(false);
    } catch {
      toast(t('help.sendError'), 'error');
      setBusy(false);
    }
  };

  const isFr = locale === 'fr';

  return (
    <div className="screen" data-testid="help-screen">
      <div className="screen-header">
        <div>
          <h1 className="screen-title">{t('help.title')}</h1>
          <div className="screen-sub">{t('help.subtitle')}</div>
        </div>
        <div className="header-actions">
          <NotificationBell />
          <button className="btn btn-ghost btn-sm" onClick={() => navigate(-1)}>{t('common.back')}</button>
        </div>
      </div>

      {/* FAQ structurée. */}
      <div className="card" data-testid="help-faq">
        <div className="card-title">{t('help.faq.title')}</div>
        {FAQ_ITEMS.map((item, idx) => (
          <details key={idx} className="faq-item" data-testid={`faq-${idx}`}>
            <summary>{t(item.qKey as never)}</summary>
            <p className="card-help">{t(item.aKey as never)}</p>
          </details>
        ))}
      </div>

      {/* Formulaire de contact. */}
      <div className="card" data-testid="help-form">
        <div className="card-title">{t('help.contact.title')}</div>
        <p className="card-help">{t('help.contact.body')}</p>

        <div className="field">
          <label>{t('help.field.category')}</label>
          <div className="chip-row">
            {CATEGORIES.map((cat) => (
              <button
                key={cat.value}
                className={`chip ${category === cat.value ? 'chip-active' : ''}`}
                onClick={() => setCategory(cat.value)}
                data-testid={`help-cat-${cat.value}`}
              >
                {t(cat.labelKey as never)}
              </button>
            ))}
          </div>
        </div>

        <div className="field">
          <label htmlFor="help-name">{t('help.field.name')}</label>
          <input id="help-name" className="input" value={name} onChange={(e) => setName(e.target.value)} data-testid="help-name" />
        </div>
        <div className="field">
          <label htmlFor="help-email">{t('help.field.email')}</label>
          <input
            id="help-email"
            className="input"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            data-testid="help-email"
          />
        </div>
        <div className="field">
          <label htmlFor="help-message">{t('help.field.message')}</label>
          <textarea
            id="help-message"
            className="input"
            rows={5}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder={isFr ? 'Décrivez votre problème…' : 'Describe your issue…'}
            data-testid="help-message"
          />
        </div>
        <button className="btn btn-gold" onClick={() => void submit()} disabled={busy} data-testid="help-send">
          {busy ? t('common.loading') : t('help.send')}
        </button>
        <p className="muted-xs" style={{ marginTop: 10 }}>
          {isFr ? `E-mail de support : ${SUPPORT_EMAIL}` : `Support email: ${SUPPORT_EMAIL}`}
        </p>
      </div>
    </div>
  );
}
