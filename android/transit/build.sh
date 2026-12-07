#!/usr/bin/env bash
# Builds the signed Transit Lines APK. The game (public/solo/transit and the files it shares
# with the site) is copied into the app's assets, so the app plays entirely offline.
# Builds in Docker: no local JDK or Android SDK needed.
#
#   ./build.sh                 lint, unit tests, then dist/TransitLines-<version>.apk
#   ./build.sh --publish DIR   also put it in DIR as transit-lines.apk + info.json; the site
#                              offers it from DATA_DIR/downloads (in Docker: ./data/downloads)
#
# The signing key is made on the first build in $TRANSIT_KEY_DIR (default
# ~/.config/game-night/transit-keystore), outside the repo. Keep it and back it up: Android
# only installs an update signed with the same key. Raise versionCode in app/build.gradle.kts
# for every release.
set -euo pipefail
cd "$(dirname "$0")"

PUBLISH=""
if [[ "${1:-}" == --publish ]]; then PUBLISH=${2:?--publish needs a folder}; fi

IMAGE=transit-lines-android-build
GRADLE_CACHE=${GRADLE_CACHE:-$HOME/.cache/transit-lines-gradle}
KEY_DIR=${TRANSIT_KEY_DIR:-$HOME/.config/game-night/transit-keystore}
WEB=../../public
ASSETS=app/src/main/assets/www
mkdir -p "$GRADLE_CACHE" dist "$KEY_DIR"
chmod 700 "$KEY_DIR"

# ---- the game, exactly as the site serves it (no editor: it needs the server)
rm -rf "$ASSETS"
mkdir -p "$ASSETS/solo/common" "$ASSETS/solo/transit"
cp "$WEB/theme.js" "$WEB/style.css" "$WEB/favicon.svg" "$ASSETS/"
cp "$WEB/solo/common/menu.js" "$WEB/solo/common/menu.css" "$ASSETS/solo/common/"
cp "$WEB/solo/transit/index.html" "$WEB/solo/transit/game.css" "$WEB"/solo/transit/*.js "$ASSETS/solo/transit/"
cp -r "$WEB/solo/transit/maps" "$ASSETS/solo/transit/"
echo "Bundled $(find "$ASSETS" -type f | wc -l) files ($(du -sh "$ASSETS" | cut -f1)), $(find "$ASSETS/solo/transit/maps/cities" -name '*.json' ! -name index.json | wc -l) city maps"

docker build -q -t "$IMAGE" docker/ > /dev/null
run() {
  docker run --rm --user "$(id -u):$(id -g)" -e HOME=/tmp -e GRADLE_USER_HOME=/gradle \
    -e TRANSIT_KEYSTORE_PROPERTIES=/keys/keystore.properties \
    -v "$PWD":/work -v "$GRADLE_CACHE":/gradle -v "$KEY_DIR":/keys -w /work "$IMAGE" "$@"
}

if [[ ! -f "$KEY_DIR/keystore.properties" ]]; then
  pass=$(head -c 32 /dev/urandom | base64 | tr -dc 'A-Za-z0-9')
  run keytool -genkeypair -keystore /keys/release.jks -alias transitlines -keyalg RSA -keysize 3072 \
    -validity 10000 -storepass "$pass" -keypass "$pass" -dname "CN=Transit Lines" > /dev/null
  printf 'storeFile=/keys/release.jks\nstorePassword=%s\nkeyAlias=transitlines\nkeyPassword=%s\n' "$pass" "$pass" > "$KEY_DIR/keystore.properties"
  chmod 600 "$KEY_DIR/keystore.properties" "$KEY_DIR/release.jks"
  echo "Made a new signing key in $KEY_DIR: back it up."
fi

run gradle --no-daemon -q lintRelease testReleaseUnitTest assembleRelease

version=$(sed -n 's/.*versionName = "\(.*\)"/\1/p' app/build.gradle.kts)
code=$(sed -n 's/.*versionCode = \([0-9]*\).*/\1/p' app/build.gradle.kts)
apk="dist/TransitLines-$version.apk"
cp app/build/outputs/apk/release/app-release.apk "$apk"

# ---- checks: signed, aligned, and no system permissions at all (so no network). The one
# permission allowed is AndroidX's private, app-only DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION.
TOOLS=/opt/android-sdk/build-tools/35.0.0
cert=$(run $TOOLS/apksigner verify --print-certs "$apk" | sed -n 's/.*certificate SHA-256 digest: //p' | head -1)
[[ -n "$cert" ]] || { echo "APK is not signed" >&2; exit 1; }
run $TOOLS/zipalign -c -P 16 4 "$apk" > /dev/null
perms=$(run $TOOLS/aapt2 dump permissions "$apk" | grep 'uses-permission' | grep -v "name='io.github.devonhope.transitlines.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION'" || true)
[[ -z "$perms" ]] || { echo "APK asks for permissions:" >&2; echo "$perms" >&2; exit 1; }

size=$(stat -c %s "$apk")
sha=$(sha256sum "$apk" | cut -d' ' -f1)
printf '{"app":"Transit Lines","versionName":"%s","versionCode":%s,"size":%s,"sha256":"%s","certSha256":"%s","builtAt":"%s"}\n' \
  "$version" "$code" "$size" "$sha" "$cert" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > dist/info.json
echo "Built $apk ($((size / 1024)) KB), no system permissions, signing cert SHA-256 $cert"

if [[ -n "$PUBLISH" ]]; then
  mkdir -p "$PUBLISH"
  cp "$apk" "$PUBLISH/.transit-lines.apk.tmp" && mv "$PUBLISH/.transit-lines.apk.tmp" "$PUBLISH/transit-lines.apk"
  cp dist/info.json "$PUBLISH/.info.json.tmp" && mv "$PUBLISH/.info.json.tmp" "$PUBLISH/info.json"
  echo "Published to $PUBLISH"
fi
