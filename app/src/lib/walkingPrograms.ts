
/**
 * A1.9 — Programmes de marche progressive.
 *
 * Des programmes multi-semaines par niveau (débutant → sportif) qui s'appuient
 * sur **l'objectif quotidien existant** : chaque semaine validée débloque
 * la suivante. La progression est consultable dans l'écran Progression, et
 * un programme est **proposé automatiquement** après l'onboarding si le
 * objectif quotidien est bas.
 *
 * Aucune récompense en ElyCoins : c'est un accompagnement progressif,
 * le rythme étant défini par l'utilisateur via son objectif quotidien.
 */

export type ProgramLevel = 'beginner' | 'intermediate' | 'sporty';

export interface ProgramWeek {
  /** Index de la semaine (1-based). */
  week: number;
  /** Objectif quotidien minim recommandé (pas) pour cette semaine. */
  dailyGoalSteps: number;
  /** Clé de traduction de la description de la semaine. */
  focus: string;
}

export interface WalkingProgram {
  id: string;
  level: ProgramLevel;
  titleKey: string;
  descriptionKey: string;
  /** Objectif quotidien de base pour ce niveau ( utilisé si non surévalué). */
  baseDailyGoalSteps: number;
  weeks: ProgramWeek[];
}

/** Catalogue des programmes. Chaque semaine s'appuie sur l'objectif quotidien. */
export const WALKING_PROGRAMS: WalkingProgram[] = [
  {
    id: 'prog-beginner',
    level: 'beginner',
    titleKey: 'program.beginner.title',
    descriptionKey: 'program.beginner.description',
    baseDailyGoalSteps: 5000,
    weeks: [
      { week: 1, dailyGoalSteps: 4000, focus: 'program.beginner.w1' },
      { week: 2, dailyGoalSteps: 5000, focus: 'program.beginner.w2' },
      { week: 3, dailyGoalSteps: 6000, focus: 'program.beginner.w3' },
      { week: 4, dailyGoalSteps: 7000, focus: 'program.beginner.w4' },
    ],
  },
  {
    id: 'prog-intermediate',
    level: 'intermediate',
    titleKey: 'program.intermediate.title',
    descriptionKey: 'program.intermediate.description',
    baseDailyGoalSteps: 8000,
    weeks: [
      { week: 1, dailyGoalSteps: 7000, focus: 'program.intermediate.w1' },
      { week: 2, dailyGoalSteps: 8500, focus: 'program.intermediate.w2' },
      { week: 3, dailyGoalSteps: 9500, focus: 'program.intermediate.w3' },
      { week: 4, dailyGoalSteps: 11000, focus: 'program.intermediate.w4' },
      { week: 5, dailyGoalSteps: 12500, focus: 'program.intermediate.w5' },
    ],
  },
  {
    id: 'prog-sporty',
    level: 'sporty',
    titleKey: 'program.sporty.title',
    descriptionKey: 'program.sporty.description',
    baseDailyGoalSteps: 12000,
    weeks: [
      { week: 1, dailyGoalSteps: 10000, focus: 'program.sporty.w1' },
      { week: 2, dailyGoalSteps: 12000, focus: 'program.sporty.w2' },
      { week: 3, dailyGoalSteps: 14000, focus: 'program.sporty.w3' },
      { week: 4, dailyGoalSteps: 15000, focus: 'program.sporty.w4' },
      { week: 5, dailyGoalSteps: 17000, focus: 'program.sporty.w5' },
      { week: 6, dailyGoalSteps: 20000, focus: 'program.sporty.w6' },
    ],
  },
];

export function getProgram(level: ProgramLevel): WalkingProgram {
  return WALKING_PROGRAMS.find((p) => p.level === level) || WALKING_PROGRAMS[0];
}

/**
 * Programme recommandé à l'onboarding selon l'objectif quotidien.
 *
 * - < 6 000 pas  → débutant ;
 * - < 10 000 pas → intermédiaire ;
 * - ≥ 10 000 pas → sportif.
 */
export function recommendedProgramFor(dailyGoalSteps: number): ProgramLevel {
  if (dailyGoalSteps < 6000) return 'beginner';
  if (dailyGoalSteps < 10000) return 'intermediate';
  return 'sporty';
}

/** Est-ce que l'objectif quotidien est « bas » (à propôser un programme) ? */
export function isGoalLowForProgram(dailyGoalSteps: number): boolean {
  return dailyGoalSteps < 8000;
}

export interface ProgramProgress {
  programId: string;
  /** Semaine actuelle (1-based). */
  currentWeek: number;
  /** Nombre de semaines validées. */
  validatedWeeks: number;
  /** Le programme est-il terminé ? */
  completed: boolean;
}

/** Avance le programme à la semaine `nextWeek` (1-based). */
export function advanceProgress(
  program: WalkingProgram,
  currentWeek: number,
  validatedWeeks: number
): ProgramProgress {
  const totalWeeks = program.weeks.length;
  const next = Math.min(totalWeeks, Math.max(1, currentWeek + 1));
  const completed = validatedWeeks + 1 >= totalWeeks;
  return {
    programId: program.id,
    currentWeek: next,
    validatedWeeks: validatedWeeks + 1,
    completed,
  };
}
