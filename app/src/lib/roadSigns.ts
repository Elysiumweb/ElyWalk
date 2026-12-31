/**
 * Signalisation routière le long d'un itinéraire automobile — tout ce
 * qu'OpenStreetMap sait cartographier, sans clé API :
 * - feux de signalisation 🚦, stops 🛑, cédez-le-passage 🔻 ;
 * - passages piétons 🚸 (zebra, à feux, avec refuge…) ;
 * - travaux 🚧 (nœuds et tronçons `highway=construction`) ;
 * - radars fixes 📷 (nœuds `enforcement` / `highway=speed_camera`) ;
 * - passages à niveau 🚉, ronds-points 🔄 ;
 * - limitations de vitesse : tag `maxspeed` des voies, sinon valeur par
 *   défaut du type de voie en France (autoroute 130, nationale/secondaire
 *   80, agglomération 50…) affichée comme **estimation**, jamais relevée.
 *
 * Limite assumée : il n'existe **aucune source gratuite et sans clé** pour
 * le trafic en temps réel (bouchons instantanés) — Google/Waze/TomTom
 * exigent une clé API payante. Les travaux cartographiés, cause fréquente
 * de ralentissements, sont en revanche affichés.
 *
 * Tout est borné dans le temps et silencieux en cas d'échec : sans réseau,
 * le guidage fonctionne sans panneaux — c'est un confort, pas une dépendance.
 * Les fonctions d'analyse sont pures et testées unitairement ; seul
 * `fetchRoadDataAlongRoute` touche au réseau.
 */

import { haversineM, type Coords } from './geo';

export type RoadSignKind =
  | 'traffic_light'
  | 'stop'
  | 'give_way'
  | 'crossing'
  | 'construction'
  | 'speed_camera'
  | 'level_crossing'
  | 'roundabout';

export interface RoadSign {
  kind: RoadSignKind;
  lat: number;
  lng: number;
  /** Identifiant OpenStreetMap (`node/123`), pour les journaux. */
  osmId?: string;
  /**
   * Précision extraite des tags OSM quand elle existe : type de passage
   * piéton (`crossing=zebra|signals|island|unmarked`), type de travaux
   * (`construction=motorway`…), contrôle du radar (`enforcement=maxspeed`…).
   */
  detail?: string;
  /** Distance au tracé (m), renseignée par le tri de proximité. */
  distanceM?: number;
}

/** Nombre maximal de repères affichés sur la carte (les plus proches). */
export const MAX_ROAD_SIGNS = 160;

/** Pictogramme affiché sur la carte pour chaque type de signalisation. */
export const ROAD_SIGN_ICONS: Record<RoadSignKind, string> = {
  traffic_light: '🚦',
  stop: '🛑',
  give_way: '🔻',
  crossing: '🚸',
  construction: '🚧',
  speed_camera: '📷',
  level_crossing: '🚉',
  roundabout: '🔄',
};

/** Libellé court (légende), sans le détail OSM. */
export const ROAD_SIGN_LABELS: Record<RoadSignKind, string> = {
  traffic_light: 'Feux',
  stop: 'Stops',
  give_way: 'Cédez-le-passage',
  crossing: 'Passages piétons',
  construction: 'Travaux',
  speed_camera: 'Radars fixes',
  level_crossing: 'Passages à niveau',
  roundabout: 'Ronds-points',
};

/** Libellé complet d'un repère (info-bulle), précisé par `detail` si connu. */
export function roadSignLabel(sign: RoadSign): string {
  switch (sign.kind) {
    case 'traffic_light': return 'Feu de signalisation';
    case 'stop': return 'Panneau stop';
    case 'give_way': return 'Cédez le passage';
    case 'crossing':
      switch ((sign.detail || '').toLowerCase()) {
        case 'zebra': return 'Passage piéton';
        case 'signals': return 'Passage piéton à feux';
        case 'island': return 'Passage piéton avec refuge central';
        case 'unmarked': return 'Passage piéton non marqué';
        case 'marked': return 'Passage piéton marqué';
        default: return 'Passage piéton';
      }
    case 'construction': return 'Travaux';
    case 'speed_camera': return 'Radar fixe (donnée OpenStreetMap)';
    case 'level_crossing': return 'Passage à niveau';
    case 'roundabout': return 'Rond-point';
    default: return ROAD_SIGN_LABELS[sign.kind] || 'Signalisation';
  }
}

/**
 * Classe un élément OSM (d'après ses tags) parmi les signalisations
 * affichées. `null` = rien à montrer pour cet élément.
 */
function signKindFor(tags: Record<string, string>): { kind: RoadSignKind; detail?: string } | null {
  const highway = tags.highway;
  if (highway === 'speed_camera') return { kind: 'speed_camera', detail: tags.enforcement };
  switch (highway) {
    case 'traffic_signals': return { kind: 'traffic_light', detail: tags.traffic_signals };
    case 'stop': return { kind: 'stop' };
    case 'give_way': return { kind: 'give_way' };
    case 'level_crossing': return { kind: 'level_crossing' };
    case 'crossing':
      return tags.crossing === 'level_crossing'
        ? { kind: 'level_crossing' }
        : { kind: 'crossing', detail: tags.crossing };
    case 'construction': return { kind: 'construction', detail: tags.construction };
    default: break;
  }
  // Radar cartographié par son tag de contrôle, sans `highway` associé.
  if (tags.enforcement) return { kind: 'speed_camera', detail: tags.enforcement };
  return null;
}

export interface RoadWayLimit {
  /** Géométrie de la voie (ordonnée le long de la rue). */
  points: Coords[];
  /** Valeur du tag `maxspeed`, si la voie en porte un. */
  taggedKmh: number | null;
  highway: string;
}

export interface SpeedLimitAt {
  kmh: number;
  /** `tag` = relevé sur la carte ; `default` = déduit du type de voie. */
  source: 'tag' | 'default';
  highway?: string;
}

/**
 * Interprète une valeur OSM `maxspeed` : nombre (« 50 »), valeur conditionnelle
 * FR (« FR:urban » → 50), ou `none` (pas de limitation affichée → `null`).
 */
export function parseMaxspeed(raw: string | number | undefined | null): number | null {
  if (raw == null) return null;
  const value = String(raw).trim().toLowerCase();
  if (!value || value === 'none' || value === 'walk' || value === 'variable') return null;
  const FR_VALUES: Record<string, number> = {
    'fr:urban': 50,
    'fr:rural': 80,
    'fr:trunk': 110,
    'fr:motorway': 130,
  };
  if (FR_VALUES[value]) return FR_VALUES[value];
  const parsed = Number.parseFloat(value);
  if (!Number.isFinite(parsed)) return null;
  const kmh = Math.round(parsed);
  return kmh >= 5 && kmh <= 200 ? kmh : null;
}

/** Limitation par défaut d'un type de voie en France (estimation prudente). */
export function defaultSpeedLimitKmh(highway?: string): number | null {
  switch ((highway || '').trim()) {
    case 'motorway':
      return 130;
    case 'trunk':
      return 110;
    case 'primary':
    case 'secondary':
    case 'tertiary':
    case 'unclassified':
      return 80;
    case 'residential':
    case 'residential_link':
      return 50;
    case 'living_street':
      return 20;
    case 'motorway_link':
    case 'trunk_link':
    case 'primary_link':
    case 'secondary_link':
    case 'tertiary_link':
      return 70;
    case 'service':
    case 'track':
      return 30;
    default:
      return null;
  }
}

/** Distance (m) d'un point à un segment, en projection équidistante locale. */
export function distanceToSegmentM(point: Coords, a: Coords, b: Coords): number {
  const cosLat = Math.cos((point.lat * Math.PI) / 180);
  const toXY = (p: Coords) => ({ x: (p.lng - point.lng) * cosLat * 111_320, y: (p.lat - point.lat) * 110_574 });
  const pa = toXY(a);
  const pb = toXY(b);
  const dx = pb.x - pa.x;
  const dy = pb.y - pa.y;
  const lengthSq = dx * dx + dy * dy;
  if (!lengthSq) return Math.hypot(pa.x, pa.y);
  const t = Math.min(1, Math.max(0, -(pa.x * dx + pa.y * dy) / lengthSq));
  return Math.hypot(pa.x + t * dx, pa.y + t * dy);
}

/** Distance (m) au tracé le plus proche (dernier recours : distance aux sommets). */
export function distanceToRouteM(point: Coords, route: Coords[]): number {
  if (!route.length) return Number.POSITIVE_INFINITY;
  if (route.length === 1) return haversineM(point, route[0]);
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < route.length - 1; i += 1) {
    const d = distanceToSegmentM(point, route[i], route[i + 1]);
    if (d < best) best = d;
    if (best === 0) break;
  }
  return best;
}

interface OverpassElement {
  type?: string;
  id?: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  geometry?: Array<{ lat: number; lon: number }>;
  tags?: Record<string, string>;
}

export interface ParsedRoadData {
  signs: RoadSign[];
  ways: RoadWayLimit[];
}

/**
 * Extrait la signalisation (feux, stops, cédez-le-passage, passages piétons,
 * travaux, radars, passages à niveau, ronds-points) et les limitations d'une
 * réponse Overpass, en ne gardant que ce qui est proche du tracé (les
 * requêtes par zone renvoient des rues parallèles sans rapport avec
 * l'itinéraire). Les repères sont triés par distance au tracé et plafonnés
 * à `MAX_ROAD_SIGNS` pour rester lisibles.
 */
export function parseOverpassRoadData(
  elements: OverpassElement[],
  route: Coords[],
  options: { signRadiusM?: number; wayRadiusM?: number } = {},
): ParsedRoadData {
  const signRadiusM = options.signRadiusM ?? 100;
  const wayRadiusM = options.wayRadiusM ?? 80;
  const signs: RoadSign[] = [];
  const ways: RoadWayLimit[] = [];
  const seenSigns = new Set<string>();

  const pushSign = (sign: RoadSign) => {
    const osmId = sign.osmId || `${sign.kind}/${sign.lat},${sign.lng}`;
    if (seenSigns.has(osmId)) return;
    seenSigns.add(osmId);
    signs.push({ ...sign, osmId });
  };

  for (const element of elements || []) {
    const tags = element.tags || {};
    const highway = tags.highway;
    const geometry = Array.isArray(element.geometry) ? element.geometry : [];
    const geometryPoints: Coords[] = geometry
      .filter((pt) => Number.isFinite(pt.lat) && Number.isFinite(pt.lon))
      .map((pt) => ({ lat: pt.lat, lng: pt.lon }));
    const nodePoint = element.center && Number.isFinite(element.center.lat) && Number.isFinite(element.center.lon)
      ? { lat: element.center.lat, lng: element.center.lon }
      : typeof element.lat === 'number' && typeof element.lon === 'number' && Number.isFinite(element.lat) && Number.isFinite(element.lon)
        ? { lat: element.lat, lng: element.lon }
        : null;

    // Point le plus proche du tracé pour un élément linéaire (passage piéton
    // en traversée, tronçon de travaux, rond-point) : le repère se pose là
    // où la route le croise, pas au centre géométrique de la voie.
    const closestGeometryPoint = (): { point: Coords; distance: number } | null => {
      let best: { point: Coords; distance: number } | null = null;
      for (const pt of geometryPoints) {
        const distance = distanceToRouteM(pt, route);
        if (!best || distance < best.distance) best = { point: pt, distance };
      }
      return best;
    };

    const signInfo = signKindFor(tags);
    if (signInfo) {
      const near = geometryPoints.length ? closestGeometryPoint() : null;
      const point = near ? near.point : nodePoint;
      const distance = near ? near.distance : point ? distanceToRouteM(point, route) : Number.POSITIVE_INFINITY;
      if (point && Number.isFinite(point.lat) && Number.isFinite(point.lng) && distance <= signRadiusM) {
        pushSign({
          kind: signInfo.kind,
          lat: point.lat,
          lng: point.lng,
          detail: signInfo.detail || undefined,
          distanceM: Math.round(distance),
          osmId: `${element.type || 'node'}/${element.id ?? `${point.lat},${point.lng}`}`,
        });
      }
      // Un tronçon en travaux fermé ne sert pas à estimer la limitation.
      if (highway === 'construction') continue;
    }

    if (tags.junction === 'roundabout' && geometryPoints.length) {
      const near = closestGeometryPoint();
      if (near && near.distance <= signRadiusM) {
        pushSign({
          kind: 'roundabout',
          lat: near.point.lat,
          lng: near.point.lng,
          distanceM: Math.round(near.distance),
          osmId: `way/${element.id ?? `${near.point.lat},${near.point.lng}`}`,
        });
      }
    }

    if (!highway || geometryPoints.length < 2) continue;
    if (!geometryPoints.some((pt) => distanceToRouteM(pt, route) <= wayRadiusM)) continue;
    ways.push({ points: geometryPoints, taggedKmh: parseMaxspeed(tags.maxspeed), highway });
  }

  signs.sort((a, b) => (a.distanceM ?? 0) - (b.distanceM ?? 0));
  return { signs: signs.slice(0, MAX_ROAD_SIGNS), ways };
}

/**
 * Limitation applicable à une position : la voie la plus proche portant un
 * `maxspeed` l'emporte ; sinon on déduit la limite du type de la voie la plus
 * proche (estimation). `null` si rien d'exploitable n'est à proximité.
 */
export function speedLimitNearPosition(
  ways: RoadWayLimit[],
  position: Coords,
  options: { maxDistanceM?: number } = {},
): SpeedLimitAt | null {
  const maxDistanceM = options.maxDistanceM ?? 60;
  let nearestTagged: { distance: number; kmh: number; highway: string } | null = null;
  let nearestAny: { distance: number; highway: string } | null = null;
  for (const way of ways) {
    const distance = distanceToRouteM(position, way.points);
    if (!nearestAny || distance < nearestAny.distance) nearestAny = { distance, highway: way.highway };
    if (way.taggedKmh != null && (!nearestTagged || distance < nearestTagged.distance)) {
      nearestTagged = { distance, kmh: way.taggedKmh, highway: way.highway };
    }
  }
  if (nearestTagged && nearestTagged.distance <= maxDistanceM) {
    return { kmh: nearestTagged.kmh, source: 'tag', highway: nearestTagged.highway };
  }
  if (nearestAny && nearestAny.distance <= maxDistanceM) {
    const kmh = defaultSpeedLimitKmh(nearestAny.highway);
    if (kmh != null) return { kmh, source: 'default', highway: nearestAny.highway };
  }
  return null;
}

/** Échantillonne le tracé tous les ~500 m pour borner la requête Overpass. */
export function sampleRoutePoints(route: Coords[], stepM = 500, max = 40): Coords[] {
  if (route.length <= 2) return [...route];
  const samples: Coords[] = [route[0]];
  let sinceLast = 0;
  for (let i = 1; i < route.length; i += 1) {
    sinceLast += haversineM(route[i - 1], route[i]);
    if (sinceLast >= stepM && samples.length < max) {
      samples.push(route[i]);
      sinceLast = 0;
    }
  }
  const last = route[route.length - 1];
  if (samples[samples.length - 1] !== last) samples.push(last);
  return samples;
}

const OVERPASS_ENDPOINTS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
const roadDataCache = new Map<string, ParsedRoadData>();

/**
 * Récupère signalisation complète et limitations le long du tracé (Overpass, OSM).
 * Best effort : tout échec renvoie `null` et le guidage continue sans panneaux.
 * Les réponses sont mémorisées pour la session par signature du tracé.
 */
export async function fetchRoadDataAlongRoute(
  route: Coords[],
  options: { timeoutMs?: number } = {},
): Promise<ParsedRoadData | null> {
  if (!route.length) return null;
  // Échantillonnage plus fin que la valeur par défaut : une signalisation
  // entre deux points d'échantillon ne doit pas échapper à la requête.
  const samples = sampleRoutePoints(route, 250, 60);
  const cacheKey = samples.map((p) => `${p.lat.toFixed(3)},${p.lng.toFixed(3)}`).join('|');
  const cached = roadDataCache.get(cacheKey);
  if (cached) return cached;

  const around = samples.map((p) => `around:${p.lat.toFixed(5)},${p.lng.toFixed(5)},180`).join('');
  // Toute la signalisation cartographiée : nœuds de contrôle (feux, stops,
  // cédez-le-passage, passages piétons, passages à niveau, radars) et toutes
  // les voies (travaux, passages piétons en traversée, ronds-points,
  // limitations). Le filtrage fin par distance au tracé se fait côté client.
  const query = `[out:json][timeout:15];(node["highway"~"traffic_signals|stop|give_way|crossing|level_crossing|construction"](${around});node["enforcement"](${around});node["highway"="speed_camera"](${around});way["highway"](${around}););out geom;`;
  const timeoutMs = options.timeoutMs ?? 10_000;

  for (const endpoint of OVERPASS_ENDPOINTS) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? window.setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
        body: new URLSearchParams({ data: query }).toString(),
        signal: controller?.signal,
      });
      if (timer) window.clearTimeout(timer);
      if (!response.ok) continue;
      const data = (await response.json()) as { elements?: OverpassElement[] };
      const parsed = parseOverpassRoadData(data.elements || [], route);
      roadDataCache.set(cacheKey, parsed);
      return parsed;
    } catch {
      if (timer) window.clearTimeout(timer);
      /* on tente le miroir, puis on abandonne silencieusement */
    }
  }
  return null;
}
