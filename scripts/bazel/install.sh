#!/usr/bin/env bash
# Linux amd64 image builders only. Bazelisk reads the workspace .bazelversion.
set -euo pipefail
mkdir -p "$1"
curl -fsSL --retry 3 https://github.com/bazelbuild/bazelisk/releases/download/v1.31.0/bazelisk-linux-amd64 -o "$1/bazelisk"
echo "37c6c243a5a0d2cb6a16a74012c108c47ae9eb5c0455251881e66e7f393a4ce1  $1/bazelisk" | sha256sum -c
chmod +x "$1/bazelisk"
