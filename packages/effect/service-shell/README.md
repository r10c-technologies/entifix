# @entifix/service-shell

The skeleton of an Effect HTTP service. `makeService` takes a router and the Layer that satisfies it — a missing dependency is a compile error — and adds the server, logging, OpenTelemetry, `/api/health`, the served entity metadata and graceful shutdown.

An endpoint is guarded by its descriptor's `guard` — the session, organization, crossing or fleet guard — which asks the `PolicyDecision` port from `@entifix/authz`. Hiding a navigation item protects nothing; the route guard does.

## Install

```sh
pnpm add @entifix/service-shell effect
# to run the service:
pnpm add @effect/platform-node
# for telemetry:
pnpm add @opentelemetry/api @effect/opentelemetry @opentelemetry/sdk-trace-base @opentelemetry/sdk-metrics @opentelemetry/exporter-trace-otlp-http @opentelemetry/exporter-metrics-otlp-http @opentelemetry/context-async-hooks
```

## Entry points

| Import                                 | What it holds                                                                                                                                                                                                                                                                                                                                                                                              |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@entifix/service-shell`               | What an API is written against: `entityApi` (the entity routes, `$facets` over the host's `EntityFacetCounterFactoryTag`, and `$metadata`), `buildApi`, `serviceApi` and `serviceOpenApi` (a service's API and its OpenAPI document, built without a server), the endpoint guards (`SessionGuard`, `OrganizationGuard`, `CrossingGuard`, `FleetGuard`, `IdempotencyGuard`), `respond` and the SSE response |
| `@entifix/service-shell/runtime`       | Running a service: `makeService`, `makeServerLayer`, `makeWorker` (a process with no HTTP server — a second runner), `loadRemoteConfiguration`. Needs `@effect/platform-node`                                                                                                                                                                                                                              |
| `@entifix/service-shell/observability` | `makeObservabilityLayer` and the OpenTelemetry wiring. Needs `@effect/opentelemetry` and the OpenTelemetry SDK packages                                                                                                                                                                                                                                                                                    |
| `@entifix/service-shell/testing`       | `serveTestService`, a service on an ephemeral port for a spec                                                                                                                                                                                                                                                                                                                                              |

A member's grants beyond their role reach every guard, `$metadata` and verb through `PrincipalGrantsTag`: optional, and resolved once per request into `RequestPrincipal.grants` when the host binds it.

The runtime and observability halves are optional peers: a package that only declares routes installs neither. The configuration service's URL and credential, and the header and secret that gate `GET /api/$service`, are values the host passes — `loadRemoteConfiguration({ url, headers })` and `makeService({ description: { header, token } })`.

---

Tier 4 (app framework) of entifix — a package depends only on its own tier or below. See [the tiers](https://github.com/r10c-technologies/entifix#the-tiers-and-what-you-are-allowed-to-install). MIT licensed.
