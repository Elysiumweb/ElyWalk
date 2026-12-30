import { useEffect, useRef, useState } from 'react';
import { BrowserRouter, Routes, Route, useLocation, useNavigate } from 'react-router-dom';
import { App as CapApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LocaleProvider } from './context/LocaleContext';
import { AlertsProvider } from './context/AlertsContext';
import { ToastProvider } from './components/Toast';
import TabBar from './components/TabBar';
import AdBanner from './components/AdBanner';
import AdConsentSheet from './components/AdConsentSheet';
import { initAds, loadAppOpenAd, showAppOpenAdIfReady } from './lib/ads';
import { flushSyncQueue, loadSyncQueue } from './lib/syncQueue';
import { pedometer } from './lib/pedometer';
import AuthPage from './pages/AuthPage';
import HomePage from './pages/HomePage';
import FriendsPage from './pages/FriendsPage';
import LeaderboardPage from './pages/LeaderboardPage';
import WalletPage from './pages/WalletPage';
import ProfilePage from './pages/ProfilePage';
import PartnersPage from './pages/PartnersPage';
import AdminPage from './pages/AdminPage';
import MapPage from './pages/MapPage';
import LegalPage from './pages/LegalPage';
import HistoryPage from './pages/HistoryPage';
import PublicProfilePage from './pages/PublicProfilePage';
import WhatsNewPage from './pages/WhatsNewPage';
import DiagnosticsPage from './pages/DiagnosticsPage';
import ChallengesPage from './pages/ChallengesPage';
import ActivityPage from './pages/ActivityPage';
import ActivityDetailPage from './pages/ActivityDetailPage';
import EventsPage from './pages/EventsPage';
import RoutesPage from './pages/RoutesPage';
import SettingsPage from './pages/SettingsPage';
import HelpPage from './pages/HelpPage';
import ProgressionPage from './pages/ProgressionPage';
import SharedActivityPage from './pages/SharedActivityPage';
import SearchPage from './pages/SearchPage';
import NotFoundPage from './pages/NotFoundPage';
import ProductStatus from './components/ProductStatus';
import SyncStatus from './components/SyncStatus';
import AppLockGate from './components/AppLockGate';
import { setupNotifications, syncPushRegistration, listenNotificationNavigation } from './lib/notifications';
import { listenEventReminderTaps } from './lib/eventReminders';
import { parseScannedValue } from './lib/scanDeeplink';
import { installDiagnostics } from './lib/diagnostics';
import UpdateScreen from './components/UpdateScreen';
import { checkForUpdate } from './lib/appUpdate';
import type { UpdateDecision } from './lib/appRelease';

function Shell() {
  const { user, profile, loading, setPendingReferralCode } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    const ref = new URLSearchParams(location.search).get('ref');
    if (ref) setPendingReferralCode(ref.toUpperCase());
  }, [location.search, setPendingReferralCode]);

  // Démarre le service de pas dès la connexion (survît à la fermeture de l'app).
  useEffect(() => {
    if (!user || !Capacitor.isNativePlatform()) return;
    (async () => {
      const p = await pedometer.checkPermission();
      if (p === 'granted') await pedometer.start();
    })();
  }, [user?.uid]);

  // Notifications : à la connexion on installe les canaux, les rappels et le
  // jeton push du compte courant ; à la déconnexion on retire le jeton de cet
  // appareil (sinon l'ancien compte continuait de recevoir les alertes).
  // F06 — journal local des erreurs : installé avant tout le reste pour
  // capturer les échecs de démarrage (Firebase, stockage, permissions).
  useEffect(() => { installDiagnostics(); }, []);

  useEffect(() => {
    if (user?.uid) setupNotifications(user.uid).catch(console.warn);
    else syncPushRegistration(null).catch(console.warn);
  }, [user?.uid]);

  // Toucher une notification ouvre l'écran concerné (Rencontres, Amis, …).
  useEffect(() => listenNotificationNavigation((path) => navigate(path)), [navigate]);
  // Rappels de sortie programmés localement : même comportement.
  useEffect(
    () => listenEventReminderTaps((eventId) => navigate('/events', { state: { eventId } })),
    [navigate],
  );
  // Deep-link reçu au lancement (lien de parrainage, invitation de
  // rencontre) : décodé par le même parser que le scan (A1.1), pour un
  // traitement identique quel que soit le chemin d'entrée.
  useEffect(() => {
    const open = (raw: string) => {
      // A1.13 — Raccourci widget « Sortie » : ouvre l'écran Activité.
      if (raw.startsWith('elywalkapp://activity')) {
        navigate('/activity', { replace: true });
        return;
      }
      const link = parseScannedValue(raw);
      if (link.kind === 'referral' && link.referralCode) {
        setPendingReferralCode(link.referralCode);
      } else if (link.kind === 'event' && link.eventId) {
        navigate(`/events?e=${encodeURIComponent(link.eventId)}`, { replace: true });
      }
    };
    CapApp.getLaunchUrl().then((r) => { if (r?.url) open(r.url); });
    const sub = CapApp.addListener('appUrlOpen', (e) => open(e.url));
    return () => { sub.then((h) => h.remove()); };
  }, [navigate, setPendingReferralCode]);

  // Initialisation du SDK Unity LevelPlay dès le lancement, AVANT toute
  // publicité. Meta Audience Network participe aux enchères LevelPlay ; le SDK
  // n'est alimenté en annonces qu'après un choix de consentement explicite
  // (voir components/AdConsentSheet + lib/adConsent).
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    initAds(profile?.uid).catch(console.warn);
  }, [profile?.uid]);

  // F04 — rejoue la file d'envoi dès qu'un compte est disponible : une sortie
  // terminée hors connexion part sans que l'utilisateur ait à rouvrir l'écran.
  useEffect(() => {
    if (!user?.uid) return;
    void loadSyncQueue().then(() => flushSyncQueue());
  }, [user?.uid]);

  const appOpenInitializedRef = useRef(false);

  // Annonce à l'ouverture + au retour sur l'application (interstitiel #2).
  // Garde-fous : exemptée tant que l'onboarding n'est pas terminé, plafonnée
  // quotidiennement et espacée d'un cooldown (voir ads.ts).
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    if (!profile?.onboardingDone) return;
    if (appOpenInitializedRef.current) return;
    appOpenInitializedRef.current = true;

    let mounted = true;
    (async () => {
      await initAds(profile?.uid);
      await loadAppOpenAd();
      if (!mounted) return;
      // Affiche l'annonce d'ouverture peu après le lancement.
      setTimeout(() => {
        if (mounted) {
          showAppOpenAdIfReady();
        }
      }, 3500);
    })();
    const sub = CapApp.addListener('appStateChange', ({ isActive }) => {
      if (isActive) {
        showAppOpenAdIfReady();
      }
    });
    return () => {
      mounted = false;
      sub.then((h) => h.remove());
    };
  }, [profile?.onboardingDone, profile?.uid]);

  /*
    Mise à jour publiée sur le Play Store : contrôle après le chargement de
    l'authentification pour que la lecture de la version publiée ne parte pas
    avant Firebase. Le contrôle reste silencieux hors ligne et est relancé au
    retour au premier plan.
  */
  const [updateDecision, setUpdateDecision] = useState<UpdateDecision | null>(null);
  const updateCheckedRef = useRef(false);
  useEffect(() => {
    if (loading) return;
    let cancelled = false;
    const run = async () => {
      const decision = await checkForUpdate();
      if (cancelled) return;
      updateCheckedRef.current = true;
      setUpdateDecision(decision.available && !decision.dismissed ? decision : null);
    };
    void run();
    const sub = CapApp.addListener('appStateChange', ({ isActive }) => {
      if (isActive && updateCheckedRef.current) void run();
    });
    return () => {
      cancelled = true;
      void sub.then((handle) => handle.remove());
    };
  }, [loading]);

  if (loading) {
    return (
      <div className="loading-screen" data-testid="loading-screen">
        <div className="loading-emblem">
          <img src="/elywalk-logo.png" alt="ElyWalk" style={{ width: 110 }} />
        </div>
        <div className="spinner" />
      </div>
    );
  }

  // Une mise à jour obligatoire passe avant tout : authentification comprise.
  if (updateDecision) {
    return (
      <UpdateScreen
        decision={updateDecision}
        onDismiss={() => setUpdateDecision(null)}
      />
    );
  }

  if (location.pathname.startsWith('/legal/')) return <Routes><Route path="/legal/:doc" element={<LegalPage />} /></Routes>;
  /*
    A7 — page publique d'une sortie partagée : rendue **avant** la garde
    d'authentification, sans barre d'onglets ni bannière. Le lien reçu par
    WhatsApp ou SMS doit s'ouvrir pour quelqu'un qui n'a pas de compte.
  */
  if (location.pathname.startsWith('/s/')) {
    return (
      <Routes>
        <Route path="/s/:sessionId" element={<SharedActivityPage />} />
        <Route path="*" element={<SharedActivityPage />} />
      </Routes>
    );
  }
  if (!user) return <AuthPage />;

  return (
    <div className="app-shell">
      {/* A1.6 — Verrouillage optionnel (PIN / biométrique) à l'ouverture. */}
      <AppLockGate>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/map" element={<MapPage />} />
        <Route path="/friends" element={<FriendsPage />} />
        <Route path="/leaderboard" element={<LeaderboardPage />} />
        <Route path="/wallet" element={<WalletPage />} />
        <Route path="/profile" element={<ProfilePage />} />
        <Route path="/progression" element={<ProgressionPage />} />
        <Route path="/search" element={<SearchPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/help" element={<HelpPage />} />
        <Route path="/partners" element={<PartnersPage />} />
        <Route path="/admin" element={<AdminPage />} />
        <Route path="/history" element={<HistoryPage />} />
        <Route path="/challenges" element={<ChallengesPage />} />
        <Route path="/activity" element={<ActivityPage />} />
        <Route path="/activity/:id" element={<ActivityDetailPage />} />
        <Route path="/user/:uid" element={<PublicProfilePage />} />
        <Route path="/events" element={<EventsPage />} />
        <Route path="/routes" element={<RoutesPage />} />
        <Route path="/whats-new" element={<WhatsNewPage />} />
        <Route path="/diagnostics" element={<DiagnosticsPage />} />
        <Route path="/legal/:doc" element={<LegalPage />} />
        {/* A12.4 — un écran 404 explicite remplace la redirection muette. */}
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
      <ProductStatus />
      <SyncStatus />
      <AdBanner />
      <TabBar />
      <AdConsentSheet />
      </AppLockGate>
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <LocaleProvider>
      <ToastProvider>
        <AuthProvider>
          <AlertsProvider>
            <Shell />
          </AlertsProvider>
        </AuthProvider>
      </ToastProvider>
      </LocaleProvider>
    </BrowserRouter>
  );
}
