#!/usr/bin/env bash
# Compile and test with no network and no cached results. Fetch first, stop Bazel, then run this
# inside a network namespace or container that has only a loopback interface.
set -euo pipefail

interfaces=$(tail -n +3 /proc/net/dev | cut -d: -f1 | tr -d ' ')
if [[ "$interfaces" != lo ]]; then
  echo "Expected only a loopback interface, found: ${interfaces//$'\n'/ }" >&2
  exit 1
fi

log=$(mktemp)
trap 'rm -f "$log"' EXIT
bazelisk clean
bazelisk test --config=ci --nofetch --disk_cache= --execution_log_json_file="$log" //apps/... //packages/...

# A reused result would prove nothing, so require compiles and tests that really ran.
jq -se '
  def ran($m): [.[] | select(.mnemonic == $m)] | length > 0 and all(.[]; .cacheHit != true);
  ran("TsProject") and ran("TestRunner")
' "$log" >/dev/null || {
  echo 'The TypeScript compile or the tests did not execute.' >&2
  exit 1
}
echo 'Compiled and tested with only a loopback interface.'
