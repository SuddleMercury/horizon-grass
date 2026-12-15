/*!
 * Horizon Grass 2.0 — instanced grass for three.js (WebGL2) with terrain-horizon culling.
 * MIT licence.
 *
 *   import { HorizonGrass } from './horizon-grass.js';
 *   const grass = HorizonGrass.create({ scene, camera, terrain });   // terrain: Mesh | Group | { heightAt } | { heights, resolution, size }
 *   function frame(dt){ grass.update(dt); renderer.render(scene, camera); }
 */
import * as THREE from 'three';

export const VERSION = '2.0.0';

export const PRESETS = [
  { name: 'Wild meadow', density: 24, height: .85, width: .045, stiffness: .5, base: '#22380c', tip: '#6aa52a', dry: '#c2b04e', patch: .6 },
  { name: 'Kentucky bluegrass', density: 32, height: .45, width: .035, stiffness: .8, base: '#1d3a0c', tip: '#4f8a22', dry: '#8f9a3a', patch: .25 },
  { name: 'Perennial ryegrass', density: 28, height: .6, width: .04, stiffness: .7, base: '#1c3d10', tip: '#5aa02a', dry: '#a3a444', patch: .3 },
  { name: 'Tall fescue', density: 20, height: 1.05, width: .06, stiffness: .6, base: '#18320f', tip: '#3f7a2c', dry: '#8c8f4a', patch: .35 },
  { name: 'Dry savanna', density: 18, height: 1.15, width: .04, stiffness: .45, base: '#4a4416', tip: '#c9b25a', dry: '#e0cf8a', patch: .5 },
  { name: 'Autumn russet', density: 22, height: .7, width: .045, stiffness: .6, base: '#3a2a10', tip: '#b8742e', dry: '#d9a84a', patch: .5 },
  { name: 'Frosted morning', density: 24, height: .55, width: .04, stiffness: .8, base: '#2a4030', tip: '#a8c8b0', dry: '#e6f0ea', patch: .4 },
  { name: 'Bowed (Tsushima-style)', density: 22, height: 1.35, width: .035, stiffness: .25, base: '#4a3d14', tip: '#d8b25a', dry: '#efd9a0', patch: .45 },
  { name: 'Stylized toon', density: 22, height: .6, width: .08, stiffness: .7, base: '#1f6b2a', tip: '#8be04e', dry: '#d8f070', patch: .2 },
  { name: 'Clover lawn', density: 34, height: .3, width: .05, stiffness: .85, base: '#1a3a12', tip: '#4c9a32', dry: '#86a84a', patch: .2 },
];

export const QUALITY = { Performance: { density: .45, maxDistance: 70 }, Balanced: { density: .7, maxDistance: 100 }, High: { density: 1, maxDistance: 120 }, Ultra: { density: 1.35, maxDistance: 160 } };

const LIN = THREE.LinearSRGBColorSpace;
const col = (c, out = new THREE.Color()) => (c instanceof THREE.Color ? out.copy(c) : typeof c === 'string' ? out.setStyle(c, LIN) : Array.isArray(c) ? out.setRGB(c[0], c[1], c[2]) : out.setHex(c, LIN));

/* ------------------------------------------------------------------ geometry */
function bladeGeometry(seg) {
  const p = [], idx = [];
  for (let i = 0; i < seg; i++) { const t = i / seg; p.push(-.5, t, 0, .5, t, 0); }
  p.push(0, 1, 0);
  for (let i = 0; i < seg - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  idx.push((seg - 1) * 2, (seg - 1) * 2 + 1, seg * 2);
  return { position: new THREE.Float32BufferAttribute(p, 3), index: new THREE.Uint16BufferAttribute(idx, 1) };
}
function billboardGeometry() {
  const p = [], uv = [], idx = [];
  for (let q = 0; q < 2; q++) { const b = q * 4; p.push(-.5, 0, q, .5, 0, q, -.5, 1, q, .5, 1, q); uv.push(0, 0, 1, 0, 0, 1, 1, 1); idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2); }
  return { position: new THREE.Float32BufferAttribute(p, 3), uv: new THREE.Float32BufferAttribute(uv, 2), index: new THREE.Uint16BufferAttribute(idx, 1) };
}
/** Default billboard atlas: 4 clump variants side by side (white blades, alpha; R = shade). */
export function makeClumpAtlas(columns = 4) {
  const cv = document.createElement('canvas'); cv.width = 128 * columns; cv.height = 256; const g = cv.getContext('2d');
  let s = 5; const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  for (let c = 0; c < columns; c++) for (let b = 0; b < 18 + c * 4; b++) {
    const x0 = c * 128 + 14 + rnd() * 100, h = 110 + rnd() * 140, lean = (rnd() - .5) * (40 + c * 15), w = 2.5 + rnd() * 4, sh = 150 + rnd() * 105 | 0;
    const gr = g.createLinearGradient(0, 256, 0, 256 - h); gr.addColorStop(0, 'rgb(40,40,40)'); gr.addColorStop(1, `rgb(${sh},${sh},${sh})`);
    g.fillStyle = gr; g.beginPath(); g.moveTo(x0 - w, 256); g.quadraticCurveTo(x0 + lean * .3, 256 - h * .6, x0 + lean, 256 - h);
    g.quadraticCurveTo(x0 + lean * .3 + 1, 256 - h * .6, x0 + w, 256); g.fill();
  }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.NoColorSpace; return t;
}

/* ------------------------------------------------------------------ shaders */
const COMMON = `
uniform sampler2D uHeight,uHorizon,uGMap,uCMap; uniform vec3 uCam; uniform mat4 uVP;
uniform vec2 uHOrigin,uMapOrigin; uniform float uHCell,uHN,uMapSize;
uniform float uTime,uCull,uRed,uDebug,uFog,uBladeH,uWidth,uStiff,uRad,uWind,uWindScale,uWindSpeed,uPatch,uAz,uRings,uRange,uFrustum,uAtlasCols;
uniform vec2 uWindDir; uniform vec3 uFogCol,uSun,uBase,uTip,uDry,uSunCol,uAmb; uniform vec4 uInf[8];
float Hgt(vec2 p){ vec2 g=clamp((p-uHOrigin)/uHCell,0.,uHN-1.001); ivec2 i=ivec2(floor(g)); vec2 f=g-vec2(i);
 float a=texelFetch(uHeight,i,0).r,b=texelFetch(uHeight,i+ivec2(1,0),0).r,c=texelFetch(uHeight,i+ivec2(0,1),0).r,d=texelFetch(uHeight,i+ivec2(1,1),0).r;
 return mix(mix(a,b,f.x),mix(c,d,f.x),f.y);}
vec3 Nrm(vec2 p){ float e=uHCell; return normalize(vec3(Hgt(p-vec2(e,0))-Hgt(p+vec2(e,0)),2.*e,Hgt(p-vec2(0,e))-Hgt(p+vec2(0,e)))); }
float hash(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float vnoise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
`;
const VS = COMMON + `
uniform vec2 uChunk; uniform float uChunkSize,uBaseN;
out float vT; out vec3 vCol; out float vRed; out vec3 vW; out vec3 vGN; out float vSide; out vec2 vUv; out float vGust;
float lodF(float d){ return d<25.?1.:max(.08,pow(25./d,1.3)); }
void main(){
  float id=float(gl_InstanceID);
  vec2 r2=fract(vec2(.5)+id*vec2(.7548776662,.5698402910));            // low-discrepancy: any prefix is evenly spread
  vec2 wp=uChunk+r2*uChunkSize;
  float h0=hash(wp*1.37),h1=hash(wp*2.11+3.1),h2=hash(wp*.73+7.7);
  float ground=Hgt(wp);
  vec2 muv=(wp-uMapOrigin)/uMapSize; bool inMap=all(greaterThanEqual(muv,vec2(0)))&&all(lessThanEqual(muv,vec2(1)));
  vec4 gm=inMap?texture(uGMap,muv):vec4(1.,.5,0.,1.); vec4 cm=inMap?texture(uCMap,muv):vec4(0.);
  float patchy=vnoise(wp*.045)*.6+vnoise(wp*.19)*.4;
  vec2 dv=wp-uCam.xz; float d=length(dv);
  float lod=lodF(d), fade=smoothstep(uRad,uRad*.86,d);
  bool drop=id>=uBaseN*lod || hash(wp*3.71+1.3)>fade || hash(wp*7.17+2.9)>gm.r*1.04-.02;
  float bh=uBladeH*(.45+.75*h1)*(.55+.75*patchy)*mix(.55,1.,fade)*gm.g*2.;
  float ang=h0*6.2831853; vec2 s=vec2(cos(ang),sin(ang)), perp=vec2(-s.y,s.x);
  vec2 wd=uWindDir; float tw=uTime*uWindSpeed;
  vec2 q=wp*.011*uWindScale-wd*tw*1.15;
  float gust=smoothstep(.28,.92,vnoise(q)*.7+vnoise(q*2.6+vec2(7.1,3.3))*.3);
  float sway=sin(dot(wp,wd)*.32*uWindScale-tw*2.4+h0*2.)*.5+.5;
  float flutter=sin(tw*7.+h0*40.+dot(wp,vec2(1.7,1.3)));
  float soft=1.3-uStiff*.7;
  vec2 bend=perp*(.22+.3*h2)*(1.2-uStiff)+wd*uWind*(.12+.28*sway+1.05*gust)*soft+perp*flutter*uWind*.07*soft;
  vGust=gust*min(uWind,1.5);
  float press=0.;
  for(int i=0;i<8;i++){ vec4 f=uInf[i]; if(f.w<=0.) continue; vec2 dd=wp-f.xz; float dl=length(dd); float k=1.-smoothstep(f.w*.35,f.w,dl);
    if(k>0.){ bend+=dd/max(dl,.05)*k*2.2; press=max(press,k); } }
  float flat_=max(gm.b,press*.8);
  bh*=1.-.5*flat_;
  float lean=clamp(length(bend)+flat_*1.1,.001,1.5); vec2 bd=normalize(bend+1e-4);
  float t=position.y;
  float camD=distance(cameraPosition,vec3(wp.x,ground,wp.y));
#ifdef BILLBOARD
  float tipY=ground+bh*1.15*sin(lean)/lean;
#else
  float tipY=ground+bh*sin(lean)/lean;
#endif
  float red=0.;
  if(uCull>.5 && d>2.){ float az=fract(atan(dv.y,dv.x)/6.2831853+1.); int ai=int(az*uAz)%int(uAz);
    float dl=d*.97-1.; int k=int(min(uRings-1.,floor(sqrt(max(dl,0.)/uRange)*uRings)));
    if((tipY-uCam.y)/d < texelFetch(uHorizon,ivec2(ai,k),0).r-.002) red=1.; }
  bool outside=false;
  if(uFrustum>.5){ vec4 c1=uVP*vec4(wp.x,ground,wp.y,1.), c2=uVP*vec4(wp.x,tipY+.5,wp.y,1.);
    float m=1.+.16*hash(wp*5.13+.7), s1=c1.w*m+1.5, s2=c2.w*m+1.5;
    outside=(c1.x>s1&&c2.x>s2)||(c1.x<-s1&&c2.x<-s2)||(c1.y>s1&&c2.y>s2)||(c1.y<-s1&&c2.y<-s2)||(c1.w<-1.5&&c2.w<-1.5); }
  if(drop||outside||bh<.02||(red>.5&&uRed<.5)){ gl_Position=vec4(2.,2.,2.,1.); return; }
  vec3 p=vec3(wp.x,ground,wp.y);
#ifdef BILLBOARD
  vec2 side=position.z>.5?perp:s; float W=(.75+.4*h2)*inversesqrt(lod)*max(1.,camD/(uDebug>.5?60.:140.));
  float bh2=bh*1.15; p.xz+=side*position.x*W+bd*bh2*(1.-cos(lean*t))/lean*.8; p.y+=bh2*sin(lean*t)/lean;
  vUv=vec2((floor(hash(wp*9.1)*uAtlasCols)+uv.x)/uAtlasCols,uv.y);
#else
  float w=uWidth*(1.-t*.85)*(.7+.6*h2)*inversesqrt(lod)*max(1.,camD/(uDebug>.5?45.:90.));
  p.xz+=s*position.x*w+bd*bh*(1.-cos(lean*t))/lean; p.y+=bh*sin(lean*t)/lean;
  vUv=vec2(0.);
#endif
  vT=t; vRed=red; vW=p; vGN=Nrm(wp); vSide=dot(vec3(perp.x,0.,perp.y),uSun);
  vec3 tip=mix(uTip,uDry,clamp(smoothstep(.5,.95,patchy)*uPatch*1.4+h2*.15,0.,1.));
  vec3 c=mix(uBase*.6,tip,pow(t,.8))*(.85+.3*h1);
  vCol=mix(c,cm.rgb*mix(.45,1.1,t),cm.a*.9);
  gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
}`;
const FS = `precision highp float;
uniform float uFog,uDebug; uniform vec3 uFogCol,uSun,uSunCol,uAmb; uniform sampler2D uClump;
in float vT; in vec3 vCol; in float vRed; in vec3 vW; in vec3 vGN; in float vSide; in vec2 vUv; in float vGust; out vec4 o;
void main(){
  float shade=1.;
#ifdef BILLBOARD
  vec4 tx=texture(uClump,vUv); if(tx.a<.5) discard; shade=.55+.6*tx.r;
#endif
  vec3 n=normalize(mix(vGN,vec3(0,1,0),.4)); vec3 V=normalize(cameraPosition-vW);
  float back=pow(max(dot(-V,uSun),0.),3.)*vT;
  vec3 c=vCol*(uAmb+uSunCol*(.85*max(dot(n,uSun),0.)+pow(max(-vSide,0.),2.)*.3*vT+back*.9))*mix(.45,1.,vT)*shade;
  c+=uSunCol*vec3(.95,.97,.78)*vGust*vT*vT*.28;
  if(uDebug>.5) c=vCol*1.25*shade;
  if(vRed>.5) c=mix(vec3(.95,.18,.12),c,.2);
  float f=1.-exp(-pow(distance(cameraPosition,vW)*uFog,2.)); o=vec4(mix(c,uFogCol,f),1.);
}`;

/* ------------------------------------------------------------------ main class */
export class HorizonGrass {
  /** Create a grass system. Required: scene, camera, terrain. Everything else is optional. */
  static create(options) { return new HorizonGrass(options); }

  constructor(o = {}) {
    if (!o.scene || !o.camera || !o.terrain) throw new Error('HorizonGrass.create({ scene, camera, terrain }) — all three are required');
    this.scene = o.scene; this.camera = o.camera;
    const preset = PRESETS.find(p => p.name === o.preset) || PRESETS[0];
    this.options = Object.assign({
      resolution: 513, chunkSize: 8, maxDistance: 120, mapResolution: 1024, mapSize: null, windowSize: 640,
      type: 'blade', quality: 'High',
      density: preset.density, height: preset.height, width: preset.width, stiffness: preset.stiffness,
      wind: { strength: .6, direction: 20, scale: 1, speed: 1 },
      horizonCulling: true, frustumCulling: true, showCulled: false, interaction: true, trails: true, trailRecovery: 2,
      azimuths: 512, rings: 64, horizonRange: 200, lodDetail: [[30, 4], [70, 2], [Infinity, 1]],
      billboardAtlas: null, atlasColumns: 4,
    }, o, { wind: Object.assign({ strength: .6, direction: 20, scale: 1, speed: 1 }, o.wind || {}) });
    this._events = {};
    this.stats = { inRange: 0, drawn: 0, hiddenByHills: 0, outsideView: 0, chunksDrawn: 0, chunksHidden: 0, horizonMs: 0, objects: { drawn: 0, hiddenByHills: 0, outsideView: 0 } };
    this._time = 0; this._trailTimer = 0;
    this._pv = new THREE.Matrix4(); this._fr = new THREE.Frustum(); this._frWide = new THREE.Frustum(); this._sph = new THREE.Sphere();
    this._influences = []; this._trailSources = []; this._cullables = []; this._cullInstanced = [];
    this._initTerrain(o.terrain);
    this._initHorizon();
    this._initMaps();
    this._initMaterials(preset);
    this.object = new THREE.Group(); this.object.name = 'HorizonGrass'; this.scene.add(this.object);
    this._pool = [];
    this.setLighting(o.lighting || {});
    if (o.quality && QUALITY[o.quality] && o.density === undefined) this.setQuality(o.quality);
    queueMicrotask(() => this._emit('ready', this));
  }

  /* -------------------------------------------- events */
  on(name, fn) { (this._events[name] ||= []).push(fn); return () => this.off(name, fn); }
  off(name, fn) { const l = this._events[name]; if (l) this._events[name] = l.filter(f => f !== fn); }
  _emit(name, data) { (this._events[name] || []).forEach(f => f(data)); }

  /* -------------------------------------------- terrain */
  _initTerrain(src) {
    const N = this.options.resolution;
    this.N = N; this.heights = new Float32Array(N * N);
    this.infinite = false; this._heightFn = null;
    if (src.isObject3D) { this._bakeMesh(src); }
    else if (typeof src.heightAt === 'function') {
      this._heightFn = src.heightAt; this.infinite = !src.bounds;
      const size = src.bounds ? Math.max(src.bounds.maxX - src.bounds.minX, src.bounds.maxZ - src.bounds.minZ) : (src.size || this.options.windowSize);
      this.size = size; this.cell = size / (N - 1);
      const c = src.bounds ? { x: (src.bounds.minX + src.bounds.maxX) / 2, z: (src.bounds.minZ + src.bounds.maxZ) / 2 } : { x: this.camera.position.x, z: this.camera.position.z };
      this._sampleFn(c.x, c.z);
    } else if (src.heights) {
      if (src.resolution !== N) { this.N = src.resolution; this.heights = new Float32Array(src.heights); } else this.heights.set(src.heights);
      this.size = src.size; this.cell = src.size / (this.N - 1);
      this.ox = (src.center?.x || 0) - src.size / 2; this.oz = (src.center?.z || 0) - src.size / 2;
    } else throw new Error('terrain must be a Mesh/Group, { heightAt(x,z) }, or { heights, resolution, size }');
    this.hTex = new THREE.DataTexture(this.heights, this.N, this.N, THREE.RedFormat, THREE.FloatType);
    this.hTex.minFilter = this.hTex.magFilter = THREE.NearestFilter; this.hTex.needsUpdate = true;
    this._chunkCache = new Map();
  }
  _sampleFn(cx, cz) {
    const N = this.N, s = this.size; this.ox = cx - s / 2; this.oz = cz - s / 2; this._wx = cx; this._wz = cz;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) this.heights[j * N + i] = this._heightFn(this.ox + i * this.cell, this.oz + j * this.cell);
  }
  /** Rasterise any mesh (or group of meshes) into the height grid: the top surface wins. */
  _bakeMesh(root) {
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root), N = this.N;
    const size = Math.max(box.max.x - box.min.x, box.max.z - box.min.z);
    this.size = size; this.cell = size / (N - 1); this.ox = box.min.x; this.oz = box.min.z;
    const H = this.heights; H.fill(-Infinity);
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    root.traverse(m => {
      if (!m.isMesh || !m.geometry?.attributes?.position) return;
      const pos = m.geometry.attributes.position, idx = m.geometry.index, mw = m.matrixWorld;
      const tris = idx ? idx.count / 3 : pos.count / 3;
      for (let t = 0; t < tris; t++) {
        const i0 = idx ? idx.getX(t * 3) : t * 3, i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1, i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
        a.fromBufferAttribute(pos, i0).applyMatrix4(mw); b.fromBufferAttribute(pos, i1).applyMatrix4(mw); c.fromBufferAttribute(pos, i2).applyMatrix4(mw);
        const gx0 = Math.max(0, Math.ceil((Math.min(a.x, b.x, c.x) - this.ox) / this.cell)), gx1 = Math.min(N - 1, Math.floor((Math.max(a.x, b.x, c.x) - this.ox) / this.cell));
        const gz0 = Math.max(0, Math.ceil((Math.min(a.z, b.z, c.z) - this.oz) / this.cell)), gz1 = Math.min(N - 1, Math.floor((Math.max(a.z, b.z, c.z) - this.oz) / this.cell));
        const d = (b.z - c.z) * (a.x - c.x) + (c.x - b.x) * (a.z - c.z); if (Math.abs(d) < 1e-12) continue;
        for (let gz = gz0; gz <= gz1; gz++) for (let gx = gx0; gx <= gx1; gx++) {
          const x = this.ox + gx * this.cell, z = this.oz + gz * this.cell;
          const w1 = ((b.z - c.z) * (x - c.x) + (c.x - b.x) * (z - c.z)) / d, w2 = ((c.z - a.z) * (x - c.x) + (a.x - c.x) * (z - c.z)) / d, w3 = 1 - w1 - w2;
          if (w1 < -1e-6 || w2 < -1e-6 || w3 < -1e-6) continue;
          const y = w1 * a.y + w2 * b.y + w3 * c.y, k = gz * N + gx; if (y > H[k]) H[k] = y;
        }
      }
    });
    let lo = Infinity; for (const h of H) if (h > -Infinity && h < lo) lo = h;
    this._covered = new Uint8Array(H.length);
    for (let k = 0; k < H.length; k++) { if (H[k] === -Infinity) H[k] = lo; else this._covered[k] = 1; }
  }
  /** Re-read the terrain (call after a mesh terrain changes). */
  rebuildTerrain(src) {
    if (src) { if (src.isObject3D) this._bakeMesh(src); else if (src.heightAt) { this._heightFn = src.heightAt; this._sampleFn(this._wx ?? 0, this._wz ?? 0); } }
    this.hTex.needsUpdate = true; this._chunkCache.clear(); this._syncTerrainUniforms(); this._emit('terrain', this);
  }
  /** Terrain height at world x/z (bilinear on the height grid). */
  heightAt(x, z) {
    const N = this.N; let gx = (x - this.ox) / this.cell, gz = (z - this.oz) / this.cell;
    gx = Math.min(Math.max(gx, 0), N - 1.001); gz = Math.min(Math.max(gz, 0), N - 1.001);
    const i = gx | 0, j = gz | 0, fx = gx - i, fz = gz - j, k = j * N + i, H = this.heights;
    const top = H[k] + (H[k + 1] - H[k]) * fx; return top + ((H[k + N] + (H[k + N + 1] - H[k + N]) * fx) - top) * fz;
  }
  /** Ray (THREE.Ray or Raycaster) against the terrain. Returns a Vector3 or null. */
  raycast(ray, maxDistance = 1000) {
    if (ray.ray) ray = ray.ray; const o = ray.origin, d = ray.direction;
    let t = .5, prev = t;
    for (let i = 0; i < 1200 && t < maxDistance; i++) {
      if (o.y + d.y * t < this.heightAt(o.x + d.x * t, o.z + d.z * t)) {
        let a = prev, b = t; for (let k = 0; k < 14; k++) { const m = (a + b) / 2; if (o.y + d.y * m < this.heightAt(o.x + d.x * m, o.z + d.z * m)) b = m; else a = m; }
        return d.clone().multiplyScalar(b).add(o);
      }
      prev = t; t += .3 + t * .01;
    }
    return null;
  }
  _chunkRange(ci, cj) {
    const key = ci * 131071 + cj; let r = this._chunkCache.get(key); if (r) return r;
    const cs = this.options.chunkSize, N = this.N;
    const i0 = Math.max(0, Math.floor((ci * cs - this.ox) / this.cell)), i1 = Math.min(N - 1, Math.ceil(((ci + 1) * cs - this.ox) / this.cell));
    const j0 = Math.max(0, Math.floor((cj * cs - this.oz) / this.cell)), j1 = Math.min(N - 1, Math.ceil(((cj + 1) * cs - this.oz) / this.cell));
    let lo = Infinity, hi = -Infinity, cov = 0; const C = this._covered;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const k = j * N + i; if (C && !C[k]) continue; cov++; const h = this.heights[k]; if (h < lo) lo = h; if (h > hi) hi = h; }
    r = [lo, hi, cov]; this._chunkCache.set(key, r); return r;
  }

  /* -------------------------------------------- horizon map */
  _initHorizon() {
    const { azimuths: AZ, rings: R, horizonRange: RM } = this.options;
    this.horizon = new Float32Array(AZ * R).fill(-1000);
    this._ringD = new Float32Array(R).map((_, k) => RM * (k / R) ** 2);
    this._dirX = new Float32Array(AZ).map((_, a) => Math.cos((a + .5) / AZ * Math.PI * 2));
    this._dirZ = new Float32Array(AZ).map((_, a) => Math.sin((a + .5) / AZ * Math.PI * 2));
    this.hzTex = new THREE.DataTexture(this.horizon, AZ, R, THREE.RedFormat, THREE.FloatType);
    this.hzTex.minFilter = this.hzTex.magFilter = THREE.NearestFilter; this.hzTex.needsUpdate = true;
  }
  _computeHorizon(cx, cy, cz) {
    const { azimuths: AZ, rings: R } = this.options, H = this.horizon, rd = this._ringD;
    for (let a = 0; a < AZ; a++) {
      let maxS = -1e3, r = .75, k = 0; const dx = this._dirX[a], dz = this._dirZ[a];
      while (k < R) { while (k < R && rd[k] <= r) { H[k * AZ + a] = maxS; k++; } const s = (this.heightAt(cx + dx * r, cz + dz * r) - cy) / r; if (s > maxS) maxS = s; r += .5 + r * .012; }
    }
    this.hzTex.needsUpdate = true;
  }
  _ringOf(d) { const { rings: R, horizonRange: RM } = this.options; return Math.min(R - 1, Math.floor(Math.sqrt(Math.max(d, 0) / RM) * R)); }
  _below(x, z, topY, dist, halfAngle = 0) {   // true when everything from topY down is under the horizon
    const AZ = this.options.azimuths, c = this.camera.position; if (dist < 2) return false;
    const k = this._ringOf(dist * .97 - 1), slope = (topY - c.y) / dist; let az = Math.atan2(z - c.z, x - c.x) / (Math.PI * 2);
    for (let a = Math.floor((az - halfAngle) * AZ); a <= Math.floor((az + halfAngle) * AZ); a++) if (slope >= this.horizon[k * AZ + ((a % AZ) + AZ) % AZ] - .002) return false;
    return true;
  }

  /* -------------------------------------------- grass + colour maps */
  _initMaps() {
    const M = this.options.mapResolution;
    this.mapSize = this.options.mapSize || this.size;
    this.mapOx = this.infinite ? this.camera.position.x - this.mapSize / 2 : this.ox; this.mapOz = this.infinite ? this.camera.position.z - this.mapSize / 2 : this.oz;
    this.grassMap = new Uint8Array(M * M * 4); this.colorMap = new Uint8Array(M * M * 4);
    this.gTex = new THREE.DataTexture(this.grassMap, M, M, THREE.RGBAFormat); this.gTex.magFilter = this.gTex.minFilter = THREE.LinearFilter;
    this.cTex = new THREE.DataTexture(this.colorMap, M, M, THREE.RGBAFormat); this.cTex.magFilter = this.cTex.minFilter = THREE.LinearFilter;
    this._trailBox = null; this.resetMaps();
  }
  /** Reset grass map (full density, normal height, no trails) and colour map (no tint). */
  resetMaps() {
    const g = this.grassMap, c = this.colorMap;
    for (let k = 0; k < g.length; k += 4) { g[k] = 255; g[k + 1] = 128; g[k + 2] = 0; g[k + 3] = 255; c[k] = c[k + 1] = c[k + 2] = 255; c[k + 3] = 0; }
    this.gTex.needsUpdate = this.cTex.needsUpdate = true; return this;
  }
  _mapCircle(x, z, r, fn) {
    const M = this.options.mapResolution, cx = (x - this.mapOx) / this.mapSize * M, cz = (z - this.mapOz) / this.mapSize * M, rr = r / this.mapSize * M;
    const i0 = Math.max(0, Math.floor(cx - rr)), i1 = Math.min(M - 1, Math.ceil(cx + rr)), j0 = Math.max(0, Math.floor(cz - rr)), j1 = Math.min(M - 1, Math.ceil(cz + rr));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const d = Math.hypot(i - cx, j - cz) / rr; if (d < 1) fn((j * M + i) * 4, 1 - d * d * (3 - 2 * d)); }
    return [cx - rr - 1, cz - rr - 1, cx + rr + 1, cz + rr + 1];
  }
  /**
   * Paint the maps. tool: 'grass' | 'erase' | 'taller' | 'mow' | 'color' | 'uncolor' | 'flatten'.
   * opts: { radius = 6, strength = .5, color = '#d9b44a' }
   */
  paint(x, z, { tool = 'grass', radius = 6, strength = .5, color = '#d9b44a' } = {}) {
    const g = this.grassMap, cm = this.colorMap, s = strength * .35, pc = col(color); const cr = pc.r * 255, cg = pc.g * 255, cb = pc.b * 255;
    this._mapCircle(x, z, radius, (k, w) => {
      const a = w * s;
      if (tool === 'grass') g[k] = Math.min(255, g[k] + 255 * a); else if (tool === 'erase') g[k] = Math.max(0, g[k] - 255 * a);
      else if (tool === 'taller') g[k + 1] = Math.min(255, g[k + 1] + 160 * a); else if (tool === 'mow') g[k + 1] = Math.max(30, g[k + 1] - 160 * a);
      else if (tool === 'flatten') g[k + 2] = Math.min(255, g[k + 2] + 255 * a);
      else if (tool === 'color') { cm[k] += (cr - cm[k]) * a * 2; cm[k + 1] += (cg - cm[k + 1]) * a * 2; cm[k + 2] += (cb - cm[k + 2]) * a * 2; cm[k + 3] = Math.min(255, cm[k + 3] + 255 * a); }
      else if (tool === 'uncolor') cm[k + 3] = Math.max(0, cm[k + 3] - 255 * a);
    });
    this.gTex.needsUpdate = this.cTex.needsUpdate = true; return this;
  }
  /** Direct access for code-driven maps: fn(x, z, grass[rgba], color[rgba]) over every texel; return true to keep going. */
  editMaps(fn) {
    const M = this.options.mapResolution, g = this.grassMap, c = this.colorMap, gv = [0, 0, 0, 0], cv = [0, 0, 0, 0];
    for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) {
      const k = (j * M + i) * 4; for (let n = 0; n < 4; n++) { gv[n] = g[k + n] / 255; cv[n] = c[k + n] / 255; }
      fn(this.mapOx + (i + .5) / M * this.mapSize, this.mapOz + (j + .5) / M * this.mapSize, gv, cv);
      for (let n = 0; n < 4; n++) { g[k + n] = Math.max(0, Math.min(255, gv[n] * 255)); c[k + n] = Math.max(0, Math.min(255, cv[n] * 255)); }
    }
    this.gTex.needsUpdate = this.cTex.needsUpdate = true; return this;
  }
  /** Flatten a trail at x/z (recovers over time at trailRecovery speed). */
  stampTrail(x, z, radius = .7) {
    const b = this._mapCircle(x, z, radius, (k, w) => { this.grassMap[k + 2] = Math.max(this.grassMap[k + 2], 255 * Math.min(1, w * 1.6) | 0); });
    const t = this._trailBox; this._trailBox = t ? [Math.min(t[0], b[0]), Math.min(t[1], b[1]), Math.max(t[2], b[2]), Math.max(t[3], b[3])] : b;
    this.gTex.needsUpdate = true;
  }
  _decayTrails() {
    if (!this._trailBox) return; const M = this.options.mapResolution, [a, b, c, d] = this._trailBox.map(Math.round), step = Math.ceil(this.options.trailRecovery); let any = false;
    for (let j = Math.max(0, b); j <= Math.min(M - 1, d); j++) for (let i = Math.max(0, a); i <= Math.min(M - 1, c); i++) { const k = (j * M + i) * 4 + 2; if (this.grassMap[k]) { this.grassMap[k] = Math.max(0, this.grassMap[k] - step); any = true; } }
    if (!any) this._trailBox = null; this.gTex.needsUpdate = true;
  }
  /**
   * Drive a map from a live source (dynamic maps): HTMLCanvasElement, HTMLVideoElement or THREE.Texture.
   * Grass map channels: R density, G height (0.5 = normal), B flattened. Colour map: RGB tint, A strength.
   * Pass null to go back to the built-in paintable map.
   */
  setGrassMap(source) { this._liveG = this._toTexture(source); this.uniforms.uGMap.value = this._liveG || this.gTex; return this; }
  setColorMap(source) { this._liveC = this._toTexture(source); this.uniforms.uCMap.value = this._liveC || this.cTex; return this; }
  _toTexture(s) {
    if (!s) return null; if (s.isTexture) return s;
    const t = s instanceof HTMLVideoElement ? new THREE.VideoTexture(s) : new THREE.CanvasTexture(s); t.colorSpace = THREE.NoColorSpace; t._live = !(s instanceof HTMLVideoElement); return t;
  }

  /* -------------------------------------------- materials */
  _initMaterials(preset) {
    const o = this.options, atlas = o.billboardAtlas || makeClumpAtlas(o.atlasColumns);
    this.uniforms = {
      uTime: { value: 0 }, uHeight: { value: this.hTex }, uHorizon: { value: this.hzTex }, uGMap: { value: this.gTex }, uCMap: { value: this.cTex }, uClump: { value: atlas },
      uHOrigin: { value: new THREE.Vector2() }, uHCell: { value: 1 }, uHN: { value: this.N }, uMapOrigin: { value: new THREE.Vector2(this.mapOx, this.mapOz) }, uMapSize: { value: this.mapSize },
      uCam: { value: new THREE.Vector3() }, uVP: { value: new THREE.Matrix4() }, uCull: { value: 1 }, uRed: { value: 0 }, uDebug: { value: 0 }, uFrustum: { value: 1 },
      uFog: { value: 0 }, uFogCol: { value: new THREE.Color() }, uBladeH: { value: .85 }, uWidth: { value: .045 }, uStiff: { value: .5 }, uRad: { value: 120 },
      uSun: { value: new THREE.Vector3(.55, .62, .35).normalize() }, uSunCol: { value: new THREE.Color(1, .97, .9) }, uAmb: { value: new THREE.Color(.45, .5, .45) },
      uWind: { value: .6 }, uWindDir: { value: new THREE.Vector2(1, 0) }, uWindScale: { value: 1 }, uWindSpeed: { value: 1 },
      uBase: { value: new THREE.Color() }, uTip: { value: new THREE.Color() }, uDry: { value: new THREE.Color() }, uPatch: { value: .5 },
      uInf: { value: Array.from({ length: 8 }, () => new THREE.Vector4()) },
      uAz: { value: o.azimuths }, uRings: { value: o.rings }, uRange: { value: o.horizonRange }, uAtlasCols: { value: o.atlasColumns },
    };
    this._syncTerrainUniforms();
    const mk = bill => new THREE.ShaderMaterial({ uniforms: Object.assign({ uChunk: { value: new THREE.Vector2() }, uChunkSize: { value: o.chunkSize }, uBaseN: { value: 1 } }, this.uniforms),
      side: THREE.DoubleSide, glslVersion: THREE.GLSL3, defines: bill ? { BILLBOARD: 1 } : {}, vertexShader: VS, fragmentShader: FS });
    this._matBlade = mk(false); this._matBill = mk(true);
    this._bladeGeos = o.lodDetail.map(([d, seg]) => [d, bladeGeometry(seg)]); this._billGeo = billboardGeometry();
    this._applyPresetColors(preset); this._presetName = preset.name;
  }
  _syncTerrainUniforms() { this.uniforms.uHOrigin.value.set(this.ox, this.oz); this.uniforms.uHCell.value = this.cell; this.uniforms.uHN.value = this.N; }
  _applyPresetColors(p) { col(p.base, this.uniforms.uBase.value); col(p.tip, this.uniforms.uTip.value); col(p.dry, this.uniforms.uDry.value); this.uniforms.uPatch.value = p.patch; }
  _poolMesh(i) {
    let m = this._pool[i]; if (m) return m;
    const geos = this._bladeGeos.map(([d, g]) => { const ig = new THREE.InstancedBufferGeometry(); ig.setAttribute('position', g.position); ig.setIndex(g.index); return [d, ig]; });
    const gl = new THREE.InstancedBufferGeometry(); gl.setAttribute('position', this._billGeo.position); gl.setAttribute('uv', this._billGeo.uv); gl.setIndex(this._billGeo.index);
    const mb = this._matBlade.clone(), ml = this._matBill.clone(); for (const k in this.uniforms) { mb.uniforms[k] = this.uniforms[k]; ml.uniforms[k] = this.uniforms[k]; }
    m = new THREE.Mesh(geos[0][1], mb); m.frustumCulled = false; m.visible = false; m.userData = { geos, gl, mb, ml };
    this.object.add(m); this._pool[i] = m; return m;
  }

  /* -------------------------------------------- settings */
  /** Change any option at runtime: density, height, width, stiffness, maxDistance, type, wind{}, horizonCulling, frustumCulling, showCulled, interaction, trails, trailRecovery. */
  set(opts) {
    const o = this.options;
    for (const [k, v] of Object.entries(opts)) { if (k === 'wind') Object.assign(o.wind, v); else if (k === 'preset') this.setPreset(v); else if (k === 'quality') this.setQuality(v); else if (k === 'lighting') this.setLighting(v); else o[k] = v; }
    return this;
  }
  setPreset(nameOrIndex) {
    const p = typeof nameOrIndex === 'number' ? PRESETS[nameOrIndex] : PRESETS.find(x => x.name === nameOrIndex); if (!p) throw new Error('Unknown preset ' + nameOrIndex);
    Object.assign(this.options, { density: p.density * (QUALITY[this.options.quality]?.density || 1), height: p.height, width: p.width, stiffness: p.stiffness });
    this._applyPresetColors(p); this._presetName = p.name; return this;
  }
  get preset() { return this._presetName; }
  setQuality(name) { const q = QUALITY[name]; if (!q) throw new Error('Unknown quality ' + name); const p = PRESETS.find(x => x.name === this._presetName) || PRESETS[0];
    this.options.quality = name; this.options.density = Math.round(p.density * q.density); this.options.maxDistance = q.maxDistance; return this; }
  setType(type) { this.options.type = type === 'billboard' ? 'billboard' : 'blade'; return this; }
  setWind(w) { Object.assign(this.options.wind, w); return this; }
  /** Lighting for grass shading: { sunDirection: Vector3, sunColor, ambient, fogColor, fogDensity }. Colours: THREE.Color, hex, '#rrggbb' or [r,g,b]. */
  setLighting(l = {}) {
    const u = this.uniforms;
    if (l.sunDirection) u.uSun.value.copy(l.sunDirection).normalize();
    if (l.sunColor !== undefined) col(l.sunColor, u.uSunCol.value);
    if (l.ambient !== undefined) col(l.ambient, u.uAmb.value);
    if (l.fogColor !== undefined) col(l.fogColor, u.uFogCol.value);
    if (l.fogDensity !== undefined) this._fogDensity = l.fogDensity; else this._fogDensity ??= 0;
    u.uFog.value = this._fogDensity; return this;
  }
  /** Call before rendering a view, e.g. a debug overview: prepareRender({ debug: true, fog: false }). */
  prepareRender({ debug = false, fog = true } = {}) { this.uniforms.uDebug.value = debug ? 1 : 0; this.uniforms.uFog.value = fog ? this._fogDensity : 0; return this; }

  /* -------------------------------------------- interaction */
  /** Bend grass around something: an Object3D, a Vector3, or a function returning {x, z, radius}. Returns a remover. */
  addInfluence(target, radius = 1.2) { const h = { target, radius }; this._influences.push(h); return () => { this._influences = this._influences.filter(x => x !== h); }; }
  /** Leave trails behind a moving object. offsets: points in the object's local space, e.g. wheel tracks [[-.9,0],[.9,0]]. */
  addTrailSource(object, { radius = .7, offsets = [[0, 0]] } = {}) {
    const h = { object, radius, offsets, last: null }; this._trailSources.push(h); return () => { this._trailSources = this._trailSources.filter(x => x !== h); };
  }

  /* -------------------------------------------- object culling */
  /** Hide an object while it is behind hills or outside the camera view. dynamic: re-measure every frame (moving objects). */
  addCullable(object, { dynamic = false } = {}) {
    const h = { object, dynamic, sphere: new THREE.Sphere(), top: 0 }; this._measure(h); this._cullables.push(h);
    return () => { this._cullables = this._cullables.filter(x => x !== h); object.visible = true; };
  }
  /** Same for every instance of an InstancedMesh (instances are compacted each frame; colours follow). Call again if you move instances. */
  addCullableInstances(mesh) {
    const n = mesh.count, mats = [], cols = [], spheres = [];
    mesh.geometry.computeBoundingSphere(); const gs = mesh.geometry.boundingSphere, m = new THREE.Matrix4(), c = new THREE.Color(), sc = new THREE.Vector3();
    for (let i = 0; i < n; i++) { mesh.getMatrixAt(i, m); mats.push(m.clone()); if (mesh.instanceColor) { mesh.getColorAt(i, c); cols.push(c.clone()); }
      const s = gs.clone().applyMatrix4(m); sc.setFromMatrixScale(m); spheres.push([s, s.center.y + gs.radius * sc.y]); }
    const h = { mesh, mats, cols, spheres }; this._cullInstanced.push(h); return () => { this._cullInstanced = this._cullInstanced.filter(x => x !== h); };
  }
  _measure(h) { const b = new THREE.Box3().setFromObject(h.object); if (b.isEmpty()) { h.sphere.radius = -1; return; } b.getBoundingSphere(h.sphere); h.top = b.max.y; }
  /** 0 = visible, 1 = hidden by hills, 2 = outside the camera view. topY defaults to the sphere's top. */
  testSphere(x, y, z, radius, topY = y + radius) {
    if (this.options.frustumCulling) { this._sph.center.set(x, y, z); this._sph.radius = radius; if (!this._fr.intersectsSphere(this._sph)) return 2; }
    if (!this.options.horizonCulling) return 0;
    const c = this.camera.position, d = Math.hypot(x - c.x, z - c.z), dn = d - radius; if (dn < 8) return 0;
    return this._below(x, z, topY, dn, Math.asin(Math.min(1, radius / d)) / (Math.PI * 2)) ? 1 : 0;
  }
  _cullObjects() {
    const s = this.stats.objects; s.drawn = s.hiddenByHills = s.outsideView = 0;
    const count = r => { if (r === 2) s.outsideView++; else if (r === 1) s.hiddenByHills++; else s.drawn++; return r; };
    for (const h of this._cullables) { if (h.dynamic) this._measure(h); if (h.sphere.radius < 0) continue; const sp = h.sphere; h.object.visible = !count(this.testSphere(sp.center.x, sp.center.y, sp.center.z, sp.radius, h.top)); }
    for (const h of this._cullInstanced) { let n = 0; const m = h.mesh;
      for (let i = 0; i < h.mats.length; i++) { const [sp, top] = h.spheres[i]; if (count(this.testSphere(sp.center.x, sp.center.y, sp.center.z, sp.radius, top))) continue;
        m.setMatrixAt(n, h.mats[i]); if (h.cols.length) m.setColorAt(n, h.cols[i]); n++; }
      m.count = n; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
  }

  /* -------------------------------------------- per frame */
  /** Advance and cull. Call once per frame before rendering. */
  update(dt = 1 / 60) {
    const o = this.options, u = this.uniforms, cam = this.camera;
    this._time += dt; u.uTime.value = this._time;
    cam.updateMatrixWorld(); const cp = cam.position;
    // endless terrain: move the height window with the camera
    if (this.infinite && Math.hypot(cp.x - this._wx, cp.z - this._wz) > this.size * .2) { this._sampleFn(cp.x, cp.z); this.hTex.needsUpdate = true; this._chunkCache.clear(); this._syncTerrainUniforms(); this._emit('terrain', this); }
    u.uCull.value = o.horizonCulling ? 1 : 0; u.uRed.value = o.showCulled ? 1 : 0; u.uFrustum.value = o.frustumCulling ? 1 : 0;
    u.uBladeH.value = o.height; u.uWidth.value = o.width; u.uStiff.value = o.stiffness; u.uRad.value = o.maxDistance;
    u.uWind.value = o.wind.strength; u.uWindScale.value = o.wind.scale; u.uWindSpeed.value = o.wind.speed;
    u.uWindDir.value.set(Math.cos(o.wind.direction * Math.PI / 180), Math.sin(o.wind.direction * Math.PI / 180));
    u.uCam.value.copy(cp);
    // trails + influences
    if (o.trails) for (const t of this._trailSources) { const p = t.object.position; if (t.last && Math.hypot(p.x - t.last.x, p.z - t.last.z) < .001) continue; t.last = p.clone();
      for (const [lx, lz] of t.offsets) { const w = t.object.localToWorld(new THREE.Vector3(lx, 0, lz)); this.stampTrail(w.x, w.z, t.radius); } }
    this._trailTimer += dt; if (this._trailTimer > .25) { this._trailTimer = 0; this._decayTrails(); }
    const inf = u.uInf.value; inf.forEach(v => v.w = 0);
    if (o.interaction) {
      const list = this._influences.map(h => { const t = typeof h.target === 'function' ? h.target() : h.target; if (!t) return null;
        const p = t.isVector3 ? t : t.position || t; const r = t.radius ?? h.radius; return { x: p.x, z: p.z, r, d: Math.hypot(p.x - cp.x, p.z - cp.z) }; }).filter(Boolean).sort((a, b) => a.d - b.d);
      list.slice(0, 8).forEach((p, i) => inf[i].set(p.x, 0, p.z, p.r));
    }
    if (this._liveG?._live) this._liveG.needsUpdate = true; if (this._liveC?._live) this._liveC.needsUpdate = true;
    // horizon + frustum
    const t0 = performance.now(); if (o.horizonCulling) this._computeHorizon(cp.x, cp.y, cp.z); this.stats.horizonMs = performance.now() - t0;
    this._pv.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); u.uVP.value.copy(this._pv); this._fr.setFromProjectionMatrix(this._pv);
    this._wideCam ||= cam.clone(); const wc = this._wideCam; wc.copy(cam, false);
    if (wc.isPerspectiveCamera) wc.fov = 2 * THREE.MathUtils.radToDeg(Math.atan(Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) * 1.25));
    wc.updateProjectionMatrix(); wc.updateMatrixWorld(); this._frWide.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(wc.projectionMatrix, wc.matrixWorldInverse));
    this._updateChunks();
    this._cullObjects();
    this._emit('stats', this.stats);
  }
  _updateChunks() {
    const o = this.options, st = this.stats, cs = o.chunkSize, R = o.maxDistance, cp = this.camera.position, bill = o.type === 'billboard';
    const base = o.density * cs * cs / (bill ? 4 : 1), maxBlade = o.height * 1.6 * 2, lodF = d => d < 25 ? 1 : Math.max(.08, Math.pow(25 / d, 1.3));
    const G = Math.ceil(R / cs) + 1, ci0 = Math.floor(cp.x / cs), cj0 = Math.floor(cp.z / cs), box = this._box ||= new THREE.Box3(), v = this._v4 ||= new THREE.Vector4();
    const inView = (x, y, z) => { v.set(x, y, z, 1).applyMatrix4(this._pv); return v.w > 0 && Math.abs(v.x) <= v.w && Math.abs(v.y) <= v.w; };
    const gx1 = this.ox + this.size, gz1 = this.oz + this.size;
    let used = 0; st.inRange = st.drawn = st.hiddenByHills = st.outsideView = st.chunksDrawn = st.chunksHidden = 0;
    for (let dj = -G; dj <= G; dj++) for (let di = -G; di <= G; di++) {
      const ci = ci0 + di, cj = cj0 + dj, x0 = ci * cs, z0 = cj * cs;
      if (x0 + cs * .5 < this.ox || x0 + cs * .5 > gx1 || z0 + cs * .5 < this.oz || z0 + cs * .5 > gz1) continue;
      const nx = Math.max(x0, Math.min(cp.x, x0 + cs)), nz = Math.max(z0, Math.min(cp.z, z0 + cs)), dmin = Math.hypot(nx - cp.x, nz - cp.z); if (dmin > R) continue;
      const [lo, hi, cov] = this._chunkRange(ci, cj); if (!cov) continue;   // no terrain under this chunk
      const dc = Math.max(Math.hypot(x0 + cs / 2 - cp.x, z0 + cs / 2 - cp.z), 1), n = Math.max(4, Math.round(base * lodF(dc) * Math.min(1, (R - dc) / (R * .14) + .5)));
      st.inRange += n; const hiY = hi + maxBlade;
      box.min.set(x0, lo, z0); box.max.set(x0 + cs, hiY, z0 + cs);
      if (o.frustumCulling && !this._frWide.intersectsBox(box)) { st.outsideView += n; continue; }
      if (o.horizonCulling && !o.showCulled && this._chunkHidden(x0, z0, hiY)) { st.hiddenByHills += n; st.chunksHidden++; continue; }
      const m = this._poolMesh(used++), ud = m.userData;
      if (bill) { m.geometry = ud.gl; m.material = ud.ml; } else { m.geometry = ud.geos.find(([d]) => dmin < d)[1]; m.material = ud.mb; }
      m.visible = true; m.geometry.instanceCount = Math.ceil(base * lodF(Math.max(dmin, 1)));
      m.material.uniforms.uChunk.value.set(x0, z0); m.material.uniforms.uBaseN.value = base; st.chunksDrawn++;
      let hid = 0, out = 0;
      for (let q = 0; q < 16; q++) { const px = x0 + ((.5 + q * .7548776662) % 1) * cs, pz = z0 + ((.5 + q * .5698402910) % 1) * cs, py = this.heightAt(px, pz);
        if (o.frustumCulling && !inView(px, py, pz) && !inView(px, py + o.height, pz)) { out++; continue; }
        if (o.horizonCulling && this._below(px, pz, py + o.height * .8, Math.hypot(px - cp.x, pz - cp.z))) hid++; }
      st.outsideView += n * out / 16; st.hiddenByHills += n * hid / 16; st.drawn += n * (16 - out - hid) / 16;
    }
    for (let i = used; i < this._pool.length; i++) if (this._pool[i].visible) this._pool[i].visible = false;
  }
  _chunkHidden(x0, z0, hiY) {
    const cs = this.options.chunkSize, c = this.camera.position, AZ = this.options.azimuths;
    const nx = Math.max(x0, Math.min(c.x, x0 + cs)), nz = Math.max(z0, Math.min(c.z, z0 + cs)), dmin = Math.hypot(nx - c.x, nz - c.z); if (dmin < 10) return false;
    let dmax = 0, uc = Math.atan2(z0 + cs / 2 - c.z, x0 + cs / 2 - c.x) / (Math.PI * 2), lo = 0, hi = 0;
    for (const [px, pz] of [[x0, z0], [x0 + cs, z0], [x0, z0 + cs], [x0 + cs, z0 + cs]]) { dmax = Math.max(dmax, Math.hypot(px - c.x, pz - c.z)); let du = Math.atan2(pz - c.z, px - c.x) / (Math.PI * 2) - uc; du -= Math.round(du); lo = Math.min(lo, du); hi = Math.max(hi, du); }
    const sTip = Math.max((hiY - c.y) / dmin, (hiY - c.y) / dmax), k = this._ringOf(dmin * .97 - 1);
    for (let a = Math.floor((uc + lo) * AZ); a <= Math.floor((uc + hi) * AZ); a++) if (sTip >= this.horizon[k * AZ + ((a % AZ) + AZ) % AZ] - .002) return false;
    return true;
  }

  /** Current settings as plain JSON (for saving or sharing a look). */
  toJSON() { const o = this.options; return { preset: this._presetName, type: o.type, quality: o.quality, density: o.density, height: o.height, width: o.width, stiffness: o.stiffness, maxDistance: o.maxDistance,
    wind: { ...o.wind }, horizonCulling: o.horizonCulling, frustumCulling: o.frustumCulling, interaction: o.interaction, trails: o.trails, trailRecovery: o.trailRecovery }; }

  dispose() {
    this.scene.remove(this.object);
    for (const m of this._pool) { m.userData.geos.forEach(([, g]) => g.dispose()); m.userData.gl.dispose(); m.userData.mb.dispose(); m.userData.ml.dispose(); }
    [this.hTex, this.hzTex, this.gTex, this.cTex, this.uniforms.uClump.value].forEach(t => t?.dispose());
    for (const h of this._cullables) h.object.visible = true; this._events = {};
  }
}
export default HorizonGrass;
