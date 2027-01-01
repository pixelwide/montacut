# Third-Party Notices

Montacut code is licensed under AGPL-3.0-only (see `LICENSE`), except where a
file states otherwise. This file points to the third-party material the
Project relies on. Review the exact build before distribution.

## Runtime and toolchain

- Cargo builds use external FFmpeg tools. The macOS packaging script copies
  FFmpeg, FFprobe and their non-system dynamic dependencies into the app.
- The Rust workspace resolves dependencies through the root `Cargo.lock`.
  Review each shipped dependency and its applicable license separately.

## Notes

- Assets without a clear license must be raised with pixelwide before
  redistribution.
- This notice is informational and does not replace each component's own
  license text.


## Slint

The native UI uses Slint 1.19.1 (https://slint.dev) under the Slint
Royalty-free License for desktop applications. Attribution is displayed
in the app's About dialog via the AboutSlint widget.

## FFmpeg

The default FFmpeg license is LGPL-2.1-or-later. Enabling GPL components
changes the applicable terms to GPL-2.0-or-later. With `--enable-version3`,
the applicable minimum becomes LGPLv3 or GPLv3 respectively. Check the
[upstream licensing guidance](https://ffmpeg.org/legal.html) and the
[configuration details](https://ffmpeg.org/doxygen/trunk/md_LICENSE.html).
The packaging script rejects `--enable-nonfree`.

### Inspect a local macOS build

Build in a clean checkout with both tools from the same Homebrew installation.
After `./build-app.sh`, inspect `Montacut.app/Contents/Resources/`:

- `LICENSE` is Montacut's AGPLv3 text.
- `THIRD-PARTY-FFMPEG.txt` includes both tools' license reports, selected
  configure switches and hashes of the packaged media tools and libraries.
- `Licenses/FFmpeg/` contains upstream licensing notes and GPL/LGPL texts
  from that installation. Inclusion of multiple texts does not give a
  choice of license for a particular binary.

To check the recorded hashes locally, run from the repository root:

```sh
cd Montacut.app/Contents
awk '/^[0-9a-f]+ / && length($1)==64 {print $1 "  " $2}' Resources/THIRD-PARTY-FFMPEG.txt | shasum -a 256 -c -
```

### Before redistribution

The script does not collect corresponding source or authorize distribution.
Record full configure output privately, exact source versions, patches and
build/install scripts for the actual tools and dependencies. Account for
the bundle's install-name changes. Supply applicable notices, license texts
and corresponding source through a permitted distribution method, including
for GPL libraries such as x264 when present. A link to upstream alone does
not identify the source for this build. Review static components, each
dylib, codec rights and Montacut's own source obligations separately.
Regenerate and verify the inventory if signing or packaging changes the files.
