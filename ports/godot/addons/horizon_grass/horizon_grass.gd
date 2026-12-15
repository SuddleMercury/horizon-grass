## Horizon Grass for Godot 4.2+
## Instanced grass that skips every blade hidden behind terrain, using a per-frame
## "horizon map" (for each compass direction: how high the terrain rises, out to each distance).
@tool
class_name HorizonGrass
extends Node3D

## Camera the culling is computed for (your player camera). Defaults to the viewport camera.
@export var camera: Camera3D

@export_group("Terrain source")
## Optional greyscale heightmap (R channel, 0..1). If empty, the terrain is baked with physics raycasts.
@export var heightmap: Texture2D
## Width/depth of the terrain square in metres, centred on this node.
@export var terrain_size := 512.0
## Height of heightmap value 1.0, in metres (heightmap mode only).
@export var height_scale := 60.0
## Grid resolution used when baking from physics (raycasts straight down).
@export_range(64, 1025) var bake_resolution := 257
## Physics mask the bake raycasts hit.
@export_flags_3d_physics var bake_collision_mask := 1

@export_group("Grass")
@export_range(1.0, 60.0) var density := 22.0          ## blades per m² near the camera
@export_range(20.0, 250.0) var radius := 110.0       ## metres
@export var chunk_size := 8.0
@export_range(0.1, 3.0) var blade_height := 0.7
@export_range(0.0, 2.0) var wind := 0.6
@export var grass_shader: Shader = preload("res://addons/horizon_grass/horizon_grass.gdshader")

@export_group("Culling")
@export var culling_enabled := true
## Debug: draw culled blades red instead of skipping them.
@export var show_culled_red := false

const AZ := 256        # horizon directions
const RINGS := 48      # distance rings per direction
const RMAX := 200.0    # horizon reach, metres
const LOD_TIERS := [1.0, 0.5, 0.25, 0.12]

# --- stats (read them from a HUD script) ---
var stat_blades_in_range := 0
var stat_blades_drawn := 0
var stat_blades_horizon_culled := 0
var stat_chunks_horizon_culled := 0

var _n := 0
var _cell := 1.0
var _origin := Vector2.ZERO
var _heights := PackedFloat32Array()
var _ch_min := PackedFloat32Array()
var _ch_max := PackedFloat32Array()
var _cgrid := 0
var _horizon := PackedFloat32Array()
var _horizon_cam := Vector3(INF, INF, INF)
var _horizon_tex: ImageTexture
var _material: ShaderMaterial
var _tiers: Array[MultiMesh] = []
var _pool: Array[MultiMeshInstance3D] = []
var _task := -1
var _task_cam := Vector3.ZERO
var _task_result := PackedFloat32Array()
var _ring_d := PackedFloat32Array()
var _dir_x := PackedFloat32Array()
var _dir_z := PackedFloat32Array()
var _ready_ok := false


func _ready() -> void:
	if Engine.is_editor_hint():
		return
	for k in RINGS:
		_ring_d.append(RMAX * pow(float(k) / RINGS, 2.0))
	for a in AZ:
		var t := (a + 0.5) / AZ * TAU
		_dir_x.append(cos(t))
		_dir_z.append(sin(t))
	_horizon.resize(AZ * RINGS)
	_horizon.fill(-1000.0)
	await get_tree().physics_frame   # let colliders register before a physics bake
	_build_heightfield()
	_build_rendering()
	_ready_ok = true


# ---------------------------------------------------------------- terrain
func _build_heightfield() -> void:
	_origin = Vector2(global_position.x, global_position.z) - Vector2.ONE * terrain_size * 0.5
	if heightmap:
		var img := heightmap.get_image()
		if img.is_compressed():
			img.decompress()
		_n = img.get_width()
		_cell = terrain_size / (_n - 1)
		_heights.resize(_n * _n)
		for j in _n:
			for i in _n:
				_heights[j * _n + i] = global_position.y + img.get_pixel(i, j).r * height_scale
	else:
		_n = bake_resolution
		_cell = terrain_size / (_n - 1)
		_heights.resize(_n * _n)
		var space := get_world_3d().direct_space_state
		var q := PhysicsRayQueryParameters3D.new()
		q.collision_mask = bake_collision_mask
		for j in _n:
			for i in _n:
				var x := _origin.x + i * _cell
				var z := _origin.y + j * _cell
				q.from = Vector3(x, 10000.0, z)
				q.to = Vector3(x, -10000.0, z)
				var hit := space.intersect_ray(q)
				_heights[j * _n + i] = hit.position.y if hit else global_position.y
	# per-chunk height range
	_cgrid = int(ceil(terrain_size / chunk_size))
	_ch_min.resize(_cgrid * _cgrid)
	_ch_max.resize(_cgrid * _cgrid)
	var step := chunk_size / _cell
	for cj in _cgrid:
		for ci in _cgrid:
			var lo := INF
			var hi := -INF
			for j in range(int(floor(cj * step)), min(_n, int(ceil(cj * step + step)) + 1)):
				for i in range(int(floor(ci * step)), min(_n, int(ceil(ci * step + step)) + 1)):
					var h := _heights[j * _n + i]
					lo = min(lo, h)
					hi = max(hi, h)
			_ch_min[cj * _cgrid + ci] = lo
			_ch_max[cj * _cgrid + ci] = hi


func height_at(x: float, z: float) -> float:
	var gx := clampf((x - _origin.x) / _cell, 0.0, _n - 1.001)
	var gz := clampf((z - _origin.y) / _cell, 0.0, _n - 1.001)
	var i := int(gx)
	var j := int(gz)
	var fx := gx - i
	var fz := gz - j
	var k := j * _n + i
	var a := lerpf(_heights[k], _heights[k + 1], fx)
	var b := lerpf(_heights[k + _n], _heights[k + _n + 1], fx)
	return lerpf(a, b, fz)


# ---------------------------------------------------------------- horizon map (runs on a worker thread)
func _compute_horizon(cam: Vector3) -> void:
	var out := PackedFloat32Array()
	out.resize(AZ * RINGS)
	for a in AZ:
		var dx := _dir_x[a]
		var dz := _dir_z[a]
		var max_s := -1000.0
		var r := 0.75
		var k := 0
		while k < RINGS:
			while k < RINGS and _ring_d[k] <= r:
				out[k * AZ + a] = max_s
				k += 1
			var s := (height_at(cam.x + dx * r, cam.z + dz * r) - cam.y) / r
			if s > max_s:
				max_s = s
			r += 0.5 + r * 0.02
	_task_result = out


static func _ring_of(d: float) -> int:
	return mini(RINGS - 1, int(floor(sqrt(maxf(d, 0.0) / RMAX) * RINGS)))


static func _look_d(d: float) -> float:
	return d * 0.97 - 1.0   # only terrain clearly in front of the blade may hide it


func _chunk_hidden(x0: float, z0: float, hi_y: float) -> bool:
	var c := _horizon_cam
	var nx := clampf(c.x, x0, x0 + chunk_size)
	var nz := clampf(c.z, z0, z0 + chunk_size)
	var dmin := Vector2(nx - c.x, nz - c.z).length()
	if dmin < 10.0:
		return false
	var uc := atan2(z0 + chunk_size * 0.5 - c.z, x0 + chunk_size * 0.5 - c.x) / TAU
	var lo := 0.0
	var hi := 0.0
	var dmax := 0.0
	for p in [Vector2(x0, z0), Vector2(x0 + chunk_size, z0), Vector2(x0, z0 + chunk_size), Vector2(x0 + chunk_size, z0 + chunk_size)]:
		dmax = maxf(dmax, Vector2(p.x - c.x, p.y - c.z).length())
		var du: float = atan2(p.y - c.z, p.x - c.x) / TAU - uc
		du -= round(du)
		lo = minf(lo, du)
		hi = maxf(hi, du)
	var s_tip := maxf((hi_y - c.y) / dmin, (hi_y - c.y) / dmax)
	var k := _ring_of(_look_d(dmin))
	for a in range(int(floor((uc + lo) * AZ)), int(floor((uc + hi) * AZ)) + 1):
		var ai := posmod(a, AZ)
		if s_tip >= _horizon[k * AZ + ai] - 0.002:
			return false
	return true


# ---------------------------------------------------------------- rendering
func _build_rendering() -> void:
	var himg := Image.create_from_data(_n, _n, false, Image.FORMAT_RF, _heights.to_byte_array())
	var hz := Image.create_from_data(AZ, RINGS, false, Image.FORMAT_RF, _horizon.to_byte_array())
	_horizon_tex = ImageTexture.create_from_image(hz)
	_material = ShaderMaterial.new()
	_material.shader = grass_shader
	_material.set_shader_parameter("height_tex", ImageTexture.create_from_image(himg))
	_material.set_shader_parameter("horizon_tex", _horizon_tex)
	_material.set_shader_parameter("field", Vector4(_origin.x, _origin.y, _cell, _n))
	_material.set_shader_parameter("horizon_dims", Vector3(AZ, RINGS, RMAX))
	_material.set_shader_parameter("chunk_size", chunk_size)
	_material.set_shader_parameter("base_count", float(int(density * chunk_size * chunk_size)))

	var blade := _make_blade_mesh()
	var full := int(density * chunk_size * chunk_size)
	for f in LOD_TIERS:
		var mm := MultiMesh.new()
		mm.transform_format = MultiMesh.TRANSFORM_3D
		mm.mesh = blade
		mm.instance_count = maxi(16, int(full * f))
		for i in mm.instance_count:
			mm.set_instance_transform(i, Transform3D.IDENTITY)  # positions come from INSTANCE_ID in the shader
		_tiers.append(mm)

	var g := int(ceil(radius / chunk_size)) + 1
	for i in (2 * g + 1) * (2 * g + 1):
		var mmi := MultiMeshInstance3D.new()
		mmi.top_level = true
		mmi.material_override = _material
		mmi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		mmi.visible = false
		add_child(mmi)
		_pool.append(mmi)


func _make_blade_mesh() -> ArrayMesh:
	var v := PackedVector3Array()
	var idx := PackedInt32Array()
	var seg := 4
	for i in seg:
		var t := float(i) / seg
		v.append(Vector3(-0.5, t, 0.0))
		v.append(Vector3(0.5, t, 0.0))
	v.append(Vector3(0.0, 1.0, 0.0))
	for i in seg - 1:
		var a := i * 2
		idx.append_array([a, a + 2, a + 1, a + 1, a + 2, a + 3])
	idx.append_array([(seg - 1) * 2, seg * 2, (seg - 1) * 2 + 1])
	var arr := []
	arr.resize(Mesh.ARRAY_MAX)
	arr[Mesh.ARRAY_VERTEX] = v
	arr[Mesh.ARRAY_INDEX] = idx
	var m := ArrayMesh.new()
	m.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arr)
	return m


func _process(_dt: float) -> void:
	if Engine.is_editor_hint() or not _ready_ok:
		return
	var cam := camera if camera else get_viewport().get_camera_3d()
	if cam == null:
		return
	var eye := cam.global_position

	# 1) horizon map: finish the background job, start a new one when the camera has moved
	if _task != -1 and WorkerThreadPool.is_task_completed(_task):
		WorkerThreadPool.wait_for_task_completion(_task)
		_task = -1
		_horizon = _task_result
		_horizon_cam = _task_cam
		_horizon_tex.update(Image.create_from_data(AZ, RINGS, false, Image.FORMAT_RF, _horizon.to_byte_array()))
	if culling_enabled and _task == -1 and eye.distance_to(_horizon_cam) > 0.05:
		_task_cam = eye
		_task = WorkerThreadPool.add_task(_compute_horizon.bind(eye), false, "HorizonGrass horizon")

	_material.set_shader_parameter("horizon_cam", _horizon_cam)
	_material.set_shader_parameter("culling", culling_enabled and _horizon_cam.x != INF)
	_material.set_shader_parameter("show_red", show_culled_red)
	_material.set_shader_parameter("blade_height", blade_height)
	_material.set_shader_parameter("wind", wind)
	_material.set_shader_parameter("radius", radius)
	_material.set_shader_parameter("eye", eye)

	# 2) chunks around the camera: pick LOD tier, cull by horizon, hand to the pool
	var cull_ready := culling_enabled and _horizon_cam.x != INF
	var g := int(ceil(radius / chunk_size)) + 1
	var ci0 := int(floor((eye.x - _origin.x) / chunk_size))
	var cj0 := int(floor((eye.z - _origin.y) / chunk_size))
	var used := 0
	stat_blades_in_range = 0
	stat_blades_drawn = 0
	stat_blades_horizon_culled = 0
	stat_chunks_horizon_culled = 0
	for dj in range(-g, g + 1):
		for di in range(-g, g + 1):
			var ci := ci0 + di
			var cj := cj0 + dj
			if ci < 0 or cj < 0 or ci >= _cgrid or cj >= _cgrid:
				continue
			var x0 := _origin.x + ci * chunk_size
			var z0 := _origin.y + cj * chunk_size
			var nx := clampf(eye.x, x0, x0 + chunk_size)
			var nz := clampf(eye.z, z0, z0 + chunk_size)
			if Vector2(nx - eye.x, nz - eye.z).length() > radius:
				continue
			var dc := maxf(1.0, Vector2(nx - eye.x, nz - eye.z).length())   # nearest point: tier covers every blade's LOD
			var lod := 1.0 if dc < 25.0 else maxf(0.08, pow(25.0 / dc, 1.3))
			var tier := 0
			while tier < LOD_TIERS.size() - 1 and LOD_TIERS[tier + 1] >= lod:
				tier += 1
			var count: int = _tiers[tier].instance_count
			stat_blades_in_range += count
			var ix := cj * _cgrid + ci
			var hi_y := _ch_max[ix] + blade_height * 1.6
			if cull_ready and not show_culled_red and _chunk_hidden(x0, z0, hi_y):
				stat_blades_horizon_culled += count
				stat_chunks_horizon_culled += 1
				continue
			if used >= _pool.size():
				continue
			var m := _pool[used]
			used += 1
			m.multimesh = _tiers[tier]
			m.custom_aabb = AABB(Vector3(x0, _ch_min[ix], z0), Vector3(chunk_size, hi_y - _ch_min[ix], chunk_size))
			m.set_instance_shader_parameter("chunk_origin", Vector2(x0, z0))
			m.visible = true
			stat_blades_drawn += count
	for i in range(used, _pool.size()):
		_pool[i].visible = false


func _exit_tree() -> void:
	if _task != -1:
		WorkerThreadPool.wait_for_task_completion(_task)
