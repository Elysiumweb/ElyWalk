import { describe, expect, it } from 'vitest';
import {
  defaultSpeedLimitKmh,
  parseMaxspeed,
  parseOverpassRoadData,
  sampleRoutePoints,
  speedLimitNearPosition,
  distanceToRouteM,
} from './roadSigns';

const ROUTE = [
  { lat: 48.85, lng: 2.35 },
  { lat: 48.86, lng: 2.36 },
];

describe('parseMaxspeed', () => {
  it('lit les valeurs numériques et les valeurs conditionnelles FR', () => {
    expect(parseMaxspeed('50')).toBe(50);
    expect(parseMaxspeed(' 30 ')).toBe(30);
    expect(parseMaxspeed('FR:urban')).toBe(50);
    expect(parseMaxspeed('FR:rural')).toBe(80);
  });

  it('écarte les valeurs inexploitables plutôt que d’inventer une limite', () => {
    expect(parseMaxspeed('none')).toBeNull();
    expect(parseMaxspeed('')).toBeNull();
    expect(parseMaxspeed(undefined)).toBeNull();
    expect(parseMaxspeed('3')).toBeNull();
  });
});

describe('defaultSpeedLimitKmh', () => {
  it('déduit la limite du type de voie en France', () => {
    expect(defaultSpeedLimitKmh('motorway')).toBe(130);
    expect(defaultSpeedLimitKmh('primary')).toBe(80);
    expect(defaultSpeedLimitKmh('residential')).toBe(50);
    expect(defaultSpeedLimitKmh('footway')).toBeNull();
  });
});

describe('parseOverpassRoadData', () => {
  it('garde les feux et stops proches du tracé et écarte les rues parallèles', () => {
    const here = { lat: 48.855, lng: 2.355 };
    const far = { lat: 48.9, lng: 2.45 };
    const parsed = parseOverpassRoadData(
      [
        { type: 'node', id: 1, lat: here.lat, lon: here.lng, tags: { highway: 'traffic_signals' } },
        { type: 'node', id: 2, lat: far.lat, lon: far.lng, tags: { highway: 'stop' } },
        { type: 'way', id: 3, geometry: [{ lat: 48.85, lon: 2.35 }, { lat: 48.86, lon: 2.36 }], tags: { highway: 'residential', maxspeed: '30' } },
      ],
      ROUTE,
    );
    expect(parsed.signs).toEqual([expect.objectContaining({ kind: 'traffic_light', osmId: 'node/1' })]);
    expect(parsed.ways).toHaveLength(1);
    expect(parsed.ways[0].taggedKmh).toBe(30);
  });

  it('la limite relevée l’emporte sur l’estimation par type de voie', () => {
    const ways = [
      { points: ROUTE, taggedKmh: 30, highway: 'residential' },
      { points: [{ lat: 48.9, lng: 2.45 }, { lat: 48.91, lng: 2.46 }], taggedKmh: null, highway: 'motorway' },
    ];
    expect(speedLimitNearPosition(ways, ROUTE[0])).toEqual({ kmh: 30, source: 'tag', highway: 'residential' });
    const untagged = [{ points: ROUTE, taggedKmh: null, highway: 'primary' }];
    expect(speedLimitNearPosition(untagged, ROUTE[0])).toEqual({ kmh: 80, source: 'default', highway: 'primary' });
    expect(speedLimitNearPosition(untagged, { lat: 48.0, lng: 3.0 })).toBeNull();
  });
});

describe('géométrie de tracé', () => {
  it('mesure la distance d’un point au segment le plus proche', () => {
    expect(distanceToRouteM({ lat: 48.851, lng: 2.351 }, ROUTE)).toBeLessThan(200);
    expect(distanceToRouteM({ lat: 48.0, lng: 2.35 }, ROUTE)).toBeGreaterThan(50_000);
  });

  it('échantillonne un long tracé sans exploser le nombre de requêtes', () => {
    const long = Array.from({ length: 200 }, (_, i) => ({ lat: 48 + i * 0.01, lng: 2 + i * 0.01 }));
    const samples = sampleRoutePoints(long);
    expect(samples.length).toBeLessThanOrEqual(41);
    expect(samples[0]).toEqual(long[0]);
    expect(samples[samples.length - 1]).toEqual(long[long.length - 1]);
  });
});

import { MAX_ROAD_SIGNS, roadSignLabel, ROAD_SIGN_ICONS } from './roadSigns';

describe('signalisation complète (Overpass)', () => {
  const near = { lat: 48.855, lng: 2.355 };

  it('reconnaît cédez-le-passage, passages piétons, radars et passages à niveau', () => {
    const parsed = parseOverpassRoadData(
      [
        { type: 'node', id: 11, lat: near.lat, lon: near.lng, tags: { highway: 'give_way' } },
        { type: 'node', id: 12, lat: near.lat, lon: near.lng, tags: { highway: 'crossing', crossing: 'zebra' } },
        { type: 'node', id: 13, lat: near.lat, lon: near.lng, tags: { highway: 'crossing', crossing: 'signals' } },
        { type: 'node', id: 14, lat: near.lat, lon: near.lng, tags: { enforcement: 'maxspeed' } },
        { type: 'node', id: 15, lat: near.lat, lon: near.lng, tags: { highway: 'speed_camera' } },
        { type: 'node', id: 16, lat: near.lat, lon: near.lng, tags: { highway: 'level_crossing' } },
        { type: 'node', id: 17, lat: 48.9, lon: 2.45, tags: { highway: 'give_way' } },
      ],
      ROUTE,
    );
    const byKind = (kind: string) => parsed.signs.filter((s) => s.kind === kind);
    expect(byKind('give_way')).toHaveLength(1);
    expect(byKind('crossing')).toHaveLength(2);
    expect(byKind('crossing')[0].detail).toBe('zebra');
    expect(byKind('speed_camera')).toHaveLength(2);
    expect(byKind('level_crossing')).toHaveLength(1);
    expect(parsed.signs.some((s) => s.osmId === 'node/17')).toBe(false);
    expect(ROAD_SIGN_ICONS.give_way).toBe('🔻');
    expect(roadSignLabel({ kind: 'crossing', lat: 0, lng: 0, detail: 'signals' })).toBe('Passage piéton à feux');
    expect(roadSignLabel({ kind: 'give_way', lat: 0, lng: 0 })).toBe('Cédez le passage');
  });

  it('pose les travaux et ronds-points sur le point de voie le plus proche du tracé', () => {
    const parsed = parseOverpassRoadData(
      [
        { type: 'way', id: 21, geometry: [{ lat: 48.85, lon: 2.35 }, { lat: 48.86, lon: 2.36 }], tags: { highway: 'construction', construction: 'motorway' } },
        { type: 'way', id: 22, geometry: [{ lat: 48.852, lon: 2.352 }, { lat: 48.858, lon: 2.358 }], tags: { highway: 'residential', junction: 'roundabout' } },
      ],
      ROUTE,
    );
    const works = parsed.signs.find((s) => s.kind === 'construction');
    expect(works?.detail).toBe('motorway');
    expect(works?.osmId).toBe('way/21');
    expect(parsed.signs.some((s) => s.kind === 'roundabout' && s.osmId === 'way/22')).toBe(true);
    expect(parsed.ways.some((w) => w.highway === 'construction')).toBe(false);
    expect(roadSignLabel({ kind: 'construction', lat: 0, lng: 0 })).toBe('Travaux');
  });

  it('plafonne les repères aux plus proches du tracé', () => {
    const elements = Array.from({ length: MAX_ROAD_SIGNS + 60 }, (_, i) => ({
      type: 'node' as const,
      id: 1000 + i,
      lat: 48.85 + (i % 50) * 0.0002,
      lon: 2.35 + (i % 40) * 0.0002,
      tags: { highway: 'stop' },
    }));
    const parsed = parseOverpassRoadData(elements, ROUTE);
    expect(parsed.signs.length).toBeLessThanOrEqual(MAX_ROAD_SIGNS);
    const distances = parsed.signs.map((s) => s.distanceM ?? 0);
    const sorted = [...distances].sort((a, b) => a - b);
    expect(distances).toEqual(sorted);
  });
});
