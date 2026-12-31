import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useToast } from './Toast';
import { getCurrentPosition, haversineM, watchPosition, type Coords } from '../lib/geo';
import { addBaseMap } from '../lib/mapTiles';
import { showEndOfActivityAd } from '../lib/ads';
import { hapticSuccess } from '../lib/haptics';
import {
  fetchRoadDataAlongRoute,
  speedLimitNearPosition,
  ROAD_SIGN_ICONS,
  ROAD_SIGN_LABELS,
  roadSignLabel,
  type ParsedRoadData,
  type RoadSignKind,
  type SpeedLimitAt,
} from '../lib/roadSigns';
import {
  announceNavigation,
  isVoiceEnabled,
  nextGuidanceAnnouncement,
  setNavigationSpeechEnabled,
  setVoiceEnabled,
} from '../lib/voiceCoach';
import {
  formatDuration,
  formatRouteDistance,
  planRoute,
  type LatLng,
  type RoutePlan,
  type RouteStep,
  type TravelMode,
} from '../lib/directions';

interface NavigationViewProps {
  open: boolean;
  onClose: () => void;
  /** Nom de la destination (« Marche du parc », établissement…). */
  destinationName: string;
  destination: LatLng | null;
  mode: TravelMode;
  /** Itinéraire déjà calculé par la feuille « Itinéraire ». */
  initialPlan?: RoutePlan | null;
  /** Départ connu (position courante ou adresse choisie). */
  start: LatLng | null;
}

const MODE_COLORS: Record<TravelMode, string> = {
  walk: '#8ad0a0',
  bike: '#7fc4e8',
  car: '#e8c46a',
  transit: '#c9a0e8',
};

const MODE_LABEL: Record<TravelMode, string> = {
  walk: 'à pied',
  bike: 'à vélo',
  car: 'en voiture',
  transit: 'en transports',
};

/**
 * **Guidage GPS dans l'application** (bug « Rencontres → Itinéraire »).
 *
 * - la carte suit la position (niveau de zoom de conduite, recentrage continu) ;
 * - le tracé est dessiné, l'étape en cours est mise en avant ;
 * - un bandeau affiche la **distance et la durée restantes**, la prochaine
 *   manœuvre (flèche + texte) et le nom de la destination ;
 * - les manœuvres sont **annoncées à voix haute** (« Dans 200 mètres, tournez
 *   à gauche… ») à 300 / 120 / 40 m, avec possibilité de les couper ;
 * - en voiture : **compteur de vitesse** GPS, **limitation** de la voie
 *   (OpenStreetMap : tag `maxspeed`, sinon estimation par type de voie) et
 *   repères **feux rouges / stops** le long du tracé ;
 * - la progression est calculée par rapport au tracé (projection du point sur
 *   le segment le plus proche), pas par rapport au point de départ ;
 * - l'écran reste allumé si l'API le permet (`wakeLock`), et un bouton
 *   « Recentrer » réactive le suivi après un déplacement manuel de la carte.
 *
 * **Écran gris après la publicité (bug corrigé)** : la carte s'initialisait
 * sous l'interstitiel, WebView en pause, avec une taille de 0 px et une seule
 * `invalidateSize` à 80 ms — jamais rejouée au retour de l'annonce. Désormais
 * le parent attend la fin de la pub avant d'ouvrir ce guidage, et la carte se
 * réinvalide/redessine à chaque reprise de visibilité et à chaque changement
 * de taille (`ResizeObserver`, `visibilitychange`, `focus`, `pageshow`).
 *
 * Aucune redirection vers Google Maps : tout se passe dans ElyWalk.
 */
export default function NavigationView({
  open,
  onClose,
  destinationName,
  destination,
  mode,
  initialPlan,
  start,
}: NavigationViewProps) {
  const { toast } = useToast();
  const mapElRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const routeLayerRef = useRef<L.LayerGroup | null>(null);
  const signsLayerRef = useRef<L.LayerGroup | null>(null);
  const userMarkerRef = useRef<L.Marker | null>(null);
  const followRef = useRef(true);
  const lastPositionRef = useRef<LatLng | null>(null);
  const lastPositionAtRef = useRef<number | null>(null);
  const speedRef = useRef<number | null>(null);
  const planRef = useRef<RoutePlan | null>(initialPlan || null);
  const fittedForRef = useRef<string | null>(null);
  const announcedRef = useRef<Set<string>>(new Set());
  const departedRef = useRef(false);
  const arrivalAnnouncedRef = useRef(false);
  const arrivalHandledRef = useRef(false);

  const [plan, setPlan] = useState<RoutePlan | null>(initialPlan || null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [position, setPosition] = useState<LatLng | null>(start || null);
  const [following, setFollowing] = useState(true);
  const [speedKmh, setSpeedKmh] = useState<number | null>(null);
  const [speedLimit, setSpeedLimit] = useState<SpeedLimitAt | null>(null);
  const [roadData, setRoadData] = useState<ParsedRoadData | null>(null);
  const [voiceOn, setVoiceOn] = useState(true);
  /** Incrémenté à chaque retour au premier plan : force le redessin du tracé. */
  const [sizeEpoch, setSizeEpoch] = useState(0);

  planRef.current = plan;

  // Réglage vocal courant (bouton 🔊/🔇 de l'écran de guidage).
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void isVoiceEnabled()
      .then((enabled) => {
        if (!cancelled) {
          setVoiceOn(enabled);
          setNavigationSpeechEnabled(enabled);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [open]);

  const toggleVoice = () => {
    const next = !voiceOn;
    setVoiceOn(next);
    setNavigationSpeechEnabled(next);
    void setVoiceEnabled(next).catch(() => undefined);
    if (next) announceNavigation('Annonces vocales activées.');
  };

  // Le plan fourni par la feuille « Itinéraire » évite un second calcul réseau.
  useEffect(() => {
    if (!open) return;
    if (initialPlan) {
      setPlan(initialPlan);
      setError(null);
      return;
    }
    if (!start || !destination) return;
    let cancelled = false;
    setLoading(true);
    void planRoute(start, destination, mode)
      .then((next) => {
        if (!cancelled) {
          setPlan(next);
          setError(null);
        }
      })
      .catch((e) => {
        if (!cancelled) setError((e as Error).message || 'Itinéraire indisponible.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, initialPlan, start?.lat, start?.lng, destination?.lat, destination?.lng, mode]);

  // Nouvelle session de guidage : on réarme annonces, cadrage et repères.
  useEffect(() => {
    if (!open) {
      announcedRef.current.clear();
      departedRef.current = false;
      arrivalAnnouncedRef.current = false;
      arrivalHandledRef.current = false;
      fittedForRef.current = null;
      return;
    }
    announcedRef.current.clear();
    departedRef.current = false;
    arrivalAnnouncedRef.current = false;
    arrivalHandledRef.current = false;
    fittedForRef.current = null;
    setRoadData(null);
    setSpeedLimit(null);
    speedRef.current = null;
    setSpeedKmh(null);
  }, [open, destination?.lat, destination?.lng, mode]);

  // Carte plein écran du guidage — robuste aux interruptions (pub, retour écran).
  useEffect(() => {
    if (!open || !mapElRef.current || mapRef.current) return;
    const container = mapElRef.current;
    const firstGeometryPoint = planRef.current?.geometry?.[0];
    const centerPoint = start || destination || firstGeometryPoint;
    const map = L.map(container, {
      zoomControl: false,
      attributionControl: true,
      center: [centerPoint?.lat ?? 46.6, centerPoint?.lng ?? 2.4],
      zoom: centerPoint ? 16 : 6,
    });
    addBaseMap(map, { style: 'voyager' });
    routeLayerRef.current = L.layerGroup().addTo(map);
    signsLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    // Un déplacement manuel suspend le suivi : l'utilisateur garde la main.
    map.on('dragstart', () => {
      followRef.current = false;
      setFollowing(false);
    });

    const invalidate = () => {
      if (container.clientWidth > 0 && container.clientHeight > 0) map.invalidateSize();
    };
    const timers = [80, 300, 900].map((ms) => window.setTimeout(invalidate, ms));
    invalidate();

    // La taille réelle n'est connue qu'après montage (et après une pub) :
    // on réinvalide dès que le conteneur obtient ses dimensions, et on
    // recadre sur le tracé la première fois que c'est possible.
    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            invalidate();
            const currentPlan = planRef.current;
            const key = currentPlan ? `${mode}|${currentPlan.distanceM}|${currentPlan.geometry[0]?.lat}` : null;
            if (currentPlan?.geometry?.length && key && fittedForRef.current !== key && container.clientWidth > 0) {
              fittedForRef.current = key;
              map.fitBounds(L.latLngBounds(currentPlan.geometry.map((p) => [p.lat, p.lng] as [number, number])), {
                padding: [40, 60],
              });
            }
          })
        : null;
    resizeObserver?.observe(container);

    // Reprise après interstitiel / arrière-plan : Leaflet a pu garder une
    // taille 0 ou des tuiles en pause — on réinvalide et on redessine le tracé.
    const onVisible = () => {
      if (document.visibilityState === 'hidden') return;
      invalidate();
      window.setTimeout(invalidate, 120);
      setSizeEpoch((n) => n + 1);
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    window.addEventListener('pageshow', onVisible);

    return () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      resizeObserver?.disconnect();
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
      window.removeEventListener('pageshow', onVisible);
      map.remove();
      mapRef.current = null;
      routeLayerRef.current = null;
      signsLayerRef.current = null;
      userMarkerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Tracé + repère de destination (redessiné aussi à chaque retour au premier plan).
  useEffect(() => {
    const map = mapRef.current;
    const layer = routeLayerRef.current;
    if (!map || !layer || !open) return;
    layer.clearLayers();
    if (plan?.geometry?.length) {
      L.polyline(
        plan.geometry.map((p) => [p.lat, p.lng] as [number, number]),
        { color: '#0b0b0c', weight: 9, opacity: 0.55, lineJoin: 'round' }
      ).addTo(layer);
      L.polyline(
        plan.geometry.map((p) => [p.lat, p.lng] as [number, number]),
        { color: MODE_COLORS[mode], weight: 5, opacity: 0.95, lineJoin: 'round' }
      ).addTo(layer);
    }
    if (destination) {
      L.marker([destination.lat, destination.lng], {
        icon: L.divIcon({
          className: 'ely-pin-wrap',
          html: '<div class="ely-pin"><span>⚑</span></div><div class="ely-pin-tip"></div>',
          iconSize: [44, 54],
          iconAnchor: [22, 54],
        }),
      })
        .addTo(layer)
        .bindTooltip(destinationName);
    }
    // Premier cadrage complet du tracé (une fois par itinéraire), puis le
    // suivi de position prend le relais.
    const fitKey = plan ? `${mode}|${plan.distanceM}|${plan.geometry[0]?.lat}` : null;
    if (plan?.geometry?.length && fitKey && fittedForRef.current !== fitKey) {
      const container = mapElRef.current;
      if (container && container.clientWidth > 0) {
        fittedForRef.current = fitKey;
        map.fitBounds(L.latLngBounds(plan.geometry.map((p) => [p.lat, p.lng] as [number, number])), {
          padding: [40, 60],
        });
      }
    }
    const timer = window.setTimeout(() => map.invalidateSize(), 40);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, plan, destination?.lat, destination?.lng, destinationName, mode, sizeEpoch]);

  // Toute la signalisation cartographiée le long du tracé (voiture uniquement,
  // OpenStreetMap via Overpass) : feux, stops, cédez-le-passage, passages
  // piétons, travaux, radars fixes, passages à niveau, ronds-points.
  useEffect(() => {
    const map = mapRef.current;
    const layer = signsLayerRef.current;
    if (!map || !layer || !open) return;
    layer.clearLayers();
    for (const sign of roadData?.signs || []) {
      L.marker([sign.lat, sign.lng], {
        icon: L.divIcon({
          className: 'ely-road-sign-wrap',
          html: `<div class="ely-road-sign ely-road-sign-${sign.kind}">${ROAD_SIGN_ICONS[sign.kind]}</div>`,
          iconSize: [30, 30],
          iconAnchor: [15, 15],
        }),
        keyboard: false,
      })
        .addTo(layer)
        .bindTooltip(roadSignLabel(sign));
    }
  }, [open, roadData, sizeEpoch]);

  useEffect(() => {
    if (!open || mode !== 'car' || !plan?.geometry?.length) {
      setRoadData(null);
      return;
    }
    let cancelled = false;
    void fetchRoadDataAlongRoute(plan.geometry)
      .then((data) => {
        if (!cancelled) setRoadData(data);
      })
      .catch(() => {
        if (!cancelled) setRoadData(null);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mode, plan?.distanceM, destination?.lat, destination?.lng]);

  // Limitation de vitesse applicable à la position courante (voiture).
  useEffect(() => {
    if (!open || mode !== 'car' || !position || !roadData?.ways?.length) {
      setSpeedLimit(null);
      return;
    }
    setSpeedLimit(speedLimitNearPosition(roadData.ways, position));
  }, [open, mode, position?.lat, position?.lng, roadData]);

  // Suivi de la position : le point bleu reste au centre tant que l'utilisateur
  // n'a pas déplacé la carte.
  const drawUser = (point: LatLng) => {
    const map = mapRef.current;
    if (!map) return;
    if (userMarkerRef.current) userMarkerRef.current.remove();
    userMarkerRef.current = L.marker([point.lat, point.lng], {
      icon: L.divIcon({
        className: 'ely-user-wrap',
        html: '<div class="ely-user-dot"><div class="ely-user-pulse"></div></div>',
        iconSize: [22, 22],
        iconAnchor: [11, 11],
      }),
      zIndexOffset: 800,
    }).addTo(map);
    if (followRef.current) map.setView([point.lat, point.lng], Math.max(map.getZoom(), 16), { animate: true });
  };

  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    const apply = (pos: Coords) => {
      const next = { lat: pos.lat, lng: pos.lng };
      const now = Date.now();
      // Vitesse : capteur GPS si disponible, sinon dérivée des points successifs
      // (lissée, et écartée si elle est physiquement incohérente avec le mode).
      let measured: number | null = null;
      if (pos.speed != null && Number.isFinite(pos.speed) && pos.speed >= 0) {
        measured = pos.speed * 3.6;
      } else if (lastPositionRef.current && lastPositionAtRef.current) {
        const dt = (now - lastPositionAtRef.current) / 1000;
        if (dt >= 1) {
          const raw = (haversineM(lastPositionRef.current, next) / dt) * 3.6;
          const plausibleMax = mode === 'car' ? 200 : mode === 'bike' ? 60 : 25;
          if (raw <= plausibleMax) measured = raw;
        }
      }
      if (measured != null) {
        const smoothed = speedRef.current == null ? measured : speedRef.current * 0.6 + measured * 0.4;
        speedRef.current = smoothed;
        setSpeedKmh(smoothed < 1 ? 0 : smoothed);
      }
      lastPositionRef.current = next;
      lastPositionAtRef.current = now;
      setPosition(next);
      drawUser(next);
    };

    // 1) Position immédiate, puis suivi continu.
    //
    // Le suivi passait uniquement par `navigator.geolocation`, qui n'existe pas
    // dans la WebView Capacitor : le guidage restait figé sur la position de
    // l'ouverture. `watchPosition` (lib/geo) utilise le suivi natif sur mobile
    // et le navigateur ailleurs, et se nettoie au démontage.
    void getCurrentPosition({ silent: true })
      .then((pos) => {
        if (pos && !cancelled) apply(pos);
      })
      .catch(() => undefined);

    const watcher = watchPosition(
      (coords) => {
        if (!cancelled) apply(coords);
      },
      (error) => {
        // Le dernier point connu reste affiché : un trou de signal d'une
        // seconde ne doit pas faire disparaître le repère.
        console.warn('[guidage] position', error.message);
      },
      { intervalMs: 3000 },
    );

    return () => {
      cancelled = true;
      watcher.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mode]);

  // Écran allumé pendant le guidage (best effort : l'API n'existe pas partout).
  useEffect(() => {
    if (!open) return;
    let sentinel: { release: () => Promise<void> } | null = null;
    const nav = navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<any> } };
    void nav.wakeLock
      ?.request('screen')
      .then((lock: any) => {
        sentinel = lock;
      })
      .catch(() => undefined);
    return () => {
      void sentinel?.release().catch(() => undefined);
    };
  }, [open]);

  const recenter = () => {
    followRef.current = true;
    setFollowing(true);
    const map = mapRef.current;
    const point = lastPositionRef.current || position;
    if (map && point) map.setView([point.lat, point.lng], 17, { animate: true });
    else if (map && plan?.geometry?.length) {
      map.fitBounds(L.latLngBounds(plan.geometry.map((p) => [p.lat, p.lng] as [number, number])), {
        padding: [40, 60],
      });
    }
    void getCurrentPosition({ silent: true })
      .then((pos) => {
        if (pos) {
          const next = { lat: pos.lat, lng: pos.lng };
          setPosition(next);
          drawUser(next);
        }
      })
      .catch(() => undefined);
  };

  /** Avancement le long du tracé (projection sur le segment le plus proche). */
  const progress = useMemo(() => {
    const geometry = plan?.geometry || [];
    if (!position || geometry.length < 2) return null;
    let best = { distance: Number.POSITIVE_INFINITY, index: 0 };
    for (let i = 0; i < geometry.length; i += 1) {
      const d = haversineM(position, geometry[i]);
      if (d < best.distance) best = { distance: d, index: i };
    }
    // Distance restante : points suivants + distance au point courant.
    let remaining = best.distance;
    for (let i = best.index; i < geometry.length - 1; i += 1) {
      remaining += haversineM(geometry[i], geometry[i + 1]);
    }
    const total = plan?.distanceM || 0;
    const ratio = total > 0 ? Math.min(1, Math.max(0, 1 - remaining / total)) : 0;
    const etaS = plan ? Math.round(plan.durationS * (1 - ratio)) : 0;
    // Prochaine manœuvre : première consigne située devant nous sur le tracé.
    let nextStep: RouteStep | null = null;
    let nextStepIndex = -1;
    const steps = plan?.steps || [];
    for (let i = 0; i < steps.length; i += 1) {
      const step = steps[i];
      if (!step.at) continue;
      const distanceToStep = haversineM(position, step.at);
      if (distanceToStep > 25) {
        nextStep = step;
        nextStepIndex = i;
        break;
      }
    }
    if (!nextStep && steps.length) {
      nextStep = steps[steps.length - 1];
      nextStepIndex = steps.length - 1;
    }
    return {
      remaining: Math.max(0, Math.round(remaining)),
      etaS,
      ratio,
      nextStep,
      nextStepIndex,
      distanceToNext: nextStep?.at ? Math.round(haversineM(position, nextStep.at)) : null,
    };
  }, [plan, position?.lat, position?.lng]);

  const arrived = progress ? progress.remaining < 30 : false;

  /**
   * Arrivée : annonce interstitielle **de fin de trajet** (même placement que
   * la fin d'une sortie GPS) et retour haptique. Une seule fois par trajet :
   * sans ce garde-fou, chaque point GPS sous 30 m affichait une annonce.
   */
  useEffect(() => {
    if (!open) { arrivalHandledRef.current = false; return; }
    if (!arrived || arrivalHandledRef.current) return;
    arrivalHandledRef.current = true;
    void hapticSuccess();
    void showEndOfActivityAd();
  }, [open, arrived]);

  // Annonces vocales des manœuvres (« Dans 200 mètres, tournez à droite… »).
  useEffect(() => {
    if (!open || !plan || loading || error) return;
    if (!departedRef.current) {
      departedRef.current = true;
      announceNavigation(`Guidage démarré, ${MODE_LABEL[mode]} vers ${destinationName}.`);
      return;
    }
    if (arrived) {
      if (!arrivalAnnouncedRef.current) {
        arrivalAnnouncedRef.current = true;
        announceNavigation('Vous êtes arrivé à destination.');
      }
      return;
    }
    const step = progress?.nextStep;
    if (!step?.at || progress?.distanceToNext == null) return;
    const stepKey = `step-${progress.nextStepIndex}-${step.at.lat.toFixed(5)},${step.at.lng.toFixed(5)}`;
    const announcement = nextGuidanceAnnouncement(step, stepKey, progress.distanceToNext, announcedRef.current);
    if (announcement) {
      announcedRef.current.add(announcement.key);
      announceNavigation(announcement.text);
    }
  }, [open, plan, loading, error, arrived, progress?.nextStep, progress?.nextStepIndex, progress?.distanceToNext, mode, destinationName, voiceOn]);

  if (!open) return null;

  const nextInstruction = arrived
    ? 'Vous êtes arrivé à destination'
    : progress?.nextStep?.instruction || plan?.steps?.[0]?.instruction || `Suivez le tracé ${MODE_LABEL[mode]}`;
  const overLimit = speedLimit != null && speedKmh != null && speedKmh > speedLimit.kmh;
  const showSpeedo = (mode === 'car' || mode === 'bike') && speedKmh != null;

  // Légende de la signalisation présente sur le parcours (mode voiture) :
  // un compteur par type réellement rencontré sur le tracé.
  const signLegend: { kind: RoadSignKind; count: number }[] = [];
  if (mode === 'car' && roadData?.signs?.length) {
    const counts = new Map<RoadSignKind, number>();
    for (const sign of roadData.signs) counts.set(sign.kind, (counts.get(sign.kind) || 0) + 1);
    for (const [kind, count] of counts) signLegend.push({ kind, count });
    signLegend.sort((a, b) => b.count - a.count);
  }

  return (
    <div className="nav-overlay" role="dialog" aria-modal="true" aria-label="Guidage GPS" data-testid="navigation-view">
      <div className="nav-map" ref={mapElRef} data-testid="navigation-map" />

      <div className="nav-top">
        <button className="nav-close" onClick={onClose} aria-label="Quitter le guidage" data-testid="navigation-close">
          ✕
        </button>
        <div className="nav-destination">
          <span className="nav-destination-label">Destination</span>
          <strong>{destinationName}</strong>
        </div>
        <button
          type="button"
          className={`nav-voice ${voiceOn ? 'nav-voice-on' : ''}`}
          onClick={toggleVoice}
          aria-pressed={voiceOn}
          aria-label={voiceOn ? 'Couper les annonces vocales' : 'Activer les annonces vocales'}
          title={voiceOn ? 'Annonces vocales activées' : 'Annonces vocales coupées'}
          data-testid="navigation-voice-toggle"
        >
          <span aria-hidden="true">{voiceOn ? '🔊' : '🔇'}</span>
        </button>
      </div>

      <div className="nav-instruction" data-testid="navigation-instruction">
        {loading && (
          <div className="nav-loading">
            <span className="spinner spinner-sm" aria-hidden="true" />
            Calcul de l’itinéraire…
          </div>
        )}
        {!loading && error && (
          <div className="nav-error">
            <span>⚠️ {error}</span>
            <small>Réessayez, ou choisissez un autre mode de déplacement.</small>
          </div>
        )}
        {!loading && !error && (
          <>
            <div className="nav-instruction-main">
              <span className="nav-arrow" aria-hidden="true">
                {arrived ? '🏁' : arrowFor(progress?.nextStep)}
              </span>
              <span className="nav-instruction-text" data-testid="navigation-next-step">
                {nextInstruction}
              </span>
            </div>
            <div className="nav-instruction-meta">
              {progress?.distanceToNext != null && !arrived && (
                <strong>dans {formatRouteDistance(progress.distanceToNext)}</strong>
              )}
              {plan && (
                <span>
                  {formatRouteDistance(progress?.remaining ?? plan.distanceM)} ·{' '}
                  {formatDuration(progress?.etaS ?? plan.durationS)} restants
                </span>
              )}
            </div>
            {/* Estimation : aucun moteur de routage n'a répondu. Le guidage
                reste utilisable (cap + distance), mais on ne fait pas croire à
                un tracé qui suivrait les rues. */}
            {plan?.degraded && (
              <small className="nav-degraded" data-testid="navigation-degraded">
                Tracé estimé à vol d’oiseau — le service d’itinéraire n’a pas répondu.
              </small>
            )}
          </>
        )}
      </div>

      {showSpeedo && (
        <div
          className={`nav-speedo ${overLimit ? 'nav-speedo-over' : ''}`}
          data-testid="navigation-speedo"
          role="status"
          aria-label={`Vitesse ${Math.round(speedKmh)} kilomètres par heure${speedLimit ? `, limitation ${speedLimit.kmh}` : ''}`}
        >
          {mode === 'car' && speedLimit && (
            <span
              className="nav-speed-limit"
              data-testid="navigation-speed-limit"
              title={speedLimit.source === 'tag' ? 'Limitation relevée sur la carte (OpenStreetMap)' : 'Limitation estimée selon le type de voie'}
            >
              {speedLimit.kmh}
            </span>
          )}
          <span className="nav-speed-value">
            <strong data-testid="navigation-speed">{Math.round(speedKmh)}</strong>
            <small>km/h</small>
          </span>
        </div>
      )}

      {signLegend.length > 0 && (
        <div className="nav-sign-legend" data-testid="navigation-sign-legend" aria-label="Signalisation le long du parcours">
          {signLegend.map(({ kind, count }) => (
            <span key={kind} className="nav-sign-legend-item">
              <span aria-hidden="true">{ROAD_SIGN_ICONS[kind]}</span> {ROAD_SIGN_LABELS[kind]} ×{count}
            </span>
          ))}
        </div>
      )}

      <div className="nav-bottom">
        {plan && (
          <div className="nav-progress" aria-hidden="true">
            <div className="nav-progress-bar" style={{ width: `${Math.round((progress?.ratio || 0) * 100)}%` }} />
          </div>
        )}
        <div className="nav-actions">
          <button
            type="button"
            className={`nav-recenter ${following ? 'nav-recenter-active' : ''}`}
            onClick={recenter}
            data-testid="navigation-recenter"
          >
            <span aria-hidden="true">◎</span> Recentrer
          </button>
          <button type="button" className="btn btn-danger btn-sm" onClick={onClose} data-testid="navigation-stop">
            Terminer
          </button>
        </div>
        {!plan && !loading && (
          <button
            type="button"
            className="btn btn-gold btn-sm"
            onClick={() => {
              if (!position || !destination) {
                toast('Position ou destination inconnue.', 'error');
                return;
              }
              setLoading(true);
              void planRoute(position, destination, mode)
                .then((next) => {
                  setPlan(next);
                  setError(null);
                })
                .catch((e) => setError((e as Error).message))
                .finally(() => setLoading(false));
            }}
          >
            Recalculer l’itinéraire
          </button>
        )}
      </div>
    </div>
  );
}

/** Flèche directionnelle déduite du type de manœuvre. */
function arrowFor(step?: RouteStep | null): string {
  if (!step) return '⬆️';
  const kind = (step.kind || '').toLowerCase();
  const modifier = (step.modifier || '').toLowerCase();
  if (kind === 'arrive') return '🏁';
  if (kind === 'roundabout' || kind === 'rotary') return '🔄';
  if (modifier.includes('sharp left') || modifier === 'left') return '⬅️';
  if (modifier.includes('sharp right') || modifier === 'right') return '➡️';
  if (modifier.includes('slight left')) return '↖️';
  if (modifier.includes('slight right')) return '↗️';
  if (modifier === 'uturn') return '↩️';
  return '⬆️';
}
