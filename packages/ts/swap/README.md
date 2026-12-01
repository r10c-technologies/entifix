# @entifix/swap

Run a consumer of `@entifix/*` against a local entifix checkout before it is
released, and put the release back. One command, `entifix-swap`:

| Command                    | Does                                                                                                   |
| -------------------------- | ------------------------------------------------------------------------------------------------------ |
| `entifix-swap checkout`    | clones entifix into `.entifix/` if it is missing, then `pnpm install` inside it                        |
| `entifix-swap local`       | runs entifix's `dev-sync` from that clone: build, copy over the release, rebuild on every save         |
| `entifix-swap registry`    | deletes the synced copies and relinks the release, in a few seconds                                    |
| `entifix-swap status`      | the release, or which packages are synced and from which entifix commit                                |
| `entifix-swap guard`       | refuses a commit while a synced copy is installed; `ENTIFIX_DEV_SYNC_OK=1` lets one through            |
| `entifix-swap fingerprint` | the Nx runtime input that keeps a synced build out of the task cache; prints nothing on the release |

It is how an entifix change is proven in an application **before** it is
released: sync the branch, run the consumer's whole suite against it, and cut
one release for everything the run turned up
([ADR 0036](../../../docs/adr/0036-a-consumer-proves-an-entifix-change-before-it-is-released.md)).

## Setting a consumer up

```jsonc
// package.json
{
  "scripts": {
    "entifix:checkout": "entifix-swap checkout",
    "entifix:local": "entifix-swap local",
    "entifix:registry": "entifix-swap registry",
    "entifix:status": "entifix-swap status",
  },
  "devDependencies": { "@entifix/swap": "<the release every other @entifix/* is on>" },
}
```

- **Every `@entifix/*` at one version from the registry.** A `link:` or `file:`
  specifier resolves `effect` and `react` from entifix's own `node_modules`, and
  two copies of either break identity without an error. The sync copies files
  into the consumer's own store instead, where they resolve the consumer's.
- **`/.entifix/` in `.gitignore`**, and in any tool that walks the tree without
  reading `.gitignore` (ESLint's flat config does not). `checkout` refuses to
  clone into a path the repository would commit.
- **`entifix-swap guard` in the pre-commit hook.** CI installs the pinned
  release, so a commit that works only against a synced copy fails there.
- **`{ "runtime": "node_modules/.bin/entifix-swap fingerprint" }` in the task
  inputs** every cacheable target reads (`sharedGlobals` in Nx). Nx keys an
  installed package on its lockfile version, and a synced copy keeps it; without
  this input a build against the local entifix and a build against the release
  share a cache entry.

`ENTIFIX_DIR` (default `.entifix`), `ENTIFIX_REPO` and `ENTIFIX_REF` configure
`checkout` and `local`. Every consumer checkout — each repository, and each
worktree of one — keeps its **own** clone, so two of them can change entifix on
two branches at once. An entifix branch one consumer needs from another has to
be pushed and fetched like any other branch.

## Restarting services

A Next dev server serves a synced change by itself. A service started by
`@nx/js:node` restarts only on the Nx daemon's file events, and the daemon
ignores `node_modules` — so while `local` runs it polls the synced versions and
touches the `package.json` of every service that runs a changed package. A touch
moves the mtime and no content, so it fires the restart and leaves `git status`
clean. `registry` restarts them too, putting the release back.

- **Which services.** A tracked `package.json` whose `nx.targets.dev.executor`
  is `@nx/js:node` and whose dependencies name a changed package **or any
  entifix package that depends on one**. The dependency graph is read from the
  installed entifix manifests, not from the consumer.
- **When.** Once the synced versions have held still for 1.5s, so a sync of
  every package restarts each service once. Tune with `ENTIFIX_RELOAD_POLL_MS` /
  `ENTIFIX_RELOAD_SETTLE_MS`.
- A consumer with no such service — a static site — restarts nothing.

## Why a copy and not pnpm's own mechanisms

`pnpm install --force` does not undo a sync — pnpm 11's optimistic repeat
install answers "Already up to date" and leaves every copy in place; `registry`
deletes the synced store entries and installs without that shortcut. A git
submodule would record an entifix commit in the consumer's history, and a
workspace glob over the clone would rewrite the lockfile whenever the clone is
present, so CI and a laptop would resolve differently.
