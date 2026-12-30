import { Preferences } from '@capacitor/preferences';

/**
 * A1.7 — Coach vocal.
 *
 * Utilise `speechSynthesis` (Web Speech API) pour annoncer les jalons
 * (5000 pas, kilomètre, milieu de l'objectif) et résumer la sortie à la fin.
 *
 * Respects :
 *  - **mode silencieux** : si l'utilisateur a désactivé les sons, aucune
 *    annonce n'est émise ;
 *  - **mode économique de la batterie** : si le mode d'économie de batterie
 *    de l'appareil est activé, les annonces sont supprimées (le texte
 *    reste consultables dans l'historique) ;
 *  - **réglage** : présence dans Réglages → Sortie (activation + langue).
 */

const KEY_ENABLED = 'elywalk.voice.enabled';
const KEY_LANG = 'elywalk.voice.lang';
const KEY_SUMMARY = 'elywalk.voice.summary';

interface NativeBatteryPlugin {
  getBatteryLevel(): Promise<{ level: number }>;
}
// Le plugin natif de batterie peut ne pas exister ; on le déclare pour le type.
// La détection du mode d'économie se fait via le niveau de batterie +
// la préférence système (iOS : `reduceMotion` ; Android : pas d'API fiable
// sans plugin, on se repose sur le signal réseau `navigator.connection`).

export interface VoiceConfig {
  enabled: boolean;
  lang: string;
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

export async function isVoiceEnabled(): Promise<boolean> {
  const value = await readPref(KEY_ENABLED);
  return value === null ? true : value === '1'; // défaut : activé
}

export async function getVoiceLang(): Promise<string> {
  const value = await readPref(KEY_LANG);
  return value || 'fr-FR';
}

export async function setVoiceEnabled(enabled: boolean): Promise<void> {
  await writePref(KEY_ENABLED, enabled ? '1' : '0');
}

export async function setVoiceLang(lang: string): Promise<void> {
  await writePref(KEY_LANG, lang);
}

/** Résumé vocal à l'arrivée : activé par défaut. */
export async function isVoiceSummaryEnabled(): Promise<boolean> {
  const value = await readPref(KEY_SUMMARY);
  return value === null ? true : value === '1';
}

export async function setVoiceSummaryEnabled(enabled: boolean): Promise<void> {
  await writePref(KEY_SUMMARY, enabled ? '1' : '0');
}

export async function getVoiceConfig(): Promise<VoiceConfig> {
  return {
    enabled: await isVoiceEnabled(),
    lang: await getVoiceLang(),
  };
}

/** La synthèse vocale est-elle disponible dans ce navigateur/navigateur ? */
export function isSpeechSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

/**
 * L'appareil est-il en mode d'économie de batterie / données ?
 *
 *  - `navigator.connection.saveData` (économie de données) ;
 *  - batterie faible (< 15 %) ⇒ mode économie.
 *
 * Le **mode silencieux** est géré par le réglage `isVoiceEnabled`
 * (l'utilisateur active/désactive les annonces).
 */
export async function isSilentOrBatterySaver(): Promise<boolean> {
  const conn = (navigator as unknown as { connection?: { saveData?: boolean } }).connection;
  if (conn && conn.saveData) return true;
  try {
    const getBattery = (navigator as unknown as {
      getBattery?: () => Promise<{ level: number }>;
    }).getBattery;
    if (!getBattery) return false;
    const b = await getBattery();
    return b.level < 0.15;
  } catch {
    return false;
  }
}

let lastUtterance: SpeechSynthesisUtterance | null = null;

function speak(text: string, lang: string): void {
  if (!isSpeechSupported()) return;
  try {
    // Annule les annonces en cours pour éviter l'effet « bourdonnant ».
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = lang;
    utter.rate = 1;
    utter.pitch = 1;
    lastUtterance = utter;
    window.speechSynthesis.speak(utter);
  } catch {
    /* ignore */
  }
}

/** Annonce un message simple (réglages, confirmations). */
export function announce(text: string, lang?: string): void {
  void (async () => {
    if (!(await isVoiceEnabled())) return;
    if (await isSilentOrBatterySaver().catch(() => false)) return;
    speak(text, lang || (await getVoiceLang()));
  })();
}

/**
 * Coach de sortie : annonce les jalons au fil de la marche.
 *
 * @param currentSteps Pas courant de la session.
 * @param target     Objectif de la sortie (en pas).
 * @param kmWalked   Kilomètres déjà parcourus.
 * @param lang       Langue de l'annonce (défaut : celle des préférences).
 */
export function coachMilestone(
  currentSteps: number,
  target: number,
  kmWalked: number,
  lang?: string
): void {
  void (async () => {
    if (!(await isVoiceEnabled())) return;
    if (await isSilentOrBatterySaver().catch(() => false)) return;
    const l = lang || (await getVoiceLang());

    if (currentSteps >= 5000 && currentSteps - lastMilestoneSteps < 5000
      || currentSteps === 5000) {
      if (currentSteps >= 5000 && !last5000Fired) {
        last5000Fired = true;
        speak(l.startsWith('en')
          ? '5000 steps. Great job, keep going!'
          : '5000 pas. Bravo, continuez comme ça !', l);
      }
    }
    if (kmWalked >= 1 && Math.floor(kmWalked) > lastKmFired) {
      lastKmFired = Math.floor(kmWalked);
      speak(l.startsWith('en')
        ? `${lastKmFired} kilometer. Excellent!`
        : `${lastKmFired} kilomètre. Excellent !`, l);
    }
    if (target > 0 && currentSteps >= target / 2 && !lastHalfFired) {
      lastHalfFired = true;
      speak(l.startsWith('en')
        ? 'Halfway to your goal. You are doing great!'
        : 'Mi-chemin de votre objectif. Vous êtes en forme !', l);
    }
  })();
}

/** Récapitulatif vocal de fin de sortie. */
export function coachSummary(steps: number, target: number, km: number, lang?: string): void {
  void (async () => {
    if (!(await isVoiceEnabled())) return;
    if (!(await isVoiceSummaryEnabled())) return;
    if (await isSilentOrBatterySaver().catch(() => false)) return;
    const l = lang || (await getVoiceLang());
    const goal = target > 0 ? Math.round((steps / target) * 100) : 100;
    const text = l.startsWith('en')
      ? `Walk finished. ${steps} steps, ${km.toFixed(2)} kilometers, ${goal}% of your goal. Bravo!`
      : `Sortie terminée. ${steps} pas, ${km.toFixed(2)} kilomètres, ${goal} % de votre objectif. Bravo !`;
    speak(text, l);
    // Réinitialise les marqueurs pour la prochaine sortie.
    last5000Fired = false;
    lastKmFired = 0;
    lastHalfFired = false;
  })();
}

// Marqueurs d'annonce (éviter les répétitions à chaque tick).
let lastMilestoneSteps = 0;
let last5000Fired = false;
let lastKmFired = 0;
let lastHalfFired = false;
