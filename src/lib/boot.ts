import { getMeta, quietly, setMeta } from '../db/db';
import { seedDefaults } from '../db/seed';
import { todayISO } from './dates';
import { checkReminders } from './notify';
import { watchPush } from './push';
import { runRollover } from './tasks';
import { startSync, stopSync, queueEverything, waitFirstSync, syncThen } from './sync/engine';
import { migrateJournal } from './lifeforms';
import { recolorBurgundy, repairData } from './repair';
import { dropMeditationHabit } from './bridge';
import { migrateLifeMap } from './lifemap';

export async function boot() {
  await seedDefaults();
  // Migrations et réparations : écritures « discrètes », pour ne jamais écraser une modification
  // plus récente faite sur un autre appareil (cet appareil n'a peut-être pas encore synchronisé).
  await quietly(async () => {
    await migrateJournal().catch((e) => console.error('Migration journal', e));
    await repairData().catch((e) => console.error('Réparation', e));
    await dropMeditationHabit().catch((e) => console.error('Habitudes', e));
    await migrateLifeMap().catch((e) => console.error('Nouvelle organisation', e));
    await recolorBurgundy().catch((e) => console.error('Couleurs Burgundy', e));
  });
  const synced = !!(await getMeta('firebaseConfig', null));
  // Avec la synchro : on récupère d'abord les changements des autres appareils (sinon une tâche
  // cochée sur l'iPhone pourrait être reportée ici). Sans synchro : report immédiat.
  if (!synced) await runRollover();
  // Demande au navigateur de ne jamais effacer les données (important sur iOS / Safari)
  // (sans attendre la réponse : l'app s'affiche tout de suite)
  try {
    navigator.storage?.persist?.().catch(() => {});
  } catch {}
  // Report automatique : à minuit si l'app est ouverte, et à chaque retour sur l'app
  let last = todayISO();
  const tick = () => {
    const t = todayISO();
    if (t !== last) {
      last = t;
      // App restée ouverte en arrière-plan (PWA iPhone/iPad) : on récupère d'abord ce que les autres appareils
      // ont coché la veille, sinon une tâche terminée ailleurs serait reportée ici (8 s au plus, hors ligne : aussitôt).
      syncThen(8000).then(() => runRollover(t));
    }
    checkReminders();
  };
  setInterval(tick, 60000);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && tick());
  setTimeout(() => checkReminders(), 3000);
  watchPush();
  initSync().catch(() => {});
  if (synced) waitFirstSync(8000).then(() => runRollover());
}

/** Démarre la synchronisation si Firebase est configuré et l'utilisatrice connectée. */
let unwatch: (() => void) | null = null;
export async function initSync(): Promise<void> {
  unwatch?.();
  unwatch = null;
  const cfg = await getMeta<Record<string, string> | null>('firebaseConfig', null);
  if (!cfg) return;
  const fb = await import('./sync/firebase');
  await fb.initFirebase(cfg as any);
  unwatch = fb.watchUser(async (u) => {
    if (u) {
      const known = await getMeta<string | null>('syncUid', null);
      if (known !== u.uid) {
        await queueEverything();
        await setMeta('syncUid', u.uid);
      }
      startSync(fb.firestoreAdapter(u));
    } else stopSync();
  });
}
