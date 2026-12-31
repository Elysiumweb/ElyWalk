/**
 * Relecture de l'introduction (§2.7).
 *
 * La feuille de bienvenue ne s'ouvrait qu'une fois (`onboardingDone`) : les
 * nouveaux utilisateurs qui l'avaient fermée trop vite ne pouvaient plus la
 * revoir. Le bouton « Revoir l'introduction » des Réglages émet cet
 * événement ; `ProductStatus` (toujours monté dans la coque) rouvre alors la
 * feuille à la première étape, sans effacer l'état d'onboarding déjà acquis.
 */
export const REPLAY_ONBOARDING_EVENT = 'elywalk:replay-onboarding';

export function requestOnboardingReplay(): void {
  try {
    window.dispatchEvent(new Event(REPLAY_ONBOARDING_EVENT));
  } catch {
    /* environnement sans DOM */
  }
}
