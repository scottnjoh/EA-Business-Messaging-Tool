import type { LaterApi } from './types';
import type { ServerApi } from './serverApi';
import { toMessage, type MessageRow } from './serverChat';
import { said } from './i18n';

/** Send later and saved messages on the EA Meet server (server/db/migrations/0018_later.sql). */
export function createServerLater(api: ServerApi): LaterApi {
  return {
    async listScheduled() {
      const rows = await api.rpc<{ id: string; conversation_id: string; body: string; send_at: string; error: string | null }[]>('list_scheduled_messages');
      return rows.map((r) => ({ id: r.id, conversationId: r.conversation_id, body: r.body, sendAt: r.send_at, error: r.error && said(r.error) }));
    },
    async schedule(conversationId, body, sendAt) {
      await api.rpc('schedule_message', { conv: conversationId, body, send_at: sendAt });
    },
    async cancelScheduled(id) {
      await api.rpc('delete_scheduled_message', { mid: id });
    },
    async listSaved() {
      const rows = await api.rpc<{ message: MessageRow; saved_at: string; remind_at: string | null }[]>('list_saved_messages');
      return rows.map((r) => ({ message: toMessage(r.message), savedAt: r.saved_at, remindAt: r.remind_at }));
    },
    async save(messageId, remindAt) {
      await api.rpc('save_message', { mid: messageId, remind: remindAt });
    },
    async unsave(messageId) {
      await api.rpc('unsave_message', { mid: messageId });
    },
    subscribe(onChange) {
      let t = 0;
      const soon = () => {
        window.clearTimeout(t);
        t = window.setTimeout(onChange, 150);
      };
      const off = api.live((e) => {
        if ((e.k === 'db' && (e.t === 'scheduled_messages' || e.t === 'saved_messages')) || e.k === 'resync' || (e.k === 'hello' && e.again)) soon();
      });
      return () => {
        window.clearTimeout(t);
        off();
      };
    },
  };
}
