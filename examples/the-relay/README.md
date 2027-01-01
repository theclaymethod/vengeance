# The Relay

A WebGPU player for scenes from [THE RELAY](https://flowith.io/community/the-relay), a short by dereknee (Derek Nee). A zero-import Blood WASM module evaluates the cuts, camera, rig transforms and wheel odometry. A Relic field lights the scene.

## Set up

`relay_world.bin.gz` (40 MB) holds the Mars valley, the booster, the docking hardware, the dash console and the crew, and is not committed. Run the script again after pulling changes to `pack_world.py`. Build it from the film's public project files. The script checks each download against the hashes in `src_data/files.json` and keeps them in `.scratch/the-relay-src`.

```sh
uv run --with numpy --with pillow --with scipy python examples/the-relay/fetch_world.py
python3 -m http.server 17907 --bind 127.0.0.1
```

Open [The Relay](http://127.0.0.1:17907/examples/the-relay/).

## Rebuild the player

Blood 0.0.30 and `wasm-ld` rebuild `relay_player.wasm` from [player.blood](player.blood).

```sh
cd examples/the-relay
blood build --target wasm32-unknown-unknown --emit cdylib -o relay_player.wasm
```

`relay_anim.bin`, `relay_geo.bin` and `relay_meta.json` are committed outputs of `extract_relay.py` and `pack_geo.py`. Both scripts read intermediates from `/tmp` that are no longer kept, so they document how those files were made but do not run as is.

## Credits

The original code is MIT licensed and the original art is CC BY 4.0, by dereknee. See the [license](src_data/LICENSE) and the [source and asset attribution](src_data/CREDITS.md), which covers the head scan, textures and planet maps. Keep both with any copy.
