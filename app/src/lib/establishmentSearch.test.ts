import { describe, expect, it } from 'vitest';
import {
  establishmentMatchesQuery,
  establishmentNameScore,
  establishmentToSuggestion,
  normalizePlaceText,
  searchEstablishmentsByName,
} from './establishmentSearch';

const PLACES = [
  { id: 'eva', name: 'EVA Savigny-Le-Temple', address: '1 place des Droits de l’Homme, 77176 Savigny-le-Temple', description: 'École', lat: 48.595, lng: 2.592 },
  { id: 'esiee', name: 'ESIEE Paris', address: '2 boulevard Descartes, 77420 Champs-sur-Marne', description: 'Grande école d’ingénieurs', lat: 48.839, lng: 2.584 },
  { id: 'cafe', name: 'Café de Paris', address: '12 rue de Rivoli, 75004 Paris', lat: 48.856, lng: 2.35 },
];

describe('recherche d’établissement par son nom', () => {
  it('retrouve « ESIEE Paris » sans connaître l’adresse, sans casse ni accent', () => {
    expect(searchEstablishmentsByName(PLACES, 'esiee paris').map((p) => p.id)).toEqual(['esiee']);
    expect(searchEstablishmentsByName(PLACES, 'ESIEE').map((p) => p.id)).toEqual(['esiee']);
  });

  it('retrouve « EVA Savigny-Le-Temple » avec des mots dans le désordre', () => {
    expect(searchEstablishmentsByName(PLACES, 'savigny eva').map((p) => p.id)).toEqual(['eva']);
    expect(establishmentMatchesQuery(PLACES[0], 'eva temple')).toBe(true);
    expect(establishmentMatchesQuery(PLACES[0], 'eva lyon')).toBe(false);
  });

  it('classe les débuts de nom devant les simples mentions', () => {
    expect(establishmentNameScore(PLACES[1], 'esiee')).toBeGreaterThan(establishmentNameScore(PLACES[2], 'esiee'));
    expect(establishmentNameScore(PLACES[0], 'eva')).toBe(80);
    const parisHits = searchEstablishmentsByName(PLACES, 'paris').map((p) => p.id);
    expect(parisHits).toContain('esiee');
    expect(parisHits).toContain('cafe');
    expect(normalizePlaceText('  ESIEE—Paris  ')).toBe('esiee paris');
  });

  it('le libellé de suggestion commence par le nom de l’établissement', () => {
    const suggestion = establishmentToSuggestion(PLACES[1]);
    expect(suggestion.label).toContain('ESIEE Paris');
    expect(suggestion.label).toContain('boulevard Descartes');
    expect(suggestion.kind).toBe('establishment');
    expect(suggestion.id).toBe('establishment-esiee');
  });

  it('écarte les fiches sans coordonnées plutôt que de les proposer', () => {
    const broken = [{ name: 'Sans GPS', address: 'Paris', lat: Number.NaN, lng: 2.35 }];
    expect(searchEstablishmentsByName(broken, 'gps')).toEqual([]);
  });
});
