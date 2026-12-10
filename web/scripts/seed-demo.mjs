#!/usr/bin/env node
/**
 * Seeds a Supabase project with the design's demo people.
 *
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... DEMO_PASSWORD=... npm run seed
 *
 * The service-role key bypasses security rules: keep it on your machine only,
 * never in the web app or in git. Safe to run twice (existing users are skipped).
 */
import { createClient } from '@supabase/supabase-js';

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, DEMO_PASSWORD } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !DEMO_PASSWORD) {
  console.error('Set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and DEMO_PASSWORD first.');
  process.exit(1);
}
if (DEMO_PASSWORD.length < 10) {
  console.error('DEMO_PASSWORD must be at least 10 characters.');
  process.exit(1);
}

const domain = process.env.DEMO_EMAIL_DOMAIN || 'acme.com';
const people = [
  ['scotty', 'Scotty N.', 'Product lead', 'Product', 0, 'admin'],
  ['amara', 'Amara Okafor', 'Design lead', 'Design', 1],
  ['daniel', 'Daniel Mensah', 'Finance manager', 'Finance', 2],
  ['lea', 'Léa Fontaine', 'Brand designer', 'Design', 3],
  ['kofi', 'Kofi Asante', 'Engineering lead', 'Engineering', 4],
  ['priya', 'Priya Nair', 'Customer success', 'Client Success', 5],
];

const sb = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const { data: existing, error: listErr } = await sb.auth.admin.listUsers({ perPage: 1000 });
if (listErr) throw listErr;

for (const [local, fullName, title, department, color, role = 'member'] of people) {
  const email = `${local}@${domain}`;
  let user = existing.users.find((u) => u.email === email);
  if (!user) {
    const { data, error } = await sb.auth.admin.createUser({
      email,
      password: DEMO_PASSWORD,
      email_confirm: true,
      user_metadata: { full_name: fullName },
    });
    if (error) throw error;
    user = data.user;
    console.log('created', email);
  } else {
    console.log('exists ', email);
  }
  const { error } = await sb.from('profiles').update({ full_name: fullName, title, department, color, role }).eq('id', user.id);
  if (error) throw error;
}
// ---- Channels (module 2). Everyone joins the public ones; private ones get a few members.
const { data: profiles, error: pErr } = await sb.from('profiles').select('id,email');
if (pErr) throw pErr;
const idOf = (local) => profiles.find((p) => p.email === `${local}@${domain}`)?.id;
const everyone = people.map(([l]) => idOf(l)).filter(Boolean);
const channels = [
  ['general', 'Company-wide announcements and chat.', false, everyone],
  ['product-launch', 'Everything for the Q1 launch: assets, timelines and daily check-ins.', false, everyone],
  ['client-success', 'Client questions, escalations and wins.', false, everyone],
  ['design-review', 'Design critiques. Private to the design group.', true, ['scotty', 'amara', 'lea'].map(idOf)],
  ['finance-ops', 'Budgets, invoices and pricing.', true, ['scotty', 'daniel'].map(idOf)],
];
for (const [name, topic, isPrivate, members] of channels) {
  let { data: conv } = await sb.from('conversations').select('id').eq('kind', 'channel').eq('name', name).maybeSingle();
  if (!conv) {
    const res = await sb.from('conversations').insert({ kind: 'channel', name, topic, is_private: isPrivate, created_by: idOf('scotty') }).select('id').single();
    if (res.error) throw res.error;
    conv = res.data;
    console.log('created #' + name);
  }
  const rows = members.filter(Boolean).map((user_id) => ({ conversation_id: conv.id, user_id }));
  const { error } = await sb.from('conversation_members').upsert(rows, { onConflict: 'conversation_id,user_id', ignoreDuplicates: true });
  if (error) throw error;
}

console.log('Done. Sign in with any of the emails above and DEMO_PASSWORD.');
