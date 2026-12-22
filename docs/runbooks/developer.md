# Find and diagnose CareFlow

For a searchable local portal with the full Cloud API definition, build history and scoped workload status, follow the [Backstage guide](backstage.md).

Start at the [environment directory](../generated/environments.md). It works without credentials. Use the CLI from the repository root after `pnpm install --frozen-lockfile`. Discovery reads local tools and live status on demand. Keep terminal output and JSON private because they can include private hostnames. The commands do not change credentials, switch clusters, start services or write reports.

| Goal | Command | What to expect |
|---|---|---|
| Find available links | `pnpm dev:links` | Local, Dev and published previews, grouped by source |
| Find local ports | `pnpm dev:links --env local` | Web and API configuration plus running observation labs |
| Get machine-readable Dev links | `pnpm --silent dev:links --env dev --json` | A JSON object with links, warnings and unresolved host labels |
| Check a PR | `pnpm dev:links --env preview` | Web and Swagger for active, published preview heads |
| Diagnose Dev | `pnpm dev:doctor` | Tailscale, Kubernetes, desired and ready replicas, HTTP status and response time |
| Diagnose the local lab | `pnpm dev:doctor --env local` | Probe the configured Web and API and any discovered observation services |

## How to read the results

- **Configured** links are candidates. The local API uses `PORT`, then the root `.env`, then the [example](../../.env.example). If Vite chooses another port, set `CAREFLOW_WEB_PORT` to the port it printed. Run `pnpm cloud:observe` to exercise a disposable dashboard. Docker discovery selects loopback bindings for active lab projects.
- **Ingress** links come from the three [approved routes](../../infra/tailscale/ingress/services.yaml) in the careflow namespace. The CLI accepts the Sydney sandbox EKS ARN from the current context or `CAREFLOW_KUBE_CONTEXT`. Point `KUBECONFIG` at your existing private file if needed. Without cluster access, the Tailscale CLI can resolve matching peer names. A working HTTPS endpoint does not prove the workload is fully replicated.
- **Preview** discovery uses the signed-in GitHub CLI. It checks the open PR, owner, repository, labels and current revision against the [bot comment](../../scripts/platform/preview-comment.mjs). A published link may need time to become ready. The doctor never probes comment URLs.
- **Doctor** defaults to Dev and also accepts `--json`. HTTP probes require 200 within five seconds and do not follow redirects. Grafana uses its health endpoint. A successful response does not verify an authenticated dashboard or booking. Exit 1 means a required check failed or could not be verified. Exit 2 indicates invalid input or configuration. Link discovery stays usable when a tool is missing.

## Recovery

1. Check `tailscale status`, the [enrollment guide](tailscale.md) and your selected sandbox context. Use `kubectl config current-context` to verify selection. If HTTP passes and Kubernetes is unavailable, check credentials and control plane reachability before investigating the app.
2. For missing replicas or HTTP failures, inspect [delivery operations](operations.md) and [GitOps](dev-delivery.md). Use the existing [Web](web-delivery.md), [API](../cloud.md#promote-a-release) or [Grafana](operations.md#investigate-delivery) port-forward instructions for independent checks.
3. For a missing PR, check its [preview lifecycle](private-previews.md) and `gh auth status`. For missing local links, check `docker ps` and the actual lab ports.

## Updating the directory

The [link definitions](../../scripts/platform/directory.mjs) join checked-in Ingress labels, API defaults and Compose mappings with stable service paths. Update the source when a service moves. Use [context maintenance](../engineering/context.md) to regenerate and review the result.

The [root location](../../catalog-info.yaml) lists Backstage descriptors. Add one component per shipping workspace under `apps` or `packages`, named after the package with `@careflow/` replaced by `careflow-`. Register its path in the root location. Use an existing group and system, declare service dependencies and provided or consumed APIs, and keep credential values out of the catalog. The maintainer group is a logical owner and grants no access.

The [catalog](../generated/software-catalog.md) describes ownership. The [system graph](../generated/system-dependencies.md) combines declared relationships with package imports. The [workspace graph](../generated/workspaces.md) includes build and test dependencies. The [domain ontology](../domain/ontology.md) describes business relationships. A new process role alone does not warrant a separate software component. Catalog-only changes run verification without publishing application images.
