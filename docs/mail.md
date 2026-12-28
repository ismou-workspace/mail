# Mail

Mail gives each account its mailboxes, read and written in one place: addresses on the platform's own domains, which the app receives and sends itself, and mailboxes kept elsewhere, linked over IMAP and SMTP. It publishes the `mail.mailbox`, `mail.email` and `mail.invitation` entity types (`@ismou-workspace/mail-contracts`).

## Mailboxes

- **Hosted.** An address on a verified domain of the server (`source: 'hosted'`). Its emails lie in the app's store (one file each, `MAIL_STORE_PATH`, by default `store/` beside the database), indexed in its database. Administrators create them for any account, and give them owners; on a domain open to everyone, an account creates its own address in **Settings**.
- **Linked.** A mailbox elsewhere, over IMAP and SMTP (`source: 'imap'`). Its servers are found from its address (autoconfig, then the usual names); both are signed in to before it is saved. Its password is sealed in the database. A provider that takes no password any more (OAuth only) is named as one that can't be linked; others, Gmail among them, take an app password. Linked mailboxes, at each check and sending too, reach public addresses only (the autoconfig files as well, redirects included), so the app is no way into the server's own network; an administrator lists the mail servers of that network people may use.
- **Shared.** A mailbox is shared as any entity, through the core: who it is shared with reads it, and may send from it if the share allows it.

A mailbox has its folders, with their roles (`inbox`, `sent`, `drafts`, `archive`, `spam`, `trash`), its sender name (shown with its address on what it sends) and its signature. Drafts and sent emails stay in their folder: nothing moves out of Drafts or Sent, nor into them, but they are trashed like any other. Lists ask a folder (an id, or a role) or a search, page by page (`before`, a date); every provider of `mail.email` answers, and the web client merges them.

## The list

Four places at the top (Inbox, Starred, Sent, Folders), every mailbox at once unless **Display** narrows them to one; Display also filters (unread, with attachment, needing a reply), sets the row height, opens the advanced search and marks everything read. Emails are grouped by day. A row says who, the subject, what didn't leave or is late, and names its files. Folders of the same path, whatever the case, are one in the screens (**Folders**), and stay per mailbox on the servers; filing an email into one its mailbox lacks makes it there.

Every action on emails is undone by its inverse (toast and `Ctrl Z`), but deleting for good, which asks first. Rows are chosen for one action, dragged onto the bar's destinations, or swiped (touch: left to Trash, right to Archive). The right click, the reader's buttons and its menu, and the keys (`R` `T` `F` `E` `S` `U` `V` `Del` `J` `K` `C`, `G` then `I` `S` `E` `F`) act on the same things.

A search is opened as a page: its words in the bar's language (`from:`, `to:`, `in:`, `is:`, `has:`, `after:`, `before:`, and their French), a form over them, and families of results.

## The reader

The subject, then who and when, to whom, and through which mailbox; notices (view-only, a sender who may not be who they claim, a scheduled, held or failed email, a delivery late or failed, pictures held back); the files (previewed, downloaded, saved to Drive); the content; unsubscribing; the rest of the conversation; and the reply in place (on a phone, the composer). A doubtful sender's links ask before opening.

## Sending

A draft is saved (with new files, by its `save` operation, so the composer can show their upload), then held or scheduled by its `send` operation: an email sent now waits the person's **undo time** (8, 15 or 30 s), one sent later (`at`) until then. `cancel-send` takes it back as a draft; once it leaves, it answers `409`. One that can't go when its time comes is a draft again, unread, saying why (`sendError`), with a notification. The composer saves by itself as one writes, keeps the draft when closed, and reopens as it was on undo or on a failure. Files over 25 MB can be shared as Drive links instead, to people with an account here.

Hosted mailboxes queue what they send:

- **Directly**, to each recipient domain's MX servers (at most 5, 2 addresses each), over STARTTLS when offered, signed with the domain's DKIM key; or **through a relay** (host, port, security, credentials), as the administrator chooses.
- Failures are tried again after 5, 10, 20, 40 minutes... up to 8 hours between tries; after 4 hours the email says delivery is late, after 5 days it gives up and the sender gets a bounce. The email carries what is still to deliver (`delivery`). Administrators see the queue, retry or cancel an item.

Linked mailboxes send through their own SMTP server and keep a copy in their sent folder.

## Linked mailboxes

Every 5 minutes (at most 5 at a time), each linked inbox is asked for what is new: a blocked sender's goes to Spam, the others are reported and notified. After a refused sign-in it is tried once an hour only; one that hasn't answered for 24 hours is told of once. A search or a list without a folder looks through the inbox, Sent, Archive and then the other folders, at most 30, and stops after 10 seconds with what it has. A server with no Trash folder gets one when an email is trashed there; drafts and trashed drafts of a linked mailbox live in the app's store.

## Receiving

The app runs its own SMTP server: on `MAIL_SMTP_PORT` (`2525` by default, the host mapping 25 to it). It accepts mail for its hosted addresses only (never relays), checks SPF, DKIM and DMARC (shown on the email: a failing sender is flagged), refuses senders on the blocklists, and files as spam what fails DMARC with `quarantine` or SPF without DKIM.

## Invitations

**Sending.** Another app (Calendar) asks Mail to email an invitation or an answer (`send` on `calendar.invitation`); only the app that wrote it may ask. It leaves at once, from the account's own mailbox: the one of the address asked for, else of the account's email, else the first able to send. The person confirmed it in that app, so it isn't held and has no Undo; it counts in the daily limits and is kept in Sent. Asked twice, it is sent once.

**Receiving.** An email with a `text/calendar` or `.ics` part is marked `invitation` and provided as `mail.invitation`: who it is from, the mailbox's addresses, whether the sender is proven, and whether it may be filed unasked (never from the spam, nor in a Gmail mailbox, where Google does). On arrival, Mail asks Calendar to apply it (`process`), trying again for two days; the card in the email acts the same way by hand. The `.ics` is served as a sandboxed attachment.

**A proven sender.** A single `From`, and DMARC passing or a DKIM signature of its domain over the whole body, as checked by this server on receiving, or an email it sent itself. For a linked mailbox only the signatures can be checked, and Mail checks them itself. An `Authentication-Results` header proves nothing: anyone can write one.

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

- **`mail.email`**, within its mailbox: a mail delivered, a draft saved, an email held, scheduled, cancelled, sent or failed; several at once (`id: null`) for a `bulk` change, a folder emptied or deleted and the hourly cleanup. Each comes with **`mail.mailbox`** `updated`, its counts.
- **`mail.mailbox`**: made, linked, changed or deleted, its link failing or working again, its domain's status changing.
- **Topic `preferences`** (`MAIL_LIVE_TOPICS`), to the account.

Changes made outside Ismou (a linked mailbox's server) show when the page reads again.

## Settings

The core draws them (**Settings › Apps › Mail**) from what the app serves (`api/src/modules/settings-pages/`): for an account, its mailboxes and domains, the undo time and signed replies, blocked senders and whose pictures show; a page per mailbox (name, signature, password, share) and per domain (its records); for administrators, the server, its queue, every domain and hosted mailbox, and the limits.

## Tools

Artemis and automations use the types' tools: `write_draft`, `send`, `reply`, `send_draft`, `cancel_send`, `mark_read`, `star`, `move`, `archive`, `trash`, `restore`, `unsubscribe`, `create_folder`, `delete_folder`. Nothing is sent without the person's say; what a tool sends is held and undone like anything else.

## What leaves the server, and when

- **Sending**: the email to its recipients' servers, or the relay; with a linked mailbox, to its SMTP server.
- **Linked mailboxes**: their IMAP server, at each check and each reading; the autoconfiguration addresses of the domain when one is added.
- **Remote pictures**: only when the reader asks or chooses to show them, fetched by the app, not by the browser.
- **Unsubscribing**: one request to the list's address (one-click), or an email it names; a website only when the person opens it.
- **DNS**: a domain's name servers, a mail server's MX records and the blocklists.
- **Invitations**: to Calendar, on the same server, through the core. No model reads any mail.

## Reading safely

An email's HTML shows as its own page, its styles (in its head too) over a few defaults of ours: a 14px sans-serif text, margins in line with the reader's head, pictures no wider than the panel, long words wrapping, quotes set apart by a bar; in a sandboxed frame without scripts, forms or frames, under a content security policy letting only its own pictures in: it names each address the app wrote, so nothing the sender's styles or attributes name is loaded, the app's own image proxy included. Remote pictures are blocked until asked for: the app fetches them itself (`MAIL_API_PATHS.image`), so senders learn neither the reader's address nor when it reads. **Settings** shows them always, or from chosen senders.

## Running it

Installed from the marketplace, the core runs it inside its own container: port 25 of the host must lead to port 2525 of that container (the core's `deploy/docker-compose.yml` does; with `docker run`, `-p 25:2525`), or no mail comes in. The administration's checks connect to port 25 of the server's name and tell. On a server of its own: `ghcr.io/ismou-workspace/mail` with `PUBLIC_URL`, `CORE_URL`, a volume on `/data` (database, store and key), and port 25 mapped to `2525`.

`SECRET_KEY` seals passwords and DKIM keys; by default, a file beside the database: back it up with the database.
