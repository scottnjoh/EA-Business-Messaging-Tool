// The console's Administrators page: which colleagues may open the console. The rules are in
// the database (server/db/migrations/0034_administrators.sql). Giving or taking access asks for
// the administrator's own password, and all administrators get an email about it.
import { HttpError, isUuid } from './http.mjs';

const WHY = {
  not_you: 'Only an administrator can do that.',
  own_two_step: 'Turn on two-step sign-in for your own account first: in EA Meet, open Settings, then Privacy and security.',
  not_colleague: 'Only a colleague in your own company can be an administrator. Invite them in EA Meet first.',
  already: 'This person is an administrator already.',
  not_joined: 'This person has not signed in to EA Meet yet. Ask them to open their invitation first.',
  yourself: 'You can’t take away your own access. Another administrator can.',
  gone: 'This person is not an administrator any more.',
};

export function administratorActions({ db, cfg, auth, mailTo }) {
  const emails = async () => (await db.q("select email from public.profiles where role = 'admin'")).rows.map((r) => r.email);
  const change = (fn, added) => async (user, b) => {
    if (!isUuid(b.userId)) throw new HttpError(400, 'Choose a person.');
    await auth.confirmPassword(user.id, b.password);
    const { r } = await db.one(`select app.${fn}($1, $2) as r`, [user.id, b.userId]);
    if (r !== 'ok') throw new HttpError(r === 'not_you' ? 403 : 409, WHY[r]);
    const [who, by] = await Promise.all([b.userId, user.id].map((id) => db.one('select full_name as name, email from public.profiles where id = $1', [id])));
    const to = new Set([...(await emails()), who.email]);
    // The new administrator gets their own email, which leads to the guided setup (password, then two-step sign-in).
    if (added) to.delete(who.email);
    await Promise.all([
      ...[...to].map((email) => mailTo(null, email, 'administrator', { person: who.name || who.email, email: who.email, by: by.name || by.email, added, link: cfg.consoleUrl || cfg.appUrl })),
      ...(added ? [mailTo(null, who.email, 'administratorWelcome', { by: by.name || by.email, link: cfg.consoleUrl ? `${cfg.consoleUrl}/#/setup` : cfg.appUrl })] : []),
    ]);
    return { ok: true };
  };
  return {
    async administrators(user) {
      const people = (await db.q(
        `select p.id, p.full_name as name, p.email, p.role = 'admin' as admin, t.user_id is not null as two_step, u.password_set or u.last_sign_in_at is not null as joined
         from public.profiles p join app.users u on u.id = p.id left join app.two_step t on t.user_id = p.id
         where p.role = 'admin' or app.in_company(app.house_company(), p.id) order by p.full_name, p.email`)).rows;
      const changes = (await db.q('select at, what, name, email, by_name from app.administrator_changes order by id desc limit 20')).rows;
      return { me: user.id, people, changes };
    },
    admin_add: change('add_administrator', true),
    admin_remove: change('remove_administrator', false),
  };
}
