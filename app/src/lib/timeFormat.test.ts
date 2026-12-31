import { describe, expect, it } from 'vitest';
import { fmtTime, fmtWhen } from './timeFormat';

describe('timeFormat — helpers partagés de messagerie', () => {
  it('formate l’heure d’un message en HH:MM', () => {
    expect(fmtTime(new Date(2026, 0, 5, 9, 7).getTime())).toBe('09:07');
  });

  it('affiche l’heure pour aujourd’hui et jour/mois sinon', () => {
    const now = new Date(2026, 0, 5, 18, 0);
    expect(fmtWhen(new Date(2026, 0, 5, 9, 7).getTime(), now)).toBe('09:07');
    expect(fmtWhen(new Date(2026, 0, 3, 9, 7).getTime(), now)).toBe('03/01');
  });
});
