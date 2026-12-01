// Liste de courses, la liste d'abord : on ajoute (le champ propose tes habituels), on barre en magasin,
// puis « Courses faites » note la dépense et l'activité du journal en une fois (jamais en double).
import { useLiveQuery } from 'dexie-react-hooks';
import { Check, Plus, ShoppingBasket, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { create, db, update } from '../../db/db';
import type { Grocery } from '../../db/types';
import { GROCERY_AISLES } from '../../db/seed';
import { todayISO } from '../../lib/dates';
import { parseAmount } from '../../lib/finance';
import { journalExpenseId, setJournalExpense } from '../../lib/lifeforms';
import { saveLog } from '../Journal';
import { Sheet, toast } from '../../components/ui';

export function useGroceries(): Grocery[] {
  const r = useLiveQuery(() => db.groceries.toArray(), []);
  return useMemo(() => (r || []).filter((g) => !g.deleted), [r]);
}

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const aisleRank = (a: string) => {
  const i = GROCERY_AISLES.indexOf(a);
  return i === -1 ? GROCERY_AISLES.length : i;
};

/** Les habituels qui correspondent à ce qu'on tape (début de mot d'abord). */
export function suggest(all: Grocery[], q: string, n = 6): Grocery[] {
  const k = norm(q);
  if (!k) return [];
  const starts = all.filter((g) => !g.need && norm(g.name).split(/\s+/).some((w) => w.startsWith(k)));
  const inside = all.filter((g) => !g.need && !starts.includes(g) && norm(g.name).includes(k));
  return [...starts, ...inside].slice(0, n);
}

export function Groceries() {
  const all = useGroceries();
  const [text, setText] = useState('');
  const [catalog, setCatalog] = useState(false);
  const [amount, setAmount] = useState('');
  const sorted = useMemo(() => [...all].sort((a, b) => aisleRank(a.aisle) - aisleRank(b.aisle) || a.order - b.order), [all]);
  const list = sorted.filter((g) => g.need);
  const inCart = list.filter((g) => g.inCart);
  const sugg = suggest(sorted, text);
  const aisles = [...new Set(list.map((g) => g.aisle))];

  const need = (g: Grocery) => update<Grocery>('groceries', g.id, { need: true, inCart: undefined });
  const add = async () => {
    const name = text.trim();
    if (!name) return;
    const dup = all.find((g) => norm(g.name) === norm(name));
    if (dup) {
      if (!dup.need) await need(dup);
      else toast(`« ${dup.name} » est déjà dans ta liste`);
    } else {
      await create<Grocery>('groceries', { name: name[0].toUpperCase() + name.slice(1), aisle: 'Autre', need: true, order: Math.max(0, ...all.map((g) => g.order)) + 1 } as any);
    }
    setText('');
  };
  const finish = async () => {
    const bought = inCart.length ? inCart : list;
    const date = todayISO();
    for (const g of bought) await update<Grocery>('groceries', g.id, { need: false, inCart: undefined });
    // Une seule trace : l'activité « Courses » du journal, et sa dépense si un montant est donné.
    const tracker = await db.trackers.get('tr-courses');
    const value = parseAmount(amount);
    if (tracker && !tracker.deleted) {
      await saveLog(date, (cur) => (cur.items.some((i) => i.trackerId === 'tr-courses') ? {} : { items: [...cur.items, { trackerId: 'tr-courses' }] }));
      // Deuxième passage en caisse le même jour : les montants s'additionnent (avant, le second remplaçait le premier).
      if (value && value > 0) {
        const prev = await db.expenses.get(journalExpenseId(date, 'tr-courses'));
        const base = prev && !prev.deleted ? prev.amount : 0;
        await setJournalExpense(date, tracker, Math.round((base + value) * 100) / 100, { trackerId: 'tr-courses' }, await db.contacts.toArray());
      }
    }
    setAmount('');
    const noted = !!value && !!tracker && !tracker.deleted;
    toast(`Courses faites${noted ? ` · ${value!.toLocaleString('fr-FR')} € notés au budget` : ''}`, {
      label: 'Annuler',
      run: async () => {
        for (const g of bought) await update<Grocery>('groceries', g.id, { need: true, inCart: g.inCart });
      },
    });
  };

  return (
    <div className="space-y-5" data-testid="groceries">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <div className="flex gap-2">
          <input className="input" placeholder="Ajouter : lait, poulet…" value={text} onChange={(e) => setText(e.target.value)} aria-label="Ajouter un article" data-testid="grocery-new" autoComplete="off" />
          <button type="submit" className="btn-primary shrink-0 px-3" aria-label="Ajouter" data-testid="grocery-add">
            <Plus size={18} />
          </button>
        </div>
        {sugg.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5" data-testid="grocery-suggest">
            {sugg.map((g) => (
              <button
                type="button"
                key={g.id}
                className="chip"
                onClick={async () => {
                  await need(g);
                  setText('');
                }}
                data-testid={`suggest-${g.id}`}
              >
                <Plus size={13} /> {g.name}
              </button>
            ))}
          </div>
        )}
      </form>

      {!list.length ? (
        <div className="card space-y-3 p-5 text-center">
          <ShoppingBasket size={26} className="mx-auto text-plum" />
          <p className="font-serif text-lg italic text-plum">Ta liste est vide.</p>
          <p className="text-sm text-soft">Écris ce qu'il te faut, ou pioche dans tes habituels.</p>
          <button className="btn-soft mx-auto" onClick={() => setCatalog(true)} data-testid="groceries-catalog">
            Mes habituels
          </button>
        </div>
      ) : (
        <>
          <div className="space-y-4" data-testid="groceries-list">
            {aisles.map((a) => (
              <section key={a} className="space-y-1">
                <div className="label">{a}</div>
                <ul className="divide-y divide-line rounded-2xl border border-line bg-card">
                  {list
                    .filter((g) => g.aisle === a)
                    .map((g) => (
                      <li key={g.id} className="flex items-center">
                        <button
                          className="flex min-w-0 flex-1 items-center gap-3 px-3.5 py-3 text-left"
                          onClick={() => update<Grocery>('groceries', g.id, { inCart: g.inCart ? undefined : true })}
                          aria-pressed={!!g.inCart}
                          data-testid="grocery-row"
                        >
                          <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 ${g.inCart ? 'border-sage bg-sage text-white' : 'border-line'}`}>{g.inCart && <Check size={14} />}</span>
                          <span className={`truncate text-[16px] ${g.inCart ? 'text-soft line-through' : ''}`}>{g.name}</span>
                        </button>
                        <button className="icon-btn mr-1 h-9 w-9 text-soft" onClick={() => update<Grocery>('groceries', g.id, { need: false, inCart: undefined })} aria-label={`Retirer ${g.name} de la liste`}>
                          <X size={16} />
                        </button>
                      </li>
                    ))}
                </ul>
              </section>
            ))}
          </div>

          <div className="card-hero space-y-3 p-4" data-testid="groceries-done-box">
            <div className="text-sm">{inCart.length ? `${inCart.length} sur ${list.length} dans le panier` : 'En magasin, touche un article pour le barrer.'}</div>
            <div className="flex gap-2">
              <input
                className="input min-w-0 flex-1 !border-transparent !bg-white !text-[#443025]"
                inputMode="decimal"
                placeholder="Montant (facultatif)"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                aria-label="Montant des courses"
                data-testid="groceries-amount"
              />
              <button className="btn-primary shrink-0" onClick={finish} data-testid="groceries-finish">
                <Check size={16} /> Courses faites
              </button>
            </div>
          </div>

          <button className="btn-ghost mx-auto flex" onClick={() => setCatalog(true)} data-testid="groceries-catalog">
            Mes habituels
          </button>
        </>
      )}

      {catalog && <Catalog all={sorted} onClose={() => setCatalog(false)} />}
    </div>
  );
}

/** Les habituels, à part : on pioche, on retire ce qu'on n'achète jamais. */
function Catalog({ all, onClose }: { all: Grocery[]; onClose: () => void }) {
  const [edit, setEdit] = useState(false);
  const aisles = [...new Set(all.map((g) => g.aisle))];
  const remove = async (g: Grocery) => {
    await update<Grocery>('groceries', g.id, { deleted: true });
    toast(`« ${g.name} » retiré des habituels`, { label: 'Annuler', run: () => update<Grocery>('groceries', g.id, { deleted: undefined }) });
  };
  return (
    <Sheet
      open
      onClose={onClose}
      title="Mes habituels"
      footer={
        <div className="flex gap-2">
          <button className="btn-ghost" onClick={() => setEdit(!edit)} data-testid="groceries-edit">
            {edit ? 'Terminé' : 'Modifier'}
          </button>
          <button className="btn-primary ml-auto px-6" onClick={onClose} data-testid="catalog-close">
            Voir ma liste
          </button>
        </div>
      }
    >
      <div className="space-y-4" data-testid="grocery-catalog">
        <p className="text-sm text-soft">{edit ? 'Touche un article pour le retirer de tes habituels.' : 'Touche ce qu’il te faut : il passe dans ta liste.'}</p>
        {aisles.map((a) => (
          <div key={a} className="space-y-2">
            <div className="label">{a}</div>
            <div className="flex flex-wrap gap-1.5">
              {all
                .filter((g) => g.aisle === a)
                .map((g) =>
                  edit ? (
                    <button key={g.id} className="chip border-dashed" onClick={() => remove(g)} aria-label={`Retirer ${g.name}`}>
                      {g.name} <X size={13} />
                    </button>
                  ) : (
                    <button
                      key={g.id}
                      className={`chip ${g.need ? 'chip-on' : ''}`}
                      onClick={() => update<Grocery>('groceries', g.id, g.need ? { need: false, inCart: undefined } : { need: true })}
                      aria-pressed={g.need}
                      data-testid={`grocery-${g.id}`}
                    >
                      {g.need && <Check size={13} />} {g.name}
                    </button>
                  ),
                )}
            </div>
          </div>
        ))}
      </div>
    </Sheet>
  );
}
