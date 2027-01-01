# THE RELAY

**dereknee** · 105 s · 24 fps · Blender 5.2 · An independent CGI short

The ship has landed on Mars. The dashboard still reads **234 m**.

At frame 2017, the rover stops and all eight tracks fall silent. Listen for the first grains of sand falling from the astronaut’s boot. At frame 2364, the porch light appears in the astronaut’s eye.

[Watch the short](film.mp4) · [Look through the stills](Posters/README.md) · [Shot list](Shots.csv) · [Credits](CREDITS.md)

## Recut the film

Extract the whole project. Keep **Picture**, **Sound** and **Type** beside **THE-RELAY-Edit.blend**. Open the file in Blender 5.2 and press Space to play. Save a copy in the same directory before changing the cut. The project uses relative paths. No add-ons, Python installation or network connection are needed to edit it.

| Channels | What to change |
| --- | --- |
| 11 | Three independent date captions, with opacity keyframes |
| 10 | 36 graded, textless shots and the end card |
| 9 | Black underlay |
| 1–6 | Tower, cabin, pulse, engines, rover, breath and sand |
| 7–8 | Score and the final sustained note |

Try muting channel 8 during E04, then play frames 2305–2400 again with it enabled. The eight 48 kHz stereo files in **Sound** are trimmed print stems at unity gain. Their positions are in **Conform.json**. Frame 1 is time zero and each frame lasts 2,000 samples.

Choose **Render → Render Animation** to export your cut to **Exports** with the saved H.264 and AAC settings. If Blender is on your PATH, you can also run this command from the project directory.

```
blender --background THE-RELAY-Edit.blend --render-anim
```

The community edition has a 1920 × 804 picture timeline and a 4096 × 1716 camera stage. **film.mp4** is the finished reference, encoded from the 4K master. **preview.mp4** is a silent seven-second loop. The [poster folder](Posters/README.md) includes six widescreen posters, three triptychs and twelve clean 4K stills.

## Build the 3D stage

From this directory run the following with Blender 5.2 and its bundled Python. On macOS you can replace `blender` with `/Applications/Blender.app/Contents/MacOS/Blender`. Allow space for a roughly 681 MB scene and additional working memory for 23 million triangles.

```
blender --background --factory-startup --python-exit-code 1 --python src/relay_scene.py
```

Open **build/THE-RELAY-Stage.blend**. Use Camera View to jump between the 37 cameras. The scene includes 183 rigs, 14 eye poses and 11 embedded textures. In the Text Editor, open **03 PERFORMANCE** to inspect the eyelids, gaze and visor. The script reads the compact mesh parts in **Assets/Geometry**, reconstructs the rigs and binds a camera to each edit. No downloads or third-party plug-ins are required. Move the generated scene aside before building again.

| Frames, inclusive | Sequence | A place to start |
| --- | --- | --- |
| 1–432 | The catch | The tower takes the load at frame 124 |
| 433–912 | The refill | Silence across the cut at frame 433 |
| 913–1488 | The fire | Follow the planet’s limb into the plasma |
| 1489–2016 | The last 234 metres | Passenger camera at 1873, dashboard at 1919 |
| 2017–2454 | Home | The eye at 2305, the reflection at 2364 |
| 2455–2520 | End card | Change the end plate in Type |

The stage supports changes to geometry, animation, lighting and lenses. The production Metal renderer and third-party shader sources are excluded. Cycles approximates the final atmosphere, exhaust and lens effects. To use a new render, replace its shot on channel 10 of the edit. The two projects do not update each other automatically.

## Rebuild the soundtrack

Optional. With Python 3.12 and FFmpeg on your PATH, run these commands from the project root in a virtual environment.

```
python -m pip install -r requirements.txt
python soundtrack.py
python master_audio.py
```

The scripts generate eight layers and a stereo master at **.sound/THE-RELAY-Mix.wav**. The rendered music and effects are also available separately there. The rover foley uses six wheel-angle curves in **Assets/odometry.npz** and 48 tread contacts per revolution. The script outputs are separate from the trimmed edit stems. To audition a new full mix, mute channels 1–8 and place the master at frame 1 on a free channel.

## Verify or rebuild

Check media, timing and audio with the first command. It writes 37 sample frames and a stereo mix to **build/readback**. Run the second after building the stage to check camera and rig motion, embedded images, visibility and the eye performance.

```
blender --background THE-RELAY-Edit.blend --python-exit-code 1 --python src/check_edit.py
blender --background build/THE-RELAY-Stage.blend --python-exit-code 1 --python src/check_scene.py
```

To rebuild the edit from **Conform.json** in a separate copy, first move the existing **THE-RELAY-Edit.blend** out of that copy, then run the following.

```
blender --background --factory-startup --python-exit-code 1 --python src/editor.py
```

## Share your cut

Original Python code is under MIT. Original artistic contributions are under CC BY 4.0. Credit **THE RELAY by dereknee**, indicate changes and preserve relevant third-party attributions and links in [CREDITS.md](CREDITS.md). See [LICENSE](LICENSE) for scope and terms. This is speculative fiction. The mission dates and outcomes are imagined. No affiliation with SpaceX or Tesla.
