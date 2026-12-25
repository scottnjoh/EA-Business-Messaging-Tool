/** Money and dates as the website and billing pages show them. */
export function money(amount: number, currency: string): string {
  try {
    // Whole amounts without ".00"; some currencies (XAF) have no decimals at all.
    return new Intl.NumberFormat('en', { style: 'currency', currency, currencyDisplay: 'code', ...(Number.isInteger(amount) ? { maximumFractionDigits: 0, minimumFractionDigits: 0 } : {}) }).format(amount);
  } catch {
    return `${currency} ${amount}`;
  }
}
export const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const errText = (e: unknown, fallback = 'Something went wrong. Try again.') => (e instanceof Error && e.message ? e.message : fallback);
