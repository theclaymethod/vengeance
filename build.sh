#!/bin/sh
set -eu
cd "$(dirname "$0")"
export PATH="$HOME/.blood/bin:$PATH"
if [ -z "${BLOOD_WASM_LD:-}" ] && ! command -v wasm-ld >/dev/null; then
    export BLOOD_WASM_LD="$(rustc --print target-libdir)/../bin/gcc-ld/wasm-ld"
fi
mkdir -p .vengeance
blood check
blood lint
blood build decoder --target wasm32-unknown-unknown --emit cdylib --opt s -o .vengeance/runtime.wasm
node --input-type=module <<'JS'
import { readFileSync } from 'node:fs'
const bytes = readFileSync('.vengeance/runtime.wasm')
const imports = WebAssembly.Module.imports(new WebAssembly.Module(bytes))
if (imports.length || bytes.length > 12288) throw Error('Expected a zero-import runtime up to 12 KiB')
console.log(bytes.length, 'bytes of Blood WASM, zero imports')
JS
blood build -o vengeance
