#!/bin/bash
# Package a release with credentials held only for this step on the macOS runner.
set -euo pipefail
umask 077
: "${MACOS_DEVELOPER_TEAM_ID:?Missing Developer Team ID}"
: "${MACOS_CERTIFICATE_P12_BASE64:?Missing Developer ID Application identity}"
: "${MACOS_CERTIFICATE_PASSWORD:?Missing PKCS#12 password}"
: "${NOTARY_KEY_P8_BASE64:?Missing App Store Connect team key}"
: "${NOTARY_KEY_ID:?Missing notary Key ID}"
: "${NOTARY_ISSUER_ID:?Missing notary Issuer ID}"

scratch=$(mktemp -d "${RUNNER_TEMP:?}/loongpass-sign.XXXXXX")
keychain="$scratch/signing.keychain-db"
cleanup() {
  security delete-keychain "$keychain" >/dev/null 2>&1 || true
  rm -rf "$scratch"
}
trap cleanup EXIT
password=$(openssl rand -hex 32)
security create-keychain -p "$password" "$keychain"
security unlock-keychain -p "$password" "$keychain"
security set-keychain-settings -lut 21600 "$keychain"
printf '%s' "$MACOS_CERTIFICATE_P12_BASE64" | base64 -D > "$scratch/certificate.p12"
security import "$scratch/certificate.p12" -k "$keychain" -P "$MACOS_CERTIFICATE_PASSWORD" -T /usr/bin/codesign >/dev/null
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$password" "$keychain" >/dev/null
printf '%s' "$NOTARY_KEY_P8_BASE64" | base64 -D > "$scratch/notary.p8"
xcrun notarytool store-credentials LoongPass --keychain "$keychain" --key "$scratch/notary.p8" \
  --key-id "$NOTARY_KEY_ID" --issuer "$NOTARY_ISSUER_ID"
unset MACOS_CERTIFICATE_P12_BASE64 MACOS_CERTIFICATE_PASSWORD NOTARY_KEY_P8_BASE64 password
python3 tool/notarize_macos.py "$1" "$2" --team-id "$MACOS_DEVELOPER_TEAM_ID" \
  --keychain "$keychain" --keychain-profile LoongPass
