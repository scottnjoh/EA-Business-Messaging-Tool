import type { Meeting, MeetingApi } from './types';
import type { ServerApi } from './serverApi';

/** Meetings on the EA Meet server (see server/db/migrations/0006_meetings_settings.sql). */
interface Row {
  id: string;
  conversation_id: string;
  title: string;
  agenda: string;
  starts_at: string;
  duration_min: number;
  created_by: string;
  cancelled_at: string | null;
  series_id?: string | null;
}
const toMeeting = (r: Row): Meeting => ({
  id: r.id, conversationId: r.conversation_id, title: r.title, agenda: r.agenda, startsAt: r.starts_at,
  durationMin: r.duration_min, createdBy: r.created_by, cancelledAt: r.cancelled_at, seriesId: r.series_id ?? null,
});

export function createServerMeetings(api: ServerApi): MeetingApi {
  return {
    async list() {
      // A window around today keeps this small; the calendar shows two months either side.
      const since = new Date(Date.now() - 62 * 864e5).toISOString();
      return (await api.rpc<Row[]>('list_meetings', { since })).map(toMeeting);
    },
    schedule: (m) => m.repeat
      ? api.rpc<string>('schedule_meetings', { conv: m.conversationId, meeting_title: m.title, meeting_agenda: m.agenda, starts: m.repeat.starts, duration: m.durationMin })
      : api.rpc<string>('schedule_meeting', { conv: m.conversationId, meeting_title: m.title, meeting_agenda: m.agenda, starts: m.startsAt, duration: m.durationMin }),
    async update(id, m) {
      await api.rpc('update_meeting', { m: id, meeting_title: m.title, meeting_agenda: m.agenda, starts: m.startsAt, duration: m.durationMin });
    },
    async cancel(id) {
      await api.rpc('cancel_meeting', { m: id });
    },
    async cancelSeries(id) {
      await api.rpc('cancel_meeting_series', { m: id });
    },
    subscribe(onChange) {
      let t = 0;
      const soon = () => {
        window.clearTimeout(t);
        t = window.setTimeout(onChange, 150);
      };
      const off = api.live((e) => {
        if ((e.k === 'db' && e.t === 'meetings') || e.k === 'resync' || (e.k === 'hello' && e.again)) soon();
      });
      return () => {
        window.clearTimeout(t);
        off();
      };
    },
  };
}
