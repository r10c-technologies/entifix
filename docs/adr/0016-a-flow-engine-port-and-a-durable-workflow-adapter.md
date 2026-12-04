# 16. A flow engine port, and a durable workflow adapter that interprets the pinned slip

- Status: Accepted
- Date: 2026-10-28
- Revised: 2026-10-29 by the #119 interpreter — `signalCorrelated`, an explicit compensation walk, and `DurableDeferred.raceAll` for timed waits
- Revised: 2026-10-29 — step bounds are overridable per participant (`dialsFor`), and journaled states are counted
- Revised: 2026-11-04 — a step may be guarded on a wait's outcome, a wait's timeout answers an outcome or strands the flow, and `signalCorrelated` resolves the wait from the correlation and the outcomes it declares
- Revised: 2026-11-04 — slip grammar 2: a wait past the commit point announces `flow.waiting`, so a caller whose write landed at the pivot is not held pending while the flow waits days for someone else; grammar-1 flows finish under grammar 1
- Revised: 2026-11-30 — slip grammar 3: a step that fails past the commit point rolls forward on a durable clock and strands when its bound is spent. As first written, `SuspendOnFailure` and `suspendedRetrySchedule` were said to resume it; neither ever ran (the option was provided to the step rather than read from the workflow, and a detached start never reads the schedule), so a suspended flow stayed suspended with nothing to wake it (#356)
- Revised: 2026-12-02 — slip grammar 4: before and at the commit point, a step whose call failed for a technical reason is asked again under its own key until its participant answers, and the walk goes on from that answer; an undoing that fails that way is tried again on a durable clock before the flow stops `failed`. Until then a lost answer was treated as nothing done: a claim's write stayed behind, and a pivot that landed would have been compensated — found by r10c's live pass killing a participant mid-flow
- Revised: 2026-12-02 — a flow's ending (`flow.stranded`, `flow.failed`) is announced at the version past every step's, as `flow.completed` always was; it shared its step's ordinal with the `flow.suspended` or `flow.waiting` before it, so a projection keeping the newest version read a stranded flow as suspended forever
- Revised: 2026-12-03 — a participant finishes a keyed write whose caller went away and remembers its answer (`requireIdempotencyKey`), so the resolve replays it; interrupted with its caller, it left the key in flight until it expired, and a runner killed mid-claim had every resolve told `idempotencyKeyInFlight` until the step's bound was spent — found by r10c's live pass killing a runner mid-adjustment
- Revised: 2026-12-04 — slip grammar 5: a step no call of which can have left this process (an open breaker, a full bulkhead, a refused connection) is not in doubt, and what ran before it is undone; grammar 4 stopped such a flow `failed` and left its claim held — found by r10c's live pass killing the refund's participant under a counter return (r10c #824)
- Revised: 2026-12-04 — a compensated flow's `flow.failed` says so (`compensated: true`), so a projection of the bus can tell a flow that left nothing behind from one stopped half-way; both had read `failed` to every reader but the engine's own status store — found by r10c's live pass
- Area: adapters
- Read when: running a multi-step flow, deciding where a flow survives its process dying, adding a wait, a child flow or a join to a flow, bumping the `effect` pin, or about to import `effect/workflow` or `effect/cluster`

## Context

The saga runner (`packages/ts/transactions/src/engine/run-saga.ts`, with
`resume-sweep.ts` and `run-transaction.ts` beside it) is entifix's own
orchestration engine. It interprets a `SagaDefinition` imperatively, keeps its
own compensation bookkeeping, retries after the pivot in a hand-written loop
(`run-saga.ts:290-320`), and survives a crash only because a host-run sweep
resumes instances from their stored record. It has no waits, no child flows and
no joins, and the routing slip of
[ADR 0015](0015-composed-flows-and-use-case-resolution.md) needs all three: a
cash-on-delivery order waits days for a courier, and a refused delivery starts a
refund as a flow of its own.

`effect` 4 ships a durable workflow engine (`effect/workflow`) and a sharded
runtime for it (`effect/cluster`: `ClusterWorkflowEngine`, `SqlMessageStorage`,
`SqlRunnerStorage`, `SingleRunner`, `SocketRunner`). Every one of those modules
is marked `@stability unstable`, and `ClusterWorkflowEngine` had four
concurrency defects between September and October 2026, all closed before
4.0.6.

## Decision

### A port in `@entifix/transactions`, an adapter in a new package

`FlowEngineTag` sits at `@entifix/transactions` `.`:

- `start(slip, idempotencyKey) → { flowId }`, idempotent on the key;
- `status(flowId)`, `signal(flowId, token, outcome)`, `interrupt(flowId)`;
- `signalCorrelated(correlation, { outcome, … })`, for a sender that knows what
  a wait is correlated with — the order a delivery follows — and neither the
  flow nor the wait's step name;
- typed failures.

There is deliberately **no `await`**. A caller settles by push, from the
`flow.*` events below, never by holding a request open on a flow.

The durable adapter is a new **tier-2** package, `@entifix/workflow`, over
`effect/workflow` and `effect/cluster`. Its storage and its runner transport are
**optional peers behind subpaths**, as
[ADR 0001](0001-the-tier-contract-and-the-host-seam.md) requires of any
capability a tier must be adoptable without:

| Subpath                           | Optional peer           |
| --------------------------------- | ----------------------- |
| `@entifix/workflow/postgres`      | `@effect/sql-pg`        |
| `@entifix/workflow/socket-runner` | `@effect/platform-node` |

**`effect/workflow` and `effect/cluster` are imported nowhere else.** The
unstable surface is contained in one package, so an `effect` bump that changes
it changes one package.

### One interpreter over the pinned slip

The adapter holds one generic interpreter — one `Workflow.make` whose payload is
the slip, branching on `slipVersion` — not one workflow per flow:

- **Each step is an `Activity`** named `segment:step`. Its idempotency key,
  `<flowId>:<step>`, travels to the participant as `Idempotency-Key`.
- **Before and at the commit point**, a refusal undoes the steps that
  succeeded, in reverse, each undoing an Activity of its own keyed
  `<flowId>:<step>:compensation`, and the flow ends `compensated`; a fan-out
  undoes only the calls that succeeded. The walk is explicit rather than
  `Workflow.withCompensation`, because a failing undoing has to stop the flow
  `failed` at that step, and a finalizer cannot say which step it was.
- **Doubt is resolved before anything is undone** (grammar 4). A call that
  failed for a technical reason — a timeout, a participant gone mid-call — may
  have landed with its answer lost; undoing what ran before it would then
  leave its write behind, and a pivot that landed would be rolled back with
  the money taken. So before and at the commit point such a step is
  dispatched again, after a `DurableClock` of `resumeAfterMs`
  (`resolve:<step>#<n>`), as `<step>:action#<n>` under the same participant
  idempotency key, until it answers: a participant that did it replays its
  answer, and the walk goes on from it as if it had come the first time. A
  refusal is compensated as any refusal is. When `stepBoundMs` is spent with
  no answer, the flow stops `failed` at that step, undoing nothing, for a
  person to look at. An undoing that fails for a technical reason is tried
  again the same way (`undo:<step>#<n>`, `<step>:compensation#<n>`), so a
  participant away for a moment does not leave its write behind; only a
  refusal, a defect or a spent bound stops the flow `failed`. A participant's
  action therefore has to be idempotent on its key, which every step already
  was, and has to finish a call whose caller died: the service shell's
  `requireIdempotencyKey` runs a claimed request to its answer detached from
  the connection, so the dispatch after a runner's death replays what the
  dead runner's call did instead of being told it is still in flight. Grammars 1 to 3 keep the walk their flows were journaled under.
- **A call that never left is not in doubt** (grammar 5). Grammar 4 treated
  every technical failure as a possible landing, so a pivot whose participant
  was simply down — its port refusing connections, its breaker open — stopped
  the flow `failed` with what ran before it still standing: a claim nothing
  would ever release. Yet some failures prove the participant never saw the
  request. An open breaker or a full bulkhead refused it in this process, and
  the HTTP participant client answers `Unavailable({ sent: false })` when the
  socket error comes before a byte is written (`ECONNREFUSED`, `ENOTFOUND`,
  `EAI_AGAIN`, `ENETUNREACH`, `EHOSTUNREACH`, or a URL or body that could not
  be built); `neverSent` in `@entifix/transactions` names the three. Inside
  one step, an attempt that failed any other way, or that a bound cut off on
  the wire, marks the step as possibly reached, and its last failure is then
  reported as a plain `unavailable`; the resolve loop keeps the same mark
  across dispatches. A step none of whose calls was ever sent is undone as a
  refusal would be — what ran before it compensated, the flow `compensated` —
  and only one that may have landed stops the flow in doubt. A compensated
  flow is still announced as `flow.failed`, since its caller's write did not
  happen and the failure says why, and the event carries `compensated: true`
  so a reader that only hears the bus can say the flow left nothing behind. A step's own
  bound ending is a timeout, never unsent, since an attempt was on the wire
  or about to be.
- **After the commit point** the flow rolls forward, never back, and it does
  so inside the walk rather than through the engine's suspension (grammar 3).
  A technical failure — a breaker open, a bulkhead full, a timeout, a
  participant down — records `suspended` and announces `flow.suspended` once;
  a `DurableClock` waits `resumeAfterMs`, and the step is dispatched again as
  a new Activity, `<step>:action#<n>`, under the same participant idempotency
  key, so a replay reads each run's own answer instead of the first failure.
  When it answers, the record says `running` again and the walk goes on. When
  `stepBoundMs` is spent — counted as the `resumeAfterMs` waits that fit in it,
  so a replay walks the same number — the flow strands: `stranded`,
  `flow.stranded` carrying the last failure, and a person decides. A business
  refusal or a defect there strands at once, since waiting does not change an
  answer. The engine's own `SuspendOnFailure` is not used: it needs an
  explicit `resume`, and a resumed run would replay the journaled failure.
  Grammars 1 and 2 keep the walk their flows were journaled under, which ends
  a run failing past the commit point with the record left `suspended`.
- **Bounds.** A step is bounded per attempt (`attemptTimeoutMs`), per run
  (`stepTimeoutMs`, retries included) and, past the commit point, as a whole
  (`stepBoundMs`, with `resumeAfterMs` between runs). Every bound is a dial with
  a host default, and `dialsFor(participant)` overrides them per participant —
  a payment provider and a stock ledger do not answer on the same clock, and
  one bound for both is wrong for at least one of them. `resumeAfterMs` should
  be no shorter than the participant's breaker stays open, or the next run
  meets the same open breaker.
- **Waits** are a `DurableDeferred`, addressable through `signal` or, by the
  step's `correlation` parameter, through `signalCorrelated`. A wait that names
  a timeout races the deferred with `DurableClock.sleep` through
  `DurableDeferred.raceAll`, whose winner is journaled — a plain
  `Effect.raceFirst` inside a workflow re-runs the race on resume and can pick
  the other branch.
- **A wait declares its outcomes, and a later step may be guarded on them.**
  A slip is composed once, so `when` cannot see what a courier reports days
  later. A `wait` fragment names the values a signal's `outcome` may take; a
  recipe step or stage carries `on: { wait, outcomes }`, pinned as the step's
  `guard`; and the interpreter skips a guarded step whose wait answered
  otherwise — or was itself skipped — recording nothing, so a replay decides
  the same from the journaled answer. The validator refuses a guard that names
  no earlier wait, or an outcome that wait is never answered with.
- **A timeout is an outcome or a strand.** A wait's `onTimeout` parameter makes
  its timeout answer `{ outcome }` — a branch like any other — or `'strand'`
  it: the flow ends `stranded`, announces `flow.stranded` and is never retried,
  because nothing left in it can act on its own and the next move is a
  person's. A wait naming neither fails as before, which past the commit point
  is a technical failure and rolls forward like any step's (grammar 3).
- **A correlated signal finds its wait.** Parking records the wait's step and
  outcomes beside its correlation, so `signalCorrelated` needs no step name. No
  flow parked under the correlation is `FlowNotFound` — retryable, since a
  sender's report can arrive before the flow reaches its wait — and an outcome
  the parked wait does not declare is `FlowSignalRejected`, so a report meant
  for a later wait is never taken by an earlier one.
- **Child flows** are correlated by the order id; **per-vendor joins** run a
  stage's segments at once, bounded by a `concurrency` dial, before a shared
  pivot, and the earliest failing step decides.
- **No retry outside the Activity.** Each call is wrapped by the breaker, the
  bulkhead and the retry budget of
  [ADR 0017](0017-circuit-breaker-and-bulkhead-ports.md) and
  [ADR 0014](0014-retry-once-at-the-layer-above-under-a-budget.md).

### Flow events leave through an outbox

`flow.started`, `flow.waiting`, `flow.completed`, `flow.failed`,
`flow.suspended` and `flow.stranded` are written by an idempotent `announce` Activity into a **SQL outbox** in the workflow
store, with event id `<flowId>:<step>`, `correlationId = flowId`, the flow as
aggregate and the step ordinal as version. They reach the bus through the relay
of [ADR 0018](0018-one-outbox-ordered-per-aggregate.md), like any other domain
event.

`flow.waiting` is announced only at a wait **past the commit point**, from slip
grammar 2. Before the pivot nothing the caller asked for has landed, so a wait
there says nothing; after it the caller's write is committed and what the flow
waits on — a courier's report, a person — is someone else's. Grammar 1 does not
announce it, because adding an Activity to a walk changes the command sequence
its in-flight flows were journaled under: the new behaviour is a new
`slipVersion`, with its own recorded journal, and the old one stays as it was.

Every state the interpreter journals is also counted, as
`entifix_flow_states_total` by state and source, inside the Activity that
records it — so a replay never counts twice, and `suspended` is a series a host
can alert on without reading the outbox.

### Gates every interpreter change and every `effect` bump

- **A chaos suite** runs against a real Postgres with two `SocketRunner`
  processes: a deferred completed during suspension, a durable race with a
  parked sibling, a runner killed mid-step and resumed once on the other, resume
  after a full restart, a double delivery of an Activity result, a concurrent
  `start` with one key.
- **Journal replay**: a recorded journal per `slipVersion` replays to the same
  command sequence, and a `slipVersion` with no journal fails.
- CI runs both on every change to `packages/ts/workflow` and on every change to
  the `effect` pin.

### A host runs at least two runners

Every host runs **≥ 2 runners**, so a runner dying is the normal case the
engine is exercised under rather than a disaster path tested once. A runner
that serves no HTTP boots through `makeWorker` from
`@entifix/service-shell/runtime`, under the same registries and shutdown drain
as a service.

## Consequences

- The tier register gains `@entifix/workflow` at tier 2 with the two optional
  peers above; a hard dependency on `@effect/sql-pg` fails `@entifix/tiers`.
- The saga runner, the resume sweep and the single-step engine have no
  successor in entifix once a host has moved; they are deleted in
  [#127](https://github.com/r10c-technologies/entifix/issues/127).
- A fake in-memory engine with compensation and suspension semantics, and a
  `flowEngineContract` suite every adapter runs, sit in `@entifix/testing-unit`.
- **Checks:** an import-containment lint for `effect/workflow|cluster` with a
  planted violation, `flowEngineContract`, the chaos suite and the replay spec.
- **Accepted risk:** the engine is `@stability unstable`. The containment and
  the two gates are what make that acceptable; dropping either is a reason to
  revisit this record.
