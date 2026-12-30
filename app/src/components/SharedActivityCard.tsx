import { fmtNumber } from '../lib/coins';
import { fmtDuration } from '../lib/activity';
import { useI18n } from '../context/LocaleContext';

/**
 * Aperçu d'une sortie telle que la voit **le destinataire d'un lien** (A7).
 *
 * Le même composant sert à deux endroits :
 *  - la page publique `/s/:sessionId` (visiteur sans compte) ;
 *  - l'écran du propriétaire, section « Ce que voit mon destinataire », pour
 *    éviter d'envoyer un lien sans savoir ce qu'il montre.
 */
export interface SharedActivityView {
  title: string;
  ownerName?: string;
  type?: 'walk' | 'run';
  startedAt: number;
  durationSec: number;
  distanceM: number;
  calories?: number;
  steps?: number;
  caption?: string;
}

export default function SharedActivityCard({
  activity,
  compact = false,
  children,
}: {
  activity: SharedActivityView;
  compact?: boolean;
  children?: React.ReactNode;
}) {
  const { locale, formatDate, formatNumber } = useI18n();
  const activityLabel = activity.type === 'run'
    ? (locale === 'fr' ? 'Course' : 'Run')
    : (locale === 'fr' ? 'Marche' : 'Walk');
  const distanceLabel = (meters: number): string => {
    if (!Number.isFinite(meters) || meters <= 0) return '—';
    if (meters < 1000) return `${Math.round(meters)} m`;
    return `${(meters / 1000).toLocaleString(locale === 'fr' ? 'fr-FR' : 'en-GB', { maximumFractionDigits: 2 })} ${locale === 'fr' ? 'km' : 'km'}`;
  };
  const unknownDate = locale === 'fr' ? 'Date inconnue' : 'Unknown date';
  const dateLabel = (ts: number) =>
    Number.isFinite(ts) && ts > 0 ? formatDate(ts, { dateStyle: 'full', timeStyle: 'short' }) : unknownDate;
  const label = (fr: string, en: string) => (locale === 'fr' ? fr : en);

  return (
    <div className={`shared-card ${compact ? 'shared-card-compact' : ''}`} data-testid="shared-activity-card">
      <div className="shared-card-brand">
        <img src="/elywalk-logo.png" alt="" width={28} height={28} />
        <span>ElyWalk</span>
        <span className="shared-card-kind">{activityLabel}</span>
      </div>
      <h2 className="shared-card-title" data-testid="shared-activity-title">{activity.title}</h2>
      <p className="shared-card-meta">
        {activity.ownerName ? `${locale === 'fr' ? 'par' : 'by'} ${activity.ownerName} · ` : ''}
        {dateLabel(activity.startedAt)}
      </p>
      <div className="shared-card-stats" data-testid="shared-activity-stats">
        <div>
          <strong>{distanceLabel(activity.distanceM)}</strong>
          <span>{label('distance', 'distance')}</span>
        </div>
        <div>
          <strong>{fmtDuration(activity.durationSec)}</strong>
          <span>{label('durée', 'duration')}</span>
        </div>
        {activity.steps ? (
          <div>
            <strong>{formatNumber(activity.steps)}</strong>
            <span>{label('pas', 'steps')}</span>
          </div>
        ) : (
          <div>
            <strong>{activity.calories ? formatNumber(activity.calories) : '—'}</strong>
            <span>{label('kcal', 'kcal')}</span>
          </div>
        )}
      </div>
      {activity.caption ? <p className="shared-card-caption">« {activity.caption} »</p> : null}
      {children}
    </div>
  );
}
