# U13 권리·SBOM 감사 결과 (오프라인)

- 단위: `U13-P6`
- decision_status: `OPEN-BOSS_UNDECIDED`
- 네트워크 호출: 0건 (`network_used: false`)
- 생성기: `scripts/u13/audit_licenses_sbom.mjs`
- 주의: 본 문서는 의존성·라이선스 표기 수집 결과이며, 어떤 라이선스 채택·배포 결정도 하지 않는다.

## 1. 입력

- package.json
- package-lock.json
- engine/Cargo.toml
- engine/Cargo.lock
- desktop/Cargo.toml
- desktop/Cargo.lock
- local cargo registry src Cargo.toml (read-only, if present)
- ffmpeg -version / ffmpeg -buildconf (local executable, no network)
- system font path references

## 2. Node / npm 의존성

- `package.json` license: `(미기재)`
- `package-lock.json` 패키지 수: 320
- 직접 의존성(14): `@apps-in-toss/devtools`, `@apps-in-toss/web-framework`, `@capacitor/android`, `@capacitor/cli`, `@capacitor/core`, `@capacitor/ios`, `@sveltejs/vite-plugin-svelte`, `@tsconfig/svelte`, `@types/node`, `svelte`, `svelte-check`, `typescript`, `vite`, `vitest`
- 라이선스 분포: `0BSD` 1, `Apache-2.0` 13, `BlueOak-1.0.0` 10, `BSD-2-Clause` 2, `BSD-3-Clause` 12, `CC-BY-4.0` 1, `ISC` 22, `MIT` 243, `MPL-2.0` 12, `UNKNOWN` 2, `Unlicense` 2
- 라이선스 미기재 패키지: 2건

## 3. Rust 의존성 (engine/)

- workspace license: `UNLICENSED`
- `engine/Cargo.lock` 패키지 수: 27 (registry 21, local 6)
- 라이선스 분포: `(MIT OR Apache-2.0) AND Unicode-3.0` 1, `MIT` 2, `MIT OR Apache-2.0` 16, `MIT/Apache-2.0` 1, `Unlicense OR MIT` 1, `UNLICENSED` 6
- 라이선스 미확인 패키지: 0건

## 4. Rust 의존성 (desktop/)

- package license: `(미기재)`
- `desktop/Cargo.lock` 패키지 수: 338 (registry 333, local 5)
- 라이선스 분포: `(MIT OR Apache-2.0) AND Unicode-3.0` 1, `0BSD OR MIT OR Apache-2.0` 1, `Apache-2.0` 2, `Apache-2.0 AND MIT` 1, `Apache-2.0 OR BSL-1.0` 1, `Apache-2.0 OR MIT` 13, `Apache-2.0/MIT` 1, `BSD-2-Clause OR Apache-2.0 OR MIT` 1, `BSD-3-Clause OR MIT OR Apache-2.0` 2, `CC0-1.0 OR MIT-0 OR Apache-2.0` 1, `MIT` 37, `MIT AND BSD-3-Clause` 1, `MIT OR Apache-2.0` 108, `MIT OR Apache-2.0 OR Zlib` 1, `MIT OR Zlib OR Apache-2.0` 2, `MIT/Apache-2.0` 7, `MPL-2.0` 5, `Unicode-3.0` 18, `UNKNOWN` 117, `Unlicense OR MIT` 1, `Unlicense/MIT` 2, `Zlib` 2, `Zlib OR Apache-2.0 OR MIT` 13
- 라이선스 미확인 패키지: 117건

## 5. FFmpeg 실행기 실측 (로컬)

- 버전: `ffmpeg version 9.0.2 Copyright (c) 2000-2026 the FFmpeg developers`
- `--enable-gpl`: 예
- `--enable-libx264`: 예
- `--enable-version3`: 예
- `--enable-nonfree`: 아니오
- 추출 플래그 수: 17

## 6. 시스템 폰트 참조

- [linux] `/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc` — Linux system font candidate (OS reference only) (출처: spec_candidate_list)
- [linux] `/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc` — Linux system font candidate (OS reference only) (출처: spec_candidate_list)
- [linux] `/usr/share/fonts/truetype/nanum/NanumGothic.ttf` — Linux system font candidate (OS reference only) (출처: spec_candidate_list)
- [macos] `/System/Library/Fonts/AppleSDGothicNeo.ttc` — macOS system font (OS reference only; not redistributable) (출처: spec_candidate_list)
- [windows] `C:\Windows\Fonts\malgun.ttf` — Windows system font candidate (OS reference only) (출처: spec_candidate_list)
- [windows] `C:\Windows\Fonts\malgunbd.ttf` — Windows system font candidate (OS reference only) (출처: spec_candidate_list)

## 7. 미검증 / UNVERIFIED

- `RUNTIME_LICENSE_OBLIGATIONS_NOT_LEGALLY_REVIEWED (SBOM metadata collection only)`
- `FFMPEG_BUNDLE_LICENSE_DECISION_OPEN_BOSS_UNDECIDED`
- `WINDOWS_LINUX_SYSTEM_FONT_PIXEL_RASTER_UNVERIFIED`
- `RUST_CRATE_LICENSE_METADATA_MISSING_IN_LOCAL_OFFLINE_CACHE (see missing_license lists; network not queried)`
