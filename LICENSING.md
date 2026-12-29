# Montacut Licensing

Montacut ("몬타컷") is open source software. This document explains which terms
apply, when a commercial license is needed, and what remains a company
decision. It is a plain-language summary written for Montacut; the legal text
is `LICENSE`, and in case of conflict `LICENSE` controls.

## 1. Open-source license: AGPL v3

- Project code, unless a file states otherwise, is licensed under the
  **GNU Affero General Public License, version 3** (`AGPL-3.0-only`), see
  `LICENSE`.
- Copyright (C) 2026 pixelwide.
- AGPL v3 is a strong copyleft license with a network clause (section 13):
  if you modify Montacut and make it available to users over a network, you
  must offer those users the corresponding source code of your modified
  version under AGPL v3.
- Distributing binaries or modified versions requires passing along the
  license, source offer, and copyright notices.

## 2. When you need a commercial license

You need a separate commercial license from pixelwide if you want to:

- ship Montacut (or a modified version) inside a closed-source product or
  service;
- offer a hosted or SaaS version without providing the corresponding source
  under AGPL v3;
- use Montacut code, documentation or assets in a way that AGPL v3's
  conditions do not permit, or that would require you to disclose source you
  own.

The commercial license is a separate agreement. It may combine, among other
terms, permission to use the code without AGPL obligations, support terms,
and terms for the Montacut name and marks (`TRADEMARK.md`). It does not change
the rights already granted to you under AGPL v3.

## 3. Contributing

Contributions are accepted under the Contributor License Agreement in
`CLA.md`. The CLA lets pixelwide keep offering Montacut under AGPL v3 and
under commercial terms, while contributors keep their own copyright.

## 4. Previously published versions (MIT)

- Every version of Montacut published with the MIT license (up to the last
  commit that shipped an MIT `LICENSE` file; the file was added in `3cf40f7`)
  remains available under MIT terms for whoever already has a copy.
- This change does not revoke rights already granted under MIT, and it does
  not apply retroactively to copies of those versions.
- From the license transition commit onward, new contributions are offered
  under AGPL v3. Development history that was published under MIT stays MIT
  and is included in new releases under those MIT terms (MIT permits this);
  the AGPL v3 terms apply to the new contributions and to the combined work
  only to the extent the respective rights holders have granted them. This
  document does not relicense any past contribution.
- MIT is compatible with AGPL v3 for this purpose: code that was published
  under MIT may be included in a project distributed under AGPL v3.
- Contributors who contributed to the MIT-published versions (history authors
  include pixelwide and 구도씨) keep their copyright, and the MIT terms for
  those versions stay intact. The CLA asks contributors to confirm that their
  past contributions may also be distributed under AGPL v3 and commercial
  terms; until such confirmation is on record, those contributions stay under
  the terms they were published with.
- The transition takes effect when pixelwide publishes this change; see
  section 6.

## 5. What is not open source

- Third-party components keep their own licenses; see
  `THIRD-PARTY-NOTICES.md`.
- The names "Montacut", "몬타컷", the logo and other marks are not licensed by
  AGPL v3; see `TRADEMARK.md`.
- FFmpeg is a separate program under its own license terms. The macOS app
  bundle produced by `build-app.sh` includes FFmpeg/FFprobe binaries and a
  `THIRD-PARTY-FFMPEG.txt` notice; before redistributing such a bundle,
  provide the corresponding source (including build scripts) for GPL
  components and satisfy each dependency license.
- The user interface is built with Slint (https://slint.dev), used under
  the Slint Royalty-free License for desktop applications; the required
  attribution is shown in the app's About dialog (AboutSlint widget).

## 6. Status and authority

- Owner: pixelwide (사장님). Licensing, public release and pricing decisions
  are made by the owner only.
- This transition is approved by the owner (2026-12-24 KST). The license
  change, CLA and trademark documents take effect when the owner publishes
  them.
- This document is not legal advice. Before signing a commercial license,
  confirm the terms with the owner.

Questions: open an issue or contact pixelwide.
