# Mail

Mail gives each account its mailboxes, read and written in one place: addresses on the platform's own domains, which the app receives and sends itself, and mailboxes kept elsewhere, linked over IMAP and SMTP. It publishes the `mail.mailbox` and `mail.email` entity types (`@ismou-workspace/mail-contracts`), which the Google Bridge provides too, for Gmail.

## Mailboxes

- **Hosted.** An address on a verified domain of the server (`source: 'hosted'`). Its messages lie in the app's store (one file each, `MAIL_STORE_PATH`, by default `store/` beside the database), indexed in its database. Administrators create them for any account, and give them owners; on a domain open to everyone, an account creates its own address in **Settings**.
- **Linked.** A mailbox elsewhere, over IMAP and SMTP (`source: 'imap'`). Its servers are found from its address (autoconfig, then the usual names); both are signed in to before it is saved. Its password is sealed in the database. Providers asking for OAuth only (Gmail, Outlook) are named: Gmail is linked through the Google Bridge instead.
- **Shared.** A mailbox is shared as any entity, through the core: who it is shared with reads it, and may send from it if the share allows it.

A mailbox has its folders, with their roles (`inbox`, `sent`, `drafts`, `archive`, `spam`, `trash`), its sending name and its signature. Lists ask a folder (an id, or a role) or a search, page by page (`before`, a date); every provider of `mail.email` answers, and the web client merges them.

## Sending

The mailbox's `send` operation sends a message written at once; a draft is sent by its own `send` operation, maybe later (`at`). Hosted mailboxes queue it:

- **Directly**, to each recipient domain's MX servers (at most 5, 2 addresses each), over STARTTLS when offered, signed with the domain's DKIM key; or **through a relay** (host, port, security, credentials), as the administrator chooses.
- Failures are tried again after 5, 10, 20, 40 minutes... up to 8 hours between tries; after 4 hours the sender is told delivery is late, after 5 days it gives up and the sender gets a bounce. Administrators see the queue, retry or cancel an item.

Linked mailboxes send through their own SMTP server, and keep a copy in their sent folder.

The web client holds a message a few seconds before it leaves (**undo**, set in **Settings**).

## Receiving

The app runs its own SMTP server: on `MAIL_SMTP_PORT` (`2525` by default, the host mapping 25 to it) until an administrator sets another port. It accepts mail for its hosted addresses only (never relays), checks SPF, DKIM and DMARC (shown on the message: a failing sender is flagged), and asks rspamd and ClamAV when they are set: rspamd's `reject` refuses a message, its other verdicts file it as spam; a virus refuses it. A filter that fails lets the message through: filtering never loses mail.

## Domains

Every account sets up its own domains in **Settings** (unless administrators keep domains to themselves: **Accounts set up their own domains**, in the administration's **Server**), and administrators the platform's in **Settings › Administration**, where they see every domain. Setting one up asks only its name: the app makes everything else, and shows the records to publish, each with its name (short, within its zone, or full) and its value to copy, or all of them as a zone file to import. Its name servers tell where its DNS is managed (Cloudflare, OVHcloud, GoDaddy, Gandi...): the page links there. While the page is open, the records are checked every 30 seconds (every 10 minutes otherwise), a bar counting those found.

Each domain is checked as Gmail requires of a sender:

- **MX** naming the server's hostname;
- **SPF** allowing the server's addresses (or the relay);
- **DKIM**: a 2048-bit key made for the domain, its selector naming the month (`ismou202612`). A rotation publishes a new key beside the old one, then signs with it once its record checks;
- **DMARC**, at least `p=none`;
- **reverse DNS**: the server's addresses naming its hostname, which names them back; and none of them on the main blocklists. These are the server's, which its administrators set: an account is only told whether the server is ready.

A domain is verified once its required records check; only then are addresses created on it. On an account's own domain, its owner creates its own addresses (in **Settings**, or straight from the domain once it is ready); on the platform's, its policy says who: administrators only, or every account its own. A domain's first mailbox receives its `postmaster@` and `abuse@`.

**Who holds a domain.** Its DKIM key, made for each claim, is also the proof: several accounts may claim the same name, and the first whose key is published, which only who manages its DNS can do, keeps it; the other claims go. A domain set up is never claimed again. An account has at most 10 domains; when it goes, its domains go with it, but those still holding others' mailboxes, which become the platform's.

## Server

The administration's **Server** sets the hostname the server greets with and its certificates name, the receiving port, direct sending or a relay, and rspamd and ClamAV. Its checks say what is ready: the hostname resolving, the reverse DNS of its addresses, the receiving port listening (port 25 of the host must lead to it), port 25 open outward (cloud providers often block it: use a relay then) or the relay taking the login, and the addresses on no blocklist.

## Reading safely

A message's HTML shows in a sandboxed frame without scripts, forms or frames, under a content security policy letting only its own pictures in. Remote pictures are blocked until asked for: the app fetches them itself (`MAIL_API_PATHS.image`), so senders learn neither the reader's address nor when it reads. **Settings** shows them always, or from chosen senders.

## Running it

Installed from the marketplace, the core runs it. On a server of its own: `ghcr.io/ismou-workspace/mail` with `PUBLIC_URL`, `CORE_URL`, a volume on `/data` (database, store and key), and port 25 mapped to `2525`.

`SECRET_KEY` seals passwords and DKIM keys; by default, a file beside the database: back it up with the database.
