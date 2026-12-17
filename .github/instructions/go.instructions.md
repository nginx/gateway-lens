---
description: "Go backend conventions for gateway-lens: style, error handling, tests, controller-runtime architecture, topology, HTTP server."
applyTo: "**/*.go"
---

# Go Conventions

## Style

- Follow `golang-standards/project-layout`; all code lives under `cmd/` and `internal/` (no `pkg/`).
- One `import (...)` block, grouped: standard library, third-party, internal.
- Group adjacent same-type params and keep them together in the signature: `f(listenAddress, basePath string, namespaces []string)`, not a slice between two strings. Reorder the signature, not the call sites.
- Small, straightforward functions; inline error checks (`if err := f(); err != nil`) where readable. `noinlineerr` is disabled for this reason.
- Lint config (`.golangci.yml`) is strict; keep `make lint` at 0 issues. Watch for `unparam` (a param always passed the same value) and `goconst` (repeated literals, including in tests).

## Errors

- Messages are lowercase with no "error" prefix: `"syncing: %w"`, not `"error syncing: %w"`.
- Same package: return errors bare. Across package boundaries: wrap with distinct context that doesn't repeat the inner message.
- Don't wrap `ctx.Err()` with "context error:".
- Sentinels are package-private `errFoo` unless an external consumer needs them.
- `wrapcheck` requires wrapping errors returned from interface methods; give real context, not just `%w`.

## Tests

- Standard `testing` plus Gomega with dot import (`. "github.com/onsi/gomega"`), `g := NewWithT(t)`.
- Prefer table-driven tests, and prefer adding a case to an existing table over a new test function.
- Never `time.Sleep` or hand-rolled `select`/`time.After`; use `Eventually`/`Consistently`. For handler-entry sync, use a buffered channel signalled from an `onHandle` callback and assert with `Receive()`.
- External `_test` packages reach internals through a same-package `export_test.go` (see `internal/k8s/manager/`, `internal/k8s/resources/`, `internal/app/`). Use this for test-only overrides such as `SetSSEKeepAliveIntervalForTest`.
- HTTP server tests listen on `127.0.0.1:0` and discover the address via `Addr()` + `Eventually`.
- Tests call `t.Parallel()`, and `http.Server.Shutdown` waits on active connections from every test in the process. To avoid misattributed shutdown timeouts:
  - Drain every response body before closing: `_, _ = io.Copy(io.Discard, resp.Body)`.
  - Close long-lived SSE bodies explicitly before `cancel()`, and also `defer` a close as a safety net for early assertion failures.
- Flakes: reproduce with `go test ./internal/app/... -count=50` (no `-race` needed), then confirm with `-race -count=20`.

## Runtime Architecture

- The controller-runtime manager owns the lifecycle. The root command always creates the manager, registers resource controllers, adds the resources runnable and `app.HTTPServerRunnable`, then starts it. There is a single runtime mode; don't add mode flags or config structs.
- `internal/k8s/framework/` stays resource-agnostic. Kind-specific listing and projection belong in descriptors in `internal/k8s/resources/descriptors.go`.
- Kubeconfig loading is delegated to controller-runtime (`GetConfig`). The root command only bridges its registered Go `kubeconfig` flag into Cobra via `AddGoFlag`; don't parse kubeconfig yourself.
- `--namespaces` maps to `cache.Options.DefaultNamespaces`. Cluster-scoped kinds (GatewayClass, Namespace) stay visible.
- Policy CRDs are discovered at runtime by the `gateway.networking.k8s.io/policy` CRD label and stored as unstructured objects.
- Logging goes through the logger; no `io.Writer` is threaded into runtime code (only into Cobra output and `version`).

## Topology (`internal/topology`)

- Snapshot assembly is deterministic (sorted nodes and edges) so outputs and tests are stable.
- `baseSnapshotBuilder` fields hold only cross-phase accumulated state (`nodes`, `edges`, `nodeSet`, `listenersByGateway`). Inputs needed within one call subtree (`services`, `endpointSlices`, `namespaceLabels`) are plain function parameters.
- `TranslateGatewayAPI` step order matters: readiness and missing-reference steps run last and only annotate nodes that earlier route steps created. Don't create nodes for unreferenced Services.
- Never write synthetic `Condition`s. Use `Diagnostic` (via `appendNodeDiagnostics`) for gateway-lens observations, and emit one only when there's a problem.
- Test helpers in `translate_test.go`: cross-namespace or cluster-scoped edges need explicit refs; don't force them through a helper that shares one namespace across both endpoints.

## HTTP Server (`internal/app`)

- With `--base-path`, all dashboard routes are registered under the prefix. `/healthz` is always at the root because kubelet probes hit the Pod directly. The bare prefix gets a 307 redirect to the trailing-slash form from `ServeMux`.
- `normalizeBasePath` checks the raw input for scheme/host before adding a leading slash (otherwise `http://evil.com/x` becomes a harmless-looking path) and rejects whitespace, `?`, and `#` (whitespace would panic `ServeMux` pattern parsing).
- SSE (`/events`): subscribe to the reader before flushing headers (the client may trigger a change the moment `Do()` returns), and send a `: keep-alive` comment every `sseKeepAliveInterval` so port-forwards and proxies don't reset idle streams.
- All endpoints are GET-only (`requireGET`, 405 otherwise).
