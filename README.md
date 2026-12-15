# Horizon Grass

**Instanced grass for three.js with terrain-horizon culling.** Grass and objects hidden behind hills are skipped before they are drawn. It drops onto any terrain with one call.

[![Horizon Grass in motion: click for the full 2-minute walkthrough](docs/preview.webp)](https://suddlemercury.github.io/horizon-grass/docs/walkthrough.html)

▶ **[Watch the full 2-minute walkthrough](https://suddlemercury.github.io/horizon-grass/docs/walkthrough.html)** · [download the MP4](docs/horizon-grass-walkthrough.mp4) · [live demo](https://suddlemercury.github.io/horizon-grass/)

![Debug view: the player camera (yellow) and only the grass it can actually see](docs/debug-view.jpg)

| Golden hour mood | Grass on your own mesh |
|---|---|
| ![Golden hour](docs/golden-hour.jpg) | ![Own mesh](docs/own-mesh.jpg) |

```js
import { HorizonGrass } from './horizon-grass.js';

const grass = HorizonGrass.create({ scene, camera, terrain });  // your mesh, a glTF, a height function or a heightmap

renderer.setAnimationLoop(() => {
  grass.update(dt);
  renderer.render(scene, camera);
});
```

## Try it

Serve the repo folder over http and open the pages:

```bash
python -m http.server 8000      # or: npx serve
```

| Page | What it shows |
|---|---|
| `index.html` | The full demo, built only on the public API. It has a debug view, moods, presets, painting, vehicles, trees, props, a giant teddy bear and birds. |
| `examples/basic.html` | Grass on your own terrain mesh, in about 10 lines. |
| `examples/infinite.html` | Endless terrain from a height function. |

To host it on GitHub Pages: open **Settings → Pages**, choose **Deploy from a branch**, then `main` and `/ (root)`. The demo will be live at `https://<you>.github.io/horizon-grass/`.

## Repository layout

```
horizon-grass.js        the library (one ES module, depends only on three)
index.html              full demo
models.js, models/      demo vehicles (embedded models + sources)
examples/               basic.html, infinite.html
llms.txt                usage notes for AI coding assistants
ports/                  Godot 4, Unity, Unreal Engine 5 ports of the core algorithm (see below)
docs/                   screenshots
```

## Features

**Terrain**

- Works on any terrain: a `Mesh` or `Group`, including a loaded glTF, whose heights are read directly from its triangles.
- Also takes a height function `heightAt(x, z)` for endless worlds (the height window follows the camera), or a raw heightmap.
- Grass only grows where the mesh actually is.

**Culling**

- **Horizon culling, every frame.** A 512 × 64 horizon map is built around the camera (about 1–2 ms on the CPU). Whole chunks behind hills are skipped on the CPU, and single blades in the vertex shader.
- **Frustum culling per blade,** feathered just outside the view so no chunk edges show.
- **Object culling:** your meshes and InstancedMeshes register with one call and are hidden when they are behind hills or outside the view.

**Detail and LOD**

- Smooth per-blade density falloff, plus fewer blade segments with distance (4, then 2, then 1).
- A circular, dithered fade at `maxDistance`.

**Grass**

- Two grass types: detailed blades, or cross-billboard clumps from a texture atlas (4 variants built in, or supply your own).
- 10 presets: Wild meadow, Kentucky bluegrass, Perennial ryegrass, Tall fescue, Dry savanna, Autumn russet, Frosted morning, Bowed (Tsushima-style), Stylized toon, Clover lawn.
- 4 quality levels: Performance, Balanced, High, Ultra.

**Wind**

- Rolling gust fronts, sway and per-blade flutter.
- Blades bend along an arc, so their length is preserved.
- A bright sheen follows each gust.
- Strength, direction, noise scale and speed are all adjustable.

**Interaction**

- Up to 8 nearest influences (player, vehicles, anything) push grass aside.
- Trail sources such as tyres and feet flatten grass, which recovers over time.

**Maps**

- **Grass map:** R density, G height (0.5 = normal), B flattened.
- **Colour map:** RGB tint, A strength.
- Paint them with brush tools, edit them from code, or drive them live from a canvas, a video or a texture.

**Lighting:** sun direction and colour, ambient and fog, so the grass matches your scene's lighting (moods).

**Debug:** show culled grass in red, live stats and events, and a `prepareRender({ debug })` hook for overview cameras.

---

## API

### `HorizonGrass.create(options)` → `grass`

| Option | Default | Meaning |
|---|---|---|
| `scene` | **required** | Scene to add the grass to. |
| `camera` | **required** | Camera that culling is computed for, usually the player's camera. Keep its `aspect` up to date. |
| `terrain` | **required** | A `Mesh`/`Group`, `{ heightAt(x,z), bounds? }` or `{ heights, resolution, size, center? }`. With `heightAt` and no `bounds`, the terrain is endless. |
| `preset` | `'Wild meadow'` | One of `PRESETS` by name. |
| `quality` | `'High'` | `Performance` / `Balanced` / `High` / `Ultra`. |
| `type` | `'blade'` | `'blade'` or `'billboard'`. |
| `maxDistance` | `120` | Grass radius in world units (metres). |
| `density`, `height`, `width`, `stiffness` | from preset | Blades per m², blade height (m), blade width (m), stiffness 0–1. |
| `wind` | `{ strength:.6, direction:20, scale:1, speed:1 }` | Direction is in degrees. |
| `lighting` | — | `{ sunDirection, sunColor, ambient, fogColor, fogDensity }`. |
| `horizonCulling`, `frustumCulling` | `true` | Turn either kind of culling off. |
| `showCulled` | `false` | Draw culled blades red instead of skipping them (debug). |
| `interaction`, `trails` | `true` | Influences and trail stamping. |
| `trailRecovery` | `2` | How fast trails spring back. |
| `resolution` | `513` | Height grid size per side. |
| `windowSize` | `640` | Size of the height window for endless terrain. |
| `chunkSize` | `8` | Culling chunk size (m). |
| `mapResolution`, `mapSize` | `1024`, terrain size | Grass and colour map texture size, and the world area they cover. |
| `azimuths`, `rings`, `horizonRange` | `512`, `64`, `200` | Horizon map size and reach. |
| `billboardAtlas`, `atlasColumns` | built-in, `4` | Custom billboard texture: white blades with alpha; R = shade. |
| `lodDetail` | `[[30,4],[70,2],[∞,1]]` | Blade segments by distance. |

### Every frame

- `grass.update(dt)`: builds the horizon map, culls grass and objects, advances the wind, and stamps trails. Call it once per frame, before rendering.
- `grass.prepareRender({ debug, fog })`: call it before rendering extra views, for example a debug overview with `{ debug: true, fog: false }`.

### Settings

- `grass.set({ ...any option })`: change settings at runtime.
- `grass.setPreset(nameOrIndex)`, `grass.setQuality(name)`, `grass.setType('blade' | 'billboard')`.
- `grass.setWind({ strength, direction, scale, speed })`, `grass.setLighting({ ... })`.
- `grass.toJSON()`: the current look as plain JSON.

### Terrain

- `grass.heightAt(x, z)`: terrain height.
- `grass.raycast(rayOrRaycaster)`: returns a `Vector3` or `null`. Use it for painting and placing objects.
- `grass.rebuildTerrain(newMeshOrFn?)`: call after your terrain changes.

### Maps

- `grass.paint(x, z, { tool, radius, strength, color })`. Tools: `grass`, `erase`, `taller`, `mow`, `flatten`, `color`, `uncolor`.
- `grass.editMaps((x, z, grassRGBA, colorRGBA) => { ... })`: code-driven maps. Values run 0–1; edit the arrays in place.
- `grass.stampTrail(x, z, radius)`, `grass.resetMaps()`.
- `grass.setGrassMap(canvas | video | texture | null)`, `grass.setColorMap(...)`: dynamic maps from live sources.

### Interaction

- `grass.addInfluence(objectOrVector3OrFn, radius)`: returns a remove function.
- `grass.addTrailSource(object, { radius, offsets: [[x, z], ...] })`. Offsets are in the object's local space, for example wheel tracks.

### Object culling

- `grass.addCullable(object, { dynamic })`: hides the object when it is behind hills or out of view. Use `dynamic: true` for moving objects.
- `grass.addCullableInstances(instancedMesh)`: culls per instance and compacts the instances each frame.
- `grass.testSphere(x, y, z, radius, topY?)`: returns `0` visible, `1` hidden by hills, `2` outside the view. Use it for your own systems, such as particles or birds.

### Events and stats

- `grass.on('stats', fn)` fires every update with `{ inRange, drawn, hiddenByHills, outsideView, chunksDrawn, chunksHidden, horizonMs, objects: { drawn, hiddenByHills, outsideView } }`.
- `grass.on('terrain', fn)` fires when the height window moves (endless terrain) or the terrain is rebuilt.
- `grass.on('ready', fn)`.
- `grass.stats`: the same object as the `'stats'` event.
- `grass.uniforms`: shared shader uniforms, for example to tint your own terrain from `uGMap`.
- `grass.object`: the `THREE.Group` that holds the grass.
- `grass.dispose()`.

---

## How the culling works

1. From the camera, 512 rays walk across the height grid. Each records the steepest slope seen so far, `(height − eye) / distance`, at 64 distance rings.
2. A chunk is skipped when even its highest possible blade tip is below that horizon in every direction it covers.
3. Each blade in a surviving chunk checks its own direction and distance in the vertex shader. If its tip is below the horizon, it collapses before rasterisation.
4. Only terrain clearly in front of a blade can hide it (the horizon is read at `0.97 × distance − 1 m`), with a slope tolerance of 0.002.

Tested by rendering the player's view with culling on and off: the frames match (0–3 stray pixels out of 921,600).

## Not included

- WebGPU / TSL.
- Rain, water, physics and audio. Those belong to your game, not to a grass library.

## Engine ports (`ports/`)

These port the core grass and horizon culling to three engines:

- **Godot 4:** an addon with GDScript and a spatial shader.
- **Unity:** a C# component and an HLSL shader, for Built-in and URP.
- **Unreal Engine 5:** a C++ plugin with every setting exposed to Blueprints, plus a Custom-node HLSL snippet and a grass clump mesh.

**Status:** written against each engine's API, but not yet compiled or run in the editors. They don't yet include the newer web features (moods, painting, billboards, object culling). Setup steps for each engine are in `ports/README.md`.

## Credits

- Demo vehicles:
  - Kenney's [Starter Kit Racing](https://github.com/KenneyNL/Starter-Kit-Racing) (MIT; licence in `models/LICENSE-Kenney.txt`).
  - Cesium Milk Truck, © 2017 Cesium, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), from the [Khronos glTF Sample Assets](https://github.com/KhronosGroup/glTF-Sample-Assets).
- Trees, props, bear and birds in the demo are generated in code.

## Licence

MIT. See `LICENSE`.
