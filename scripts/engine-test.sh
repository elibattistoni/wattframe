#!/usr/bin/env bash
# Runs the session engine's tests on the computer. No phone, no emulator, no Android SDK.
#   npm run engine:test
# Extra arguments go to Gradle, e.g.: npm run engine:test -- --tests '*SessionEngineTest'

set -uo pipefail
cd "$(dirname "$0")/.."

stop() {
  echo
  echo "ENGINE TESTS STOPPED: $1"
  exit 1
}

# Gradle is pinned to 8.14 by Capacitor 8 and runs on Java 17 to 24, so the engine is built
# with the same JDK 21 as the Android app (see scripts/android.sh).
is_jdk21() { [ -x "$1/bin/java" ] && "$1/bin/java" -version 2>&1 | grep -q 'version "21'; }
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

# The engine is a Gradle build of its own (engine/settings.gradle). It is run with the
# Gradle wrapper of the Android project, so there is one pinned Gradle version.
android/gradlew --project-dir engine --console=plain test "$@" || stop "The engine tests failed. The errors are above."
