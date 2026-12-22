# Run Backstage as a local reader of the engineering directory

Status · Superseded

Replaced by [ADR 0020](0020-developer-cli.md).

## Context

Finding a deployment, its owner, its contract and the right runbook currently takes several tools. The [directory](../runbooks/developer.md) already resolves private links and checks the software model. A second hand-maintained inventory would drift. The public repository and its pull requests must remain usable without access to Dev.

## Decision

Keep the pnpm workspace and release images independent of the [local portal](../runbooks/backstage.md). Run the Backstage toolchain in its own locked Yarn project inside Docker. Publish only a loopback port. Use a separate PostgreSQL volume for plugin schemas and search. Build TechDocs outside the server using a disposable, network-disabled container. Read the validated descriptors and dependency edges from the checkout. Replace the example REST definition in the local projection with an offline export from the Cloud module graph.

Keep authentication local to this single-user tool. Use anonymous public GitHub reads and private links resolved on the host. Give the Kubernetes plugin an expiring, reduced view of the sandbox namespace. Its adapter has no upstream cluster connection. Keep deployment credentials, Docker access and the host filesystem outside the server. Do not install a controller or give the guest a deployment action.

## Consequences

The first build downloads a second toolchain and the workstation retains a private cache. Documentation and deployment snapshots need an explicit refresh. Search is eventually consistent. Workload status cannot support live debugging or logs. Use the existing authenticated tools for operations.

## Revisit

If multiple developers need a shared portal or an automated action, design identity, authorization, network access, retention and cost controls before exposing any service.
