# Montacut scope

This is an independent Svelte 5 + Vite reference product. Keep changes inside this product and preserve the local `package-lock.json`.

- Keep domain and screen code independent from Apps in Toss and Capacitor imports.
- Google Play and ONE store share the Android runtime; App Store uses iOS and Apps in Toss uses its own host. Keep build outputs, signing, optional SDKs and readiness evidence per channel; never treat a web build as native/device/store acceptance. Do not retrofit existing products or add login/payment/ads without a product need.
- Keep platform bootstrap code under `src/platform/` and build artifacts under `dist/web`, `dist/toss`, and `dist/native`.
- Preserve corrupt local snapshots until the user explicitly exports or discards them.
- This scaffold has no backend, auth, payments, ads, or application endpoints. Add server features only for a product need, following docs/server-system.md and the Factory-managed Oracle capsule default. Generation does not authorize production/store release actions.
- Install with `npm ci` only when dependencies are absent or the lockfile changed. For text/link/CSS-only edits, run `npm run check` and the affected platform build once, then inspect the changed view at relevant desktop/mobile sizes. No unrelated domain tests or device runs are needed. For domain/state/storage/platform behavior changes, also run the relevant full test modules; use the full suite for shared or unclear impact. Do not repeat checks already included by a build. Device, upload, review, and publication evidence are separate.
- Select tests/review from the changed behavior before execution. Do not repeat passing checks on unchanged inputs, add tests that only mirror markup, or add reviewer/evaluator agents for routine maintenance. Use one owner for small work. Keep required isolation and authorization checks.
- Keep generated native project source checked in; do not check in build caches, `node_modules`, or `dist/` output.

<!-- OMX:RUNTIME:START -->
<!-- OMX:RUNTIME:END -->

<!-- OMX:TEAM:WORKER:START -->
<!-- OMX:TEAM:WORKER:END -->

## Release workflow discovery

When release.yaml exists, use the workspace Factory release-mobile command for both Dot and direct Codex sessions. Keep product identity, selected manifest checks, artifacts and per-channel facts in that declaration. Google Play-first does not defer Toss mini-app preparation. No product runtime import of Factory is permitted; management commands remain separate.

## Server feature default

When this product needs server features, use the Factory-managed Oracle capsule system by default. Read `docs/server-system.md` before adding a backend or selecting hosting. Keep the product independently runnable and preserve its own service, DB, credentials, networks and backups. New public deployment requires product-specific authorization.

## Public classification gate

Before any commit/push to the public repository, classify every new content
file as public / paid-candidate / internal / rights-unconfirmed. Only
public-classified files may enter the public tree; unclassified files block
the commit. Verify redistribution rights and asset provenance (fonts,
external assets, customer material), and inspect review evidence, test
fixtures, project saves, build outputs, and every intermediate commit in the
push. Paid-candidate preset JSON, professional LUT originals or regeneration
values, professional design originals, and genre direction tables / product
AI recipes must never be committed publicly. Editing capability (core,
primitives, registry, AI/API/MCP/recipes) stays free; paid offerings are
professional result content and services only.
