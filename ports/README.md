# Engine ports

These ports implement the same algorithm as `horizon-grass.js` (the horizon map, chunk culling and the per-blade shader test) for three game engines.

**Status:** written against each engine's API, but not yet compiled or run in the editors. Expect small fixes on first open. They cover grass and horizon culling. The web library's newer features (moods, painting, billboards, object culling) aren't ported yet.

## Godot 4

1. Copy `ports/godot/addons/horizon_grass` into your project's `addons/` folder.
2. Go to **Project → Project Settings → Plugins** and enable *Horizon Grass*.
3. Add a **HorizonGrass** node. Set **Camera** and **Terrain Size**. Then either:
   - assign a greyscale **Heightmap** (with **Height Scale**), or
   - leave it empty. The node then bakes your terrain collision with raycasts on start (set **Bake Collision Mask**).
4. Read `stat_blades_drawn`, `stat_blades_horizon_culled` and so on from any HUD script.

Use the **Forward+** or **Mobile** renderer: the shader uses per-instance uniforms, which the Compatibility renderer does not support.

The horizon pass runs on a `WorkerThreadPool` thread and is reused until the camera moves more than 5 cm, so GDScript speed does not stall the frame.

## Unity

1. Copy `ports/unity/Assets/HorizonGrass` into `Assets/`.
2. Create a Material that uses the shader **HorizonGrass/Grass**.
3. Add the **Horizon Grass** component to any GameObject. Assign the **Grass Material**. Assign your **Terrain**, or leave it empty to raycast-bake an area around the object.
4. The stats are public properties (`StatBladesDrawn`, `StatBladesHorizonCulled`, …).

Drawing uses `Graphics.RenderMeshPrimitives`, one call per visible chunk, with no per-instance buffers. HDRP needs its own shader pass, which is not included.

---

## Unreal Engine 5 — step by step (Blueprint-friendly)

The plugin is C++ because a Blueprint graph cannot run 100,000+ terrain samples per frame fast enough. You never edit the C++. You only add a component and set its properties in Blueprints.

**Terms used below**

- **Plugin**: a folder of code and content that Unreal loads with your project.
- **Component**: a building block you add to an Actor in its Blueprint (like a Static Mesh component).
- **Instanced Static Mesh (ISM)**: one mesh drawn thousands of times in a single draw call. Each grass chunk is one ISM.
- **Material Parameter**: a named value in a material that code can change while the game runs.
- **Custom node**: a material node that runs a few lines of HLSL shader code.
- **World Position Offset (WPO)**: a material input that moves vertices on the GPU. Here it collapses hidden grass to a point.

### 1. Install the plugin

- Close Unreal.
- In your project folder (where the `.uproject` file is), create a folder called `Plugins` if it does not exist.
- Copy `ports/unreal/HorizonGrass` into it, so you have `YourProject/Plugins/HorizonGrass/HorizonGrass.uplugin`.
- Open the project. Unreal asks to **rebuild** the missing module. Click **Yes**.
  - This needs Visual Studio 2022 with the *Game development with C++* workload installed. A Blueprint-only project does not need converting; the rebuild prompt is enough.
- Check **Edit → Plugins** and search for *Horizon Grass*. It should be enabled.

### 2. Import the grass mesh

- In the Content Browser, click **Import** and choose `ports/unreal/Content_Source/GrassClump.glb`.
- This is a clump of 14 blades, about 55 cm tall, with vertex colours.
- Open the imported Static Mesh. Set **Nanite** off for this mesh: World Position Offset on tiny foliage is cheaper without it.

### 3. Build the grass material

1. Create a Material named `M_HorizonGrass`.
2. In its Details panel:
   - tick **Two Sided**;
   - under *Usage*, tick **Used with Instanced Static Meshes**.
3. Add these parameter nodes (right-click → search the node type, then name it exactly as written):
   - **Vector Parameter** `HorizonCam`
   - **Vector Parameter** `HorizonParams`, default (512, 64, 20000)
   - **Scalar Parameter** `TipHeight`, default 80
   - **Scalar Parameter** `Culling`, default 1
   - **Scalar Parameter** `ShowRed`, default 0
   - **Texture Object Parameter** `HorizonTex`
4. Add an **Object Position** node and an **Absolute World Position** node.
5. Add a **Custom** node:
   - Set its *Output Type* to **CMOT Float 1**.
   - Paste the code from `ports/unreal/HorizonGrass/Shaders/HorizonTest_CustomNode.hlsl`.
   - Add the six inputs listed at the top of that file, with the same names, and wire them up.
   - The node outputs **1** when the clump is hidden.
6. Hide the culled grass:
   - Subtract: **Object Position − Absolute World Position**.
   - Multiply the result by the Custom node's output.
   - Multiply again by **(1 − ShowRed)**.
   - Connect the result to **World Position Offset**.
7. Colour:
   - Plug a **Vertex Color** node into Base Color.
   - For the debug tint, **Lerp** from that colour to red using **Custom output × ShowRed**.

### 4. Add it to your level

- Open your Character (or any Actor) Blueprint and click **Add → Horizon Grass**.
- Set these properties:
  - **Grass Mesh**: the imported clump.
  - **Grass Material**: `M_HorizonGrass`.
  - **Bake Size**: the width of your landscape in cm.
- Alternatively, put the component on an empty Actor placed at the landscape's centre.
- Press **Play**. On Begin Play the component traces your landscape into a height grid. After that it updates chunks and the horizon every frame.

### 5. See it working

- Call **Get Stats** on the component from your Blueprint. Print *Instances Horizon Culled* and *Chunks Horizon Culled*, or show them in a widget.
- Tick **Show Culled Red** on the component to see hidden grass tinted red instead of removed.
- To see the culling with your own eyes, press **F8** while playing to eject the camera, and fly around the area behind a hill.

---

## Numbers to tune

| Setting | Default | Effect |
|---|---|---|
| Horizon map | 512 directions × 64 rings, 200 m | Raise the number of directions if thin ridges are missed. |
| Chunk size | 8 m (web, Godot, Unity), 16 m (Unreal) | Smaller chunks cull more precisely but cost more draw calls. |
| Density | 22–26 / m² (blades); 4 / m² (Unreal clumps) | Near the camera. Far chunks drop to 8–12 % of this. |
| Look margin | `d × 0.97 − 1 m` | Larger is safer but culls less. |
