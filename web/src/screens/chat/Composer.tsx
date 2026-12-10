import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { MAX_MESSAGE_LENGTH, QUICK_EMOJI } from '../../lib/chatRules';
import { Icon } from '../../ui/Icon';
import type { IconName } from '../../ui/iconPaths';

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
}: {
  placeholder: string;
  onSend(text: string): Promise<void> | void;
  onTyping?(): void;
  initial?: string;
  /** Shown when editing: Esc or the Cancel button. */
  onCancel?(): void;
  submitLabel?: string;
  compact?: boolean;
  autoFocus?: boolean;
}) {
  const [text, setText] = useState(initial);
  const [focused, setFocused] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const ta = useRef<HTMLTextAreaElement>(null);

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

  async function submit() {
    if (!text.trim() || over || busy) return;
    setBusy(true);
    try {
      await onSend(text);
      setText('');
    } catch {
      /* error shown by the chat store; keep the text so nothing is lost */
    } finally {
      setBusy(false);
      ta.current?.focus();
    }
  }

  function onKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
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
    <div className={`composer ${focused ? 'focus' : ''} ${compact ? 'compact' : ''}`}>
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
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          maxLength={MAX_MESSAGE_LENGTH + 200}
        />
        {!compact ? (
          <>
            <button type="button" className="icon-btn" disabled aria-label="Attach a file (coming in module 4)" title="File sharing arrives in module 4"><Icon name="clip" /></button>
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
        <button type="button" className="send" onClick={() => void submit()} disabled={!text.trim() || over || busy} aria-label={submitLabel} title={submitLabel}>
          <Icon name={onCancel ? 'check' : 'send'} />
        </button>
      </div>
      {over ? <p className="ferr composer-err">That’s {text.length - MAX_MESSAGE_LENGTH} characters over the {MAX_MESSAGE_LENGTH} limit.</p> : null}
    </div>
  );
}
