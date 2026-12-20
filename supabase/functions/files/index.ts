// EA Meet "files" Edge Function (Deno, runs on Supabase).
//
// Hands out short-lived links to Cloudflare R2 so the browser can upload and download
// file bytes directly, without them passing through the database:
//   { action: 'upload',   fileId }            -> { url }  10-minute PUT link (your pending upload only)
//   { action: 'finish',   fileId }            -> { ok }   checks the stored size, marks the file ready
//   { action: 'download', fileId, inline? }   -> { url }  5-minute GET link (members only)
//
// Who may do what is decided by the database: the file row is read *as the caller*,
// so row level security (supabase/migrations/..._files.sql) applies.
//
// Secrets to set (Supabase -> Edge Functions -> Secrets):
//   R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET, ALLOWED_ORIGINS (comma separated, e.g.
//   http://localhost:5173,https://ea-meet.pages.dev)
import { createClient } from 'npm:@supabase/supabase-js@2';
import { AwsClient } from 'npm:aws4fetch@1.0.20';

const env = (k: string) => Deno.env.get(k) ?? '';
const MAX_BYTES = 25 * 1024 * 1024;
/** Only these types may open inside the app (as an image or PDF); everything else downloads. */
const INLINE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf']);

// Supabase provides these. New-style keys come as JSON maps; fall back to the legacy names.
const SUPABASE_URL = env('SUPABASE_URL');
const firstKey = (json: string) => {
  try {
    const v = Object.values(JSON.parse(json) as Record<string, string>);
    return v[0] ?? '';
  } catch {
    return '';
  }
};
const PUBLIC_KEY = firstKey(env('SUPABASE_PUBLISHABLE_KEYS')) || env('SUPABASE_ANON_KEY');
const SECRET_KEY = firstKey(env('SUPABASE_SECRET_KEYS')) || env('SUPABASE_SERVICE_ROLE_KEY');

const r2 = new AwsClient({ accessKeyId: env('R2_ACCESS_KEY_ID'), secretAccessKey: env('R2_SECRET_ACCESS_KEY'), service: 's3', region: 'auto' });
const objectUrl = (key: string) => `https://${env('R2_ACCOUNT_ID')}.r2.cloudflarestorage.com/${env('R2_BUCKET')}/${key.split('/').map(encodeURIComponent).join('/')}`;

async function presign(method: 'GET' | 'PUT', key: string, seconds: number, query: Record<string, string> = {}, headers: Record<string, string> = {}) {
  const url = new URL(objectUrl(key));
  url.searchParams.set('X-Amz-Expires', String(seconds));
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  const signed = await r2.sign(new Request(url, { method, headers }), { aws: { signQuery: true } });
  return signed.url;
}

function cors(origin: string | null) {
  const allowed = env('ALLOWED_ORIGINS').split(',').map((s) => s.trim()).filter(Boolean);
  const ok = origin && allowed.includes(origin);
  return {
    'Access-Control-Allow-Origin': ok ? origin : allowed[0] ?? '',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
}

/** A safe Content-Disposition value (ASCII fallback plus the UTF-8 name). */
function disposition(kind: 'inline' | 'attachment', name: string) {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

interface FileRow { id: string; uploader_id: string; name: string; mime: string; size: number; storage_key: string; status: string; message_id: string | null }

Deno.serve(async (req) => {
  const headers = { ...cors(req.headers.get('Origin')), 'Content-Type': 'application/json' };
  if (req.method === 'OPTIONS') return new Response('ok', { headers });
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });
  if (req.method !== 'POST') return reply(405, { error: 'Use POST' });

  // Who is calling? (Checked here, so "Enforce JWT verification" can stay off.)
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const asUser = createClient(SUPABASE_URL, PUBLIC_KEY, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false } });
  const { data: who, error: authError } = await asUser.auth.getUser(token);
  if (authError || !who.user) return reply(401, { error: 'Please sign in again.' });

  let body: { action?: string; fileId?: string; inline?: boolean };
  try {
    body = await req.json();
  } catch {
    return reply(400, { error: 'Bad request' });
  }
  if (!body.fileId || !/^[0-9a-f-]{36}$/i.test(body.fileId)) return reply(400, { error: 'Bad file id' });

  // Row level security decides whether this person can see the file at all.
  const { data: file } = await asUser.from('files').select('id,uploader_id,name,mime,size,storage_key,status,message_id').eq('id', body.fileId).maybeSingle<FileRow>();
  if (!file) return reply(404, { error: 'File not found.' });
  const admin = createClient(SUPABASE_URL, SECRET_KEY, { auth: { persistSession: false } });

  if (body.action === 'upload') {
    if (file.uploader_id !== who.user.id || file.status !== 'pending') return reply(403, { error: 'Not your upload.' });
    void cleanUp(admin);
    return reply(200, { url: await presign('PUT', file.storage_key, 600, {}, { 'Content-Type': file.mime }), contentType: file.mime });
  }

  if (body.action === 'finish') {
    if (file.uploader_id !== who.user.id || file.status !== 'pending') return reply(403, { error: 'Not your upload.' });
    const head = await r2.fetch(objectUrl(file.storage_key), { method: 'HEAD' });
    const size = Number(head.headers.get('Content-Length') ?? -1);
    if (!head.ok || size !== Number(file.size) || size > MAX_BYTES) {
      // Wrong size (or missing): throw both away.
      await r2.fetch(objectUrl(file.storage_key), { method: 'DELETE' });
      await admin.from('files').delete().eq('id', file.id);
      return reply(400, { error: 'The upload didn’t finish. Please try again.' });
    }
    await admin.from('files').update({ status: 'ready' }).eq('id', file.id);
    return reply(200, { ok: true });
  }

  if (body.action === 'download') {
    if (file.status !== 'ready') return reply(404, { error: 'File not found.' });
    // Images and PDFs may open in the app; anything else is always a download of a plain byte stream,
    // so nothing uploaded can run as a web page.
    const inline = !!body.inline && INLINE_TYPES.has(file.mime);
    const url = await presign('GET', file.storage_key, 300, {
      'response-content-disposition': disposition(inline ? 'inline' : 'attachment', file.name),
      'response-content-type': inline ? file.mime : 'application/octet-stream',
    });
    return reply(200, { url });
  }

  return reply(400, { error: 'Unknown action' });
});

/** Remove storage for deleted files and abandoned uploads (a few at a time, after a day). */
async function cleanUp(admin: ReturnType<typeof createClient>) {
  const dayAgo = new Date(Date.now() - 86_400_000).toISOString();
  const { data } = await admin
    .from('files')
    .select('id,storage_key')
    .or(`deleted_at.lt.${dayAgo},and(status.eq.pending,created_at.lt.${dayAgo})`)
    .limit(20);
  for (const f of (data ?? []) as { id: string; storage_key: string }[]) {
    const res = await r2.fetch(objectUrl(f.storage_key), { method: 'DELETE' });
    if (res.ok || res.status === 404) await admin.from('files').delete().eq('id', f.id);
  }
}
