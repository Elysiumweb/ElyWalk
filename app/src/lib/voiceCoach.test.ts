import { describe, expect, it } from 'vitest';
import {
  GUIDANCE_THRESHOLDS_M,
  guidanceSpeechText,
  nextGuidanceAnnouncement,
  spokenDistance,
} from './voiceCoach';

const TURN = { instruction: 'Tournez à gauche sur la rue de Rivoli', kind: 'turn', modifier: 'left' };

describe('guidage vocal', () => {
  it('annonce la distance avant la manœuvre, puis la consigne seule au dernier moment', () => {
    expect(guidanceSpeechText(TURN, 200)).toBe('Dans 200 mètres, tournez à gauche sur la rue de Rivoli');
    expect(guidanceSpeechText(TURN, 35)).toBe('Tournez à gauche sur la rue de Rivoli');
    expect(guidanceSpeechText({ instruction: 'Vous êtes arrivé à destination', kind: 'arrive' }, 10)).toBe('Vous êtes arrivé à destination');
  });

  it('parle les distances en mètres puis en kilomètres', () => {
    expect(spokenDistance(250)).toBe('250 mètres');
    expect(spokenDistance(1200)).toBe('1,2 kilomètres');
    expect(spokenDistance(2400)).toBe('2,4 kilomètres');
    expect(spokenDistance(0)).toBe('');
  });

  it('émet une annonce par seuil franchi, sans répétition', () => {
    const announced = new Set<string>();
    const first = nextGuidanceAnnouncement(TURN, 'step-3', 280, announced);
    expect(first?.key).toBe('step-3@300');
    announced.add(first!.key);
    // Encore loin du seuil suivant : rien de nouveau.
    expect(nextGuidanceAnnouncement(TURN, 'step-3', 180, announced)).toBeNull();
    const second = nextGuidanceAnnouncement(TURN, 'step-3', 110, announced);
    expect(second?.key).toBe('step-3@120');
    announced.add(second!.key);
    const last = nextGuidanceAnnouncement(TURN, 'step-3', 30, announced);
    expect(last?.key).toBe('step-3@40');
    expect(last?.text).toContain('Tournez à gauche');
  });

  it('saute directement au plus petit seuil franchi si le GPS livre un point tardif', () => {
    const late = nextGuidanceAnnouncement(TURN, 'step-1', 115, new Set());
    expect(late?.key).toBe('step-1@120');
    expect(GUIDANCE_THRESHOLDS_M).toEqual([300, 120, 40]);
  });
});
