#!/usr/bin/env bash
# Builds the signed Game Night APK: every game on the website, playing offline. The site's
# pages are copied into the app; the room games run on the phone that hosts them (host/), and
# other phones on its hotspot or Wi-Fi join from their browser. Builds in Docker: no local JDK,
# Android SDK or Node needed.
#
#   ./build.sh                 tests, lint, then dist/GameNight-<version>.apk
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
NODE_IMAGE=node:22-alpine # as the website's Dockerfile
GRADLE_CACHE=${GRADLE_CACHE:-$HOME/.cache/transit-lines-gradle}
NPM_CACHE=${NPM_CACHE:-$HOME/.cache/game-night-app-npm}
KEY_DIR=${TRANSIT_KEY_DIR:-$HOME/.config/game-night/transit-keystore}
REPO=$(cd ../.. && pwd)
ASSETS=app/src/main/assets/www
mkdir -p "$GRADLE_CACHE" "$NPM_CACHE" dist "$KEY_DIR"
chmod 700 "$KEY_DIR"

# ---- the website's pages, as the site serves them (minus the map editor and the TV page: they need the server)
rm -rf "$ASSETS"
mkdir -p "$ASSETS"
cp -r "$REPO/public/." "$ASSETS/"
rm -rf "$ASSETS/solo/transit/editor" "$ASSETS"/tv*

# ---- the room engine for hosting, and the game lists (host/build.mjs)
docker run --rm --user "$(id -u):$(id -g)" -e HOME=/tmp -e npm_config_cache=/npm \
  -v "$NPM_CACHE":/npm -v "$REPO":/repo -w /repo/android/transit/host "$NODE_IMAGE" \
  sh -c "npm ci --no-audit --no-fund --loglevel=error && node build.mjs /repo /repo/android/transit/$ASSETS"
echo "Bundled $(find "$ASSETS" -type f | wc -l) files ($(du -sh "$ASSETS" | cut -f1))"

docker build -q -t "$IMAGE" docker/ > /dev/null
run() {
  docker run --rm --user "$(id -u):$(id -g)" -e HOME=/tmp -e GRADLE_USER_HOME=/gradle \
    -e TRANSIT_KEYSTORE_PROPERTIES=/keys/keystore.properties \
    -v "$PWD":/work -v "$GRADLE_CACHE":/gradle -v "$KEY_DIR":/keys -w /work "$IMAGE" "$@"
}

if [[ ! -f "$KEY_DIR/keystore.properties" ]]; then
  pass=$(head -c 32 /dev/urandom | base64 | tr -dc 'A-Za-z0-9')
  run keytool -genkeypair -keystore /keys/release.jks -alias transitlines -keyalg RSA -keysize 3072 \
    -validity 10000 -storepass "$pass" -keypass "$pass" -dname "CN=Game Night" > /dev/null
  printf 'storeFile=/keys/release.jks\nstorePassword=%s\nkeyAlias=transitlines\nkeyPassword=%s\n' "$pass" "$pass" > "$KEY_DIR/keystore.properties"
  chmod 600 "$KEY_DIR/keystore.properties" "$KEY_DIR/release.jks"
  echo "Made a new signing key in $KEY_DIR: back it up."
fi

run gradle --no-daemon -q :lan:test lintRelease testReleaseUnitTest assembleRelease

version=$(sed -n 's/.*versionName = "\(.*\)"/\1/p' app/build.gradle.kts)
code=$(sed -n 's/.*versionCode = \([0-9]*\).*/\1/p' app/build.gradle.kts)
apk="dist/GameNight-$version.apk"
cp app/build/outputs/apk/release/app-release.apk "$apk"

# ---- checks: signed, aligned, and asking for nothing beyond what hosting needs
TOOLS=/opt/android-sdk/build-tools/35.0.0
cert=$(run $TOOLS/apksigner verify --print-certs "$apk" | sed -n 's/.*certificate SHA-256 digest: //p' | head -1)
[[ -n "$cert" ]] || { echo "APK is not signed" >&2; exit 1; }
run $TOOLS/zipalign -c -P 16 4 "$apk" > /dev/null
ALLOWED="android.permission.INTERNET|android.permission.FOREGROUND_SERVICE|android.permission.FOREGROUND_SERVICE_SPECIAL_USE"
ALLOWED+="|android.permission.POST_NOTIFICATIONS|io.github.devonhope.transitlines.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION"
perms=$(run $TOOLS/aapt2 dump permissions "$apk" | grep 'uses-permission' | grep -Ev "name='($ALLOWED)'" || true)
[[ -z "$perms" ]] || { echo "APK asks for permissions it shouldn't:" >&2; echo "$perms" >&2; exit 1; }

size=$(stat -c %s "$apk")
sha=$(sha256sum "$apk" | cut -d' ' -f1)
printf '{"app":"Game Night","versionName":"%s","versionCode":%s,"size":%s,"sha256":"%s","certSha256":"%s","builtAt":"%s"}\n' \
  "$version" "$code" "$size" "$sha" "$cert" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > dist/info.json
echo "Built $apk ($((size / 1024)) KB), signing cert SHA-256 $cert"

if [[ -n "$PUBLISH" ]]; then
  mkdir -p "$PUBLISH"
  cp "$apk" "$PUBLISH/.transit-lines.apk.tmp" && mv "$PUBLISH/.transit-lines.apk.tmp" "$PUBLISH/transit-lines.apk"
  cp dist/info.json "$PUBLISH/.info.json.tmp" && mv "$PUBLISH/.info.json.tmp" "$PUBLISH/info.json"
  echo "Published to $PUBLISH"
fi
