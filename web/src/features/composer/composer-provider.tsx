import { entityKey } from '@ismou-workspace/app-react';
import { toast } from '@ismou-workspace/ui';
import * as React from 'react';
import { useMessages } from '../../translations';
import { useRefreshMail } from '../emails/use-emails';
import { type MailboxEntity, mailboxOfKey, useMailboxes } from '../mailboxes/use-mailboxes';
import { type ComposeState, emptyCompose } from './compose';
import { ComposerDialog } from './composer-dialog';
import { deliver } from './use-send';

/** How long the "sent" toast stays, its Undo with it. */
const UNDO_MS = 5000;
/**
 * When the email really goes: a second after the toast, for a late click. Its Undo goes then
 * too, should the toast still show (hovered).
 */
const SEND_MS = 6000;

interface ComposerApi {
  /** Opens the composer on a new email (from a mailbox), a reply, a forward or a draft. */
  compose: (state?: ComposeState) => void;
}

const ComposerContext = React.createContext<ComposerApi | null>(null);

export function useComposer(): ComposerApi {
  const api = React.useContext(ComposerContext);
  if (!api) throw new Error('useComposer must be used inside a ComposerProvider.');
  return api;
}

/**
 * The composer, over every page: one email at a time. Sending closes it and says the email is
 * sent at once, with an Undo; the email only goes a few seconds later, when it can't be undone.
 */
export function ComposerProvider({ children }: { children: React.ReactNode }) {
  const t = useMessages().composer;
  const mailboxes = useMailboxes();
  const refresh = useRefreshMail();
  const [state, setState] = React.useState<ComposeState | null>(null);
  const [sendError, setSendError] = React.useState<Error | null>(null);
  // Sendings not gone yet: leaving the page would lose them.
  const pending = React.useRef(0);

  React.useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (pending.current > 0) event.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  const compose = React.useCallback((next?: ComposeState) => {
    setSendError(null);
    setState(next ?? emptyCompose());
  }, []);

  function send(sending: ComposeState, mailbox: MailboxEntity) {
    setState(null);
    pending.current += 1;
    let settled = false;
    let shown = true;
    const timer = window.setTimeout(async () => {
      if (settled) return;
      settled = true;
      // No Undo once it goes: the toast, if still shown, only says it was sent (updating a closed
      // one would show it again).
      if (shown) toast.success(t.sent, { id, action: undefined, duration: 1000 });
      try {
        await deliver(sending, mailbox);
      } catch (error) {
        toast.error(t.sendFailed);
        setSendError(error instanceof Error ? error : new Error(String(error)));
        setState(sending);
      } finally {
        pending.current -= 1;
        await refresh();
      }
    }, SEND_MS);
    const hide = () => {
      shown = false;
    };
    const id = toast.success(t.sent, {
      duration: UNDO_MS,
      onAutoClose: hide,
      onDismiss: hide,
      action: {
        label: t.undo,
        onClick: () => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          pending.current -= 1;
          setSendError(null);
          setState(sending);
        },
      },
    });
  }

  const api = React.useMemo(() => ({ compose }), [compose]);
  const mailbox = state && mailboxOfKey(mailboxes.data?.entities, state.mailboxKey);

  return (
    <ComposerContext.Provider value={api}>
      {children}
      {state && (
        <ComposerDialog
          // A new email starts afresh; the same one keeps its fields across renders.
          key={state.draft ? entityKey(state.draft) : (state.replyTo ?? state.forwardOf ?? 'new')}
          initial={state}
          initialMailbox={mailbox ?? undefined}
          mailboxes={mailboxes.data}
          sendError={sendError}
          onSend={send}
          onClose={() => {
            setSendError(null);
            setState(null);
          }}
        />
      )}
    </ComposerContext.Provider>
  );
}
