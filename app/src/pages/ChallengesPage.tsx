import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/LocaleContext';
import { useToast } from '../components/Toast';
import Sheet from '../components/Sheet';
import ConfirmSheet from '../components/ConfirmSheet';
import NotificationBell from '../components/NotificationBell';
import Avatar from '../components/Avatar';
import { getChallengeDefinitions } from '../lib/constants';
import { claimChallengeReward, listMyChallenges, loadChallengeCatalog, createFriendChallenge, watchFriendChallenges, getFriendChallengeProgress, deleteFriendChallenge, watchFriendships, getProfiles, createCustomChallenge, listCustomChallenges, computeCustomChallengeProgress, completeCustomChallenge, deleteCustomChallenge } from '../lib/db';
import type { ChallengeDefinition, UserChallenge, FriendChallenge, UserProfile, CustomChallenge } from '../lib/types';
import { fmtNumber } from '../lib/coins';

function daysLeft(end: string): string {
  const diff = Math.ceil((new Date(`${end}T23:59:59`).getTime() - Date.now()) / 86400000);
  return diff <= 0 ? 'Se termine aujourd’hui' : `${diff} jour${diff > 1 ? 's' : ''} restant${diff > 1 ? 's' : ''}`;
}

export default function ChallengesPage() {
  const { profile } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [items, setItems] = useState<{ challenge: ChallengeDefinition; state: UserChallenge }[]>([]);
  const [loading, setLoading] = useState(true);
  const { t, locale } = useI18n();
  const [tab, setTab] = useState<'global'|'friends'|'personal'>('global');
  const [customItems, setCustomItems] = useState<CustomChallenge[]>([]);
  const [customProgress, setCustomProgress] = useState<Record<string, { progress: number; completed: boolean }>>({});
  const [personalOpen, setPersonalOpen] = useState(false);
  const [pTitle, setPTitle] = useState('30 000 pas cette semaine');
  const [pMetric, setPMetric] = useState<CustomChallenge['metric']>('steps');
  const [pTarget, setPTarget] = useState('30000');
  const [pDuration, setPDuration] = useState('7');
  const [pendingCustomDelete, setPendingCustomDelete] = useState<CustomChallenge|null>(null);
  const [friendChallenges, setFriendChallenges] = useState<FriendChallenge[]>([]);
  const [friendProgress, setFriendProgress] = useState<Record<string, { uid:string;displayName:string;photoURL?:string|null;progress:number;percent:number }[]>>({});
  const [createOpen, setCreateOpen]=useState(false);
  const [title, setTitle]=useState('50 000 pas cette semaine');
  const [target, setTarget]=useState('50000');
  const [friends, setFriends]=useState<UserProfile[]>([]);
  const [selected, setSelected]=useState<string[]>([]);
  const [busy, setBusy]=useState(false);
  // Suppression d'un défi entre amis : confirmation structurée (D06).
  const [pendingChallengeDelete, setPendingChallengeDelete]=useState<FriendChallenge|null>(null);
  const onDeleteChallenge = async () => {
    if (!profile || !pendingChallengeDelete?.id) return;
    setBusy(true);
    try {
      await deleteFriendChallenge(profile.uid, pendingChallengeDelete.id);
      toast('Défi supprimé', 'info');
      setPendingChallengeDelete(null);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const load = useCallback(async () => {
    if (!profile) return;
    setLoading(true);
    try {
      // F02 — le montant affiché provient du catalogue autoritaire, jamais de la
      // constante embarquée : un défi fermé ou revalorisé côté administration
      // s'affiche immédiatement avec le bon barème.
      const definitions = await loadChallengeCatalog(getChallengeDefinitions());
      const states = await listMyChallenges(profile.uid, definitions);
      setItems(states.map((state) => ({ challenge: definitions.find((d) => d.id === state.challengeId)!, state })));
    } catch (e) { toast((e as Error).message || 'Impossible de charger les défis.', 'error'); }
    finally { setLoading(false); }
  }, [profile?.uid, toast]);
  useEffect(() => { load(); }, [load]);

  const loadCustom = useCallback(async () => {
    if (!profile) return;
    try {
      const customs = await listCustomChallenges(profile.uid);
      setCustomItems(customs);
      const next: Record<string, { progress: number; completed: boolean }> = {};
      for (const ch of customs) {
        next[ch.id] = await computeCustomChallengeProgress(profile.uid, ch);
      }
      setCustomProgress(next);
    } catch { setCustomItems([]); }
  }, [profile?.uid]);
  useEffect(() => { loadCustom(); }, [loadCustom]);

  useEffect(()=>{
    if(!profile) return;
    const unsub=watchFriendChallenges(profile.uid, async (items)=>{
      setFriendChallenges(items);
      // load progress for each
      for(const ch of items){
        getFriendChallengeProgress(ch).then(p=>setFriendProgress(prev=>({...prev,[ch.id!]:p}))).catch(()=>undefined);
      }
    });
    return unsub;
  },[profile?.uid]);

  useEffect(()=>{
    if(!profile) return;
    const unsub=watchFriendships(profile.uid, async (uids)=>{
      try { setFriends(await getProfiles(uids)); }
      catch { setFriends([]); }
    }, () => setFriends([]));
    return unsub;
  },[profile?.uid]);

  const claim = async (challenge: ChallengeDefinition, state: UserChallenge) => {
    if (!profile) return;
    try { await claimChallengeReward(profile.uid, challenge, state.progress); toast(`+${fmtNumber(challenge.reward)} EC · défi terminé !`, 'success'); await load(); }
    catch (e) { toast((e as Error).message, 'error'); }
  };

  const onCreateCustom = async () => {
    if (!profile) return;
    const target = Number(pTarget);
    const duration = Number(pDuration);
    if (!target || target <= 0) { toast('Objectif invalide.', 'error'); return; }
    if (!duration || duration <= 0) { toast('Durée invalide.', 'error'); return; }
    setBusy(true);
    try {
      const ch = await createCustomChallenge(profile.uid, {
        title: pTitle.trim() || t('challenges.createPersonal'),
        metric: pMetric, target, durationDays: duration,
      });
      toast(t('challenges.create'), 'success');
      setPersonalOpen(false);
      setPTitle('30 000 pas cette semaine');
      setPMetric('steps');
      setPTarget('30000');
      setPDuration('7');
      await loadCustom();
      void ch;
    } catch (e) { toast((e as Error).message, 'error'); }
    finally { setBusy(false); }
  };

  const onCompleteCustom = async (ch: CustomChallenge) => {
    if (!profile) return;
    try {
      await completeCustomChallenge(profile.uid, ch.id);
      toast(t('challenges.completeBadge'), 'success');
      await loadCustom();
    } catch (e) { toast((e as Error).message, 'error'); }
  };

  const onDeleteCustom = async () => {
    if (!profile || !pendingCustomDelete?.id) return;
    setBusy(true);
    try {
      await deleteCustomChallenge(profile.uid, pendingCustomDelete.id);
      toast('Défi supprimé', 'info');
      setPendingCustomDelete(null);
      await loadCustom();
    } catch (e) { toast((e as Error).message, 'error'); }
    finally { setBusy(false); }
  };

  const onCreateFriendChallenge=async()=>{
    if(!profile) return;
    if(selected.length===0){ toast('Sélectionnez au moins un ami','error'); return; }
    if(selected.length>5){ toast('Max 5 amis','error'); return; }
    setBusy(true);
    try{
      await createFriendChallenge(profile, { title: title.trim()||'Défi entre amis', target: Number(target)||50000, participantUids: selected });
      toast('Défi entre amis créé !','success');
      setCreateOpen(false);
      setTitle('50 000 pas cette semaine'); setTarget('50000'); setSelected([]);
    }catch(e){ toast((e as Error).message,'error'); } finally{ setBusy(false); }
  };

  return <div className="screen" data-testid="challenges-screen">
    <div className="screen-header"><div><h1 className="screen-title">Défis</h1><div className="screen-sub">Des objectifs datés, collectifs et saisonniers</div></div><div className="header-actions"><NotificationBell /><button className="btn btn-ghost btn-sm" onClick={() => navigate(-1)}>Retour</button></div></div>
    <div className="chip-row" style={{marginBottom:12}}>
      <button className={`chip ${tab==='global'?'chip-active':''}`} onClick={()=>setTab('global')}>Globaux</button>
      <button className={`chip ${tab==='personal'?'chip-active':''}`} onClick={()=>setTab('personal')} data-testid="tab-personal">{t('challenges.personal')} {customItems.length>0 && `· ${customItems.length}`}</button>
      <button className={`chip ${tab==='friends'?'chip-active':''}`} onClick={()=>setTab('friends')}>Entre amis {friendChallenges.length>0 && `· ${friendChallenges.length}`}</button>
    </div>
    {tab==='global' && <>
    <div className="challenge-intro card"><strong>Marchez ensemble, gagnez vraiment.</strong><span>Chaque défi possède une période, une progression sauvegardée et une récompense ElyCoins récupérable une seule fois.</span></div>
    {loading ? <div className="card empty-state">Chargement des défis…</div> : items.map(({ challenge, state }) => {
      const progress = Math.min(state.progress, challenge.target); const percent = Math.min(100, progress / challenge.target * 100);
      return <article className={`challenge-card card ${state.completed ? 'challenge-complete' : ''}`} key={challenge.id} data-testid={`challenge-${challenge.id}`}>
        <div className="challenge-top"><span className="challenge-icon">{challenge.icon}</span><div className="row-main"><div className="challenge-kind">{challenge.kind === 'collective' ? 'COLLECTIF' : challenge.kind === 'seasonal' ? 'SAISONNIER' : 'DÉFI DATÉ'}</div><h2>{challenge.title}</h2></div><span className="challenge-reward">{challenge.rewardAllowed === false ? 'Objectif' : `+${challenge.reward} EC`}</span></div>
        <p className="challenge-description">{challenge.description}</p>
        <div className="challenge-meta"><span>{daysLeft(challenge.endsAt)}</span><span>{challenge.participantLabel || (challenge.metric === 'activeDays' ? 'jours actifs' : challenge.metric === 'streak' ? 'jours de série' : 'pas')}</span></div>
        <div className="challenge-progress"><div style={{ width: `${percent}%` }} /></div>
        <div className="challenge-numbers"><span>{challenge.metric === 'steps' ? fmtNumber(progress) : progress} / {challenge.metric === 'steps' ? fmtNumber(challenge.target) : challenge.target}</span><span>{state.claimed ? 'Récompense récupérée ✓' : state.completed ? 'Terminé !' : `${Math.round(percent)} %`}</span></div>
        {state.completed && !state.claimed && (challenge.rewardAllowed === false
          // F02 — aucun catalogue actif : le défi reste un objectif, sans
          // récompense. Mieux vaut l'annoncer que proposer un bouton qui échoue.
          ? <p className="muted-xs" data-testid="challenge-no-reward">Objectif atteint ! Aucune récompense n’est ouverte sur ce défi.</p>
          : <button className="btn btn-gold" onClick={() => claim(challenge, state)}>Récupérer +{challenge.reward} EC</button>)}
      </article>;
    })}
    </>}
    {tab==='personal' && (
      <div>
        <div className="card" style={{display:'flex', flexDirection:'column', gap:10}}>
          <div className="card-title">{t('challenges.personal')}</div>
          <p className="card-help">{t('challenges.personalHint')}</p>
          <button className="btn btn-gold" onClick={()=>setPersonalOpen(true)} data-testid="create-personal-challenge">+ {t('challenges.createPersonal')}</button>
        </div>
        {customItems.length===0 ? <div className="card empty-state"><div className="display">{t('challenges.noPersonal')}</div></div> : customItems.map(ch=>{
          const prog=customProgress[ch.id] || { progress: 0, completed: false };
          const percent = Math.min(100, prog.progress / ch.target * 100);
          const metricLabel = t(`challenges.metric.${ch.metric}` as never);
          const left = Math.ceil((new Date(`${ch.endsAt}T23:59:59`).getTime() - Date.now()) / 86400000);
          return <article className={`challenge-card card ${prog.completed ? 'challenge-complete' : ''}`} key={ch.id} data-testid={`custom-challenge-${ch.id}`}>
            <div className="challenge-top"><span className="challenge-icon">🎯</span><div className="row-main"><div className="challenge-kind">DÉFI PERSONNEL</div><h2>{ch.title}</h2></div><span className="challenge-reward">{t('challenges.noReward')}</span></div>
            <p className="challenge-description">{metricLabel} · {left <= 0 ? 'En cours' : `${left} ${t('challenges.daysLeft')}`}</p>
            <div className="challenge-progress"><div style={{ width: `${percent}%` }} /></div>
            <div className="challenge-numbers"><span>{fmtNumber(prog.progress)} / {fmtNumber(ch.target)} {metricLabel}</span><span>{prog.completed ? t('challenges.completed') : `${Math.round(percent)} %`}</span></div>
            {prog.completed
              ? (ch.completed ? <p className="muted-xs" data-testid="custom-badge">{t('challenges.completeBadge')}</p>
                             : <button className="btn btn-gold" onClick={() => onCompleteCustom(ch)} data-testid="custom-complete-button">{t('common.confirm')}</button>)
              : null}
            {!prog.completed && <button className="btn btn-ghost btn-sm" aria-label={`Supprimer ${ch.title}`} onClick={()=>setPendingCustomDelete(ch)}>✕</button>}
          </article>;
        })}
      </div>
    )}
    {tab==='friends' && (
      <div>
        <div className="card" style={{display:'flex', flexDirection:'column', gap:10}}>
          <div className="card-title">Défis entre amis</div>
          <p className="card-help">Lancez un défi 1 vs 1 ou petit groupe (2-6). Ex. « 50 000 pas cette semaine contre @Paul » — comparaison en direct des pas validés.</p>
          <button className="btn btn-gold" onClick={()=>setCreateOpen(true)}>+ Créer un défi privé</button>
        </div>
        {friendChallenges.length===0 ? <div className="card empty-state"><div className="display">Aucun défi entre amis</div>Créez votre premier défi pour défier vos amis !</div> : friendChallenges.map(ch=>{
          const prog=friendProgress[ch.id!];
          const isCreator=ch.creatorUid===profile?.uid;
          return <div key={ch.id} className="card" data-testid="friend-challenge-card">
            <div className="challenge-top"><span className="challenge-icon">⚔️</span><div className="row-main"><div className="challenge-kind">DÉFI AMIS · {ch.metric==='steps'?'PAS':'DISTANCE'}</div><h2>{ch.title}</h2><small style={{color:'var(--muted)'}}>par {ch.creatorName} · {daysLeft(ch.endsAt)}</small></div>{isCreator && <button className="btn btn-ghost btn-sm" aria-label={`Supprimer le défi ${ch.title}`} onClick={()=>setPendingChallengeDelete(ch)}>✕</button>}</div>
            <div style={{marginTop:10}}>
              {prog ? prog.map(p=>(
                <div key={p.uid} className="list-row">
                  <Avatar name={p.displayName} photoURL={p.photoURL} size={36} />
                  <div className="row-main"><div className="row-title" style={{fontSize:13}}>{p.displayName}{p.uid===profile?.uid?' (vous)':''}</div><div className="row-sub">{fmtNumber(p.progress)} / {fmtNumber(ch.target)} {ch.metric==='steps'?'pas':'m'}</div></div>
                  <div className="row-value" style={{fontSize:12}}>{p.percent}%</div>
                </div>
              )): <div className="empty-state" style={{padding:10}}>Calcul en cours...</div>}
            </div>
            {prog && <div className="challenge-progress" style={{marginTop:8}}><div style={{width:`${Math.max(...prog.map(x=>x.percent))}%`}} /></div>}
            <div className="challenge-meta" style={{marginTop:6}}><span>{ch.participants.length} participants</span><span>{ch.startsAt} → {ch.endsAt}</span></div>
          </div>;
        })}
      </div>
    )}
    <Sheet open={createOpen} onClose={()=>setCreateOpen(false)} title="Créer un défi entre amis">
      <div className="field"><label>Titre</label><input className="input" value={title} onChange={e=>setTitle(e.target.value)} maxLength={60} placeholder="ex. 50 000 pas cette semaine" /></div>
      <div className="field"><label>Objectif (pas)</label><input className="input" type="number" value={target} onChange={e=>setTarget(e.target.value)} min={1000} max={500000} /></div>
      <div className="field"><label>Amis à défier (max 5)</label>
        {friends.length===0 ? <div className="empty-state">Aucun ami — ajoutez-en d’abord.</div> : friends.map(f=>(
          <label key={f.uid} className="list-row" style={{cursor:'pointer'}}>
            <input type="checkbox" checked={selected.includes(f.uid)} onChange={e=>{
              if(e.target.checked) setSelected(s=>[...s,f.uid]);
              else setSelected(s=>s.filter(x=>x!==f.uid));
            }} />
            <Avatar name={f.displayName} photoURL={f.photoURL} size={36} />
            <div className="row-main"><div className="row-title" style={{fontSize:13}}>{f.displayName}</div></div>
          </label>
        ))}
      </div>
      <button className="btn btn-gold" onClick={onCreateFriendChallenge} disabled={busy||selected.length===0}>{busy?'Création...':'Lancer le défi ⚔️'}</button>
    </Sheet>

      <Sheet open={personalOpen} onClose={()=>setPersonalOpen(false)} title={t('challenges.createPersonal')} testId="create-personal-sheet">
      <div className="field"><label>{t('challenges.titleLabel')}</label><input className="input" value={pTitle} onChange={e=>setPTitle(e.target.value)} maxLength={60} placeholder={t('challenges.createPersonal')} data-testid="personal-title-input" /></div>
      <div className="field"><label>{t('challenges.metric')}</label>
        <select className="input" value={pMetric} onChange={e=>setPMetric(e.target.value as CustomChallenge['metric'])} data-testid="personal-metric-select">
          <option value="steps">{t('challenges.metric.steps')}</option>
          <option value="activeDays">{t('challenges.metric.activeDays')}</option>
          <option value="distance">{t('challenges.metric.distance')}</option>
          <option value="streak">{t('challenges.metric.streak')}</option>
        </select>
      </div>
      <div className="field"><label>{t('challenges.objective')}</label><input className="input" type="number" value={pTarget} onChange={e=>setPTarget(e.target.value)} min={1} data-testid="personal-target-input" /></div>
      <div className="field"><label>{t('challenges.duration')} ({t('challenges.durationDays')})</label><input className="input" type="number" value={pDuration} onChange={e=>setPDuration(e.target.value)} min={1} max={90} data-testid="personal-duration-input" /></div>
      <p className="card-help" style={{ marginBottom: 10 }}>{t('challenges.noReward')}</p>
      <button className="btn btn-gold" onClick={onCreateCustom} disabled={busy} data-testid="personal-create-button">{busy?'Création...':t('challenges.create')}</button>
    </Sheet>

    <ConfirmSheet
        open={!!pendingCustomDelete}
        onClose={() => setPendingCustomDelete(null)}
        title={pendingCustomDelete ? `Supprimer « ${pendingCustomDelete.title} » ?` : 'Supprimer ce défi ?'}
        danger
        consequences={[
          'Le défi personnel disparaît.',
          'La progression enregistrée sur ce défi est perdue.',
          'Les pas déjà validés restent comptés dans votre total.',
        ]}
        confirmLabel="Supprimer le défi"
        busy={busy}
        onConfirm={onDeleteCustom}
        testId="delete-custom-challenge-sheet"
      />

    <ConfirmSheet
        open={!!pendingChallengeDelete}
        onClose={() => setPendingChallengeDelete(null)}
        title={pendingChallengeDelete ? `Supprimer « ${pendingChallengeDelete.title} » ?` : 'Supprimer ce défi ?'}
        danger
        consequences={[
          'Le défi disparaît pour vous et pour tous les participants.',
          'La progression enregistrée sur ce défi est perdue.',
          'Les pas déjà validés restent comptés dans votre total.',
        ]}
        confirmLabel="Supprimer le défi"
        busy={busy}
        onConfirm={onDeleteChallenge}
        testId="delete-challenge-sheet"
      />
  </div>;
}
