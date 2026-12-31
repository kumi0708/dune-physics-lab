// 砂しぶき(粒の集まり)と、光を受けて立体的に見える砂煙。
import * as THREE from 'three';
import { ENV_GLSL } from './env.js';
import { heightGLSL } from './terrain.js';
import { WIND_X, WIND_Z } from '../sand/dunes.js';

const DUST_MAX = 2400;
const quad = () => {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
};

export class Effects {
  constructor(scene, field, env, terrain, ejecta) {
    this.field = field;
    this.ejecta = ejecta;

    // 1 つの砂の塊を、数十粒の集まりとして描く。飛ぶうちに粒がばらけていく
    const g = quad();
    this.gPos = new THREE.InstancedBufferAttribute(ejecta.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.gVel = new THREE.InstancedBufferAttribute(ejecta.vel, 3).setUsage(THREE.DynamicDrawUsage);
    this.gInfo = new THREE.InstancedBufferAttribute(ejecta.info, 2).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iPos', this.gPos);
    g.setAttribute('iVel', this.gVel);
    g.setAttribute('iInfo', this.gInfo);
    this.grains = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: env.uniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        attribute vec3 iPos, iVel; attribute vec2 iInfo; // 経過時間, 乱数
        varying vec2 vUv; varying vec3 vWorld; varying vec3 vI;
        void main() {
          vec4 mv = viewMatrix * vec4(iPos, 1.0);
          vec2 vv = (mat3(viewMatrix) * iVel).xy;
          float sp = length(vv);
          vec2 dir = sp > 0.2 ? vv / sp : vec2(0.0, 1.0);
          float size = mix(0.045, 0.1, iInfo.y) + iInfo.x * mix(0.12, 0.34, iInfo.y);
          float stretch = 1.0 + min(sp * 0.07, 1.1);
          mv.xy += dir * position.y * size * stretch + vec2(-dir.y, dir.x) * position.x * size;
          vUv = position.xy; vWorld = iPos; vI = vec3(iInfo, size);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vUv; varying vec3 vWorld; varying vec3 vI;
        ${ENV_GLSL}
        float hs(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
        void main() {
          float r = length(vUv);
          if (r > 1.0) discard;
          // 塊の芯は密で、外側は粒がまばらになる
          float dens = (1.0 - r * r) * exp(-vI.x * 2.4);
          float a = 0.0;
          vec2 q = vUv * vI.z / 0.0085 + vI.y * 91.0;
          vec2 id = floor(q), f = fract(q) - 0.5;
          float h = hs(id);
          vec2 o = (vec2(hs(id + 3.1), hs(id + 7.7)) - 0.5) * 0.5;
          float px = fwidth(q.x);
          float dotA = smoothstep(0.42 + px, 0.42 - px, length(f - o) / (0.45 + 0.55 * hs(id + 1.7)));
          float show = step(1.0 - clamp(dens * 0.75, 0.0, 0.9), h);
          float mean = clamp(dens * 0.75, 0.0, 0.9) * 0.34;
          a = mix(dotA * show, mean, smoothstep(0.35, 1.1, px));
          a = max(a, dens * dens * 0.34);
          if (a < 0.01) discard;
          float back = pow(max(dot(normalize(vWorld - cameraPosition), uSunDir), 0.0), 4.0);
          vec3 alb = mix(vec3(0.38, 0.19, 0.08), vec3(0.58, 0.35, 0.18), hs(id + 5.0));
          float round = 0.55 + 0.45 * dot(normalize(vec3(vUv, 0.6)), normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz));
          vec3 c = alb * (uSunColor * (0.62 * round + 0.7 * back) * duneShade(vWorld) + ambientLight(vec3(0, 1, 0)));
          gl_FragColor = vec4(applyFog(c, vWorld, cameraPosition), a);
        }`,
    }));
    this.grains.frustumCulled = false;
    this.grains.renderOrder = 5;
    scene.add(this.grains);

    // 砂煙。濃度の勾配から擬似的な法線を作り、太陽側を明るく、影側を暗くする
    this.count = 0;
    this.p = new Float32Array(DUST_MAX * 4); // xyz, 大きさ
    this.a = new Float32Array(DUST_MAX * 4); // 不透明度, 乱数, 経過割合, 回転
    this.v = new Float32Array(DUST_MAX * 3);
    this.age = new Float32Array(DUST_MAX * 3); // 経過, 寿命, 濃さ
    const d = quad();
    this.dPos = new THREE.InstancedBufferAttribute(this.p, 4).setUsage(THREE.DynamicDrawUsage);
    this.dA = new THREE.InstancedBufferAttribute(this.a, 4).setUsage(THREE.DynamicDrawUsage);
    d.setAttribute('iPos', this.dPos);
    d.setAttribute('iA', this.dA);
    const T = terrain.uniforms;
    this.dustUniforms = {
      ...env.uniforms, uHeight: T.uHeight, uMacro: T.uMacro, uCarDepth: T.uCarDepth, uCarMatrix: T.uCarMatrix,
      tDepth: { value: null }, uInvProj: { value: new THREE.Matrix4() },
    };
    this.dust = new THREE.Mesh(d, new THREE.ShaderMaterial({
      uniforms: this.dustUniforms,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      premultipliedAlpha: true,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      vertexShader: /* glsl */ `
        attribute vec4 iPos; attribute vec4 iA;
        varying vec2 vUv; varying vec3 vWorld; varying vec4 vA; varying vec2 vRot; varying float vSize; varying float vZ;
        void main() {
          vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
          vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          vWorld = iPos.xyz + (right * position.x + up * position.y) * iPos.w;
          vUv = position.xy; vA = iA; vRot = vec2(cos(iA.w), sin(iA.w)); vSize = iPos.w;
          vec4 mv = viewMatrix * vec4(vWorld, 1.0);
          vZ = -mv.z;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vUv; varying vec3 vWorld; varying vec4 vA; varying vec2 vRot; varying float vSize; varying float vZ;
        uniform highp sampler2D tDepth, uCarDepth; uniform mat4 uInvProj, uCarMatrix;
        ${heightGLSL(field)}
        ${ENV_GLSL}
        // 若い煙は細かく渦を巻き、古い煙ほど大きくほどけて穴があく
        float body(vec2 uv) {
          float r = length(uv);
          vec2 q = mat2(vRot.x, vRot.y, -vRot.y, vRot.x) * uv;
          vec2 o = vec2(vA.y, fract(vA.y * 7.13));
          float k = 0.6 + min(vSize, 3.0) * 0.28;
          vec2 w = (texture2D(uNoise, q * 0.10 * k + o + vA.z * 0.05).gb - 0.5) * 0.42;
          float n = texture2D(uNoise, q * 0.14 * k + o + w * 0.55).r * 0.54
                  + texture2D(uNoise, q * 0.40 * k + o * 3.0 + w * 1.1 - vA.z * 0.04).g * 0.28
                  + texture2D(uNoise, q * 0.95 * k + o * 5.0 + w * 1.6).a * 0.18;
          return smoothstep(0.0, 0.8, (1.0 - r * r) * 1.16 - (1.0 - n) * (0.86 + 0.42 * vA.z));
        }
        float carLight(vec3 w) {
          vec3 q = (uCarMatrix * vec4(w, 1.0)).xyz * 0.5 + 0.5;
          if (any(lessThan(q, vec3(0.0))) || any(greaterThan(q, vec3(1.0)))) return 1.0;
          const float O = 0.004;
          return 0.25 * (step(q.z, texture2D(uCarDepth, q.xy + vec2(O, 0.0)).r) + step(q.z, texture2D(uCarDepth, q.xy - vec2(O, 0.0)).r)
            + step(q.z, texture2D(uCarDepth, q.xy + vec2(0.0, O)).r) + step(q.z, texture2D(uCarDepth, q.xy - vec2(0.0, O)).r));
        }
        void main() {
          if (dot(vUv, vUv) > 1.0) discard;
          float b = body(vUv);
          float a = b * vA.x;
          if (a < 0.002) discard;
          // 車体や地面に触れる所で、板の切り口が見えないように薄める
          vec2 size = vec2(textureSize(tDepth, 0));
          ivec2 px = ivec2(gl_FragCoord.xy) * 2;
          vec4 vp = uInvProj * vec4(0.0, 0.0, texelFetch(tDepth, px, 0).r * 2.0 - 1.0, 1.0);
          float gap = -vp.z / vp.w - vZ;
          a *= smoothstep(-0.12 * vSize, 0.55 * vSize + 0.05, gap);
          a *= smoothstep(0.5, 3.0, vZ);
          if (a < 0.002) discard;
          vec3 V = normalize(vWorld - cameraPosition);
          // 手前へふくらんだ形として照らす
          vec3 P = vWorld - V * vSize * b * 0.55;
          vec3 sv = normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz);
          float form = clamp(0.66 + (b - body(vUv + sv.xy * 0.26)) * 1.25 + dot(vUv, sv.xy) * 0.26, 0.18, 1.3);
          float dune = duneShade(P);
          float self = dustShade(P);
          float mu = dot(V, uSunDir);
          float thin = 1.0 - b * vA.x;
          float ph = 0.34 + (0.55 + 0.75 * thin) * pow(max(mu, 0.0), 6.0) + 0.14 * mu * mu;
          // 直射と、煙の中で何度も散った光。後者は陰にも回り込む
          float car = carLight(P);
          vec3 sun = uSunColor * dune * (ph * form * self * car * 1.45 + 0.13 * pow(self, 0.35) * (0.4 + 0.6 * car));
          float ground = P.y - heightAt(P.xz);
          vec3 amb = ambientLight(normalize(vec3(vUv.x * 0.3, 0.9, vUv.y * 0.3))) * (0.45 + 0.4 * form) * (0.55 + 0.45 * self) * (0.7 + 0.3 * smoothstep(0.0, 1.2, ground));
          vec3 bounce = uSunColor * vec3(0.46, 0.235, 0.105) * max(uSunDir.y, 0.1) * dune * 0.35 * exp(-max(ground, 0.0) * 0.8);
          vec3 alb = mix(vec3(0.63, 0.43, 0.255), vec3(0.70, 0.53, 0.36), vA.z);
          vec3 c = alb * (sun + amb + bounce);
          c = applyFog(c, vWorld, cameraPosition);
          gl_FragColor = vec4(c * a, a);
        }`,
    }));
    this.dust.frustumCulled = false;
    this.dustScene = new THREE.Scene();
    this.dustScene.add(this.dust);

    // 太陽から見た砂煙の濃さ。煙どうしの陰と、地面や車に落ちる影に使う
    this.lightTarget = new THREE.WebGLRenderTarget(320, 320, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.lightCam = new THREE.OrthographicCamera(-15, 15, 15, -15, 1, 61);
    this.lightScene = new THREE.Scene();
    const lit = new THREE.Mesh(d, new THREE.ShaderMaterial({
      uniforms: { uNoise: env.uniforms.uNoise },
      transparent: true, depthTest: false, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      vertexShader: /* glsl */ `
        attribute vec4 iPos; attribute vec4 iA;
        varying vec2 vUv; varying vec4 vA; varying float vD;
        void main() {
          vec4 mv = viewMatrix * vec4(iPos.xyz, 1.0);
          mv.xy += position.xy * iPos.w;
          gl_Position = projectionMatrix * mv;
          vUv = position.xy; vA = iA; vD = gl_Position.z * 4.0;
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vUv; varying vec4 vA; varying float vD; uniform sampler2D uNoise;
        void main() {
          float r = dot(vUv, vUv);
          if (r > 1.0) discard;
          float n = texture2D(uNoise, vUv * 0.12 + vA.y).r;
          float a = vA.x * smoothstep(0.0, 0.9, (1.0 - r) * 1.2 - (1.0 - n) * 0.8);
          gl_FragColor = vec4(a, a * vD, a * vD * vD, 1.0);
        }`,
    }));
    lit.frustumCulled = false;
    this.lightScene.add(lit);
    this.lightCenter = new THREE.Vector3();
    env.uniforms.uDustMap.value = this.lightTarget.texture;
    this.lightMatrix = env.uniforms.uDustMatrix.value;
  }

  /** 車の少し後ろを中心に、太陽の向きから砂煙の濃さを描く */
  renderLight(renderer, car, sunDir) {
    const cam = this.lightCam;
    const k = 9 / Math.max(6, Math.hypot(car.vel[0], car.vel[2]));
    this.lightCenter.set(car.pos[0] - car.vel[0] * k, car.pos[1], car.pos[2] - car.vel[2] * k);
    cam.position.copy(this.lightCenter).addScaledVector(sunDir, 31);
    cam.lookAt(this.lightCenter);
    cam.updateMatrixWorld();
    this.lightMatrix.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    const c = renderer.getClearColor(new THREE.Color()), al = renderer.getClearAlpha();
    renderer.setClearColor(0, 0);
    renderer.setRenderTarget(this.lightTarget);
    renderer.render(this.lightScene, cam);
    renderer.setRenderTarget(null);
    renderer.setClearColor(c, al);
  }

  clear() {
    this.count = 0;
  }

  puff(x, y, z, vx, vy, vz, size, density, life) {
    if (this.count >= DUST_MAX) return;
    const k = this.count++;
    this.p.set([x, y, z, size], k * 4);
    this.a.set([0, Math.random(), 0, Math.random() * 6.28], k * 4);
    this.v.set([vx, vy, vz], k * 3);
    this.age.set([0, life, density], k * 3);
  }

  step(dt, car, wind) {
    const R = Math.random;
    this.time = (this.time || 0) + dt;
    for (const w of car.wheels) {
      if (!w.contact) continue;
      const vx = car.vel[0], vz = car.vel[2];
      const speed = Math.hypot(vx, vz);
      const work = Math.min(1.5, Math.min(7, Math.abs(w.slipSpeed)) * 0.075 + Math.abs(w.sideSpeed) * 0.12 + speed * 0.021 + w.spray * 0.35) * (1 - 0.9 * this.field.p.moisture);
      if (speed < 0.5 && Math.abs(w.slipSpeed) < 0.5) continue;
      w.dust = (w.dust || 0) + work * dt * 84;
      while (w.dust > 1) {
        w.dust -= 1;
        const s = R();
        // 低く這う濃い煙と、高く舞う薄い煙を混ぜる
        const high = R() < 0.35;
        const drag = high ? 0.42 : 0.6;
        this.puff(
          w.ground[0] + (R() - 0.5) * 0.4, w.ground[1] + 0.12, w.ground[2] + (R() - 0.5) * 0.4,
          vx * drag + (R() - 0.5) * 1.5, (high ? 1.5 : 0.45) + s * 1.1, vz * drag + (R() - 0.5) * 1.5,
          0.2 + s * 0.22, (high ? 0.62 : 0.95) * Math.min(0.34, 0.045 + work * 0.2), high ? 2.8 + R() * 3.4 : 1.2 + R() * 1.7,
        );
      }
    }
    const wx = WIND_X * wind * 7, wz = WIND_Z * wind * 7;
    const { p, a, v, age } = this;
    for (let k = 0; k < this.count; k++) {
      age[k * 3] += dt;
      const t = age[k * 3] / age[k * 3 + 1];
      if (t >= 1) {
        const l = --this.count;
        if (l !== k) {
          p.copyWithin(k * 4, l * 4, l * 4 + 4);
          a.copyWithin(k * 4, l * 4, l * 4 + 4);
          v.copyWithin(k * 3, l * 3, l * 3 + 3);
          age.copyWithin(k * 3, l * 3, l * 3 + 3);
        }
        k--;
        continue;
      }
      const d = Math.min(1, 2.1 * dt);
      v[k * 3] += (wx - v[k * 3]) * d;
      v[k * 3 + 1] += (0.1 - v[k * 3 + 1]) * d;
      v[k * 3 + 2] += (wz - v[k * 3 + 2]) * d;
      // 大きな渦でゆっくりかき回す
      const s = Math.min(1.6, 0.35 + age[k * 3]) * 1.5 * dt, X = p[k * 4], Y = p[k * 4 + 1], Z = p[k * 4 + 2], ph = a[k * 4 + 1] * 1.4;
      v[k * 3] += (Math.sin(Z * 1.3 + ph) + Math.cos(Y * 1.9 + this.time)) * s;
      v[k * 3 + 1] += (Math.sin(X * 1.5 + this.time * 0.8) * 0.8 + Math.cos(Z * 1.1 - ph) * 0.5) * s * 0.7;
      v[k * 3 + 2] += (Math.sin(Y * 1.7 - this.time) + Math.cos(X * 1.2 + ph)) * s;
      p[k * 4] += v[k * 3] * dt;
      p[k * 4 + 1] += v[k * 3 + 1] * dt;
      p[k * 4 + 2] += v[k * 3 + 2] * dt;
      p[k * 4 + 3] += dt * 1.25 / (0.45 + age[k * 3]);
      a[k * 4] = age[k * 3 + 2] * Math.min(1, t * 14) * (1 - t) ** 1.7;
      a[k * 4 + 2] = t;
      a[k * 4 + 3] += dt * (a[k * 4 + 1] - 0.5) * 0.7;
    }
  }

  /** 奥から手前の順に並べる(半透明の重なりを正しくするため) */
  #sort(cam) {
    const n = this.count;
    if (!n) return;
    const o = (this.order ||= new Float64Array(DUST_MAX)).subarray(0, n);
    // 距離と番号を 1 つの数に詰めて高速に並べ替える
    for (let k = 0; k < n; k++) {
      const dx = this.p[k * 4] - cam.x, dy = this.p[k * 4 + 1] - cam.y, dz = this.p[k * 4 + 2] - cam.z;
      o[k] = -Math.round((dx * dx + dy * dy + dz * dz) * 256) * 4096 - k;
    }
    o.sort();
    const P = (this.p2 ||= new Float32Array(DUST_MAX * 4)), A = (this.a2 ||= new Float32Array(DUST_MAX * 4));
    for (let q = 0; q < n; q++) {
      const k = (-o[q]) % 4096;
      for (let c = 0; c < 4; c++) { P[q * 4 + c] = this.p[k * 4 + c]; A[q * 4 + c] = this.a[k * 4 + c]; }
    }
    this.dPos.array = P;
    this.dA.array = A;
  }

  sync(camera) {
    this.#sort(camera.position);
    const n = this.ejecta.count;
    this.grains.geometry.instanceCount = n;
    this.dust.geometry.instanceCount = this.count;
    for (const [attr, c] of [[this.gPos, n * 3], [this.gVel, n * 3], [this.gInfo, n * 2], [this.dPos, this.count * 4], [this.dA, this.count * 4]]) {
      attr.clearUpdateRanges();
      attr.addUpdateRange(0, c);
      attr.needsUpdate = true;
    }
  }
}
