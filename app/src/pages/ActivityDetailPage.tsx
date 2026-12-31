import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { addBaseMap } from '../lib/mapTiles';
import SharedActivityCard from '../components/SharedActivityCard';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../components/Toast';
import Sheet from '../components/Sheet';
import ReportDialog from '../components/ReportDialog';
import ConfirmSheet from '../components/ConfirmSheet';
import {
  getActivitySession,
  deleteActivitySession,
  setActivityVisibility,
  sendDirectMessage,
  updateActivityMetadata,
  getPrivateActivityNote,
  setPrivateActivityNote,
  createActivityShareLink,
  revokeActivityShareLink,
  listActivityShareLinks,
} from '../lib/db';
import { shareUrlForPath } from '../lib/share';
import type { ShareLink } from '../lib/types';
import { shareActivity } from '../lib/share';
import { exportActivitiesCsv, exportActivityGpx } from '../lib/export';
import { saveRoute } from '../lib/routes';
import type { ActivitySession, ActivityWeather } from '../lib/types';
import { fmtNumber, formatDistance } from '../lib/coins';
import {
  MAP_STYLES,
  MAP_STYLE_KEY,
  WEATHER_OPTIONS,
  activityTypeLabel,
  elevationGainM,
  fmtDuration,
  mapStyleLabel,
  paceMinPerKm,
  speedKmh,
  weatherLabel,
  type MapStyle,
} from '../lib/activity';

export default function ActivityDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { profile } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const [session, setSession] = useState<ActivitySession | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [busyAction, setBusyAction] = useState<BusyAction | null>(null);
  const busy = busyAction !== null;
  const [visibility, setVisibility] = useState<'private' | 'friends' | 'link'>('private');
  const [reportOpen, setReportOpen] = useState(false);
  // Partage par lien **révocable** : un jeton explicite remplace l'audience
  // « lien » qui n'avait aucun secret (F01).
  const [shareLink, setShareLink] = useState<ShareLink | null>(null);
  const [linkBusy, setLinkBusy] = useState(false);
  const [revokedLinkId, setRevokedLinkId] = useState<string | null>(null);

  useEffect(() => {
    if (!id || !profile) return;
    let cancelled = false;
    void listActivityShareLinks(profile.uid, id)
      .then((links) => {
        if (cancelled) return;
        setShareLink(links.find((link) => !link.revoked && (!link.expiresAt || link.expiresAt > Date.now())) || null);
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [id, profile?.uid]);

  // Édition : titre, note, météo ressentie
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftCaption, setDraftCaption] = useState('');
  const [draftNote, setDraftNote] = useState('');
  const [draftWeather, setDraftWeather] = useState<ActivityWeather | null>(null);

  // Style de carte de l'image partagée (préférence mémorisée)
  const [mapStyle, setMapStyle] = useState<MapStyle>(() => {
    const stored = localStorage.getItem(MAP_STYLE_KEY);
    return stored === 'dark' || stored === 'satellite' || stored === 'voyager' ? stored : 'voyager';
  });

  const isOwner = !!profile && !!session && session.uid === profile.uid;

  // Note **privée** : lue dans la sous-collection du propriétaire, avec repli
  // sur l'ancien champ `note` du document partagé (migration progressive).
  const [privateNote, setPrivateNote] = useState('');

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    getActivitySession(id).then(async (s) => {
      if (cancelled) return;
      setSession(s);
      if (s) {
        setVisibility((s.visibility as 'private' | 'friends' | 'link') || 'private');
        if (profile && s.uid === profile.uid) {
          setPrivateNote(await getPrivateActivityNote(profile.uid, id, s.note).catch(() => s.note || ''));
        } else if (s.caption) {
          // Les autres lecteurs ne voient que le message partageable.
          setPrivateNote('');
        }
      }
    }).catch((e) => {
      // Une lecture échouée n'est plus confondue avec une sortie inexistante :
      // l'écran distingue « introuvable » d'« erreur, réessayer ».
      if (!cancelled) {
        setSession(null);
        setLoadError((e as Error).message || 'Sortie indisponible pour le moment.');
      }
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [id, profile?.uid, reloadToken]);

  /*
    Carte « Voyage » de la sortie — création **et** tracé dans un seul effet.

    Bug corrigé (« le carré du haut est noir et vide ») : la carte et le tracé
    vivaient dans deux effets séparés, le second pouvant s'exécuter alors que
    la carte n'existait pas encore (ou avant que le conteneur ait ses
    dimensions) — le parcours n'était alors jamais dessiné et seul le fond
    noir de Leaflet restait visible, aucun moyen de le rattraper.

    Ici, un seul effet crée la carte dans le style choisi pour le partage
    (Voyager/Sombre/Satellite, comme sur l'image exportée), dessine le tracé
    doré départ→arrivée, recadre, puis réinvalide/redessine dès que le
    conteneur obtient sa taille (`ResizeObserver`) ou que l'écran redevient
    visible. Changer de sortie ou de style de carte recrée la carte proprement.
  */
  useEffect(() => {
    const container = containerRef.current;
    if (!session?.id || !container) return;
    const pts = (session.points || []).filter(
      (point) => Number.isFinite(point.lat) && Number.isFinite(point.lng),
    );
    const map = L.map(container, { zoomControl: false });
    if (mapStyle === 'satellite') {
      L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
        maxZoom: 19,
        attribution: 'Esri · Maxar · Earthstar Geographics',
      }).addTo(map);
    } else {
      addBaseMap(map, { style: mapStyle === 'dark' ? 'voyager_dark' : 'voyager' });
    }
    L.control.zoom({ position: 'bottomright' }).addTo(map);
    mapRef.current = map;

    const drawRoute = () => {
      if (pts.length === 0) {
        map.setView([46.6, 2.4], 5);
        return;
      }
      const latLngs = pts.map((point) => [point.lat, point.lng] as [number, number]);
      if (pts.length > 1) {
        // Même rendu que sur l'image « Voyage » partagée : ombre + ligne or.
        L.polyline(latLngs, { color: '#0b0b0c', weight: 9, opacity: 0.45, lineJoin: 'round' }).addTo(map);
        L.polyline(latLngs, { color: '#D8CA82', weight: 5, opacity: 0.95, lineJoin: 'round' }).addTo(map);
      }
      L.circleMarker(latLngs[0], { radius: 8, color: '#111111', fillColor: '#5bd46f', fillOpacity: 1, weight: 3 })
        .addTo(map)
        .bindTooltip('Départ');
      if (pts.length > 1) {
        L.circleMarker(latLngs[latLngs.length - 1], { radius: 8, color: '#111111', fillColor: '#D8CA82', fillOpacity: 1, weight: 3 })
          .addTo(map)
          .bindTooltip('Arrivée');
      }
      if (pts.length > 1) {
        map.fitBounds(L.latLngBounds(latLngs).pad(0.22), { maxZoom: 17 });
      } else {
        map.setView(latLngs[0], 16);
      }
    };
    drawRoute();

    const invalidate = () => {
      if (container.clientWidth > 0 && container.clientHeight > 0) map.invalidateSize();
    };
    const timers = [60, 250, 800].map((ms) => window.setTimeout(invalidate, ms));
    invalidate();

    // Le conteneur vient d'apparaître (branches chargement → contenu) : sa
    // taille réelle arrive après la création de la carte.
    const resize = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(invalidate) : null;
    resize?.observe(container);
    const onVisible = () => {
      if (document.visibilityState === 'hidden') return;
      invalidate();
      window.setTimeout(invalidate, 120);
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);

    return () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      resize?.disconnect();
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
      map.remove();
      mapRef.current = null;
    };
  }, [session?.id, mapStyle]);

  const onShare = async () => {
    if (!profile || !session) return;
    setBusyAction('share');
    try {
      const result = await shareActivity(session, profile, profile.strideLengthCm || 75, { mapStyle });
      toast(result === 'shared' ? 'Sortie partagée !' : 'Carte enregistrée dans vos téléchargements.', 'success');
    } catch (e) {
      if ((e as Error).name !== 'AbortError') toast((e as Error).message, 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const onExportGpx = async () => {
    if (!session) return;
    setBusyAction('gpx');
    try {
      const result = await exportActivityGpx(session);
      toast(result === 'shared' ? 'Fichier GPX prêt à importer (Strava, Garmin…).' : 'GPX enregistré dans vos téléchargements.', 'success');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const onSaveRoute = async () => {
    if (!profile || !session || session.points.length < 2) return;
    setBusyAction('route');
    try {
      const step = Math.max(1, Math.ceil(session.points.length / 5000));
      const points = session.points.filter((_, index) => index % step === 0 || index === session.points.length - 1).slice(0, 5000);
      await saveRoute(profile, { name: session.title?.trim() || `Parcours du ${new Date(session.startedAt).toLocaleDateString()}`, description: session.caption?.trim() || '', points, visibility: 'private' });
      toast('Parcours privé enregistré.', 'success'); navigate('/routes');
    } catch (e) { toast((e as Error).message, 'error'); }
    finally { setBusyAction(null); }
  };

  const onExportCsv = async () => {
    if (!session) return;
    setBusyAction('csv');
    try {
      const result = await exportActivitiesCsv([session]);
      toast(result === 'shared' ? 'CSV partagé.' : 'CSV enregistré dans vos téléchargements.', 'success');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const openEdit = () => {
    if (!session) return;
    setDraftTitle(session.title || '');
    setDraftCaption(session.caption || '');
    setDraftNote(privateNote);
    setDraftWeather(session.weather || null);
    setEditing(true);
  };

  const saveEdit = async () => {
    if (!profile || !session?.id) return;
    setBusyAction('edit');
    try {
      // Titre, légende et météo sont partageables ; la note reste privée et
      // part dans la sous-collection du propriétaire (F01).
      await updateActivityMetadata(profile.uid, session.id, {
        title: draftTitle,
        caption: draftCaption,
        weather: draftWeather,
      });
      await setPrivateActivityNote(profile.uid, session.id, draftNote);
      setPrivateNote(draftNote.trim());
      setSession((s) => s ? {
        ...s,
        title: draftTitle.trim() || undefined,
        caption: draftCaption.trim() || undefined,
        weather: draftWeather || undefined,
      } : s);
      setEditing(false);
      toast('Sortie mise à jour.', 'success');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const [deleteOpen, setDeleteOpen] = useState(false);
  const onDelete = async () => {
    if (!profile || !session?.id) return;
    setBusyAction('delete');
    try {
      await deleteActivitySession(profile.uid, session.id);
      toast('Sortie et tracé GPS supprimés.', 'success');
      setDeleteOpen(false);
      navigate('/activity');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const onVisibilityChange = async (v: 'private' | 'friends' | 'link') => {
    if (!profile || !session?.id) return;
    setBusyAction('visibility');
    try {
      if (v === 'link') {
        // Un lien n'a de sens qu'avec un jeton révocable : on le crée ici.
        const link = await createActivityShareLink(profile.uid, session.id, 'summary');
        setShareLink(link);
      } else if (shareLink?.id) {
        // Repasser en privé ou en amis révoque le lien existant : il ne doit
        // pas continuer à donner accès à la sortie.
        await revokeActivityShareLink(profile.uid, session.id);
        setShareLink(null);
      }
      await setActivityVisibility(profile.uid, session.id, v);
      setVisibility(v);
      setSession((s) => s ? { ...s, visibility: v } : s);
      toast(
        v === 'private'
          ? 'Sortie privée : le lien de partage est révoqué.'
          : v === 'friends'
            ? 'Partagée avec vos amis (amitiés vérifiées).'
            : 'Lien de partage créé.',
        'success'
      );
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const copyShareLink = async () => {
    if (!shareLink) return;
    // A7 — URL publique : la page s'ouvre sans compte et affiche le résumé.
    const url = shareUrlForPath(`/s/${shareLink.sessionId}?t=${shareLink.token}`);
    try {
      await navigator.clipboard.writeText(url);
      toast('Lien copié. Il peut être révoqué à tout moment.', 'success');
    } catch {
      toast(url, 'info');
    }
  };

  const revokeLink = async () => {
    if (!profile || !shareLink?.id) return;
    setLinkBusy(true);
    try {
      if (!session?.id) return;
      await revokeActivityShareLink(profile.uid, session.id);
      setRevokedLinkId(session.id);
      setShareLink(null);
      toast('Lien révoqué : il ne fonctionne plus.', 'success');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setLinkBusy(false);
    }
  };

  const onReactOnActivity = async (emoji: string) => {
    if (!profile || !session) return;
    const targetUid = session.uid;
    if (targetUid === profile.uid) {
      toast('Vous ne pouvez pas réagir à votre propre sortie', 'info');
      return;
    }
    const text = `Réaction ${emoji} sur sortie du ${new Date(session.startedAt).toLocaleDateString('fr-FR')}`;
    try {
      await sendDirectMessage(profile, targetUid, `${emoji} ${text}`, session.id);
      toast('Réaction envoyée !', 'success');
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };

  const chooseMapStyle = (style: MapStyle) => {
    setMapStyle(style);
    try { localStorage.setItem(MAP_STYLE_KEY, style); } catch { /* ignore */ }
  };

  if (loading) {
    return (
      <div className="screen v2-det v2-det-page" data-testid="activity-detail-screen">
                <div className="screen-header"><div><h1 className="screen-title">Sortie</h1></div></div>
        <div role="status" aria-live="polite" aria-busy="true" data-testid="activity-detail-loading">
          <div className="v2-skel v2-skel-map" aria-hidden="true" />
          <div className="card v2-card" aria-hidden="true">
            <div className="v2-hero">
              <span className="v2-skel v2-skel-big" />
              <span className="v2-skel v2-skel-big" />
            </div>
            <div className="v2-grid4">
              {[0, 1, 2, 3].map((i) => <span className="v2-skel v2-skel-cell" key={i} />)}
            </div>
          </div>
          <div className="card v2-card" aria-hidden="true">
            <span className="v2-skel v2-skel-line" style={{ width: '45%' }} />
            <span className="v2-skel v2-skel-line" style={{ width: '80%' }} />
            <span className="v2-skel v2-skel-line" style={{ width: '60%' }} />
          </div>
          <div className="row-sub v2-loading-text">Chargement de la sortie et de la carte…</div>
        </div>
      </div>
    );
  }
  if (!session && loadError) {
    return (
      <div className="screen v2-det v2-det-page" data-testid="activity-detail-screen">
                <div className="screen-header"><div><h1 className="screen-title">Sortie indisponible</h1></div></div>
        <div className="card v2-card" role="alert" data-testid="activity-detail-error">
          <div className="card-title">La sortie n’a pas pu être chargée</div>
          <p className="muted-text">{loadError}</p>
          <div className="v2-stack">
            <button className="btn btn-gold" onClick={() => setReloadToken((n) => n + 1)} data-testid="activity-detail-retry">
              🔄 Réessayer
            </button>
            <button className="btn btn-ghost" onClick={() => navigate('/activity')} data-testid="activity-detail-error-back">
              ← Mes sorties
            </button>
          </div>
        </div>
      </div>
    );
  }
  if (!session) {
    return (
      <div className="screen v2-det v2-det-page" data-testid="activity-detail-screen">
                <div className="screen-header"><div><h1 className="screen-title">Sortie introuvable</h1></div></div>
        <div className="card v2-card" data-testid="activity-detail-not-found">
          <p className="empty-state">Cette sortie n’existe plus ou ne vous appartient pas.</p>
          <div className="v2-stack">
            <button className="btn btn-ghost" onClick={() => navigate('/activity')} data-testid="activity-detail-not-found-back">
              ← Retour aux sorties
            </button>
          </div>
        </div>
      </div>
    );
  }

  const strideCm = profile?.strideLengthCm || 75;
  const steps = (typeof session.steps === 'number' && session.steps > 0)
    ? session.steps
    : Math.round((session.distanceM || 0) / (strideCm / 100));
  const unitSystem = profile?.unitSystem || profile?.health?.unitSystem || 'metric';
  const date = new Date(session.startedAt).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const time = new Date(session.startedAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const pts = session.points || [];
  const gain = elevationGainM(pts);
  const weather = weatherLabel(session.weather);
  const heading = session.title?.trim() || (session.type === 'run' ? '🏃 Course' : '🚶 Marche');
  const selectedStyle = MAP_STYLES.find((s) => s.id === mapStyle);
  const hasPause = !!session.pausedSec && session.pausedSec >= 30;
  const caption = session.caption?.trim();

  return (
    <div className="screen activity-detail-screen v2-det v2-det-page" data-testid="activity-detail-screen" aria-busy={busy}>
            <div className="screen-header">
        <div>
          <h1 className="screen-title" data-testid="activity-detail-title">{heading}</h1>
          <div className="screen-sub" data-testid="activity-detail-subtitle">
            {activityTypeLabel(session.type)} · {date} · {time}{weather ? ` · ${weather}` : ''}
          </div>
        </div>
        <button className="btn btn-ghost btn-sm" onClick={() => navigate(-1)} data-testid="activity-detail-back">Retour</button>
      </div>

      {pts.length > 0 ? (
        <div className="activity-detail-map-wrap v2-map-wrap">
          <div
            className="activity-map activity-detail-map"
            ref={containerRef}
            role="region"
            aria-label="Carte du tracé"
            data-testid="activity-detail-map"
          />
        </div>
      ) : (
        <div className="v2-nomap" role="status" data-testid="activity-detail-map-empty">
          <strong>Aucun tracé enregistré</strong>
          <span>Cette sortie n’a pas de points GPS (GPS indisponible ou sortie manuelle). Les statistiques restent exactes.</span>
        </div>
      )}

      <section className="card v2-card" aria-label="Chiffres clés" data-testid="activity-detail-stats">
        <div className="v2-hero">
          <div>
            <strong data-testid="activity-detail-distance">{formatDistance(session.distanceM || 0, unitSystem)}</strong>
            <span>distance</span>
          </div>
          <div>
            <strong data-testid="activity-detail-duration">{fmtDuration(session.durationSec || 0)}</strong>
            <span>durée active</span>
          </div>
        </div>
        <div className="v2-grid4">
          <div><strong data-testid="activity-detail-steps">{fmtNumber(steps)}</strong><span>pas</span></div>
          <div><strong data-testid="activity-detail-calories">{session.calories || 0}</strong><span>kcal</span></div>
          <div>
            <strong data-testid="activity-detail-speed">{speedKmh(session.distanceM || 0, session.durationSec || 0).toFixed(1)}</strong>
            <span>vitesse moy. (km/h)</span>
          </div>
          <div>
            <strong data-testid="activity-detail-pace">{paceMinPerKm(session.distanceM || 0, session.durationSec || 0)}</strong>
            <span>allure</span>
          </div>
        </div>
        <div className="v2-meta-line" data-testid="activity-detail-meta">
          <span>{pts.length} points GPS enregistrés</span>
          {gain > 0 && <span>D+ {gain} m</span>}
          {hasPause && <span>⏸ {fmtDuration(session.pausedSec || 0)} de pause exclus de l’allure</span>}
        </div>
      </section>

      {!isOwner && (
        <section className="card v2-card" aria-label="Réagir à cette sortie" data-testid="activity-reactions">
          <div className="card-title">Réagir</div>
          <div className="v2-react-row">
            <button className="btn btn-outline" onClick={() => onReactOnActivity('👏')} aria-label="Envoyer un bravo" data-testid="activity-react-clap">👏 Bravo</button>
            <button className="btn btn-outline" onClick={() => onReactOnActivity('🔥')} aria-label="Envoyer une réaction feu" data-testid="activity-react-fire">🔥</button>
            <button className="btn btn-outline" onClick={() => onReactOnActivity('💛')} aria-label="Envoyer une réaction cœur" data-testid="activity-react-heart">💛</button>
          </div>
          <button
            className="text-button v2-report"
            onClick={() => setReportOpen(true)}
            aria-label="Signaler cette sortie"
            data-testid="activity-report-button"
          >
            ⚑ Signaler cette sortie
          </button>
        </section>
      )}

      {isOwner && (
        <section className="card v2-card" aria-label="Titre, légende et note" data-testid="activity-detail-notes">
          <div className="v2-section-head">
            <div className="card-title">Titre, légende et note</div>
          </div>
          <div className="v2-field">
            <span className="v2-label">Titre</span>
            <p data-testid="activity-owner-title">{session.title?.trim() || <span className="v2-placeholder">Aucun titre</span>}</p>
          </div>
          <div className="v2-field v2-field-public">
            <span className="v2-label">💬 Légende publique</span>
            <p data-testid="activity-owner-caption">{caption || <span className="v2-placeholder">Aucune légende</span>}</p>
          </div>
          <div className="v2-field v2-field-private">
            <span className="v2-label">📝 Note privée <small>· visible par vous seul</small></span>
            {privateNote
              ? <p data-testid="activity-private-note">{privateNote}</p>
              : <p><span className="v2-placeholder">Aucune note</span></p>}
          </div>
          <button className="btn btn-outline v2-full" onClick={openEdit} disabled={busy} data-testid="activity-edit-button">
            ✏️ {session.title || session.note || session.weather ? 'Modifier titre, note et météo' : 'Renommer et annoter cette sortie'}
          </button>
        </section>
      )}
      {!isOwner && session.caption && (
        <section className="card v2-card" aria-label="Légende">
          <div className="v2-field v2-field-public">
            <span className="v2-label">💬 Légende</span>
            <p data-testid="activity-caption">{session.caption}</p>
          </div>
        </section>
      )}

      <section className="card v2-card" aria-labelledby="v2-share-title" data-testid="activity-share-block">
        <h2 className="card-title" id="v2-share-title">Partage</h2>

        <span className="v2-label">Visibilité</span>
        <div className="chip-row" role="group" aria-label="Visibilité de la sortie">
          <button className={`chip ${visibility === 'private' ? 'chip-active' : ''}`} aria-pressed={visibility === 'private'} onClick={() => onVisibilityChange('private')} disabled={!isOwner || busy} data-testid="visibility-private">🔒 Moi seul</button>
          <button className={`chip ${visibility === 'friends' ? 'chip-active' : ''}`} aria-pressed={visibility === 'friends'} onClick={() => onVisibilityChange('friends')} disabled={!isOwner || busy} data-testid="visibility-friends">👥 Amis</button>
          <button className={`chip ${visibility === 'link' ? 'chip-active' : ''}`} aria-pressed={visibility === 'link'} onClick={() => onVisibilityChange('link')} disabled={!isOwner || busy} data-testid="visibility-link">🔗 Lien</button>
        </div>
        <p className="v2-help" role="status" data-testid="visibility-help">
          {busyAction === 'visibility' && <span className="v2-spin" aria-hidden="true" />}
          {visibility === 'private' && 'Seul vous voyez cette sortie.'}
          {visibility === 'friends' && 'Vérifié côté serveur : seules vos amitiés enregistrées voient cette sortie.'}
          {visibility === 'link' && 'Accessible uniquement aux personnes qui possèdent le lien, tant qu’il n’est pas révoqué.'}
        </p>
        {!isOwner && (
          <p className="v2-help v2-gold" data-testid="visibility-visitor-info">
            Sortie de {session.uid === profile?.uid ? 'vous' : 'un ami'} · visibilité : {visibility}
          </p>
        )}

        {visibility === 'link' && isOwner && (
          <div className="share-link-block v2-sub" data-testid="share-link-block">
            <span className="v2-label">Lien de partage</span>
            <small className="field-help">
              Le lien porte un jeton propre à cette sortie et n’expose qu’un résumé
              (distance, durée, date) : le tracé GPS reste privé. Le révoquer coupe
              immédiatement l’accès.
            </small>
            <div className="v2-two">
              <button type="button" className="btn btn-outline" onClick={() => void copyShareLink()} disabled={!shareLink} data-testid="copy-share-link">
                Copier le lien
              </button>
              <button type="button" className="btn btn-danger" onClick={() => void revokeLink()} disabled={!shareLink || linkBusy} aria-busy={linkBusy} data-testid="revoke-share-link">
                <BusyLabel active={linkBusy}>Révoquer</BusyLabel>
              </button>
            </div>
            {revokedLinkId && <p className="muted-xs" role="status" data-testid="share-link-revoked">Lien révoqué · les destinataires n’ont plus accès.</p>}
            <small className="field-help">
              Aperçu — ce que voit la personne qui ouvre le lien (sans compte) :
            </small>
            <SharedActivityCard
              compact
              activity={{
                title: session.title || session.routeName || 'Sortie ElyWalk',
                ownerName: profile?.displayName,
                type: session.type,
                startedAt: session.startedAt,
                durationSec: session.durationSec,
                distanceM: session.distanceM,
                calories: session.calories,
                steps: session.steps,
                caption: session.caption,
              }}
            />
          </div>
        )}

        <div className="share-style-block v2-sub" data-testid="map-style-picker">
          <span className="v2-label">Style de la carte partagée</span>
          <div className="chip-row" role="group" aria-label="Style de la carte partagée">
            {MAP_STYLES.map((style) => (
              <button
                key={style.id}
                type="button"
                className={`chip ${mapStyle === style.id ? 'chip-active' : ''}`}
                onClick={() => chooseMapStyle(style.id)}
                title={style.description}
                aria-pressed={mapStyle === style.id}
                data-testid={`map-style-${style.id}`}
              >
                {style.icon} {style.label}
              </button>
            ))}
          </div>
          <small className="share-style-hint">{selectedStyle?.description}</small>
        </div>

        <button className="btn btn-gold v2-full v2-primary" onClick={onShare} disabled={busy} aria-busy={busyAction === 'share'} data-testid="share-activity-button">
          <BusyLabel active={busyAction === 'share'}>
            {busyAction === 'share' ? 'Préparation…' : `📤 Partager cette sortie (${mapStyleLabel(mapStyle)})`}
          </BusyLabel>
        </button>
      </section>

      <section className="card v2-card" aria-label="Autres actions" data-testid="activity-other-actions">
        <div className="card-title">Autres actions</div>
        <div className="v2-actions">
          {isOwner && session.points.length >= 2 && (
            <button className="v2-action" onClick={onSaveRoute} disabled={busy} aria-busy={busyAction === 'route'} data-testid="save-activity-route">
              <span><BusyLabel active={busyAction === 'route'}>Enregistrer comme parcours privé</BusyLabel></span>
              <span aria-hidden="true">›</span>
            </button>
          )}
          <button className="v2-action" onClick={onExportGpx} disabled={busy} aria-busy={busyAction === 'gpx'} data-testid="export-gpx-button">
            <span><BusyLabel active={busyAction === 'gpx'}>🧭 Export GPX</BusyLabel></span>
            <span aria-hidden="true">›</span>
          </button>
          <button className="v2-action" onClick={onExportCsv} disabled={busy} aria-busy={busyAction === 'csv'} data-testid="export-csv-button">
            <span><BusyLabel active={busyAction === 'csv'}>📄 Export CSV</BusyLabel></span>
            <span aria-hidden="true">›</span>
          </button>
          <button className="v2-action" onClick={() => navigate('/activity')} data-testid="all-activities-button">
            <span>Voir toutes mes sorties</span>
            <span aria-hidden="true">›</span>
          </button>
        </div>
        <small className="activity-export-hint">
          Le GPX s’importe dans Strava, Garmin, Google Earth ; le CSV s’ouvre dans un tableur.
        </small>
      </section>

      {isOwner && (
        <section className="v2-danger" aria-label="Suppression de la sortie" data-testid="activity-danger-zone">
          <p>La suppression est définitive. Une confirmation vous sera demandée.</p>
          <button className="btn btn-danger v2-full" onClick={() => setDeleteOpen(true)} disabled={busy} data-testid="delete-activity-button">
            🗑 Supprimer cette sortie et son tracé GPS
          </button>
        </section>
      )}

      <Sheet open={editing} onClose={() => setEditing(false)} title="Renommer et annoter" testId="activity-edit-sheet">
        <div className="v2-det v2-det-sheet">
          <div className="field">
            <label htmlFor="activity-title">Titre</label>
            <input
              id="activity-title"
              className="input"
              maxLength={80}
              value={draftTitle}
              placeholder="ex. Balade au bord de l’Authie"
              onChange={(e) => setDraftTitle(e.target.value)}
              data-testid="activity-edit-title-input"
            />
            <small className="field-help">
              <CharCount value={draftTitle.length} max={80} testId="activity-edit-title-count" /> caractères — ce titre apparaît aussi sur l’image partagée.
            </small>
          </div>
          <div className="field">
            <label htmlFor="activity-weather">Météo ressentie</label>
            <div className="chip-row" id="activity-weather" role="group" aria-label="Météo ressentie">
              {WEATHER_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  className={`chip ${draftWeather === option.id ? 'chip-active' : ''}`}
                  aria-pressed={draftWeather === option.id}
                  onClick={() => setDraftWeather(draftWeather === option.id ? null : option.id)}
                  data-testid={`activity-edit-weather-${option.id}`}
                >
                  {option.icon} {option.label}
                </button>
              ))}
            </div>
          </div>
          <div className="field">
            <label htmlFor="activity-caption">Légende publique</label>
            <textarea
              id="activity-caption"
              className="input"
              maxLength={500}
              value={draftCaption}
              placeholder="Un souvenir ou un message à partager avec cette sortie…"
              onChange={(e) => setDraftCaption(e.target.value)}
              data-testid="activity-edit-caption-input"
            />
            <small className="field-help">
              <CharCount value={draftCaption.length} max={500} testId="activity-edit-caption-count" /> caractères · visible par les personnes autorisées à voir la sortie.
            </small>
          </div>
          <div className="field">
            <label htmlFor="activity-note">Note privée</label>
            <textarea
              id="activity-note"
              className="input"
              maxLength={500}
              value={draftNote}
              placeholder="Sensations, météo, compagnie, souvenir…"
              onChange={(e) => setDraftNote(e.target.value)}
              data-testid="activity-edit-note-input"
            />
            <small className="field-help">
              <CharCount value={draftNote.length} max={500} testId="activity-edit-note-count" /> caractères · note <strong>privée</strong> : elle n’est jamais envoyée aux
              personnes avec qui vous partagez cette sortie.
            </small>
          </div>
          <button className="btn btn-gold" onClick={saveEdit} disabled={busy} aria-busy={busyAction === 'edit'} data-testid="activity-edit-save-button">
            <BusyLabel active={busyAction === 'edit'}>{busyAction === 'edit' ? 'Enregistrement…' : 'Enregistrer'}</BusyLabel>
          </button>
        </div>
      </Sheet>
      <ConfirmSheet
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title="Supprimer cette sortie ?"
        danger
        consequences={[
          'Le tracé GPS et toutes les statistiques de cette sortie sont effacés.',
          'Les encouragements reçus sur cette sortie disparaissent aussi.',
          'Cette action est définitive : aucun retour en arrière n’est possible.',
        ]}
        confirmLabel="Supprimer la sortie"
        busy={busy}
        onConfirm={onDelete}
        testId="delete-activity-sheet"
      />
      <ReportDialog open={reportOpen} onClose={() => setReportOpen(false)} targetUid={session.uid} targetType="activity" targetId={session.id!} />
    </div>
  );
}

type BusyAction = 'share' | 'gpx' | 'route' | 'csv' | 'edit' | 'delete' | 'visibility';

function BusyLabel({ active, children }: { active: boolean; children: ReactNode }) {
  return (
    <>
      {active && <span className="v2-spin" aria-hidden="true" />}
      {children}
    </>
  );
}

function CharCount({ value, max, testId }: { value: number; max: number; testId: string }) {
  const ratio = value / max;
  const level = ratio >= 1 ? 'full' : ratio >= 0.9 ? 'near' : 'ok';
  return (
    <span className={`v2-count v2-count-${level}`} aria-live={level === 'ok' ? 'off' : 'polite'} data-testid={testId}>
      {value}/{max}
    </span>
  );
}

