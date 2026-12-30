import { registerPlugin, Capacitor } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';

/**
 * A1.6 — Verrouillage de l'application (PIN / biométrie).
 *
 * Rien n'existait auparavant (grep `biometric|verrou|pin` : seule l'empreinte
 * matérielle anti-fraude). L'application contient un portefeuille en
 * ElyCoins et des e-mails PayPal : un verrou **optionnel** à l'ouverture
 * (empreinte/face ou code PIN) est désormais disponible.
 *
 *  - le verrou s'active à l'ouverture (et se réactive après inactivité) ;
 *  - le PIN est stocké **haché** (SHA-256) localement, jamais en clair ;
 *  - le biométrique est délégué à un plugin natif (`BiometricPlugin`) ;
 *  - le réglage vit dans Profil → Sécurité, avec désactivation possible.
 */

interface NativeBiometricPlugin {
  isAvailable(): Promise<{ available: boolean }>;
  authenticate(): Promise<{ success: boolean; reason?: string }>;
}
const Biometric = registerPlugin<NativeBiometricPlugin>('Biometric');

export type LockTimeout = '1' | '5' | '15' | '30' | '60' | 'never';

const KEY_ENABLED = 'elywalk.lock.enabled';
const KEY_PIN_HASH = 'elywalk.lock.pinHash';
const KEY_TIMEOUT = 'elywalk.lock.timeout';
/** Dernière activité (pour le réarmement après inactivité). */
const KEY_LAST_ACTIVE = 'elywalk.lock.lastActive';

export const LOCK_TIMEOUTS: { value: LockTimeout; labelKey: string }[] = [
  { value: '1', labelKey: 'lock.timeout.1' },
  { value: '5', labelKey: 'lock.timeout.5' },
  { value: '15', labelKey: 'lock.timeout.15' },
  { value: '30', labelKey: 'lock.timeout.30' },
  { value: '60', labelKey: 'lock.timeout.60' },
  { value: 'never', labelKey: 'lock.timeout.never' },
];

/** Durée d'inactivité (minutes) pour un timeout donné. */
export function timeoutMinutes(timeout: LockTimeout): number {
  if (timeout === 'never') return Number.POSITIVE_INFINITY;
  return Number(timeout);
}

async function readPref(key: string): Promise<string | null> {
  try {
    const { value } = await Preferences.get({ key });
    return value;
  } catch {
    return null;
  }
}

async function writePref(key: string, value: string): Promise<void> {
  try {
    await Preferences.set({ key, value });
  } catch {
    /* ignore */
  }
}

/** Le verrouillage est-il activé ? */
export async function isLockEnabled(): Promise<boolean> {
  return (await readPref(KEY_ENABLED)) === '1';
}

/** Une empreinte PIN a-t-elle été définie ? */
export async function hasPin(): Promise<boolean> {
  return (await readPref(KEY_PIN_HASH)) !== null;
}

/** Timeout d'inactivité courant. */
export async function getLockTimeout(): Promise<LockTimeout> {
  const value = await readPref(KEY_TIMEOUT);
  return (value === '1' || value === '5' || value === '15' || value === '30' || value === '60' || value === 'never')
    ? value
    : '5';
}

/**
 * Hache un PIN avec SHA-256 (Web Crypto). Le PIN n'est **jamais** stocké
 * en clair : seul son hachage est conservé.
 */
async function hashPin(pin: string): Promise<string> {
  const data = new TextEncoder().encode(`elywalk-lock:${pin}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** Vérifie un PIN contre le hachage stocké. */
export async function verifyPin(pin: string): Promise<boolean> {
  const stored = await readPref(KEY_PIN_HASH);
  if (!stored) return false;
  const computed = await hashPin(pin);
  return stored === computed;
}

/** Définit (ou change) le PIN. */
export async function setPin(pin: string): Promise<void> {
  const hash = await hashPin(pin);
  await writePref(KEY_PIN_HASH, hash);
}

/** Active le verrouillage. */
export async function enableLock(timeout: LockTimeout = '5'): Promise<void> {
  await writePref(KEY_ENABLED, '1');
  await writePref(KEY_TIMEOUT, timeout);
}

/** Désactive le verrouillage (et efface le PIN). */
export async function disableLock(): Promise<void> {
  await writePref(KEY_ENABLED, '0');
  await writePref(KEY_PIN_HASH, '');
}

/** Met à jour le timeout sans changer l'état du verrou. */
export async function setLockTimeout(timeout: LockTimeout): Promise<void> {
  await writePref(KEY_TIMEOUT, timeout);
}

/** Le biométrique est-il disponible ? */
export async function isBiometricAvailable(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false;
  try {
    const r = await Biometric.isAvailable();
    return !!r?.available;
  } catch {
    return false;
  }
}

/** Tente une authentification biométrique. */
export async function authenticateBiometric(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false;
  try {
    const r = await Biometric.authenticate();
    return !!r?.success;
  } catch {
    return false;
  }
}

/** Enregistre l'activité courante (pour le réarmement après inactivité). */
export async function markActive(): Promise<void> {
  await writePref(KEY_LAST_ACTIVE, String(Date.now()));
}

/** L'inactivité dépasse-t-elle le timeout ? */
export async function isInactivityExpired(): Promise<boolean> {
  if (!(await isLockEnabled())) return false;
  const timeout = await getLockTimeout();
  if (timeout === 'never') return false;
  const last = Number(await readPref(KEY_LAST_ACTIVE));
  if (!Number.isFinite(last)) return false;
  return Date.now() - last > timeoutMinutes(timeout) * 60_000;
}

/**
 * Vérifie l'identité : biométrique d'abord, puis PIN.
 *
 * Retourne `true` si l'utilisateur est authentifié.
 */
export async function unlock(): Promise<boolean> {
  // Biométrique d'abord (si disponible et configuré).
  if (await isBiometricAvailable()) {
    try {
      const ok = await authenticateBiometric();
      if (ok) { await markActive(); return true; }
    } catch {
      // repli sur le PIN
    }
  }
  // Repli : on demande le PIN (l'UI gère la saisie).
  return false;
}
