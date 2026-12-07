# Mail

Mailboxes on your own domains, and every other one linked over IMAP or through Gmail; the `mail.mailbox` and `mail.message` entity types. An app of [Ismou](https://github.com/ismou-workspace/core): see [`docs/mail.md`](docs/mail.md), and the platform's documentation in [the SDK](https://github.com/ismou-workspace/sdk/tree/main/docs).

## Install

In Ismou › Admin › Marketplace, add this repository (`https://github.com/ismou-workspace/mail`) and install Mail. Or run it on a server of its own, `ghcr.io/ismou-workspace/mail` (`PUBLIC_URL`, `CORE_URL`, a volume on `/data`), and enroll it from its address in Admin › Applications.

## Develop

Node 26 and pnpm 11, and [the core](https://github.com/ismou-workspace/core) running with its own `pnpm dev`.

```sh
pnpm install
pnpm dev   # http://localhost:5180, proxying its API on 4700
```

Open it: it offers to enroll it in the core. Then:

```sh
pnpm lint && pnpm typecheck && pnpm test
pnpm build && pnpm package   # dist/: its marketplace bundle and package file
```

## Release

Set the version in `ismou-app.json` and `contracts/package.json`, commit, then tag it (`v0.2.0`) and push the tag: its workflow attaches the bundle to a GitHub release, names it in `ismou-app.json` on `main`, publishes its entity types on npm and publishes `ghcr.io/ismou-workspace/mail`.

`sdk-refresh.yml` takes the platform's packages released within the catalog's ranges by itself (hourly): it raises the patch version (`ismou-app.json` and `contracts/package.json`), tags it and releases it as a tag would, but for its entity types on npm (unchanged, and npm trusts only `release.yml` to publish them); cores with automatic updates on install it by themselves. A release out of a range (`0.6.0` for `^0.5.0`) is a deliberate edit of `pnpm-workspace.yaml`'s catalog.

## License

[MIT](LICENSE)
