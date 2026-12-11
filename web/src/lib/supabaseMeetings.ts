import type { SupabaseClient } from '@supabase/supabase-js';
import type { Meeting, MeetingApi } from './types';

/** Meetings against Supabase (see supabase/migrations/..._meetings_settings.sql). */
interface Row {
  id: string;
  conversation_id: string;
  title: string;
  agenda: string;
  starts_at: string;
  duration_min: number;
  created_by: string;
  cancelled_at: string | null;
}
const toMeeting = (r: Row): Meeting => ({
  id: r.id, conversationId: r.conversation_id, title: r.title, agenda: r.agenda, startsAt: r.starts_at,
  durationMin: r.duration_min, createdBy: r.created_by, cancelledAt: r.cancelled_at,
});
const fail = (e: { message: string } | null) => {
  if (e) throw new Error(e.message.replace(/^.*?: /, ''));
};

export function createSupabaseMeetings(sb: SupabaseClient, userId: string): MeetingApi {
  return {
    async list() {
      // A window around today keeps this small; the calendar shows two months either side.
      const from = new Date(Date.now() - 62 * 864e5).toISOString();
      const { data, error } = await sb.from('meetings').select('*').gte('starts_at', from).order('starts_at').limit(500);
      fail(error);
      return (data as Row[]).map(toMeeting);
    },
    async schedule(m) {
      const { data, error } = await sb.rpc('schedule_meeting', {
        conv: m.conversationId, meeting_title: m.title, meeting_agenda: m.agenda, starts: m.startsAt, duration: m.durationMin,
      });
      fail(error);
      return data as string;
    },
    async update(id, m) {
      const { error } = await sb.rpc('update_meeting', { m: id, meeting_title: m.title, meeting_agenda: m.agenda, starts: m.startsAt, duration: m.durationMin });
      fail(error);
    },
    async cancel(id) {
      const { error } = await sb.rpc('cancel_meeting', { m: id });
      fail(error);
    },
    subscribe(onChange) {
      let t = 0;
      const ch = sb
        .channel(`meetings:${userId}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'meetings' }, () => {
          window.clearTimeout(t);
          t = window.setTimeout(onChange, 150);
        })
        .subscribe();
      return () => {
        window.clearTimeout(t);
        void sb.removeChannel(ch);
      };
    },
  };
}
