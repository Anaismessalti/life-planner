import { BookHeart, CalendarDays, NotebookTabs, Plus, Settings as Cog, Sun, type LucideIcon } from 'lucide-react';
import { Suspense, lazy, useEffect, useSyncExternalStore, type ComponentType } from 'react';
import { QuickAdd } from './components/QuickAdd';
import { TaskEditor } from './components/TaskEditor';
import { StayEditor } from './components/StayEditor';
import { ErrorBoundary, Toasts } from './components/ui';
import { syncStore } from './lib/sync/engine';
import { navigate, openEditor, useEditor, useRoute, type Route } from './lib/ui-store';
import { TodayPage } from './pages/Today';
import { JournalPage } from './pages/Journal';

/**
 * Les rubriques se chargent à la demande : l'app s'ouvre plus vite. Tout reste disponible hors ligne (préchargé par l'app).
 * Si un morceau a changé avec une mise à jour, on recharge une fois au lieu d'afficher une erreur.
 */
function lazyNamed<M, K extends keyof M>(load: () => Promise<M>, name: K) {
  return lazy(async () => {
    try {
      const m = await load();
      sessionStorage.removeItem('lp-chunk-reload');
      return { default: m[name] as unknown as ComponentType<any> };
    } catch (e) {
      if (!sessionStorage.getItem('lp-chunk-reload')) {
        sessionStorage.setItem('lp-chunk-reload', '1');
        location.reload();
        await new Promise(() => {});
      }
      throw e;
    }
  });
}
const budget = () => import('./pages/Budget');
const notes = () => import('./pages/Notes');
const projects = () => import('./pages/Projects');
const CalendarPage = lazyNamed(() => import('./pages/Calendar'), 'CalendarPage');
const SettingsPage = lazyNamed(() => import('./pages/Settings'), 'SettingsPage');
const BudgetPage = lazyNamed(budget, 'BudgetPage');
const ExpenseEditor = lazyNamed(budget, 'ExpenseEditor');
const FixedEditor = lazyNamed(budget, 'FixedEditor');
const IncomeEditor = lazyNamed(budget, 'IncomeEditor');
const NotesPage = lazyNamed(notes, 'NotesPage');
const NoteEditor = lazyNamed(notes, 'NoteEditor');
const ProjectsPage = lazyNamed(projects, 'ProjectsPage');
const ProjectEditor = lazyNamed(projects, 'ProjectEditor');

/** Quatre rubriques (29/11/2026). Projets vit dans l'Agenda, Budget dans le Carnet, Paramètres derrière l'engrenage. */
const NAV: { route: Route; label: string; icon: LucideIcon; also?: Route[] }[] = [
  { route: 'today', label: "Aujourd'hui", icon: Sun },
  {
    route: 'calendar',
    label: 'Agenda',
    icon: CalendarDays,
    also: ['projects'],
  },
  { route: 'journal', label: 'Journal', icon: BookHeart },
  { route: 'notes', label: 'Carnet', icon: NotebookTabs, also: ['budget'] },
];
const isActive = (n: (typeof NAV)[number], r: Route) => n.route === r || !!n.also?.includes(r);

function Editors() {
  const e = useEditor();
  if (!e) return null;
  switch (e.type) {
    case 'quick':
      return <QuickAdd />;
    case 'stay':
      return <StayEditor start={e.start} />;
    case 'task':
      return <TaskEditor key={e.task?.id || 'new'} task={e.task} defaults={e.defaults} />;
    case 'project':
      return <ProjectEditor key={e.id || 'new'} id={e.id} defaults={e.defaults} />;
    case 'expense':
      return <ExpenseEditor key={e.id || 'new'} id={e.id} defaults={e.defaults} />;
    case 'income':
      return <IncomeEditor key={e.id || 'new'} id={e.id} />;
    case 'fixed':
      return <FixedEditor key={e.id || 'new'} id={e.id} />;
    case 'note':
      return <NoteEditor key={e.id || 'new'} id={e.id} link={e.link} />;
  }
}

function SyncDot() {
  const s = useSyncExternalStore(syncStore.subscribe, syncStore.get);
  if (s.status === 'off') return null;
  const c = s.status === 'idle' ? 'bg-[#8E6BB0]' : s.status === 'error' ? 'bg-red-500' : 'bg-amber-400';
  return <span className={`h-2 w-2 rounded-full ${c}`} title={`Synchronisation : ${s.status}`} />;
}

export function App() {
  const { route, param } = useRoute();
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [route, param]);
  // Raccourci clavier sur Mac : « N » pour ajouter
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.metaKey || e.ctrlKey) return;
      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        openEditor({ type: 'quick' });
      }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);

  const Page = {
    today: TodayPage,
    calendar: CalendarPage,
    projects: ProjectsPage,
    budget: BudgetPage,
    notes: NotesPage,
    journal: JournalPage,
    settings: SettingsPage,
  }[route];

  return (
    <div className="bg-app min-h-full">
      {/* Barre latérale : iPad et Mac */}
      <aside className="pt-safe fixed inset-y-0 left-0 z-30 hidden w-60 flex-col velvet px-4 pb-6 md:flex lg:w-64">
        <div className="flex items-center gap-2.5 px-2 pb-6 pt-6">
          <img src="icons/icon-192.png" alt="" className="h-9 w-9 rounded-xl shadow-soft" />
          <div className="font-serif text-2xl text-onbar">Plan &amp; Bloom</div>
          <span className="ml-auto">
            <SyncDot />
          </span>
        </div>
        <button className="btn mb-5 w-full bg-onbar text-bar" onClick={() => openEditor({ type: 'quick' })} data-testid="fab-desktop">
          <Plus size={18} /> Ajouter
        </button>
        <nav className="space-y-1">
          {[...NAV, { route: 'settings' as Route, label: 'Paramètres', icon: Cog }].map((n) => (
            <button
              key={n.route}
              onClick={() => navigate(n.route)}
              className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${isActive(n, route) ? 'bg-onbar/15 text-onbar ring-1 ring-onbar/25' : 'text-onbarsoft hover:bg-onbar/10'}`}
              aria-current={isActive(n, route) ? 'page' : undefined}
              data-testid={`tab-${n.route}`}
            >
              <n.icon size={18} strokeWidth={1.75} /> {n.label}
            </button>
          ))}
        </nav>
        <div className="mt-auto hidden px-2 text-xs text-onbarsoft [@media(hover:hover)_and_(pointer:fine)]:block">Astuce : touche « N » pour ajouter</div>
      </aside>

      <main className="pt-safe mx-auto max-w-6xl px-4 pb-32 pt-6 md:pb-12 md:pl-[17rem] md:pr-8 lg:pl-[18.5rem]">
        <div className="pt-2 md:pt-6">
          <ErrorBoundary resetKey={route}>
            <Suspense fallback={<div className="min-h-[60vh]" />}>
              <Page />
            </Suspense>
          </ErrorBoundary>
        </div>
      </main>

      {/* Barre inférieure : iPhone (3 rubriques, le bouton +, 3 rubriques : parfaitement centré) */}
      <nav className="velvet pb-safe fixed inset-x-0 bottom-0 z-30 shadow-[0_-8px_24px_-12px_rgb(var(--c-shadow)/0.45)] md:hidden">
        <div className="mx-auto grid max-w-md grid-cols-5 items-stretch">
          {NAV.slice(0, 2).map((n) => (
            <TabButton key={n.route} {...n} active={isActive(n, route)} />
          ))}
          <div className="flex justify-center">
            <button
              onClick={() => openEditor({ type: 'quick' })}
              className="-mt-5 flex h-14 w-14 items-center justify-center rounded-full bg-onbar text-bar shadow-lift ring-4 ring-bar transition active:scale-90"
              aria-label="Ajouter"
              data-testid="fab"
            >
              <Plus size={28} />
            </button>
          </div>
          {NAV.slice(2, 4).map((n) => (
            <TabButton key={n.route} {...n} active={isActive(n, route)} />
          ))}
        </div>
      </nav>

      <ErrorBoundary resetKey={JSON.stringify(useEditor())}>
        <Suspense fallback={null}>
          <Editors />
        </Suspense>
      </ErrorBoundary>
      <Toasts />
    </div>
  );
}

function TabButton({ route, label, icon: I, active }: { route: Route; label: string; icon: LucideIcon; active: boolean }) {
  return (
    <button
      onClick={() => navigate(route)}
      className={`flex min-w-0 flex-col items-center gap-0.5 pb-1.5 pt-2 text-[11px] font-medium tracking-tight ${active ? 'text-onbar' : 'text-onbarsoft'}`}
      aria-current={active ? 'page' : undefined}
      data-testid={`tab-${route}`}
    >
      <I size={22} strokeWidth={active ? 2.2 : 1.6} />
      <span className={`max-w-full truncate ${active ? 'border-b border-onbar/70' : 'border-b border-transparent'}`}>{label}</span>
    </button>
  );
}
