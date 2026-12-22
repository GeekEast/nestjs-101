# Local Backstage

Use the [directory CLI](developer.md) for a quick check. Use the portal to follow a dependency into its contract, builds, runbooks and Dev status. See the [decision](../decisions/0019-local-portal.md) and [Compose project](../../tools/backstage/compose.yaml).

## Start from the repository root

Use a trusted checkout, Docker with Linux containers and recent Compose, Git and the usual pnpm setup. Chrome is required for the optional browser check. The first build needs network access for images and packages. No running CareFlow application or cloud credentials are required.

```sh
pnpm install --frozen-lockfile
pnpm backstage:dev
pnpm backstage:test
```

Open [CareFlow Engineering](http://127.0.0.1:7007/) and choose **Enter** as Guest. Keep this exact origin. This single-user login is available to anyone who can reach the port. Never tunnel, expose or share it. The portal uses its own database, a browser-local settings store and no clinical records.

| Command | Effect |
|---|---|
| `pnpm backstage:build` | Compile the API, build locked portal images, render tracked Markdown and generate the local catalog and snapshot |
| `pnpm backstage:dev` | Build and start the isolated Compose project, recreating the portal when code or configuration changes |
| `pnpm backstage:refresh` | Rebuild the handbook, offline contract, private links and workload data with existing images |
| `pnpm backstage:test` | Wait for imports and PostgreSQL indexing, check the backend and navigate a fresh Chrome profile without remote requests |
| `pnpm backstage:stop` | Stop portal containers and retain the dedicated database and local files |

## Phase 2A exercise

1. Open [Catalog](http://127.0.0.1:7007/catalog) and find `careflow-web`. Follow the API it consumes to the provider and its PostgreSQL dependency. Compare [Graph](http://127.0.0.1:7007/catalog-graph) with the [declared and imported edges](../generated/system-dependencies.md). Process roles stay under the API component.
2. Open [TechDocs](http://127.0.0.1:7007/docs/default/system/careflow). Search for `outbox` in [Search](http://127.0.0.1:7007/search) and find the [delivery runbook](delivery.md). Look up `careflow` to see catalog results too. Indexing can lag by a few minutes.
3. Edit an existing guide locally and run `pnpm backstage:refresh`. New Markdown files must be tracked first. Confirm the text is visible before expecting it in search. Edit the source files, never the rendered site.

## Phase 2B exercise

- Open the [REST definition](http://127.0.0.1:7007/catalog/default/api/careflow-rest/definition). Find the waiting room and invoice routes. Nest preview reads the local Cloud graph without connecting to any data service. Compare with the running version through **Swagger** when connected to Dev. The checked-in descriptor remains a small discovery example.
- Compare the latest public main branch workflow runs on the home page with the component source links. The browser requests GitHub without credentials every two minutes while the page is open. Use **All runs** if rate limited. A green build alone does not prove deployment.
- Connect Tailscale, follow the [sandbox context instructions](developer.md#how-to-read-the-results) and refresh. Open **Grafana** for the delivery dashboard. Private endpoints still require their own network access and authentication.
- Open the API and Web Kubernetes tabs. The host uses the existing sandbox context to list Ingresses, Pods, Services, Deployments, ReplicaSets and Jobs in `careflow`. Prefer a dedicated identity limited to those list operations. Only selected workload fields reach the plugin. No logs, shell, Secret reads, arbitrary cluster proxy or mutations are supported. The snapshot expires after 15 minutes. Refresh it and reopen the tab for current status. Use `pnpm dev:doctor` for a separate live check.
- Set `CAREFLOW_PORTAL_OFFLINE=1` for the refresh command to skip cluster and tailnet discovery. CI always skips both. Confirm links and workload counts disappear after catalog processing. The catalog, docs and search still work. Clear the variable and refresh again to restore discovery.

## Maintenance

For a non-default sandbox, optionally set `KUBECONFIG`, `CAREFLOW_KUBE_CONTEXT` and `AWS_PROFILE` in `tools/backstage/.local/discovery.env`, one assignment per line. Use only a trusted local kubeconfig path, context and profile name. Shell variables take precedence. Never copy credentials into this file. CI skips it.

Keep `tools/backstage/.local` private. It holds generated database passwords, a local reader token, published documentation, resolved URLs and the filtered snapshot. The separate Compose volume also caches catalog data. Stopping containers does not erase either. Keep credentials with the volume. Never paste Compose configuration or raw responses in a public issue.

For a blank page check Docker health and use the exact loopback origin. For missing results allow time for catalog processing and search, then rerun the test. If only private data is missing, check the configured sandbox session and Tailscale. The host reads existing credentials on demand and never mounts them into the containers.

Change Backstage dependencies only inside the tool project. Regenerate its lock with `docker build --target lock --output type=local,dest=tools/backstage tools/backstage`, inspect the lock diff and rerun the build and test. The [portal workflow](../../.github/workflows/backstage.yml) uses an isolated GitHub runner and no cloud permissions.
