// Horizon Grass for Unity 2022.3+ (Built-in and URP)
// Instanced grass that skips every blade hidden behind terrain.
// Each frame: build a horizon map around the camera (for each direction, how high the terrain rises
// out to each distance), drop whole chunks that sit below it, and let the shader drop single blades.
using UnityEngine;

[ExecuteAlways]
[AddComponentMenu("Rendering/Horizon Grass")]
public class HorizonGrass : MonoBehaviour
{
    [Header("Source")]
    [Tooltip("Camera the culling is computed for. Defaults to Camera.main.")]
    public Camera targetCamera;
    [Tooltip("Unity Terrain to read heights from. If empty, the area is baked with downward raycasts.")]
    public Terrain terrain;
    [Tooltip("Raycast bake only: square size in metres, centred on this object.")]
    public float bakeSize = 512f;
    [Range(64, 1025)] public int bakeResolution = 257;
    public LayerMask bakeMask = ~0;

    [Header("Grass")]
    public Material grassMaterial;               // uses shader "HorizonGrass/Grass"
    [Range(1, 60)] public float density = 22f;   // blades per m² near the camera
    [Range(20, 250)] public float radius = 110f;
    public float chunkSize = 8f;
    [Range(0.1f, 3f)] public float bladeHeight = 0.7f;
    [Range(0f, 2f)] public float wind = 0.6f;

    [Header("Culling")]
    public bool cullingEnabled = true;
    [Tooltip("Debug: draw culled blades red instead of skipping them.")]
    public bool showCulledRed = false;

    // read-only stats
    public int StatBladesInRange { get; private set; }
    public int StatBladesDrawn { get; private set; }
    public int StatBladesHorizonCulled { get; private set; }
    public int StatChunksHorizonCulled { get; private set; }
    public float StatHorizonMs { get; private set; }

    public const int AZ = 512, RINGS = 64;
    public const float RMAX = 200f;

    int n; float cellX, cellZ; Vector2 origin; float[] heights;
    int cgx, cgz; float[] chMin, chMax;
    readonly float[] horizon = new float[AZ * RINGS];
    readonly float[] ringD = new float[RINGS];
    readonly float[] dirX = new float[AZ], dirZ = new float[AZ];
    Texture2D heightTex, horizonTex;
    Mesh blade;
    MaterialPropertyBlock mpb;
    Plane[] planes = new Plane[6];
    Vector3 eye;

    static readonly int
        idHeight = Shader.PropertyToID("_HeightTex"), idHorizon = Shader.PropertyToID("_HorizonTex"),
        idField = Shader.PropertyToID("_Field"), idDims = Shader.PropertyToID("_HorizonDims"),
        idCam = Shader.PropertyToID("_HorizonCam"), idChunk = Shader.PropertyToID("_ChunkOrigin"),
        idBase = Shader.PropertyToID("_BaseCount"), idCull = Shader.PropertyToID("_Culling"),
        idRed = Shader.PropertyToID("_ShowRed"), idBH = Shader.PropertyToID("_BladeHeight"),
        idWind = Shader.PropertyToID("_Wind"), idRad = Shader.PropertyToID("_Radius"), idCS = Shader.PropertyToID("_ChunkSize");

    void OnEnable()
    {
        for (int k = 0; k < RINGS; k++) ringD[k] = RMAX * Mathf.Pow((float)k / RINGS, 2f);
        for (int a = 0; a < AZ; a++) { float t = (a + 0.5f) / AZ * Mathf.PI * 2f; dirX[a] = Mathf.Cos(t); dirZ[a] = Mathf.Sin(t); }
        mpb = new MaterialPropertyBlock();
        blade = MakeBlade();
        Rebuild();
    }

    void OnDisable()
    {
        if (heightTex) DestroyImmediate(heightTex);
        if (horizonTex) DestroyImmediate(horizonTex);
        if (blade) DestroyImmediate(blade);
    }

    /// <summary>Re-read the terrain. Call after the terrain changes.</summary>
    [ContextMenu("Rebuild heightfield")]
    public void Rebuild()
    {
        if (terrain)
        {
            var td = terrain.terrainData;
            n = td.heightmapResolution;
            var h = td.GetHeights(0, 0, n, n);           // [z, x], 0..1
            var tp = terrain.transform.position;
            origin = new Vector2(tp.x, tp.z);
            cellX = td.size.x / (n - 1); cellZ = td.size.z / (n - 1);
            heights = new float[n * n];
            for (int j = 0; j < n; j++) for (int i = 0; i < n; i++) heights[j * n + i] = tp.y + h[j, i] * td.size.y;
        }
        else
        {
            n = bakeResolution; cellX = cellZ = bakeSize / (n - 1);
            origin = new Vector2(transform.position.x, transform.position.z) - Vector2.one * bakeSize * 0.5f;
            heights = new float[n * n];
            for (int j = 0; j < n; j++) for (int i = 0; i < n; i++)
            {
                var p = new Vector3(origin.x + i * cellX, 10000f, origin.y + j * cellZ);
                heights[j * n + i] = Physics.Raycast(p, Vector3.down, out var hit, 20000f, bakeMask) ? hit.point.y : transform.position.y;
            }
        }
        // per-chunk height range
        cgx = Mathf.CeilToInt(cellX * (n - 1) / chunkSize); cgz = Mathf.CeilToInt(cellZ * (n - 1) / chunkSize);
        chMin = new float[cgx * cgz]; chMax = new float[cgx * cgz];
        for (int cj = 0; cj < cgz; cj++) for (int ci = 0; ci < cgx; ci++)
        {
            float lo = float.MaxValue, hi = float.MinValue;
            int i0 = Mathf.FloorToInt(ci * chunkSize / cellX), i1 = Mathf.Min(n - 1, Mathf.CeilToInt((ci + 1) * chunkSize / cellX));
            int j0 = Mathf.FloorToInt(cj * chunkSize / cellZ), j1 = Mathf.Min(n - 1, Mathf.CeilToInt((cj + 1) * chunkSize / cellZ));
            for (int j = j0; j <= j1; j++) for (int i = i0; i <= i1; i++) { float v = heights[j * n + i]; if (v < lo) lo = v; if (v > hi) hi = v; }
            chMin[cj * cgx + ci] = lo; chMax[cj * cgx + ci] = hi;
        }
        if (heightTex) DestroyImmediate(heightTex);
        heightTex = new Texture2D(n, n, TextureFormat.RFloat, false, true) { filterMode = FilterMode.Point, wrapMode = TextureWrapMode.Clamp };
        heightTex.SetPixelData(heights, 0); heightTex.Apply(false, false);
        if (!horizonTex)
            horizonTex = new Texture2D(AZ, RINGS, TextureFormat.RFloat, false, true) { filterMode = FilterMode.Point, wrapMode = TextureWrapMode.Clamp };
        for (int i = 0; i < horizon.Length; i++) horizon[i] = -1000f;
    }

    public float HeightAt(float x, float z)
    {
        float gx = Mathf.Clamp((x - origin.x) / cellX, 0, n - 1.001f), gz = Mathf.Clamp((z - origin.y) / cellZ, 0, n - 1.001f);
        int i = (int)gx, j = (int)gz; float fx = gx - i, fz = gz - j; int k = j * n + i;
        float a = heights[k] + (heights[k + 1] - heights[k]) * fx;
        float b = heights[k + n] + (heights[k + n + 1] - heights[k + n]) * fx;
        return a + (b - a) * fz;
    }

    void ComputeHorizon(Vector3 c)
    {
        for (int a = 0; a < AZ; a++)
        {
            float dx = dirX[a], dz = dirZ[a], maxS = -1000f, r = 0.75f; int k = 0;
            while (k < RINGS)
            {
                while (k < RINGS && ringD[k] <= r) { horizon[k * AZ + a] = maxS; k++; }
                float s = (HeightAt(c.x + dx * r, c.z + dz * r) - c.y) / r;
                if (s > maxS) maxS = s;
                r += 0.5f + r * 0.012f;
            }
        }
    }

    static int RingOf(float d) => Mathf.Min(RINGS - 1, Mathf.FloorToInt(Mathf.Sqrt(Mathf.Max(d, 0) / RMAX) * RINGS));
    static float LookD(float d) => d * 0.97f - 1f;   // only terrain clearly in front of a blade may hide it

    bool ChunkHidden(float x0, float z0, float hiY)
    {
        float nx = Mathf.Clamp(eye.x, x0, x0 + chunkSize), nz = Mathf.Clamp(eye.z, z0, z0 + chunkSize);
        float dmin = Mathf.Sqrt((nx - eye.x) * (nx - eye.x) + (nz - eye.z) * (nz - eye.z));
        if (dmin < 10f) return false;
        float uc = Mathf.Atan2(z0 + chunkSize * .5f - eye.z, x0 + chunkSize * .5f - eye.x) / (2 * Mathf.PI), lo = 0, hi = 0, dmax = 0;
        for (int q = 0; q < 4; q++)
        {
            float px = x0 + (q & 1) * chunkSize, pz = z0 + (q >> 1) * chunkSize;
            dmax = Mathf.Max(dmax, Mathf.Sqrt((px - eye.x) * (px - eye.x) + (pz - eye.z) * (pz - eye.z)));
            float du = Mathf.Atan2(pz - eye.z, px - eye.x) / (2 * Mathf.PI) - uc; du -= Mathf.Round(du);
            lo = Mathf.Min(lo, du); hi = Mathf.Max(hi, du);
        }
        float sTip = Mathf.Max((hiY - eye.y) / dmin, (hiY - eye.y) / dmax);
        int k = RingOf(LookD(dmin));
        for (int a = Mathf.FloorToInt((uc + lo) * AZ); a <= Mathf.FloorToInt((uc + hi) * AZ); a++)
        {
            int ai = ((a % AZ) + AZ) % AZ;
            if (sTip >= horizon[k * AZ + ai] - 0.002f) return false;
        }
        return true;
    }

    void Update()
    {
        if (heights == null || grassMaterial == null) return;
        var cam = targetCamera ? targetCamera : Camera.main;
        if (!cam) return;
        eye = cam.transform.position;

        var t0 = System.Diagnostics.Stopwatch.GetTimestamp();
        if (cullingEnabled) { ComputeHorizon(eye); horizonTex.SetPixelData(horizon, 0); horizonTex.Apply(false, false); }
        StatHorizonMs = (System.Diagnostics.Stopwatch.GetTimestamp() - t0) * 1000f / System.Diagnostics.Stopwatch.Frequency;

        var m = grassMaterial;
        m.SetTexture(idHeight, heightTex); m.SetTexture(idHorizon, horizonTex);
        m.SetVector(idField, new Vector4(origin.x, origin.y, cellX, n)); m.SetFloat("_CellZ", cellZ);
        m.SetVector(idDims, new Vector4(AZ, RINGS, RMAX, 0)); m.SetVector(idCam, eye);
        m.SetFloat(idCull, cullingEnabled ? 1 : 0); m.SetFloat(idRed, showCulledRed ? 1 : 0);
        m.SetFloat(idBH, bladeHeight); m.SetFloat(idWind, wind); m.SetFloat(idRad, radius); m.SetFloat(idCS, chunkSize);

        GeometryUtility.CalculateFrustumPlanes(cam, planes);
        int g = Mathf.CeilToInt(radius / chunkSize) + 1;
        int ci0 = Mathf.FloorToInt((eye.x - origin.x) / chunkSize), cj0 = Mathf.FloorToInt((eye.z - origin.y) / chunkSize);
        float baseN = density * chunkSize * chunkSize, maxBlade = bladeHeight * 1.6f;
        int tot = 0, drawn = 0, hor = 0, chH = 0;
        var rp = new RenderParams(m) { matProps = mpb, shadowCastingMode = UnityEngine.Rendering.ShadowCastingMode.Off, receiveShadows = true };

        for (int dj = -g; dj <= g; dj++) for (int di = -g; di <= g; di++)
        {
            int ci = ci0 + di, cj = cj0 + dj;
            if (ci < 0 || cj < 0 || ci >= cgx || cj >= cgz) continue;
            float x0 = origin.x + ci * chunkSize, z0 = origin.y + cj * chunkSize;
            float nx = Mathf.Clamp(eye.x, x0, x0 + chunkSize), nz = Mathf.Clamp(eye.z, z0, z0 + chunkSize);
            if ((nx - eye.x) * (nx - eye.x) + (nz - eye.z) * (nz - eye.z) > radius * radius) continue;
            float dc = Mathf.Max(1f, Mathf.Sqrt((nx - eye.x) * (nx - eye.x) + (nz - eye.z) * (nz - eye.z)));   // nearest point; shader thins per blade
            float lod = dc < 25f ? 1f : Mathf.Max(0.08f, Mathf.Pow(25f / dc, 1.3f));
            int count = Mathf.Max(16, Mathf.RoundToInt(baseN * lod));
            tot += count;
            int ix = cj * cgx + ci; float hiY = chMax[ix] + maxBlade;
            var b = new Bounds(new Vector3(x0 + chunkSize * .5f, (chMin[ix] + hiY) * .5f, z0 + chunkSize * .5f), new Vector3(chunkSize, hiY - chMin[ix], chunkSize));
            if (!GeometryUtility.TestPlanesAABB(planes, b)) continue;
            if (cullingEnabled && !showCulledRed && ChunkHidden(x0, z0, hiY)) { hor += count; chH++; continue; }
            mpb.SetVector(idChunk, new Vector4(x0, z0, 0, 0)); mpb.SetFloat(idBase, baseN);
            rp.worldBounds = b;
            Graphics.RenderMeshPrimitives(rp, blade, 0, count);   // positions come from SV_InstanceID in the shader
            drawn += count;
        }
        StatBladesInRange = tot; StatBladesDrawn = drawn; StatBladesHorizonCulled = hor; StatChunksHorizonCulled = chH;
    }

    static Mesh MakeBlade()
    {
        const int seg = 4;
        var v = new Vector3[seg * 2 + 1]; var idx = new System.Collections.Generic.List<int>();
        for (int i = 0; i < seg; i++) { float t = (float)i / seg; v[i * 2] = new Vector3(-.5f, t, 0); v[i * 2 + 1] = new Vector3(.5f, t, 0); }
        v[seg * 2] = new Vector3(0, 1, 0);
        for (int i = 0; i < seg - 1; i++) { int a = i * 2; idx.AddRange(new[] { a, a + 2, a + 1, a + 1, a + 2, a + 3 }); }
        idx.AddRange(new[] { (seg - 1) * 2, seg * 2, (seg - 1) * 2 + 1 });
        var m = new Mesh { name = "HorizonGrassBlade", vertices = v, hideFlags = HideFlags.HideAndDontSave };
        m.SetTriangles(idx, 0);
        m.bounds = new Bounds(Vector3.zero, Vector3.one * 10000f);
        return m;
    }
}
