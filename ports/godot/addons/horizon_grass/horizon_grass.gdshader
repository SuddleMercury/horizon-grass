// Horizon Grass – Godot 4 spatial shader
// Blade placement, wind and the per-blade horizon test all run here.
shader_type spatial;
render_mode cull_disabled, specular_disabled;

uniform sampler2D height_tex : filter_nearest, repeat_disable;
uniform sampler2D horizon_tex : filter_nearest, repeat_disable;
uniform vec4 field;            // terrain origin x, origin z, cell size, grid N
uniform vec3 horizon_dims;     // AZ, RINGS, RMAX
uniform vec3 horizon_cam;      // eye position the horizon map was built from
uniform vec3 eye;              // current eye (fade radius)
uniform bool culling = true;
uniform bool show_red = false;
uniform float chunk_size = 8.0;
uniform float blade_height = 0.7;
uniform float wind = 0.6;
uniform float radius = 110.0;
instance uniform vec2 chunk_origin;
uniform float base_count = 1408.0;   // blades per chunk at full density
float lod_f(float d) { return d < 25.0 ? 1.0 : max(0.08, pow(25.0 / d, 1.3)); }

varying float v_t;
varying float v_red;
varying vec3 v_col;

float hgt(vec2 p) {
	vec2 g = clamp((p - field.xy) / field.z, vec2(0.0), vec2(field.w - 1.001));
	ivec2 i = ivec2(floor(g));
	vec2 f = g - vec2(i);
	float a = texelFetch(height_tex, i, 0).r;
	float b = texelFetch(height_tex, i + ivec2(1, 0), 0).r;
	float c = texelFetch(height_tex, i + ivec2(0, 1), 0).r;
	float d = texelFetch(height_tex, i + ivec2(1, 1), 0).r;
	return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p) {
	vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
	return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}

void vertex() {
	float id = float(INSTANCE_ID);
	vec2 r2 = fract(vec2(0.5) + id * vec2(0.7548776662, 0.5698402910));   // any prefix is evenly spread -> free LOD
	vec2 wp = chunk_origin + r2 * chunk_size;
	float h0 = hash(wp * 1.37), h1 = hash(wp * 2.11 + 3.1), h2 = hash(wp * 0.73 + 7.7);
	float ground = hgt(wp);
	float patchy = vnoise(wp * 0.045) * 0.6 + vnoise(wp * 0.19) * 0.4;
	float d_eye = distance(wp, eye.xz);
	float lod = lod_f(d_eye);                                   // per-blade LOD: no density steps at chunk borders
	float fade = smoothstep(radius, radius * 0.86, d_eye);      // circular, dithered end fade
	bool drop = id >= base_count * lod || hash(wp * 3.71 + 1.3) > fade;
	float bh = blade_height * (0.45 + 0.75 * h1) * (0.55 + 0.75 * patchy) * mix(0.55, 1.0, fade);
	float ang = h0 * TAU; vec2 s = vec2(cos(ang), sin(ang)); vec2 perp = vec2(-s.y, s.x);
	float wv = sin(dot(wp, vec2(0.11, 0.05)) + TIME * 1.7) * 0.6 + sin(dot(wp, vec2(-0.04, 0.15)) + TIME * 2.6 + h0 * 4.0) * 0.4;
	vec2 bend = perp * (0.25 + 0.35 * h2) + normalize(vec2(1.0, 0.35)) * wind * (0.35 + 0.45 * wv);
	float lean = clamp(length(bend), 0.0, 1.2); vec2 bd = normalize(bend + 1e-4);
	float t = VERTEX.y;
	float w = 0.042 * (1.0 - t * 0.85) * (0.7 + 0.6 * h2) * inversesqrt(lod) * max(1.0, distance(CAMERA_POSITION_WORLD, vec3(wp.x, ground, wp.y)) / 90.0);
	float tip_y = ground + bh * (1.0 - 0.28 * lean * lean);

	// ---- horizon test ----
	float red = 0.0;
	vec2 dv = wp - horizon_cam.xz; float d = length(dv);
	if (culling && d > 2.0) {
		float az = fract(atan(dv.y, dv.x) / TAU + 1.0);
		int ai = int(az * horizon_dims.x) % int(horizon_dims.x);
		float dl = d * 0.97 - 1.0;
		int k = int(min(horizon_dims.y - 1.0, floor(sqrt(max(dl, 0.0) / horizon_dims.z) * horizon_dims.y)));
		if ((tip_y - horizon_cam.y) / d < texelFetch(horizon_tex, ivec2(ai, k), 0).r - 0.002) red = 1.0;
	}
	vec3 p = vec3(wp.x, ground, wp.y);
	p.xz += s * VERTEX.x * w + bd * lean * t * t * bh;
	p.y += t * bh * (1.0 - 0.28 * lean * lean * t);
	if ((red > 0.5 && !show_red) || drop) p = vec3(0.0);   // degenerate triangle: nothing rasterised
	VERTEX = p;
	NORMAL = normalize(mix(vec3(0, 1, 0), vec3(perp.x, 0.0, perp.y), 0.3));
	v_t = t; v_red = red;
	vec3 dry = vec3(0.68, 0.66, 0.30), lush = vec3(0.36, 0.62, 0.14), dark = vec3(0.15, 0.30, 0.05);
	vec3 tip = mix(lush, dry, smoothstep(0.55, 0.95, patchy) * 0.7 + h2 * 0.15);
	v_col = mix(dark * 0.55, tip, pow(t, 0.8)) * (0.85 + 0.3 * h1);
}

void fragment() {
	vec3 c = v_col * mix(0.5, 1.0, v_t);
	if (v_red > 0.5) c = mix(vec3(0.95, 0.18, 0.12), c, 0.2);
	ALBEDO = c;
	ROUGHNESS = 0.8;
	BACKLIGHT = c * 0.4 * v_t;
}
