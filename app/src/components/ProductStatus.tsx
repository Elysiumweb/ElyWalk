import { useEffect, useState } from 'react';
import { CalendarCheck, Footprints, ShieldCheck, type LucideIcon } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { resendVerification } from '../lib/auth-service';
import { updateUserFields } from '../lib/db';
import { REPLAY_ONBOARDING_EVENT } from '../lib/onboardingReplay';
import Sheet from './Sheet';

interface OnboardingStep {
  icon: LucideIcon;
  title: string;
  copy: string;
}

/**
 * Étapes de bienvenue : un pictogramme par étape (§2.7 — avant : texte seul,
 * indistinguable d'un paragraphe de CGU).
 */
const ONBOARDING_STEPS: OnboardingStep[] = [
  {
    icon: Footprints,
    title: 'Marchez et progressez',
    copy: 'Autorisez l’activité physique pour compter vos pas. Votre position n’est utilisée que sur la carte, à votre demande.',
  },
  {
    icon: CalendarCheck,
    title: 'Validez chaque jour',
    copy: 'Validez avant minuit — et autant de fois que vous voulez dans la journée. Les gains sont plafonnés et contrôlés.',
  },
  {
    icon: ShieldCheck,
    title: 'Gardez le contrôle',
    copy: 'Personnalisez votre objectif, consultez votre historique et gérez vos données depuis votre profil.',
  },
];

export default function ProductStatus() {
  const { user, profile } = useAuth();
  const [online, setOnline] = useState(navigator.onLine);
  const [step, setStep] = useState(0);
  const [replay, setReplay] = useState(false);

  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    addEventListener('online', on);
    addEventListener('offline', off);
    return () => {
      removeEventListener('online', on);
      removeEventListener('offline', off);
    };
  }, []);

  // « Revoir l’introduction » (Réglages) : rouvre la feuille à la 1re étape,
  // même quand `onboardingDone` est déjà posé.
  useEffect(() => {
    const reopen = () => {
      setStep(0);
      setReplay(true);
    };
    addEventListener(REPLAY_ONBOARDING_EVENT, reopen);
    return () => removeEventListener(REPLAY_ONBOARDING_EVENT, reopen);
  }, []);

  const done = async () => {
    setReplay(false);
    setStep(0);
    // En relecture, le flag est déjà posé : rien à écrire, on referme juste.
    if (profile && !profile.onboardingDone) {
      await updateUserFields(profile.uid, { onboardingDone: true });
    }
  };

  const onboardingOpen = !!profile && (!profile.onboardingDone || replay);
  const currentStep = ONBOARDING_STEPS[Math.min(step, ONBOARDING_STEPS.length - 1)];
  const StepIcon = currentStep.icon;

  return (
    <>
      {!online && (
        <div className="offline-banner">Hors ligne — les données seront synchronisées au retour du réseau.</div>
      )}
      {/*
        E-mail non confirmé : plus **aucun** blocage (2.2.5). Toutes les fonctions
        — pas, défis, amis, récompenses publicitaires, parrainage, dépenses et
        retraits — sont accessibles sans confirmation. La bannière reste une
        simple invitation, utile pour la récupération de compte.
      */}
      {user?.providerData.some((p) => p.providerId === 'password') && !user.emailVerified && (
        <div className="verification-banner" data-testid="verification-banner">
          E-mail non confirmé — tout fonctionne normalement, aucune fonction n’est bloquée. Confirmez-le seulement pour
          sécuriser la récupération de votre compte.{' '}
          <button onClick={() => resendVerification()}>Renvoyer l’e-mail</button> ·{' '}
          <button
            onClick={async () => {
              await user.reload();
              await user.getIdToken(true);
              location.reload();
            }}
          >
            J’ai vérifié
          </button>
        </div>
      )}
      <Sheet open={onboardingOpen} onClose={() => void done()} title="Bienvenue dans ElyWalk">
        <div className="onboarding-sheet" data-testid="onboarding">
          <div className="onboarding-art" aria-hidden="true">
            <StepIcon />
          </div>
          <h3>{currentStep.title}</h3>
          <p className="onboarding-copy">{currentStep.copy}</p>
          <div className="onboarding-dots" role="status" aria-label={`Étape ${step + 1} sur ${ONBOARDING_STEPS.length}`}>
            {ONBOARDING_STEPS.map((s, index) => (
              <span key={s.title} className={`onboarding-dot ${index === step ? 'onboarding-dot-active' : ''}`} aria-hidden="true" />
            ))}
          </div>
          {step < ONBOARDING_STEPS.length - 1 ? (
            <button className="btn btn-gold" onClick={() => setStep(step + 1)}>
              Suivant
            </button>
          ) : (
            <button className="btn btn-gold" onClick={() => void done()}>
              Commencer
            </button>
          )}
        </div>
      </Sheet>
    </>
  );
}
