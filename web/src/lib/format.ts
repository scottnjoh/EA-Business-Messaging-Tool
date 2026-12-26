import { count, lang, said } from './i18n';

/** Money and dates as the website and billing pages show them. */
export function money(amount: number, currency: string): string {
  try {
    // Whole amounts without ".00"; some currencies (XAF) have no decimals at all. In Cameroon people write FCFA, not XAF.
    const s = new Intl.NumberFormat(lang, { style: 'currency', currency, currencyDisplay: 'code', ...(Number.isInteger(amount) ? { maximumFractionDigits: 0, minimumFractionDigits: 0 } : {}) }).format(amount);
    return currency === 'XAF' ? s.replace('XAF', 'FCFA') : s;
  } catch {
    return `${currency} ${amount}`;
  }
}
export const day = (iso: string) => new Date(iso).toLocaleDateString(lang === 'fr' ? 'fr' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
/** 19.25 in English, 19,25 in French. */
export const decimal = (n: number) => n.toLocaleString(lang);
export const plural = (n: number, one: string, many = `${one}s`) => count(n, one, many);
export const errText = (e: unknown, fallback = 'Something went wrong. Try again.') => (e instanceof Error && e.message ? said(e.message) : fallback);
