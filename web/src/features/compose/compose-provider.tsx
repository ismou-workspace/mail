import {
  callEntityOperationJson,
  entityKey,
  entityTarget,
  useUndoable,
} from '@ismou-workspace/app-react';
import {
  MAILBOX_OPERATIONS,
  type MailBulkChange,
  MailBulkResultSchema,
} from '@ismou-workspace/mail-contracts';
import { ApiError } from '@ismou-workspace/web-kit';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMessages } from '../../translations';
import { useMailDates } from '../emails/mail-dates';
import { type EmailEntity, emailBodyQuery, refreshMail, useEmail } from '../emails/use-emails';
import {
  type MailboxEntity,
  mailboxOf,
  mailboxOfKey,
  useMailboxAbilities,
  useMailboxes,
} from '../mailboxes/use-mailboxes';
import { useMailPreferences } from '../preferences/use-mail-preferences';
import { useDriveProvider } from '../reader/attachments';
import { useFailure } from '../shell/use-failure';
import {
  bodyText,
  type ComposeState,
  draftCompose,
  emptyCompose,
  entriesOf,
  forwardCompose,
  hasContent,
  type QuoteWords,
  replyCompose,
  signatureFor,
} from './compose';
import { ComposeContext, type ComposeRequest } from './compose-context';
import { ComposerDialog } from './composer-dialog';
import {
  accountsOf,
  copyOfDriveFile,
  type DriveFile,
  shareToRead,
  uploadToDrive,
} from './drive-attachments';
import { parseRecipients } from './recipients';
import { afterSave, cancelSend, saveDraft, sendDraft } from './use-send';

/** How long the changes rest before the draft is saved by itself. */
export const AUTOSAVE = 3000;
const LAST_SENDER = 'mail.lastSender';

interface Writing {
  /** Which composer: a save that ends late writes to its own only. */
  key: number;
  kind: ComposeRequest['kind'];
  state: ComposeState;
  dirty: boolean;
  savedAt: Date | null;
  error: string | null;
  sending: boolean;
  linkless: string[];
  onClose?: (() => void) | undefined;
}

/** Holds the composer above every page: one email at a time. */
export function ComposeProvider({ children }: { children: ReactNode }) {
  const t = useMessages();
  const dates = useMailDates();
  const queryClient = useQueryClient();
  const preferences = useMailPreferences();
  const { mailboxes } = useMailboxes();
  const abilitiesOf = useMailboxAbilities();
  const drive = useDriveProvider();
  const { done } = useUndoable();
  const fail = useFailure();
  const [writing, setWriting] = useState<Writing>();
  const [watched, setWatched] = useState<{ draft: EmailEntity; state: ComposeState }[]>([]);
  /** The files going up, apart from `writing`: their progress isn't a change to save. */
  const [upload, setUpload] = useState<{ key: number; files: File[]; sent: number }>();
  const latest = useRef(writing);
  latest.current = writing;
  const drafts = useRef(new Map<number, EmailEntity>());
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const count = useRef(0);

  const senders = useMemo(
    () => mailboxes.filter((mailbox) => abilitiesOf(mailbox).send),
    [mailboxes, abilitiesOf],
  );
  const sendersRef = useRef(senders);
  sendersRef.current = senders;

  const signatureOf = useCallback(
    (state: ComposeState, mailbox: MailboxEntity | undefined) =>
      signatureFor(state, mailbox?.data.signature, preferences.signReplies),
    [preferences.signReplies],
  );

  const patch = useCallback((key: number, change: Partial<Writing>) => {
    setWriting((current) => (current?.key === key ? { ...current, ...change } : current));
  }, []);

  const change = useCallback(
    async (draft: EmailEntity, action: MailBulkChange['action']) => {
      const mailbox = mailboxOf(mailboxes, draft);
      if (!mailbox) return;
      await callEntityOperationJson(
        entityTarget(mailbox),
        MAILBOX_OPERATIONS.bulk,
        MailBulkResultSchema,
        { body: { ids: [draft.id], action } },
      );
      await refreshMail(queryClient);
    },
    [mailboxes, queryClient],
  );

  /** Saves one after the other, so that a draft is made once. */
  const save = useCallback(
    (snapshot: Writing) => {
      const work = async () => {
        const mailbox = mailboxOfKey(sendersRef.current, snapshot.state.mailboxKey);
        if (!mailbox) return undefined;
        const held = drafts.current.get(snapshot.key) ?? snapshot.state.draft;
        // A draft can't move: another mailbox chosen, it is made again there.
        const moved = held !== null && mailboxOf([mailbox], held) === undefined;
        const state = { ...snapshot.state, draft: moved ? null : held };
        const { files } = state;
        const report = (sent: number) => {
          if (files.length > 0) setUpload({ key: snapshot.key, files, sent });
        };
        report(0);
        const draft = await saveDraft(state, mailbox, signatureOf(state, mailbox), {
          onCreated: (made) => drafts.current.set(snapshot.key, made),
          onProgress: report,
        }).finally(() => setUpload(undefined));
        drafts.current.set(snapshot.key, draft);
        if (moved) await change(held, 'trash');
        setWriting((current) =>
          current?.key === snapshot.key
            ? {
                ...current,
                state: afterSave(current.state, snapshot.state, draft),
                dirty: current.state !== snapshot.state,
                savedAt: new Date(),
              }
            : current,
        );
        await refreshMail(queryClient);
        return draft;
      };
      const next = chain.current.then(work, work);
      chain.current = next.catch(() => {});
      return next;
    },
    [queryClient, signatureOf, change],
  );

  // Opened before the mailboxes were read: it takes the first once they are.
  useEffect(() => {
    const [first] = senders;
    if (!first) return;
    setWriting((current) =>
      current && current.state.mailboxKey === ''
        ? {
            ...current,
            state: { ...current.state, mailboxKey: entityKey(first), from: first.data.address },
          }
        : current,
    );
  }, [senders, writing?.key]);

  // Saved by itself once the changes rest.
  useEffect(() => {
    if (!writing?.dirty || writing.sending || !hasContent(writing.state)) return;
    const timer = setTimeout(() => void save(writing).catch(() => {}), AUTOSAVE);
    return () => clearTimeout(timer);
  }, [writing, save]);

  // Leaving while the email uploads would lose it.
  useEffect(() => {
    if (!writing?.sending) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [writing?.sending]);

  const show = useCallback(
    (kind: ComposeRequest['kind'], state: ComposeState, extra: Partial<Writing> = {}) => {
      count.current += 1;
      setWriting({
        key: count.current,
        kind,
        state,
        dirty: false,
        savedAt: null,
        error: null,
        sending: false,
        linkless: [],
        ...extra,
      });
    },
    [],
  );

  /** Closes, keeping what was written. */
  const close = useCallback(async () => {
    const current = latest.current;
    if (!current || current.sending) return;
    setWriting(undefined);
    current.onClose?.();
    if (!(current.dirty || current.savedAt) || !hasContent(current.state)) return;
    try {
      const draft = current.dirty ? await save(current) : drafts.current.get(current.key);
      if (draft) done({ message: t.compose.draftSaved, undo: () => change(draft, 'trash') });
    } catch (error) {
      fail(error);
    }
  }, [save, done, change, fail, t]);

  const words = useMemo<QuoteWords>(
    () => ({ ...t.compose.quote, formatDate: dates.full }),
    [t, dates],
  );

  const stateFor = useCallback(
    async (request: ComposeRequest): Promise<ComposeState> => {
      const usable = sendersRef.current;
      const last = localStorage.getItem(LAST_SENDER);
      const email = 'email' in request ? request.email : undefined;
      const own = email && mailboxOf(usable, email);
      const asked = request.kind === 'new' ? request.mailbox : own;
      const mailbox =
        (asked && usable.find((one) => entityKey(one) === entityKey(asked))) ??
        usable.find((one) => entityKey(one) === last) ??
        usable[0];
      const key = mailbox ? entityKey(mailbox) : '';
      const from = mailbox?.data.address ?? '';
      if (request.kind === 'new') {
        return {
          ...emptyCompose(key, from),
          to: entriesOf(request.to ?? ''),
          cc: entriesOf(request.cc ?? ''),
          bcc: entriesOf(request.bcc ?? ''),
          subject: request.subject ?? '',
          text: request.text ?? '',
        };
      }
      const body = await queryClient.fetchQuery(emailBodyQuery(request.email));
      const source = {
        mailbox: mailbox as MailboxEntity,
        mailboxKey: key,
        email: request.email,
        body,
        words,
      };
      if (!mailbox) return { ...emptyCompose('', ''), text: bodyText(body) };
      if (request.kind === 'draft') {
        const state = draftCompose(mailbox, key, request.email, body);
        const to = request.to === undefined ? state.to : entriesOf(request.to);
        return request.again
          ? {
              ...state,
              to,
              cc: [],
              bcc: [],
              draft: null,
              forwardOf: request.email.id,
            }
          : { ...state, to, at: request.at ?? null };
      }
      const state =
        request.kind === 'forward'
          ? forwardCompose(source)
          : replyCompose(source, request.kind === 'reply-all');
      return { ...state, text: request.text ?? '' };
    },
    [queryClient, words],
  );

  const open = useCallback(
    (request: ComposeRequest) => {
      void (async () => {
        const current = latest.current;
        try {
          // Another one with words in it is kept first.
          if (current?.dirty && hasContent(current.state)) await save(current);
          const state = await stateFor(request);
          show(request.kind, state, {
            dirty: ('text' in request && Boolean(request.text)) || false,
            ...(request.kind === 'new' && { onClose: request.onClose }),
          });
        } catch (error) {
          fail(error);
        }
      })();
    },
    [save, stateFor, show, fail],
  );

  const send = useCallback(
    async (current = latest.current) => {
      if (!current || current.sending) return;
      const { key, state } = current;
      patch(key, { sending: true, error: null });
      try {
        const draft = await save({ ...current, state });
        if (!draft) throw new Error(t.compose.noMailbox);
        await sendDraft(draft, state.at);
        localStorage.setItem(LAST_SENDER, state.mailboxKey);
        setWriting((now) => (now?.key === key ? undefined : now));
        current.onClose?.();
        await refreshMail(queryClient);
        const sent = { ...state, files: [], keep: draft.data.attachments, draft };
        setWatched((all) => [...all, { draft, state: sent }]);
        const [first] = parseRecipients(state.to[0] ?? state.cc[0] ?? state.bcc[0] ?? '').addresses;
        done({
          message: state.at
            ? t.compose.willBeSent(dates.moment(state.at.toISOString()))
            : t.compose.sentTo(first?.name || first?.address || ''),
          ...(!state.at && { duration: preferences.undoSeconds * 1000 }),
          undo: async () => {
            try {
              await cancelSend(draft);
            } catch (error) {
              if (error instanceof ApiError && error.status === 409) {
                throw new Error(t.compose.alreadyLeft);
              }
              throw error;
            }
            setWatched((all) => all.filter((one) => one.draft.id !== draft.id));
            await refreshMail(queryClient);
            drafts.current.set(count.current + 1, draft);
            show(current.kind, sent);
          },
        });
      } catch (error) {
        const tooLarge = error instanceof ApiError && error.status === 413;
        const reason = tooLarge ? 'large' : error instanceof Error ? error.message : String(error);
        // Sent from under an email: the composer opens to say why.
        if (latest.current?.key !== key) setWriting({ ...current, sending: false, error: reason });
        else patch(key, { sending: false, error: reason });
      }
    },
    [save, patch, queryClient, done, dates, t, preferences.undoSeconds, show],
  );

  const discard = useCallback(async () => {
    const current = latest.current;
    if (!current) return;
    setWriting(undefined);
    current.onClose?.();
    if (!hasContent(current.state)) return;
    try {
      await chain.current;
      const draft = drafts.current.get(current.key) ?? current.state.draft;
      if (draft) await change(draft, 'trash');
      done({
        message: t.compose.discarded,
        undo: async () => {
          if (draft) await change(draft, 'restore');
          drafts.current.set(count.current + 1, draft as EmailEntity);
          show(current.kind, { ...current.state, draft }, { dirty: !draft });
        },
      });
    } catch (error) {
      fail(error);
    }
  }, [change, done, show, fail, t]);

  const addDriveFiles = useCallback(
    async (key: number, files: DriveFile[]) => {
      try {
        const copies = await Promise.all(files.map(copyOfDriveFile));
        setWriting((current) =>
          current?.key === key
            ? {
                ...current,
                dirty: true,
                state: { ...current.state, files: [...current.state.files, ...copies] },
              }
            : current,
        );
      } catch (error) {
        fail(error);
      }
    },
    [fail],
  );

  // Who can't open links is said before sharing.
  const addressKey = writing
    ? [...writing.state.to, ...writing.state.cc, ...writing.state.bcc].join('\n')
    : '';
  const [accounts, setAccounts] = useState<{ for: string; found: Map<string, string> }>();
  const hasFiles = (writing?.state.files.length ?? 0) > 0;
  useEffect(() => {
    if (!hasFiles || !drive || !addressKey) return;
    let live = true;
    const addresses = parseRecipients(addressKey).addresses.map((one) => one.address);
    accountsOf(addresses)
      .then((found) => {
        if (live) {
          setAccounts({
            for: addressKey,
            found: new Map([...found].map(([address, account]) => [address, account.id])),
          });
        }
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [hasFiles, drive, addressKey]);
  const known = accounts?.for === addressKey ? accounts.found : undefined;

  /** The files go to Drive, their readers are let in, the links go under the message. */
  const useLinks = async () => {
    const current = latest.current;
    if (!current || !drive || !known) return;
    patch(current.key, { sending: true, error: null });
    try {
      const uploaded = [];
      for (const file of current.state.files) uploaded.push(await uploadToDrive(drive, file));
      for (const file of uploaded) {
        for (const accountId of new Set(known.values())) await shareToRead(file.target, accountId);
      }
      const links = uploaded.map((file) => `${file.name}: ${file.url ?? ''}`).join('\n');
      setWriting((now) =>
        now?.key === current.key
          ? {
              ...now,
              sending: false,
              dirty: true,
              state: {
                ...now.state,
                files: [],
                text: [now.state.text, links].filter(Boolean).join('\n\n'),
              },
            }
          : now,
      );
    } catch (error) {
      patch(current.key, { sending: false });
      fail(error);
    }
  };

  const answer = useCallback(
    async (email: EmailEntity, text: string, then: 'send' | 'keep') => {
      try {
        const state = await stateFor({ kind: 'reply', email, text });
        if (then === 'keep') {
          const mailbox = mailboxOfKey(sendersRef.current, state.mailboxKey);
          if (!mailbox) return;
          await saveDraft(state, mailbox, signatureOf(state, mailbox));
          await refreshMail(queryClient);
          return;
        }
        count.current += 1;
        await send({
          key: count.current,
          kind: 'reply',
          state,
          dirty: false,
          savedAt: null,
          error: null,
          sending: false,
          linkless: [],
        });
      } catch (error) {
        fail(error);
      }
    },
    [stateFor, signatureOf, queryClient, send, fail],
  );

  const composer = useMemo(() => ({ open, answer }), [open, answer]);
  const mailbox = writing && mailboxOfKey(senders, writing.state.mailboxKey);
  const reply = writing?.state.replyTo !== null && writing?.state.replyTo !== undefined;
  // A draft stays in its mailbox: one reopened, and one already holding files.
  const draft = writing?.state.draft;
  const stays =
    reply || Boolean(draft && (writing?.kind === 'draft' || (writing?.state.keep.length ?? 0) > 0));
  const recipients = writing
    ? parseRecipients([...writing.state.to, ...writing.state.cc, ...writing.state.bcc].join('\n'))
        .addresses
    : [];

  return (
    <ComposeContext.Provider value={composer}>
      {children}
      {writing && (
        <ComposerDialog
          key={writing.key}
          title={t.compose.titles[writing.kind]}
          state={writing.state}
          senders={stays && mailbox ? [mailbox] : senders}
          reply={reply}
          signature={signatureOf(writing.state, mailbox)}
          error={writing.error}
          saved={
            writing.savedAt ? t.compose.savedAt(dates.time(writing.savedAt.toISOString())) : null
          }
          sending={writing.sending}
          upload={upload?.key === writing.key ? upload : undefined}
          onChange={(values) =>
            setWriting((current) =>
              current?.key === writing.key
                ? {
                    ...current,
                    dirty: true,
                    savedAt: current.savedAt,
                    error: null,
                    state: { ...current.state, ...values },
                  }
                : current,
            )
          }
          onSend={() => void send(writing)}
          onSave={() => {
            if (hasContent(writing.state)) void save(writing).catch(fail);
          }}
          onDiscard={() => void discard()}
          onClose={() => void close()}
          onDrive={(files) => void addDriveFiles(writing.key, files)}
          {...(drive && known && known.size > 0 && { onLinks: () => void useLinks() })}
          linkless={
            known
              ? recipients
                  .map((one) => one.address)
                  .filter((address) => !known.has(address.toLowerCase()))
              : []
          }
        />
      )}
      {watched.map((sent) => (
        <SentWatch
          key={sent.draft.id}
          draft={sent.draft}
          onSettled={(error) => {
            setWatched((all) => all.filter((one) => one.draft.id !== sent.draft.id));
            if (error !== null) {
              drafts.current.set(count.current + 1, sent.draft);
              show('draft', sent.state, { error });
            }
          }}
        />
      ))}
    </ComposeContext.Provider>
  );
}

/** Follows an email held: it fails later, or it leaves. */
function SentWatch({
  draft,
  onSettled,
}: {
  draft: EmailEntity;
  onSettled: (error: string | null) => void;
}) {
  const { email, missing } = useEmail({
    providerId: draft.providerId,
    ownerId: draft.ownerId,
    emailId: draft.id,
  });
  const failed = email?.data.sendError ?? null;
  const gone = missing || (email !== undefined && !email.data.draft && !email.data.sending);
  const settle = useRef(onSettled);
  settle.current = onSettled;
  useEffect(() => {
    if (failed !== null) settle.current(failed);
    else if (gone) settle.current(null);
  }, [failed, gone]);
  return null;
}
