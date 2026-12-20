// EA Meet "invite" Edge Function (Deno, runs on Supabase).
//
//   POST { email, workspaceId } -> { ok }   Emails an invite to join a workspace. Its admins only.
//   (People who already have an account are added in the app, without this function.)
//
// Inviting needs Supabase's secret key, which only exists here on the server and never
// in the browser. The caller's sign-in and admin role are checked first.
//
// Secrets to set (Supabase -> Edge Functions -> Secrets):
//   ALLOWED_ORIGINS (comma separated), INVITE_REDIRECT_URL (the web app address, e.g.
//   https://ea-meet.pages.dev/#/accept-invite)
// Turn "Enforce JWT verification" off for this function; it checks the caller itself.
import { createClient } from 'npm:@supabase/supabase-js@2';

const env = (k: string) => Deno.env.get(k) ?? '';
const SUPABASE_URL = env('SUPABASE_URL');
const firstKey = (json: string) => {
  try {
    return Object.values(JSON.parse(json) as Record<string, string>)[0] ?? '';
  } catch {
    return '';
  }
};
const SECRET_KEY = firstKey(env('SUPABASE_SECRET_KEYS')) || env('SUPABASE_SERVICE_ROLE_KEY');

function cors(origin: string | null) {
  const allowed = env('ALLOWED_ORIGINS').split(',').map((s) => s.trim()).filter(Boolean);
  return {
    'Access-Control-Allow-Origin': origin && allowed.includes(origin) ? origin : allowed[0] ?? '',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
}

Deno.serve(async (req) => {
  const headers = { ...cors(req.headers.get('origin')), 'content-type': 'application/json' };
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });
  if (req.method === 'OPTIONS') return new Response(null, { headers });
  if (req.method !== 'POST') return reply(405, { error: 'POST only' });

  const auth = req.headers.get('authorization') ?? '';
  const token = auth.replace(/^Bearer\s+/i, '').trim();
  if (!token) return reply(401, { error: 'Sign in first (no sign-in was sent).' });
  if (!SECRET_KEY) {
    console.error('invite: no secret key in this function environment');
    return reply(500, { error: 'The invite function is missing its server key.' });
  }
  // Check the caller's token with the server key (works with both the old and new key types).
  const admin = createClient(SUPABASE_URL, SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: who, error: whoError } = await admin.auth.getUser(token);
  if (whoError || !who.user) {
    console.error('invite: token rejected', whoError?.message);
    return reply(401, { error: `Sign in again, then try once more (${whoError?.message ?? 'no user'}).` });
  }

  let email = '';
  let workspaceId = '';
  try {
    const body = (await req.json()) as { email?: unknown; workspaceId?: unknown };
    email = String(body.email ?? '').trim().toLowerCase();
    workspaceId = String(body.workspaceId ?? '');
  } catch {
    return reply(400, { error: 'Bad request' });
  }
  if (!/^[0-9a-f-]{36}$/i.test(workspaceId)) return reply(400, { error: 'Bad workspace' });
  // Is the caller an admin of this workspace?
  const { data: role } = await admin.from('workspace_members').select('role')
    .eq('workspace_id', workspaceId).eq('user_id', who.user.id).maybeSingle<{ role: string }>();
  if (role?.role !== 'admin') return reply(403, { error: 'Only workspace admins can invite people' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 254) return reply(400, { error: 'Enter a valid email address' });

  const { data: invited, error } = await admin.auth.admin.inviteUserByEmail(email, { redirectTo: env('INVITE_REDIRECT_URL').split('#')[0] || undefined });
  // (Supabase adds the sign-in after a "#", so the link must not have one; the app then opens "Join your team".)
  if (error || !invited.user) {
    const already = /already/i.test(error?.message ?? '');
    if (!already) console.error('invite: send failed', error?.message);
    return reply(already ? 409 : 400, { error: already ? 'That person already has an account. Add them again in a minute.' : `Could not send the invite (${error?.message ?? 'unknown error'}).` });
  }
  // Their profile was made by the sign-up trigger; put them in the workspace.
  const { error: addError } = await admin.from('workspace_members').insert({ workspace_id: workspaceId, user_id: invited.user.id });
  if (addError) return reply(500, { error: 'The invite was sent, but adding them to the workspace failed. Add them again.' });
  return reply(200, { ok: true });
});
