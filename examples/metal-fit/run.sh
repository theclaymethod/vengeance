#!/bin/sh
set -eu
here=$(dirname "$0")
start=$PWD
cd "$here/../.."
out=.scratch/metal-fit
mkdir -p "$out"
unset UPDATE_MODEL
if [ "${1:-}" = "--coreml" ]; then
  shift
  "${PYTHON:-python3}" examples/metal-fit/head.py dist/relief/weights.int8.bin "$out/head.mlmodel"
  export UPDATE_MODEL="$out/head.mlmodel"
fi
if [ "$#" -gt 1 ]; then echo "Usage: run.sh [--coreml] [roughness.f32]" >&2; exit 2; fi
if [ "$#" -eq 1 ]; then
  case "$1" in /*) ;; *) set -- "$start/$1" ;; esac
fi
swiftc -O examples/metal-fit/fit.swift -o "$out/fit"
"$out/fit" "$@"
