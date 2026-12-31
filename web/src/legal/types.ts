/** A legal text. In the texts: **bold**, [[blank]] (details.ts), [[contact]], [[terms]] and [[privacy]]. */
export type Block = string | { list: string[] } | { steps: string[] } | { rows: [string, string][] } | { cards: { h: string; rows: [string, string][] }[] };
export interface LegalText { title: string; lead: string; sections: { h: string; body: Block[] }[] }
export interface LegalTexts { terms: LegalText; privacy: LegalText }
