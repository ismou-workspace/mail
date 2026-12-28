import { createContext, useContext } from 'react';
import type { EmailEntity } from '../emails/use-emails';
import type { MailboxEntity } from '../mailboxes/use-mailboxes';

/** What the composer is asked to open on. */
export type ComposeRequest =
  | {
      kind: 'new';
      to?: string;
      cc?: string;
      bcc?: string;
      subject?: string;
      text?: string;
      /** The mailbox shown, to write from. */
      mailbox?: MailboxEntity | undefined;
      onClose?: () => void;
    }
  | {
      kind: 'reply' | 'reply-all' | 'forward';
      email: EmailEntity;
      /** What was written in the reply under the email. */
      text?: string;
    }
  | {
      /** A draft taken up again. */
      kind: 'draft';
      email: EmailEntity;
      /** Recipients to write to instead of its own: an email sent again to those it didn't reach. */
      to?: string;
      /** Written as a new email, leaving the one it comes from as it is. */
      again?: boolean;
      at?: Date;
    };

export interface Composer {
  open: (request: ComposeRequest) => void;
  /** Answers from under an email: sent at once, or only kept as a draft. */
  answer: (email: EmailEntity, text: string, then: 'send' | 'keep') => Promise<void>;
}

export const ComposeContext = createContext<Composer>({
  open: () => {},
  answer: async () => {},
});

export const useComposer = () => useContext(ComposeContext);
