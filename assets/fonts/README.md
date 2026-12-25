# Optional wedding subtitle fonts

Noto Serif KR and Cormorant Garamond are Google Fonts distributed under the SIL Open Font License 1.1. The medium `.ttf` binaries used for the wedding evidence are vendored in this directory alongside their OFL license texts.

They were downloaded from the Google Fonts CSS API (`https://fonts.googleapis.com/css2?family=Noto+Serif+KR:wght@500&family=Cormorant+Garamond:wght@500&display=swap`) with a Mozilla/5.0 user agent as `NotoSerifKR-Medium.ttf` and `CormorantGaramond-Medium.ttf`.

The resolver checks `MONTACUT_FONT_DIR`, ancestor `assets/fonts/` folders, `~/Library/Fonts`, `/Library/Fonts`, and `/System/Library/Fonts/Supplemental`. If a requested wedding serif is missing, precheck and rasterization fail with the family name, searched locations, and installation guidance instead of silently using a sans-serif font.
