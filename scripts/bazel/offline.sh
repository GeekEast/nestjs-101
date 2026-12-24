#!/usr/bin/env bash
# Compile with no network and no cached results. Fetch first, stop Bazel, then run this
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
bazelisk build --config=ci --nofetch --disk_cache= --execution_log_json_file="$log" //packages/...

# A reused result would prove nothing, so require a compile that really ran.
jq -se '[.[] | select(.mnemonic == "TsProject")] | length > 0 and all(.[]; .cacheHit != true)' "$log" >/dev/null || {
  echo 'The TypeScript compile did not execute.' >&2
  exit 1
}
echo 'Compiled with only a loopback interface.'
