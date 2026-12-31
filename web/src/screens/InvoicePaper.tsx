import { useState, type FormEvent } from 'react';
import { day, decimal, errText, money, plural } from '../lib/format';
import { due } from '../lib/plans';
import type { Order, Seller } from '../lib/types';
import { BrandMark } from './BrandMark';

/**
 * The invoice itself: on the client's invoice page and in the owner's console. Until the money has
 * arrived it is a pro forma; the server gives the final one its number (docs/INVOICES.md).
 */
export function InvoicePaper({ o }: { o: Order }) {
  const s = o.seller ?? {};
  const b = o.buyer ?? {};
  const paid = o.status === 'paid';
  const final = paid && !!o.invoiceNumber;
  return (
    <article className="inv" aria-label={final ? `Invoice ${o.invoiceNumber}` : `Pro forma invoice ${o.number}`}>
      <header>
        <div>
          <p className="inv-s"><BrandMark /><b>{s.name}</b></p>
          {s.address ? <p className="pre">{s.address}</p> : null}
          <p>{[s.phone, s.email].filter(Boolean).join(' · ')}</p>
          <Numbers rccm={s.rccm} niu={s.niu} />
        </div>
        <div className="inv-n">
          <h1>{final ? 'Invoice' : 'Pro forma invoice'}</h1>
          <b>{final ? o.invoiceNumber : o.number}</b>
          <p>{final ? day(o.paidAt!) : day(o.createdAt)}</p>
          {final ? <p>{`Order ${o.number}`}</p> : null}
          <span className={`st ${paid ? 'st-active' : o.status === 'cancelled' ? 'st-ended' : ''}`}>{paid ? 'Paid' : o.status === 'cancelled' ? 'Cancelled' : o.clientReference ? 'Payment being checked' : 'To pay'}</span>
        </div>
      </header>
      <section>
        <h2>Client</h2>
        <p><b>{b.name}</b></p>
        {b.address ? <p className="pre">{b.address}</p> : null}
        {b.country ? <p>{b.country}</p> : null}
        <Numbers rccm={b.rccm} niu={b.niu} />
      </section>
      <table>
        <thead><tr><th scope="col">Description</th><th scope="col" className="num">{o.vatRate ? 'Price before VAT' : 'Price'}</th></tr></thead>
        <tbody><tr>
          <td><b>{`EA Meet, ${o.plan} plan`}</b><small>{plural(o.people, 'person', 'people')}, {plural(o.months, 'month')}{o.paidUntil ? `, until ${day(o.paidUntil)}` : ''}</small></td>
          <td className="num">{money(o.amount, o.currency)}</td>
        </tr></tbody>
        <tfoot>
          {o.vatRate ? <tr><th scope="row">{`VAT ${decimal(o.vatRate)}%`}</th><td className="num">{money(o.vat ?? 0, o.currency)}</td></tr> : null}
          <tr className="inv-t"><th scope="row">{paid ? 'Paid' : 'To pay'}</th><td className="num">{money(due(o), o.currency)}</td></tr>
        </tfoot>
      </table>
      {paid ? <p>{o.reference ? `Paid on ${day(o.paidAt!)}, reference ${o.reference}.` : `Paid on ${day(o.paidAt!)}.`}</p>
        : <p>This is not a final invoice. You get that one, with its own number, when your payment has arrived.</p>}
    </article>
  );
}

function Numbers({ rccm, niu }: { rccm?: string; niu?: string }) {
  return <>{rccm ? <p>{`Trade register (RCCM): ${rccm}`}</p> : null}{niu ? <p>{`Taxpayer number (NIU): ${niu}`}</p> : null}</>;
}

/** Where to send the money, from the seller's details, or the text the owner wrote. */
export function HowToPay({ o, seller, text }: { o: Order; seller?: Seller | null; text: string }) {
  const ways = seller ? [
    ...([['MTN Mobile Money', seller.mtn, seller.mtnName], ['Orange Money', seller.orange, seller.orangeName]] as const).filter((w) => w[1]),
    ...(seller.bank ? [['Bank transfer', seller.bank, undefined] as const] : []),
  ] : [];
  return (
    <>
      {ways.length ? <dl className="ways">{ways.map(([kind, where, name]) => <div key={kind}><dt>{kind}</dt><dd className="pre"><b>{where}</b>{name ? <small>{`in the name of ${name}`}</small> : null}</dd></div>)}</dl>
        : <p className="set-p pre">{text || 'We’ll contact you with how to pay.'}</p>}
      <p className="set-p">Pay {money(due(o), o.currency)} and write <b>{o.number}</b> as the reason.</p>
    </>
  );
}

/** "I have paid": the reference goes to the owner, who looks for the money before anything starts. */
export function ReportPayment({ o, onSend }: { o: Order; onSend(reference: string, paidFrom: string): Promise<void> }) {
  const [ref, setRef] = useState('');
  const [from, setFrom] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (o.clientReference) {
    return (
      <div className="checking" role="status">
        <b>We are checking your payment</b>
        <p>You told us the reference <b>{o.clientReference}</b>{o.clientSaidAt ? ` on ${day(o.clientSaidAt)}` : ''}. You get an email as soon as we have found the money, and your plan starts then. Nothing stops meanwhile.</p>
      </div>
    );
  }
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (ref.trim().length < 4) return setErr('Enter the reference from the message you got when you paid.');
    setBusy(true);
    setErr(null);
    try {
      await onSend(ref, from);
    } catch (x) {
      setErr(errText(x));
      setBusy(false);
    }
  };
  return (
    <form className="of" onSubmit={(e) => void submit(e)} noValidate aria-label="Tell us you have paid">
      <div className="of-r">
        <label>Payment reference<input value={ref} maxLength={60} autoComplete="off" autoCapitalize="characters" spellCheck={false} onChange={(e) => { setRef(e.target.value); setErr(null); }} /></label>
        <label>Paid from which number? (optional)<input value={from} maxLength={60} inputMode="tel" autoComplete="off" onChange={(e) => setFrom(e.target.value)} /></label>
      </div>
      <p className="hint">The reference is in the message from MTN, Orange or your bank.</p>
      {err ? <p className="form-err" role="alert">{err}</p> : null}
      <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Sending…' : 'I have paid'}</button>
    </form>
  );
}
