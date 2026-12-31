/**
 * Formats d'heure partagés des conversations.
 *
 * Ces deux helpers vivaient dans `FriendsPage` (§2.3 : « helpers copiés »).
 * Ils sont désormais la source unique pour l'heure d'un message et le
 * libellé court d'une conversation, réutilisables par tout écran de
 * messagerie sans dupliquer la logique de date.
 */

/** Heure d'un message : « 14:05 ». */
export function fmtTime(value: number | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  return date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
}

/**
 * Libellé court d'une conversation : l'heure seule si le message date
 * d'aujourd'hui, sinon « jour/mois » — comme les applications de messagerie.
 */
export function fmtWhen(ms: number, now: Date = new Date()): string {
  const d = new Date(ms);
  return d.toDateString() === now.toDateString()
    ? d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' });
}
