#!/bin/bash
# Costruisce l'APK del widget senza Gradle, con gli strumenti Android di Debian/Ubuntu:
#   apt install aapt android-sdk-platform-23 apksigner dalvik-exchange zipalign
# Firma: ZNK_KEYSTORE (file .jks) e ZNK_KEYPASS (password). La chiave di firma NON sta nel repository:
# gli aggiornamenti dell'app vanno firmati sempre con la stessa chiave.
set -euo pipefail
cd "$(dirname "$0")"
SDK=${ANDROID_JAR:-/usr/lib/android-sdk/platforms/android-23/android.jar}
OUT=${1:-build/znotekeeper-widget.apk}
VCODE=${VCODE:-1}
VNAME=$(sed -n 's/.*VERSION = "\(.*\)".*/\1/p' src/it/zaramella/znotekeeper/BuildInfo.java)
rm -rf build && mkdir -p build/res build/gen build/classes build/dex
aapt2 compile --dir res -o build/res.zip
aapt2 link -o build/base.apk -I "$SDK" --manifest AndroidManifest.xml --java build/gen \
  --min-sdk-version 23 --target-sdk-version 34 --version-code "$VCODE" --version-name "$VNAME" build/res.zip
javac -nowarn -Xlint:-options --release 8 -encoding UTF-8 -cp "$SDK" -d build/classes $(find src build/gen -name '*.java')
dalvik-exchange --dex --min-sdk-version=23 --output=build/dex/classes.dex build/classes
cp build/base.apk build/unsigned.apk
(cd build/dex && zip -q -j ../unsigned.apk classes.dex)
zipalign -f -p 4 build/unsigned.apk build/aligned.apk
mkdir -p "$(dirname "$OUT")"
apksigner sign --ks "${ZNK_KEYSTORE:?serve ZNK_KEYSTORE}" --ks-pass env:ZNK_KEYPASS --out "$OUT" build/aligned.apk
apksigner verify --print-certs "$OUT" | head -3
ls -l "$OUT"
