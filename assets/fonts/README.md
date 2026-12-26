# Optional wedding subtitle fonts

Noto Serif KR and Cormorant Garamond are Google Fonts distributed under the SIL Open Font License 1.1. The medium `.ttf` binaries used for the wedding evidence are vendored in this directory alongside their OFL license texts.

They were downloaded from the Google Fonts CSS API (`https://fonts.googleapis.com/css2?family=Noto+Serif+KR:wght@500&family=Cormorant+Garamond:wght@500&display=swap`) with a Mozilla/5.0 user agent as `NotoSerifKR-Medium.ttf` and `CormorantGaramond-Medium.ttf`.

The resolver binds the bundled files by exact filename (`NotoSerifKR-Medium.ttf`, `CormorantGaramond-Medium.ttf`) to canonical absolute paths relative to the running executable (`Contents/Resources/assets/fonts/` in the `.app` bundle, or the repository `assets/fonts/` for local builds); `MONTACUT_WEDDING_FONT_DIR` / `MONTACUT_FONT_DIR` may point to an absolute override directory. Both files are resolved and logged at startup and recorded with their OFL-1.1 license files in the W4 verification JSON. Missing files fail precheck, preview and MP4 burn-in with an explicit error instead of falling back to a system sans-serif font.
