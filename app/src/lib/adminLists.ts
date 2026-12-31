/**
 * Listes d'administration exploitables (§2.9) — logique pure.
 *
 * Avant : les 7 onglets affichaient des listes brutes, sans recherche, sans
 * filtre par statut ni pagination — inexploitables dès quelques dizaines
 * d'entrées. Ce module concentre le filtrage (nom/adresse/e-mail…), la
 * pagination et la génération CSV ; `AdminPage` ne fait que brancher
 * l'interface dessus.
 */

/** Normalise sans accents ni casse : « établi » = « etabli ». */
export function normalizeAdminText(value: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Filtre des lignes par texte libre (tous les mots doivent apparaître) et,
 * si `status` n'est ni vide ni `all`, par statut exact.
 */
export function filterAdminRows<T>(
  rows: T[],
  options: {
    query?: string;
    status?: string;
    getText: (row: T) => string;
    getStatus?: (row: T) => string | undefined;
  },
): T[] {
  const words = normalizeAdminText(options.query || '').split(' ').filter(Boolean);
  const status = options.status && options.status !== 'all' ? options.status : null;
  return rows.filter((row) => {
    if (status && options.getStatus && options.getStatus(row) !== status) return false;
    if (!words.length) return true;
    const haystack = normalizeAdminText(options.getText(row));
    return words.every((word) => haystack.includes(word));
  });
}

/** Nombre de lignes par page dans les listes d'administration. */
export const ADMIN_PAGE_SIZE = 20;

export interface AdminPagination<T> {
  pageItems: T[];
  /** Page effective (bornée entre 1 et le nombre de pages). */
  page: number;
  pageCount: number;
  total: number;
}

/** Découpe une liste déjà filtrée en page, en bornant la page demandée. */
export function paginateAdminRows<T>(rows: T[], page: number, pageSize = ADMIN_PAGE_SIZE): AdminPagination<T> {
  const total = rows.length;
  const pageCount = Math.max(1, Math.ceil(total / Math.max(1, pageSize)));
  const clamped = Math.min(Math.max(1, Math.floor(page) || 1), pageCount);
  const start = (clamped - 1) * pageSize;
  return { pageItems: rows.slice(start, start + pageSize), page: clamped, pageCount, total };
}

/** Échappe une cellule CSV (séparateur `;`, adapté à Excel en français). */
function csvCell(value: unknown): string {
  const text = value == null ? '' : String(value);
  return /[";\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * Construit un CSV complet (BOM UTF-8 pour Excel, séparateur `;`).
 * Les guillemets internes et les sauts de ligne des messages sont échappés
 * selon la RFC 4180, donc un message libre ne casse pas les colonnes.
 */
export function buildCsv(headers: string[], rows: Array<Array<string | number | null | undefined>>): string {
  const lines = [headers.map(csvCell).join(';'), ...rows.map((row) => row.map(csvCell).join(';'))];
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

/** Télécharge un CSV généré côté navigateur (aucun passage par un serveur). */
export function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number | null | undefined>>): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const blob = new Blob([buildCsv(headers, rows)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
