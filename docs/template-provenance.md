# Montacut: generated source provenance

Generated from the verified Svelte 5/Vite reference, commit fe1be6f593fe9d1b5dcc6a9515da631aeb38e44e. Official scaffold: create-ait-app@0.2.10 factory-reference --inline --pm npm --template svelte-ts. Exact source hashes and selected identities are in scaffold.lock.json. Dependency resolution remains pinned in package-lock.json; no install or audit fix runs during generation.

Selected targets: web. The template includes local save/restore, corrupt-save preservation, routes, offline notice and Page Visibility lifecycle handling. It has no server, authentication, payments, ads or application endpoints. Platform bootstrap imports stay under src/platform.

## Development dependency advisory

Unresolved GHSA-w5hq-g745-h8pq: dev-only @capacitor/cli@8.5.3 → xcode@3.0.1 → uuid@7.0.3. The reference Sol-high review allows extraction and trusted local builds: observed xcode uses uuid.v4 without a caller buffer; the advisory affects other UUID variants with caller buffers. This is not a vulnerability-free or release approval. Preserve docs/npm-audit-dev.json and the dependency lock; review changed dependencies, callsites and untrusted inputs before release. No downgrade or override was applied.

## Evidence boundary

Generation does not transfer reference runtime evidence. All generated product builds, browser/device tests, signing, upload, review and publication start as not_run. The reference passed web, local Toss bundle, native asset sync and Android debug builds; its iOS Simulator build was blocked in SwiftPM package graph resolution. Generated iOS source is available, not a verified build. Native source/assets do not prove device behavior.
