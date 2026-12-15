// Horizon Grass – Unity shader (Built-in and URP). Blade placement, wind and the per-blade horizon test run here.
Shader "HorizonGrass/Grass"
{
    Properties
    {
        _SunDir ("Sun direction", Vector) = (0.55, 0.62, 0.35, 0)
        _Ambient ("Ambient", Range(0,1)) = 0.45
    }
    SubShader
    {
        Tags { "RenderType"="Opaque" "Queue"="Geometry" }
        Cull Off
        Pass
        {
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #pragma target 4.5
            #include "UnityCG.cginc"

            Texture2D<float> _HeightTex;
            Texture2D<float> _HorizonTex;
            float4 _Field;        // origin x, origin z, cell x, grid N
            float _CellZ;
            float4 _HorizonDims;  // AZ, RINGS, RMAX
            float4 _HorizonCam;
            float4 _ChunkOrigin;
            float _BaseCount, _Culling, _ShowRed, _BladeHeight, _Wind, _Radius, _ChunkSize, _Ambient;
            float4 _SunDir;

            float Hgt(float2 p)
            {
                float2 g = clamp((p - _Field.xy) / float2(_Field.z, _CellZ), 0, _Field.w - 1.001);
                int2 i = int2(floor(g)); float2 f = g - i;
                float a = _HeightTex.Load(int3(i, 0)), b = _HeightTex.Load(int3(i + int2(1, 0), 0));
                float c = _HeightTex.Load(int3(i + int2(0, 1), 0)), d = _HeightTex.Load(int3(i + int2(1, 1), 0));
                return lerp(lerp(a, b, f.x), lerp(c, d, f.x), f.y);
            }
            float Hash(float2 p) { p = frac(p * float2(123.34, 456.21)); p += dot(p, p + 45.32); return frac(p.x * p.y); }
            float VNoise(float2 p)
            {
                float2 i = floor(p), f = frac(p); f = f * f * (3 - 2 * f);
                return lerp(lerp(Hash(i), Hash(i + float2(1, 0)), f.x), lerp(Hash(i + float2(0, 1)), Hash(i + float2(1, 1)), f.x), f.y);
            }

            struct appdata { float3 vertex : POSITION; uint iid : SV_InstanceID; };
            struct v2f { float4 pos : SV_POSITION; float3 col : TEXCOORD0; float2 tr : TEXCOORD1; float3 wpos : TEXCOORD2; };

            v2f vert(appdata v)
            {
                v2f o;
                float id = (float)v.iid;
                float2 r2 = frac(0.5 + id * float2(0.7548776662, 0.5698402910));   // any prefix is evenly spread -> free LOD
                float2 wp = _ChunkOrigin.xy + r2 * _ChunkSize;
                float h0 = Hash(wp * 1.37), h1 = Hash(wp * 2.11 + 3.1), h2 = Hash(wp * 0.73 + 7.7);
                float ground = Hgt(wp);
                float patchy = VNoise(wp * 0.045) * 0.6 + VNoise(wp * 0.19) * 0.4;
                float2 dv = wp - _HorizonCam.xz; float d = length(dv);
                float lod = d < 25 ? 1 : max(0.08, pow(25 / d, 1.3));          // per-blade LOD: no steps at chunk borders
                float fade = smoothstep(_Radius, _Radius * 0.86, d);           // circular, dithered end fade
                bool drop = id >= _BaseCount * lod || Hash(wp * 3.71 + 1.3) > fade;
                float bh = _BladeHeight * (0.45 + 0.75 * h1) * (0.55 + 0.75 * patchy) * lerp(0.55, 1, fade);
                float ang = h0 * 6.2831853; float2 s = float2(cos(ang), sin(ang)); float2 perp = float2(-s.y, s.x);
                float wv = sin(dot(wp, float2(0.11, 0.05)) + _Time.y * 1.7) * 0.6 + sin(dot(wp, float2(-0.04, 0.15)) + _Time.y * 2.6 + h0 * 4) * 0.4;
                float2 bend = perp * (0.25 + 0.35 * h2) + normalize(float2(1, 0.35)) * _Wind * (0.35 + 0.45 * wv);
                float lean = clamp(length(bend), 0, 1.2); float2 bd = normalize(bend + 1e-4);
                float t = v.vertex.y;
                float w = 0.042 * (1 - t * 0.85) * (0.7 + 0.6 * h2) * rsqrt(lod) * max(1, distance(_WorldSpaceCameraPos, float3(wp.x, ground, wp.y)) / 90);
                float tipY = ground + bh * (1 - 0.28 * lean * lean);

                // ---- horizon test ----
                float red = 0;
                if (_Culling > 0.5 && d > 2)
                {
                    float az = frac(atan2(dv.y, dv.x) / 6.2831853 + 1);
                    int ai = int(az * _HorizonDims.x) % int(_HorizonDims.x);
                    float dl = d * 0.97 - 1;
                    int k = int(min(_HorizonDims.y - 1, floor(sqrt(max(dl, 0) / _HorizonDims.z) * _HorizonDims.y)));
                    if ((tipY - _HorizonCam.y) / d < _HorizonTex.Load(int3(ai, k, 0)) - 0.002) red = 1;
                }
                float3 p = float3(wp.x, ground, wp.y);
                p.xz += s * v.vertex.x * w + bd * lean * t * t * bh;
                p.y += t * bh * (1 - 0.28 * lean * lean * t);
                o.pos = mul(UNITY_MATRIX_VP, float4(p, 1));
                if ((red > 0.5 && _ShowRed < 0.5) || drop) o.pos = float4(2, 2, 2, 1);   // outside clip space: skipped
                float3 dry = float3(0.68, 0.66, 0.30), lush = float3(0.36, 0.62, 0.14), dark = float3(0.15, 0.30, 0.05);
                float3 tip = lerp(lush, dry, smoothstep(0.55, 0.95, patchy) * 0.7 + h2 * 0.15);
                o.col = lerp(dark * 0.55, tip, pow(t, 0.8)) * (0.85 + 0.3 * h1);
                o.tr = float2(t, red); o.wpos = p;
                return o;
            }

            fixed4 frag(v2f i) : SV_Target
            {
                float dif = saturate(dot(float3(0, 1, 0), normalize(_SunDir.xyz)));
                float3 c = i.col * (_Ambient + 0.85 * dif) * lerp(0.5, 1, i.tr.x);
                if (i.tr.y > 0.5) c = lerp(float3(0.95, 0.18, 0.12), c, 0.2);
                return fixed4(c, 1);
            }
            ENDCG
        }
    }
}
