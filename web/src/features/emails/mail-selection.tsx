import { entityKey } from '@ismou-workspace/app-react';
import type { DragItem } from '@ismou-workspace/ui';
import * as React from 'react';
import type { EmailEntity } from './use-emails';

/** What an email is when dragged: the folders of the sidebar take it. */
export const EMAIL_DRAG_TYPE = 'mail.email';

interface MailSelectionState {
  /** The emails picked (`entityKey`), apart from the one open. */
  picked: ReadonlySet<string>;
  setPicked: (picked: ReadonlySet<string>) => void;
  toggle: (email: EmailEntity, checked: boolean) => void;
  /** The list says what it shows: what a drag carries is found there. */
  setListed: (emails: readonly EmailEntity[]) => void;
  /** The emails a drag carries: the picked ones when it is one of them, else itself. */
  emailsOf: (item: DragItem) => EmailEntity[];
}

const MailSelectionContext = React.createContext<MailSelectionState | null>(null);

/** The picked emails, shared by the list and the sidebar's folders they are dropped on. */
export function MailSelectionProvider({ children }: { children: React.ReactNode }) {
  const [picked, setPicked] = React.useState<ReadonlySet<string>>(() => new Set());
  const listed = React.useRef<readonly EmailEntity[]>([]);

  const value = React.useMemo<MailSelectionState>(
    () => ({
      picked,
      setPicked,
      toggle: (email, checked) =>
        setPicked((current) => {
          const next = new Set(current);
          if (checked) next.add(entityKey(email));
          else next.delete(entityKey(email));
          return next;
        }),
      setListed: (emails) => {
        listed.current = emails;
      },
      emailsOf: (item) => {
        if (item.type !== EMAIL_DRAG_TYPE) return [];
        const keys = picked.has(item.id) ? picked : new Set([item.id]);
        return listed.current.filter((email) => keys.has(entityKey(email)));
      },
    }),
    [picked],
  );

  return <MailSelectionContext.Provider value={value}>{children}</MailSelectionContext.Provider>;
}

export function useMailSelection(): MailSelectionState {
  const state = React.useContext(MailSelectionContext);
  if (!state) throw new Error('useMailSelection needs a MailSelectionProvider');
  return state;
}
