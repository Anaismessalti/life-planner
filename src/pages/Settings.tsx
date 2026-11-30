import { FORMS, formOf } from '../lib/lifeforms';
import type { TrackerForm } from '../db/types';
import { GROUP_LABEL, GROUP_ORDER } from '../lib/journal';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowDown, ArrowUp, Bell, Cloud, Download, Palette, Plus, RefreshCw, Send, ShieldCheck, Sunrise, Trash2, Upload, User } from 'lucide-react';
import { PrayerSheet, usePrayerSettings } from '../components/Prayers';
import { todayISO } from '../lib/dates';
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { ConfirmButton, Field, Section, Segmented, Toggle, toast } from '../components/ui';
import { create, db, getMeta, setMeta, setSetting, update } from '../db/db';
import type { BaseRecord, TableName } from '../db/types';
import { describeBackup, downloadBackup, exportFinanceCSV, exportTasksCSV, importBackup, deleteEverything, download, undoImport } from '../lib/backup';
import { initSync } from '../lib/boot';
import { useSetting } from '../lib/hooks';
import { buildICS } from '../lib/ics';
import { COLORS, ICON_NAMES, Icon } from '../lib/icons';
import { DEFAULT_PREFS, getPrefs, notifSupported, setPrefs, show, type NotifPrefs } from '../lib/notify';
import { syncNow, syncStore, stopSync } from '../lib/sync/engine';
import { applyTheme, getTheme, type Theme } from '../lib/theme';
import { callAssistant, cleanUrl, type AssistantStatus } from '../lib/assistant';
import { assistantPrefsOf, type AssistantPrefs } from '../lib/assistantPrefs';
import { cleanRules, gmailScript } from '../lib/mailRules';

function PrayerSettingsCard() {
  const [open, setOpen] = useState(false);
  const s = usePrayerSettings();
  return (
    <Card icon={<Sunrise size={18} />} title="Prières">
      <Toggle checked={s.on} onChange={(v) => setSetting('prayer', { ...s, on: v })} label="Afficher les 5 prières sur Aujourd'hui" />
      <button className="btn-soft w-full" onClick={() => setOpen(true)} data-testid="settings-prayer">
        Horaires et réglages ({s.place}, {s.angle}°)
      </button>
      {open && <PrayerSheet today={todayISO()} onClose={() => setOpen(false)} />}
    </Card>
  );
}

function Card({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <Section
      title={
        <span className="inline-flex items-center gap-2">
          <span className="text-rasp">{icon}</span>
          {title}
        </span>
      }
    >
      <div className="card space-y-3 p-4">{children}</div>
    </Section>
  );
}

export function SettingsPage() {
  const name = useSetting<string>('userName', '');
  const [n, setN] = useState(name);
  useEffect(() => setN(name), [name]);
  const [theme, setTheme] = useState<Theme>(getTheme());

  return (
    <div className="space-y-7">
      <header className="anim-rise">
        <p className="label">Réglages</p>
        <h1 className="h-title text-4xl">Paramètres</h1>
      </header>

      <div className="grid gap-7 lg:grid-cols-2">
        <div className="min-w-0 space-y-7">
          <Card icon={<User size={18} />} title="Profil">
            <Field label="Ton prénom">
              <input className="input" value={n} onChange={(e) => setN(e.target.value)} onBlur={() => setSetting('userName', n.trim())} placeholder="Anaïs" />
            </Field>
          </Card>

          <Card icon={<Palette size={18} />} title="Apparence">
            <Segmented
              className="[&>button]:flex-auto"
              value={theme}
              onChange={(t) => {
                setTheme(t);
                applyTheme(t);
              }}
              options={[
                { value: 'light', label: 'Ivoire' },
                { value: 'dark', label: 'Velours' },
                { value: 'framboise', label: 'Framboise' },
                { value: 'auto', label: 'Auto' },
              ]}
            />
          </Card>

          <PrayerSettingsCard />

          <ListManager table="categories" title="Catégories de tâches" />
          <ListManager table="collections" title="Collections de notes" />
          <ListManager table="budgetCategories" title="Catégories de dépenses" withKind />
          <ListManager table="trackers" title="Suivis du journal" withGroup />
          <ListManager table="contacts" title="Mes proches" kindFilter="person" />
          <ListManager table="contacts" title="Mes lieux (bars, boîtes, restos)" kindFilter="place" />
        </div>

        <div className="min-w-0 space-y-7">
          <SyncCard />
          <TelegramCard />
          <NotificationsCard />
          <BackupCard />
          <Card icon={<ShieldCheck size={18} />} title="Confidentialité">
            <p className="text-sm text-soft">
              Tes données sont enregistrées sur cet appareil. Si tu actives la synchronisation, elles sont aussi stockées dans ton propre espace Firebase, accessible uniquement avec ton compte. Aucune
              publicité, aucun suivi.
            </p>
            <ConfirmButton
              confirmLabel="Vraiment tout effacer sur cet appareil ?"
              onConfirm={async () => {
                stopSync();
                await deleteEverything();
                location.reload();
              }}
            >
              <Trash2 size={16} /> Supprimer toutes mes données de cet appareil
            </ConfirmButton>
            <p className="text-xs text-soft">Pense à faire une sauvegarde avant. Les données déjà synchronisées restent sur ton compte Firebase.</p>
          </Card>
          <p className="text-center text-xs text-soft">Life Planner · version {__APP_VERSION__}</p>
        </div>
      </div>
    </div>
  );
}

type ListRec = BaseRecord & { name: string; color: string; icon: string; order: number; kind?: 'fixed' | 'variable'; group?: string };

function ListManager({ table, title, withKind, withGroup, kindFilter }: { table: TableName; title: string; withKind?: boolean; withGroup?: boolean; kindFilter?: 'person' | 'place' }) {
  const items = (useLiveQuery(() => db.table_(table).toArray(), [table], []) as ListRec[]).filter((x) => !x.deleted && (!kindFilter || (x as any).kind === kindFilter)).sort((a, b) => a.order - b.order);
  const [open, setOpen] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const move = async (i: number, d: number) => {
    const a = items[i];
    const b = items[i + d];
    if (!a || !b) return;
    await update(table, a.id, { order: b.order } as any);
    await update(table, b.id, { order: a.order } as any);
  };
  return (
    <Card icon={<Palette size={18} />} title={title}>
      <div className="space-y-1.5">
        {items.map((c, i) => (
          <div key={c.id} className="rounded-xl border border-line/70">
            <div className="flex items-center gap-2 px-2 py-1.5">
              <button className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white" style={{ background: c.color }} onClick={() => setOpen(open === c.id ? null : c.id)} aria-label="Couleur et icône">
                <Icon name={c.icon} size={15} />
              </button>
              <input className="min-w-0 flex-1 bg-transparent py-1 text-sm outline-none" defaultValue={c.name} onBlur={(e) => e.target.value.trim() && e.target.value !== c.name && update(table, c.id, { name: e.target.value.trim() } as any)} aria-label="Nom" />
              {withKind && <span className="text-[11px] text-soft">{c.kind === 'fixed' ? 'fixe' : 'variable'}</span>}
              <button className="icon-btn h-8 w-8" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Monter">
                <ArrowUp size={14} />
              </button>
              <button className="icon-btn h-8 w-8" onClick={() => move(i, 1)} disabled={i === items.length - 1} aria-label="Descendre">
                <ArrowDown size={14} />
              </button>
              <ConfirmButton className="icon-btn h-8 w-8" confirmLabel="?" onConfirm={() => update(table, c.id, { deleted: true } as any)}>
                <Trash2 size={14} />
              </ConfirmButton>
            </div>
            {open === c.id && (
              <div className="space-y-2 border-t border-line/70 p-2">
                <div className="flex flex-wrap gap-1.5">
                  {COLORS.map((col) => (
                    <button key={col} className={`h-7 w-7 rounded-full ${c.color === col ? 'ring-2 ring-ink ring-offset-2' : ''}`} style={{ background: col }} onClick={() => update(table, c.id, { color: col } as any)} aria-label={col} />
                  ))}
                </div>
                <div className="flex flex-wrap gap-1">
                  {ICON_NAMES.map((ic) => (
                    <button key={ic} className={`flex h-8 w-8 items-center justify-center rounded-lg ${c.icon === ic ? 'bg-rasp text-onaccent' : 'text-plum hover:bg-blush'}`} onClick={() => update(table, c.id, { icon: ic } as any)} aria-label={ic}>
                      <Icon name={ic} size={15} />
                    </button>
                  ))}
                </div>
                {withGroup && (
                  <select className="input py-2 text-sm" value={c.group || 'autres'} onChange={(e) => update(table, c.id, { group: e.target.value } as any)} aria-label="Famille">
                    {GROUP_ORDER.map((g) => (
                      <option key={g} value={g}>
                        {GROUP_LABEL[g]}
                      </option>
                    ))}
                  </select>
                )}
                {withGroup && (
                  <select className="input py-2" value={(c as any).form || formOf(c as any)} onChange={(e) => update(table, c.id, { form: e.target.value } as any)} aria-label="Champs à remplir">
                    {(Object.keys(FORMS) as TrackerForm[]).map((k) => (
                      <option key={k} value={k}>
                        Champs : {FORMS[k].label}
                      </option>
                    ))}
                  </select>
                )}
                {withKind && (
                  <Segmented
                    value={c.kind || 'variable'}
                    onChange={(k) => update(table, c.id, { kind: k } as any)}
                    options={[
                      { value: 'fixed', label: 'Dépense fixe' },
                      { value: 'variable', label: 'Dépense variable' },
                    ]}
                  />
                )}
              </div>
            )}
          </div>
        ))}
      </div>
      <form
        className="flex gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!newName.trim()) return;
          const order = Math.max(0, ...items.map((x) => x.order)) + 1;
          await create(table, { name: newName.trim(), color: COLORS[order % COLORS.length], icon: 'star', order, ...(withKind ? { kind: 'variable' } : {}), ...(withGroup ? { group: 'autres' } : {}), ...(kindFilter ? { kind: kindFilter, icon: kindFilter === 'place' ? 'martini' : 'users' } : {}) } as any);
          setNewName('');
        }}
      >
        <input className="input py-2" placeholder={kindFilter === 'person' ? 'Ajouter une personne' : kindFilter === 'place' ? 'Ajouter un lieu' : 'Nouvelle…'} value={newName} onChange={(e) => setNewName(e.target.value)} />
        <button className="icon-btn" aria-label="Ajouter">
          <Plus size={18} />
        </button>
      </form>
    </Card>
  );
}

function NotificationsCard() {
  const [p, setP] = useState<NotifPrefs>(DEFAULT_PREFS);
  const [perm, setPerm] = useState(notifSupported() ? Notification.permission : 'unsupported');
  useEffect(() => {
    getPrefs().then(setP);
  }, []);
  const save = (x: Partial<NotifPrefs>) => {
    const n = { ...p, ...x };
    setP(n);
    setPrefs(n);
  };
  const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone;
  const enable = async () => {
    if (!notifSupported()) return;
    const r = await Notification.requestPermission();
    setPerm(r);
    if (r === 'granted') {
      save({ enabled: true });
      show('Notifications activées', 'Tu recevras tes rappels du Life Planner.');
    }
  };
  return (
    <Card icon={<Bell size={18} />} title="Notifications et rappels">
      {perm === 'unsupported' ? (
        <p className="text-sm text-soft">
          {standalone ? 'Ce navigateur ne gère pas les notifications.' : "Sur iPhone et iPad, les notifications ne sont possibles qu'une fois l'app ajoutée à l'écran d'accueil (iOS 16.4 ou plus)."}
        </p>
      ) : perm !== 'granted' ? (
        <button className="btn-primary" onClick={enable}>
          <Bell size={16} /> Activer les notifications
        </button>
      ) : (
        <>
          <Toggle checked={p.enabled} onChange={(v) => save({ enabled: v })} label="Notifications activées" />
          {p.enabled && (
            <div className="space-y-1 border-t border-line/70 pt-2">
              <Toggle checked={p.events} onChange={(v) => save({ events: v })} label="Rappels de rendez-vous" />
              {p.events && (
                <select className="input py-2 text-sm" value={p.eventsBefore} onChange={(e) => save({ eventsBefore: Number(e.target.value) })}>
                  <option value={0}>À l'heure</option>
                  <option value={10}>10 min avant</option>
                  <option value={30}>30 min avant</option>
                  <option value={60}>1 h avant</option>
                  <option value={120}>2 h avant</option>
                </select>
              )}
              <Toggle checked={p.priority} onChange={(v) => save({ priority: v })} label="Tâches essentielles (à leur heure)" />
              <Toggle checked={p.deadlines} onChange={(v) => save({ deadlines: v })} label="Échéances (la veille et le jour même)" />
              <Toggle checked={p.payments} onChange={(v) => save({ payments: v })} label="Prélèvements du jour" />
              <Toggle checked={p.daily} onChange={(v) => save({ daily: v })} label="Récapitulatif quotidien" />
              <Toggle checked={p.weekly} onChange={(v) => save({ weekly: v })} label="Récapitulatif hebdomadaire (lundi)" />
              <Field label="Heure des récapitulatifs">
                <input type="time" className="input py-2" value={p.dailyTime} onChange={(e) => save({ dailyTime: e.target.value || '08:00' })} />
              </Field>
              <button className="btn-soft mt-2" onClick={() => show('Test', 'Les notifications fonctionnent.')}>
                Tester une notification
              </button>
            </div>
          )}
        </>
      )}
      <div className="rounded-xl bg-blush/50 p-3 text-xs leading-relaxed text-ink/80">
        <strong>Bon à savoir sur iPhone :</strong> une application web ne peut pas réveiller ton téléphone toute seule sans serveur payant. Les rappels sont donc envoyés quand le Life Planner est
        ouvert ou vient d'être utilisé, et le récapitulatif s'affiche à la prochaine ouverture. L'assistant Telegram (ci-dessus), lui, t'écrit même app fermée. Pour des alarmes fiables même app fermée et hors ligne, exporte tes rendez-vous vers le Calendrier
        d'Apple ci-dessous : ce sont alors les rappels natifs d'iOS qui sonnent.
      </div>
      <button
        className="btn-soft"
        onClick={async () => {
          download('life-planner-calendrier.ics', await buildICS(p.eventsBefore), 'text/calendar');
          toast('Ouvre le fichier puis « Ajouter au calendrier »');
        }}
      >
        <Download size={16} /> Exporter vers le Calendrier Apple (.ics)
      </button>
    </Card>
  );
}

function BackupCard() {
  const last = useLiveQuery(() => getMeta<number | null>('lastBackup', null), []);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<{ text: string; at: string; count: number; emptied: string[]; untouched: string[] } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const restore = async () => {
    if (!pending) return;
    setBusy(true);
    try {
      const n = await importBackup(pending.text);
      setPending(null);
      toast(`${n} éléments restaurés`, {
        label: 'Annuler',
        run: async () => {
          if (await undoImport()) {
            toast('Tes données d’avant sont revenues');
            syncNow();
          }
        },
      });
      syncNow();
    } catch (err: any) {
      setPending(null);
      setProblem(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card icon={<Download size={18} />} title="Sauvegardes et export">
      <p className="text-sm text-soft">
        Dernière sauvegarde : {last ? new Date(last).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) : 'jamais'}. Enregistre le fichier dans iCloud Drive (« Enregistrer
        dans Fichiers »).
      </p>
      <div className="flex flex-wrap gap-2">
        <button className="btn-primary" onClick={() => downloadBackup().then(() => toast('Sauvegarde téléchargée'))}>
          <Download size={16} /> Sauvegarde complète
        </button>
        <label className={`btn-soft cursor-pointer ${busy ? 'opacity-50' : ''}`}>
          <Upload size={16} /> Restaurer
          <input
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              setProblem(null);
              setPending(null);
              try {
                const text = await file.text();
                setPending({ text, ...describeBackup(text) });
              } catch (err: any) {
                setProblem(err.message);
              }
            }}
            data-testid="restore-input"
          />
        </label>
      </div>
      {problem && (
        <div className="space-y-1 rounded-2xl border border-line p-3 text-sm" role="alert" data-testid="restore-problem">
          {problem.split('\n').map((l, i) => (
            <p key={i} className={i ? 'text-soft' : 'font-semibold'}>
              {l}
            </p>
          ))}
          <button className="btn-ghost text-xs" onClick={() => setProblem(null)}>
            OK
          </button>
        </div>
      )}
      {pending && (
        <div className="space-y-2 rounded-2xl bg-blush/60 p-3 text-sm" data-testid="restore-confirm">
          <p>
            Sauvegarde {pending.at && !isNaN(Date.parse(pending.at)) ? <>du <b>{new Date(pending.at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}</b></> : 'sans date'} ({pending.count} éléments). Elle remplace tes données actuelles :
            ce que tu as ajouté depuis disparaîtra. Tu pourras annuler juste après.
          </p>
          {pending.emptied.length > 0 && (
            <p data-testid="restore-emptied">
              Vide dans cette sauvegarde, donc vidé ici aussi : {pending.emptied.join(', ')}.
            </p>
          )}
          {pending.untouched.length > 0 && (
            <p className="text-soft" data-testid="restore-untouched">
              Pas dans cette sauvegarde (plus ancienne), donc gardé tel quel : {pending.untouched.join(', ')}.
            </p>
          )}
          <div className="flex gap-2">
            <button className="btn-primary" onClick={restore} disabled={busy} data-testid="restore-go">
              Remplacer par cette sauvegarde
            </button>
            <button className="btn-ghost" onClick={() => setPending(null)}>
              Garder mes données
            </button>
          </div>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <button className="btn-ghost text-xs" onClick={exportTasksCSV}>
          Export CSV des tâches
        </button>
        <button className="btn-ghost text-xs" onClick={exportFinanceCSV}>
          Export CSV des finances
        </button>
      </div>
      <p className="text-xs text-soft">Attention : restaurer remplace les données actuelles par celles de la sauvegarde.</p>
    </Card>
  );
}

function SyncCard() {
  const st = useSyncExternalStore(syncStore.subscribe, syncStore.get);
  const cfg = useLiveQuery(() => getMeta<Record<string, string> | null>('firebaseConfig', null), []);
  const [cfgText, setCfgText] = useState('');
  const [email, setEmail] = useState('');
  const [pwd, setPwd] = useState('');
  const [user, setUser] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!cfg) return;
    let off = () => {};
    import('../lib/sync/firebase').then(async (fb) => {
      if (!fb.isReadyFor(cfg)) await initSync();
      off = fb.watchUser((u) => setUser(u?.email || null));
    });
    return () => off();
  }, [cfg?.projectId, cfg?.apiKey, cfg?.appId]);

  const saveCfg = async () => {
    const fb = await import('../lib/sync/firebase');
    const c = fb.parseConfig(cfgText);
    if (!c) return setErr('Je ne reconnais pas cette configuration. Copie tout le bloc « firebaseConfig » depuis Firebase.');
    setErr('');
    await setMeta('firebaseConfig', c);
    await initSync();
  };
  const auth = async (createAccount: boolean) => {
    setBusy(true);
    setErr('');
    try {
      const fb = await import('../lib/sync/firebase');
      // Toujours la configuration enregistrée, jamais une ancienne restée en mémoire.
      if (!fb.isReadyFor(cfg)) await initSync();
      await fb.login(email.trim(), pwd, createAccount);
      toast(createAccount ? 'Compte créé, synchronisation lancée' : 'Connectée, synchronisation lancée');
    } catch (e) {
      const fb = await import('../lib/sync/firebase');
      setErr(fb.frError(e));
    } finally {
      setBusy(false);
    }
  };
  const statusText: Record<string, string> = {
    off: 'Désactivée',
    idle: 'À jour',
    syncing: 'Synchronisation…',
    error: 'Erreur',
    offline: 'Hors ligne : les changements seront envoyés au retour de la connexion',
  };

  return (
    <Card icon={<Cloud size={18} />} title="Synchronisation entre appareils">
      {!cfg ? (
        <>
          <p className="text-sm text-soft">
            Facultatif. Sans synchronisation, tout fonctionne sur cet appareil (pense aux sauvegardes). Pour retrouver tes données sur iPhone, iPad et Mac, crée un projet Firebase gratuit (guide
            pas à pas fourni) puis colle sa configuration ici.
          </p>
          <button
            className="btn-primary w-full"
            onClick={async () => {
              const { MY_FIREBASE } = await import('../lib/sync/defaultConfig');
              setErr('');
              await setMeta('firebaseConfig', MY_FIREBASE);
              await initSync();
            }}
            data-testid="use-my-firebase"
          >
            Utiliser mon projet Firebase (life-planner)
          </button>
          <p className="text-center text-[11px] text-soft">ou colle une autre configuration :</p>
          <textarea className="input min-h-[110px] font-mono text-xs" placeholder={'const firebaseConfig = {\n  apiKey: "…",\n  authDomain: "…",\n  projectId: "…",\n  …\n};'} value={cfgText} onChange={(e) => setCfgText(e.target.value)} />
          <button className="btn-primary" onClick={saveCfg}>
            Enregistrer la configuration
          </button>
        </>
      ) : !user ? (
        <>
          <p className="text-sm text-soft">Projet Firebase : {cfg.projectId} · clé …{String(cfg.apiKey || '').slice(-4)}. Connecte-toi avec le même e-mail et mot de passe sur chaque appareil.</p>
          <input className="input" type="email" autoComplete="email" placeholder="E-mail" value={email} onChange={(e) => setEmail(e.target.value)} />
          <input className="input" type="password" autoComplete="current-password" placeholder="Mot de passe (6 caractères min.)" value={pwd} onChange={(e) => setPwd(e.target.value)} />
          <div className="flex flex-wrap gap-2">
            <button className="btn-primary" disabled={busy} onClick={() => auth(false)}>
              Se connecter
            </button>
            <button className="btn-soft" disabled={busy} onClick={() => auth(true)}>
              Créer mon compte (1re fois)
            </button>
          </div>
          <button
            className="btn-ghost text-xs"
            onClick={async () => {
              if (!email) return setErr("Saisis d'abord ton e-mail.");
              const fb = await import('../lib/sync/firebase');
              fb.resetPassword(email.trim()).then(() => toast('E-mail de réinitialisation envoyé'), (e) => setErr(fb.frError(e)));
            }}
          >
            Mot de passe oublié
          </button>
          <button
            className="btn-ghost text-xs"
            onClick={async () => {
              setErr('');
              await setMeta('firebaseConfig', null);
            }}
          >
            Changer de configuration
          </button>
        </>
      ) : (
        <>
          <div className="flex items-center gap-2 text-sm">
            <span className={`h-2.5 w-2.5 rounded-full ${st.status === 'idle' ? 'bg-[#8E6BB0]' : st.status === 'error' ? 'bg-red-500' : 'bg-amber-400'}`} />
            <span className="flex-1">
              {statusText[st.status]}
              {st.lastSync && st.status === 'idle' ? ` · ${new Date(st.lastSync).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}` : ''}
            </span>
          </div>
          {st.error && <p className="text-xs text-red-600">{st.error}</p>}
          <p className="text-xs text-soft">Connectée : {user}</p>
          <div className="flex flex-wrap gap-2">
            <button className="btn-soft" onClick={syncNow}>
              <RefreshCw size={16} /> Synchroniser
            </button>
            <button
              className="btn-ghost text-xs"
              onClick={async () => {
                const fb = await import('../lib/sync/firebase');
                await fb.logout();
                stopSync();
              }}
            >
              Se déconnecter
            </button>
          </div>
        </>
      )}
      {err && <p className="text-sm text-red-600">{err}</p>}
    </Card>
  );
}

/** Assistant Telegram : récap du matin, rappels et boutons « Fait », même quand l'app est fermée. */
/** Partie repliable d'une carte. */
function Fold({ title, open, children }: { title: string; open?: boolean; children: ReactNode }) {
  return (
    <details className="group border-t border-line/70 pt-2" open={open}>
      <summary className="label flex cursor-pointer list-none items-center justify-between py-1">
        {title}
        <span className="text-soft transition-transform group-open:rotate-90">›</span>
      </summary>
      <div className="space-y-1 pt-1">{children}</div>
    </details>
  );
}

function TelegramCard() {
  const raw = useSetting<unknown>('telegram', null);
  const p = assistantPrefsOf(raw);
  const cfg = useLiveQuery(() => getMeta<Record<string, string> | null>('firebaseConfig', null), []);
  const [signedIn, setSignedIn] = useState(false);
  const [status, setStatus] = useState<AssistantStatus | null>(null);
  const [url, setUrl] = useState(p.serverUrl || '');
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => setUrl(p.serverUrl || ''), [p.serverUrl]);

  useEffect(() => {
    if (!cfg) return setSignedIn(false);
    let off = () => {};
    import('../lib/sync/firebase').then((fb) => (off = fb.watchUser((u) => setSignedIn(!!u))));
    return () => off();
  }, [cfg?.projectId, cfg?.apiKey]);

  const save = (x: Partial<AssistantPrefs>) => setSetting('telegram', { ...p, tz: Intl.DateTimeFormat().resolvedOptions().timeZone || p.tz, ...x });
  const refresh = async () => {
    if (!p.serverUrl || !signedIn) return setStatus(null);
    try {
      const st = await callAssistant<AssistantStatus>(p.serverUrl, 'status');
      setStatus(st);
      if (st.linked) setLink(null);
      return st;
    } catch (e: any) {
      setErr(e.message);
    }
  };
  useEffect(() => {
    refresh();
  }, [p.serverUrl, signedIn]);
  // En attendant que tu touches « Démarrer » dans Telegram.
  useEffect(() => {
    if (!link) return;
    const iv = setInterval(refresh, 10_000);
    const stop = setTimeout(() => clearInterval(iv), 15 * 60 * 1000);
    return () => {
      clearInterval(iv);
      clearTimeout(stop);
    };
  }, [link]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr('');
    try {
      await fn();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  const connect = () =>
    run(async () => {
      const server = cleanUrl(url);
      if (server !== p.serverUrl) await save({ serverUrl: server });
      else await save({});
      const r = await callAssistant<{ link: string }>(server, 'link', true);
      setLink(r.link);
      window.open(r.link, '_blank');
    });
  const linked = !!status?.linked;

  return (
    <Card icon={<Send size={18} />} title="Assistant Telegram">
      <p className="text-sm text-soft">
        Ton assistant t'écrit sur Telegram à partir de ce que tu saisis ici, même quand l'app est fermée : récap du matin, rappels de rendez-vous et de tâches (avec « Fait », « Dans 1 h », « Demain »),
        plan de la semaine, bilan du soir. En option : tes e-mails (factures, rendez-vous) et tes paiements Apple Pay.
      </p>
      {!cfg || !signedIn ? (
        <p className="rounded-xl bg-blush/50 p-3 text-xs leading-relaxed text-ink/80">
          Active d'abord la <strong>synchronisation</strong> (carte ci-dessus) : c'est elle qui permet à l'assistant de connaître ton agenda quand l'app est fermée.
        </p>
      ) : !linked ? (
        <>
          <Field label="Adresse de ton assistant" hint="Affichée à la fin de l'installation (se termine par workers.dev).">
            <input className="input" inputMode="url" autoCapitalize="none" autoCorrect="off" placeholder="https://life-planner-assistant….workers.dev" value={url} onChange={(e) => setUrl(e.target.value)} data-testid="tg-url" />
          </Field>
          <button className="btn-primary w-full" disabled={busy || !url.trim()} onClick={connect} data-testid="tg-connect">
            <Send size={16} /> Connecter Telegram
          </button>
          {link && (
            <div className="space-y-2 rounded-xl bg-blush/50 p-3 text-sm" data-testid="tg-link">
              <p>Dans Telegram, touche « Démarrer » : ton compte sera associé à l'assistant, et à lui seul.</p>
              <a className="btn-soft w-full" href={link} target="_blank" rel="noreferrer">
                Ouvrir Telegram
              </a>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="flex items-center gap-2 text-sm" data-testid="tg-linked">
            <span className={`h-2.5 w-2.5 rounded-full ${p.paused ? 'bg-amber-400' : 'bg-[#8E6BB0]'}`} />
            <span className="flex-1">
              {p.paused ? 'En pause' : 'Connectée'} à {status?.bot ? `@${status.bot}` : 'Telegram'}
              {status?.chatName ? ` · ${status.chatName}` : ''}
            </span>
          </div>
          <button
            className="btn-soft w-full"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await callAssistant(p.serverUrl, 'test');
                toast('Message envoyé sur Telegram');
              })
            }
            data-testid="tg-test"
          >
            Envoyer un message test
          </button>
          <Fold title="Messages" open>
            <Toggle checked={p.recap} onChange={(v) => save({ recap: v })} label="Récap du matin" />
            {p.recap && (
              <Field label="Heure du récap">
                <input type="time" className="input py-2" value={p.recapTime} onChange={(e) => save({ recapTime: e.target.value || '08:00' })} data-testid="tg-recap-time" />
              </Field>
            )}
            <Toggle checked={p.weekly} onChange={(v) => save({ weekly: v })} label="Plan de la semaine (le dimanche)" />
            {p.weekly && (
              <Field label="Heure du plan de la semaine" hint="Ta semaine jour par jour, tes échéances, tes jours légers, et des tâches « Plus tard » à caser en un bouton.">
                <input type="time" className="input py-2" value={p.weeklyTime} onChange={(e) => save({ weeklyTime: e.target.value || '19:00' })} data-testid="tg-weekly-time" />
              </Field>
            )}
            <Toggle checked={p.midday} onChange={(v) => save({ midday: v })} label="Point de mi-journée" />
            {p.midday && (
              <Field label="Heure du point" hint="Ce qu'il reste à faire, et si ta journée est légère, des tâches à ajouter.">
                <input type="time" className="input py-2" value={p.middayTime} onChange={(e) => save({ middayTime: e.target.value || '13:00' })} data-testid="tg-midday-time" />
              </Field>
            )}
            <Toggle checked={p.evening} onChange={(v) => save({ evening: v })} label="Bilan du soir (sorties, proches, humeur)" />
            {p.evening && (
              <Field label="Heure du bilan" hint="Tes suivis du journal les plus cochés, à cocher depuis Telegram. Rien ne t'est demandé si tu as déjà rempli ta journée dans l'app.">
                <input type="time" className="input py-2" value={p.eveningTime} onChange={(e) => save({ eveningTime: e.target.value || '21:30' })} data-testid="tg-evening-time" />
              </Field>
            )}
            <Field
              label="Rappel des rendez-vous"
              hint="Un rendez-vous peut avoir son propre délai (champ « Rappel »), décalé ou annulé, il est pris en compte. Tâches : rappel si elle a une heure et un « Rappel » (ou si elle est « à faire absolument ») ; une tâche déjà cochée n'est pas relancée."
            >
              <select className="input py-2 text-sm" value={p.eventsBefore} onChange={(e) => save({ eventsBefore: Number(e.target.value) })}>
                <option value={0}>À l'heure</option>
                <option value={10}>10 min avant</option>
                <option value={30}>30 min avant</option>
                <option value={60}>1 h avant</option>
                <option value={120}>2 h avant</option>
                <option value={1440}>La veille</option>
              </select>
            </Field>
          </Fold>
          <Fold title="Gmail : e-mails importants, factures, rendez-vous">
            <MailAlerts p={p} save={save} />
          </Fold>
          <Fold title="Paiements Apple Pay">
            <ApplePay p={p} save={save} />
          </Fold>
          {status?.lastError && <p className="text-xs text-red-600">Dernier souci côté assistant : {status.lastError}</p>}
          <div className="border-t border-line/70 pt-2">
            <Toggle checked={p.paused} onChange={(v) => save({ paused: v })} label="Suspendre les messages" />
          </div>
          <button
            className="btn-ghost text-xs"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await callAssistant(p.serverUrl, 'unlink');
                setStatus({ linked: false });
              })
            }
          >
            Déconnecter Telegram
          </button>
        </>
      )}
      {err && <p className="text-sm text-red-600">{err}</p>}
    </Card>
  );
}

/** E-mails importants : règles modifiables ici, script Gmail à installer une fois. */
function MailAlerts({ p, save }: { p: AssistantPrefs; save: (x: Partial<AssistantPrefs>) => unknown }) {
  const [text, setText] = useState(p.mailRules.join('\n'));
  const [script, setScript] = useState<string | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => setText(p.mailRules.join('\n')), [p.mailRules.join('\n')]);
  const copy = async (rotate = false) => {
    setErr('');
    try {
      const { key } = await callAssistant<{ key: string }>(p.serverUrl, 'mailkey', false, { rotate });
      const code = gmailScript(cleanUrl(p.serverUrl!), key);
      setScript(code);
      await navigator.clipboard?.writeText(code).then(
        () => toast('Script copié'),
        () => {},
      );
    } catch (e: any) {
      setErr(e.message);
    }
  };
  return (
    <div className="space-y-2" data-testid="tg-mail">
      <Toggle checked={p.mail} onChange={(v) => save({ mail: v })} label="E-mails : importants, factures, rendez-vous" />
      {p.mail && (
        <>
          <Toggle checked={p.bills} onChange={(v) => save({ bills: v })} label="Repérer les factures et devis (tâche proposée)" />
          <Toggle checked={p.appts} onChange={(v) => save({ appts: v })} label="Repérer les rendez-vous (Doctolib…) : ajout, annulation, déplacement" />
          {p.appts && (
            <Field label="Autres expéditeurs de rendez-vous" hint="Doctolib, Maiia, Keldoc, Planity, Treatwell, Calendly… sont reconnus d'office. Ajoute ton coiffeur, ton administration : une adresse, un @domaine ou un mot par ligne.">
              <textarea
                className="input min-h-[64px] text-sm"
                defaultValue={p.apptRules.join('\n')}
                key={p.apptRules.join('|')}
                placeholder={'studio21@gmail.com\n@prefecture.gouv.fr'}
                onBlur={(e) => save({ apptRules: cleanRules(e.target.value) })}
                data-testid="tg-appt-rules"
              />
            </Field>
          )}
          <Field label="E-mails importants" hint="Un par ligne : une adresse (anna@exemple.fr), un domaine (@mutuelle.fr) ou un mot de l'objet (impôts). Mets « - » devant pour exclure.">
            <textarea
              className="input min-h-[96px] text-sm"
              value={text}
              placeholder={'@mutuelle.fr\nimpôts\nbanque\n-newsletter@exemple.fr'}
              onChange={(e) => setText(e.target.value)}
              onBlur={() => save({ mailRules: cleanRules(text) })}
              data-testid="tg-mail-rules"
            />
          </Field>
          <button className="btn-soft w-full" onClick={() => copy()} data-testid="tg-mail-script">
            Copier le script Gmail
          </button>
          <p className="text-xs text-soft">
            À faire une seule fois, de préférence sur un ordinateur : ouvre script.google.com → Nouveau projet, colle le script à la place du code, choisis « installer » puis Exécuter, et autorise Gmail
            (« Paramètres avancés » → « Accéder à… »). Le script tourne chez Google toutes les 5 minutes. Il ne transmet à l'assistant que les e-mails de ta liste, les factures et devis, et les
            rendez-vous ; jamais les codes de connexion ni les mots de passe.
          </p>
          {script && (
            <button className="btn-ghost text-xs" onClick={() => copy(true)}>
              Changer la clé (l'ancien script cessera de fonctionner : recolle le nouveau)
            </button>
          )}
          {script && <textarea className="input min-h-[80px] font-mono text-[10px]" readOnly value={script} onFocus={(e) => e.currentTarget.select()} />}
          {err && <p className="text-sm text-red-600">{err}</p>}
        </>
      )}
    </div>
  );
}

/** Paiements Apple Pay : un Raccourci iPhone envoie chaque paiement au budget. */
function ApplePay({ p, save }: { p: AssistantPrefs; save: (x: Partial<AssistantPrefs>) => unknown }) {
  const [key, setKey] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const url = p.serverUrl && key ? `${cleanUrl(p.serverUrl)}/pay/${key}` : '';
  const show = async (rotate = false) => {
    setErr('');
    try {
      setKey((await callAssistant<{ key: string }>(p.serverUrl, 'paykey', false, { rotate })).key);
    } catch (e: any) {
      setErr(e.message);
    }
  };
  const copy = (v: string, what: string) => navigator.clipboard?.writeText(v).then(() => toast(`${what} copiée`), () => {});
  return (
    <div className="space-y-2" data-testid="tg-pay">
      <Toggle checked={p.payNotify} onChange={(v) => save({ payNotify: v })} label="Message Telegram à chaque paiement (pour changer la catégorie)" />
      {!key ? (
        <button className="btn-soft w-full" onClick={() => show()} data-testid="tg-pay-setup">
          Préparer le Raccourci iPhone
        </button>
      ) : (
        <div className="space-y-2 rounded-xl bg-blush/50 p-3 text-xs leading-relaxed text-ink/80">
          <p>
            <strong>Une seule fois, sur ton iPhone (iOS 17 ou plus), app Raccourcis :</strong> Automatisation → <strong>+</strong> → <strong>Transaction</strong> → choisis ta ou tes cartes → «
            Exécuter immédiatement » → Suivant → <strong>Nouveau raccourci vide</strong>, puis ajoute l'action <strong>Obtenir le contenu de l'URL</strong> :
          </p>
          <ul className="list-disc space-y-1 pl-4">
            <li>
              URL (touche pour copier, elle contient ta clé) :{' '}
              <button className="break-all underline" onClick={() => copy(url, 'Adresse')} data-testid="tg-pay-url">
                {url}
              </button>
            </li>
            <li>Méthode : POST ; Corps de requête : JSON</li>
            <li>
              Ajoute 2 champs Texte : <code>amount</code> → variable « Montant », <code>merchant</code> → « Commerçant » (ou « Marchand » selon ta version d'iOS)
            </li>
          </ul>
          <p>Chaque paiement est ajouté à ton budget du jour, avec une catégorie devinée d'après le commerçant. Garde cette adresse pour toi.</p>
          <span className="hidden" data-testid="tg-pay-key">
            {key}
          </span>
          <button className="btn-ghost text-xs" onClick={() => show(true)}>
            Changer la clé (à recoller ensuite dans le Raccourci)
          </button>
        </div>
      )}
      {err && <p className="text-sm text-red-600">{err}</p>}
    </div>
  );
}
