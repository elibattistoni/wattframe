#!/usr/bin/env bash
# Builds the Android app and, if a phone is connected over USB, installs and starts it.
#   npm run android
# Everything it prints is also saved to build.log in the project folder.

set -uo pipefail
cd "$(dirname "$0")/.."
exec > >(tee build.log) 2>&1

APP_ID="org.wattframe.app"

stop() {
  echo
  echo "BUILD STOPPED: $1"
  exit 1
}

echo "== WattFrame Android build, $(date)"

# --- Node -------------------------------------------------------------------
# The supported range is the "engines" entry of package.json.
command -v node >/dev/null 2>&1 || stop "Node.js not found. Install Node 24.15 or newer."
node -e '
  const [major, minor, patch] = process.versions.node.split(".").map(Number);
  const supported =
    (major === 22 && (minor > 22 || (minor === 22 && patch >= 2))) ||
    (major === 24 && minor >= 15) ||
    major >= 26;
  process.exit(supported ? 0 : 1);
' || stop "Node $(node -v) found. The build tools need 22.22.2+, 24.15+ or 26 and later."

# --- Android SDK ------------------------------------------------------------
SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Library/Android/sdk}}"
[ -d "$SDK" ] || stop "Android SDK not found at $SDK. Install Android Studio, open it once and let the setup wizard finish."
export ANDROID_HOME="$SDK"

# --- JDK 21 -----------------------------------------------------------------
# Gradle (Android's build tool) is pinned to 8.14 by Capacitor 8 and runs on Java 17 to 24.
# Android Studio ships Java 25, which fails with "Unsupported class file major version 69".
# So the build uses a JDK 21: JAVA_HOME if it already points to one, else Homebrew's
# (brew install openjdk@21; it does not change the system Java), else any installed JDK 21.
is_jdk21() { [ -x "$1/bin/java" ] && "$1/bin/java" -version 2>&1 | grep -q 'version "21'; }
# Homebrew lives under /opt/homebrew on Apple Silicon and /usr/local on Intel Macs.
BREW_JDK21=""
if command -v brew >/dev/null 2>&1; then
  BREW_JDK21="$(brew --prefix openjdk@21 2>/dev/null)/libexec/openjdk.jdk/Contents/Home"
fi
if [ -n "${JAVA_HOME:-}" ] && is_jdk21 "$JAVA_HOME"; then
  :
elif [ -n "$BREW_JDK21" ] && is_jdk21 "$BREW_JDK21"; then
  export JAVA_HOME="$BREW_JDK21"
elif [ -x /usr/libexec/java_home ] && JDK21="$(/usr/libexec/java_home -v 21 2>/dev/null)" && is_jdk21 "$JDK21"; then
  export JAVA_HOME="$JDK21"
else
  stop "No JDK 21 found. Install one with: brew install openjdk@21"
fi

echo "node $(node -v) | sdk $SDK | java $JAVA_HOME"

# --- Web part and Capacitor -------------------------------------------------
[ -d node_modules ] || stop "Packages are not installed. Run: npm ci"

echo; echo "== web build"
npm run build || stop "The web build failed."

echo; echo "== cap sync (copies the web build into the Android project)"
npx cap sync android || stop "'npx cap sync android' failed."

# --- Native build -----------------------------------------------------------
echo; echo "== gradle assembleDebug"
(cd android && ./gradlew --console=plain assembleDebug) || stop "The Android build failed. The errors are above and in build.log."

APK="android/app/build/outputs/apk/debug/app-debug.apk"
[ -f "$APK" ] || stop "Build finished but $APK is missing."
echo; echo "APK: $APK ($(du -h "$APK" | cut -f1))"

# --- Install ----------------------------------------------------------------
[ "${1:-}" = "--no-install" ] && { echo; echo "BUILD OK (not installed)"; exit 0; }

ADB="$SDK/platform-tools/adb"
if [ -x "$ADB" ] && [ "$("$ADB" get-state 2>/dev/null)" = "device" ]; then
  echo; echo "== installing on the phone"
  "$ADB" install -r "$APK" || stop "adb install failed."
  # "am start" can print an error and still exit with 0, so its output is checked too.
  START_OUT="$("$ADB" shell am start -n "$APP_ID/.MainActivity" 2>&1)" ||
    stop "The app was installed but could not be started: $START_OUT"
  case "$START_OUT" in
    *Error*) stop "The app was installed but could not be started: $START_OUT" ;;
  esac
  echo "Installed and started on the phone."
else
  echo
  echo "No phone detected over USB, so nothing was installed."
  echo "Connect the phone with USB debugging enabled, accept the prompt on the phone, and run this again."
fi

echo
echo "BUILD OK"
