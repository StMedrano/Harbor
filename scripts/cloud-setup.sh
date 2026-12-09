#!/usr/bin/env bash
# Setup script for the "Harbor" Claude Code cloud environment.
#
# This file is NOT read from the repository. Paste it into the environment's "Setup script" box
# (claude.ai/code -> the environment -> Setup script). It lives here so it is reviewed and versioned
# like anything else, and so the copy in the box can be diffed against a known good one.
#
# It runs as root on Ubuntu 24.04, once per environment, before Claude starts and before the
# environment's variables are set. The filesystem is then snapshotted and reused, so this only has to
# be fast the first time — but a script that takes much over five minutes is not cached at all, and
# then every session pays for it. Keep it to tools.
#
# It must exit 0. A failure here does not block a session: it only means the suites that need the
# missing tool cannot run, which the script says plainly rather than leaving a confusing error later.
set -uo pipefail

note() { printf '[harbor-setup] %s\n' "$*"; }

# Node 22 and OpenJDK 21 with Gradle are already in the image. Deno is not, and four of the repository's
# test suites need it: tests/release, tests/play-reviews, tests/functions and scripts/check-environment-mapping.ts.
DENO_VERSION="v2.9.7" # Pinned to the version CI's database job uses, so a frozen lockfile resolves the same way.

if command -v deno >/dev/null 2>&1; then
  note "deno already present: $(deno --version | head -1)"
else
  note "installing deno ${DENO_VERSION}"
  if ! command -v unzip >/dev/null 2>&1; then
    # deno's installer unpacks a zip. Guarded so an image that already has unzip pays nothing.
    apt-get update -qq || true
    apt-get install -y -qq unzip || true
  fi
  curl -fsSL https://deno.land/install.sh | DENO_INSTALL=/usr/local sh -s "${DENO_VERSION}" || true
fi

if command -v deno >/dev/null 2>&1; then
  note "deno ok: $(deno --version | head -1)"
else
  # Reached when the environment's network policy does not allow the download. "Limited" takes extra
  # domains, one per line, so this is a setting to change rather than a reason to abandon the script.
  note "DENO NOT INSTALLED. Add these to the environment's allowed domains and rebuild:"
  note "  deno.land"
  note "  dl.deno.land"
  note "  *.githubusercontent.com"
  note "Until then, skip the Deno suites; everything else in the repository still works."
fi

# The Android SDK is deliberately not installed. It is a large download, it would put this script near
# or over the caching limit, and nothing in a cloud session needs it: GitHub Actions already runs the
# full 553-test Android suite with the CI fixture on every push, and a release build needs the upload
# keystore, which must never reach a cloud environment. To try it anyway, set HARBOR_CLOUD_ANDROID=1 in
# the environment's variables — but the variables are read AFTER this script, so it has to be inline here.
HARBOR_CLOUD_ANDROID="${HARBOR_CLOUD_ANDROID:-0}"
if [ "${HARBOR_CLOUD_ANDROID}" = "1" ]; then
  note "installing the Android command line tools and SDK (this is the slow path)"
  export ANDROID_HOME=/opt/android-sdk
  mkdir -p "${ANDROID_HOME}/cmdline-tools"
  cd /tmp || exit 0
  curl -fsSLo cmdline-tools.zip https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip || true
  if [ -f cmdline-tools.zip ]; then
    unzip -q cmdline-tools.zip -d "${ANDROID_HOME}/cmdline-tools" || true
    mv "${ANDROID_HOME}/cmdline-tools/cmdline-tools" "${ANDROID_HOME}/cmdline-tools/latest" 2>/dev/null || true
    yes | "${ANDROID_HOME}/cmdline-tools/latest/bin/sdkmanager" --licenses >/dev/null 2>&1 || true
    "${ANDROID_HOME}/cmdline-tools/latest/bin/sdkmanager" \
      "platform-tools" "platforms;android-37" "build-tools;36.0.0" >/dev/null 2>&1 || true
    printf 'export ANDROID_HOME=%s\nexport ANDROID_SDK_ROOT=%s\n' "${ANDROID_HOME}" "${ANDROID_HOME}" \
      > /etc/profile.d/android-sdk.sh
    note "Android SDK at ${ANDROID_HOME}. Build with -PparentCiFixture=true; a plain build needs"
    note "parent.properties, which is not in the repository."
  else
    note "Android command line tools could not be downloaded; allow dl.google.com if you want them."
  fi
else
  note "skipping the Android SDK (set HARBOR_CLOUD_ANDROID=1 to install it)"
fi

note "done"
exit 0
