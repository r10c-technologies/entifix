# 36. A consumer proves an entifix change before it is released

- Status: Accepted
- Date: 2026-11-30
- Area: platform
- Read when: a consumer needs an entifix change, about to release entifix so that a consumer can try something, setting a new consumer up against a local entifix, or copying the swap scripts from one consumer into another

## Context

A consumer that needs an entifix change has two ways to try it: release it and
install the release, or sync a local build over the installed one with
`dev-sync` (README → "Developing against a consumer"). Releasing first is the
expensive path. Each finding the consumer's suite turns up afterwards is
another release, and a batch of work that touches entifix ends up costing
several releases for one change of mind.

`dev-sync` is the cheap path, but on its own it is the entifix half of a
mechanism. The other half lives in the consumer: a clone of entifix the
consumer owns, so two consumers can work on two branches; a pre-commit guard,
because CI installs the pinned release and a commit that only works against a
synced copy fails there; a runtime input that keeps a synced build out of the
Nx cache; a restore that does not trust `pnpm install --force`; and a loop that
restarts the services a sync changed. The first consumer wrote that half as a
folder of scripts that imported nothing from it, so that it could be copied.
The second consumer would have been the first copy, and every fix after that
would have been made twice.

## Decision

### 1. The consumer's half is a package: `@entifix/swap`

One bin, `entifix-swap`, with six commands: `checkout`, `local`, `registry`,
`status`, `guard` and `fingerprint`. It is tier 0. It depends on nothing, runs
on Node, and reads the consumer only through its repository root (git's top
level), its environment (`ENTIFIX_DIR`, `ENTIFIX_REPO`, `ENTIFIX_REF`) and its
installed `node_modules`. A consumer installs it at the same version as every
other `@entifix/*`, and wires four scripts, its pre-commit hook and one Nx input
(the package README).

### 2. A batch's entifix changes are proven in the consumer, then released once

The order for a batch of work that needs entifix:

1. Branch entifix in the consumer's own clone (`entifix-swap checkout`).
2. Run the consumer's whole suite (lint, typecheck, tests, build, e2e) against
   the synced copy (`entifix-swap local`). Fix what it finds on the same branch.
3. Open one entifix pull request with everything, merge it, and cut one
   release.
4. Put the release back (`entifix-swap registry`), bump the pin, and run the
   suite once more against the release before the consumer commits.

The guard makes step 4 unavoidable: nothing is committed on top of a synced
copy without `ENTIFIX_DEV_SYNC_OK=1`.

## Consequences

- The swap scripts have one copy, versioned and tested with entifix at 100%
  coverage. A consumer still carrying its own copy deletes it when it adopts
  the package.
- The package's name has to exist on npm before the release that first carries
  it can publish it (`tools/release/bootstrap-package.mjs`, ADR 0003).
- A consumer cannot use the package to prove the release that introduces it.
  That first time, it runs the commands from the clone itself
  (`node .entifix/packages/ts/swap/dist/bin.js <command>` after a build).
- Proving a change in one consumer says nothing about another. A change two
  consumers need is synced into both (`ENTIFIX_CONSUMERS` takes several paths)
  before it is released.
