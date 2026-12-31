import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { backend } from '../lib/backend';
import { errText } from '../lib/format';
import type { CompanyOverview, Order } from '../lib/types';
import { Icon } from '../ui/Icon';
import { ManageLayout, Panel } from './Company';
import { HowToPay, InvoicePaper, ReportPayment } from './InvoicePaper';

/** One invoice, opened from the email or from Company and billing: see it, pay it, say so, print it. */
export function InvoicePage() {
  const { id } = useParams();
  const { workspaces } = useAuth();
  const [found, setFound] = useState<{ ws: string; c: CompanyOverview; o: Order } | null | undefined>(undefined);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    if (!workspaces) return;
    try {
      // Someone can be an admin in more than one company: the order says which one.
      for (const w of workspaces.filter((x) => x.myRole === 'admin')) {
        const c = await backend.companies.overview(w.id);
        const o = c.orders.find((x) => x.id === id);
        if (o) return setFound({ ws: w.id, c, o });
      }
      setFound(null);
    } catch (e) {
      setErr(errText(e));
    }
  }, [workspaces, id]);
  useEffect(() => { void load(); }, [load]);

  if (!found) {
    return (
      <ManageLayout title="Invoice">
        {err ? <p className="form-err" role="alert">{err}</p> : found === undefined ? <p role="status">Loading…</p>
          : <Panel title="We can’t show this invoice"><p className="set-p">Only the admins of the company it is for can open it. Sign in with the address that got the email.</p></Panel>}
      </ManageLayout>
    );
  }
  const { ws, c, o } = found;
  return (
    <ManageLayout title={o.invoiceNumber ? `Invoice ${o.invoiceNumber}` : `Pro forma invoice ${o.number}`} sub={c.name}>
      <div className="inv-g">
        <InvoicePaper o={o} />
        <aside>
          {o.status === 'open' ? (
            <>
              <Panel title="1. Pay"><HowToPay o={o} seller={o.seller} text={c.paymentInstructions} /></Panel>
              <Panel title="2. Tell us the reference"><ReportPayment key={o.clientReference} o={o} onSend={async (ref, from) => { await backend.companies.reportPayment(ws, o.id, ref, from); await load(); }} /></Panel>
              <Panel title="3. Your plan starts"><p className="set-p">We look for the payment, start your plan and email you the final invoice.</p></Panel>
            </>
          ) : null}
          <button type="button" className="btn btn-ghost" onClick={() => window.print()}><Icon name="download" size={16} />Print or save as PDF</button>
          <Link to="/company" className="btn btn-ghost">Company and billing</Link>
        </aside>
      </div>
    </ManageLayout>
  );
}
