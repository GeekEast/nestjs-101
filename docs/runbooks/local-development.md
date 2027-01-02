# Local Web development

From the repository root, use Docker Compose and the pnpm version in [package.json](../../package.json). Run `pnpm install --frozen-lockfile` once. Choose one API mode and stop the previous server on port 3100 before changing modes. Use fictional data only.

## Patient and clinician lab

Run `pnpm lab:patient` to start PostgreSQL, migrate the local database and run the protected care lab with sample availability. It keeps existing local settings. Start `pnpm dev:web` in a second terminal. Open `/patient` and `/clinician` on the printed origin. Follow the [acceptance journeys](product-acceptance.md) for registration, scheduling and check-in.

For video use [the two-browser lab](video.md) with `pnpm lab:video` and `pnpm dev:web`. Run `pnpm test:video` for synthetic devices. The [notification lab](notifications.md) uses Temporal and Mailpit to check reminder changes, worker restarts and synthetic mail delivery.

The optional [visit file lab](clinical-files.md) adds local scanning and clinician review to completed visits.

## Local exercise

Start the anonymous API with `pnpm lab` and run `pnpm dev:web` in a second terminal. This introductory lab has no session endpoints. Open the printed loopback URL. Search the live API directory for appointments. Select an endpoint to inspect it in Swagger. Use only synthetic inputs. Stop the API and reload the directory to exercise its unavailable state. Restart and retry.

## Local booking design preview

Run `pnpm dev:web` and open [the appointment preview](http://127.0.0.1:5173/design.html) on the printed port. No backend is needed. Choose a practitioner, compare the week and confirm a visit. Cancel from My appointments and check that the slot reappears. The [design system guide](../engineering/design-system.md) describes the shared components, visual checks and Storybook.

Run `pnpm storybook` for component states. The preview uses synthetic portraits and Sydney times. Reloading clears the visits. Only Vite serves this design entry. It cannot verify persistence or replace a [private PR demo](pr-demos.md).

## Build the combined Web image

Use `pnpm build:web` for static output and `pnpm image:web` for the compatibility container. Vite proxies `/api/` and `/docs` to the lab. For the standalone targets and [release process](web-delivery.md), see [portal applications](portal-apps.md).
