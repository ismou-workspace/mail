import { Button } from '@ismou-workspace/ui';
import {
  ArrowBendDoubleUpLeftIcon,
  ArrowBendUpLeftIcon,
  ArrowBendUpRightIcon,
  ArrowsOutSimpleIcon,
} from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';
import { useMessages } from '../../translations';
import { repliesToAll } from '../actions/email-menu';
import { useEmailState } from '../actions/use-email-state';
import { useComposer } from '../compose/compose-context';
import { displayName } from '../compose/recipients';
import type { EmailEntity } from '../emails/use-emails';
import { useWide } from '../shell/use-wide';

/** How long a reply left unsent rests before it is kept as a draft. */
export const LEFT = 2000;

/** What was written under each email, for the visit. */
const written = new Map<string, string>();
const leaving = new Map<string, ReturnType<typeof setTimeout>>();

/** The reply under an email: written where one reads on a computer, in the composer on a phone. */
export function ReplyInPlace({ email }: { email: EmailEntity }) {
  const t = useMessages();
  const wide = useWide();
  const composer = useComposer();
  const { stateOf } = useEmailState();
  const state = stateOf(email);
  const key = `${email.providerId}:${email.ownerId}:${email.id}`;
  const [text, setText] = useState(() => written.get(key) ?? '');
  const [writing, setWriting] = useState(false);
  const [empty, setEmpty] = useState(false);
  const [sending, setSending] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const answer = useRef(composer.answer);
  answer.current = composer.answer;

  // Coming back takes the words up again; leaving them keeps them as a draft.
  useEffect(() => {
    clearTimeout(leaving.get(key));
    return () => {
      if (!written.get(key)?.trim()) return;
      leaving.set(
        key,
        setTimeout(() => {
          const words = written.get(key);
          written.delete(key);
          if (words?.trim()) void answer.current(email, words, 'keep');
        }, LEFT),
      );
    };
  }, [key]);

  const mine = state.sent || state.draft;
  if (mine || state.trashed || state.spam || !state.mailbox) return null;
  if (!state.mailbox.data.capabilities.send) {
    return <p className="text-grey text-small">{t.compose.cantSend}</p>;
  }
  if (!state.send) return null;

  const own = [state.mailbox.data.address, ...state.mailbox.data.aliases.map((one) => one.address)];
  const all = repliesToAll(email, own);
  const change = (next: string) => {
    setText(next);
    setEmpty(false);
    written.set(key, next);
  };
  /** Takes the words elsewhere: nothing is left to keep here. */
  const taken = (kind: 'reply' | 'reply-all' | 'forward') => {
    written.delete(key);
    setText('');
    composer.open({ kind, email, ...(text && { text }) });
  };
  const send = async () => {
    if (!text.trim()) {
      setEmpty(true);
      field.current?.focus();
      return;
    }
    setSending(true);
    written.delete(key);
    await composer.answer(email, text, 'send');
    setText('');
    setSending(false);
  };

  const others = (
    <>
      {all && (
        <Button icon={ArrowBendDoubleUpLeftIcon} onClick={() => taken('reply-all')}>
          {t.actions.replyAll}
        </Button>
      )}
      <Button icon={ArrowBendUpRightIcon} onClick={() => taken('forward')}>
        {t.actions.forward}
      </Button>
    </>
  );

  if (!wide) {
    return (
      <div className="flex flex-wrap gap-2">
        <Button variant="tint" icon={ArrowBendUpLeftIcon} onClick={() => taken('reply')}>
          {t.actions.reply}
        </Button>
        {others}
      </div>
    );
  }
  const label = t.compose.replyTo(displayName(email.data.from) || t.list.unknownSender);
  const opened = writing || text !== '';
  return (
    <fieldset
      aria-label={label}
      className="grid min-w-0 gap-2"
      onFocus={() => setWriting(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setWriting(false);
      }}
    >
      <textarea
        ref={field}
        aria-label={label}
        placeholder={label}
        value={text}
        rows={opened ? 3 : 1}
        onChange={(event) => change(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            void send();
          } else if (event.key === 'Escape') event.currentTarget.blur();
        }}
        className="field-sizing-content block min-h-11 w-full resize-none rounded-control border border-edge bg-white px-4 py-2.5 outline-none focus:border-ink focus:shadow-halo"
      />
      {empty && <p className="text-coral-ink text-small">{t.compose.writeFirstReply}</p>}
      {opened && (
        <div className="flex flex-wrap gap-2">
          <Button variant="tint" busy={sending} onClick={() => void send()}>
            {t.compose.send}
          </Button>
          {others}
          <Button variant="bare" icon={ArrowsOutSimpleIcon} onClick={() => taken('reply')}>
            {t.compose.expand}
          </Button>
        </div>
      )}
    </fieldset>
  );
}
