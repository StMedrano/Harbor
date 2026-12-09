# Building the parent app on any machine

The Harbor Family parent app is built and sent to the owner group from a PC today. This is what a second machine — a
cloud environment, another computer — needs so that it produces the **same app**, not a different one that phones
refuse to install over it.

Nothing private is in this repository. Every private value is named here and supplied by the machine that builds.

## Why the signing key matters

Android only accepts an update that is signed with the same key as the build already on the phone. Until 0.32 the app
was signed with whatever **debug key** happened to be on the machine that built it, which is created per machine. A
build from anywhere else would have been refused as an update, and the only way in would have been to uninstall Harbor
— losing the pairing, the controls and the day's activity on that phone.

From 0.32 there is one Harbor development key. `apps/parent-android/app/build.gradle.kts` reads it from the
environment and signs the debug build with it. Without it the build still works and still signs with the machine's own
debug key, which is what CI does, since CI never installs on a phone.

**The key is not in this repository and must not be.** It is a file on each machine that builds, and an environment
variable in a cloud environment.

## What a machine needs

| Variable | What it is |
| --- | --- |
| `HARBOR_KEYSTORE` | path to the signing key. A PC uses this. |
| `HARBOR_KEYSTORE_BASE64` | the same key as base64, for a machine where no file can be placed. Use one or the other. |
| `HARBOR_KEYSTORE_PASSWORD` | its password |
| `HARBOR_KEY_ALIAS` | the key's name inside it; `harbor` |
| `HARBOR_SUPABASE_URL` | the development project, `https://<ref>.supabase.co` |
| `HARBOR_PUBLISHABLE_KEY` | its publishable client key, `sb_publishable_…` |
| `HARBOR_FIREBASE_PROJECT` | the Firebase project id |
| `HARBOR_GOOGLE_SERVICES_BASE64` | `google-services.json` as base64 |
| `GOOGLE_APPLICATION_CREDENTIALS` | only to upload: a service account JSON with the **Firebase App Distribution Admin** role |

Every value except the last is written out for this family's development project by the helper on the owner's PC, in
`Downloads\harbor-cloud-env.txt`. That file is private: it is not in the repository and does not belong in a chat.

## Building

- **On the PC:** `apps/parent-android/scripts/install-on-phone.ps1`, which builds the branch you are on, reads the key
  from `Downloads\harbor-signing.properties` (or wherever `-Signing` / `HARBOR_SIGNING` points) and either installs over
  USB or uploads with `-Distribute -Groups owner`. It says plainly when no key file is found, because the build then
  carries that PC's debug key and a paired phone refuses it.

  This replaces the per-version `build-harbor-parent-dev-<version>.ps1` helpers that lived in `Downloads`. Those
  hardcoded one version and one branch and had to be reissued each release; the versions they knew about stop at 0.37.
  They also left the checkout on a detached HEAD, which once sent commits off-branch and made a push a silent no-op.
  This script checks the branch out properly and leaves it checked out.
- **Anywhere else:** `scripts/build-parent-dev.sh`, and `scripts/build-parent-dev.sh --distribute` to upload as well.
  It needs a JDK 17 or newer (`JAVA_HOME`), the Android SDK (`ANDROID_HOME`) with platform 37 and build-tools, and,
  to upload, the Firebase CLI.

Both print the certificate the APK was signed with. It should read
`CN=Harbor Family development, OU=Harbor Family, O=Harbor Family, C=US` wherever the build ran.

## Setting up a fresh machine

A cloud environment starts with neither the Android SDK nor the Firebase CLI. Once per environment:

```sh
# A JDK 17 or newer, and the command line tools.
sudo apt-get update && sudo apt-get install -y openjdk-17-jdk unzip
export JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64
export ANDROID_HOME="$HOME/android-sdk"
mkdir -p "$ANDROID_HOME/cmdline-tools"
curl -fsSL -o /tmp/tools.zip https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip
unzip -q /tmp/tools.zip -d "$ANDROID_HOME/cmdline-tools" && mv "$ANDROID_HOME/cmdline-tools/cmdline-tools" "$ANDROID_HOME/cmdline-tools/latest"

# What this app builds against. Accepting the licences is required and is the Google SDK licence, not Harbor's.
yes | "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" --licenses >/dev/null
"$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" "platform-tools" "platforms;android-37" "build-tools;36.0.0"

# Only needed to upload.
npm install -g firebase-tools
```

Keep `JAVA_HOME` and `ANDROID_HOME` in the environment, beside the variables in the table above.

## The service account, for uploading from a cloud environment

The Firebase CLI on the PC uses the owner's own Google login, which a cloud environment cannot have. Instead, in the
Google Cloud console for the Firebase project: create a service account, give it the **Firebase App Distribution
Admin** role, create a JSON key for it, and put that file on the build machine with `GOOGLE_APPLICATION_CREDENTIALS`
naming it. The Firebase CLI picks it up on its own; no `firebase login` is needed.

Only the owner can do this: it is their Google account, and the key it issues can publish builds to testers.

## The one-off cost of the new key

0.32 is the first build with the Harbor key, so it is signed differently from 0.31 and earlier. **Both phones have to
uninstall Harbor Family before installing 0.32**, and the child phone has to be paired again afterwards. Every build
from 0.32 onwards installs over the one before it, from either machine.
