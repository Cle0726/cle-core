#!/usr/bin/env bash
# Use a disposable checkout on a Mac. No developer account, signing, gateway credentials or real model.
set -euo pipefail
cd "$(dirname "$0")/../.."
repo="$PWD"
app="$repo/apps/ios/Pinkie"
lab="$(mktemp -d "${TMPDIR:-/tmp}/pinkie-ios.XXXXXXXX")"
testFile="$app/Tests/DshBridgeTests.swift"
[[ ! -e "$testFile" ]] || { echo "$testFile already exists"; exit 1; }
phone=""
server=""
cleanup() {
  if [[ -n "$server" ]]; then kill "$server" 2>/dev/null || true; wait "$server" || true; fi
  if [[ -n "$phone" ]]; then xcrun simctl delete "$phone" || true; fi
  rm -f "$testFile"
  rm -rf "$lab"
}
trap cleanup EXIT
runtime="$lab/pinkie-dsh/runtime"
mkdir -p "$runtime"
cp tools/pinkie-dsh-sdk/*.json "$runtime/"
(cd "$runtime" && npm ci --ignore-scripts --no-audit --no-fund)
node tools/pinkie-dsh-ios/host.mjs "$lab" > "$lab/host.log" 2>&1 &
server=$!
for _ in {1..100}; do
  if [[ -s "$lab/endpoint" ]]; then break; fi
  kill -0 "$server" || { cat "$lab/host.log"; exit 1; }
  sleep 0.2
done
cp tools/pinkie-dsh-ios/DshBridgeTests.swift "$testFile"
{
  printf '\nprivate let dshTestURL = "%s"\n' "$(sed -n '1p' "$lab/endpoint")"
  printf 'private let dshTestID = "%s"\n' "$(sed -n '2p' "$lab/endpoint")"
} >> "$testFile"
cd "$app"
xcodegen generate
read -r device runtimeID < <(xcrun simctl list devices available -j | python3 -c '
import json,sys
devices=json.load(sys.stdin)["devices"]
for k in sorted((k for k in devices if ".iOS-" in k),key=lambda k:tuple(map(int,k.split("iOS-")[-1].split("-"))),reverse=True):
    phones=[p for p in devices[k] if p["name"].startswith("iPhone")]
    if phones:
        print(phones[-1]["deviceTypeIdentifier"], k)
        break')
phone="$(xcrun simctl create "pinkie-dsh-$(uuidgen)" "$device" "$runtimeID")"
echo "Testing on $device, $runtimeID"
xcrun simctl boot "$phone"
xcodebuild test -project Pinkie.xcodeproj -scheme Pinkie -destination "id=$phone" \
  -only-testing:PinkieTests/DshBridgeTests -parallel-testing-enabled NO \
  -derivedDataPath "$lab/build" -skipPackagePluginValidation PINKIE_BASE_URL=http://127.0.0.1:1 \
  > "$lab/xcode.log" 2>&1 || {
    cat "$lab/host.log"
    grep -E 'error:|failed|DshBridgeTests\.' "$lab/xcode.log" | tail -50 || tail -30 "$lab/xcode.log"
    exit 1
  }
cat "$lab/host.log"
grep -F 'PASS iOS -> DSH:' "$lab/host.log"
grep -E 'Test Case .*testSimulatorDocuments.*passed' "$lab/xcode.log"
