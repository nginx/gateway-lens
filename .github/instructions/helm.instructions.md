---
description: "Helm chart and deploy manifest conventions for gateway-lens: values docs/schema, RBAC providers, security settings, helm-unittest."
applyTo: "charts/**,deploy/**,scripts/generate-manifests.sh"
---

# Helm Chart Conventions

- `charts/gateway-lens/` is the source of truth. `deploy/*.yaml`, the chart `README.md`, and `values.schema.json` are generated; run `make generate` after any change to templates or `values.yaml`.
- Namespaced resources use `.Release.Namespace`. Cluster-scoped objects (ClusterRole, ClusterRoleBinding) use the `gateway-lens.clusterScopedName` helper (`<namespace>-<fullname>`) so same-named releases in different namespaces don't collide.

## values.yaml

- Line 1 is `# yaml-language-server: $schema=values.schema.json`.
- Every field has a `# --` helm-docs comment. Add a `# @schema` block (type/enum/min/max) when constrained.
- CLI flags are explicit top-level values (`port`, `logLevel`, `namespaces`, `basePath`) rendered by the `gateway-lens.args` helper in `_helpers.tpl`. `extraArgs` is appended last as an escape hatch. New flags get a dedicated value, not just `extraArgs`.
- `image.tag` defaults to `""` so it falls back to `.Chart.AppVersion`.

## RBAC

- The static ClusterRole covers Gateway API and core kinds with `get/list/watch`.
- Implementation-specific CRDs (policies, extensionRef, parametersRef) go in `charts/gateway-lens/providers/<name>.yaml`: a `rules:` list of `{apiGroups, resources}` with no verbs. Users select them via `rbac.providers`; unknown names `fail` the render. Source provider resource lists from the implementation's own granted ClusterRole, not its CRD list. `rbac.extraRules` is the manual escape hatch.
- Each provider file produces a `deploy/manifests-<provider>.yaml` on `make generate`.

## Security

- The ServiceAccount sets `automountServiceAccountToken: false`, but the Pod spec sets it `true` because gateway-lens needs the in-cluster token. Keep both.
- `serviceAccountName` always defaults to the fullname, never the namespace `default` SA, because the ClusterRoleBinding would grant it cluster-wide read.
- Non-root (`runAsNonRoot`, UID/GID 1001), `privileged: false`.
- Probes use `/healthz`, which is never under `basePath`.

## Tests

- helm-unittest suites live in `charts/gateway-lens/tests/*_test.yaml` (one per template, plus `naming_test.yaml` for helpers). Run with `make helm-unittest` (Docker image; `--user` and `HOME=/tmp` are both required on Linux CI).
- Add a case for every new value or template branch. Pin `chart: {version, appVersion}` and `release:` in tests that assert derived names, labels, or image tags; don't depend on the real `Chart.yaml` values.
- If Docker is unavailable, validate with `helm lint charts/gateway-lens` and `helm template`, and report that the unit tests weren't run.
