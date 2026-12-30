import L from 'leaflet';
import {
  cartoTileUrl,
  DEFAULT_BASE_MAP,
  OSM_TILE_URL,
  CARTO_ATTRIBUTION,
  OSM_ATTRIBUTION,
  type BaseMapStyle,
} from './carto';

/**
 * A1.12 — Carte consultable hors ligne.
 *
 * Constat : sans connexion, la carte Leaflet restait vide (tuiles non
 * chargées). Ce module ajoute :
 *
 *  - un **cache local de tuiles** (Cache Storage) pour la zone couverte
 *    pendant une sortie : les tuiles déjà vues restent consultables hors
 *    ligne ;
 *  - une **téléchargement de zone optionnel** (zone rectangulaire — une
 *    ville) : précharge les tuiles pour une zone choisie par l'utilisateur ;
 *  - un **indicateur visuel de mode hors ligne** sur la carte.
 *
 * Le cache intercepte les requêtes de tuiles : en ligne, la tuile est
 * servie par le réseau **et** enregistrée dans le cache ; hors ligne, la
 * tuile est servie depuis le cache (ou la tuile « hors ligne » est affichée
 * si jamais elle n'y est pas).
 */

const CACHE_NAME = 'elywalk-map-tiles';
const TILE_SIZE = 256;

function tileUrl(style: BaseMapStyle, z: number, x: number, y: number): string {
  return cartoTileUrl(style).replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
}

function osmTileUrl(z: number, x: number, y: number): string {
  return OSM_TILE_URL.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
}

/** Ouvre (ou crée) le cache de tuiles. */
async function getCache(): Promise<Cache | null> {
  if (typeof caches === 'undefined') return null;
  try {
    return await caches.open(CACHE_NAME);
  } catch {
    return null;
  }
}

/** Le navigateur est-il hors ligne ? */
export function isOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/**
 * Enregistre une tuile dans le cache.
 *
 * `url` est la URL de la tuile ; `blob` son contenu (ImageBitmap/Blob).
 */
export async function cacheTile(url: string, blob: Blob): Promise<void> {
  const cache = await getCache();
  if (!cache) return;
  try {
    await cache.put(url, new Response(blob));
  } catch {
    /* ignore : le cache peut être plein */
  }
}

/** Vérifie si une tuile est dans le cache. */
export async function isTileCached(url: string): Promise<boolean> {
  const cache = await getCache();
  if (!cache) return false;
  try {
    return (await cache.match(url)) !== undefined;
  } catch {
    return false;
  }
}

/** Compte les tuiles en cache (pour l'indicateur / diagnostics). */
export async function countCachedTiles(): Promise<number> {
  const cache = await getCache();
  if (!cache) return 0;
  try {
    const keys = await cache.keys();
    return keys.length;
  } catch {
    return 0;
  }
}

/**
 * Précharge les tuiles d'une zone rectangulaire (zone de téléchargement).
 *
 * @param bounds  Bounding box [[south, west], [north, east]].
 * @param style   Style de fond de carte.
 * @param zooms   Niveaux de zoom à précharger.
 * @param onProgress Callback (nombre de tuiles enregistrées / total).
 */
export async function downloadZone(
  bounds: [[number, number], [number, number]],
  style: BaseMapStyle = DEFAULT_BASE_MAP,
  zooms: number[] = [12, 13, 14, 15, 16],
  onProgress?: (done: number, total: number) => void
): Promise<number> {
  const cache = await getCache();
  if (!cache) return 0;
  const [south, west] = bounds[0];
  const [north, east] = bounds[1];
  let saved = 0;
  for (const z of zooms) {
    const xMin = Math.floor((west + 180) / 360 * Math.pow(2, z));
    const xMax = Math.floor((east + 180) / 360 * Math.pow(2, z));
    const yMin = Math.floor((1 - Math.log(Math.tan(north * Math.PI / 180) + 1 / Math.cos(north * Math.PI / 180)) / Math.PI) / 2 * Math.pow(2, z));
    const yMax = Math.floor((1 - Math.log(Math.tan(south * Math.PI / 180) + 1 / Math.cos(south * Math.PI / 180)) / Math.PI) / 2 * Math.pow(2, z));
    for (let x = xMin; x <= xMax; x++) {
      for (let y = yMin; y <= yMax; y++) {
        const url = tileUrl(style, z, x, y);
        if (await isTileCached(url)) { saved++; continue; }
        try {
          const resp = await fetch(url, { cache: 'no-cache' });
          if (resp.ok) {
            await cache.put(url, new Response(await resp.blob()));
            saved++;
          }
        } catch {
          // Hors ligne ou erreur : on passe.
        }
      }
    }
    onProgress?.(saved, -1);
  }
  return saved;
}

/** Efface le cache de tuiles. */
export async function clearTileCache(): Promise<void> {
  if (typeof caches === 'undefined') return;
  try {
    await caches.delete(CACHE_NAME);
  } catch {
    /* ignore */
  }
}

/**
 * Ajoute un fond de carte avec **cache hors ligne** et indicateur.
 *
 * Remplace `addBaseMap` pour l'écran de carte : les tuiles chargées en
 * ligne sont enregistrées dans le cache, et hors ligne les tuiles déjà
 * vues sont servies depuis le cache.
 */
export function addOfflineBaseMap(
  map: L.Map,
  options: { style?: BaseMapStyle; maxZoom?: number; minZoom?: number } = {},
): L.TileLayer {
  const style = options.style || DEFAULT_BASE_MAP;
  const maxZoom = options.maxZoom ?? 20;

  // Une seule tuile « hors ligne » générique (retourne une tuile grise avec icône).
  const offlineTile = makeOfflineTile();

  const layer = L.tileLayer(cartoTileUrl(style), {
    maxZoom,
    minZoom: options.minZoom,
    attribution: CARTO_ATTRIBUTION,
    crossOrigin: true,
  }).addTo(map);

  // Intercepter les erreurs de tuile : servir le cache si disponible, sinon la tuile « hors ligne ».
  interface TileErrorEvent extends L.LeafletEvent { tile?: HTMLImageElement; }
  layer.on('tileerror', async (e: TileErrorEvent) => {
    const tile = e.tile;
    if (!tile) return;
    const url = tile.getAttribute('data-src') || tile.src;
    if (!url) return;
    const cache = await getCache();
    const cached = cache ? await cache.match(url) : undefined;
    if (cached) {
      const blob = await cached.blob();
      const objectUrl = URL.createObjectURL(blob);
      tile.src = objectUrl;
      tile.onload = () => URL.revokeObjectURL(objectUrl);
    } else {
      tile.src = offlineTile;
    }
  });

  // Enregistrer les tuiles chargées en ligne dans le cache.
  interface TileLoadEvent extends L.LeafletEvent { tile?: HTMLImageElement; }
  layer.on('tileload', async (e: TileLoadEvent) => {
    const tile = e.tile;
    if (!tile) return;
    const url = tile.getAttribute('data-src') || tile.src;
    if (!url || !url.startsWith('http')) return;
    try {
      const resp = await fetch(url, { cache: 'no-store' });
      if (resp.ok) await cacheTile(url, await resp.blob());
    } catch {
      /* ignore */
    }
  });

  // Repli OSM si CARTO refuse les tuiles.
  let errors = 0;
  let swapped = false;
  const swap = () => {
    if (swapped) return;
    swapped = true;
    layer.remove();
    L.tileLayer(OSM_TILE_URL, { maxZoom, attribution: OSM_ATTRIBUTION, crossOrigin: true }).addTo(map);
  };
  layer.on('tileerror', () => {
    errors += 1;
    if (errors >= 3 && !isOffline()) swap();
  });

  // Indicateur visuel de mode hors ligne.
  addOfflineIndicator(map);

  return layer;
}

/** Ajoute (ou retire) l'indicateur visuel de mode hors ligne sur la carte. */
function addOfflineIndicator(map: L.Map): void {
  const update = () => {
    const existing = map.getContainer().querySelector('.ely-offline-indicator');
    if (isOffline()) {
      if (!existing) {
        const div = document.createElement('div');
        div.className = 'ely-offline-indicator';
        div.setAttribute('data-testid', 'map-offline-indicator');
        div.textContent = '📴 Hors ligne — carte locale';
        map.getContainer().appendChild(div);
      }
    } else if (existing) {
      existing.remove();
    }
  };
  update();
  window.addEventListener('online', update);
  window.addEventListener('offline', update);
  // Le `tileload` peut changer l'état (tuiles servies du cache).
  map.on('tileload', update);
  map.on('tileerror', update);
}

/** Génère une tuile SVG « hors ligne » en data URI (image de repli). */
function makeOfflineTile(): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${TILE_SIZE}" height="${TILE_SIZE}">
    <rect width="100%" height="100%" fill="#e8e6e1"/>
    <text x="50%" y="50%" text-anchor="middle" dominant-baseline="middle"
      font-family="sans-serif" font-size="20" fill="#999">⊘</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

/**
 * Calcule le bounding box d'une zone « ville » autour d'un point.
 *
 * Une zone de ~5 km de rayon (approximation d'une ville moyenne) :
 * le téléchargement précharge les tuiles pour naviguer sans connexion.
 */
export function cityZoneAround(lat: number, lng: number, radiusKm = 5): [[number, number], [number, number]] {
  const latDelta = radiusKm / 111;
  const lngDelta = radiusKm / (111 * Math.cos((lat * Math.PI) / 180));
  return [
    [lat - latDelta, lng - lngDelta],
    [lat + latDelta, lng + lngDelta],
  ];
}
