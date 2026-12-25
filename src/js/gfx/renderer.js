// N64-style renderer: the WebGL canvas backing store is a low resolution (240 lines in Authentic mode) and CSS
// stretches it to the window with the browser's bilinear filter, which gives the soft analogue-video look for
// free. Colours stay in gamma space (no colour management, no tone mapping).
import { initMaterials, setFog, setSun, setTime, setLightTint, SUN } from './n64mat.js';
import { setHemi, shadowUniforms } from './brickmat.js';
import { shadowSoft } from './shadows.js';
import { SSAO } from './ssao.js';
import { OWNERS, tagOwner, disposeOnce } from './dispose.js';

export const RES_MODES = { authentic: 240, crisp: 480, native: 0 };

export class Renderer {
  constructor(canvas, opts = {}) {
    const THREE = window.THREE;
    this.THREE = THREE;
    THREE.ColorManagement.enabled = false;
    this.canvas = canvas;
    this.aa = opts.antialias ?? true;
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: this.aa, powerPreference: 'high-performance', preserveDrawingBuffer: !!window.__TEST__, alpha: false });
    this.gl.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.gl.toneMapping = THREE.NoToneMapping;
    this.gl.setPixelRatio(1);
    this.gl.autoClear = true;
    // a frame's counts include the shadow pass
    this.gl.info.autoReset = false;
    this.shadow = null; this.shadowFocus = null;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(62, 4 / 3, 0.3, 520);
    initMaterials();
    this.mode = opts.mode || 'native';
    this.dprCap = opts.dprCap || 2;
    this.sceneScale = opts.sceneScale || 1;
    this.sunDir = new THREE.Vector3(0.4, 0.8, 0.3).normalize();
    this.size = { w: 0, h: 0 };
    this.sceneSize = { w: 0, h: 0 };
    this.lastDpr = window.devicePixelRatio || 1;
    this.info = { draws: 0, tris: 0, passes: 0, blit: false };
    this.lowRT = null;
    this.lowBlit = null;
    this._readCapabilities();
    // ambient occlusion (High): requires WebGL2; uses actual context MSAA samples when available (native mode only)
    this.ssao = opts.ao && this.isWebGL2 ? new SSAO(THREE, { samples: this.hasMSAA ? Math.min(4, this.samples) : 0, strength: 0.85 }) : null;
    this._clearColor = null;
    this._env = null;
  }
  _readCapabilities() {
    const raw = this.gl.getContext ? this.gl.getContext() : null;
    const attrs = raw && raw.getContextAttributes ? raw.getContextAttributes() : null;
    const samples = raw && raw.getParameter ? (raw.getParameter(raw.SAMPLES) || 0) : 0;
    this.isWebGL2 = !!(this.gl.capabilities && this.gl.capabilities.isWebGL2);
    this.samples = samples;
    this.hasMSAA = !!(this.aa && attrs && attrs.antialias && samples > 1);
  }
  setMode(mode) { this.mode = RES_MODES[mode] != null ? mode : 'native'; this.resize(true); }
  onContextRestored() {
    if (this.gl.resetState) this.gl.resetState();
    this._readCapabilities();
    if (this._clearColor) this.gl.setClearColor(this._clearColor, 1);
    if (this.lowRT) { disposeOnce(this.lowRT, [OWNERS.SESSION]); this.lowRT = null; }
    if (this.ssao) { this.ssao.w = 0; this.ssao.h = 0; }
    if (this.shadow && this.shadow.rebuild) this.shadow.rebuild();
    if (this._env) this.setEnv(this._env);
    this.resize(true);
  }
  _ensureLowBlit() {
    if (this.lowBlit) return this.lowBlit;
    const THREE = this.THREE;
    const geo = tagOwner(new THREE.BufferGeometry(), OWNERS.SESSION);
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    const mat = tagOwner(new THREE.ShaderMaterial({
      uniforms: { tScene: { value: null } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: 'uniform sampler2D tScene; varying vec2 vUv; void main(){ gl_FragColor = texture2D(tScene, vUv); }',
      depthTest: false, depthWrite: false,
    }), OWNERS.SESSION);
    const scene = new THREE.Scene(), cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const mesh = new THREE.Mesh(geo, mat); mesh.frustumCulled = false;
    scene.add(mesh);
    return (this.lowBlit = { scene, cam, geo, mat, mesh });
  }
  resize(force = false) {
    const cw = this.canvas.clientWidth || window.innerWidth, ch = this.canvas.clientHeight || window.innerHeight;
    const winDpr = window.devicePixelRatio || 1;
    const short = RES_MODES[this.mode];
    let w, h;
    if (!short) { const dpr = Math.min(this.dprCap, winDpr); w = Math.max(1, Math.round(cw * dpr)); h = Math.max(1, Math.round(ch * dpr)); }
    else if (cw >= ch) { h = short; w = Math.round((short * cw) / ch); }
    else { w = short; h = Math.round((short * ch) / cw); }
    const scaled = !short && !this.ssao && this.sceneScale > 0 && this.sceneScale < 0.999;
    const sw = scaled ? Math.max(1, Math.min(Math.ceil(cw * this.sceneScale), Math.round(w * this.sceneScale))) : w;
    const sh = scaled ? Math.max(1, Math.min(Math.ceil(ch * this.sceneScale), Math.round(h * this.sceneScale))) : h;
    this.lastDpr = winDpr;
    if (!force && w === this.size.w && h === this.size.h && sw === this.sceneSize.w && sh === this.sceneSize.h) return false;
    this.size = { w, h };
    this.sceneSize = { w: sw, h: sh };
    this.gl.setSize(w, h, false);
    if (this.ssao) this.ssao.setSize(w, h);
    if (scaled) {
      if (!this.lowRT) {
        const THREE = this.THREE;
        this.lowRT = tagOwner(new THREE.WebGLRenderTarget(sw, sh, {
          minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
          format: THREE.RGBAFormat, type: THREE.UnsignedByteType,
          depthBuffer: true, stencilBuffer: false, generateMipmaps: false,
        }), OWNERS.SESSION);
      } else {
        this.lowRT.setSize(sw, sh);
      }
    } else if (this.lowRT) {
      disposeOnce(this.lowRT, [OWNERS.SESSION]); this.lowRT = null;
    }
    this.camera.aspect = w / h;
    // portrait phones get a wider vertical field of view so the road still fits
    this.baseFov = cw >= ch ? 62 : 78;
    this.camera.fov = this.baseFov;
    this.camera.updateProjectionMatrix();
    return true;
  }
  setEnv(env = {}) {
    const THREE = this.THREE, e = env || {};
    const fogC = e.fogColor || '#C9DFE8';
    const fog = e.fog ? [e.fog[0], e.fog[1]] : [90, 330];
    const sun = e.sun ? [e.sun[0], e.sun[1], e.sun[2]] : [...SUN.dir];
    const amb = e.amb ?? SUN.amb, diff = e.diff ?? SUN.diff;
    const sky = e.sky ? [e.sky[0], e.sky[1]] : ['#7FB6E0', '#D9ECF5'];
    const ground = e.time === 'dusk' ? '#4A4556' : e.time === 'sunset' ? '#8C7652' : '#7E866A';
    const lightTint = e.lightTint ? [...e.lightTint] : (e.time === 'dusk' ? [1.0, 0.8, 0.86] : e.time === 'sunset' ? [1.0, 0.86, 0.78] : [1, 1, 1]);
    this._env = { fogColor: fogC, fog, sun, amb, diff, sky, time: e.time || 'day', lightTint };
    setFog(fogC, fog[0], fog[1]);
    setSun(sun, amb, diff);
    this.sunDir.fromArray(sun).normalize();
    this.shadowSoft = shadowSoft(this.sunDir.y);
    shadowUniforms().uShadowSoft.value = this.shadowSoft;
    // ambient and reflections: the sky above (between its zenith and horizon colours), the baseplate below (a muted
    // green: a saturated one tinted shaded buff walls olive)
    const c = new THREE.Color(sky[0]).lerp(new THREE.Color(sky[1]), 0.55);
    setHemi('#' + c.getHexString(), ground, sky[1]);
    setLightTint(lightTint);
    this._clearColor = new THREE.Color(fogC);
    this.gl.setClearColor(this._clearColor, 1);
    this.camera.far = fog[1] + 60;
    this.camera.updateProjectionMatrix();
  }
  render(time) {
    if ((window.devicePixelRatio || 1) !== this.lastDpr) this.resize();
    setTime(time);
    this.gl.info.reset();
    let passes = 0, blitUsed = false;
    if (this.shadow && this.shadowFocus && this.shadow.on !== false) {
      this.shadow.render(this.gl, this.scene, this.shadowFocus, this.sunDir);
      passes++;
    }
    if (this.ssao && !RES_MODES[this.mode]) {
      this.ssao.render(this.gl, this.scene, this.camera);
      passes += 3;
    } else if (this.lowRT && !RES_MODES[this.mode]) {
      const blit = this._ensureLowBlit();
      this.gl.setRenderTarget(this.lowRT);
      this.gl.render(this.scene, this.camera);
      this.gl.setRenderTarget(null);
      blit.mat.uniforms.tScene.value = this.lowRT.texture;
      this.gl.render(blit.scene, blit.cam);
      passes += 2; blitUsed = true;
    } else {
      this.gl.render(this.scene, this.camera);
      passes += 1;
    }
    const r = this.gl.info.render;
    this.info.draws = r.calls; this.info.tris = r.triangles; this.info.passes = passes; this.info.blit = blitUsed;
  }
  dispose() {
    if (this.lowRT) { disposeOnce(this.lowRT, [OWNERS.SESSION]); this.lowRT = null; }
    if (this.lowBlit) {
      disposeOnce(this.lowBlit.geo, [OWNERS.SESSION]);
      disposeOnce(this.lowBlit.mat, [OWNERS.SESSION]);
      this.lowBlit = null;
    }
    if (this.ssao) { this.ssao.dispose(); this.ssao = null; }
    if (this.shadow) { this.shadow.dispose(); this.shadow = null; }
  }
}
