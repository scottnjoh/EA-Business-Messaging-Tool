import { Link } from 'react-router-dom';
import { useInstallOffer } from '../../lib/install';
import type { IconName } from '../../ui/iconPaths';
import { Icon } from '../../ui/Icon';
import { useAvailable } from '../GetApp';
import { PlanCards } from './Pricing';
import { SiteLayout, useSite, useTitle } from './SiteLayout';

const PRODUCTS: { icon: IconName; title: string; text: string }[] = [
  { icon: 'msg', title: 'Chat', text: 'Channels for topics, groups for teams, direct messages for the rest. Reply, react, edit and search.' },
  { icon: 'video', title: 'Calls', text: 'Audio and video calls with one person or a group. Notes written in a call stay with it afterwards.' },
  { icon: 'share', title: 'Screen sharing', text: 'Show your whole screen or a single window while you talk.' },
  { icon: 'cal', title: 'Meetings', text: 'Plan a meeting, invite the people who matter and join from the same place.' },
];

/** The public home page. */
export function Home() {
  useTitle('EA Meet: chat, calls and files for your company');
  const site = useSite();
  const info = site && site !== 'error' ? site : null;
  const trial = info?.trialDays ? `Free for ${info.trialDays} days. No card needed.` : null;
  return (
    <SiteLayout>
      <section className="hero">
        <div className="site-in">
          <div className="hero-t">
            <h1>Your whole company, in one conversation.</h1>
            <p>Chat, calls, screen sharing and files in one place, with a private workspace for your company.</p>
            <div className="hero-b">
              <Link to="/signup" className="btn btn-primary">Register your company</Link>
              <Link to="/pricing" className="btn btn-dark">See plans</Link>
            </div>
            {trial ? <small>{trial}</small> : null}
          </div>
          <img className="shot" src="./site/chat.jpg" width="1440" height="900" alt="EA Meet open on a team channel, with channels and people on the left and the conversation in the middle" />
        </div>
      </section>

      <Shortcuts />

      <section className="band" id="features">
        <div className="site-in">
          <h2>Everything a working day needs</h2>
          <div className="prods">
            {PRODUCTS.map((p) => (
              <article key={p.title}><Icon name={p.icon} size={26} /><h3>{p.title}</h3><p>{p.text}</p></article>
            ))}
          </div>
        </div>
      </section>

      <section className="band alt">
        <div className="site-in split">
          <img className="shot" loading="lazy" src="./site/files.jpg" width="1440" height="900" alt="The files page, listing documents and images shared by the team" />
          <div>
            <h2>Find the file, not the email it came with</h2>
            <p>Everything shared in a conversation is also kept in Files. Open images, PDF, Word and Excel documents without downloading them first.</p>
          </div>
        </div>
      </section>

      <section className="band">
        <div className="site-in split flip">
          <img className="shot" loading="lazy" src="./site/people.jpg" width="1440" height="900" alt="Workspace settings, where an admin adds colleagues by email and chooses who else is an admin" />
          <div>
            <h2>Your company stays in charge</h2>
            <ul className="ticks">
              <li><Icon name="check" size={17} />Your people, messages and files are visible only inside your own workspaces.</li>
              <li><Icon name="check" size={17} />Invite colleagues by email, or let everyone with your company email address join.</li>
              <li><Icon name="check" size={17} />Create a workspace for each team or subsidiary, and choose who runs it.</li>
              <li><Icon name="check" size={17} />Remove someone and their access ends straight away.</li>
            </ul>
          </div>
        </div>
      </section>

      <section className="band alt" id="start">
        <div className="site-in">
          <h2>Running in a few minutes</h2>
          <ol className="steps3">
            <li><h3>Register</h3><p>Confirm your work email, choose a password and name your company.</p></li>
            <li><h3>Bring your team</h3><p>Paste your colleagues’ email addresses. Each of them sets their own password.</p></li>
            <li><h3>Start talking</h3><p>Use EA Meet in the browser on any computer or phone.</p></li>
          </ol>
        </div>
      </section>

      <section className="band" id="plans">
        <div className="site-in">
          <h2>Plans for every size of company</h2>
          <PlanCards site={site} />
        </div>
      </section>

      <section className="band cta">
        <div className="site-in">
          <h2>Give your company a better place to talk.</h2>
          <Link to="/signup" className="btn btn-primary">Register your company</Link>
        </div>
      </section>
    </SiteLayout>
  );
}

/** The row of quick ways in, under the main picture. The app itself is downloaded after registering or signing in. */
function Shortcuts() {
  const offer = useInstallOffer();
  const canDownload = useAvailable(offer.desktopUrl) && !!offer.desktopUrl;
  return (
    <nav className="shortcuts site-in" aria-label="Shortcuts">
      <Link to="/signup"><Icon name="userplus" size={22} />Register your company</Link>
      <Link to="/login"><Icon name="user" size={22} />Sign in to your workspace</Link>
      <Link to="/pricing"><Icon name="grid" size={22} />Compare plans</Link>
      {canDownload ? <Link to="/login"><Icon name="download" size={22} />Sign in to get the {offer.platform === 'mac' ? 'Mac' : 'Windows'} app</Link> : null}
    </nav>
  );
}
