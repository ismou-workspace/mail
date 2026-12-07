import { entityKey } from '@ismou-workspace/app-react';
import { toast } from '@ismou-workspace/ui';
import * as React from 'react';
import { useMessages } from '../../translations';
import { type MailboxEntity, mailboxOfKey, useMailboxes } from '../mailboxes/use-mailboxes';
import { useRefreshMail } from '../messages/use-messages';
import { usePreferences } from '../settings/use-preferences';
import { type ComposeState, emptyCompose } from './compose';
import { ComposerDialog } from './composer-dialog';
import { deliver } from './use-send';

interface ComposerApi {
  /** Opens the composer on a new message (from a mailbox), a reply, a forward or a draft. */
  compose: (state?: ComposeState) => void;
}

const ComposerContext = React.createContext<ComposerApi | null>(null);

export function useComposer(): ComposerApi {
  const api = React.useContext(ComposerContext);
  if (!api) throw new Error('useComposer must be used inside a ComposerProvider.');
  return api;
}

/**
 * The composer, over every page: one message at a time. Sending closes it and waits the
 * account's undo delay (a toast offers to take it back) before the message goes.
 */
export function ComposerProvider({ children }: { children: React.ReactNode }) {
  const t = useMessages().composer;
  const mailboxes = useMailboxes();
  const { preferences } = usePreferences();
  const refresh = useRefreshMail();
  const [state, setState] = React.useState<ComposeState | null>(null);
  const [sendError, setSendError] = React.useState<Error | null>(null);
  // Sendings waiting for their undo delay: leaving the page would lose them.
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
    let undone = false;
    const go = async () => {
      if (undone) return;
      const id = toast.loading(t.sending);
      try {
        const result = await deliver(sending, mailbox);
        toast.success(result.state === 'scheduled' ? t.scheduled : t.sent, { id });
      } catch (error) {
        toast.error(t.sendFailed, { id });
        setSendError(error instanceof Error ? error : new Error(String(error)));
        setState(sending);
      } finally {
        pending.current -= 1;
        await refresh();
      }
    };
    pending.current += 1;
    const seconds = preferences.undoSendSeconds;
    if (seconds === 0) {
      void go();
      return;
    }
    const timer = window.setTimeout(go, seconds * 1000);
    toast(t.sendingIn(seconds), {
      duration: seconds * 1000,
      action: {
        label: t.undo,
        onClick: () => {
          undone = true;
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
          // A new message starts afresh; the same one keeps its fields across renders.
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
