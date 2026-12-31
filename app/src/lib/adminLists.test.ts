import { describe, expect, it } from 'vitest';
import {
  buildCsv,
  filterAdminRows,
  normalizeAdminText,
  paginateAdminRows,
} from './adminLists';

const ROWS = [
  { name: 'ESIEE Paris', status: 'pending', email: 'contact@esiee.fr' },
  { name: 'Café Léonie', status: 'accepted', email: 'bonjour@leonie.fr' },
  { name: 'Brasserie Central', status: 'pending', email: 'central@exemple.fr' },
];

const getText = (r: (typeof ROWS)[number]) => `${r.name} ${r.email}`;
const getStatus = (r: (typeof ROWS)[number]) => r.status;

describe('listes admin — recherche et filtre par statut', () => {
  it('cherche par nom sans accents ni casse', () => {
    expect(filterAdminRows(ROWS, { query: 'leonie', getText, getStatus }).map((r) => r.name)).toEqual(['Café Léonie']);
    expect(normalizeAdminText('  Café  LÉONIE ')).toBe('cafe leonie');
  });

  it('combine recherche libre et filtre de statut', () => {
    expect(filterAdminRows(ROWS, { query: '', status: 'pending', getText, getStatus })).toHaveLength(2);
    expect(filterAdminRows(ROWS, { query: 'paris', status: 'accepted', getText, getStatus })).toEqual([]);
    expect(filterAdminRows(ROWS, { query: 'paris', status: 'all', getText, getStatus }).map((r) => r.name)).toEqual(['ESIEE Paris']);
  });
});

describe('listes admin — pagination', () => {
  const rows = Array.from({ length: 45 }, (_, i) => i);

  it('découpe en pages de 20 et borne la page demandée', () => {
    expect(paginateAdminRows(rows, 1).pageItems).toHaveLength(20);
    expect(paginateAdminRows(rows, 3).pageItems).toEqual([40, 41, 42, 43, 44]);
    expect(paginateAdminRows(rows, 99).page).toBe(3);
    expect(paginateAdminRows([], 5)).toMatchObject({ page: 1, pageCount: 1, total: 0 });
  });
});

describe('listes admin — export CSV', () => {
  it('échappe les séparateurs, guillemets et sauts de ligne', () => {
    const csv = buildCsv(['Nom', 'Message'], [['Café; Central', 'dit "bonjour"\npuis part']]);
    expect(csv.startsWith('\uFEFFNom;Message\r\n')).toBe(true);
    expect(csv).toContain('"Café; Central"');
    expect(csv).toContain('"dit ""bonjour""\npuis part"');
  });
});
