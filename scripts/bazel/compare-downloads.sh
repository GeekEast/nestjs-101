#!/usr/bin/env bash
# Manual Linux diagnostic. Both trials use a new output base and no action cache.
# Prime only content-addressed archive files. Expanded trees are always rebuilt.
set -euo pipefail
dir=$(mktemp -d)
for mode in cold warm; do
  mkdir "$dir/$mode"
  if [[ "$mode" == warm ]]; then
    cp -a "$dir/cold/content_addressable" "$dir/warm/"
  fi
  echo "Measuring $mode repository downloads"
  bazelisk --batch --output_base="$dir/out-$mode" build --config=ci --disk_cache= \
    --repository_cache="$dir/$mode" --profile="$dir/$mode.gz" //:api_image
  node scripts/bazel/timing.mjs "$dir/$mode.gz"
done
