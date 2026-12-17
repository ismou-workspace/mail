# Mail

An app of Ismou. Mailboxes on the platform's own domains (it receives and sends their mail itself, once their DNS records check), mailboxes linked over IMAP and SMTP, and the `mail.mailbox` and `mail.email` entity types, which the Google bridge provides too (Gmail).

- `api/`: its server (Hono, `@ismou-workspace/app-server`), which serves the built web client
- `web/`: its web client (Vite, React, `@ismou-workspace/app-react`, `@ismou-workspace/ui`)
- `contracts/`: `@ismou-workspace/mail-contracts`, its entity types (published on npm for the apps using them) and its own API's DTOs (`./api`, or the root)
- `ismou-app.json`, `icon.svg`: how the marketplace shows it (`pnpm package` adds its bundle)
- `Dockerfile`: to run it on a server of its own

Each document lives in one repository, never copied: link to it. The platform's documentation (architecture, conventions, design system) is the SDK's: https://github.com/ismou-workspace/sdk/tree/main/docs. Read it before changing anything: its conventions are binding. This app's own documentation: `docs/mail.md`.

## UI in one breath

The app only assembles `@ismou-workspace/ui` components; anything visual used twice, or missing a feature, goes into the design system (the SDK), never into a one-off here. Spacing comes from `Stack` / `Inline` gaps, never from margins. Tailwind's scale only, no arbitrary values, no workaround styling.

## Toolchain

Node 26 LTS (`.node-version`), pnpm 11. On this Windows machine Node 26 isn't the default. In Git Bash, `source ../scripts/env.sh` (the workspace folder's) puts it first, and pnpm works; in PowerShell, prefix commands with:

```powershell
$env:PATH="$env:APPDATA\fnm\node-versions\v26.14.0\installation;$env:PATH"
```

The workspace folder also has `scripts/status.sh` (every repository's state), `scripts/ship.sh` (push `main`, then the tag) and `scripts/bump-catalog.sh`; see its `CLAUDE.md`.

## Commands

- `pnpm install`
- `pnpm dev`: the API (4700) and the web client (http://localhost:5180, proxying the API) in watch mode. It needs the core: run `pnpm dev` in the core's repository too. An unenrolled app offers to enroll it: its button opens the review in the core
- `pnpm typecheck` / `pnpm test` / `pnpm lint` / `pnpm format`
- `pnpm build`, then `pnpm start`: the built server (`PUBLIC_URL`, `CORE_URL`)
- `pnpm package` (after `pnpm build`): its marketplace bundle and package file, in `dist/`
- `pnpm --filter @ismou-workspace/mail-api db:generate`: generates migrations after changing entities

## Good to know

- Biome also formats Markdown: run `pnpm format` before `pnpm lint`, docs included.
- Apps never know each other: other apps' entities come through the core. An app may use the entity types another publishes (`@ismou-workspace/<app>-contracts`).
- The platform's packages come from npm (`@ismou-workspace/*`, versions in `pnpm-workspace.yaml`'s catalog): a change to them goes to the SDK first and is released. `.github/workflows/sdk-refresh.yml` takes releases within the catalog's ranges by itself, hourly, and releases the result as a patch version (calling `release.yml`: a tag pushed with `GITHUB_TOKEN` triggers no workflow), without publishing the entity types again: npm trusted publishing knows `release.yml` only, as the workflow started; a release out of a range is bumped in the catalog by hand.
- Releasing: set the version in `ismou-app.json` and `contracts/package.json`, commit, then tag it (`v0.2.0`) and push the tag (see `README.md`). How a change crosses repositories, and what to check before publishing: the SDK's [releasing](https://github.com/ismou-workspace/sdk/blob/main/docs/conventions/releasing.md).
- Unlike the platform's other repositories (SHA-256), this one is a SHA-1 repository: its workflows check it out with `--object-format=sha1`.
