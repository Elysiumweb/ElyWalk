/**
 * A1.1 — Traitement d'un code QR scanné (ou d'un deep-link reçu).
 *
 * Une URL scannée peut contenir :
 *  - `?ref=CODE`         : lien de parrainage (`/?ref=XXX`) ;
 *  - `/events?e=ID`      : invitation de rencontre → s'inscrire ;
 *  - `elywalk://referral?code=XXX` : scheme natif (deep-link Android).
 *
 * Le même traitement est réutilisé par le lancement d'application
 * (`CapApp.getLaunchUrl`) et par le scan : une seule source de vérité, donc
 * un comportement identique quel que soit le chemin d'entrée.
 */
import type { UserProfile } from './types';

export interface ScannedLink {
  kind: 'referral' | 'event' | 'unknown';
  /** Code de parrainage (le cas échéant). */
  referralCode?: string;
  /** Identifiant d'événement (le cas échéant). */
  eventId?: string;
}

/** Parse une valeur scannée en lien structuré. */
export function parseScannedValue(raw: string): ScannedLink {
  const value = String(raw || '').trim();
  if (!value) return { kind: 'unknown' };

  // Scheme natif : `elywalk://referral?code=XXX`
  if (/^elywalk:/i.test(value)) {
    try {
      const url = new URL(value);
      const code = url.searchParams.get('code');
      if (code) return { kind: 'referral', referralCode: code.toUpperCase() };
    } catch {
      // fallthrough
    }
    return { kind: 'unknown' };
  }

  try {
    const url = new URL(value);
    const ref = url.searchParams.get('ref');
    if (ref) return { kind: 'referral', referralCode: ref.toUpperCase() };
    const e = url.searchParams.get('e');
    if (e) return { kind: 'event', eventId: e };
    return { kind: 'unknown' };
  } catch {
    // Pas une URL : un code de parrainage brut (6 caractères alphanumériques).
    if (/^[A-Z2-9]{6}$/i.test(value)) {
      return { kind: 'referral', referralCode: value.toUpperCase() };
    }
    return { kind: 'unknown' };
  }
}

export interface ScanHandling {
  /** Lien parrainage → appliquer le code sur le profil courant. */
  applyReferral: (code: string) => Promise<boolean> | boolean;
  /** Lien rencontre → s'inscrire à l'événement. */
  joinEvent: (eventId: string) => Promise<boolean> | boolean;
}

/**
 * Applique un résultat de scan via les callbacks fournis.
 *
 * Retourne `true` si la valeur a été **consommée** (le scan peut s'arrêter),
 * `false` sinon (code invalide : le scan continue ou s'arrête selon l'UI).
 */
export async function handleScannedValue(
  raw: string,
  handling: ScanHandling,
  profile?: UserProfile | null,
): Promise<boolean> {
  const link = parseScannedValue(raw);
  if (link.kind === 'referral') {
    // Un ami scanne le QR d'un autre ami : le code est appliqué sur son compte.
    const applied = await handling.applyReferral(link.referralCode!);
    return applied;
  }
  if (link.kind === 'event' && link.eventId) {
    await handling.joinEvent(link.eventId);
    return true;
  }
  return false;
}
