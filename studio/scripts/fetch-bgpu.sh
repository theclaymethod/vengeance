#!/bin/sh
# Clones bgpu v0.1.5 into .scratch/refs, where workspace.blood expects it. Not a submodule.
set -eu
cd "$(dirname "$0")/.."
commit=320d8dc
dir=.scratch/refs/bgpu
[ -d "$dir/.git" ] || git clone --quiet https://github.com/Joseluk/bgpu "$dir"
git -C "$dir" checkout --quiet "$commit"
# Blood 0.0.30 scopes CStr handles. Keep only the first missing symbol's text.
patch="$PWD/scripts/bgpu-blood-0.0.30.patch"
if ! git -C "$dir" apply --reverse --check --quiet "$patch"; then
    git -C "$dir" apply "$patch"
fi
git -C "$dir" log -1 --format='bgpu %h %s'
