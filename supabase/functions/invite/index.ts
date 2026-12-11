// Parley "invite" Edge Function (Deno, runs on Supabase).
//
//   POST { email } -> { ok }   Emails an invite to join the workspace. Workspace admins only.
//
// Inviting needs Supabase's secret key, which only exists here on the server and never
// in the browser. Whether the caller is an admin is read *as the caller* first.
//
// Secrets to set (Supabase -> Edge Functions -> Secrets):
//   ALLOWED_ORIGINS (comma separated), INVITE_REDIRECT_URL (the web app address, e.g.
//   https://parley.pages.dev/#/accept-invite)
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
const PUBLIC_KEY = firstKey(env('SUPABASE_PUBLISHABLE_KEYS')) || env('SUPABASE_ANON_KEY');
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
  if (!auth.startsWith('Bearer ')) return reply(401, { error: 'Sign in first' });
  const asCaller = createClient(SUPABASE_URL, PUBLIC_KEY, { global: { headers: { authorization: auth } }, auth: { persistSession: false } });
  const { data: who } = await asCaller.auth.getUser();
  if (!who.user) return reply(401, { error: 'Sign in first' });
  const { data: isAdmin } = await asCaller.rpc('is_workspace_admin');
  if (isAdmin !== true) return reply(403, { error: 'Only workspace admins can invite people' });

  let email = '';
  try {
    email = String(((await req.json()) as { email?: unknown }).email ?? '').trim().toLowerCase();
  } catch {
    return reply(400, { error: 'Bad request' });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 254) return reply(400, { error: 'Enter a valid email address' });

  const admin = createClient(SUPABASE_URL, SECRET_KEY, { auth: { persistSession: false } });
  const { error } = await admin.auth.admin.inviteUserByEmail(email, { redirectTo: env('INVITE_REDIRECT_URL') || undefined });
  if (error) {
    const already = /already/i.test(error.message);
    return reply(already ? 409 : 400, { error: already ? 'That person is already in the workspace' : 'Could not send the invite. Try again.' });
  }
  return reply(200, { ok: true });
});
