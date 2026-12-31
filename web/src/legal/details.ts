/**
 * What only the owner knows, for the Terms and Privacy pages (docs/LEGAL.md).
 *
 * The pages stay hidden on the real website until every blank below is filled AND `approved`
 * is true. The preview always shows them, with each blank marked.
 * Never fill a blank with a guess: these are statements the company is bound by.
 */
export interface Words { en: string; fr: string }

export const BLANKS = {
  legalName: { en: 'registered company name', fr: 'raison sociale' },
  capital: { en: 'share capital', fr: 'capital social' },
  address: { en: 'street and P.O. box of the head office', fr: 'rue et boîte postale du siège social' },
  phone: { en: 'phone number', fr: 'numéro de téléphone' },
  rccm: { en: 'trade register (RCCM) number', fr: 'numéro RCCM' },
  taxId: { en: 'taxpayer number (NIU)', fr: 'numéro de contribuable (NIU)' },
  privacyPerson: { en: 'who answers privacy requests', fr: 'personne qui répond aux demandes' },
  serverPlace: { en: 'city and country of the server', fr: 'ville et pays du serveur' },
  authorisation: { en: 'authorisation number and date, or where the application stands', fr: 'numéro et date de l’autorisation, ou état de la demande' },
  taxes: { en: 'whether prices include taxes, and which', fr: 'prix toutes taxes comprises ou hors taxes, et lesquelles' },
  keepAfterEnd: { en: 'number of months', fr: 'nombre de mois' },
  court: { en: 'competent court', fr: 'tribunal compétent' },
  updated: { en: 'date', fr: 'date' },
} satisfies Record<string, Words>;

export type Blank = keyof typeof BLANKS;
export interface Details { approved: boolean; values: Partial<Record<Blank, string | Words>> }

export const DETAILS: Details = {
  /** Only true once a lawyer has checked both languages and the owner has agreed to them. */
  approved: false,
  /** The same in both languages, or { en: '…', fr: '…' }. */
  values: {},
};

const filled = (v: string | Words | undefined) => (typeof v === 'string' ? !!v.trim() : !!v?.en.trim() && !!v.fr.trim());
export const missing = (d: Details): Blank[] => (Object.keys(BLANKS) as Blank[]).filter((k) => !filled(d.values[k]));
export const isPublished = (d: Details): boolean => d.approved && !missing(d).length;

export function valueOf(d: Details, key: Blank, lang: 'en' | 'fr'): string | null {
  const v = d.values[key];
  return filled(v) ? (typeof v === 'string' ? v : v![lang]) : null;
}
