// EA Meet "call-token" Edge Function (Deno, runs on Supabase).
//
// Gives a member of a live call a LiveKit access token for that call's room:
//   POST { callId } -> { url, token }
// The call row is read *as the caller*, so row level security decides who may join
// (members of the call's conversation only). Screen sharing is only allowed where the
// conversation allows it.
//
// Secrets (Supabase -> Edge Functions -> Secrets):
//   LIVEKIT_URL (wss://your-project.livekit.cloud), LIVEKIT_API_KEY, LIVEKIT_API_SECRET,
//   ALLOWED_ORIGINS (comma separated, same as the "files" function)
import { createClient } from 'npm:@supabase/supabase-js@2';
import { SignJWT } from 'npm:jose@5';

const env = (k: string) => Deno.env.get(k) ?? '';
const firstKey = (json: string) => {
  try {
    return Object.values(JSON.parse(json) as Record<string, string>)[0] ?? '';
  } catch {
    return '';
  }
};
const SUPABASE_URL = env('SUPABASE_URL');
const PUBLIC_KEY = firstKey(env('SUPABASE_PUBLISHABLE_KEYS')) || env('SUPABASE_ANON_KEY');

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
  const headers = { ...cors(req.headers.get('Origin')), 'Content-Type': 'application/json' };
  if (req.method === 'OPTIONS') return new Response('ok', { headers });
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });
  if (req.method !== 'POST') return reply(405, { error: 'Use POST' });

  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const sb = createClient(SUPABASE_URL, PUBLIC_KEY, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false } });
  const { data: who, error } = await sb.auth.getUser(token);
  if (error || !who.user) return reply(401, { error: 'Please sign in again.' });

  let callId = '';
  try {
    callId = String((await req.json()).callId ?? '');
  } catch {
    /* handled below */
  }
  if (!/^[0-9a-f-]{36}$/i.test(callId)) return reply(400, { error: 'Bad call id' });

  // Visible only to members of the call's conversation (row level security).
  const { data: call } = await sb
    .from('calls')
    .select('id, ended_at, conversations(allow_calls, allow_screen_share)')
    .eq('id', callId)
    .maybeSingle<{ id: string; ended_at: string | null; conversations: { allow_calls: boolean; allow_screen_share: boolean } | null }>();
  if (!call || call.ended_at) return reply(404, { error: 'This call has ended.' });
  if (!call.conversations?.allow_calls) return reply(403, { error: 'Calls are turned off here.' });

  const { data: profile } = await sb.from('profiles').select('full_name').eq('id', who.user.id).maybeSingle<{ full_name: string }>();
  const sources = ['microphone', 'camera', ...(call.conversations.allow_screen_share ? ['screen_share', 'screen_share_audio'] : [])];

  // A LiveKit access token: a JWT signed with the API secret.
  const jwt = await new SignJWT({
    name: profile?.full_name ?? '',
    video: { room: call.id, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: true, canPublishSources: sources },
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(env('LIVEKIT_API_KEY'))
    .setSubject(who.user.id)
    .setNotBefore(Math.floor(Date.now() / 1000) - 10)
    .setExpirationTime('2h')
    .sign(new TextEncoder().encode(env('LIVEKIT_API_SECRET')));

  return reply(200, { url: env('LIVEKIT_URL'), token: jwt });
});
