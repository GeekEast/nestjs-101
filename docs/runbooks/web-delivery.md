# Build and release the Web client

Dev and private Preview use separate Patient, Clinician and Support images. Start with [local development](local-development.md) for lab setup, [product acceptance](product-acceptance.md) for role-specific tests or [standalone portals](portal-apps.md) for image targets, bootstrap and rollback.

## Build and routing

```mermaid
flowchart LR
  Vite --> Dist[Portal bundle with hashed assets]
  Dist --> Web[Portal image by digest]
  Web --> Nginx[Nginx on EKS]
  Web -->|extract without execution| S3[Private S3 assets]
  Browser -->|HTML and API| Nginx
  Nginx -->|strip /api prefix| Nest[NestJS API]
  Browser -->|optional production JS and CSS| CF[CloudFront]
  CF -->|signed origin requests| S3
```

Use the [combined build](local-development.md#build-the-combined-web-image) for local compatibility. Nginx also passes legacy API paths through so Swagger can exercise the same endpoints. Keep missing assets as 404s. Make HTML and API responses non-cacheable. Only fingerprinted files receive a long immutable lifetime.

Nginx serves the synthetic portrait sheet under `/portraits/` with revalidation. The browser loads it from the Web origin even when the bundles use CloudFront. Only hashed JS and CSS enter the CDN inventory.

### Browser routes and saved links

| Destination | Canonical path | Older links |
|---|---|---|
| API directory | `/` | `/app`, `/app/`, `/app/directory` |
| Patient portal | `/patient` | `/app/patient` |
| Clinician workspace | `/clinician` | `/app/clinician` |
| [Support portal](#support-in-dev) | `/support` | None |
| Synthetic portraits | `/portraits/practitioners.webp` | `/app/portraits/practitioners.webp` |

Vite and Nginx return relative HTTP 308 redirects with `Cache-Control: no-store`. The original query string is preserved. Browsers keep the fragment when the redirect has none. Check `/app/patient?clinic=south&view=appointments#my-visits` and a clinician bookmark with a `week` parameter. Reload the resulting short URL and confirm the selected clinic.

Match the exact portal paths with an optional trailing slash. Keep `/clinician/availability` and `/patients` on the API, including Swagger requests. Browser code uses `/api/` for sessions and data. Local and private Preview share one origin per environment. In Dev each portal has a private origin. Use the directory on the Patient host.

## Dev and review environments

Run `pnpm cloud:check` with Docker, Helm, kind and kubectl. It deploys both charts and switches Web from a synthetic CDN hostname to local URLs. It checks that the backend Deployment generation stays fixed. `pnpm cloud:preview` also exercises the isolated PR database and opens the local Web tunnel. Review [private PR access](private-previews.md) before enabling an owner preview.

Use the [standalone portal procedure](portal-apps.md) for initial bootstrap, checks and rollback. Dev keeps one release record per portal. The [publisher](../../.github/workflows/publish-web.yml) selects affected portals on push. A manual dispatch can target one portal for recovery. Each portal has its own stable private hostname.

Run `pnpm dev:release` to verify the affected images. For new API dependencies, roll out backward-compatible API changes first. Verify existing readers before updating the affected portal. Revert that portal’s release record for a frontend rollback.

Stop each portal ApplicationSet before its Application during teardown. Check for preserved resources and private ingress before removing workloads. Never remove the shared registry as part of a portal rollback.

### Support in Dev

For the [dedicated private origin](../decisions/0061-support-origin.md), use an enrolled device. Open the Support URL from `pnpm dev:links` and sign in with the provisioned [staff identity](hosted-login.md). Verify the active clinic, switch workplaces if authorized, then check the [Support journey](product-acceptance.md#support) and sign-out. Keep the hostname and identity out of public reports.

For a connectivity check only, set `CTX` to the verified Dev context and run

```sh
kubectl --context "$CTX" -n careflow port-forward --address=127.0.0.1 svc/careflow-support 8190:8080
```

Open [Support](http://127.0.0.1:8190/support) on the same machine. Verify its dedicated bundle and unauthenticated boundary. Stop the tunnel with Ctrl+C.

The tunnel does not create an approved [hosted login callback](hosted-login.md). Use the private Support origin for sign-in. Do not enable a password fallback. The dedicated Patient and Clinician hosts reject Support login. Run the [authenticated Support exercise](private-previews.md#support-acceptance) in a private PR Preview with synthetic data. Keep preview passwords in that environment.

## Optional production CDN

Production has no active deployment pipeline. Keep `cdnHost` empty until a production operator verifies these steps. The [separate Terraform root](../../infra/web-cdn/main.tf) has its own S3 state key. Use a production backend with an independent allowlist, verify the production identity and review a saved plan with the project owner. Applying requires separate approval. The regional origin stays in Sydney. CloudFront uses its default TLS hostname. Storage, requests and delivery may incur costs.

- Test with `terraform -chdir=infra/web-cdn init -backend=false -lockfile=readonly` and `terraform -chdir=infra/web-cdn test` in a clean checkout. These tests use a mock provider.
- Promote the reviewed Web image to the production registry with its manifest digest preserved. Verify the recorded digest first. Use temporary credentials limited to reading that image and reading and conditionally putting objects under the approved asset prefix. Verify the bucket name and owner. Do not use Dev credentials.
- With the approved root initialized, run the following operator step **before** setting the production Web chart's `image` and `cdnHost`. Use a digest reference in `WEB_IMAGE`. The helper extracts the image without executing it. It rejects unrecognized filenames and differing bytes at an existing key. It verifies the response body, immutable caching, MIME and CORS through CloudFront. This command writes production assets.

```sh
terraform -chdir=infra/web-cdn output -json cdn | node scripts/platform/web-assets.mjs publish "$WEB_IMAGE"
```

- Confirm anonymous reads from S3 are denied. Check CloudFront allows only the intended JS and CSS bundles. Inspect the bundle contents for private information before publication. A public URL remains public even after the HTML stops linking to it.
- On failure keep the prior digest. Retry the same upload safely. For a CDN outage clear `cdnHost` on the same image and reload. Retain old keys for cached clients and rollback. No automated asset deletion or invalidation is required. Review storage and retention before dedicated CDN teardown.

## Earlier walkthrough links

Direct new references to [product acceptance](product-acceptance.md) and [local development](local-development.md). These linked headings preserve older bookmarks.

### [Patient identity](product-acceptance.md#patient-identity)

### [Clinician availability](product-acceptance.md#clinician-availability)

### [Returning to a portal](product-acceptance.md#returning-to-a-portal)

### [Consultation waiting room](product-acceptance.md#consultation-waiting-room)

### [Clinical workspace](product-acceptance.md#clinical-workspace)

### [Stripe Sandbox](product-acceptance.md#stripe-sandbox)

### [Patient billing and payments](product-acceptance.md#patient-billing-and-payments)

### [Prescription requests and decisions](product-acceptance.md#prescription-requests-and-decisions)

### [Review speech and verify evidence](product-acceptance.md#review-speech-and-verify-evidence)

### [Patient medical record](product-acceptance.md#patient-medical-record)

### [Prepare for a visit](product-acceptance.md#prepare-for-a-visit)

### [Visit history and consultation summary](product-acceptance.md#visit-history-and-consultation-summary)

### [Patient booking](product-acceptance.md#patient-booking)

### [Reschedule a visit](product-acceptance.md#reschedule-a-visit)

### [Local booking design preview](local-development.md#local-booking-design-preview)

### [Local exercise](local-development.md#local-exercise)
