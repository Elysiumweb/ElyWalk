import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../components/Toast';
import {
  listAllPartnerRequests,
  updatePartnerRequestStatus,
  listAllWithdrawals,
  updateWithdrawalStatus,
} from '../lib/db';
import { setPublishedRelease } from '../lib/db';
import { APP_VERSION } from '../lib/version';
import { compareVersions } from '../lib/appRelease';
import {
  createEstablishment,
  deleteEstablishment,
  updateEstablishment,
  listEstablishments,
  geocodeAddress,
  resizeLogoToDataUrl,
  type Establishment,
} from '../lib/establishments';
import { isPresidentUid } from '../lib/constants';
import { fmtCoins, fmtEuros, fmtNumber } from '../lib/coins';
import type { ContentReport, PartnerRequest, ReportStatus, Withdrawal } from '../lib/types';
import { getChallengeDefinitions } from '../lib/constants';
import { closeChallengeCatalogEntry, describeCatalogState, publishChallengeCatalog, setChallengeCatalogEntry, type ChallengeCatalogEntry } from '../lib/challenges';
import { collection, doc, getDoc, getDocs } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { backfillBlockedUsers, reviewReport, watchReports } from '../lib/safety';
import Sheet from '../components/Sheet';
import { Skeleton } from '../components/AsyncState';
import {
  downloadCsv,
  filterAdminRows,
  paginateAdminRows,
} from '../lib/adminLists';
import ConfirmSheet from '../components/ConfirmSheet';

type Tab = 'partners' | 'withdrawals' | 'establishments' | 'reports' | 'challenges' | 'release' | 'maintenance';

export default function AdminPage() {
  const { profile } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const goBack = () => location.key === 'default' ? navigate('/profile', { replace: true }) : navigate(-1);
  const [tab, setTab] = useState<Tab>('partners');
  // §2.9 — recherche / filtre de statut / pagination des listes de gestion.
  const [adminQuery, setAdminQuery] = useState('');
  const [adminStatus, setAdminStatus] = useState('all');
  const [adminPage, setAdminPage] = useState(1);
  const switchTab = (next: Tab) => {
    setTab(next);
    setAdminQuery('');
    setAdminStatus('all');
    setAdminPage(1);
  };
  const updateAdminQuery = (value: string) => { setAdminQuery(value); setAdminPage(1); };
  const updateAdminStatus = (value: string) => { setAdminStatus(value); setAdminPage(1); };
  const [partnerReqs, setPartnerReqs] = useState<PartnerRequest[]>([]);
  const [withdrawals, setWithdrawals] = useState<Withdrawal[]>([]);
  const [establishments, setEstablishments] = useState<Establishment[]>([]);
  const [loading, setLoading] = useState(true);
  const [reports,setReports]=useState<ContentReport[]>([]);
  // F02 — le barème des défis vit dans `challengeCatalog` (écriture réservée aux
  // présidents). Cet écran évite d'avoir à saisir les identifiants à la main
  // dans la console Firebase, où une faute de frappe crée une ligne orpheline.
  const [catalog,setCatalog] = useState<Map<string, ChallengeCatalogEntry>>(new Map());
  const [catalogBusy,setCatalogBusy] = useState(false);
  // Montants en cours de saisie, par identifiant de défi (chaîne pour laisser
  // l'utilisateur taper « 1 » avant « 15 » sans reformatage intempestif).
  const [rewardDrafts,setRewardDrafts] = useState<Record<string, string>>({});
  const reloadCatalog = async () => {
    try {
      const snaps = await getDocs(collection(db, 'challengeCatalog'));
      const next = new Map<string, ChallengeCatalogEntry>();
      snaps.docs.forEach((d) => next.set(d.id, d.data() as ChallengeCatalogEntry));
      setCatalog(next);
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };
  useEffect(() => { if (isPresidentUid(profile?.uid)) void reloadCatalog(); }, [profile?.uid]); // eslint-disable-line react-hooks/exhaustive-deps
  const saveReward = async (challengeId: string, fallback: number) => {
    if (!profile) return;
    const raw = rewardDrafts[challengeId];
    const reward = Number(raw ?? fallback);
    setCatalogBusy(true);
    try {
      await setChallengeCatalogEntry(profile.uid, challengeId, { reward, active: true });
      await reloadCatalog();
      setRewardDrafts((d) => { const { [challengeId]: _omit, ...rest } = d; return rest; });
      toast(`Barème enregistré : ${reward} EC.`, 'success');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setCatalogBusy(false);
    }
  };

  const toggleCatalogEntry = async (challengeId: string, open: boolean) => {
    if (!profile) return;
    setCatalogBusy(true);
    try {
      if (open) {
        await publishChallengeCatalog(profile.uid);
      } else {
        await closeChallengeCatalogEntry(profile.uid, challengeId);
      }
      await reloadCatalog();
      toast(open ? 'Défi ouvert au versement.' : 'Défi fermé : plus aucun versement.', 'success');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setCatalogBusy(false);
    }
  };

  // Migration des listes de blocage (F12) : les profils créés avant la 2.2.2
  // n'ont pas `blockedUsers`/`blockedBy`, donc un blocage ancien ne filtre pas
  // les listes tant que la migration n'a pas tourné. L'opération est idempotente.
  const runBlockedBackfill = async () => {
    if (!profile) return;
    setBackfillBusy(true);
    try {
      const result = await backfillBlockedUsers(profile.uid);
      toast(
        result.updated
          ? `${result.updated} profil(s) mis à jour, ${result.skipped} déjà à jour.`
          : 'Tous les profils sont déjà à jour.',
        'success',
      );
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBackfillBusy(false);
    }
  };

  const publishCatalog = async () => {
    if (!profile) return;
    setCatalogBusy(true);
    try {
      const result = await publishChallengeCatalog(profile.uid);
      await reloadCatalog();
      toast(
        result.written.length
          ? `${result.written.length} défi(s) ouvert(s) au versement${result.skipped.length ? ` · ${result.skipped.length} déjà réglé(s)` : ''}.`
          : 'Tous les défis du jour ont déjà un barème valide.',
        'success',
      );
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setCatalogBusy(false);
    }
  };
  useEffect(()=>isPresidentUid(profile?.uid)?watchReports(setReports):undefined,[profile?.uid]);

  // Formulaire établissement
  const [estName, setEstName] = useState('');
  const [estAddress, setEstAddress] = useState('');
  const [estDescription, setEstDescription] = useState('');
  const [estLogo, setEstLogo] = useState<string | null>(null);
  const [estBusy, setEstBusy] = useState(false);
  const [backfillBusy, setBackfillBusy] = useState(false);

  /**
   * Version publiée sur le Play Store (écran de mise à jour au démarrage).
   *
   * Le worker relit l'API Play toutes les 6 h et corrige `latestVersion` ; ce
   * panneau sert à publier les **notes de version** et à décider du caractère
   * obligatoire (`minSupportedVersion`), choix produit que Play ne peut pas
   * déduire. « Suspendre » n'éteint que l'écran de mise à jour, jamais les
   * autres alertes.
   */
  const [release, setRelease] = useState<{ latestVersion: string; minSupportedVersion?: string; notes?: string; enabled?: boolean } | null>(null);
  const [releaseLatest, setReleaseLatest] = useState('');
  const [releaseMin, setReleaseMin] = useState('');
  const [releaseNotes, setReleaseNotes] = useState('');
  const [releaseEnabled, setReleaseEnabled] = useState(true);
  const [releaseBusy, setReleaseBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void getDoc(doc(db, 'appRelease', 'current'))
      .then((snapshot) => {
        if (cancelled) return;
        const data = (snapshot.data() || {}) as { latestVersion?: string; minSupportedVersion?: string; notes?: string; enabled?: boolean };
        setRelease(data.latestVersion ? { ...data, latestVersion: data.latestVersion } : null);
        setReleaseLatest(data.latestVersion || APP_VERSION);
        setReleaseMin(data.minSupportedVersion || '');
        setReleaseNotes(data.notes || '');
        setReleaseEnabled(data.enabled !== false);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const saveRelease = async (enabledOverride?: boolean) => {
    setReleaseBusy(true);
    try {
      await setPublishedRelease({
        latestVersion: releaseLatest.trim() || APP_VERSION,
        minSupportedVersion: releaseMin.trim(),
        notes: releaseNotes,
        enabled: enabledOverride ?? releaseEnabled,
      });
      toast('Version publiée mise à jour.', 'success');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setReleaseBusy(false);
    }
  };

  const isAdmin = isPresidentUid(profile?.uid);

  // Vues filtrées/paginées des listes de gestion (§2.9) : recherche par nom
  // (organisation, utilisateur, e-mail, adresse…), filtre par statut, pages
  // de 20. L'export CSV porte les lignes filtrées complètes, pas que la page.
  const partnerFiltered = filterAdminRows(partnerReqs, {
    query: adminQuery, status: adminStatus,
    getText: (row) => `${row.organization} ${row.userName} ${row.contactEmail} ${row.message}`,
    getStatus: (row) => row.status,
  });
  const withdrawalFiltered = filterAdminRows(withdrawals, {
    query: adminQuery, status: adminStatus,
    getText: (row) => `${row.userName} ${row.paypalEmail || ''} ${row.type}`,
    getStatus: (row) => row.status,
  });
  const reportFiltered = filterAdminRows(reports, {
    query: adminQuery, status: adminStatus,
    getText: (row) => `${row.targetType} ${row.reason} ${row.details || ''} ${row.targetId}`,
    getStatus: (row) => row.status,
  });
  const establishmentFiltered = filterAdminRows(establishments, {
    query: adminQuery,
    getText: (row) => `${row.name} ${row.address} ${row.description || ''}`,
  });
  const partnerView = paginateAdminRows(partnerFiltered, adminPage);
  const withdrawalView = paginateAdminRows(withdrawalFiltered, adminPage);
  const reportView = paginateAdminRows(reportFiltered, adminPage);
  const establishmentView = paginateAdminRows(establishmentFiltered, adminPage);


  const reload = () => {
    setLoading(true);
    Promise.all([listAllPartnerRequests(), listAllWithdrawals(), listEstablishments()])
      .then(([p, w, e]) => {
        setPartnerReqs(p);
        setWithdrawals(w);
        setEstablishments(e);
      })
      .catch((e) => toast((e as Error).message, 'error'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    if (isAdmin) reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin]);

  if (!isAdmin) {
    return (
      <div className="screen" data-testid="admin-screen">
        <div className="empty-state">
          <div className="display">Accès réservé</div>
          Cette section est réservée au Président et au Co-Président.
        </div>
      </div>
    );
  }

  const setPartnerStatus = async (id: string, status: PartnerRequest['status']) => {
    await updatePartnerRequestStatus(id, status);
    reload();
  };
  const setWdStatus = async (id: string, status: Withdrawal['status']) => {
    await updateWithdrawalStatus(id, status);
    reload();
  };

  /**
   * Modération d'un signalement (D06).
   *
   * La note d'action est conservée dans l'historique : elle est donc pré-remplie
   * selon la décision, modifiable, et sa valeur survit à un échec d'envoi. Plus
   * de `prompt()` natif, qui perdait le texte saisi en cas d'erreur réseau.
   */
  const [pendingModeration, setPendingModeration] = useState<{ report: ContentReport; status: ReportStatus } | null>(null);
  const [moderationBusy, setModerationBusy] = useState(false);
  const openModeration = (report: ContentReport, status: ReportStatus) => {
    setPendingModeration({ report, status });
  };
  const defaultModerationNote = (status: ReportStatus) =>
    status === 'resolved' ? 'Contenu traité' : status === 'dismissed' ? 'Signalement non fondé' : 'Examen en cours';
  const moderate = async (note: string) => {
    if (!profile || !pendingModeration?.report.id) return;
    setModerationBusy(true);
    try {
      await reviewReport(pendingModeration.report.id, profile.uid, pendingModeration.status, note.trim());
      toast('Signalement mis à jour.', 'success');
      setPendingModeration(null);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setModerationBusy(false);
    }
  };
  const MODERATION_LABELS: Record<ReportStatus, { title: string; confirm: string; consequences: string[] }> = {
    open: { title: 'Rouvrir ce signalement ?', confirm: 'Rouvrir', consequences: ['Le signalement redevient visible dans la file.'] },
    reviewing: { title: 'Prendre en charge ce signalement ?', confirm: 'Prendre en charge', consequences: ['Le signalement passe en « en cours d’examen ».', 'Votre note est ajoutée à l’historique.'] },
    resolved: { title: 'Marquer ce signalement comme résolu ?', confirm: 'Résoudre', consequences: ['La décision est datée et conservée dans l’historique du signalement.', 'L’auteur du signalement en est informé.'] },
    dismissed: { title: 'Classer ce signalement sans suite ?', confirm: 'Classer', consequences: ['Le signalement est clos sans sanction.', 'La décision reste consultable dans l’historique.'] },
  };

  const onLogoFile = async (file: File | null) => {
    if (!file) return;
    try {
      setEstLogo(await resizeLogoToDataUrl(file));
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };

  const submitEstablishment = async () => {
    if (!profile) return;
    setEstBusy(true);
    try {
      if (!estName.trim() || !estAddress.trim() || !estDescription.trim()) {
        throw new Error('Nom, adresse et description sont requis.');
      }
      const geo = await geocodeAddress(estAddress.trim());
      if (!geo) throw new Error('Adresse introuvable sur la carte. Précisez-la (rue, ville, pays).');
      await createEstablishment({
        name: estName.trim(),
        address: estAddress.trim(),
        description: estDescription.trim(),
        logoDataUrl: estLogo,
        lat: geo.lat,
        lng: geo.lng,
        createdBy: profile.uid,
      });
      toast('Établissement ajouté sur la carte !', 'success');
      setEstName('');
      setEstAddress('');
      setEstDescription('');
      setEstLogo(null);
      reload();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setEstBusy(false);
    }
  };

  // Édition d'une fiche : un seul formulaire au lieu de cinq `prompt()` en
  // cascade (annuler au troisième champ perdait les deux premiers).
  const [editTarget, setEditTarget] = useState<Establishment | null>(null);
  const [editDraft, setEditDraft] = useState({ description: '', openingHours: '', website: '', phone: '', offerText: '' });
  const [editBusy, setEditBusy] = useState(false);
  const editEstablishment = (e: Establishment) => {
    setEditDraft({
      description: e.description || '',
      openingHours: e.openingHours || '',
      website: e.website || '',
      phone: e.phone || '',
      offerText: e.offerText || '',
    });
    setEditTarget(e);
  };
  const saveEstablishment = async () => {
    if (!editTarget?.id) return;
    if (!editDraft.description.trim()) {
      toast('La description est requise.', 'error');
      return;
    }
    setEditBusy(true);
    try {
      await updateEstablishment(editTarget.id, editDraft);
      toast('Fiche mise à jour.', 'success');
      setEditTarget(null);
      reload();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setEditBusy(false);
    }
  };

  // Suppression d'une fiche : confirmation structurée (D06).
  const [pendingEstDelete, setPendingEstDelete] = useState<Establishment | null>(null);
  const [estDeleteBusy, setEstDeleteBusy] = useState(false);
  const removeEstablishment = async () => {
    if (!pendingEstDelete?.id) return;
    setEstDeleteBusy(true);
    try {
      await deleteEstablishment(pendingEstDelete.id);
      toast('Établissement supprimé.', 'info');
      setPendingEstDelete(null);
      reload();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setEstDeleteBusy(false);
    }
  };

  return (
    <div className="screen" data-testid="admin-screen">
      <div className="screen-header">
        <div>
          <h1 className="screen-title">👑 Administration</h1>
          <div className="screen-sub">Espace Président / Co-Président</div>
        </div>
        <button className="btn btn-ghost btn-sm" onClick={goBack} data-testid="admin-back-button">
          Retour
        </button>
      </div>

      <div className="chip-row">
        <button
          className={`chip ${tab === 'partners' ? 'chip-active' : ''}`}
          onClick={() => switchTab('partners')}
          data-testid="admin-tab-partners"
        >
          Partenariats ({partnerReqs.length})
        </button>
        <button
          className={`chip ${tab === 'withdrawals' ? 'chip-active' : ''}`}
          onClick={() => switchTab('withdrawals')}
          data-testid="admin-tab-withdrawals"
        >
          Retraits ({withdrawals.filter((w) => w.status === 'pending').length})
        </button>
        <button className={`chip ${tab === 'reports' ? 'chip-active' : ''}`} onClick={() => switchTab('reports')} data-testid="admin-tab-reports">Signalements ({reports.filter(r=>r.status==='open').length})</button>
        <button
          className={`chip ${tab === 'establishments' ? 'chip-active' : ''}`}
          onClick={() => switchTab('establishments')}
          data-testid="admin-tab-establishments"
        >
          Établissements ({establishments.length})
        </button>
        <button
          className={`chip ${tab === 'challenges' ? 'chip-active' : ''}`}
          onClick={() => switchTab('challenges')}
          data-testid="admin-tab-challenges"
        >
          Barème des défis
        </button>
        <button
          className={`chip ${tab === 'release' ? 'chip-active' : ''}`}
          onClick={() => switchTab('release')}
          data-testid="admin-tab-release"
        >
          Mise à jour
        </button>
        <button
          className={`chip ${tab === 'maintenance' ? 'chip-active' : ''}`}
          onClick={() => switchTab('maintenance')}
          data-testid="admin-tab-maintenance"
        >
          Maintenance
        </button>
      </div>

      {loading ? (
        <Skeleton rows={4} label="Chargement de l’administration" />
      ) : tab === 'partners' ? (
        <div className="card">
          <div className="card-title">Demandes de partenariat</div>
          <div className="admin-toolbar">
            <div className="admin-search-row">
              <label className="v2-sr" htmlFor="admin-partner-search">Rechercher une demande de partenariat</label>
              <input id="admin-partner-search" className="input" type="search" value={adminQuery} onChange={(e) => updateAdminQuery(e.target.value)} placeholder="Rechercher une organisation, un nom, un e-mail…" data-testid="admin-partner-search" />
              <label className="v2-sr" htmlFor="admin-partner-status">Filtrer par statut</label>
              <select id="admin-partner-status" className="input admin-status-select" value={adminStatus} onChange={(e) => updateAdminStatus(e.target.value)} data-testid="admin-partner-status">
                <option value="all">Tous les statuts</option>
                <option value="pending">Nouvelle</option>
                <option value="read">Lue</option>
                <option value="accepted">Acceptée</option>
                <option value="rejected">Refusée</option>
              </select>
              <button className="btn btn-outline btn-sm" onClick={() => downloadCsv('demandes-partenariat.csv', ['Organisation','Utilisateur','E-mail','Message','Statut','Date'], partnerFiltered.map((row) => [row.organization, row.userName, row.contactEmail, row.message, row.status, new Date(row.createdAt).toLocaleDateString('fr-FR')]))} data-testid="admin-partners-export">
                Exporter en CSV
              </button>
            </div>
            <div className="card-help" data-testid="admin-partner-count">{partnerView.total} demande(s)</div>
          </div>
          {partnerReqs.length === 0 ? (
            <div className="empty-state" data-testid="admin-partners-empty">
              <div className="display">Aucune demande</div>
            </div>
          ) : partnerView.pageItems.length === 0 ? (
            <div className="empty-state" data-testid="admin-partners-no-result">
              <div className="display">Aucun résultat</div>
              <div className="row-sub">Aucune demande ne correspond à la recherche ou au statut sélectionné.</div>
            </div>
          ) : (
            partnerView.pageItems.map((p) => (
              <div key={p.id} className="admin-row" data-testid="admin-partner-row">
                <div className="row-title">{p.organization}</div>
                <div className="row-sub">
                  Par {p.userName} · {p.contactEmail} · {new Date(p.createdAt).toLocaleDateString('fr-FR')}
                </div>
                <p className="admin-row-msg">{p.message}</p>
                <div className="row-wrap-flex">
                  <span className={`badge ${p.status === 'accepted' ? 'badge-success' : p.status === 'rejected' ? 'badge-danger' : 'badge-muted'}`}>
                    {p.status === 'pending' ? 'Nouvelle' : p.status === 'read' ? 'Lue' : p.status === 'accepted' ? 'Acceptée' : 'Refusée'}
                  </span>
                  {p.status === 'pending' && (
                    <button className="btn btn-ghost btn-sm" onClick={() => setPartnerStatus(p.id!, 'read')} data-testid="admin-mark-read-button">
                      Marquer lue
                    </button>
                  )}
                  {p.status !== 'accepted' && (
                    <button className="btn btn-gold btn-sm" onClick={() => setPartnerStatus(p.id!, 'accepted')} data-testid="admin-accept-partner-button">
                      Accepter
                    </button>
                  )}
                  {p.status !== 'rejected' && (
                    <button className="btn btn-danger btn-sm" onClick={() => setPartnerStatus(p.id!, 'rejected')} data-testid="admin-reject-partner-button">
                      Refuser
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
          {partnerView.pageCount > 1 && (
            <div className="admin-pager" data-testid="admin-partner-pager">
              <button className="btn btn-outline btn-sm" disabled={adminPage <= 1} onClick={() => setAdminPage(adminPage - 1)}>Précédent</button>
              <span className="row-sub">Page {partnerView.page} sur {partnerView.pageCount}</span>
              <button className="btn btn-outline btn-sm" disabled={adminPage >= partnerView.pageCount} onClick={() => setAdminPage(adminPage + 1)}>Suivant</button>
            </div>
          )}
        </div>
      ) : tab === 'withdrawals' ? (
        <div className="card">
          <div className="card-title">Demandes de retrait &amp; donations</div>
          <div className="admin-toolbar">
            <div className="admin-search-row">
              <label className="v2-sr" htmlFor="admin-withdrawal-search">Rechercher un retrait ou un don</label>
              <input id="admin-withdrawal-search" className="input" type="search" value={adminQuery} onChange={(e) => updateAdminQuery(e.target.value)} placeholder="Rechercher un utilisateur, un e-mail PayPal…" data-testid="admin-withdrawal-search" />
              <label className="v2-sr" htmlFor="admin-withdrawal-status">Filtrer par statut</label>
              <select id="admin-withdrawal-status" className="input admin-status-select" value={adminStatus} onChange={(e) => updateAdminStatus(e.target.value)} data-testid="admin-withdrawal-status">
                <option value="all">Tous les statuts</option>
                <option value="pending">En attente</option>
                <option value="paid">Payée</option>
                <option value="received">Reçue</option>
                <option value="rejected">Refusée</option>
              </select>
              <button className="btn btn-outline btn-sm" onClick={() => downloadCsv('retraits.csv', ['Utilisateur','E-mail PayPal','Type','Montant (EC)','Statut','Date'], withdrawalFiltered.map((row) => [row.userName, row.paypalEmail || '', row.type, row.coins, row.status, new Date(row.createdAt).toLocaleDateString('fr-FR')]))} data-testid="admin-withdrawals-export">
                Exporter en CSV
              </button>
            </div>
            <div className="card-help" data-testid="admin-withdrawal-count">{withdrawalView.total} demande(s)</div>
          </div>
          {withdrawals.length === 0 ? (
            <div className="empty-state" data-testid="admin-withdrawals-empty">
              <div className="display">Aucune demande</div>
            </div>
          ) : withdrawalView.pageItems.length === 0 ? (
            <div className="empty-state" data-testid="admin-withdrawals-no-result">
              <div className="display">Aucun résultat</div>
              <div className="row-sub">Aucune demande ne correspond à la recherche ou au statut sélectionné.</div>
            </div>
          ) : (
            withdrawalView.pageItems.map((w) => (
              <div key={w.id} className="admin-row" data-testid="admin-withdrawal-row">
                <div className="row-title">
                  {w.userName} — {w.type === 'paypal' ? fmtEuros(w.coins) : `${fmtCoins(w.coins)} EC`}
                </div>
                <div className="row-sub">
                  {w.type === 'paypal' ? `PayPal : ${w.paypalEmail}` : w.type === 'donation' ? 'Donation Elysium' : 'Partenaire'} ·{' '}
                  {new Date(w.createdAt).toLocaleDateString('fr-FR')}
                </div>
                <div className="row-wrap-flex mt-8">
                  <span className={`badge ${w.status === 'paid' || w.status === 'received' ? 'badge-success' : w.status === 'rejected' ? 'badge-danger' : 'badge-muted'}`}>
                    {w.status === 'pending' ? 'En attente' : w.status === 'paid' ? 'Payé' : w.status === 'received' ? 'Donation reçue' : 'Refusé'}
                  </span>
                  {w.status === 'pending' && (
                    <>
                      <button className="btn btn-gold btn-sm" onClick={() => setWdStatus(w.id!, w.type === 'donation' ? 'received' : 'paid')} data-testid="admin-mark-paid-button">
                        {w.type === 'donation' ? 'Marquer reçu' : 'Marquer payé'}
                      </button>
                      <button className="btn btn-danger btn-sm" onClick={() => setWdStatus(w.id!, 'rejected')} data-testid="admin-reject-withdrawal-button">
                        Refuser
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      ) : tab === 'release' ? (
        <div className="card" data-testid="admin-release">
          <div className="card-title">Mise à jour de l’application</div>
          <p className="card-help">
            Au lancement, ElyWalk compare sa version installée à la version publiée sur le Play
            Store. Si elle est en retard, un écran propose la mise à jour. Le worker relit l’API Play
            toutes les 6 heures : <code>latestVersion</code> se corrige tout seul.
          </p>
          <p className="card-help">
            Ce panneau sert à publier les <strong>notes de version</strong> et à décider du caractère
            obligatoire. Version installée de référence de ce build :{' '}
            <strong>{APP_VERSION}</strong>.
          </p>

          <div className="field">
            <label htmlFor="release-latest">Dernière version publiée</label>
            <input
              id="release-latest"
              className="input"
              inputMode="numeric"
              placeholder="2.3.0"
              value={releaseLatest}
              onChange={(e) => setReleaseLatest(e.target.value)}
              data-testid="release-latest"
            />
            <small className="field-help">
              {release
                ? `Document actuel : ${release.latestVersion}${release.enabled === false ? ' (écran suspendu)' : ''}`
                : 'Aucun document de version : l’écran de mise à jour est inactif.'}
              {release && compareVersions(releaseLatest || APP_VERSION, release.latestVersion) < 0
                ? ' — attention : vous déclarez une version plus ancienne que celle du Play Store.'
                : ''}
            </small>
          </div>

          <div className="field">
            <label htmlFor="release-min">Version minimale supportée (vide = mise à jour facultative)</label>
            <input
              id="release-min"
              className="input"
              inputMode="numeric"
              placeholder="2.2.2"
              value={releaseMin}
              onChange={(e) => setReleaseMin(e.target.value)}
              data-testid="release-min"
            />
            <small className="field-help">
              En dessous de cette version, l’écran de mise à jour ne peut pas être fermé.
            </small>
          </div>

          <div className="field">
            <label htmlFor="release-notes">Notes de version affichées</label>
            <textarea
              id="release-notes"
              className="input"
              rows={4}
              maxLength={600}
              placeholder="Une ligne par nouveauté."
              value={releaseNotes}
              onChange={(e) => setReleaseNotes(e.target.value)}
              data-testid="release-notes"
            />
            <small className="field-help">{releaseNotes.length}/600 caractères</small>
          </div>

          <div className="route-actions">
            <button
              className="btn btn-gold"
              onClick={() => void saveRelease()}
              disabled={releaseBusy}
              data-testid="release-save"
            >
              {releaseBusy ? 'Enregistrement…' : 'Publier ces informations'}
            </button>
            <button
              className="btn btn-outline"
              onClick={() => {
                setReleaseEnabled((value) => !value);
                void saveRelease(!releaseEnabled);
              }}
              disabled={releaseBusy}
              data-testid="release-toggle"
            >
              {releaseEnabled ? 'Suspendre l’écran de mise à jour' : 'Réactiver l’écran de mise à jour'}
            </button>
          </div>
        </div>
      ) : tab === 'maintenance' ? (
        <div className="card" data-testid="admin-maintenance">
          <div className="card-title">Migration des blocages</div>
          <p className="card-help">
            Les profils créés avant la 2.2.2 n’ont pas les listes{' '}
            <code>blockedUsers</code> / <code>blockedBy</code>. Tant qu’elles manquent,
            un blocage ancien reste actif (lectures unitaires, messages, demandes
            d’ami refusés) mais le compte bloqué apparaît encore dans les listes
            et le classement. Cette migration les renseigne depuis la table de
            référence <code>blockedAccounts</code>.
          </p>
          <p className="card-help">
            Opération <strong>idempotente</strong> : seuls les profils à qui il manque
            une liste sont touchés, aucune liste existante n’est écrasée. Elle peut
            être relancée sans risque.
          </p>
          <button
            className="btn btn-gold"
            onClick={runBlockedBackfill}
            disabled={backfillBusy}
            data-testid="run-blocked-backfill"
          >
            {backfillBusy ? 'Migration…' : 'Renseigner les profils existants'}
          </button>
        </div>
      ) : tab === 'challenges' ? (
        <div className="card" data-testid="admin-challenge-catalog">
          <div className="card-title">Barème des défis</div>
          <p className="card-help">
            Un défi n’est rémunéré que s’il possède une ligne de catalogue
            <code> challengeCatalog/&lt;identifiant&gt;</code>. Les identifiants sont
            datés : « Sprint collectif » change chaque lundi, « Feu sacré » chaque
            jour. Le bouton ci-dessous crée les lignes du jour avec les montants
            ci-dessous — ajustez un montant puis validez-le défi par défi.
          </p>
          <button
            className="btn btn-gold"
            onClick={publishCatalog}
            disabled={catalogBusy}
            data-testid="publish-challenge-catalog"
          >
            {catalogBusy ? 'Publication…' : 'Ouvrir les défis du jour au versement'}
          </button>
          <div className="section-gap" />
          <ul className="challenge-catalog-list">
            {describeCatalogState(getChallengeDefinitions(), catalog).map(({ challenge, state, reward }) => {
              const draft = rewardDrafts[challenge.id];
              const value = draft ?? String(reward);
              const dirty = draft != null && Number(draft) !== reward;
              return (
                <li key={challenge.id} data-testid={`catalog-row-${challenge.id}`}>
                  <div className="catalog-row-head">
                    <span className="catalog-row-title">
                      {challenge.icon} <strong>{challenge.title}</strong>
                    </span>
                    <span className={`catalog-state is-${state}`}>
                      {state === 'paid' ? 'ouvert' : state === 'closed' ? 'fermé' : 'objectif seul'}
                    </span>
                  </div>
                  <div className="catalog-row-meta">
                    {challenge.startsAt} → {challenge.endsAt} · objectif{' '}
                    {challenge.metric === 'steps' ? fmtNumber(challenge.target) : challenge.target}
                    {challenge.metric === 'steps' ? ' pas' : challenge.metric === 'activeDays' ? ' jours actifs' : ' jours de série'}
                  </div>
                  <div className="catalog-row-actions">
                    <label className="catalog-reward">
                      <span>EC</span>
                      <input
                        type="number"
                        min={1}
                        max={50}
                        inputMode="numeric"
                        value={value}
                        onChange={(e) => setRewardDrafts((d) => ({ ...d, [challenge.id]: e.target.value }))}
                        aria-label={`Montant en ElyCoins pour ${challenge.title}`}
                        data-testid={`catalog-reward-${challenge.id}`}
                      />
                    </label>
                    <button
                      className="btn btn-outline btn-sm"
                      onClick={() => void saveReward(challenge.id, challenge.reward)}
                      disabled={catalogBusy || !dirty}
                      data-testid={`catalog-save-${challenge.id}`}
                    >
                      Enregistrer
                    </button>
                    <button
                      className="btn btn-ghost btn-sm"
                      onClick={() => void toggleCatalogEntry(challenge.id, state !== 'paid')}
                      disabled={catalogBusy}
                      data-testid={`catalog-toggle-${challenge.id}`}
                    >
                      {state === 'paid' ? 'Fermer' : 'Ouvrir'}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="muted-xs">
            Montant autorisé : 1 à 50 EC. Une ligne déjà valide n’est jamais
            écrasée par « Ouvrir les défis du jour » : vos ajustements survivent
            à une republication. Fermer un défi coupe tout versement immédiatement.
          </p>
        </div>
      ) : tab === 'reports' ? (
        <div className="card" data-testid="moderation-queue">
          <div className="card-title">File de modération</div>
          <p className="card-help">Chaque décision est datée et conservée dans l’historique du signalement.</p>
          <div className="admin-toolbar">
            <div className="admin-search-row">
              <label className="v2-sr" htmlFor="admin-report-search">Rechercher un signalement</label>
              <input id="admin-report-search" className="input" type="search" value={adminQuery} onChange={(e) => updateAdminQuery(e.target.value)} placeholder="Rechercher un motif, un détail, un identifiant…" data-testid="admin-report-search" />
              <label className="v2-sr" htmlFor="admin-report-status">Filtrer par statut</label>
              <select id="admin-report-status" className="input admin-status-select" value={adminStatus} onChange={(e) => updateAdminStatus(e.target.value)} data-testid="admin-report-status">
                <option value="all">Tous les statuts</option>
                <option value="open">Ouvert</option>
                <option value="reviewing">En examen</option>
                <option value="resolved">Résolu</option>
                <option value="dismissed">Classé sans suite</option>
              </select>
              <button className="btn btn-outline btn-sm" onClick={() => downloadCsv('signalements.csv', ['Cible','Motif','Détails','Statut','Date'], reportFiltered.map((row) => [row.targetType, row.reason, row.details || '', row.status, new Date(row.createdAt).toLocaleDateString('fr-FR')]))} data-testid="admin-reports-export">Exporter en CSV</button>
            </div>
            <div className="card-help" data-testid="admin-report-count">{reportView.total} signalement(s)</div>
          </div>
          {reports.length===0?<div className="empty-state">Aucun signalement.</div>:reportView.pageItems.length===0?<div className="empty-state" data-testid="admin-reports-no-result">Aucun signalement ne correspond à la recherche ou au statut sélectionné.</div>:reportView.pageItems.map(report=><article key={report.id} className="report-row" data-testid="report-row"><div className="admin-row-head"><strong>{report.targetType} · {report.reason}</strong><span className="badge">{report.status}</span></div><div className="row-sub">Contenu {report.targetId} · signalé le {new Date(report.createdAt).toLocaleString('fr-FR')}</div>{report.details&&<p>{report.details}</p>}<div className="route-actions">{report.status==='open'&&<button className="btn btn-outline btn-sm" onClick={()=>openModeration(report,'reviewing')}>Prendre en charge</button>}<button className="btn btn-gold btn-sm" onClick={()=>openModeration(report,'resolved')}>Résoudre</button><button className="btn btn-ghost btn-sm" onClick={()=>openModeration(report,'dismissed')}>Classer sans suite</button></div>{report.history.length>0&&<div className="moderation-history">{report.history.map((action,index)=><div key={index}>{new Date(action.createdAt).toLocaleString('fr-FR')} · {action.status} · {action.note||'Sans note'}</div>)}</div>}</article>)}
          {reportView.pageCount > 1 && (
            <div className="admin-pager" data-testid="admin-report-pager">
              <button className="btn btn-outline btn-sm" disabled={adminPage <= 1} onClick={() => setAdminPage(adminPage - 1)}>Précédent</button>
              <span className="row-sub">Page {reportView.page} sur {reportView.pageCount}</span>
              <button className="btn btn-outline btn-sm" disabled={adminPage >= reportView.pageCount} onClick={() => setAdminPage(adminPage + 1)}>Suivant</button>
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="card" data-testid="admin-establishment-form">
            <div className="card-title">Nouvelle fiche établissement</div>
            <p className="muted-13 mb-14">
              La fiche apparaîtra sur la carte à l’adresse indiquée, pour promouvoir le partenaire.
            </p>
            <div className="field">
              <label>Nom de l’établissement</label>
              <input
                className="input"
                value={estName}
                onChange={(e) => setEstName(e.target.value)}
                placeholder="Ex. Café Elysium"
                data-testid="establishment-name-input"
              />
            </div>
            <div className="field">
              <label>Adresse</label>
              <input
                className="input"
                value={estAddress}
                onChange={(e) => setEstAddress(e.target.value)}
                placeholder="12 rue de la Paix, Paris, France"
                data-testid="establishment-address-input"
              />
            </div>
            <div className="field">
              <label>Description</label>
              <textarea
                className="input"
                value={estDescription}
                onChange={(e) => setEstDescription(e.target.value)}
                placeholder="Présentez le partenaire, ses offres..."
                data-testid="establishment-description-input"
              />
            </div>
            <div className="field">
              <label>Logo</label>
              <div className="row-flex">
                {estLogo ? (
                  <img src={estLogo} alt="Logo" className="admin-logo-52" />
                ) : (
                  <div className="avatar avatar-52">?</div>
                )}
                <label className="btn btn-ghost btn-sm link-safe">
                  Choisir une image
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden-input"
                    onChange={(e) => onLogoFile(e.target.files?.[0] || null)}
                    data-testid="establishment-logo-input"
                  />
                </label>
              </div>
            </div>
            <button className="btn btn-gold" onClick={submitEstablishment} disabled={estBusy} data-testid="submit-establishment-button">
              {estBusy ? 'Localisation de l’adresse...' : 'Publier sur la carte'}
            </button>
          </div>

          <div className="card">
            <div className="card-title">Établissements publiés ({establishments.length})</div>
            <div className="admin-toolbar">
              <div className="admin-search-row">
                <label className="v2-sr" htmlFor="admin-establishment-search">Rechercher un établissement</label>
                <input id="admin-establishment-search" className="input" type="search" value={adminQuery} onChange={(e) => updateAdminQuery(e.target.value)} placeholder="Rechercher un établissement par son nom ou son adresse…" data-testid="admin-establishment-search" />
                <button className="btn btn-outline btn-sm" onClick={() => downloadCsv('etablissements.csv', ['Nom','Adresse','Description','Latitude','Longitude'], establishmentFiltered.map((row) => [row.name, row.address, row.description || '', row.lat, row.lng]))} data-testid="admin-establishments-export">Exporter en CSV</button>
              </div>
              <div className="card-help" data-testid="admin-establishment-count">{establishmentView.total} établissement(s)</div>
            </div>
            {establishments.length === 0 ? (
              <div className="empty-state" data-testid="admin-establishments-empty">
                <div className="display">Aucun établissement</div>
              </div>
            ) : establishmentView.pageItems.length === 0 ? (
              <div className="empty-state" data-testid="admin-establishments-no-result">
                <div className="display">Aucun résultat</div>
                <div className="row-sub">Aucun établissement ne correspond à la recherche.</div>
              </div>
            ) : (
              establishmentView.pageItems.map((e) => (
                <div className="list-row" key={e.id} data-testid="admin-establishment-row">
                  {e.logoDataUrl ? (
                    <img src={e.logoDataUrl} alt="" className="admin-logo-42" />
                  ) : (
                    <div className="avatar">{e.name.charAt(0).toUpperCase()}</div>
                  )}
                  <div className="row-main">
                    <div className="row-title">{e.name}</div>
                    <div className="row-sub">{e.address}</div>
                  </div>
                  <button className="btn btn-ghost btn-sm" onClick={() => editEstablishment(e)}>Modifier</button><button className="btn btn-danger btn-sm" onClick={() => setPendingEstDelete(e)} data-testid="delete-establishment-button">
                    Supprimer
                  </button>
                </div>
              ))
            )}
            {establishmentView.pageCount > 1 && (
              <div className="admin-pager" data-testid="admin-establishment-pager">
                <button className="btn btn-outline btn-sm" disabled={adminPage <= 1} onClick={() => setAdminPage(adminPage - 1)}>Précédent</button>
                <span className="row-sub">Page {establishmentView.page} sur {establishmentView.pageCount}</span>
                <button className="btn btn-outline btn-sm" disabled={adminPage >= establishmentView.pageCount} onClick={() => setAdminPage(adminPage + 1)}>Suivant</button>
              </div>
            )}
          </div>
        </>
      )}
      <ConfirmSheet
        open={!!pendingModeration}
        onClose={() => setPendingModeration(null)}
        title={pendingModeration ? MODERATION_LABELS[pendingModeration.status].title : 'Signalement'}
        consequences={pendingModeration ? MODERATION_LABELS[pendingModeration.status].consequences : []}
        textField={{ label: 'Note d’action (conservée dans l’historique)', placeholder: 'Ex. contenu masqué, avertissement envoyé', maxLength: 300 }}
        initialText={pendingModeration ? defaultModerationNote(pendingModeration.status) : ''}
        confirmLabel={pendingModeration ? MODERATION_LABELS[pendingModeration.status].confirm : 'Confirmer'}
        busy={moderationBusy}
        onConfirm={moderate}
        testId="moderation-sheet"
      />

      <Sheet
        open={!!editTarget}
        onClose={() => setEditTarget(null)}
        title={editTarget ? `Modifier « ${editTarget.name} »` : 'Modifier la fiche'}
        testId="edit-establishment-sheet"
      >
        <div className="field">
          <label htmlFor="est-edit-description">Description</label>
          <textarea
            id="est-edit-description"
            className="input"
            value={editDraft.description}
            onChange={(e) => setEditDraft((d) => ({ ...d, description: e.target.value }))}
            maxLength={400}
          />
        </div>
        <div className="field">
          <label htmlFor="est-edit-hours">Horaires</label>
          <input
            id="est-edit-hours"
            className="input"
            value={editDraft.openingHours}
            onChange={(e) => setEditDraft((d) => ({ ...d, openingHours: e.target.value }))}
            placeholder="Lun–Sam · 8h–20h"
          />
        </div>
        <div className="field">
          <label htmlFor="est-edit-website">Site web</label>
          <input
            id="est-edit-website"
            className="input"
            type="url"
            inputMode="url"
            value={editDraft.website}
            onChange={(e) => setEditDraft((d) => ({ ...d, website: e.target.value }))}
            placeholder="https://…"
          />
        </div>
        <div className="field">
          <label htmlFor="est-edit-phone">Téléphone</label>
          <input
            id="est-edit-phone"
            className="input"
            type="tel"
            inputMode="tel"
            value={editDraft.phone}
            onChange={(e) => setEditDraft((d) => ({ ...d, phone: e.target.value }))}
          />
        </div>
        <div className="field">
          <label htmlFor="est-edit-offer">Offre ElyCoins / réduction</label>
          <input
            id="est-edit-offer"
            className="input"
            value={editDraft.offerText}
            onChange={(e) => setEditDraft((d) => ({ ...d, offerText: e.target.value }))}
            placeholder="Ex. −10 % avec 200 EC"
          />
        </div>
        <button className="btn btn-gold" onClick={saveEstablishment} disabled={editBusy} data-testid="save-establishment-button">
          {editBusy ? 'Enregistrement…' : 'Enregistrer'}
        </button>
      </Sheet>

      <ConfirmSheet
        open={!!pendingEstDelete}
        onClose={() => setPendingEstDelete(null)}
        title={pendingEstDelete ? `Supprimer « ${pendingEstDelete.name} » ?` : 'Supprimer cet établissement ?'}
        danger
        consequences={[
          'La fiche disparaît de la carte pour tous les utilisateurs.',
          'Les avantages ElyCoins associés ne sont plus proposés.',
          'Cette action est définitive.',
        ]}
        confirmLabel="Supprimer"
        busy={estDeleteBusy}
        onConfirm={removeEstablishment}
        testId="delete-establishment-sheet"
      />
    </div>
  );
}
