import { useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../context/LocaleContext';
import { useToast } from '../Toast';
import Sheet from '../Sheet';
import {
  getProgram,
  advanceProgress,
  recommendedProgramFor,
  type ProgramLevel,
  type ProgramProgress,
} from '../../lib/walkingPrograms';
import { getWalkingProgram, saveWalkingProgram } from '../../lib/db';
import { fmtNumber } from '../../lib/coins';

/**
 * A1.9 — Programme de marche progressive.
 *
 * Montre le programme actif (ou propose de le démarrer), la semaine en cours,
 * les semaines validées, et débloque la semaine suivante quand l'objectif
 * quotidien de la semaine est atteint. La progression est consultable dans
 * l'écran Progression.
 */
export default function ProgramSection() {
  const { profile } = useAuth();
  const { t, locale } = useI18n();
  const { toast } = useToast();

  const [progress, setProgress] = useState<ProgramProgress | null>(null);
  const [loading, setLoading] = useState(true);
  const [proposalOpen, setProposalOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!profile) return;
      const saved = await getWalkingProgram(profile.uid).catch(() => null);
      if (!cancelled) { setProgress(saved || null); setLoading(false); }
    })();
    return () => { cancelled = true; };
  }, [profile?.uid]);

  const isFr = locale === 'fr';

  const startProgram = async (level: ProgramLevel) => {
    if (!profile) return;
    const program = getProgram(level);
    const initial: ProgramProgress = {
      programId: program.id,
      currentWeek: 1,
      validatedWeeks: 0,
      completed: false,
    };
    await saveWalkingProgram(profile.uid, initial);
    setProgress(initial);
    setProposalOpen(false);
    toast(t('program.start'), 'success');
  };

  // Validation de la semaine courante : l'objectif quotidien de la semaine est atteint.
  const validateWeek = async () => {
    if (!profile || !progress) return;
    const program = getProgram(programFromProgress(progress.programId));
    const currentWeek = program.weeks.find((w) => w.week === progress.currentWeek);
    if (!currentWeek) return;
    if (profile.dailyStepGoal && profile.dailyStepGoal < currentWeek.dailyGoalSteps) {
      toast(isFr ? `Objectif : ${fmtNumber(currentWeek.dailyGoalSteps)} pas cette semaine.`
                 : `Goal: ${fmtNumber(currentWeek.dailyGoalSteps)} steps this week.`, 'info');
      return;
    }
    const next = advanceProgress(program, progress.currentWeek, progress.validatedWeeks);
    await saveWalkingProgram(profile.uid, next);
    setProgress(next);
    toast(t('program.nextWeekUnlocked'), 'success');
  };

  if (loading) return null;

  if (!progress) {
    // Proposition automatique si l'objectif quotidien est bas.
    const goal = profile?.dailyStepGoal || 0;
    const shouldPropose = profile ? goal > 0 && goal < 8000 : false;
    return (
      <div className="card" data-testid="program-card">
        <div className="card-title">{t('program.title')}</div>
        <p className="card-help">{t('program.subtitle')}</p>
        {shouldPropose ? (
          <>
            <div className="card-help" style={{ marginBottom: 12 }} data-testid="program-proposal">
              <strong>{t('program.proposal.title')}</strong><br />
              {t('program.proposal.body')}
            </div>
            <button
              className="btn btn-gold"
              onClick={() => setProposalOpen(true)}
              data-testid="program-proposal-button"
            >
              {t('program.proposal.start')}
            </button>
          </>
        ) : (
          <p className="muted-xs">{t('program.none')}</p>
        )}
      </div>
    );
  }

  const program = getProgram(programFromProgress(progress.programId));
  const currentWeek = program.weeks.find((w) => w.week === progress.currentWeek);
  const weekIndex = currentWeek ? currentWeek.week - 1 : 0;
  const percent = Math.round((progress.validatedWeeks / program.weeks.length) * 100);

  return (
    <div className="card" data-testid="program-card">
      <div className="card-title">{t(program.titleKey as never)} · {t('program.title')}</div>
      <p className="card-help">{t(program.descriptionKey as never)}</p>
      <div className="challenge-progress" style={{ marginBottom: 8 }}>
        <div style={{ width: `${percent}%` }} />
      </div>
      <div className="challenge-numbers" style={{ marginBottom: 12 }}>
        <span>{t('program.validatedWeek')} : {progress.validatedWeeks} / {program.weeks.length}</span>
        <span>{t('program.currentWeek')} : {progress.currentWeek}</span>
      </div>
      {currentWeek && (
        <div className="card-help" style={{ marginBottom: 12 }}>
          {t(currentWeek.focus as never)} · {fmtNumber(currentWeek.dailyGoalSteps)} {t('challenges.metric.steps')}
        </div>
      )}
      {progress.completed ? (
        <p className="muted-xs" data-testid="program-completed">{t('program.programCompleted')}</p>
      ) : (
        <button className="btn btn-gold" onClick={() => void validateWeek()} data-testid="program-validate-week">
          {t('program.nextWeekUnlocked')}
        </button>
      )}

      <Sheet open={proposalOpen} onClose={() => setProposalOpen(false)} title={t('program.proposal.title')} testId="program-proposal-sheet">
        <p className="card-help">{t('program.proposal.body')}</p>
        <p className="muted-xs" style={{ marginBottom: 12 }}>
          {isFr ? 'Le programme recommandé selon votre objectif :' : 'Recommended program for your goal:'}
          {' '}{t(`program.${recommendedProgramFor(profile?.dailyStepGoal || 0)}.title` as never)}
        </p>
        <button
          className="btn btn-gold"
          onClick={() => void startProgram(recommendedProgramFor(profile?.dailyStepGoal || 0))}
          data-testid="program-start-recommended"
        >
          {t('program.proposal.start')}
        </button>
        <div className="section-gap" />
        <button className="btn btn-outline" onClick={() => setProposalOpen(false)}>{t('program.proposal.later')}</button>
      </Sheet>
    </div>
  );
}

function programFromProgress(programId: string): ProgramLevel {
  const level = programId.replace('prog-', '') as ProgramLevel;
  if (level === 'beginner' || level === 'intermediate' || level === 'sporty') return level;
  return 'beginner';
}
