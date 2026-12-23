# Share CareFlow presentation components across Web surfaces

Status · Accepted

## Context

The developer directory and patient booking preview both need consistent branding, form errors, actions and feedback. The [Web delivery decision](0015-web-delivery.md) deferred a UI workspace until there were two consumers. Three booking prototypes exposed a tension between expressive patient branding and comparing availability across a week.

## Decision

Use a warm identity with compact scheduling. Reserve display type and illustration for orientation. Use tabular times, a seven-day grid on wide screens and stacked dates on phones. Share semantic tokens and accessible controls through [@careflow/ui](../../packages/ui/src/index.ts). Keep doctor selection, local dates and booking behaviour in Web.

Use owned React source, Tailwind utilities, Radix interaction primitives and Lucide icons. Adapt the shadcn button locally with its [licence](../third-party/shadcn-ui.LICENSE.txt). Storybook consumes the source directly. Ship only the Web build. A separate portal, hosting service and package registry would add operational work with no current consumer.

## Consequences

Both screens use one CSS theme. Changes can affect both, so exercise each in Playwright. The UI package is a Web build input and cannot import other CareFlow packages. Storybook and synthetic previews stay outside the release bundle. Shared lockfile changes can still rebuild both images. Revert the Web release pin to roll back a visual regression. No data or API migration is required.

## Revisit

Revisit density or themes when a real practitioner workflow needs different controls. Review package distribution when a consumer lives outside this workspace. See [design system maintenance](../engineering/design-system.md).
