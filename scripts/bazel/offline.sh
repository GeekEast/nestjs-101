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

# A missing or reused result would prove nothing.
node scripts/bazel/executed.mjs "$log"
echo 'Compiled and tested with only a loopback interface.'
