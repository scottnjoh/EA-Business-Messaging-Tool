// Posts messages written to be sent later, at their time, as the person who wrote them.

/** Sends what is due now. Returns how many were sent. */
export async function sendDue(db, log = () => {}) {
  let sent = 0;
  for (let i = 0; i < 200; i += 1) {
    let row = null;
    try {
      const done = await db.tx(async (c) => {
        // Taking the row out and posting it are one step, so it is never sent twice or lost.
        row = (await c.query(
          `delete from app.scheduled_messages where id = (
             select id from app.scheduled_messages where send_at <= now() and error is null order by send_at limit 1 for update skip locked)
           returning id, user_id, conversation_id, body`)).rows[0] ?? null;
        if (!row) return false;
        await c.query("select set_config('role', 'ea_user', true), set_config('app.user_id', $1, true)", [row.user_id]);
        await c.query('select public.post_message($1, $2)', [row.conversation_id, row.body]);
        return true;
      });
      if (!done) return sent;
      sent += 1;
    } catch (e) {
      if (!row) throw e;
      // For example: left the chat, only admins may post now, or the company is paused.
      const why = /paused|plan|admin/i.test(e.message) && !/policy/.test(e.message) ? e.message : 'You can’t post in this chat any more.';
      await db.q('update app.scheduled_messages set error = $2 where id = $1', [row.id, why.slice(0, 300)]);
      log(`later: a message could not be sent (${e.code ?? 'error'})`);
    }
  }
  return sent;
}
