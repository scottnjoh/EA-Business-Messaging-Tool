import { fits, fitPlan, planFiles, planPeople, planPrice, planServer } from '../lib/plans';
import type { Plan } from '../lib/types';

/** Which size goes with this many people: the one that was picked if they fit in it, else the smallest that does. */
export const sizeFor = (plans: Plan[], people: number, picked: string): Plan | undefined => {
  const p = plans.find((x) => x.id === picked);
  return p && fits(p, people) ? p : fitPlan(plans, people);
};

/** Plans to choose from, with the price for this many people. One that is too small can't be picked. */
export function SizePicker({ plans, people, value, currency, name, yearly, unlimited, onPick }: { yearly?: boolean; unlimited?: boolean; plans: Plan[]; people: number; value: string; currency: string; name: string; onPick(id: string): void }) {
  return (
    <fieldset className="su-plans sizes">
      <legend>Plan</legend>
      {plans.map((p) => {
        const ok = fits(p, people);
        return (
          <label key={p.id} className={`set-choice ${value === p.id ? 'on' : ''} ${ok ? '' : 'off'}`}>
            <input type="radio" name={name} className="sr-only" disabled={!ok} checked={value === p.id} onChange={() => onPick(p.id)} />
            <span className="rdot" aria-hidden="true" />
            <span><b>{p.name}</b><small>{ok ? `${planServer(p)}. ${planPeople(p)}, ${planFiles(p, unlimited)}` : `Too small for ${people} people`}</small></span>
            <span className="size-p">{ok ? planPrice(p, currency, people, yearly) : null}</span>
          </label>
        );
      })}
    </fieldset>
  );
}
