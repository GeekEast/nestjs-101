#!/usr/bin/env bash
# No registry credentials needed. A separate workflow step pushes the final image.
set -euo pipefail
target=${1:?image target}
tag=${2:?local tag}
case "$target" in
  //:api_image|//:web_image|//:patient_image|//:clinician_image|//:support_image) ;;
  *) exit 2 ;;
esac
scratch=$(mktemp -d)
trap 'rm -f "$scratch/build.gz"; rmdir "$scratch"' EXIT

# This stage has no dependency on the application tar. Let BuildKit populate its
# local cache while Bazel resolves the workspace. The image target is still authoritative.
if [[ "$target" == //:api_image ]]; then
  docker buildx build --platform linux/amd64 --target dependencies --output type=cacheonly . &
  deps=$!
fi
bazelisk run --config=ci --profile="$scratch/build.gz" "$target" -- "$tag"
if [[ -n "${deps:-}" ]]; then
  wait "$deps" || echo 'Dependency warmup missed. The completed image build resolved all inputs.'
fi
node scripts/bazel/timing.mjs "$scratch/build.gz"
