# U13 Level 3 실기 매트릭스 템플릿 (`U13-P5`)

- 설계 정본: `design-collab/DEV-U13-SPEC-NEON.md` §3.5, §4.3
- 집계 스크립트: `scripts/u13/collect_level3_matrix.mjs`
- 증거 규율: 현재 실행 머신과 일치하는 행 **1개만 `MEASURED`**, 나머지 6개 행은 자동으로 **`UNVERIFIED (NO_PHYSICAL_DEVICE)`**로 기록한다. 컴파일 성공·가상 토폴로지 단위 테스트·Apple Silicon 단일 SoC 계측은 타 OS/다중 장비 실기 PASS가 아니다.

## 1. 7개 구성 기준표 (§4.3)

| 구성 ID | OS · 아키텍처 | CPU / GPU 구성 | GUI · IME | HW 코덱 | 500컷 부하 · 처리량 | 처리량 배수 상태 |
|---|---|---|---|---|---|---|
| `L3-MAC-ARM` | macOS ARM64 (`mac2-muse`) | Apple Silicon 단일 SoC | WKWebView + CAMetalLayer + 2벌식 | `h264_videotoolbox` + SW `libx264` | U12a/b 기준선 실측 | `UNVERIFIED` (U13-H2 전) |
| `L3-MAC-X64` | macOS x86_64 (Intel) | Intel CPU + AMD/Intel GPU | WKWebView + Metal | VideoToolbox / SW | 500컷 대조 | `UNVERIFIED` |
| `L3-WIN-NV` | Windows 11 x64 | x86_64 + NVIDIA GPU | WebView2 + MS-IME 2벌식 | `h264_nvenc` + SW | 500컷 + 100회 복구 | `UNVERIFIED` |
| `L3-WIN-IA` | Windows 11 x64 | x86_64 + Intel/AMD GPU | WebView2 + MS-IME 2벌식 | `h264_qsv` / `h264_amf` + SW | 500컷 + 100회 복구 | `UNVERIFIED` |
| `L3-LNX-NV` | Linux x64 (Ubuntu LTS) | x86_64 + NVIDIA / VAAPI | WebKitGTK + IBus/Fcitx5 | `h264_nvenc` / `h264_vaapi` + SW | 500컷 + 100회 복구 | `UNVERIFIED` |
| `L3-MULTI-GPU` | Win/Linux 멀티 GPU | 1CPU + **2+ GPU** | 헤드리스/GUI | GPU 1장 vs 2장+ 대조 | 잠정 `1.5x` + 편집 `p95<=50ms` | `UNVERIFIED` (실기 전 기록 금지) |
| `L3-MULTI-CPU` | Win/Linux 멀티 소켓 | **2+ CPU 소켓 (NUMA)** | 헤드리스/GUI | SW/프록시/파형 대조 | 잠정 `1.4x` + 편집 `p95<=50ms` | `UNVERIFIED` (실기 전 기록 금지) |

## 2. 상태 규칙

- `MEASURED`: 현재 스크립트를 실행한 머신이 해당 구성과 일치함. 단, 실기 사람 확인(예: `U12c`, `U13-H1`)이 별도로 남아 있으면 그 항목은 문서에 그대로 `UNVERIFIED`로 병기한다.
- `UNVERIFIED (NO_PHYSICAL_DEVICE)`: 해당 물리 장비에서 직접 실행한 원시 로그가 아직 없음.
- `throughput_multiplier`: 실기 `U13-H2` 전까지 항상 `null`, `throughput_status: "UNVERIFIED"`. 잠정 목표(`1.4x`/`1.5x`)를 측정값처럼 기입하지 않는다.
- 수집 금지 개인정보: 호스트명·사용자명·IP·시리얼·홈 경로는 수집하지 않는다 (`machine.pii_collected: false`).

## 3. 실행 방법

```bash
node scripts/u13/collect_level3_matrix.mjs \
  --machine-tag mac2-muse \
  --out-dir /Volumes/montacut-vol/cache/montacut-runtime-cache/u13-p5
```

- 기본 출력 파일: `<out-dir>/level3-matrix.json`
- 머신 매칭:
  - `darwin` + `arm64` → `L3-MAC-ARM`
  - `darwin` + `x64` → `L3-MAC-X64`
  - `win32` + `--machine-tag`에 `nvidia`/`nv` → `L3-WIN-NV`, `intel`/`amd`/`qsv`/`amf`/`win-ia` → `L3-WIN-IA`
  - `linux` + `x64` → `L3-LNX-NV`
  - `--machine-tag`에 `multi-gpu` / `multi-cpu` → 해당 멀티 장치 행
  - 매칭 불가 시 `matched_configuration_id: null`, 7개 행 전부 `UNVERIFIED`로 정직하게 남긴다.

## 4. JSON 스키마 (`montacut.u13.level3-matrix.v1`)

```json
{
  "schema": "montacut.u13.level3-matrix.v1",
  "generated_at": "ISO-8601",
  "machine": {
    "tag": "mac2-muse",
    "os": "darwin",
    "arch": "arm64",
    "logical_cpu_cores": 16,
    "memory_gb": 64,
    "pii_collected": false
  },
  "matched_configuration_id": "L3-MAC-ARM",
  "measured_count": 1,
  "unverified_count": 6,
  "throughput_multipliers_status": "UNVERIFIED_UNTIL_U13_H2",
  "note": "Only the row matching this execution machine is MEASURED; all other rows are UNVERIFIED (NO_PHYSICAL_DEVICE). Throughput multipliers are not recorded until U13-H2 physical runs.",
  "configurations": [
    {
      "id": "L3-MAC-ARM",
      "os_arch": "macOS ARM64 (mac2-muse)",
      "cpu_gpu": "Apple Silicon 단일 SoC",
      "gui_ime": "WKWebView + CAMetalLayer + 2벌식",
      "hw_codec": "h264_videotoolbox + SW libx264",
      "workload": "U12a/b 기준선 실측",
      "provisional_target": null,
      "status": "MEASURED",
      "status_label": "MEASURED",
      "reason": null,
      "measured_on_this_machine": true,
      "throughput_multiplier": null,
      "throughput_status": "UNVERIFIED"
    }
  ]
}
```

## 5. 실기 (`U13-H1` / `U13-H2`) 반영 시 규칙

1. 해당 물리 장비에서 스크립트를 실행해 `level3-matrix.json`을 생성하고, 원시 로그 경로와 장비 태그를 `U13-P5-DONE.md`/후속 `U13-H*` 증거 문서에 남긴다.
2. Windows GPU 종류는 `--machine-tag`로 명시한다(예: `win-nv`, `win-ia`). 추정으로 행을 `MEASURED`로 바꾸지 않는다.
3. 다중 GPU/CPU 처리량 배수는 실측 원시 로그가 확보된 뒤에만 `throughput_multiplier`와 `throughput_status`를 채운다. 그 전까지 모든 배수는 `UNVERIFIED`다.
