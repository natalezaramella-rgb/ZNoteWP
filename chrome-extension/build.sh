#!/bin/bash
# Prepara l'estensione Chrome «ZNoteKeeper Password» e la mette nel plugin come zip scaricabile
# (znotekeeper/app/ext/znotekeeper-password.zip, pulsante «Scarica estensione» in Impostazioni).
# La crittografia è la stessa dell'app: lib/crypto.js e lib/share.js si copiano da znotekeeper/app/js.
set -euo pipefail
cd "$(dirname "$0")"
APP=../znotekeeper/app
mkdir -p lib icons
cp "$APP/js/crypto.js" "$APP/js/share.js" lib/
python3 - <<'PY'
from PIL import Image
src = Image.open('../znotekeeper/app/icons/icon-512.png').convert('RGBA')
for n in (16, 32, 48, 128):
    src.resize((n, n), Image.LANCZOS).save(f'icons/{n}.png')
PY
OUT=${1:-$APP/ext/znotekeeper-password.zip}
mkdir -p "$(dirname "$OUT")"
rm -f "$OUT"
TMP=$(mktemp -d)
mkdir "$TMP/ZNoteKeeper-password"
cp -r manifest.json bg.js content.js popup.html popup.css popup.js LEGGIMI.txt lib icons "$TMP/ZNoteKeeper-password/"
ABS=$(cd "$(dirname "$OUT")" && pwd)/$(basename "$OUT")
(cd "$TMP" && zip -q -r -X "$ABS" ZNoteKeeper-password)
rm -rf "$TMP"
ls -l "$OUT"
