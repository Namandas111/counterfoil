import { WebGLRenderer, Scene, Color, Fog, PerspectiveCamera, Group, Mesh, Shape, ExtrudeGeometry, EdgesGeometry, LineSegments, LineBasicMaterial, MeshStandardMaterial, ShaderMaterial, AdditiveBlending, DoubleSide, CanvasTexture, RepeatWrapping, SRGBColorSpace, HemisphereLight, DirectionalLight, PointLight, PCFSoftShadowMap, PlaneGeometry, BufferGeometry, Float32BufferAttribute, Points, Plane, Vector2, Vector3, WebGLRenderTarget, HalfFloatType, ACESFilmicToneMapping } from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
// [position along the stick, notch width, notch depth]; real tallies used wider cuts for larger sums
const REAL = [[-4.1, .62, .42], [-3.2, .62, .42], [-1.9, .36, .34], [-1.35, .36, .34], [-.8, .36, .34], [.5, .2, .24], [.85, .2, .24], [1.2, .2, .24], [1.55, .2, .24], [3.1, .36, .34]];
const FAKE = [[-4.3, .36, .34], [-2.7, .62, .42], [-1.6, .2, .24], [-.2, .36, .34], [.3, .36, .34], [1.9, .62, .42], [2.9, .2, .24], [3.5, .2, .24]];
let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
function shape(cuts, butt) {
  const s = new Shape(); s.moveTo(-5.4, -.5); s.lineTo(-5.4, .5);
  for (const [x, w, d] of cuts) { s.lineTo(x - w / 2, .5 + rnd() * .03); s.lineTo(x - w * .06, .5 - d); s.lineTo(x + w * .06, .5 - d); s.lineTo(x + w / 2, .5 + rnd() * .03); }
  s.lineTo(butt, .47); s.lineTo(butt + .07, 0); s.lineTo(butt, -.5);
  for (let x = butt - .5; x > -5.3; x -= .45) s.lineTo(x, -.5 - rnd() * .06);
  return new ExtrudeGeometry(s, { depth: .42, bevelEnabled: true, bevelSize: .025, bevelThickness: .025, bevelSegments: 2 });
}
function grain(base, dark) {
  const c = document.createElement('canvas'); c.width = 2048; c.height = 512; const x = c.getContext('2d'); x.fillStyle = base; x.fillRect(0, 0, 2048, 512);
  for (let i = 0; i < 420; i++) { const y = rnd() * 512, a = rnd() * 9; x.strokeStyle = dark; x.globalAlpha = .04 + rnd() * .16; x.lineWidth = .6 + rnd() * 2.6; x.beginPath(); for (let k = 0; k <= 2048; k += 32) x.lineTo(k, y + Math.sin(k / 2048 * Math.PI * 2 + i) * a); x.stroke(); }
  const t = new CanvasTexture(c); t.wrapS = t.wrapT = RepeatWrapping; t.repeat.set(.1, .5); t.colorSpace = SRGBColorSpace; t.anisotropy = 16; return t;
}
const glow = (vertexShader, fragmentShader, uniforms) => new ShaderMaterial({ vertexShader, fragmentShader, uniforms, transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide });
const time = { value: 0 };
// light-built copy of a stick: rim light, scan lines, flicker, and a bright seam where it turns to wood
const holo = (color, glitch) => glow(`uniform float t,glitch;varying vec3 n,v,p;void main(){p=position;vec3 q=position;float k=step(.965,fract(sin(floor(t*9.)*12.9+floor(q.y*7.))*43758.5));q.x+=k*glitch*.5;q.z+=k*glitch*.2;vec4 m=modelViewMatrix*vec4(q,1.);n=normalize(normalMatrix*normal);v=normalize(-m.xyz);gl_Position=projectionMatrix*m;}`,
  `uniform float t,solid,a;uniform vec3 c;varying vec3 n,v,p;void main(){float s=mix(-5.6,5.6,solid);if(p.x<s)discard;float rim=pow(max(0.,1.-abs(dot(n,v))),1.7);float line=.55+.45*sin(p.y*95.-t*5.);float band=smoothstep(.94,1.,sin(p.x*.55-t*1.5));float seam=smoothstep(.34,0.,p.x-s)*step(.001,solid)*step(solid,.999);float f=.9+.1*sin(t*31.)*sin(t*17.);vec3 k=mix(c,vec3(.75,1.,.95),rim*.5);gl_FragColor=vec4(k*(.13+rim*1.15+band*.5)*line*f+c*seam*2.6,a);}`,
  { t: time, solid: { value: 0 }, a: { value: 1 }, glitch: { value: glitch }, c: { value: new Color(color) } });
function wordPlane(text) {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 256; const x = c.getContext('2d'); x.font = '800 168px S, system-ui, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = '#fff'; x.fillText(text, 512, 128);
  const t = new CanvasTexture(c); t.anisotropy = 16;
  return new Mesh(new PlaneGeometry(3, .75), glow('varying vec2 u;void main(){u=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', 'uniform sampler2D m;uniform float t,a;varying vec2 u;void main(){float s=step(.985,fract(sin(floor(t*7.)+floor(u.y*14.))*437.5))*.04;float r=texture2D(m,u+vec2(s+.004,0.)).a,g=texture2D(m,u+vec2(s,0.)).a,b=texture2D(m,u+vec2(s-.004,0.)).a;float l=.72+.28*sin(u.y*160.-t*6.);gl_FragColor=vec4(vec3(r*.5,g*1.15,b*.95)*l*a,1.);}', { m: { value: t }, t: time, a: { value: 0 } }));
}
// one row per scroll beat
const KEYS = [
  { gap: .95, rx: .5, ry: -.62, rz: .2, x: 3.1, y: 1.4, z: 11.8, f: 14, up: 0, solid: 0, w: 0, beam: .12 },
  { gap: 2.9, rx: .95, ry: .3, rz: -.12, x: -1.6, y: .3, z: 12.5, f: 14, up: 0, solid: 0, w: 0, beam: .55 },
  { gap: 0, rx: .5, ry: -.25, rz: .05, x: 1, y: -.1, z: 11.4, f: 14, up: 0, solid: 1, w: 1, beam: 0 },
  { gap: 0, rx: .5, ry: .3, rz: .08, x: -2, y: 1.1, z: 12, f: .6, up: 5.2, solid: 1, w: 0, beam: 0 },
  { gap: 0, rx: .75, ry: -.95, rz: .1, x: 1.4, y: .1, z: 6.4, f: 14, up: 0, solid: 1, w: 0, beam: 1 }];
export async function start(stage, story, calm) {
  const small = Math.min(innerWidth, innerHeight) < 600, BG = '#06231b';
  const r = new WebGLRenderer({ antialias: small, powerPreference: 'high-performance' }); let dpr = Math.min(devicePixelRatio, small ? 1.75 : 2); r.setPixelRatio(dpr);
  r.shadowMap.enabled = true; r.shadowMap.type = PCFSoftShadowMap; r.localClippingEnabled = true; r.toneMapping = ACESFilmicToneMapping; r.toneMappingExposure = 1.15; stage.append(r.domElement);
  try { await document.fonts.load('800 168px S'); } catch { }
  const scene = new Scene(), cam = new PerspectiveCamera(36, 1, .1, 60), g = new Group(); scene.background = new Color(BG); scene.fog = new Fog(BG, 13, 30); scene.add(g);
  const wood = new MeshStandardMaterial({ map: grain('#d9a45c', '#6d3f12'), roughness: .62 }), cut = new MeshStandardMaterial({ map: grain('#8a5a2b', '#3b210b'), roughness: .9 }), clip = new Plane(new Vector3(-1, 0, 0), 0), local = new Plane();
  const woodB = wood.clone(), cutB = cut.clone(); woodB.clippingPlanes = cutB.clippingPlanes = [clip]; woodB.side = DoubleSide;
  const gf = shape(REAL, 5.4), gb = shape(REAL, 4.3), gk = shape(FAKE, 5.4), front = new Mesh(gf, [wood, cut]), back = new Group(), solidB = new Mesh(gb, [woodB, cutB]), hm = holo('#3dffc0', .25), km = holo('#ff3b46', 1), fake = new Group();
  for (const m of [front, solidB]) m.castShadow = m.receiveShadow = true;
  const edge = (geo, color) => new LineSegments(new EdgesGeometry(geo, 35), new LineBasicMaterial({ color, transparent: true, opacity: .5, blending: AdditiveBlending, depthWrite: false })), eb = edge(gb, '#7dffd8'), ek = edge(gk, '#ff7078');
  back.add(solidB, new Mesh(gb, hm), eb); fake.add(new Mesh(gk, km), ek); g.add(front, back, fake);
  const beamM = glow('varying vec2 u;void main(){u=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', 'uniform float t,a;varying vec2 u;void main(){float x=max(0.,1.-abs(u.x-.5)*2.);gl_FragColor=vec4(vec3(.3,1.,.75)*pow(x,1.6)*pow(max(0.,1.-u.y),1.5)*(.8+.2*sin(u.y*60.-t*8.))*a*1.5,1.);}', { t: time, a: { value: 0 } }), beams = new Group();
  for (const [x, w, d] of REAL) { const b = new Mesh(new PlaneGeometry(w * .8, 2.6), beamM); b.position.set(x, .5 - d + 1.3, 0); beams.add(b); } g.add(beams);
  const said = ['copper', 'lantern', 'maple'].map((w, i) => { const m = wordPlane(w); scene.add(m); m.userData.i = i; return m; });
  // the Exchequer's chequered cloth, drawn in light
  const floor = new Mesh(new PlaneGeometry(60, 40), glow('varying vec2 p;void main(){p=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', 'uniform float t;varying vec2 p;void main(){vec2 q=abs(fract(p/1.6)-.5),w=fwidth(p/1.6);float l=max(smoothstep(.5-w.x*1.4,.5,q.x),smoothstep(.5-w.y*1.4,.5,q.y));float d=length(p);float ring=smoothstep(.9,0.,abs(d-mod(t*2.6,26.)))*.7;vec2 c=floor(p/1.6);float tile=mod(c.x+c.y,2.)*.018;gl_FragColor=vec4(vec3(.2,.95,.7)*(l*(.09+ring*.7)+tile+ring*.03)*smoothstep(15.,2.,d),1.);}', { t: time })); floor.position.z = -3.2; scene.add(floor);
  const N = small ? 160 : 420, pos = [], rate = []; for (let i = 0; i < N; i++) { pos.push((rnd() - .5) * 22, (rnd() - .5) * 14, -3 + rnd() * 7); rate.push(rnd()); }
  const dust = new BufferGeometry(); dust.setAttribute('position', new Float32BufferAttribute(pos, 3)); dust.setAttribute('k', new Float32BufferAttribute(rate, 1));
  scene.add(new Points(dust, glow('attribute float k;uniform float t;varying float o;void main(){vec3 p=position;p.y=mod(p.y+7.+t*(.15+k*.5),14.)-7.;p.x+=sin(t*.6+k*40.)*.25;o=.25+.75*fract(k*7.)*(.6+.4*sin(t*3.+k*50.));vec4 m=modelViewMatrix*vec4(p,1.);gl_PointSize=(1.5+k*4.)*22./-m.z;gl_Position=projectionMatrix*m;}', 'varying float o;void main(){float d=length(gl_PointCoord-.5);gl_FragColor=vec4(vec3(.4,1.,.78)*smoothstep(.5,0.,d)*o*.55,1.);}', { t: time })));
  scene.add(new HemisphereLight('#d8fff0', '#0b3429', .9)); const sun = new DirectionalLight('#fff0d6', 3.6); sun.position.set(-4, 9, 8); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -9, right: 9, top: 7, bottom: -7 }); sun.shadow.radius = 5; scene.add(sun);
  const spill = new PointLight('#3dffc0', 30, 14); g.add(spill);
  const bloom = new UnrealBloomPass(new Vector2(1, 1), .42, .7, .72), comp = small ? null : new EffectComposer(r, new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: 4 }));
  if (comp) { comp.addPass(new RenderPass(scene, cam)); comp.addPass(bloom); comp.addPass(new OutputPass()); }
  const now = { ...KEYS[0] }; let mx = 0, my = 0, sx = 0, sy = 0, on = true, raf = 0, last = 0, slow = 0, seen = 0;
  const size = () => { const w = stage.clientWidth, t = stage.clientHeight; r.setPixelRatio(dpr); r.setSize(w, t, false); comp?.setPixelRatio(dpr); comp?.setSize(w, t); cam.aspect = w / t; cam.updateProjectionMatrix(); kick(); };
  const goal = () => { const n = KEYS.length - 1, p = Math.min(n, Math.max(0, -story.getBoundingClientRect().top / (story.offsetHeight - innerHeight) * n)), i = Math.min(n - 1, Math.floor(p)); let t = p - i; t = t * t * (3 - 2 * t); if (calm) t = Math.round(t); return Object.fromEntries(Object.keys(now).map(k => [k, KEYS[i][k] + (KEYS[i + 1][k] - KEYS[i][k]) * t])); };
  const frame = ts => {
    raf = 0; const gapMs = ts - last, to = goal(), dt = Math.min(.05, gapMs / 1000 || .016), e = calm ? 1 : 1 - Math.exp(-dt * 6); last = ts; let move = 0;
    // sharpest picture the machine can hold: step the resolution down if frames run late
    if (gapMs < 250 && ++seen > 30) { slow = slow * .95 + gapMs * .05; if (slow > 30 && dpr > .8) { dpr = Math.max(.75, dpr * .8); seen = slow = 0; size(); } }
    for (const k in now) { const d = (to[k] - now[k]) * e; now[k] += d; move += Math.abs(d); }
    sx += (mx - sx) * e; sy += (my - sy) * e; time.value = calm ? 1 : ts / 1000;
    const T = time.value, tall = cam.aspect < 1, s = tall ? .5 : Math.min(1, cam.aspect / 1.5), bob = calm ? 0 : Math.sin(T * 1.1) * .08 * (1 - now.solid);
    front.position.set(0, now.up, now.gap / 2); back.position.set(0, bob, -.47 - now.gap / 2); fake.visible = now.f < 12; fake.position.set(now.f * .25 + (calm ? 0 : Math.sin(T * 23) * .02), now.f * .12, .12 + now.f * 1.1); fake.rotation.z = -.06;
    hm.uniforms.solid.value = now.solid; hm.uniforms.a.value = 1; eb.material.opacity = .5 * (1 - now.solid); eb.visible = now.solid < .98; solidB.visible = now.solid > .01; beamM.uniforms.a.value = now.beam; beams.visible = now.beam > .01; beams.position.z = -.25;
    spill.position.set(-5.6 + 11.2 * now.solid, .6, -.6 - now.gap / 2); spill.intensity = 26 * (1 - now.solid) + 14 * now.beam;
    g.rotation.set(now.rx + sy * .1 + (calm ? 0 : Math.sin(T * .4) * .03), now.ry + sx * .18, now.rz); g.position.set(tall ? now.x * .12 : now.x, tall ? 1.7 : now.y, 0); g.scale.setScalar(s); g.updateMatrixWorld(true);
    local.set(new Vector3(-1, 0, 0), -5.6 + 11.2 * now.solid); clip.copy(local).applyMatrix4(back.matrixWorld);
    for (const m of said) { const i = m.userData.i, a = now.w * Math.min(1, Math.max(0, now.w * 3 - i * .7)); m.visible = a > .01; m.material.uniforms.a.value = a; m.scale.setScalar(tall ? .55 : .9); m.position.set(tall ? (i - 1) * .25 : 1 + (i - 1) * 2.9, (tall ? 3.15 - i * .42 : 2.15 + (i % 2) * .35) + (calm ? 0 : Math.sin(T * 1.3 + i * 2) * .08), 1.2); m.rotation.y = sx * .35 + (calm ? 0 : Math.sin(T * .7 + i) * .14); }
    cam.position.set(sx * .35, -sy * .2, now.z); cam.lookAt(0, 0, 0);
    comp ? comp.render(dt) : r.render(scene, cam); if (on && !document.hidden && (!calm || move > .001)) kick();
  };
  function kick() { if (!raf) raf = requestAnimationFrame(frame); }
  new ResizeObserver(size).observe(stage); new IntersectionObserver(e => { on = e[0].isIntersecting; if (on) { last = performance.now(); kick(); } }).observe(story);
  addEventListener('scroll', () => on && kick(), { passive: true }); document.addEventListener('visibilitychange', () => on && kick());
  if (!calm) addEventListener('pointermove', e => { mx = e.clientX / innerWidth * 2 - 1; my = e.clientY / innerHeight * 2 - 1; }, { passive: true });
  size();
}
