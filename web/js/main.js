// Warren County Drive & Fly: app shell (renderer, sky, cameras, HUD, minimap, tours, test/recording API).
import * as THREE from 'three';
import { Terrain } from './terrain.js';
import { VectorLayer, BuildingLayer, TreeLayer } from './features.js';
import { Forest } from './trees/forest.js';
import { FurnLayer, WireLayer, TallLayer, setObjectsNight } from './objects.js';
import { SPEED_SOURCE, SIGNAL_CYCLE_S } from './objmath.js';
import { Route } from './routes.js';
import './events/merry-market.js';   // Merry Market + Christmas Parade, first Saturday of December (registers itself)
import { RedKettles } from './events/red-kettles.js';
import { Roads } from './roads.js';
import { BridgeLayer } from './bridges.js';
import { drawSixPack } from './sixpack.js';
import { Car, Plane, Train, Canoe } from './vehicles.js';
import { RailNet, RailLayer } from './rail/railnet.js';
import { NetTrain } from './rail/train.js';
import { Steamboat, MODEL_CREDIT as STEAMBOAT_CREDIT } from './boats/steamboat.js';
import { drawSteamGauges } from './boats/steamboat-gauges.js';
import { Santa } from './santa.js';
import './events/burns-night.js';   // Burns Night at the Virginia Beer Museum, a Saturday near Jan 25 (registers itself)
import { THE_STAR } from './landmarks/the-star.js';
import { campingForHungerTour, campingForHungerMenu } from './events/camping-for-hunger-tour.js';
import { Weather } from './weather.js';
import { Headlights } from './headlights.js';
import { Input } from './input.js';
import { ControlsBridge } from './controls-bridge.js';
import './events/holiday-sounds.js';   // faint synthesized radio at the Camping for Hunger bus, hand bells at the red kettles
import { makeTours } from './tours.js';
import { SimDate } from './simdate.js';
import { LonePineDay, lonePineTour } from './events/lone-pine-day.js';
import { RecurringEvents } from './events/recurring.js';
import { fromEnu, fmtDist, fmtLatLng, latlngToTile, tileBox, enu } from './geo.js';
import { RetroSigns } from './retro.js';
import { SILK_MILL_WATER_TOWER } from './landmarks/silk-mill-water-tower.js';
import { InstrumentPanel } from './panel/controller.js';
import { MultiPanelLink } from './multipanel/controller.js';
import { GasCanopies } from './gas.js';
import './events/oktoberfest.js';   // Oktoberfest at the Virginia Beer Museum, last Saturday of September (registers itself)
import { Landmarks } from './landmarks.js';
import { LONE_PINE } from './landmarks/lone-pine.js';
import { CampingForHunger } from './events/camping-for-hunger.js';
import { baseUrl, isStatic, STATIC_DISABLED } from './sitemode.js';
import { AirportSurfaces } from './airport.js';   // runway, taxiways, apron, helipads (build/airport.py)
import { groundMode, mapsBase, loadGround } from './ground.js';   // material ground from a map package (material.js)

const $ = (s) => document.querySelector(s);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const BASE = baseUrl(location.href);   // works under any sub-path (GitHub Pages: /sim/)

const DEFAULTS = { detail: 'high', view: 45, exag: 1.0, tod: 14, fog: true, snap: false, labels: true, minimap: true, touch: 'auto',
  night: false, objects: true, inferredStops: false, inferredWires: false, tint: false, treeDate: '', treeSnow: false, holidayLights: true,
  trees: 'simple', invertOrbit: false, scroll: 'auto' };   // scroll: free view swipe/wheel (auto | pan | zoom); trees: 'procedural' (LOD trees: detailed near, leaf-card crowns mid, impostors far) | 'simple' (cones/blobs)
const DETAIL = {
  low: { split: 0.6, trees: 300, treeR: 900, bldR: 1200, ratio: 1.0, vecR: 2000, furnR: 700, wireR: 600, tallR: 5000 },
  medium: { split: 0.8, trees: 700, treeR: 1400, bldR: 1800, ratio: 1.25, vecR: 2500, furnR: 1000, wireR: 800, tallR: 6500 },
  high: { split: 0.9, trees: 1300, treeR: 1900, bldR: 2500, ratio: 1.5, vecR: 3000, furnR: 1200, wireR: 900, tallR: 8000 },
};

class App {
  constructor() {
    this.settings = { ...DEFAULTS, ...JSON.parse(localStorage.getItem('county-sim-settings') || '{}') };
    this.paused = false;
    this.clock = 0;          // virtual seconds
    this.frameNo = 0;
    this.dt = 1 / 60;
    this.vehicle = null;
    this.vehicles = {};
    this.mode = 'landing';
    this.camMode = 'chase';
    this.orbitYaw = 0; this.orbitPitch = 0.12; this.zoom = 1; this.lastDrag = -10;
    this.tourState = null;
    this.fps = 0; this.fpsAcc = 0; this.fpsN = 0;
    this.requestLog = [];
    this.simDate = new SimDate();   // calendar day for seasonal looks; ?date=YYYY-MM-DD; events change it
  }

  async init() {
    const [man, cred] = await Promise.all([
      fetch(BASE + 'data/manifest.json').then((r) => r.json()),
      fetch(BASE + 'data/credits.json').then((r) => r.json()),
    ]);
    // static demo (GitHub Pages, no server): no aerial textures, minimap or /api/stats (sitemode.js)
    this.static = isStatic(man, location.search);
    this.hasAerial = !!man.layers.tex && !this.static;
    if (this.static) { man.layers = { ...man.layers }; delete man.layers.tex; delete man.layers.aerial; }
    // ground: aerial photo (live server only) | material classes from a map package | height/slope shading
    this.groundMode = groundMode({ hasAerial: this.hasAerial, hasMaterials: !!mapsBase(man, location.search), search: location.search, saved: this.settings.ground });
    if (this.groundMode !== 'aerial' && man.layers.tex) { man.layers = { ...man.layers }; delete man.layers.tex; }
    this.manifest = man; this.credits = cred.credits; this.considered = cred.considered || [];
    if (!this.credits.some((c) => c.layer === STEAMBOAT_CREDIT.layer)) this.credits.push(STEAMBOAT_CREDIT);   // code credit (boats/steamboat-model.js)
    const names = ['rail', 'river-south-fork', 'river-north-fork', 'tour-car-downtown', 'airport'];
    // rail network (track graph: every track, switches, bridges); the single stitched rail route stays as a fallback
    const railP = fetch(BASE + 'data/routes/railnet.json').then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const docs = await Promise.all(names.map((n) => fetch(BASE + `data/routes/${n}.json`).then((r) => r.json())));
    this.railDoc = await railP;
    this.routes = {};
    names.forEach((n, i) => { if (n !== 'airport') this.routes[n] = new Route(docs[i]); });
    this.runway = docs[names.indexOf('airport')];

    const canvas = $('#view');
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true, logarithmicDepthBuffer: true, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.info.autoReset = true;
    // realism audit (2027-01-01): real cast shadows (PCFSoftShadowMap) instead of the cheap contact-shadow blob
    // sprite (this.blob, below) standing in for every vehicle. The shadow camera frustum is sized to the
    // near/mid field around the focus point (the sun already re-centers on the camera focus every frame just
    // below) rather than the whole county, which keeps the shadow map's resolution usable; this DOES cost real
    // frame time on a live multi-vehicle scene (one extra depth pass over every castShadow mesh in the frustum
    // every frame) -- see AUDIT.md for the measured cost and the mapSize/frustum tradeoffs if it needs trimming
    // further on lower-end GPUs.
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.contextLost = (this.contextLost || 0) + 1;
      console.warn('WebGL context lost (GPU memory?)');
      const el = document.getElementById('fatal'); el.hidden = false; el.textContent = 'The 3D view lost its GPU context (the device ran out of graphics memory). Lower Detail in Settings and reload.';
    });
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(60, 1, 0.5, 200000);
    this.scene.add(this.camera);
    this.makeSky();
    this.hemi = new THREE.HemisphereLight(0xd6e6ff, 0x6d6450, 1.35);
    this.sun = new THREE.DirectionalLight(0xfff2dc, 2.1);
    // shadow frustum: +-90 m around the focus point covers the near vehicle/building/tree field at usable texel
    // density (2048x2048 over 180 m ~= 9 cm/texel); this.sun.position/target already re-center on the camera
    // focus every frame (see the "sun follows the focus" line below), so the frustum rides along for free.
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.camera.near = 50;
    this.sun.shadow.camera.far = 11000;
    this.sun.shadow.camera.left = -90;
    this.sun.shadow.camera.right = 90;
    this.sun.shadow.camera.top = 90;
    this.sun.shadow.camera.bottom = -90;
    this.sun.shadow.bias = -0.0015;
    this.sun.shadow.normalBias = 0.03;
    this.sun.shadow.camera.updateProjectionMatrix();
    this.scene.add(this.hemi, this.sun, this.sun.target);
    this.scene.fog = new THREE.Fog(0xb9cde0, 2000, 45000);
    // snow and fog for every mode (weather.js); restores the app's own fog colours when fog turns off
    this.weather = new Weather(this.scene, { onFogOff: () => this.setTimeOfDay(this.settings.tod), isNight: () => this.night });
    this.headlights = new Headlights(this);   // car low/high beams (U), tail and brake lights

    this.terrain = new Terrain(this.scene, man, { base: BASE });
    if (this.groundMode !== 'aerial') this.ground = await loadGround(this, man, BASE);   // before the first terrain mesh
    this.vec = new VectorLayer(man, { base: BASE });
    this.bld = new BuildingLayer(man, { base: BASE });
    // procedural native trees ('flora' tiles); older tile sets fall back to the simple tree layer
    if (man.layers.flora) { this.forest = await Forest.create(man, { base: BASE }, this); this.trees = this.forest.layer; this.scene.add(this.forest.group); }
    else this.trees = new TreeLayer(man, { base: BASE });
    this.roads = new Roads(this.vec, this.terrain);
    if (man.layers.brg) {      // bridge decks (drivable): terrain height hook for vehicles, deck height for road ribbons
      this.brg = new BridgeLayer(man, { base: BASE }, this);
      this.scene.add(this.brg.group);
      this.terrain.deck = (e, n, yHint) => this.brg.deckAt(e, n, null, yHint)?.y ?? null;
      if (this.roads.groundAt) {   // road ribbons of the bridged road lie on its deck (roads crossing under are not lifted)
        const ground = this.roads.groundAt.bind(this.roads);
        this.roads.groundAt = (x, y, t, dir) => { const g = ground(x, y, t); const d = this.brg.deckAt(x, y, dir); return d && d.y > g ? d.y : g; };
      }
    }
    this.scene.add(this.vec.group, this.bld.group, this.trees.group, this.roads.group);
    // painted runway, taxiways and apron draped on the terrain (the static demo has no aerial photo to show them)
    if (man.airport) {
      AirportSurfaces.load(this, BASE + 'data/' + man.airport.url)
        .then((a) => { this.airport = a; this.scene.add(a.group); }).catch((e) => console.warn('airport surfaces:', e));
    }
    // 3D objects from the public sources (layers are optional so older tile sets still load)
    // Each layer streams PTiles at more than one zoom where it makes sense: near zooms carry full detail, far zooms a
    // thinned version; which rings are on (and how big) depends on the mode and the height above ground (objRings).
    this.objLayers = [];
    this.retro = new RetroSigns(this);   // stop/yield/speed/crossing sign faces glow in the headlights
    const zs = (k) => man.layers[k]?.zooms || [];
    if (zs('furn').includes(15)) { this.furn = new FurnLayer(man, { base: BASE, z: 15 }, this); this.objLayers.push(this.furn); }
    if (zs('furn').includes(13)) { this.furnFar = new FurnLayer(man, { base: BASE, z: 13, cap: 16, radius: 4000 }, this); this.objLayers.push(this.furnFar); }
    if (zs('wire').includes(15)) { this.wire = new WireLayer(man, { base: BASE, z: 15 }, this); this.objLayers.push(this.wire); }
    if (zs('tall').includes(13)) { this.tall = new TallLayer(man, { base: BASE, z: 13 }, this); this.objLayers.push(this.tall); }
    if (zs('tall').includes(11)) { this.tallFar = new TallLayer(man, { base: BASE, z: 11, cap: 12, radius: 30000 }, this); this.objLayers.push(this.tallFar); }
    for (const L of this.objLayers) this.scene.add(L.group);
    // gas station canopies day and night (they replace canopy-shaped building blocks); lit at night (gas.js)
    this.gas = new GasCanopies(this);
    this.scene.add(this.gas.group);
    // landmarks everyone looks for (landmarks.js): always findable, own label, the forest kept out of their clearing
    this.landmarks = new Landmarks(this, [LONE_PINE]);
    this.ctx = { terrain: this.terrain, vec: this.vec, scene: this.scene, camera: this.camera };
    if (this.railDoc) {     // ?rail=all also puts the newly detected (unverified) tracks into the drivable network
      this.railnet = new RailNet(this.railDoc, { includeReview: /[?&]rail=all/.test(location.search) });
      this.railnet.crossings = (this.railDoc.crossings || []).filter((c) => c.kind.startsWith('level'))
        .map((c) => ({ e: c.e, n: c.n, street: c.fra ? `crossing ${c.fra}` : 'crossing', whistle_ban: 'No' }));
      this.railLayer = new RailLayer(this.ctx, this.railnet);
      this.scene.add(this.railLayer.group);    // drawn in every mode (car, plane, free view), not only from the train
    }
    // blob shadow under the vehicle
    const sc = document.createElement('canvas'); sc.width = sc.height = 64;
    const g = sc.getContext('2d'); const grd = g.createRadialGradient(32, 32, 4, 32, 32, 30);
    grd.addColorStop(0, 'rgba(0,0,0,0.55)'); grd.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
    this.blob = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(sc), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -16 }));
    this.blob.rotation.x = -Math.PI / 2; this.blob.renderOrder = 2; this.scene.add(this.blob); this.blob.visible = false;
    this.redKettles = new RedKettles(this);   // holiday red kettles at the stores / town square (events/red-kettles.js)
    this.landmarks.add(THE_STAR);   // the lit holiday star (landmarks/the-star.js): Christmas-season nights, Santa mode

    this.input = new Input(canvas);
    // AvioWeave Controls: the player's keys, game controllers and USB hardware per vehicle type (avioweave.github.io/controls)
    this.input.context = () => ({ vehicle: this.vehicle, mode: this.mode, dt: this.dt || 1 / 60 });
    if (!/[?&]controls=0\b/.test(location.search)) {
      ControlsBridge.create().then((b) => { if (b) { this.input.bridge = b; window.__controls = b.controls; } });
    }
    this.input.bindStick($('#stickL'), 'l');
    this.input.bindStick($('#stickR'), 'r');
    this.landmarks.add(SILK_MILL_WATER_TOWER);   // the 1922 silk mill water tower on E 6th St (landmarks/silk-mill-water-tower.js)
    this.tours = makeTours(this);
    // Lone Pine Day (Front Royal's Earth Day): festival downtown, April date, camera tour up to the pine
    this.lonePineDay = new LonePineDay(this);
    this.tours['lone-pine'] = [lonePineTour(this)];
    this.recurring = new RecurringEvents(this);   // recurring town events (events/recurring.js + one module each), auto on their date
    this.tours['camping-for-hunger'] = [campingForHungerTour(this)];   // events/camping-for-hunger-tour.js
    this.applySettings();
    this.buildUI();
    this.panel = new InstrumentPanel(this);   // USB flight instrument panel screens, knobs and LEDs (web/js/panel)
    this.multiPanel = new MultiPanelLink(this);   // USB autopilot multi panel digits (web/js/multipanel)
    import('./goldtoilet/gold-toilet.js').then((m) => { this.goldToilet = new m.GoldToilet(this); }).catch((e) => console.warn('gold toilet', e));   // weekly easter egg (goldtoilet/)
    addEventListener('resize', () => this.resize());
    this.resize();
    // landing camera
    this.landingT = 0;
    this.placeLandingCamera(0);
    this.campingForHunger = new CampingForHunger(this);   // November food drive at Royal Plaza (events/camping-for-hunger.js)
    window.sim = this.api();
    const m = location.hash.match(/tour=([a-z-]+)/);
    const v = location.hash.match(/vehicle=([a-z]+)/);
    const santa = /[?&#](mode|vehicle)=santa\b/.test(location.search + location.hash);   // Santa mode (Christmas)
    if (/[?&#]event=lone-pine-day\b/.test(location.search + location.hash)) this.lonePineDay.start({ tour: !!m && m[1] === 'lone-pine' });
    else if (this.recurring.fromUrl()) { /* ?event=<id>[#tour=<id>]: a recurring event (events/recurring.js) */ }
    else if (m) this.startTour(m[1]);
    else if (santa) { this.setVehicle('santa'); if (/[?&#]demo=1/.test(location.search + location.hash)) this.vehicle.setAutopilot(true); }
    else if (v) this.setVehicle(v[1]);
    if (/[?&#]event=camping-for-hunger\b/.test(location.search + location.hash)) this.campingForHunger.start({ tour: !!m && m[1] === 'camping-for-hunger' && !this.tourState, night: /[?&#]night=1\b/.test(location.search + location.hash) });
    if (!/[?&]paused=1/.test(location.search)) this.loop();
    document.body.classList.add('ready');
  }

  // ---------------------------------------------------------------- sky
  makeSky() {
    const geo = new THREE.SphereGeometry(1, 32, 16);
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthTest: false, depthWrite: false, fog: false,
      uniforms: { top: { value: new THREE.Color(0x3d6fb4) }, horizon: { value: new THREE.Color(0xc4d6e6) }, sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunCol: { value: new THREE.Color(0xfff0d0) } },
      vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = projectionMatrix * mat4(mat3(modelViewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }',
      fragmentShader: `uniform vec3 top; uniform vec3 horizon; uniform vec3 sunDir; uniform vec3 sunCol; varying vec3 vDir;
        void main(){ vec3 d = normalize(vDir); float h = clamp(d.y, -0.2, 1.0);
          float t = smoothstep(0.0, 0.55, max(h, 0.0));
          vec3 c = mix(horizon, top, t);
          if (h < 0.0) c = mix(horizon, horizon * 0.85, clamp(-h * 5.0, 0.0, 1.0));
          float s = max(dot(d, normalize(sunDir)), 0.0);
          c += sunCol * (pow(s, 600.0) * 3.0 + pow(s, 12.0) * 0.18);
          gl_FragColor = vec4(c, 1.0); }`,
    });
    this.sky = new THREE.Mesh(geo, this.skyMat);
    this.sky.renderOrder = -10;
    this.sky.frustumCulled = false;
    this.scene.add(this.sky);
  }

  setTimeOfDay(hour) {
    if (this.settings.night) return this.setNightSky();
    // simple sun path for Front Royal: rises in the east, south at noon, sets in the west (ET)
    const t = clamp((hour - 6) / 12, 0, 1);
    const az = Math.PI / 2 + t * Math.PI;              // compass azimuth (90 east .. 270 west)
    const el = Math.sin(t * Math.PI) * 0.85 + 0.03;     // radians, peaks ~50 degrees
    const dir = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
    this.sunDir = dir;
    this.skyMat.uniforms.sunDir.value.copy(dir);
    const low = 1 - clamp(el / 0.5, 0, 1);
    const top = new THREE.Color(0x3a6db3).lerp(new THREE.Color(0x2b3c66), low * 0.6);
    const hor = new THREE.Color(0xc6d8e8).lerp(new THREE.Color(0xf0b98a), low * 0.8);
    this.skyMat.uniforms.top.value.copy(top);
    this.skyMat.uniforms.horizon.value.copy(hor);
    this.sun.color.set(0xfff4e0).lerp(new THREE.Color(0xffb070), low);
    this.sun.intensity = 0.6 + 1.7 * clamp(el / 0.6, 0, 1);
    this.hemi.intensity = 0.75 + 0.6 * clamp(el / 0.6, 0, 1);
    this.scene.fog.color.copy(hor);
    this.renderer.toneMappingExposure = 1.05;
  }

  // night look (matches the blog's night figures: dark blues with yellow lights); moonlight from the south-west
  setNightSky() {
    const dir = new THREE.Vector3(-0.45, 0.62, 0.64).normalize();
    this.sunDir = dir;
    this.skyMat.uniforms.sunDir.value.set(0, -1, 0);
    this.skyMat.uniforms.top.value.setHex(0x050b1f);
    this.skyMat.uniforms.horizon.value.setHex(0x1a2a4c);
    this.sun.color.setHex(0x8fa6e0);
    this.sun.intensity = 0.45;
    this.hemi.intensity = 0.75;
    this.scene.fog.color.setHex(0x101a33);
    this.renderer.toneMappingExposure = 0.95;
  }

  // ---------------------------------------------------------------- settings / UI
  applySettings() {
    const s = this.settings;
    localStorage.setItem('county-sim-settings', JSON.stringify(s));
    const d = DETAIL[s.detail] || DETAIL.high;
    this.detail = d;
    this.terrain.detail = d.split;
    this.trees.perTile = d.trees;
    this.trees.radius = d.treeR;
    this.forest?.applySettings(s, s.detail);
    this.bld.radius = d.bldR;
    this.vec.radius = d.vecR;
    this.vec.showLabels = s.labels;
    if (this.furn) this.furn.radius = d.furnR;
    if (this.wire) this.wire.radius = d.wireR;
    if (this.tall) this.tall.radius = d.tallR;
    if (this.terrain.exag !== s.exag) {
      this.terrain.setExaggeration(s.exag);
      for (const L of [this.vec, this.bld, this.trees, ...(this.objLayers || [])]) { for (const t of L.tiles.values()) { L.dispose(t); } L.tiles.clear(); }
    }
    this.night = !!s.night;
    this.setTimeOfDay(s.tod);
    if (this.night) { this.hemi.color.setHex(0x4a5f9a); this.hemi.groundColor.setHex(0x10121c); } else { this.hemi.color.setHex(0xd6e6ff); this.hemi.groundColor.setHex(0x6d6450); }
    setObjectsNight(this.night);
    this.bld.setNight?.(this.night);
    this.furn?.setNight(this.night);
    this.scene.fog.near = s.fog ? 1500 : 1e7;
    this.scene.fog.far = s.fog ? s.view * 1000 : 1e7 + 1;
    this.camera.far = Math.max(60000, s.view * 1000 * 1.6);
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, d.ratio));
    if (this.vehicles.car) this.vehicles.car.snap = s.snap;
    if (this.input) this.input.scrollMode = s.scroll || 'auto';
    const touch = s.touch === 'on' || (s.touch === 'auto' && matchMedia('(pointer: coarse)').matches);
    document.body.classList.toggle('touch', touch);
    $('#minimap').hidden = !s.minimap || !this.manifest.layers.aerial;
    this.resize();
  }

  // static demo: say what it is, drop links to server-only pages
  staticUI() {
    document.body.classList.add('static');
    $('.landing .lede').textContent = 'All of Warren County, Virginia in 3D, built only from openly licensed public data: USGS elevation, '
      + 'OpenStreetMap roads and rail, Overture building footprints, NHD rivers and open tree data. Tiles stream in around you '
      + 'as you go. ' + (this.ground ? 'There are no aerial photos: the ground is drawn from material classes (grass, forest, fields, '
      + 'pavement, water) detected in public-domain USDA NAIP imagery.' : 'This static demo has no aerial photos yet: the ground is shaded from height and slope.');
    const fine = $('.landing .fine'); if (fine) fine.textContent = 'Data credits and licenses are in Credits. Source: github.com/avioweave/sim';
    const mm = $('#settingsForm [name=minimap]'); if (mm) mm.closest('label').hidden = true;
  }

  buildUI() {
    const picker = $('#picker');
    for (const [k, title, desc] of [
      ['car', 'Car', 'Follow-cam drive from Main St, Front Royal. Snap-to-road assist optional.'],
      ['plane', 'Airplane', 'Take off from runway 10 at Front Royal-Warren County Airport (FRR).'],
      ['train', 'Train', 'Drive the rail network: throttle and brake, A/D picks the way at each switch, X reverses.'],
      ['canoe', 'Canoe', 'Paddle the South Fork of the Shenandoah from a public boat landing.'],
      ['steamboat', 'Steamboat (from long ago)', 'Pilot a stern-wheel packet down the Shenandoah below the forks: telegraph W/S or arrows, rudder A/D, landing stage L, calliope O, whistle Space, bell B.'],
      ['free', 'Free view', 'Fly the camera over the county: drag or two-finger swipe to pan, pinch or wheel to zoom, right-drag or Shift-drag to turn and tilt, W/A/S/D pan, Q/E turn, R/F zoom.'],
      ['santa', "Santa's sleigh", 'Christmas: take off from FRR behind nine reindeer and a red-nosed lead, and fly over Front Royal at night.'],
    ]) {
      const b = document.createElement('button');
      b.className = 'card'; b.dataset.vehicle = k;
      b.innerHTML = `<span class="ico ico-${k}"></span><b>${title}</b><small>${desc}</small>`;
      b.onclick = () => this.setVehicle(k);
      picker.append(b);
    }
    const tourSel = $('#tours');
    for (const [k, t] of [['car-downtown', 'Car through downtown'], ['flight-county', 'Flight over the county'], ['train', 'Train ride'], ['canoe', 'Canoe on the South Fork'], ['demo', 'Full demo (100 s)']]) {
      const b = document.createElement('button'); b.textContent = t; b.onclick = () => { this.startTour(k); location.hash = 'tour=' + k; };
      tourSel.append(b);
    }
    this.lonePineDay.menu(tourSel);
    this.recurring.menu();
    campingForHungerMenu(this, tourSel);   // Events: Camping for Hunger (day, night, tour, end)
    // places
    const pl = $('#placesList');
    for (const p of this.manifest.places) {
      const b = document.createElement('button'); b.textContent = p.name; b.onclick = () => { this.teleport(p); this.closePanels(); };
      pl.append(b);
    }
    this.landmarks?.placeButtons(pl, (id) => { this.goLandmark(id); this.closePanels(); });
    for (const [end, label] of [['10', 'Airplane: take off on runway 10 (east, toward Front Royal)'], ['28', 'Airplane: take off on runway 28 (west, toward Massanutten)']]) {
      const b = document.createElement('button'); b.textContent = label;
      b.onclick = () => { this.runwayEnd = end; this.stopTour(); this.setVehicle('plane'); this.closePanels(); };
      pl.append(b);
    }
    if (this.static) this.staticUI();
    // credits
    $('#creditsList').innerHTML = this.credits.map((c) => `<li><b>${c.layer}</b><br>${c.source}<br><span class="lic">License: ${c.license}. Credit: ${c.credit}${c.link ? ` (<a href="${c.link}" target="_blank" rel="noopener">${c.link}</a>)` : ''}</span></li>`).join('');
    if (this.considered.length) {
      const h = document.createElement('h3'); h.textContent = 'Considered, not used';
      const ul = document.createElement('ul'); ul.id = 'consideredList'; ul.className = 'considered';
      ul.innerHTML = this.considered.map((c) => `<li><b>${c.name}</b>: ${c.why}${c.link ? ` (<a href="${c.link}" target="_blank" rel="noopener">link</a>)` : ''}</li>`).join('');
      $('#creditsList').after(h, ul);
    }
    // settings form
    const f = $('#settingsForm');
    const s = this.settings;
    f.detail.value = s.detail; f.view.value = s.view; f.exag.value = s.exag; f.tod.value = s.tod;
    f.fog.checked = s.fog; f.snap.checked = s.snap; f.labels.checked = s.labels; f.minimap.checked = s.minimap; f.touch.value = s.touch;
    f.night.checked = s.night; f.objects.checked = s.objects; f.inferredStops.checked = s.inferredStops; f.inferredWires.checked = s.inferredWires; f.tint.checked = s.tint;
    if (f.treeDate) { f.treeDate.value = s.treeDate; f.treeSnow.checked = s.treeSnow; f.holidayLights.checked = s.holidayLights; }
    if (f.trees) f.trees.value = s.trees;
    if (f.invertOrbit) { f.invertOrbit.checked = s.invertOrbit; f.scroll.value = s.scroll; }
    const out = () => { $('#viewOut').textContent = `${f.view.value} km (${Math.round(f.view.value * 0.621)} mi)`; $('#exagOut').textContent = `${(+f.exag.value).toFixed(1)}×`; $('#todOut').textContent = fmtHour(+f.tod.value); };
    out();
    f.addEventListener('input', () => {
      out();
      Object.assign(this.settings, { detail: f.detail.value, view: +f.view.value, exag: +f.exag.value, tod: +f.tod.value, fog: f.fog.checked, snap: f.snap.checked, labels: f.labels.checked, minimap: f.minimap.checked, touch: f.touch.value,
        night: f.night.checked, objects: f.objects.checked, inferredStops: f.inferredStops.checked, inferredWires: f.inferredWires.checked, tint: f.tint.checked });
      if (f.treeDate) Object.assign(this.settings, { treeDate: f.treeDate.value, treeSnow: f.treeSnow.checked, holidayLights: f.holidayLights.checked });
      if (f.trees) this.settings.trees = f.trees.value;
      if (f.invertOrbit) Object.assign(this.settings, { invertOrbit: f.invertOrbit.checked, scroll: f.scroll.value });
      this.applySettings();
    });
    for (const [btn, panel] of [['#bVehicles', '#landing'], ['#bPlaces', '#places'], ['#bSettings', '#settings'], ['#bCredits', '#credits'], ['#bHelp', '#help']]) {
      $(btn).onclick = () => this.togglePanel(panel);
    }
    document.querySelectorAll('.close').forEach((b) => { b.onclick = () => this.closePanels(); });
    $('#bDebug').onclick = () => { $('#debug').hidden = !$('#debug').hidden; };
    $('#bCam').onclick = () => this.toggleCam();
    $('#bCopyPos').onclick = (e) => { e.currentTarget.blur(); this.copyPosition(); };
    $('#bReset').onclick = () => this.respawn();
    $('#bSnow').onclick = () => this.weather.cycle();
    $('#bFog').onclick = () => this.weather.setFog(this.weather.fog + 1);
    this.weather.apply(false);
    this.minimap = $('#minimap');
    this.mmCtx = this.minimap.getContext('2d', { willReadFrequently: true });   // software canvas: never waits on the GPU
    this.mmImgs = new Map();
  }

  togglePanel(sel) {
    const el = $(sel);
    const show = el.hidden;
    this.closePanels();
    el.hidden = !show;
    if (sel === '#landing' && !show && !this.vehicle) el.hidden = false;
  }

  closePanels() {
    for (const s of ['#places', '#settings', '#credits', '#help']) $(s).hidden = true;
    if (this.vehicle) $('#landing').hidden = true;
  }

  resize() {
    if (!this.renderer) return;
    const w = innerWidth, h = innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.fov = w < h ? 72 : 60;
    this.camera.updateProjectionMatrix();
  }

  // ---------------------------------------------------------------- vehicles
  getVehicle(kind) {
    if (this.vehicles[kind]) return this.vehicles[kind];
    let v;
    if (kind === 'car') { v = new Car(this.ctx); v.snap = this.settings.snap; }
    else if (kind === 'plane') v = new Plane(this.ctx, this.runway);
    else if (kind === 'train') v = this.railnet ? new NetTrain(this.ctx, this.railnet, this.railLayer, this.routes.rail) : new Train(this.ctx, this.routes.rail);
    else if (kind === 'canoe') v = new Canoe(this.ctx, this.routes['river-south-fork']);
    else if (kind === 'steamboat') v = new Steamboat(this.ctx, this.routes['river-south-fork']);
    else if (kind === 'santa') { v = new Santa(this.ctx, this.runway); v.app = this; }
    else throw new Error('unknown vehicle ' + kind);
    this.vehicles[kind] = v;
    return v;
  }

  setVehicle(kind, spawn = true) {
    if (kind === 'free') { this.stopTour(); this.startFree(); return; }
    const v = this.getVehicle(kind);
    if (this.vehicle && this.vehicle !== v) {
      this.vehicle.silence?.();                       // steamboat: calliope, whistle
      this.scene.remove(this.vehicle.obj);
      for (const o of this.vehicle.extraObjects()) this.scene.remove(o);
    }
    this.vehicle = v;
    this.santaNight(kind === 'santa');
    if (kind !== 'santa' && !['chase', 'cockpit'].includes(this.camMode)) this.camMode = 'chase';
    this.scene.add(v.obj);
    for (const o of v.extraObjects()) this.scene.add(o);
    if (spawn) this.respawn();
    this.mode = 'drive';
    $('#landing').hidden = true;
    document.body.dataset.vehicle = kind;
    this.orbitYaw = kind === 'train' ? 0.5 : 0; this.orbitPitch = kind === 'plane' ? 0.14 : kind === 'train' ? 0.3 : kind === 'santa' ? 0.2 : 0.12; this.zoom = 1;
    this.camSmooth = null; this.camOff = null;
    $('#vehName').textContent = v.title;
  }

  // Santa mode flies at night (the user's own night setting comes back when leaving it); ?night=0 keeps the day
  santaNight(on) {
    if (on && !this.santaPrevNight) this.weather.modeDefaults(1, 2);      // Santa starts on a snowy night in thick fog
    else if (!on && this.santaPrevNight) { this.weather.setBoost(1); this.weather.restoreSaved(); }
    if (this.vehicles.santa) this.vehicles.santa.audio.setActive(on);
    if (on && !this.santaPrevNight && !/[?&#]night=0/.test(location.search + location.hash)) {
      this.santaPrevNight = { night: this.settings.night };
      if (!this.settings.night) { this.settings.night = true; this.applySettings(); }
    } else if (!on && this.santaPrevNight) {
      const prev = this.santaPrevNight.night; this.santaPrevNight = null;
      if (this.settings.night !== prev) { this.settings.night = prev; this.applySettings(); }
    }
  }

  setRiver(name) {
    const c = this.getVehicle('canoe');
    if (c.route.name !== name) {
      if (this.vehicle === c) this.scene.remove(c.ribbon.group);
      c.setRoute(this.routes[name]);
      if (this.vehicle === c) this.scene.add(c.ribbon.group);
    }
  }

  respawn() {
    const v = this.vehicle;
    if (!v) return;
    if (v.kind === 'car') {
      const r = this.routes['tour-car-downtown'];
      const a = r.at(60);
      v.spawn(a.e + a.ty * 1.8, a.n - a.tx * 1.8, Math.atan2(a.tx, a.ty));
    } else if (v.kind === 'plane') { v.spawn(this.runwayEnd || '10'); this.gPrev = null; this.gauges = null; }
    else if (v.kind === 'train') {
      const P = this.manifest.places.find((p) => p.id === 'downtown');
      v.spawn(Math.max(300, this.routes.rail.nearest(P.e, P.n).s - 500));
    } else if (v.kind === 'canoe' || v.kind === 'steamboat') v.spawn();
    else if (v.kind === 'santa') v.spawn('10');
    this.camSmooth = null; this.camOff = null;
  }

  teleport(p) {
    if (!this.vehicle) this.setVehicle('car');
    const v = this.vehicle;
    this.stopTour();
    if (v.kind === 'car') { v.settleTop = true; v.spawn(p.e, p.n, v.heading); this.roadSnapUntil = this.clock + 8; }
    else if (v.kind === 'plane') {
      v.e = p.e; v.n = p.n; v.y = this.terrain.height(p.e, p.n, 300) + 450; v.speed = 50; v.onGround = false; v.throttle = 0.7; v.pitch = 0; v.roll = 0;
    } else if (v.kind === 'train') v.spawn(this.routes.rail.nearest(p.e, p.n).s);
    else if (v.kind === 'santa') {
      v.autopilot = false; v.gps.paused = false; v.e = p.e; v.n = p.n; v.y = this.terrain.height(p.e, p.n, 300) + 250; v.speed = 40; v.onGround = false; v.throttle = 0.6; v.pitch = 0; v.roll = 0;
      v.chain.reset(v.e, v.n, v.y, v.heading);
    } else if (v.kind === 'canoe' || v.kind === 'steamboat') {
      const a = this.routes['river-south-fork'].nearest(p.e, p.n), b = this.routes['river-north-fork'].nearest(p.e, p.n);
      const best = a.d <= b.d ? ['river-south-fork', a] : ['river-north-fork', b];
      if (v.kind === 'canoe') this.setRiver(best[0]);
      else if (v.route.name !== best[0]) { this.scene.remove(v.ribbon.group); v.setRoute(this.routes[best[0]]); this.scene.add(v.ribbon.group); }
      v.spawn(best[1].i);
    }
    this.camSmooth = null; this.camOff = null;
  }

  toggleCam() {
    if (this.vehicle?.kind === 'santa') {
      // Santa: chase -> Santa's seat -> side cinematic -> lead reindeer -> chase
      const order = ['chase', 'cockpit', 'side', 'lead'];
      this.camMode = order[(order.indexOf(this.camMode) + 1) % order.length];
      const names = { chase: 'Chase camera', cockpit: "Santa's view", side: 'Side camera', lead: 'Lead reindeer camera' };
      this.vehicle.message = names[this.camMode]; this.vehicle.msgT = 1.5;
      this.camSmooth = null; this.camOff = null;
      return;
    }
    this.camMode = this.camMode === 'chase' ? 'cockpit' : 'chase';
  }

  // ---------------------------------------------------------------- tours
  startTour(name) {
    const segs = this.tours[name];
    if (!segs) return false;
    this.tourState = { name, segs, i: -1, t: 0, tSeg: 0 };
    this.nextSegment();
    document.body.classList.add('touring');
    return true;
  }

  nextSegment() {
    const ts = this.tourState;
    ts.i++;
    ts.tSeg = 0;
    if (ts.i >= ts.segs.length) { this.stopTour(); return; }
    const seg = ts.segs[ts.i];
    if (seg.vehicle === 'free') this.startFree();   // camera-only segment (setVehicle('free') would end the tour)
    else this.setVehicle(seg.vehicle, false);
    seg.start(this.vehicle);
    this.camSmooth = null; this.camOff = null;
    $('#tourTitle').textContent = seg.title;
    $('#tourTitle').hidden = false;
  }

  stopTour() {
    if (!this.tourState) return;
    this.tourState = null;
    document.body.classList.remove('touring');
    $('#tourTitle').hidden = true;
  }

  // ---------------------------------------------------------------- simulation step
  step(dt) {
    this.dt = dt;
    this.clock += dt;
    this.frameNo++;
    const inp = this.input.state();
    if (this.input.pressed('KeyC')) this.toggleCam();
    if (this.input.pressed('KeyY')) this.copyPosition();
    const santaOn = this.vehicle?.kind === 'santa' && this.mode === 'drive';
    if (this.input.pressed('KeyK')) this.weather.cycle();
    if (this.input.pressed('KeyJ')) this.weather.setFog(this.weather.fog + 1);
    if (santaOn && this.input.pressed('KeyM')) { const on = this.vehicle.audio.toggleMusic(); this.vehicle.message = on ? 'Music on' : 'Music off'; this.vehicle.msgT = 1.5; }
    else if (this.input.pressed('KeyM')) { this.settings.minimap = !this.settings.minimap; this.applySettings(); }
    if (this.input.pressed('KeyN')) { this.settings.night = !this.settings.night; this.applySettings(); const f = $('#settingsForm'); if (f) f.night.checked = this.settings.night; }
    if (this.input.pressed('KeyT') && this.vehicle?.kind === 'car') { this.settings.snap = !this.settings.snap; this.applySettings(); }
    if (this.input.pressed('Backquote') || this.input.pressed('F3')) $('#debug').hidden = !$('#debug').hidden;
    if (this.input.pressed('Escape')) this.closePanels();
    if (this.input.pressed('KeyH')) document.body.classList.toggle('nohud');
    let camHint = null;
    const v = this.vehicle;
    if (v?.kind === 'santa' && this.mode === 'drive') {
      if (this.input.pressed('KeyP')) v.dropPresent();
      if (this.input.pressed('KeyG')) v.setAutopilot(!v.autopilot);
      if (this.input.pressed('KeyV')) { v.message = v.audio.toggleVoice() ? 'Voice on' : 'Voice off'; v.msgT = 1.5; }
      if (this.input.pressed('KeyB')) { v.message = v.audio.toggleBells() ? 'Sleigh bells on' : 'Sleigh bells off'; v.msgT = 1.5; }
      v.night = this.night;
    }
    if (v?.kind === 'plane') {
      v.night = this.night;
      if (this.mode === 'drive' && !this.tourState && this.input.pressed('KeyO')) v.toggleDoors?.();
      if (this.mode === 'drive' && !this.tourState && v.stepFlaps) {   // flaps: F7 / ] one notch down, F6 / [ one up
        if (this.input.pressed('F7') || this.input.pressed('BracketRight')) v.stepFlaps(1);
        if (this.input.pressed('F6') || this.input.pressed('BracketLeft')) v.stepFlaps(-1);
      }
    }
    if (v?.kind === 'steamboat' && this.mode === 'drive' && !this.tourState) {
      if (this.input.pressed('KeyL')) v.toggleStage();
      if (this.input.pressed('KeyO')) v.toggleCalliope();
      if (this.input.pressed('KeyB')) v.ringBell();     // whistle = Space held, read from the input state in step()
    }
    if (this.tourState) {
      const ts = this.tourState;
      const seg = ts.segs[ts.i];
      camHint = seg.apply(v, ts.tSeg);
      ts.tSeg += dt; ts.t += dt;
      if (ts.tSeg >= seg.dur) this.nextSegment();
    } else if (this.mode === 'free') {
      this.updateFree(dt, inp);
    } else if (v && this.mode === 'drive') {
      v.step(dt, inp);
      if (this.roadSnapUntil && this.clock < this.roadSnapUntil && v.kind === 'car') {
        const r = this.vec.nearestRoad(v.e, v.n, 600);
        if (r) { v.e = r.px; v.n = r.py; v.heading = Math.atan2(r.tx, r.ty); v.groundPose(1); this.roadSnapUntil = 0; }
      }
      // teleported car: keep landing on the top deck until full-resolution ground and the bridge tile there are in
      if (v.settleTop && this.terrain.dataZAt(v.e, v.n) >= 16 && (!this.brg || this.brg.readyAt(v.e, v.n))) { v.groundPose(1); v.settleTop = false; }
    }
    this.updateCamera(dt, camHint);
    if (v?.frame && this.mode === 'drive') v.frame(this.camera, dt);
    this.headlights.update();
    this.redKettles?.update();
    this.panel.update();
    this.multiPanel.update();
    this.weather.step(dt, this.camera, [this.terrain.group, this.bld.group, this.trees.group], this.skyMat);
    this.updateWorld();
    const train = this.vehicle?.kind === 'train' && this.mode === 'drive' ? this.vehicle : null;
    this.furn?.animate(this.clock, dt, train);
    this.lonePineDay?.update();
    this.recurring?.update(dt);
    this.tall?.animate(this.clock, this.night);
    this.campingForHunger?.update();
  }

  focus() {
    const v = this.vehicle;
    if (v && this.mode === 'drive') return [v.e, v.n, v.y];
    if (this.mode === 'free') return [this.free.e, this.free.n, this.camera.position.y];
    const c = this.camera.position;
    return [c.x, -c.z, c.y];
  }

  updateWorld() {
    const cam = this.camera;
    cam.updateMatrixWorld();
    const [fe, fn] = this.focus();
    const ce = cam.position.x, cn = -cam.position.z;
    const agl = cam.position.y - this.terrain.height(ce, cn, 0);
    if (this.vehicle) this.terrain.ensureHeights(this.vehicle.e, this.vehicle.n, this.vehicle.kind === 'plane' || this.vehicle.kind === 'santa' ? 600 : 250);
    if (this.railLayer) this.railLayer.update(fe, fn);
    const tA = performance.now();
    this.terrain.update(cam);
    const tB = performance.now();
    if (tB - tA > 500) (window.__slow ||= []).push(`terrain.update ${(tB - tA).toFixed(0)} ms`);
    // feature rings shrink with height above ground (nothing to see in detail from far up)
    this.camAgl = agl;
    const hi = clamp(agl / 400, 0, 1);
    const ctx = this.ctx;
    this.vec.update(ce, cn, this.vec.radius + hi * 4000, ctx);
    this.bld.update(ce, cn, agl > 2500 ? -1 : this.bld.radius, ctx);
    this.trees.update(ce, cn, agl > 1200 ? -1 : this.trees.radius, ctx);
    this.forest?.frame(cam, this.clock);
    this.roads.update(ce, cn, agl);
    this.airport?.update(ce, cn);
    this.brg?.update(ce, cn, agl > 2500 ? -1 : 2500 + hi * 2000, ctx);
    const rings = this.rings = this.objRings(agl);
    this.furn?.update(ce, cn, rings.furn, ctx);
    this.furnFar?.update(ce, cn, rings.furnFar, ctx);
    this.wire?.update(ce, cn, rings.wire, ctx);
    this.tall?.update(ce, cn, rings.tall, ctx);
    if (this.tallFar) { this.tallFar.ringOn = rings.tallFar > 0; this.tallFar.update(ce, cn, rings.tallFar, ctx); }
    this.gas?.update(ce, cn);
    this.landmarks?.update(this.dt);
    if (this.vehicle?.update) this.vehicle.update(ce, cn);
    // blob shadow
    const v = this.vehicle?.chaseTarget ? this.vehicle.chaseTarget() : this.vehicle;
    if (v && this.mode === 'drive' && v.kind !== 'train') {
      const g = this.terrain.height(v.e, v.n, v.y);
      const s = v.kind === 'plane' ? 10 : v.kind === 'santa' ? 6 : v.kind === 'car' ? 5.5 : 4.5;
      const fade = clamp(1 - (v.y - g) / 120, 0, 1);
      this.blob.visible = fade > 0.02 && v.kind !== 'canoe' && v.kind !== 'steamboat';
      this.blob.position.set(v.e, g + 0.15, -v.n);
      this.blob.scale.set(s * (v.kind === 'car' ? 0.55 : 1.1), s, 1);
      this.blob.rotation.z = -v.heading;
      this.blob.material.opacity = fade;
    } else this.blob.visible = false;
    // sun follows the focus so the light direction is the same everywhere
    this.sun.position.set(fe + this.sunDir.x * 5000, 5000 * this.sunDir.y + 500, -fn + this.sunDir.z * 5000);
    this.sun.target.position.set(fe, 0, -fn);
  }

  // object ring radii (metres; -1 = off) by mode and camera height above ground. Ground vehicles: near detail only.
  // Airplane / free view / landing orbit: near detail low down, far markers + simplified lines higher up, and no
  // per-sign detail at cruise.
  objRings(agl) {
    const d = this.detail || DETAIL.high;
    const v = this.vehicle;
    const mode = this.mode === 'free' ? 'free' : !v || this.mode !== 'drive' ? 'landing' : v.kind === 'plane' || v.kind === 'santa' ? 'air' : 'ground';
    let r;
    if (mode === 'ground') r = { furn: d.furnR, furnFar: -1, wire: d.wireR, tall: d.tallR, tallFar: -1 };
    else if (agl < 250) r = { furn: d.furnR * 0.8, furnFar: 3000, wire: d.wireR * 0.8, tall: d.tallR, tallFar: -1 };
    else if (agl < 1200) r = { furn: -1, furnFar: 4000, wire: -1, tall: d.tallR, tallFar: 20000 };
    else r = { furn: -1, furnFar: agl < 3000 ? 5000 : -1, wire: -1, tall: agl < 2500 ? d.tallR * 0.75 : -1, tallFar: 30000 };
    return { mode, agl: Math.round(agl), ...r };
  }

  // free view looking at a landmark from its spec's viewpoint (Places > Landmarks)
  goLandmark(id) {
    const it = this.landmarks?.get(id);
    if (!it) return false;
    this.stopTour();
    this.startFree({ e: it.e, n: it.n, ...it.spec.view });
    this.updateFree(0, { throttle: 0, steer: 0, throttleDelta: 0 });
    return true;
  }

  // ---------------------------------------------------------------- free view (no vehicle): orbit / pan / zoom
  startFree(o = {}) {
    if (this.vehicle) { this.scene.remove(this.vehicle.obj); for (const x of this.vehicle.extraObjects()) this.scene.remove(x); }
    this.vehicle = null;
    const P = this.manifest.places.find((p) => p.id === 'downtown');
    const f = this.free || {};
    this.free = { e: o.e ?? f.e ?? P.e, n: o.n ?? f.n ?? P.n, dist: o.dist ?? f.dist ?? 2500, yaw: o.yaw ?? f.yaw ?? 0.6, pitch: o.pitch ?? f.pitch ?? 0.7 };
    this.mode = 'free';
    $('#landing').hidden = true;
    document.body.dataset.vehicle = 'free';
    $('#vehName').textContent = 'Free view';
  }

  // Free view controls (docs/CONTROLS.md): drag grabs the ground and pans; right / Ctrl / Option / Shift-drag turns and
  // tilts; a two-finger swipe pans (natural direction); pinch, Ctrl+wheel or a mouse wheel zooms toward the pointer,
  // proportional to the gesture and eased over ~150 ms; W/A/S/D pan, Q/E turn, R/F or +/- zoom. Shift alone does nothing.
  updateFree(dt, inp) {
    const F = this.free, o = this.input.orbit, cam = this.camera;
    const inv = this.settings.invertOrbit ? -1 : 1;
    F.yaw -= o.dx * 0.005 * inv; F.pitch = clamp(F.pitch + o.dy * 0.004, 0.08, 1.5);
    F.yaw += (inp.yaw || 0) * 1.2 * dt;                                   // Q/E turn
    F.zoomPend = (F.zoomPend || 0) + o.zoom;
    if (inp.zoomKey) F.dist = clamp(F.dist * Math.exp(-inp.zoomKey * 1.4 * dt), 25, 60000);   // R/F, +/-: ~4x per second, centred
    const gy0 = this.terrain.height(F.e, F.n, 200);
    // grab-the-ground pan: the ground point under the pointer stays under it (drag, and swipe = drag the other way)
    const pan = (x0, y0, x1, y1) => {
      const a = this.groundAt(x0, y0, gy0), b = this.groundAt(x1, y1, gy0);
      const h = Math.max(30, cam.position.y - gy0);
      if (a && b) {
        let de = a[0] - b[0], dn = a[1] - b[1];
        const L = Math.hypot(de, dn), cap = 4 * h;                         // near the horizon one pixel is kilometres
        if (L > cap) { de *= cap / L; dn *= cap / L; }
        F.e += de; F.n += dn;
      } else {                                                             // pointer above the horizon
        const s = h * 0.003, fx = Math.sin(F.yaw), fy = Math.cos(F.yaw);
        const sx = -(x1 - x0) * s, sy = (y1 - y0) * s;
        F.e += fy * sx + fx * sy; F.n += -fx * sx + fy * sy;
      }
    };
    const W = innerWidth, H = innerHeight;
    if (o.pdx || o.pdy) pan(o.px - o.pdx, o.py - o.pdy, o.px, o.py);
    if (o.wx || o.wy) { const cx = o.zx || W / 2, cy = o.zy || H / 2; pan(cx, cy, cx - o.wx, cy - o.wy); }
    // eased zoom toward the pointer: apply ~1/3 of what's pending every 50 ms (95 % within 150 ms)
    if (dt > 0 && F.zoomPend) {
      let z = F.zoomPend * (1 - Math.exp(-dt / 0.05));
      if (Math.abs(F.zoomPend) < 1e-4) z = F.zoomPend;
      const d0 = F.dist, d1 = clamp(d0 * Math.exp(z), 25, 60000);
      F.zoomPend = d1 === d0 ? 0 : F.zoomPend - z;
      const g = o.zx || o.zy ? this.groundAt(o.zx, o.zy, gy0) : null;
      if (g && Math.hypot(g[0] - F.e, g[1] - F.n) < 3 * d0) { const k = 1 - d1 / d0; F.e += (g[0] - F.e) * k; F.n += (g[1] - F.n) * k; }
      F.dist = d1;
    }
    o.dx = o.dy = o.pdx = o.pdy = o.zoom = o.wx = o.wy = o.wz = 0;
    // keyboard pan, speed scales with camera height above the ground
    const fx = Math.sin(F.yaw), fy = Math.cos(F.yaw);
    const camH = Math.max(40, Math.sin(F.pitch) * F.dist, cam.position.y - gy0);
    const sp = camH * 1.1 * dt;
    F.e += (fx * inp.throttle + fy * inp.steer) * sp;
    F.n += (fy * inp.throttle - fx * inp.steer) * sp;
    const gy = this.terrain.height(F.e, F.n, 200);
    const want = new THREE.Vector3(F.e - fx * Math.cos(F.pitch) * F.dist, gy + Math.sin(F.pitch) * F.dist, -(F.n - fy * Math.cos(F.pitch) * F.dist));
    const ch = this.terrain.height(want.x, -want.z, want.y - 10);
    if (want.y < ch + 5) want.y = ch + 5;
    cam.up.set(0, 1, 0);
    cam.position.copy(want);
    cam.lookAt(F.e, gy, -F.n);
    cam.updateMatrixWorld();
  }

  // ground point [e, n] under a client pixel, on the flat plane at height gy (null above the horizon)
  groundAt(x, y, gy) {
    const cam = this.camera, r = this.renderer.domElement.getBoundingClientRect();
    if (!r.width) return null;
    cam.updateMatrixWorld();
    const v = new THREE.Vector3(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1, 0.5).unproject(cam);
    const d = v.sub(cam.position).normalize();
    if (d.y > -1e-3) return null;
    const t = (gy - cam.position.y) / d.y;
    if (t <= 0) return null;
    return [cam.position.x + d.x * t, -(cam.position.z + d.z * t)];
  }

  placeLandingCamera(t) {
    // slow cinematic orbit over Front Royal and the forks of the Shenandoah
    const P = this.manifest.places.find((p) => p.id === 'downtown');
    const a = t * 0.025 + 3.6;
    const R = 9000;
    const cx = P.e + 1500, cn = P.n + 800;
    this.camera.position.set(cx + Math.sin(a) * R, 3200, -(cn + Math.cos(a) * R));
    this.camera.lookAt(cx, 300, -cn);
  }

  updateCamera(dt, hint) {
    let v = this.vehicle;
    const cam = this.camera;
    // near plane: 0.5 m clips a cabin roof 25 cm above the pilot's eye (the airplane's posts and headliner vanished);
    // the logarithmic depth buffer keeps 0.05 m precise enough; every other camera stays at 0.5 m
    const near = this.mode === 'drive' && v && this.camMode === 'cockpit' && !hint ? 0.05 : 0.5;
    if (cam.near !== near) { cam.near = near; cam.updateProjectionMatrix(); }
    if (this.mode === 'free') return;
    if (!v || this.mode !== 'drive') {
      this.landingT += dt;
      this.placeLandingCamera(this.landingT);
      return;
    }
    // chase cameras: every drag orbits (as before); wheel / pinch / two-finger vertical swipe zoom in proportion to the
    // gesture (one mouse notch = about the old 1.1x step), a two-finger sideways swipe orbits
    const o = this.input.orbit;
    o.dx += o.pdx - o.wx; o.dy += o.pdy;
    if (o.dx || o.dy) this.lastDrag = this.clock;
    this.orbitYaw -= o.dx * 0.005; this.orbitPitch = clamp(this.orbitPitch + o.dy * 0.004, -0.3, 1.3);
    this.zoom = clamp(this.zoom * Math.exp((o.zoom + o.wz) * 0.65), 0.35, 4);
    o.dx = o.dy = o.pdx = o.pdy = o.zoom = o.wx = o.wy = o.wz = 0;
    // Santa: seat / side / lead cameras are placed by the mode; the chase cam follows the sleigh (towed last)
    if (v.placeCamera && !hint && v.placeCamera(this.camMode, cam, dt)) return;
    if (v.chaseTarget) v = v.chaseTarget();
    if (!hint && this.clock - this.lastDrag > 2.5 && Math.abs(v.speed) > 2) {
      this.orbitYaw *= Math.exp(-1.5 * dt);
    }
    const ahead = v.ahead ?? (v.kind === 'car' ? 6 : v.kind === 'canoe' ? 3 : 0);   // look a little ahead of ground vehicles
    const target = new THREE.Vector3(v.e + Math.sin(v.heading) * ahead, v.y + (v.kind === 'train' ? 3 : v.kind === 'plane' ? 2 : 1.2), -(v.n + Math.cos(v.heading) * ahead));
    // a cockpit config from the cockpit designer (imported in AvioWeave Controls) sets the eye, view and field of view
    const cc = this.camMode === 'cockpit' && !hint ? this.input.bridge?.cockpitCamera(dt) : null;
    if (cc) {
      const obj = v.kind === 'train' ? v.cars[0] : v.obj;
      obj.updateMatrixWorld();
      const p = cc.reference === 'model-origin' ? new THREE.Vector3() : v.cockpit.clone();
      p.add(new THREE.Vector3(...cc.position));
      p.applyMatrix4(obj.matrixWorld);
      cam.position.copy(p);
      const q = obj.getWorldQuaternion(new THREE.Quaternion());
      const dir = new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(cc.pitch * Math.PI / 180, -cc.yaw * Math.PI / 180, 0, 'YXZ')).applyQuaternion(q);
      cam.up.set(0, 1, 0).applyQuaternion(q);
      cam.lookAt(p.clone().add(dir));
      if (cam.fov !== cc.fov) { cam.fov = cc.fov; cam.updateProjectionMatrix(); this.cockpitFov = true; }
      return;
    }
    if (this.cockpitFov) { this.cockpitFov = false; cam.fov = innerWidth < innerHeight ? 72 : 60; cam.updateProjectionMatrix(); }
    if (this.camMode === 'cockpit' && !hint) {
      const p = v.cockpit.clone();
      const obj = v.kind === 'train' ? v.cars[0] : v.obj;
      obj.updateMatrixWorld();
      p.applyMatrix4(obj.matrixWorld);
      cam.position.copy(p);
      const fwd = new THREE.Vector3(0, -0.04, -1).applyQuaternion(obj.getWorldQuaternion(new THREE.Quaternion()));
      cam.up.set(0, 1, 0).applyQuaternion(obj.getWorldQuaternion(new THREE.Quaternion()));
      cam.lookAt(p.clone().add(fwd));
      return;
    }
    cam.up.set(0, 1, 0);
    const yaw = v.heading + (hint ? hint.yaw : this.orbitYaw);
    const pitch = hint ? hint.pitch : this.orbitPitch;
    const dist = (hint ? hint.dist : v.camDist) * (hint ? 1 : this.zoom);
    const want = new THREE.Vector3(
      v.e - Math.sin(yaw) * Math.cos(pitch) * dist,
      v.y + v.camHeight * 0.4 + Math.sin(pitch) * dist + 1,
      -(v.n - Math.cos(yaw) * Math.cos(pitch) * dist));
    // smooth the camera's offset from the vehicle (not its absolute position), so fast vehicles never outrun it
    const vpos = new THREE.Vector3(v.e, v.y, -v.n);
    const off = want.clone().sub(vpos);
    if (!this.camOff) this.camOff = off.clone();
    const k = 1 - Math.exp(-(hint ? 2.5 : 6) * dt);
    this.camOff.lerp(off, k);
    this.camSmooth = vpos.clone().add(this.camOff);
    // never below the terrain
    const gh = this.terrain.height(this.camSmooth.x, -this.camSmooth.z, this.camSmooth.y - 10);
    if (this.camSmooth.y < gh + 1.5) this.camSmooth.y = gh + 1.5;
    cam.position.copy(this.camSmooth);
    cam.lookAt(target);
  }

  // ---------------------------------------------------------------- copy location
  // One click (or Y) copies where you are, so it can be pasted without selecting HUD text mid-flight.
  // First line is plain "lat, lng" (pastes into any map search); second line is the HUD altitude text.
  positionText() {
    const [fe, fn] = this.focus();
    const [lat, lng] = fromEnu(fe, fn);
    return `${lat.toFixed(5)}, ${lng.toFixed(5)}\n${$('#elev').textContent} · ${fmtLatLng(lat, lng)}`;
  }
  async copyPosition() {
    this.updateHUD();
    const text = this.positionText();
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch (_) {
      const ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
      ta.remove();
    }
    this.lastCopied = ok ? text : null;
    const b = $('#bCopyPos');
    if (b) {
      b.textContent = ok ? 'Copied' : 'Copy failed';
      b.classList.toggle('done', ok);
      clearTimeout(this._copyT);
      this._copyT = setTimeout(() => { b.textContent = 'Copy'; b.classList.remove('done'); }, 1500);
    }
    return ok ? text : null;
  }

  // ---------------------------------------------------------------- HUD
  updateHUD() {
    const v = this.vehicle;
    const cam = this.camera.position;
    const [fe, fn, fy] = this.focus();
    const [lat, lng] = fromEnu(fe, fn);
    const gh = this.terrain.heightRaw(fe, fn);
    const air = v && (v.kind === 'plane' || v.kind === 'santa');
    const elev = v && this.mode === 'drive' ? (air ? fy : (gh ?? fy)) : cam.y;
    $('#coords').textContent = fmtLatLng(lat, lng);
    const elabel = !v || this.mode !== 'drive' ? 'Camera altitude' : air ? 'Altitude' : 'Elevation';
    $('#elev').textContent = `${elabel} ${Math.round(elev).toLocaleString('en-US')} m (${Math.round(elev * 3.28084).toLocaleString('en-US')} ft)`;
    const place = this.vec.nearestPlace(fe, fn);
    const road = v?.kind === 'car' ? v.road : this.vec.nearestRoad(fe, fn, 50);
    let line = place ? `Near ${place.name}` : 'Warren County, Virginia';
    const brLabel = v && this.mode === 'drive' ? this.brg?.label(fe, fn, fy) : '';
    if (brLabel) line = `${brLabel} · ${line}`;
    if (road && road.name) line = `${road.name} · ${line}`;
    $('#place').textContent = line;
    if (v && this.mode === 'drive') {
      const mph = Math.abs(v.speed) * 2.23694;
      $('#speed').textContent = Math.round(mph);
      $('#kmh').textContent = `mph · ${Math.round(Math.abs(v.speed) * 3.6)} km/h`;
      let extra = v.hud ? v.hud() : '';
      if (v.kind === 'car') {
        const lim = v.road ? (v.road.attrs?.mph ? `Limit ${v.road.attrs.mph} mph (${SPEED_SOURCE[v.road.attrs.ms] || 'unknown source'}) · ` : 'Limit unknown (no openly licensed source) · ') : '';
        extra = `${lim}Road assist ${this.settings.snap ? 'on' : 'off'} (T)`;
      }
      if (this.tourState && v.timelapse > 1.2) extra = `Time-lapse ${v.timelapse.toFixed(1)}× · ${extra}`;
      $('#vehLine').textContent = extra;
      this.railHud(v);
      let msg = v.message || '';
      if (v.kind === 'plane' && v.stall && !v.onGround && !this.tourState) msg = 'STALL WARNING: lower the nose and add power';
      $('#toast').textContent = msg;
      $('#toast').hidden = !msg;
      if (v.message && v.kind === 'plane' && v.crashT <= 0 && msg === 'Touchdown') setTimeout(() => { v.message = ''; }, 2000);
    }
    if (this.mode === 'free') {
      $('#speed').textContent = '–';
      $('#kmh').textContent = '';
      $('#vehLine').textContent = 'Free view: drag or two-finger swipe = pan · pinch / wheel = zoom · right-drag or Shift-drag = turn / tilt · W/A/S/D, Q/E, R/F';
      $('#toast').hidden = true;
    }
    if (!$('#debug').hidden) {
      const info = this.renderer.info;
      const t = this.terrain.stats;
      $('#debug pre').textContent =
        `fps ${this.fps.toFixed(0)}  frame ${this.frameNo}  clock ${this.clock.toFixed(1)} s\n` +
        `terrain: resident ${this.terrain.tiles.size}  drawn ${t.drawn}  fetched ${t.requested}  tex ${t.texRequested}  evicted ${t.evicted}  pending ${this.terrain.pending()}\n` +
        `vectors ${this.vec.stats.resident}  buildings ${this.bld.stats.resident}  trees ${this.trees.stats.resident}\n` +
        (this.furn ? `objects (${this.rings?.mode}): furn z15 ${this.furn.stats.resident}  furn z13 ${this.furnFar?.stats.resident ?? 0}  wire z15 ${this.wire?.stats.resident ?? 0}  tall z13 ${this.tall?.stats.resident ?? 0}  tall z11 ${this.tallFar?.stats.resident ?? 0}  in view ${JSON.stringify(this.objectsInView())}\n` +
          `signals: timing GUESSED (fixed ${SIGNAL_CYCLE_S} s cycle, not real data)  gates down ${this.furn.gatesDown || 0}  night ${this.night ? 'on' : 'off'}  inferred tint ${this.settings.tint ? 'on' : 'off'}\n` : '') +
        `draw calls ${info.render.calls}  triangles ${(info.render.triangles / 1000).toFixed(0)}k  textures ${info.memory.textures}  geometries ${info.memory.geometries}\n` +
        `camera ${cam.x.toFixed(0)}, ${(-cam.z).toFixed(0)}, ${cam.y.toFixed(0)} m` + (this.aerialStats ? `\naerial cache ${(this.aerialStats.aerial_cache_bytes / 1e6).toFixed(0)} MB of ${(this.aerialStats.aerial_cap_bytes / 1e9).toFixed(0)} GB cap` : '');
      if (this.static) $('#debug pre').textContent += `\nstatic demo: ${Object.values(STATIC_DISABLED).join('; ')}`;
      else if (!this.statsT || this.clock - this.statsT > 5) {
        this.statsT = this.clock;
        fetch(BASE + 'api/stats').then((r) => r.json()).then((j) => { this.aerialStats = j; }).catch(() => {});
      }
    }
    // the static demo has no aerial minimap; the train still gets a track map (tracks, path, next switch)
    const railMap = v?.net && this.mode === 'drive';
    this.minimap.hidden = !this.settings.minimap || !(this.manifest.layers.aerial || railMap);
    if (this.mode !== 'drive' || v?.kind !== 'train') $('#railHud').hidden = true;
    if (this.settings.minimap && (this.manifest.layers.aerial || railMap)) this.drawMinimap(fe, fn);
    if (v && v.kind === 'plane' && this.mode === 'drive') this.drawGauges(v);
    if (v && v.kind === 'steamboat' && this.mode === 'drive') {      // steamboat gauge board (boats/steamboat-gauges.js)
      const c = $('#sbGauges'), w = Math.round(c.clientWidth * Math.min(2, window.devicePixelRatio || 1)) || 760, h = Math.round(w / 6);
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
      drawSteamGauges(c.getContext('2d'), w, h, v.gaugeState());
    }
  }

  // flight instruments, driven by the flight model state; rates come from the simulated clock
  gaugeState(v) {
    const p = this.gPrev;
    const g = this.gauges || { turnDegS: 0, fpm: 0 };
    if (p && this.clock > p.t) {
      const dt = this.clock - p.t;
      let dh = v.heading - p.h;
      while (dh > Math.PI) dh -= 2 * Math.PI;
      while (dh < -Math.PI) dh += 2 * Math.PI;
      const k = Math.min(1, dt / 0.5);
      g.turnDegS += ((dh / dt) * 57.2958 - g.turnDegS) * k;
      g.fpm += (((v.y - p.y) / dt) * 196.85 - g.fpm) * k;
    }
    this.gPrev = { t: this.clock, h: v.heading, y: v.y };
    Object.assign(g, { kt: Math.abs(v.speed) * 1.94384, pitch: v.pitch, roll: v.roll, altFt: v.y * 3.28084,
      heading: ((v.heading % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI), slip: v.slip || 0 });
    this.gauges = g;
    return g;
  }

  drawGauges(v) {
    const c = $('#sixpack');
    const w = Math.round(c.clientWidth * Math.min(2, window.devicePixelRatio || 1)) || 720;
    const h = Math.round(w / 6);
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    drawSixPack(c.getContext('2d', { willReadFrequently: true }), w, h, this.gaugeState(v));
  }

  drawMinimap(e, n) {
    const c = this.minimap, g = this.mmCtx;
    const W = c.width, H = c.height;
    const v = this.vehicle;
    let z = 16;
    if (v?.kind === 'train') z = 15;
    if (v?.kind === 'plane' || !v) {
      // zoom from height above ground, with hysteresis so the map does not flip between zooms (and reload) in flight
      const zf = clamp(15 - Math.log2(Math.max(1, (this.camera.position.y - (this.terrain.heightRaw(e, n) ?? 200)) / 250)), 11, 16);
      if (this.mmZ === undefined || Math.abs(zf - this.mmZ) > 0.8) this.mmZ = Math.round(zf);
      z = this.mmZ;
    }
    const [lat, lng] = fromEnu(e, n);
    const nTiles = 2 ** z;
    const s = Math.sin((lat * Math.PI) / 180);
    const fx = ((lng + 180) / 360) * nTiles, fy = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * nTiles;
    const scale = 0.75; // px per tile px
    const T = 256 * scale;
    g.fillStyle = '#26302a'; g.fillRect(0, 0, W, H);
    const tiles = !!this.manifest.layers.aerial;
    const x0 = Math.floor(fx - W / 2 / T), x1 = Math.floor(fx + W / 2 / T), y0 = Math.floor(fy - H / 2 / T), y1 = Math.floor(fy + H / 2 / T);
    for (let ty = y0; ty <= y1 && tiles; ty++) for (let tx = x0; tx <= x1; tx++) {
      const px = W / 2 + (tx - fx) * T, py = H / 2 + (ty - fy) * T;
      const own = this.mmImgs.get(`${z}/${tx}/${ty}`);
      if (own && own.bmp) { const im = this.mmTile(z, tx, ty); g.drawImage(im, px, py, T, T); continue; }
      // nearest loaded ancestor (up to 5 zooms up), scaled, while this one loads; keep a coarse z-3 tile coming so
      // the map is never an empty dark circle while flying fast
      let drawn = false;
      for (let d = 1; d <= 5 && !drawn; d++) {
        const k = `${z - d}/${tx >> d}/${ty >> d}`;
        const p = this.mmImgs.get(k);
        if (p && p.bmp) {
          const sz = 256 >> d, m = (1 << d) - 1;
          g.drawImage(p.bmp, (tx & m) * sz, (ty & m) * sz, sz, sz, px, py, T, T);
          this.mmImgs.delete(k); this.mmImgs.set(k, p);     // keep it in the LRU
          drawn = true;
        }
      }
      const zc = Math.max(11, z - 3);
      if (!drawn && zc < z) this.mmTile(zc, tx >> (z - zc), ty >> (z - zc));   // coarse cover first (shared by many tiles)
      this.mmTile(z, tx, ty);
    }
    // route overlay (train / canoe)
    const route = v?.kind === 'train' ? v.route : v?.kind === 'canoe' || v?.kind === 'steamboat' ? v.route : null;
    const toPx = (pe, pn) => {
      const [la, lo] = fromEnu(pe, pn);
      const ss = Math.sin((la * Math.PI) / 180);
      return [W / 2 + (((lo + 180) / 360) * nTiles - fx) * T, H / 2 + ((0.5 - Math.log((1 + ss) / (1 - ss)) / (4 * Math.PI)) * nTiles - fy) * T];
    };
    if (v?.net) { this.drawRailMap(g, v, toPx, W, H, T); }
    else if (route) {
      g.strokeStyle = route.name === 'rail' ? '#ffd166' : '#7fd3ff'; g.lineWidth = 2; g.beginPath();
      const near = route.nearest(e, n, v.hint ?? -1);
      const i0 = Math.max(0, near.i - 300), i1 = Math.min(route.n - 1, near.i + 300);
      for (let i = i0; i <= i1; i++) { const [px, py] = toPx(route.e[i], route.no[i]); i === i0 ? g.moveTo(px, py) : g.lineTo(px, py); }
      g.stroke();
    }
    // vehicle arrow
    const hd = v ? v.heading : Math.atan2(this.camera.getWorldDirection(new THREE.Vector3()).x, -this.camera.getWorldDirection(new THREE.Vector3()).z);
    g.save(); g.translate(W / 2, H / 2); g.rotate(hd);
    g.fillStyle = '#ff4d4d'; g.strokeStyle = '#fff'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(0, -11); g.lineTo(7, 8); g.lineTo(0, 4); g.lineTo(-7, 8); g.closePath(); g.fill(); g.stroke();
    g.restore();
    g.fillStyle = 'rgba(0,0,0,0.55)'; g.fillRect(4, 4, 18, 18); g.fillStyle = '#fff'; g.font = 'bold 13px system-ui'; g.fillText('N', 8, 18);
  }

  // track map on the minimap: every track in view (grey; newly detected tracks dashed), the path ahead (yellow), the
  // next facing switch (white ring) with the leg it is lined for (green) and the other leg (red)
  drawRailMap(g, v, toPx, W, H) {
    const net = v.net, R = Math.max(W, H) * 0.75;
    g.lineCap = 'round';
    const inView = (p) => p[0] > -20 && p[0] < W + 20 && p[1] > -20 && p[1] < H + 20;
    const stroke = (pts, color, w, dash) => {
      g.strokeStyle = color; g.lineWidth = w; g.setLineDash(dash || []); g.beginPath();
      let on = false;
      for (const q of pts) { const p = toPx(q[0], q[1]); if (!inView(p)) { on = false; continue; } on ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]); on = true; }
      g.stroke(); g.setLineDash([]);
    };
    for (const e of net.edges.values()) {
      const m = e.pts[(e.pts.length / 2) | 0];
      if (Math.hypot(m[0] - v.e, m[1] - v.n) > e.len / 2 + R * 8) continue;
      stroke(e.pts, e.review ? 'rgba(255,170,60,0.8)' : 'rgba(225,225,225,0.85)', 2, e.review ? [4, 3] : null);
    }
    const r = v.route, near = r.nearest(v.e, v.n), ahead = [];
    for (let i = near.i; i >= 0 && i < r.n && ahead.length < 260; i += v.dir > 0 ? 1 : -1) ahead.push([r.e[i], r.no[i]]);
    stroke(ahead, '#ffd166', 3.5);
    const sw = v.switchInfo?.();
    if (sw) {
      const s = net.switches.get(sw.node), nd = net.nodes.get(sw.node);
      const legPts = (id) => { const e = net.edges.get(id); const p = e.a === sw.node ? e.pts : e.pts.slice().reverse(); return p.slice(0, 40); };
      const other = s.legs.find((id) => id !== sw.linedLeg);
      stroke(legPts(other), '#ff5a4d', 3);
      stroke(legPts(sw.linedLeg), '#3ddc84', 4);
      const p = toPx(nd[0], nd[1]);
      g.strokeStyle = '#fff'; g.lineWidth = 2.5; g.beginPath(); g.arc(p[0], p[1], 7, 0, Math.PI * 2); g.stroke();
    }
  }

  // next-switch indicator for the train: distance, which way it is lined, and what is to the left / right
  railHud(v) {
    const el = $('#railHud');
    const sw = v?.switchInfo?.();
    if (!sw) { el.hidden = true; return; }
    el.hidden = false;
    const side = (k) => { const L = sw[k]; const on = sw.lined === k; return `<span class="rs ${on ? 'on' : ''}">${k === 'left' ? '◀ A' : ''} ${L.straight ? 'straight' : 'diverge'}: ${L.label} ${k === 'right' ? 'D ▶' : ''}</span>`; };
    el.innerHTML = `<b>Next switch ${Math.round(sw.d)} m</b>${sw.turnout ? ` · No. ${Math.round(sw.turnout)} (est.)` : ''}${sw.detected ? ' · detected' : ''}`
      + `<div>${side('left')} ${side('right')}</div><div class="sub">${sw.locked ? `Lined ${sw.lined}: too close to change` : `Lined ${sw.lined} · A/← or D/→ to choose before ${45} m`}</div>`;
  }

  // minimap tiles: fetched with a small concurrency limit and decoded off the main thread (ImageBitmap)
  mmTile(z, x, y) {
    const k = `${z}/${x}/${y}`;
    let e = this.mmImgs.get(k);
    if (e) { this.mmImgs.delete(k); this.mmImgs.set(k, e); return e.bmp; }
    if ((this.mmActive || 0) >= 4) return null;
    e = { bmp: null };
    this.mmImgs.set(k, e);
    this.mmActive = (this.mmActive || 0) + 1;
    fetch(BASE + this.manifest.layers.aerial.url.replace('{z}', z).replace('{x}', x).replace('{y}', y))
      .then((r) => (r.ok && r.headers.get('X-Placeholder') !== 'retry' ? r.blob() : Promise.reject(new Error(r.status))))
      .then((b) => createImageBitmap(b))
      .then((bmp) => { e.bmp = bmp; })
      .catch(() => { setTimeout(() => { if (this.mmImgs.get(k) === e && !e.bmp) this.mmImgs.delete(k); }, 15000); })
      .finally(() => { this.mmActive--; });
    while (this.mmImgs.size > 64) {
      const first = this.mmImgs.keys().next().value;
      this.mmImgs.get(first).bmp?.close?.();
      this.mmImgs.delete(first);
    }
    return null;
  }

  // ---------------------------------------------------------------- loop / API
  render() {
    this.sky.position.copy(this.camera.position);
    this.retro.update();   // reflective signs in the car's headlights (retro.js)
    this.renderer.render(this.scene, this.camera);
  }

  loop() {
    let last = performance.now();
    const tick = (now) => {
      this.raf = requestAnimationFrame(tick);
      const dt = clamp((now - last) / 1000, 0, 0.05);
      last = now;
      this.fpsAcc += dt; this.fpsN++;
      if (this.fpsAcc > 0.5) { this.fps = this.fpsN / this.fpsAcc; this.fpsAcc = 0; this.fpsN = 0; }
      if (this.paused) return;
      this.step(dt);
      this.render();
      if (this.frameNo % 3 === 0) this.updateHUD();
    };
    this.raf = requestAnimationFrame(tick);
  }

  pendingTiles() {
    return this.terrain.pending() + this.vec.active + this.bld.pending() + this.trees.pending() + this.roads.pending +
      (this.objLayers || []).reduce((a, L) => a + L.pending(), 0) + (this.brg ? this.brg.pending() : 0);
  }

  api() {
    const app = this;
    return {
      app,
      pause() { app.paused = true; },
      resume() { app.paused = false; },
      advance(seconds, dt = 1 / 30) {
        const n = Math.max(1, Math.round(seconds / dt));
        const t0 = performance.now();
        for (let i = 0; i < n; i++) app.step(dt);
        const t1 = performance.now();
        app.render();
        if (window.__sync) app.renderer.getContext().finish();
        const t2 = performance.now();
        app.updateHUD();
        const t3 = performance.now();
        if (t3 - t0 > 1000) (window.__slow ||= []).push(`advance step ${(t1 - t0).toFixed(0)} render ${(t2 - t1).toFixed(0)} hud ${(t3 - t2).toFixed(0)} ms`);
        return app.state();
      },
      // keep selecting / loading tiles (without advancing the clock) until nothing is pending
      async waitIdle(timeoutMs = 20000) {
        const t0 = performance.now();
        let quiet = 0;
        while (performance.now() - t0 < timeoutMs) {
          app.updateWorld();
          if (app.pendingTiles() === 0) { if (++quiet >= 1) break; } else quiet = 0;
          await new Promise((r) => setTimeout(r, 60));
        }
        app.updateWorld();
        app.render();
        app.updateHUD();
        return app.pendingTiles();
      },
      tour(name) { return app.startTour(name); },
      vehicle(kind) { app.stopTour(); app.setVehicle(kind); return app.state(); },
      freeView(o) { app.stopTour(); app.startFree(o || {}); app.updateFree(0, { throttle: 0, steer: 0, throttleDelta: 0 }); return app.state(); },
      rings() { return { ...app.rings }; },
      landmarks() { app.landmarks?.update(0); return app.landmarks ? app.landmarks.info() : []; },
      landmark(id) { return app.goLandmark(id); },
      teleport(id) { const p = app.manifest.places.find((q) => q.id === id); if (p) app.teleport(p); return !!p; },
      setInput(inp) { app.input.scripted = inp ? { throttle: 0, steer: 0, pitch: 0, roll: 0, yaw: 0, throttleDelta: 0, brake: false, ...inp } : null; },
      settings(s) { Object.assign(app.settings, s); app.applySettings(); return app.settings; },
      // material ground (ground.js / material.js): mode, package, tile stats; set({mode:'material'|'shaded'}) switches live
      ground(o) {
        const g = app.ground;
        if (o?.mode && o.mode !== 'aerial' && app.groundMode !== 'aerial') { app.groundMode = o.mode; if (g) g.enabled = o.mode === 'material'; }
        return { mode: app.groundMode, base: g ? g.map.base : null, index: !!g?.map.index,
          stats: g ? { ...g.map.stats, archivesResident: [...g.map.archives.values()].filter((a) => a.state === 'ready').length, tilesResident: g.map.tiles.size } : null,
          drawnWithClasses: [...app.terrain.tiles.values()].filter((t) => t.mesh?.parent && t.groundSrc).length,
          drawn: app.terrain.stats.drawn };
      },
      state() { return app.state(); },
      // rail network test helpers: graph summary, put the train on a piece of track, pick the next switch's leg
      rail() {
        const v = app.vehicle, net = app.railnet;
        if (!net) return null;
        const out = { edges: net.edges.size, switches: net.switches.size, ends: net.ends.length, bridges: net.doc.bridges.length, stats: net.stats };
        if (v?.net) Object.assign(out, { edge: v.edgeHere(), s: v.s, dir: v.dir, speed: v.speed, e: v.e, n: v.n, segs: v.path.segs.map((x) => x.id), next: v.switchInfo() });
        return out;
      },
      railSpawn(id, s, dir = 1) { const v = app.vehicle; if (!v?.net) return null; v.spawnOnEdge(id, s, dir); app.updateWorld(); return app.api().rail(); },
      railChoose(side) { const v = app.vehicle; return v?.net ? v.choose(side) : false; },
      stats() { return app.statsDoc(); },
      gauges() { return app.gauges ? { ...app.gauges } : null; },
      santa(o = {}) {
        if (app.vehicle?.kind !== 'santa') { app.stopTour(); app.setVehicle('santa'); }
        const s = app.vehicle;
        if (o.demo !== undefined) s.setAutopilot(o.demo);
        if (o.cam) app.camMode = o.cam;
        if (o.present) s.dropPresent();
        if (o.at) { s.autopilot = false; Object.assign(s, { e: o.at.e, n: o.at.n, heading: o.at.heading ?? s.heading, speed: o.at.speed ?? 38, onGround: false, pitch: 0, roll: 0 }); s.y = app.terrain.height(s.e, s.n, 200) + (o.at.agl ?? 90); s.chain.reset(s.e, s.n, s.y, s.heading); }
        return { autopilot: s.autopilot, apIdx: s.apIdx, onGround: s.onGround, agl: s.agl(), speed: s.speed, cam: app.camMode,
          members: s.chain.members.map((m) => ({ e: m.e, n: m.n, y: m.y, heading: m.heading, roll: m.roll, row: m.row })),
          sleigh: { ...s.chain.sleigh }, chain: s.chain.chainStats(), slack: s.slack, presents: s.presents.length,
          phase: s.phase, gps: s.gpsStatus ? { ...s.gpsStatus } : null, houses: s.houses.length, lastLanding: s.lastLanding || null, lead: { e: s.e, n: s.n, heading: s.heading } };
      },
      runway(end) { app.runwayEnd = end === '28' ? '28' : '10'; if (app.vehicle?.kind === 'plane') app.respawn(); return app.runwayEnd; },
      objects() { return app.objectsInView(); },
      events(id, o) { return app.recurring.api(id, o); },
      lonePineDay(o) { if (o === false) { app.stopTour(); return app.lonePineDay.stop(); } app.lonePineDay.start(o || {}); return app.lonePineDay.state(); },
      campingForHunger(o) { if (o === false) { app.stopTour(); app.campingForHunger.stop(); } else if (o) app.campingForHunger.start(o); return app.campingForHunger.state(); },
      date(iso) { if (iso) app.simDate.set(iso); return { iso: app.simDate.iso(), weekday: app.simDate.weekday(), doy: app.simDate.doy(), label: app.simDate.label() }; },
      gas() { return app.gas ? { ...app.gas.stats, visible: app.gas.group.visible, stations: app.gas.list() } : null; },
      bridges() { return app.brg ? { loaded: app.brg.stats2(), resident: app.brg.tiles.size } : null; },
      deckAt(e, n, y) { const d = app.brg?.deckAt(e, n, null, y); return d ? { y: d.y, src: d.b.src, name: d.b.name, onDeck: !!d.onDeck } : null; },
      hud() { app.updateHUD(); return { place: $('#place').textContent, elev: $('#elev').textContent, coords: $('#coords').textContent, speed: $('#speed').textContent, line: $('#vehLine').textContent }; },
    };
  }

  state() {
    const v = this.vehicle;
    // ground: top surface at the point (any deck); surface: what the vehicle itself rides (3 m deck rule from its y)
    return v ? { vehicle: v.kind, e: v.e, n: v.n, y: v.y, ground: this.terrain.height(v.e, v.n, NaN), surface: this.terrain.height(v.e, v.n, v.y), speed: v.speed, heading: v.heading,
      onGround: v.onGround, clock: this.clock, tour: this.tourState?.name || null, seg: this.tourState?.i ?? null }
      : { vehicle: null, clock: this.clock, mode: this.mode, free: this.mode === 'free' ? { ...this.free } : null };
  }

  statsDoc() {
    const info = this.renderer.info;
    return { contextLost: this.contextLost || 0, textures: info.memory.textures, terrainTex: [...this.terrain.tiles.values()].filter((t) => t.tex).length,
      terrain: { ...this.terrain.stats, resident: this.terrain.tiles.size, pending: this.terrain.pending() },
      vec: { ...this.vec.stats }, bld: { ...this.bld.stats }, tree: { ...this.trees.stats }, forest: this.forest ? { ...this.forest.stats } : null,
      furn: this.furn ? { ...this.furn.stats } : null, wire: this.wire ? { ...this.wire.stats } : null, tall: this.tall ? { ...this.tall.stats } : null,
      furnFar: this.furnFar ? { ...this.furnFar.stats } : null, tallFar: this.tallFar ? { ...this.tallFar.stats } : null, rings: { ...this.rings },
      calls: info.render.calls, triangles: info.render.triangles, fps: this.fps,
      fetched: this.terrain.stats.requested + this.terrain.stats.texRequested + this.vec.stats.requested + this.bld.stats.requested + this.trees.stats.requested,
      resident: this.terrain.tiles.size + this.vec.tiles.size + this.bld.tiles.size + this.trees.tiles.size +
        (this.objLayers || []).reduce((a, L) => a + L.tiles.size, 0) };
  }

  // objects of each type whose position is inside the camera frustum and within 1.5 km (furniture) / 10 km (tall)
  objectsInView() {
    const out = {};
    const fr = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse));
    const p = new THREE.Vector3();
    const cam = this.camera.position;
    for (const L of [this.furn, this.furnFar, this.tall, this.tallFar]) {
      if (!L) continue;
      for (const t of L.tiles.values()) {
        if (!t.obj || !t.data?.o) continue;
        for (const o of t.data.o) {
          const [typ, e, n, gz, , hdm, conf] = o;
          if (typ === 'stop' && conf === 2 && !this.settings.inferredStops) continue;
          p.set(e, this.terrain.height(e, n, gz / 10) + hdm / 20, -n);
          if (p.distanceTo(cam) > (L.name === 'tall' ? 30000 : L.far ? 6000 : 1500) || !fr.containsPoint(p)) continue;
          const k = (L.far ? 'far:' : '') + typ + (conf === 2 ? ':inferred' : '');
          out[k] = (out[k] || 0) + 1;
        }
      }
    }
    if (this.wire) out.wireSpans = [...this.wire.tiles.values()].reduce((a, t) => a + (t.nSpans || 0), 0);
    return out;
  }
}

function fmtHour(h) {
  const hh = Math.floor(h), mm = Math.round((h - hh) * 60);
  const ap = hh >= 12 ? 'PM' : 'AM';
  return `${((hh + 11) % 12) + 1}:${String(mm).padStart(2, '0')} ${ap} ET`;
}

const app = new App();

// hide the mouse cursor after 2.5 s without movement; any mouse move shows it again right away
(function idleCursor(delay = 2500) {
  const root = document.documentElement;
  let t = 0;
  const wake = () => { root.classList.remove('idle-cursor'); clearTimeout(t); t = setTimeout(() => root.classList.add('idle-cursor'), delay); };
  addEventListener('mousemove', wake, { passive: true });
  addEventListener('mousedown', wake, { passive: true });
  wake();
})();
app.init().catch((e) => {
  console.error(e);
  const el = document.getElementById('fatal');
  el.hidden = false;
  el.textContent = 'Could not start: ' + e.message;
});
