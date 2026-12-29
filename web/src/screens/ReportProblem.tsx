import { useState, type FormEvent } from 'react';
import { errText } from '../lib/format';
import { closeProblem, forgetBadCall, reportProblem, technicalDetails, useBadCall, useProblem, type ProblemStart } from '../lib/problems';
import type { ProblemReport, ProblemTopic } from '../lib/types';
import { Icon } from '../ui/Icon';
import { Modal } from './chat/Groups';

const TOPICS: [ProblemTopic, string][] = [
  ['call', 'A call doesn’t connect or drops'],
  ['sound', 'I can’t hear, or nobody hears me'],
  ['video', 'Camera or screen sharing'],
  ['messages', 'Messages'],
  ['files', 'Files'],
  ['alerts', 'Alerts and ringing'],
  ['other', 'Something else'],
];

/** The "Report a problem" window, opened with reportProblem() from anywhere on the page. */
export function ReportProblem({ send }: { send(r: ProblemReport): Promise<void> }) {
  const start = useProblem();
  return start ? <Report start={start} send={send} /> : null;
}

function Report({ start, send }: { start: ProblemStart; send(r: ProblemReport): Promise<void> }) {
  const [topic, setTopic] = useState<ProblemTopic | null>(start.topic ?? null);
  const [words, setWords] = useState('');
  const [withDetails, setWithDetails] = useState(true);
  const [details] = useState(() => technicalDetails(start.call));
  const [state, setState] = useState<'edit' | 'busy' | 'sent'>('edit');
  const [err, setErr] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!topic) return setErr('Choose what it is about.');
    if (words.trim().length < 3) return setErr('Write in a few words what happened.');
    setState('busy');
    setErr('');
    try {
      await send({ topic, words: words.trim(), details: withDetails ? details : '' });
      setState('sent');
    } catch (x) {
      setErr(errText(x));
      setState('edit');
    }
  };

  return (
    <Modal label="Report a problem" onClose={closeProblem} className="report">
      <div className="mh">
        <h3>Report a problem</h3>
        <button type="button" className="icon-btn" onClick={closeProblem} aria-label="Close"><Icon name="x" /></button>
      </div>
      {state === 'sent' ? (
        <>
          <div className="mb" role="status">
            <p><b>Thank you, your report was sent.</b></p>
            <p>The technical team has received it. If they need to know more, they will write to you by email.</p>
          </div>
          <div className="mf"><button type="button" className="btn btn-primary" onClick={closeProblem}>Close</button></div>
        </>
      ) : (
        <form onSubmit={(e) => void submit(e)} noValidate>
          <div className="mb">
            <fieldset className="report-t">
              <legend>What is it about?</legend>
              {TOPICS.map(([id, label]) => (
                <label key={id} className={topic === id ? 'on' : ''}>
                  <input type="radio" name="topic" className="sr-only" checked={topic === id} onChange={() => { setTopic(id); setErr(''); }} />{label}
                </label>
              ))}
            </fieldset>
            <label className="report-w">What happened?
              <textarea value={words} onChange={(e) => { setWords(e.target.value); setErr(''); }} rows={4} maxLength={2000} placeholder="For example: Paul couldn’t hear me, and after two minutes the call stopped." />
            </label>
            <label className="report-d"><input type="checkbox" checked={withDetails} onChange={(e) => setWithDetails(e.target.checked)} /><span>Send technical details too. They help to find the cause, and contain no messages or names.</span></label>
            {withDetails ? <details><summary>See what is sent</summary><pre>{details}</pre></details> : null}
            {err ? <p className="form-err" role="alert">{err}</p> : null}
          </div>
          <div className="mf">
            <button type="button" className="btn btn-ghost" onClick={closeProblem}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={state === 'busy'}>{state === 'busy' ? 'Sending…' : 'Send report'}</button>
          </div>
        </form>
      )}
    </Modal>
  );
}

/** After a call that went badly: one tap to say so. */
export function BadCall() {
  const bad = useBadCall();
  if (!bad) return null;
  return (
    <aside className="whats-new" aria-label="Your last call had problems">
      <h2 role="status"><Icon name="alert" size={18} />Your last call had problems</h2>
      <p>Tell the technical team what happened. The details of the connection are added by themselves.</p>
      <div className="whats-new-a">
        <button type="button" className="btn btn-ghost btn-sm" onClick={forgetBadCall}>Not now</button>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => { forgetBadCall(); reportProblem({ topic: 'call' }); }}>Report the problem</button>
      </div>
    </aside>
  );
}
