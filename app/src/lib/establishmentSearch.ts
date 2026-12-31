/**
 * Recherche d'établissements **par leur nom** — module pur (aucun Firebase).
 *
 * Constat (§2 / bug « barre de recherche ») : la barre GPS ne proposait que
 * des adresses postales (Photon/Nominatim). Chercher « ESIEE Paris » ou
 * « EVA Savigny-Le-Temple » — le **nom** d'un établissement partenaire, sans
 * connaître son adresse — ne donnait donc rien de fiable, alors même que ces
 * établissements sont déjà sur la carte ElyWalk.
 *
 * Ce module fournit la correspondance tolérante (sans accents, sans casse,
 * tous les mots de la requête doivent être présents) et le classement :
 * un nom qui **commence** par la requête passe devant un nom qui la contient,
 * puis devant une simple mention dans l'adresse ou la description. Quand un
 * point de référence est fourni, la proximité départage ensuite les ex æquo.
 */

export interface NamedPlaceRef {
  id?: string;
  name: string;
  address: string;
  description?: string | null;
  lat: number;
  lng: number;
}

/** Distance haversine (m), recopiée ici pour garder le module sans dépendance Leaflet/Firebase. */
function haversineM(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6_371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** « ESIEE-Paris » et « esiee paris » doivent se retrouver : casse, accents et ponctuation ignorés. */
export function normalizePlaceText(value: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Mots significatifs d'une requête (« eva savigny le temple »). */
function queryWords(query: string): string[] {
  return normalizePlaceText(query).split(' ').filter(Boolean);
}

/**
 * `true` si **tous** les mots de la requête apparaissent quelque part dans
 * le nom, l'adresse ou la description (ordre libre : « savigny eva » trouve
 * « EVA Savigny-Le-Temple »).
 */
export function establishmentMatchesQuery(place: NamedPlaceRef, query: string): boolean {
  const words = queryWords(query);
  if (!words.length) return true;
  const haystack = normalizePlaceText(`${place.name} ${place.address} ${place.description || ''}`);
  return words.every((word) => haystack.includes(word));
}

/** Score de pertinence d'un nom pour une requête (plus haut = meilleur). */
export function establishmentNameScore(place: NamedPlaceRef, query: string): number {
  const name = normalizePlaceText(place.name);
  const terms = normalizePlaceText(query);
  const words = queryWords(query);
  if (!terms) return 0;
  if (name === terms) return 100;
  if (name.startsWith(terms)) return 80;
  if (name.includes(terms)) return 60;
  if (words.length && words.every((w) => name.includes(w))) return 40;
  if (words.some((w) => name.includes(w))) return 20;
  return 0;
}

/**
 * Établissements correspondant à `query`, classés par pertinence du nom
 * puis, à égalité, par proximité du point `near` (s'il est fourni).
 */
export function searchEstablishmentsByName<T extends NamedPlaceRef>(
  places: T[],
  query: string,
  options: { near?: { lat: number; lng: number } | null; limit?: number } = {},
): T[] {
  const limit = options.limit ?? 6;
  const near = options.near ?? null;
  return places
    .filter((place) => Number.isFinite(place.lat) && Number.isFinite(place.lng) && establishmentMatchesQuery(place, query))
    .map((place) => ({
      place,
      score: establishmentNameScore(place, query),
      distance: near ? haversineM(near, place) : Number.POSITIVE_INFINITY,
    }))
    .sort((a, b) => b.score - a.score || a.distance - b.distance)
    .slice(0, Math.max(0, limit))
    .map((entry) => entry.place);
}

export interface EstablishmentSuggestionLike {
  id: string;
  label: string;
  lat: number;
  lng: number;
  kind: 'establishment';
  name: string;
}

/**
 * Convertit un établissement partenaire en suggestion de barre de recherche :
 * le **nom** ouvre le libellé (« ESIEE Paris — 2 boulevard Descartes, … »),
 * donc l'utilisateur retrouve ce qu'il a tapé au lieu d'une adresse nue.
 */
export function establishmentToSuggestion(place: NamedPlaceRef): EstablishmentSuggestionLike {
  const address = String(place.address || '').trim();
  return {
    id: `establishment-${place.id || `${place.lat.toFixed(5)},${place.lng.toFixed(5)}`}`,
    label: address ? `${place.name} — ${address}` : place.name,
    lat: place.lat,
    lng: place.lng,
    kind: 'establishment',
    name: place.name,
  };
}

/** Suggestions prêtes pour la barre d'adresse, filtrées et classées par nom. */
export function establishmentSuggestions(
  places: NamedPlaceRef[],
  query: string,
  options: { near?: { lat: number; lng: number } | null; limit?: number } = {},
): EstablishmentSuggestionLike[] {
  return searchEstablishmentsByName(places, query, options).map(establishmentToSuggestion);
}
