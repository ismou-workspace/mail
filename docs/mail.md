# Mail

Mail gives each account its mailboxes, read and written in one place: addresses on the platform's own domains, which the app receives and sends itself, and mailboxes kept elsewhere, linked over IMAP and SMTP. It publishes the `mail.mailbox` and `mail.email` entity types (`@ismou-workspace/mail-contracts`), which the Google Bridge provides too, for Gmail.

## Mailboxes

- **Hosted.** An address on a verified domain of the server (`source: 'hosted'`). Its emails lie in the app's store (one file each, `MAIL_STORE_PATH`, by default `store/` beside the database), indexed in its database. Administrators create them for any account, and give them owners; on a domain open to everyone, an account creates its own address in **Settings**.
- **Linked.** A mailbox elsewhere, over IMAP and SMTP (`source: 'imap'`). Its servers are found from its address (autoconfig, then the usual names); both are signed in to before it is saved. Its password is sealed in the database. Providers asking for OAuth only (Gmail, Outlook) are named: Gmail is linked through the Google Bridge instead.
- **Shared.** A mailbox is shared as any entity, through the core: who it is shared with reads it, and may send from it if the share allows it.

A mailbox has its folders, with their roles (`inbox`, `sent`, `drafts`, `archive`, `spam`, `trash`), its sender name (shown with its address on what it sends; the sidebar names mailboxes by their address) and its signature. Drafts and sent emails stay in their folder: nothing moves out of Drafts or Sent, nor into them, and a draft is deleted rather than trashed; a draft opens in the composer. Lists ask a folder (an id, or a role) or a search, page by page (`before`, a date); every provider of `mail.email` answers, and the web client merges them.

## The list

Each row shows its sender's letter (or, in sent and drafts, its first recipient's), who and the subject, and the time; an email with files names them under that line, each with its icon (three at most, then how many more), a click downloading it. Unread, a dot of the primary colour stands before the sender, the sender and subject bold, the time semibold; read, the three in the body weight and the row's content quieter (75%), but for its tint and actions. One email is open at a time, in the reader beside the list; picking is apart: hovering a row's letter shows a check, a click picks it (a white check on the primary colour), and many can be picked for one action. A right-click acts on the picked emails when the row is one of them, offering what applies to all of them; otherwise the row is picked alone first. In the trash, an email is restored or deleted for good, never trashed again, and the list's head offers to empty it. Emails are dragged onto a folder of the sidebar (or a mailbox: its inbox) to move there, the trash trashing them; dragging an email not picked picks it alone first. Drafts and sent emails stay put, and an email moves only within its mailbox.

## The reader

The open email's panel heads with its subject on one line (cut short when long) and the button closing it, then the sender, the date and the recipients. Before its content, a row of icon buttons, each named by a tooltip: on the left what can be done with it (read or unread, flag, archive, move, download, trash), on the right reply, reply all and forward. Its files come next, then its content, across the panel, between separators. Only this menu downloads the email (`.eml`): a row's does not.

## Sending

The mailbox's `send` operation sends an email written at once; a draft is sent by its own `send` operation, maybe later (`at`). Consumers that only know what an email says (an assistant) use the mailbox's plain-words operations instead: `write-draft` (permission `write`) saves a draft and `send-message` (permission `send`, maybe at `at`) sends one, each taking JSON (`to`, `cc`, `bcc`, `subject`, `text`, maybe `from` an alias and `replyTo`); Mail fills the sender (the mailbox's address), the HTML (a blank line starts a paragraph) and everything else. Their input schemas are in the type's `inputs`. Hosted mailboxes queue it:

- **Directly**, to each recipient domain's MX servers (at most 5, 2 addresses each), over STARTTLS when offered, signed with the domain's DKIM key; or **through a relay** (host, port, security, credentials), as the administrator chooses.
- Failures are tried again after 5, 10, 20, 40 minutes... up to 8 hours between tries; after 4 hours the sender is told delivery is late, after 5 days it gives up and the sender gets a bounce. Administrators see the queue (what is still tried, and the recipients not reached yet: a delivered one, or a finished item, no longer shows), retry or cancel an item.

Linked mailboxes send through their own SMTP server, and keep a copy in their sent folder.

The web client shows an email as sent at once, with an **Undo** in the toast for 5 seconds; the email only leaves a second after that (the Undo goes then, should the toast still show).

## Receiving

The app runs its own SMTP server: on `MAIL_SMTP_PORT` (`2525` by default, the host mapping 25 to it). It accepts mail for its hosted addresses only (never relays), checks SPF, DKIM and DMARC (shown on the email: a failing sender is flagged), refuses senders on the blocklists, and files as spam what fails DMARC with `quarantine` or SPF without DKIM.

## Domains

Every account sets up its own domains in **Settings** (unless administrators keep domains to themselves: **Accounts set up their own domains**, in the administration's **Accounts and limits**), and administrators the platform's in **Settings › Administration**, where they see every domain. Setting one up asks only its name: the app makes everything else, and shows the records to publish in a table, as DNS hosts list them: type, name (short, within its zone, or full), value and priority to copy, what each is for and whether it is found; or all of them as a zone file to import. SPF, DKIM and DMARC are TXT records, even where a DNS host offers an SPF type. Its name servers tell where its DNS is managed (Cloudflare, OVHcloud, GoDaddy, Gandi...): the page links there. While the page is open, the records are checked every 30 seconds (every 10 minutes otherwise), a bar counting those found.

Its records are asked of the domain's own name servers, not through a resolver's caches: what is published shows at once, and every check sees the same thing (a CNAME's target, and every name when those servers can't be reached, are asked as usual). Each domain is checked as Gmail requires of a sender:

- **MX** naming the server's hostname;
- **SPF** allowing the server's addresses (or the relay);
- **DKIM**: a 2048-bit key made for the domain, its selector naming the month (`ismou202612`). A rotation publishes a new key beside the old one, then signs with it once its record checks;
- **DMARC**, at least `p=none`;
- **reverse DNS**: the server's addresses naming its hostname, which names them back; and none of them on the main blocklists. These are the server's, which its administrators set: an account is only told whether the server is ready.

A domain is verified once its required records check; only then are addresses created on it. On an account's own domain, its owner creates its own addresses (in **Settings**, or straight from the domain once it is ready); on the platform's, its policy says who: administrators only, or every account its own. A domain's first mailbox receives its `postmaster@` and `abuse@`.

**Who holds a domain.** Its DKIM key, made for each claim, is also the proof: several accounts may claim the same name, and the first whose key is published, which only who manages its DNS can do, keeps it; the other claims go. A domain set up is never claimed again. An account has at most 10 domains; when it goes, its domains go with it, but those still holding others' mailboxes, which become the platform's.

## Server

What needs no one is automatic: the server's name is the host of the app's own address (`PUBLIC_URL`; none when that one is local), its port is `MAIL_SMTP_PORT`, it sends over IPv4 (every server takes it; Gmail refuses IPv6 senders without reverse DNS), its certificate is its own and follows its name, and the blocklists it checks are the main ones.

The administration orders the rest from what every administrator looks at to what only some set up:

1. **Mail server**: its checks, run as the page opens (its name resolving straight to it, not through a proxy such as Cloudflare's, which carries no mail; the reverse DNS of its addresses; port 25 of the host leading to it; port 25 open outward or the relay taking the login; its addresses on no blocklist). Its name, and another one when the app's address can't receive mail (behind a proxy).
2. **Domains** and **Hosted mailboxes**.
3. **Sending**: straight to each recipient's server, or through a relay where port 25 is closed or reverse DNS can't be set.
4. **Accounts and limits**: whether accounts set up their own domains, the recipients a mailbox sends to a day, the largest email.
5. **Delivery queue**.

Each section saves its own settings; what it leaves out stays.

## Live updates

Pages refresh by themselves (see the SDK's [live updates](https://github.com/ismou-workspace/sdk/blob/main/docs/architecture/live-updates.md)). Besides the writes through the core, which report themselves, the server reports:

- **`mail.email`**, within its mailbox: a mail delivered (`created`: from another server, from a mailbox here, a bounce), a draft saved, an email scheduled; some emails at once (`id: null`) for an email sent (now or by the scheduler), a `bulk` change, a folder emptied or deleted, and the hourly cleanup of the trash and the spam. Each comes with **`mail.mailbox`** `updated`, its counts, as does an email changed or deleted through the core.
- **`mail.mailbox`**: made, linked, changed, relinked or deleted (the administration's hosted mailboxes, the links), its link failing or working again, its domain's status changing (whether it sends).
- **Topics** (`MAIL_LIVE_TOPICS`, the roots of the web client's keys): `preferences`, to the account; to every account, `domains` (the domains and what accounts may do), as a domain is added, changed, deleted, a check finds something new or a hosted mailbox comes or goes, and `administration` (the server's settings, the hosted mailboxes, the delivery queue), as an administrator changes them and as the queue fills, is tried and empties.

Changes made outside Ismou (a linked mailbox's server, Gmail) show when the page reads again.

## Reading safely

An email's HTML shows as its own page, its styles (in its head too) over a few defaults of ours: a 14px sans-serif text, margins in line with the reader's head, pictures no wider than the panel, long words wrapping, quotes set apart by a bar; in a sandboxed frame (across the panel, no border) without scripts, forms or frames, under a content security policy letting only its own pictures in. Remote pictures are blocked until asked for: the app fetches them itself (`MAIL_API_PATHS.image`), so senders learn neither the reader's address nor when it reads. **Settings** shows them always, or from chosen senders.

## Running it

Installed from the marketplace, the core runs it inside its own container: port 25 of the host must lead to port 2525 of that container (the core's `deploy/docker-compose.yml` does; with `docker run`, `-p 25:2525`), or no mail comes in. The administration's checks connect to port 25 of the server's name and tell. On a server of its own: `ghcr.io/ismou-workspace/mail` with `PUBLIC_URL`, `CORE_URL`, a volume on `/data` (database, store and key), and port 25 mapped to `2525`.

`SECRET_KEY` seals passwords and DKIM keys; by default, a file beside the database: back it up with the database.
