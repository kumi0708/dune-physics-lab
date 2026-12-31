import './style.css';
import * as THREE from 'three';
import { SandField, DEFAULT_SAND } from './sand/SandField.js';
import { Ejecta } from './sand/Ejecta.js';
import { buildMacro, createDuneFunction, fillDunes, WIND_X, WIND_Z } from './sand/dunes.js';
import { Vehicle } from './vehicle/Vehicle.js';
import { Environment, TIMES } from './render/env.js';
import { TerrainView } from './render/terrain.js';
import { Effects } from './render/effects.js';
import { CarModel } from './render/carModel.js';
import { CameraRig, CAMERAS } from './render/cameraRig.js';
import { Gates } from './render/gates.js';
import { createSandTextures } from './render/textures.js';
import { TrackMap } from './render/trackMap.js';
import { Post } from './render/post.js';
import { Volume } from './render/volume.js';
import { ShaderView } from './shader/ShaderView.js';
import { Input } from './game/input.js';
import { Sound } from './game/audio.js';
import { Hud, formatTime } from './game/hud.js';
import { Race } from './game/race.js';
import { t, setLang } from './game/i18n.js';
import { Autopilot, createWaypoints, findPath } from './game/course.js';

const TICK = 1 / 60;
const BEST_KEY = 'wadachi.best';
const VIEWS = 4; // 砂、締まり、斜度、流動
const RENDERS = ['mesh', 'shader', 'split'];
const $ = (s) => document.querySelector(s);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

class Game {
  async init() {
    await Promise.all([document.fonts.load('700 20px "Barlow Condensed"'), document.fonts.load('500 20px "Barlow Condensed"')]).catch(() => {});
    await wait(30);

    // 砂丘
    this.duneFn = createDuneFunction(7);
    const macro = buildMacro(this.duneFn);
    this.field = new SandField({ macro });
    fillDunes(this.field.S, this.field.n, this.field.cell, this.duneFn, macro);
    this.pristine = this.field.S.slice();
    this.field.clearState();
    this.points = createWaypoints(this.field);
    this.ejecta = new Ejecta(this.field);
    this.car = new Vehicle(this.field, this.ejecta);

    // 描画
    const canvas = $('#view');
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.toneMapping = THREE.NoToneMapping; // 現像は Post で行う
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.pixelRatio = Math.min(devicePixelRatio, 1.5);
    this.maxRatio = this.pixelRatio;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(56, 1, 0.2, 5000);
    this.textures = createSandTextures(this.renderer);
    this.track = new TrackMap(this.renderer);
    this.ejecta.onLand = (x, z, v) => this.track.splat(x, z, v);
    this.env = new Environment(this.scene, this.field, this.textures);
    this.terrain = new TerrainView(this.renderer, this.scene, this.field, this.env, this.textures, this.track);
    this.fx = new Effects(this.scene, this.field, this.env, this.terrain, this.ejecta);
    this.model = new CarModel(this.scene, this.textures, this.env);
    this.gates = new Gates(this.scene, this.field);
    this.rig = new CameraRig(this.camera, this.field, canvas);
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.post = new Post(this.renderer);
    this.post.env = this.env;
    this.post.volume = new Volume(this.env, this.terrain, this.fx);
    this.setTime('dawn');

    this.input = new Input();
    this.sound = new Sound();
    this.hud = new Hud(this.field);
    this.pilot = new Autopilot(this.car, 0.85);
    this.pose = {
      pos: new THREE.Vector3(), quat: new THREE.Quaternion(), len: [0, 0, 0, 0], spin: [0, 0, 0, 0],
      a: this.#blankPose(), b: this.#blankPose(),
    };
    this.view = 0;
    this.acc = 0;
    this.frameMs = 16;
    this.#bind();
    addEventListener('resize', () => this.resize());
    this.resize();
    this.toTitle();
    this.setRender(RENDERS.includes(new URLSearchParams(location.search).get('view')) ? new URLSearchParams(location.search).get('view') : 'mesh');
    this.last = performance.now();
    this.renderer.setAnimationLoop((t) => this.frame(t));
  }

  #blankPose() {
    return { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), len: [0, 0, 0, 0], spin: [0, 0, 0, 0] };
  }

  #bind() {
    const act = {
      rally: () => this.startRally(),
      free: () => this.startFree(),
      resume: () => this.pause(false),
      title: () => this.toTitle(),
      lab: () => this.toggleLab(),
      'reset-sand': () => { this.resetSand(); this.hud.toast(t('sandReset')); },
    };
    document.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.act) act[b.dataset.act]();
      if (b.dataset.view) this.setView(+b.dataset.view);
      if (b.dataset.time) this.setTime(b.dataset.time);
      if (b.dataset.render) this.setRender(b.dataset.render);
      if (b.dataset.lang) this.chooseLang(b.dataset.lang);
      b.blur();
    });
    const playing = (fn) => () => { if (this.state === 'race' || this.state === 'free') fn(); };
    const I = this.input;
    I.on('KeyR', playing(() => this.recover()));
    I.on('KeyC', playing(() => {
      this.rig.mode = (this.rig.mode + 1) % CAMERAS.length;
      this.hud.toast(t('camera', t(CAMERAS[this.rig.mode])), 1.2);
    }));
    I.on('KeyV', playing(() => {
      if (this.renderMode === 'shader') this.hud.toast(t('viewMeshOnly'), 2.4);
      else this.setView((this.view + 1) % VIEWS, true);
    }));
    I.on('KeyG', playing(() => {
      this.car.tractionControl = !this.car.tractionControl;
      this.hud.toast(this.car.tractionControl ? t('tcOn') : t('tcOff'), 1.6);
    }));
    I.on('KeyF', playing(() => {
      this.car.diffLock = !this.car.diffLock;
      this.hud.toast(this.car.diffLock ? t('lockOn') : t('lockOff'), 1.6);
    }));
    const bar = (d) => playing(() => this.setPressure(this.car.tirePressure + d));
    I.on('KeyQ', bar(-0.2));
    I.on('KeyE', bar(0.2));
    I.on('KeyT', playing(() => {
      const keys = Object.keys(TIMES);
      this.setTime(keys[(keys.indexOf(this.env.key) + 1) % keys.length]);
    }));
    I.on('KeyB', () => {
      this.setRender(RENDERS[(RENDERS.indexOf(this.renderMode) + 1) % RENDERS.length]);
      this.hud.toast(t(`${this.renderMode}Name`), 1.8);
    });
    this.#bindSplit();
    I.on('KeyL', playing(() => this.toggleLab()));
    I.on('KeyM', () => this.hud.toast(this.sound.toggle() ? t('muted') : t('unmuted'), 1));
    I.on('Escape', () => {
      if (this.state === 'pause') this.pause(false);
      else if (this.state === 'race' || this.state === 'free') this.pause(true);
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && (this.state === 'race' || this.state === 'free')) this.pause(true);
    });
    for (const el of document.querySelectorAll('#lab input')) {
      el.addEventListener('input', () => {
        const k = el.dataset.key;
        if (k === 'pressure') this.setPressure(+el.value);
        else this.field.p[k] = +el.value;
        if (k === 'reposeDeg' || k === 'moisture') this.wakeAround();
        this.syncLab();
      });
    }
    this.syncLab();
  }

  /** 描き方を選ぶ。シェーダー版は初めて選んだときに準備する */
  async setRender(mode) {
    this.renderMode = mode;
    document.querySelectorAll('#renders button').forEach((b) => b.classList.toggle('on', b.dataset.render === mode));
    $('#renderNote').textContent = t(`${mode}Note`);
    const url = new URL(location.href);
    if (mode === 'mesh') url.searchParams.delete('view'); else url.searchParams.set('view', mode);
    history.replaceState(null, '', url);
    if (mode !== 'mesh' && !this.shader) {
      this.hud.toast(t('preparing'), 6);
      try {
        this.shader = new ShaderView($('#shader'), this.field);
        this.resize();
        await this.shader.ready;
      } catch (e) {
        console.error(e);
        this.shaderFailed = true;
      }
    }
    if (this.shaderFailed && this.renderMode !== 'mesh') {
      this.renderMode = 'mesh';
      this.hud.toast(t('shaderFailed'), 4);
      return this.setRender('mesh');
    }
    this.frameMs = 16;
    this.adaptWait = 90;
    if (this.shader?.ok) this.shader.cut = true;
    this.#showRender();
  }

  #showRender() {
    const on = this.renderMode !== 'mesh' && !!this.shader?.ok, split = on && this.renderMode === 'split';
    $('#shader').hidden = !on;
    $('#split').hidden = !split;
    const at = this.splitAt ?? 50;
    $('#shader').style.clipPath = split ? `inset(0 0 0 ${at}%)` : '';
    $('#split').style.left = `${at}%`;
    $('#split').setAttribute('aria-valuenow', Math.round(at));
  }

  #bindSplit() {
    const el = $('#split');
    const move = (at) => { this.splitAt = Math.max(5, Math.min(95, at)); this.#showRender(); };
    el.addEventListener('keydown', (e) => { // 境目を選んでいる間は、矢印キーを車へ渡さない
      const d = { ArrowLeft: -4, ArrowRight: 4 }[e.code];
      if (!d) return;
      e.preventDefault();
      e.stopPropagation();
      move((this.splitAt ?? 50) + d);
    });
    el.addEventListener('pointerup', () => el.blur());
    el.addEventListener('pointerdown', (e) => el.setPointerCapture(e.pointerId));
    el.addEventListener('pointermove', (e) => { if (el.hasPointerCapture(e.pointerId)) move((e.clientX / innerWidth) * 100); });
  }

  syncLab() {
    const p = this.field.p;
    const val = { reposeDeg: p.reposeDeg, moisture: p.moisture, wind: p.wind, pressure: this.car.tirePressure };
    const fmt = {
      reposeDeg: (v) => `${v.toFixed(1)}°`, moisture: (v) => `${Math.round(v * 100)}%`,
      wind: (v) => `${Math.round(v * 20)} m/s`, pressure: (v) => `${v.toFixed(1)} bar`,
    };
    for (const el of document.querySelectorAll('#lab input')) {
      const k = el.dataset.key;
      el.value = val[k];
      el.parentElement.querySelector('output').textContent = fmt[k](val[k]);
    }
    const u = this.terrain.uniforms;
    u.uMoist.value = p.moisture;
    u.uWindPower.value = p.wind;
    u.uRepose.value = Math.tan(((p.reposeDeg + p.staticExtraDeg) * Math.PI) / 180);
    document.querySelectorAll('#views button').forEach((b) => b.classList.toggle('on', +b.dataset.view === this.view));
    document.querySelectorAll('#times button').forEach((b) => b.classList.toggle('on', b.dataset.time === this.env.key));
    $('#legend').textContent = t(`legend${this.view}`);
  }

  /** 安息角や湿り気を変えたとき、周囲の斜面を計算し直す */
  wakeAround() {
    const f = this.field;
    const bx = Math.floor((this.car.pos[0] / f.cell + f.half) / 32);
    const bz = Math.floor((this.car.pos[2] / f.cell + f.half) / 32);
    for (let j = -14; j <= 14; j++) {
      for (let i = -14; i <= 14; i++) {
        const x = bx + i, z = bz + j;
        if (x >= 0 && z >= 0 && x < f.bn && z < f.bn) f.awake[z * f.bn + x] = 24;
      }
    }
  }

  setPressure(v) {
    this.car.tirePressure = Math.round(Math.max(0.5, Math.min(2.4, v)) * 10) / 10;
    this.syncLab();
  }

  setView(v, toast) {
    this.view = v;
    this.terrain.uniforms.uView.value = v;
    if (toast) this.hud.toast(t('showing', t(`view${v}`)), 1.2);
    this.syncLab();
  }

  setTime(key) {
    this.env.setTime(key);
    // 空と砂だけのシーンから反射用の環境マップを作る
    const s = new THREE.Scene();
    s.add(this.env.sky);
    this.env.sky.material.uniforms.uProbe.value = 1;
    const old = this.envTarget;
    this.envTarget = this.pmrem.fromScene(s, 0.02, 0.1, 100);
    this.scene.environment = this.envTarget.texture;
    this.env.sky.material.uniforms.uProbe.value = 0;
    this.scene.add(this.env.sky);
    old?.dispose();
    if (this.hud) this.syncLab();
  }

  toggleLab() {
    const l = $('#lab');
    l.hidden = !l.hidden;
  }

  setState(s) {
    this.state = s;
    document.body.dataset.state = s;
  }

  resetSand() {
    this.field.S.set(this.pristine);
    this.field.clearState();
    this.ejecta.clear();
    this.fx.clear();
    this.hud.clearTrail();
    this.track.clear();
    this.shader?.clearTracks();
    this.terrain.uploadAll();
    for (const w of this.car.wheels) w.displaced = w.digVol = 0;
    if (this.state === 'free') this.placeAt(this.car.pos[0], this.car.pos[2], this.car.heading);
  }

  placeAt(x, z, heading) {
    this.car.place(x, z, heading);
    this.capture(this.pose.b);
    this.capture(this.pose.a);
    this.rig.snap(this.car);
  }

  startPoint() {
    const p = this.points[0];
    const path = findPath(this.field, p, this.points[1]);
    const q = path[Math.min(3, path.length - 1)];
    return { x: p.x, z: p.z, heading: Math.atan2(q.x - p.x, q.z - p.z), path };
  }

  #showBest() {
    const best = +localStorage.getItem(BEST_KEY);
    $('#best').textContent = best ? t('best', formatTime(best)) : '';
  }

  /** 利用者が言語を選んだとき。文字を組み立てて出している所も書き直す */
  chooseLang(lang) {
    setLang(lang, true);
    $('#renderNote').textContent = t(`${this.renderMode}Note`);
    this.#showBest();
    this.syncLab();
    this.hud.toast('', 0);
    this.hud.el.toast.classList.remove('on');
  }

  toTitle() {
    this.race = null;
    document.body.dataset.mode = 'title';
    this.setState('title');
    $('#lab').hidden = true;
    this.hud.el.count.textContent = '';
    this.setView(0);
    this.#showBest();
    const s = this.startPoint();
    this.placeAt(s.x, s.z, s.heading);
    this.demo = 1;
    this.pilot.setPath(s.path);
    this.rig.title = true;
    this.rig.first = true;
  }

  #begin(mode) {
    this.sound.start();
    this.resetSand();
    Object.assign(this.field.p, DEFAULT_SAND);
    this.car.tractionControl = true;
    this.car.diffLock = false;
    this.setPressure(1.2);
    document.body.dataset.mode = mode;
    this.rig.title = false;
    this.rig.mode = 0;
    const s = this.startPoint();
    this.placeAt(s.x, s.z, s.heading);
    this.stats = { top: 0, air: 0, jump: 0 };
    this.outside = 0;
    this.stuck = 0;
  }

  startRally() {
    this.setState('race');
    this.#begin('race');
    this.race = new Race(this.field, this.points);
    this.countdown = 3.2;
    this.lastCount = 4;
  }

  startFree() {
    this.setState('free');
    this.race = null;
    this.#begin('free');
    this.countdown = 0;
    this.hud.el.count.textContent = '';
    $('#lab').hidden = innerWidth < 860;
    this.hud.toast(t('freeHint'), 3.5);
  }

  pause(on) {
    if (on) {
      this.resumeTo = this.state;
      this.setState('pause');
      $('#pause .primary').focus();
    } else this.setState(this.resumeTo);
  }

  recover() {
    if (this.countdown > 0.2) return;
    const [x, , z] = this.car.pos;
    if (this.race) {
      this.race.recover();
      this.hud.toast(t('recovered'));
      this.race.route({ x, z });
      const p = this.race.path[Math.min(3, this.race.path.length - 1)];
      this.placeAt(x, z, Math.atan2(p.x - x, p.z - z));
    } else this.placeAt(x, z, this.car.heading);
    this.stuck = 0;
  }

  finish() {
    const r = this.race;
    this.sound.beep(880, 0.5);
    const best = +localStorage.getItem(BEST_KEY) || Infinity;
    const fresh = r.time < best;
    if (fresh) localStorage.setItem(BEST_KEY, r.time);
    $('#medal').textContent = t(r.medal ? r.medal.key : 'finished');
    $('#rTime').textContent = formatTime(r.time);
    const rows = [
      [t('bestTime'), fresh ? t('newBest') : formatTime(best)],
      [t('recoveryPenalty'), r.penalty ? `+${t('seconds', r.penalty)}` : t('none')],
      [t('topSpeed'), `${Math.round(this.stats.top * 3.6)} km/h`],
      [t('longestJump'), t('seconds', this.stats.jump.toFixed(1))],
      [t('sandMoved'), `${this.field.stats.moved.toFixed(1)} m³`],
    ];
    $('#rList').replaceChildren(...rows.map(([a, b]) => {
      const d = document.createElement('div');
      d.append(Object.assign(document.createElement('dt'), { textContent: a }), Object.assign(document.createElement('dd'), { textContent: b }));
      return d;
    }));
    this.setState('result');
    Object.assign(this.car.input, { throttle: 0, brake: 0.6, steer: 0, handbrake: 0 });
    $('#lab').hidden = true;
    this.rig.title = true;
    $('#result .primary').focus();
  }

  capture(p) {
    const c = this.car;
    p.pos.fromArray(c.pos);
    p.quat.fromArray(c.quat);
    c.wheels.forEach((w, i) => { p.len[i] = w.len; p.spin[i] = w.spin; });
  }

  tick() {
    const { car, field } = this;
    const I = car.input;
    if (this.state === 'title') {
      this.pilot.update(TICK);
      const w = this.points[this.demo % this.points.length];
      if (Math.hypot(car.pos[0] - w.x, car.pos[2] - w.z) < 12) {
        this.demo++;
        this.pilot.setPath(findPath(field, { x: car.pos[0], z: car.pos[2] }, this.points[this.demo % this.points.length]));
      }
      if (car.up < 0.3 && car.bodyContact > 0.02) this.placeAt(car.pos[0], car.pos[2], car.heading);
    } else if (this.state !== 'result') {
      this.input.read(I);
      if (this.countdown > 0) {
        this.countdown -= TICK;
        I.brake = 0;
        I.throttle = 0;
        I.handbrake = 1;
        const n = Math.ceil(this.countdown - 0.2);
        if (n !== this.lastCount) {
          this.lastCount = n;
          this.hud.el.count.textContent = n > 0 ? n : '';
          this.sound.beep(n > 0 ? 440 : 880, n > 0 ? 0.12 : 0.4);
          if (n === 0) { this.hud.toast(t('start'), 1); this.countdown = 0; }
        }
      }
    }
    this.pose.a.pos.copy(this.pose.b.pos);
    this.pose.a.quat.copy(this.pose.b.quat);
    this.pose.a.len = [...this.pose.b.len];
    this.pose.a.spin = [...this.pose.b.spin];
    car.step(TICK);
    field.step(TICK);
    this.ejecta.step(TICK);
    this.fx.step(TICK, car, field.p.wind);
    this.track.follow(car.pos[0], car.pos[2]);
    this.track.stamp(car);
    this.shader?.step(TICK, car);
    this.capture(this.pose.b);
    if (!car.pos.every(Number.isFinite)) this.placeAt(this.points[0].x, this.points[0].z, 0);
    if (this.state === 'race' || this.state === 'free') this.#rules();
  }

  #rules() {
    const { car, stats } = this;
    stats.top = Math.max(stats.top, Math.abs(car.speed));
    if (car.airTime > stats.jump) stats.jump = car.airTime;

    // 境界の外に出たら少し待って戻す
    if (!this.field.inside(car.pos[0], car.pos[2], 10)) {
      if (this.outside === 0) this.hud.toast(t('outside'), 3.5);
      this.outside += TICK;
      if (this.outside > 5) {
        this.outside = 0;
        const p = this.race ? this.points[(this.race.index - 1) % this.points.length] : this.points[0];
        this.placeAt(p.x, p.z, car.heading + Math.PI);
        if (this.race) {
          this.race.recover();
          this.race.route(p);
        }
      }
    } else this.outside = 0;

    // 埋まったときの助言
    const trying = car.input.throttle > 0.5 || car.input.brake > 0.5;
    this.stuck = trying && Math.abs(car.speed) < 0.7 && !(this.countdown > 0) ? this.stuck + TICK : 0;
    if (this.stuck > 2.5) {
      this.stuck = -6;
      this.hud.toast(car.up < 0.5 ? t('rollover') : t('stuck'), 3.5);
    }

    if (this.race && !(this.countdown > 0)) {
      const e = this.race.update(TICK, car.pos[0], car.pos[2]);
      if (e === 'finish') this.finish();
      else if (e) {
        this.sound.beep(e === 'lap' ? 880 : 660, 0.2);
        this.hud.toast(e === 'lap' ? t('lastLap') : t('passed', (this.race.index - 1) % this.points.length), 1.8);
      }
    }
  }

  frame(now) {
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    if (dt <= 0) return;
    const running = this.state !== 'pause';
    if (running) {
      this.acc = Math.min(this.acc + dt, TICK * 4);
      while (this.acc >= TICK) {
        this.tick();
        this.acc -= TICK;
      }
    }
    this.render(running ? dt : 0);
    this.#adapt(dt);
  }

  render(dt) {
    const p = this.pose;
    const t = this.acc / TICK;
    p.pos.lerpVectors(p.a.pos, p.b.pos, t);
    p.quat.slerpQuaternions(p.a.quat, p.b.quat, t);
    for (let i = 0; i < 4; i++) {
      p.len[i] = p.a.len[i] + (p.b.len[i] - p.a.len[i]) * t;
      p.spin[i] = p.a.spin[i] + (p.b.spin[i] - p.a.spin[i]) * t;
    }
    const wind = this.windVec || (this.windVec = new THREE.Vector2());
    wind.set(WIND_X, WIND_Z).multiplyScalar(this.field.p.wind * 2);
    this.model.update(dt, p, this.car, wind);
    this.env.update(dt, p.pos);
    this.rig.update(dt, p, this.car);
    const cut = this.rig.cut;
    this.rig.cut = false;
    const useShader = this.renderMode !== 'mesh' && this.shader?.ok;
    const useMesh = this.renderMode !== 'shader' || !useShader;
    this.shader?.collect(useMesh);
    if (useMesh) this.#renderMesh(dt, p, cut);
    if (useShader) this.#renderShader(dt, p, cut);
    if (this.state !== 'title') this.hud.update(dt, this.car, this);
    this.sound.update(this.car, this.field.p.wind, this.state === 'race' || this.state === 'free');
  }

  #renderShader(dt, p, cut) {
    const { model, camera } = this;
    model.root.updateMatrixWorld(true);
    const whip = model.whip.localToWorld(new THREE.Vector3(0, 2.1, 0));
    const flagDir = new THREE.Vector3(1, 0, 0).transformDirection(model.flag.matrixWorld).multiplyScalar(0.4);
    const n = this.race && !this.race.finished ? this.race.next : null;
    const far = n ? Math.hypot(camera.position.x - n.x, camera.position.z - n.z) > 12 : false;
    this.shader.render(dt, {
      camera, pose: p, car: this.car, env: this.env, field: this.field, whip, flagDir, cut,
      braking: this.car.brake > 0.1 && this.car.gear > 0,
      gate: n ? [n.x, this.field.heightAt(n.x, n.z), n.z, far ? 1 : 0] : [0, 0, 0, 0],
    });
  }

  #renderMesh(dt, p, cut) {
    this.gates.update(dt, this.race && !this.race.finished ? this.race.next : null, this.race?.after, this.camera);
    this.fx.sync(this.camera);
    this.terrain.uploadDirty();
    this.track.upload();
    this.terrain.uniforms.uCarInv.value.copy(this.model.shared.uCarInvM.value);
    // 走行中は粒のきらめきがブラーで針のように伸びるので、速さに応じて消す
    this.terrain.uniforms.uGlint.value = Math.max(0, 1 - Math.hypot(this.car.vel[0], this.car.vel[2]) / 5);
    this.terrain.update(this.camera);
    this.terrain.renderCarShadow(this.scene, p.pos, this.env.sunDir);
    this.fx.renderLight(this.renderer, this.car, this.env.sunDir);
    this.post.render(this.scene, this.camera, this.model.root.matrixWorld, this.env.viewExposure, dt, cut);
  }

  /** 重い環境では解像度を下げて滑らかさを保つ */
  #adapt(dt) {
    // 画面が隠れている間は描画が間引かれるだけなので、重さの判断に使わない
    if (document.hidden || dt >= 0.09) return;
    this.frameMs += (dt * 1000 - this.frameMs) * 0.03;
    this.adaptWait = (this.adaptWait ?? 120) - 1;
    if (this.adaptWait > 0) return;
    if (this.renderMode !== 'mesh' && this.shader?.ok) {
      // シェーダー版は計算の細かさだけを変える(表示の大きさはそのまま)
      const s = this.shader, max = Math.min(1.25, this.pixelRatio);
      const next = this.frameMs > 21 ? s.scale * 0.88 : this.frameMs < 17.2 && ++s.calm > 240 ? s.scale * 1.08 : 0;
      if (this.frameMs >= 17.2) s.calm = 0;
      if (next && next >= 0.45 && next <= max && next < (s.cap ?? 9)) {
        if (next < s.scale) s.cap = s.scale;
        s.scale = next; s.calm = 0;
        s.resize(innerWidth, innerHeight, this.pixelRatio);
        this.adaptWait = 60;
      }
      return;
    }
    if (this.frameMs > 24 && this.pixelRatio > 0.7) {
      // 一時的な引っかかりかもしれないので 2 回までは元に戻すのを試し、それでも重ければ諦める
      this.adaptDrops = (this.adaptDrops || 0) + 1;
      if (this.adaptDrops > 2) this.maxRatio = Math.max(0.7, this.pixelRatio * 0.85);
      this.pixelRatio = Math.max(0.7, this.pixelRatio * 0.85);
      this.resize();
      this.adaptWait = 90;
    } else if (this.frameMs < 17.2 && this.pixelRatio < this.maxRatio) {
      // 余裕が続くなら少しずつ戻す
      this.adaptUp = (this.adaptUp || 0) + 1;
      if (this.adaptUp > 600) {
        this.adaptUp = 0;
        this.pixelRatio = Math.min(this.maxRatio, this.pixelRatio / 0.85);
        this.resize();
        this.adaptWait = 90;
      }
    } else this.adaptUp = 0;
  }

  resize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(w, h, false);
    this.post.setSize(Math.round(w * this.pixelRatio), Math.round(h * this.pixelRatio));
    this.shader?.resize(w, h, Math.min(devicePixelRatio, 1.5));
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
}

setLang(document.documentElement.lang);
const game = new Game();
window.wadachi = game; // 開発者ツールから状態を確認するため
game.init().catch((e) => {
  console.error(e);
  $('#loading p').textContent = t('noWebgl');
});
