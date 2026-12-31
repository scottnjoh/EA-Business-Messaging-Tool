import { Icon } from './Icon';

/** How many people to pay for: starts at the fewest that are paid for, and goes up or down one at a time or by typing. */
export function PeopleStepper({ id, value, min, max = 100_000, onChange }: { id: string; value: string; min: number; max?: number; onChange(v: string): void }) {
  const n = Number(value) || 0;
  const to = (x: number) => onChange(String(Math.min(max, Math.max(min, x))));
  return (
    <div className="stepper">
      <button type="button" aria-label="One person fewer" disabled={n <= min} onClick={() => to(n - 1)}><Icon name="minus" size={18} /></button>
      <input id={id} inputMode="numeric" autoComplete="off" value={value} onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 5))} onBlur={() => { if (n < min) to(min); }} />
      <button type="button" aria-label="One person more" disabled={n >= max} onClick={() => to(n + 1)}><Icon name="plus" size={18} /></button>
    </div>
  );
}
