# Montacut

Independent Svelte 5/Vite local-storage reference. No Factory runtime is required.

```sh
npm ci
npm run check
npm test
npm run build:web
```

Selected targets: web. Optional commands exist only for selected targets: build:toss creates montacut.ait; build:native syncs web assets into selected native source folders. Android debug requires JDK 21 and Android SDK 36; iOS needs Xcode and working SwiftPM resolution. No signing or provider configuration is generated.

See [template provenance and platform limits](docs/template-provenance.md). Generated source is not device or release evidence.
