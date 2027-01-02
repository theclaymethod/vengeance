#!/bin/sh
set -eu
cd "$(dirname "$0")"
export PATH="$HOME/.blood/bin:$PATH"
mkdir -p .relic

wasm_sha=$(shasum workspace.blood loader/*.blood | shasum | cut -d' ' -f1)
bin_sha=$(shasum workspace.blood package.blood src/*.blood pkg/package.blood pkg/src/*.blood loader/*.blood vgpu-metal/*.blood | shasum | cut -d' ' -f1)

need_wasm=1
[ -f .relic/runtime.wasm ] && [ "$(cat .relic/.wasm.sha 2>/dev/null || true)" = "$wasm_sha" ] && need_wasm=0
need_bin=1
[ -x relic ] && [ "$(cat .relic/.bin.sha 2>/dev/null || true)" = "$bin_sha" ] && need_bin=0
[ "$need_wasm" -eq 0 ] && [ "$need_bin" -eq 0 ] && exit 0

pids=""
if [ "$need_wasm" -eq 1 ]; then
    if [ -z "${BLOOD_WASM_LD:-}" ] && ! command -v wasm-ld >/dev/null; then
        export BLOOD_WASM_LD="$(rustc --print target-libdir)/../bin/gcc-ld/wasm-ld"
    fi
    (
        blood build decoder --target wasm32-unknown-unknown --emit cdylib --opt s -o .relic/runtime.wasm
        node --input-type=module -e "import{readFileSync}from'node:fs';const b=readFileSync('.relic/runtime.wasm');if(WebAssembly.Module.imports(new WebAssembly.Module(b)).length||b.length>12288)throw Error('Expected a zero-import runtime up to 12 KiB');console.log(b.length,'bytes of Blood WASM, zero imports')"
        printf '%s\n' "$wasm_sha" > .relic/.wasm.sha
    ) &
    pids="$pids $!"
fi

if [ "$need_bin" -eq 1 ]; then
    (
        blood lint
        blood build -o relic
        printf '%s\n' "$bin_sha" > .relic/.bin.sha
    ) &
    pids="$pids $!"
fi

for p in $pids; do wait "$p"; done
