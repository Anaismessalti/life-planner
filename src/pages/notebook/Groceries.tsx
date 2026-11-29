// Liste de courses : on coche ce qu'il faut acheter, puis on barre en magasin. Rien d'autre à gérer.
import { useLiveQuery } from 'dexie-react-hooks';
import { Check, Plus, ShoppingBasket, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { create, db, update } from '../../db/db';
import type { Grocery } from '../../db/types';
import { GROCERY_AISLES } from '../../db/seed';
import { toast } from '../../components/ui';

export function useGroceries(): Grocery[] {
  const r = useLiveQuery(() => db.groceries.toArray(), []);
  return useMemo(() => (r || []).filter((g) => !g.deleted), [r]);
}

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

export function Groceries() {
  const all = useGroceries();
  const [adding, setAdding] = useState('');
  const [aisle, setAisle] = useState('Autre');
  const [edit, setEdit] = useState(false);
  const sorted = useMemo(() => [...all].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name)), [all]);
  const list = sorted.filter((g) => g.need);
  const inCart = list.filter((g) => g.inCart).length;
  const aisles = [...GROCERY_AISLES, ...new Set(sorted.map((g) => g.aisle).filter((a) => !GROCERY_AISLES.includes(a)))];

  const toggleNeed = (g: Grocery) => update<Grocery>('groceries', g.id, g.need ? { need: false, inCart: undefined } : { need: true });
  const toggleCart = (g: Grocery) => update<Grocery>('groceries', g.id, { inCart: g.inCart ? undefined : true });
  const finish = async () => {
    const bought = list.filter((g) => g.inCart);
    for (const g of bought) await update<Grocery>('groceries', g.id, { need: false, inCart: undefined });
    toast(`${bought.length} article${bought.length > 1 ? 's' : ''} acheté${bought.length > 1 ? 's' : ''}`, {
      label: 'Annuler',
      run: async () => {
        for (const g of bought) await update<Grocery>('groceries', g.id, { need: true, inCart: true });
      },
    });
  };
  const add = async () => {
    const name = adding.trim();
    if (!name) return;
    const dup = all.find((g) => norm(g.name) === norm(name));
    if (dup) {
      if (!dup.need) await update<Grocery>('groceries', dup.id, { need: true });
      toast(`« ${dup.name} » est dans ta liste`);
    } else {
      await create<Grocery>('groceries', { name: name[0].toUpperCase() + name.slice(1), aisle, need: true, order: Math.max(0, ...all.map((g) => g.order)) + 1 } as any);
    }
    setAdding('');
  };
  const remove = async (g: Grocery) => {
    await update<Grocery>('groceries', g.id, { deleted: true });
    toast(`« ${g.name} » retiré`, { label: 'Annuler', run: () => update<Grocery>('groceries', g.id, { deleted: undefined }) });
  };

  return (
    <div className="space-y-6" data-testid="groceries">
      <section className="card space-y-3 p-4">
        <div className="flex items-baseline justify-between gap-2">
          <div className="label">À acheter {list.length > 0 && <span className="normal-case tracking-normal text-rasp">· {list.length}</span>}</div>
          {inCart > 0 && (
            <button className="btn-primary px-3 py-1.5 text-xs" onClick={finish} data-testid="groceries-finish">
              <Check size={14} /> Courses faites
            </button>
          )}
        </div>
        {!list.length ? (
          <p className="text-sm text-soft">
            <ShoppingBasket size={15} className="mr-1 inline" /> Touche ce qu'il te faut ci-dessous, ça arrive ici.
          </p>
        ) : (
          <ul className="space-y-1" data-testid="groceries-list">
            {list.map((g) => (
              <li key={g.id}>
                <button className="flex w-full items-center gap-3 rounded-xl px-1 py-1.5 text-left" onClick={() => toggleCart(g)} aria-pressed={!!g.inCart} data-testid="grocery-row">
                  <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 ${g.inCart ? 'border-plum bg-plum text-white' : 'border-mauve'}`}>{g.inCart && <Check size={14} />}</span>
                  <span className={`text-[15px] ${g.inCart ? 'text-soft line-through' : ''}`}>{g.name}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <form
          className="flex gap-2 pt-1"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <input className="input" placeholder="Ajouter un article…" value={adding} onChange={(e) => setAdding(e.target.value)} aria-label="Nouvel article" data-testid="grocery-new" />
          <button type="submit" className="btn-soft shrink-0 px-3" aria-label="Ajouter" data-testid="grocery-add">
            <Plus size={18} />
          </button>
        </form>
        {adding.trim() && (
          <select className="input py-2 text-sm" value={aisle} onChange={(e) => setAisle(e.target.value)} aria-label="Rayon">
            {aisles.map((a) => (
              <option key={a}>{a}</option>
            ))}
          </select>
        )}
      </section>

      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <div className="label">Mes habituels</div>
          <button className="text-xs text-rasp" onClick={() => setEdit(!edit)} data-testid="groceries-edit">
            {edit ? 'Terminé' : 'Modifier'}
          </button>
        </div>
        {aisles.map((a) => {
          const items = sorted.filter((g) => g.aisle === a);
          if (!items.length) return null;
          return (
            <div key={a} className="space-y-2">
              <div className="text-xs font-medium text-soft">{a}</div>
              <div className="flex flex-wrap gap-1.5">
                {items.map((g) =>
                  edit ? (
                    <button key={g.id} className="chip border-dashed" onClick={() => remove(g)} aria-label={`Retirer ${g.name}`}>
                      {g.name} <X size={13} />
                    </button>
                  ) : (
                    <button key={g.id} className={`chip ${g.need ? 'chip-on' : ''}`} onClick={() => toggleNeed(g)} aria-pressed={g.need} data-testid={`grocery-${g.id}`}>
                      {g.need && <Check size={13} />} {g.name}
                    </button>
                  ),
                )}
              </div>
            </div>
          );
        })}
      </section>
    </div>
  );
}
