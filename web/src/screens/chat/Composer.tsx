import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { MAX_MESSAGE_LENGTH, QUICK_EMOJI } from '../../lib/chatRules';
import { Icon } from '../../ui/Icon';
import type { IconName } from '../../ui/iconPaths';
import { SendLaterModal } from './Later';
import { UploadList, useFileDrop, useUploads } from './Files';
import { getPrefs } from '../../lib/prefs';
import { useAuth } from '../../lib/auth';
import { readDraft, writeDraft } from '../../lib/drafts';

/**
 * The design's message composer (".composer" with ".tools" and ".inrow").
 * Enter sends, Shift+Enter adds a line. Formatting buttons wrap the selection.
 */
export function Composer({
  placeholder,
  onSend,
  onTyping,
  initial = '',
  onCancel,
  submitLabel = 'Send message',
  compact = false,
  autoFocus = false,
  conversationId,
  allowFiles = false,
  onDone,
  draftOf,
}: {
  placeholder: string;
  /** fileIds: uploaded files to attach (only when allowFiles). */
  onSend(text: string, fileIds: string[]): Promise<void> | void;
  /** Where attachments are uploaded to. */
  conversationId?: string;
  /** Show the paperclip and accept dropped or pasted files. */
  allowFiles?: boolean;
  /** Where the unsent text is kept as a draft: the chat, or a thread in it (lib/drafts.ts). Not given when editing. */
  draftOf?: string;
  /** Given in a chat's own message box: offers "Send later", then says when. */
  onDone?(msg: string): void;
  onTyping?(): void;
  initial?: string;
  /** Shown when editing: Esc or the Cancel button. */
  onCancel?(): void;
  submitLabel?: string;
  compact?: boolean;
  autoFocus?: boolean;
}) {
  const who = useAuth().session?.userId ?? '';
  const [text, setTextNow] = useState(() => initial || (draftOf ? readDraft(who, draftOf) : ''));
  /** Every change is kept as the draft; sending empties the box, and with it the draft. */
  const setText = (t: string) => {
    setTextNow(t);
    if (draftOf) writeDraft(who, draftOf, t);
  };
  const [focused, setFocused] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [timing, setTiming] = useState(false);
  const ta = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const up = useUploads(allowFiles ? (conversationId ?? null) : null);
  const drop = useFileDrop((f) => up.add(f), allowFiles);

  // Grow with content, up to about 8 lines.
  useEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [text]);

  useEffect(() => {
    if (autoFocus) ta.current?.focus();
  }, [autoFocus]);

  const over = text.length > MAX_MESSAGE_LENGTH;

  const canSend = (!!text.trim() || up.readyIds.length > 0) && !over && !busy && !up.busy;

  async function submit() {
    if (!canSend) return;
    setBusy(true);
    try {
      await onSend(text, up.readyIds);
      setText('');
      up.clear();
    } catch {
      /* error shown by the chat store; keep the text so nothing is lost */
    } finally {
      setBusy(false);
      ta.current?.focus();
    }
  }

  function onKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    const sendKey = getPrefs().enterSends ? !e.shiftKey && !e.ctrlKey && !e.metaKey : e.ctrlKey || e.metaKey;
    if (e.key === 'Enter' && sendKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submit();
    } else if (e.key === 'Escape' && onCancel) {
      onCancel();
    }
  }

  /** Wrap the selection (or insert at the caret) with before/after marks. */
  function wrap(before: string, after = before, placeholderText = '') {
    const el = ta.current;
    if (!el) return;
    const { selectionStart: s, selectionEnd: e } = el;
    const sel = text.slice(s, e) || placeholderText;
    const next = text.slice(0, s) + before + sel + after + text.slice(e);
    setText(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(s + before.length, s + before.length + sel.length);
    });
  }

  function insert(str: string) {
    const el = ta.current;
    const s = el?.selectionStart ?? text.length;
    const e = el?.selectionEnd ?? text.length;
    setText(text.slice(0, s) + str + text.slice(e));
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(s + str.length, s + str.length);
    });
  }

  const tools: [IconName, string, () => void][] = [
    ['bold', 'Bold', () => wrap('**', '**', 'bold')],
    ['italic', 'Italic', () => wrap('_', '_', 'italic')],
    ['link', 'Link', () => wrap('', '', 'https://')],
    ['list', 'Bulleted list', () => wrap('\n- ', '', 'item')],
    ['code', 'Code', () => wrap('`', '`', 'code')],
  ];

  return (
    <div className={`composer ${focused ? 'focus' : ''} ${compact ? 'compact' : ''} ${drop.over ? 'drop-over' : ''}`} {...drop.props}>
      <UploadList uploads={up.uploads} onRemove={up.remove} />
      {!compact ? (
        <div className="tools" role="toolbar" aria-label="Formatting">
          {tools.map(([i, l, fn]) => (
            <button key={i} type="button" className="icon-btn" onClick={fn} aria-label={l} title={l}><Icon name={i} /></button>
          ))}
        </div>
      ) : null}
      <div className="inrow">
        <textarea
          ref={ta}
          rows={1}
          value={text}
          placeholder={placeholder}
          aria-label={placeholder}
          onChange={(e) => {
            setText(e.target.value);
            onTyping?.();
          }}
          onKeyDown={onKey}
          onPaste={(e) => {
            if (allowFiles && e.clipboardData.files.length) {
              e.preventDefault();
              up.add(e.clipboardData.files);
            }
          }}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          maxLength={MAX_MESSAGE_LENGTH + 200}
        />
        {!compact ? (
          <>
            {allowFiles ? (
              <>
                <button type="button" className="icon-btn" onClick={() => picker.current?.click()} aria-label="Attach files" title="Attach files (up to 25 MB each)"><Icon name="clip" /></button>
                <input ref={picker} type="file" multiple hidden onChange={(e) => { if (e.target.files) up.add(e.target.files); e.target.value = ''; }} />
              </>
            ) : null}
            <button type="button" className="icon-btn" onClick={() => insert('@')} aria-label="Mention someone" title="Mention someone"><Icon name="at" /></button>
          </>
        ) : null}
        <span className="emoji-wrap">
          <button type="button" className="icon-btn" onClick={() => setEmojiOpen((o) => !o)} aria-label="Add emoji" aria-expanded={emojiOpen}><Icon name="smile" /></button>
          {emojiOpen ? (
            <span className="emoji-pop" role="menu">
              {QUICK_EMOJI.map((em) => (
                <button key={em} type="button" role="menuitem" onClick={() => { insert(em); setEmojiOpen(false); }}>{em}</button>
              ))}
            </span>
          ) : null}
        </span>
        {onCancel ? <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>Cancel</button> : null}
        {onDone && conversationId ? (
          <button type="button" className="icon-btn" onClick={() => setTiming(true)} disabled={!text.trim() || over || up.uploads.length > 0} aria-label="Send later" title={up.uploads.length ? 'Messages with files can’t be sent later' : 'Send later'}><Icon name="clock" /></button>
        ) : null}
        <button type="button" className="send" onClick={() => void submit()} disabled={!canSend} aria-label={submitLabel} title={submitLabel}>
          <Icon name={onCancel ? 'check' : 'send'} />
        </button>
      </div>
      {over ? <p className="ferr composer-err">That’s {text.length - MAX_MESSAGE_LENGTH} characters over the {MAX_MESSAGE_LENGTH} limit.</p> : null}
      {timing && conversationId ? <SendLaterModal conversationId={conversationId} body={text} onClose={() => setTiming(false)} onDone={(t) => { setTiming(false); setText(''); onDone?.(t); }} /> : null}
    </div>
  );
}
