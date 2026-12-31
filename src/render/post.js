// HDR の描画結果に、環境遮蔽・モーションブラー・ブルーム・フィルム調の現像を加える。
import * as THREE from 'three';

const VS = 'varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const LEVELS = 6;

export class Post {
  constructor(renderer) {
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.quad = new THREE.Mesh(g);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);

    const rt = (o = {}) => new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, ...o });
    this.hdr = rt({ depthBuffer: true, samples: 4, depthTexture: new THREE.DepthTexture(4, 4, THREE.UnsignedIntType) });
    this.ao = rt({ type: THREE.UnsignedByteType });
    this.ao2 = rt({ type: THREE.UnsignedByteType });
    this.comp = rt();
    this.down = Array.from({ length: LEVELS }, () => rt());
    this.upChain = Array.from({ length: LEVELS - 1 }, () => rt());

    const mat = (uniforms, fs) => new THREE.ShaderMaterial({ uniforms, vertexShader: VS, fragmentShader: fs, depthTest: false, depthWrite: false });
    const U = (v) => ({ value: v });
    const DEPTH = /* glsl */ `
      uniform highp sampler2D tDepth; uniform mat4 uInvProj; uniform mat4 uProj;
      vec3 viewPos(vec2 uv) {
        // 深度の画素中心にそろえる(ずれると平らな地面に縞が出る)
        vec2 size = vec2(textureSize(tDepth, 0));
        uv = (floor(uv * size) + 0.5) / size;
        vec4 p = uInvProj * vec4(vec3(uv, texture2D(tDepth, uv).r) * 2.0 - 1.0, 1.0);
        return p.xyz / p.w;
      }
      vec3 texelPos(ivec2 c) {
        ivec2 size = textureSize(tDepth, 0);
        c = clamp(c, ivec2(0), size - 1);
        vec4 p = uInvProj * vec4(vec3((vec2(c) + 0.5) / vec2(size), texelFetch(tDepth, c, 0).r) * 2.0 - 1.0, 1.0);
        return p.xyz / p.w;
      }`;
    this.mAo = mat({ tDepth: U(null), uInvProj: U(new THREE.Matrix4()), uProj: U(new THREE.Matrix4()), uPx: U(new THREE.Vector2()), uFrame: U(0) }, /* glsl */ `
      varying vec2 vUv; uniform vec2 uPx; uniform float uFrame;
      ${DEPTH}
      void main() {
        // 半分の解像度なので、対応する全解像度の画素を整数座標で選ぶ
        ivec2 c = ivec2(gl_FragCoord.xy) * 2;
        vec3 p = texelPos(c);
        if (-p.z > 60.0) { gl_FragColor = vec4(1.0); return; }
        // 隣接画素のうち近い側の差分を使い、輪郭で法線が壊れないようにする
        vec3 r = texelPos(c + ivec2(1, 0)) - p, l = p - texelPos(c - ivec2(1, 0));
        vec3 u = texelPos(c + ivec2(0, 1)) - p, d = p - texelPos(c - ivec2(0, 1));
        vec3 n = normalize(cross(abs(r.z) < abs(l.z) ? r : l, abs(u.z) < abs(d.z) ? u : d));
        float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        float R = 0.55, occ = 0.0;
        float sr = clamp(R * uProj[1][1] * 0.5 / -p.z, 0.004, 0.16);
        const int N = 12;
        for (int i = 0; i < N; i++) {
          float a = (float(i) + ign) * 2.39996;
          float t = (float(i) + 0.5) / float(N);
          vec2 o = vec2(cos(a), sin(a)) * sr * t * vec2(uProj[0][0] / uProj[1][1], 1.0);
          vec3 v = viewPos(vUv + o) - p;
          float vv = dot(v, v);
          occ += max(0.0, dot(v, n) - 0.012 - 0.0015 * -p.z) / (vv + 0.01) * smoothstep(R * R, 0.0, vv) * 0.3;
        }
        float ao = clamp(1.0 - occ * 2.0 / float(N) * 2.0, 0.0, 1.0);
        gl_FragColor = vec4(mix(ao, 1.0, smoothstep(35.0, 60.0, -p.z)), clamp(-p.z / 60.0, 0.0, 1.0), 0.0, 1.0);
      }`);
    this.mAoBlur = mat({ tAo: U(null), uDir: U(new THREE.Vector2()) }, /* glsl */ `
      varying vec2 vUv; uniform sampler2D tAo; uniform vec2 uDir;
      void main() {
        vec2 c = texture2D(tAo, vUv).rg; float s = c.r, w = 1.0;
        for (int i = -3; i <= 3; i++) {
          if (i == 0) continue;
          vec2 q = texture2D(tAo, vUv + uDir * float(i)).rg;
          float k = exp(-abs(q.g - c.g) * 260.0) * (1.0 - abs(float(i)) * 0.18);
          s += q.r * k; w += k;
        }
        gl_FragColor = vec4(s / w, c.g, 0.0, 1.0);
      }`);
    this.mDown = mat({ tSrc: U(null), uPx: U(new THREE.Vector2()), uFirst: U(0), uExposure: U(1) }, /* glsl */ `
      varying vec2 vUv; uniform sampler2D tSrc; uniform vec2 uPx; uniform float uFirst, uExposure;
      vec3 s(float x, float y) {
        vec3 c = texture2D(tSrc, vUv + vec2(x, y) * uPx).rgb;
        if (uFirst > 0.5) { c = min(c * uExposure, vec3(24.0)); c /= 1.0 + max(c.r, max(c.g, c.b)) * 0.25; }
        return c;
      }
      void main() {
        vec3 c = s(0.0, 0.0) * 0.125 + (s(-1.0, -1.0) + s(1.0, -1.0) + s(-1.0, 1.0) + s(1.0, 1.0)) * 0.125;
        c += (s(-2.0, 0.0) + s(2.0, 0.0) + s(0.0, -2.0) + s(0.0, 2.0)) * 0.0625;
        c += (s(-2.0, -2.0) + s(2.0, -2.0) + s(-2.0, 2.0) + s(2.0, 2.0)) * 0.03125;
        gl_FragColor = vec4(c, 1.0);
      }`);
    this.mUp = mat({ tSrc: U(null), tAdd: U(null), uPx: U(new THREE.Vector2()), uW: U(1) }, /* glsl */ `
      varying vec2 vUv; uniform sampler2D tSrc, tAdd; uniform vec2 uPx; uniform float uW;
      vec3 s(float x, float y) { return texture2D(tSrc, vUv + vec2(x, y) * uPx).rgb; }
      void main() {
        vec3 c = s(0.0, 0.0) * 4.0 + (s(-1.0, 0.0) + s(1.0, 0.0) + s(0.0, -1.0) + s(0.0, 1.0)) * 2.0 + s(-1.0, -1.0) + s(1.0, -1.0) + s(-1.0, 1.0) + s(1.0, 1.0);
        gl_FragColor = vec4(mix(texture2D(tAdd, vUv).rgb, c / 16.0, uW), 1.0);
      }`);
    // 遮蔽を掛けたうえに、半解像度の砂塵を奥行きの近い画素から選んで重ねる
    this.mComp = mat({ tHdr: U(this.hdr.texture), tDepth: U(this.hdr.depthTexture), tAo: U(null), tVol: U(null), uNear: U(0.2), uFar: U(5000) }, /* glsl */ `
      varying vec2 vUv; uniform sampler2D tHdr, tAo, tVol; uniform highp sampler2D tDepth; uniform float uNear, uFar;
      float lin(float z) { return uNear * uFar / (uFar - z * (uFar - uNear)); }
      void main() {
        ivec2 p = ivec2(gl_FragCoord.xy);
        vec3 c = texelFetch(tHdr, p, 0).rgb;
        float ao = texture2D(tAo, vUv).r;
        c *= mix(vec3(1.0), vec3(ao) + (1.0 - ao) * vec3(0.16, 0.09, 0.05), 0.85);
        float z = lin(texelFetch(tDepth, p, 0).r);
        ivec2 size = textureSize(tVol, 0) - 1;
        vec2 g = (gl_FragCoord.xy - 0.5) * 0.5;
        vec2 f = fract(g); ivec2 b = ivec2(floor(g));
        vec4 s = vec4(0.0); float w = 0.0;
        for (int k = 0; k < 4; k++) {
          ivec2 o = ivec2(k & 1, k >> 1), q = clamp(b + o, ivec2(0), size);
          float zq = lin(texelFetch(tDepth, q * 2, 0).r);
          float a = (o.x == 1 ? f.x : 1.0 - f.x) * (o.y == 1 ? f.y : 1.0 - f.y) + 0.02;
          a /= 0.02 + abs(zq - z) / z;
          s += texelFetch(tVol, q, 0) * a; w += a;
        }
        s /= w;
        gl_FragColor = vec4(c * (1.0 - s.a) + s.rgb, 1.0);
      }`);
    this.mFinal = mat({
      tVol: U(null), uSun: U(new THREE.Vector4()), uSunTint: U(new THREE.Vector3()),
      tHdr: U(this.comp.texture), tDepth: U(this.hdr.depthTexture), tBloom: U(null),
      uInvVP: U(new THREE.Matrix4()), uPrevVP: U(new THREE.Matrix4()), uCarInv: U(new THREE.Matrix4()), uCarPrev: U(new THREE.Matrix4()),
      uExposure: U(1), uBlur: U(1), uTime: U(0), uRes: U(new THREE.Vector2()), uDebug: U(0),
    }, /* glsl */ `
      varying vec2 vUv; flat varying float vSun; uniform vec4 uSun; uniform vec3 uSunTint;
      uniform sampler2D tHdr, tBloom; uniform highp sampler2D tDepth;
      uniform mat4 uInvVP, uPrevVP, uCarInv, uCarPrev;
      uniform float uExposure, uBlur, uTime, uDebug; uniform vec2 uRes;
      float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
      vec3 aces(vec3 c) {
        c = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777) * c;
        c = (c * (c + 0.0245786) - 0.000090537) / (c * (0.983729 * c + 0.4329510) + 0.238081);
        return clamp(mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602) * c, 0.0, 1.0);
      }
      void main() {
        float z = texture2D(tDepth, vUv).r;
        vec2 ndc = vUv * 2.0 - 1.0;
        vec4 w = uInvVP * vec4(ndc, z * 2.0 - 1.0, 1.0);
        w /= w.w;
        // 車体に属する画素は車の動きに合わせて前の位置を求める(追従カメラで車がぶれないように)
        vec3 l = (uCarInv * w).xyz;
        bool car = all(lessThan(abs(l - vec3(0.0, 0.3, 0.0)), vec3(1.25, 0.98, 2.35)));
        vec4 prev = uPrevVP * (car ? uCarPrev * vec4(l, 1.0) : w);
        vec2 vel = (ndc - prev.xy / prev.w) * 0.5 * uBlur;
        float m = length(vel);
        vel *= min(1.0, 0.035 / max(m, 1e-5));
        float j = ign(gl_FragCoord.xy + fract(uTime) * 61.0);
        vec3 c = texture2D(tHdr, vUv).rgb;
        if (m > 0.0008) {
          vec3 s = c; float n = 1.0;
          for (int i = 0; i < 9; i++) {
            float t = (float(i) + j) / 9.0 - 0.5;
            vec2 q = vUv + vel * t;
            float zq = texture2D(tDepth, q).r;
            // 手前にある車体の色を背景へ引きずらない
            vec4 wq = uInvVP * vec4(q * 2.0 - 1.0, zq * 2.0 - 1.0, 1.0);
            vec3 lq = (uCarInv * (wq / wq.w)).xyz;
            bool cq = all(lessThan(abs(lq - vec3(0.0, 0.3, 0.0)), vec3(1.25, 0.98, 2.35)));
            float k = cq == car ? 1.0 : 0.0;
            s += min(texture2D(tHdr, q).rgb, vec3(60.0)) * k; n += k;
          }
          c = s / n;
        }
        c *= uExposure;
        vec3 bloom = texture2D(tBloom, vUv).rgb;
        c = mix(c, bloom, 0.075) + bloom * 0.018;
        // レンズの中で散る太陽光。太陽が隠れると消える
        if (vSun > 0.001) {
          vec2 sd = (vUv - uSun.xy) * vec2(uRes.x / uRes.y, 1.0);
          float r = length(sd), an = atan(sd.y, sd.x);
          float star = 0.75 + 0.25 * pow(abs(cos(an * 7.0 + 0.4)), 6.0) + 0.12 * sin(an * 23.0);
          c += uSunTint * vSun * (0.022 * exp(-r * 2.6) + 0.13 * exp(-r * 9.0) * star + 0.5 * exp(-r * 32.0));
        }
        // 周辺減光
        vec2 v = (vUv - 0.5) * vec2(uRes.x / uRes.y, 1.0);
        c *= 1.0 / pow(1.0 + dot(v, v) * 0.34, 2.0);
        if (uDebug < 0.5) {
          // 影をわずかに冷たく、明部を暖かく
          float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
          c = mix(c * vec3(0.95, 0.99, 1.09), c * vec3(1.03, 1.0, 0.95), smoothstep(0.02, 0.4, lum));
          c = max(vec3(0.0), mix(vec3(lum), c, 1.06));
        }
        c = aces(c * 1.55);
        c = mix(c * 12.92, 1.055 * pow(max(c, vec3(1e-5)), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
        float g = fract(sin(dot(gl_FragCoord.xy + fract(uTime * 7.31) * 517.0, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
        c += g * 0.022 * (1.0 - 0.6 * dot(c, vec3(0.333)));
        gl_FragColor = vec4(c, 1.0);
      }`);
    // 太陽の見えている割合は頂点側で 1 度だけ調べる
    this.mFinal.vertexShader = /* glsl */ `
      varying vec2 vUv; flat varying float vSun; uniform vec4 uSun; uniform highp sampler2D tDepth; uniform sampler2D tVol; uniform vec2 uRes;
      void main() {
        vUv = position.xy * 0.5 + 0.5;
        vSun = 0.0;
        if (uSun.w > 0.0) {
          for (int i = 0; i < 24; i++) {
            float a = float(i) * 2.39996, r = sqrt(float(i) / 24.0) * 0.011;
            vec2 q = uSun.xy + vec2(cos(a) * uRes.y / uRes.x, sin(a)) * r;
            if (all(greaterThan(q, vec2(0.0))) && all(lessThan(q, vec2(1.0)))) vSun += step(0.9999999, textureLod(tDepth, q, 0.0).r) * (1.0 - textureLod(tVol, q, 0.0).a);
            else vSun += uSun.z;
          }
          vSun *= uSun.w / 24.0;
        }
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }`;
    this.sun = new THREE.Vector4();
    this.prevVP = new THREE.Matrix4();
    this.prevCar = new THREE.Matrix4();
    this.vp = new THREE.Matrix4();
    this.first = true;
  }

  setSize(w, h) {
    this.w = w; this.h = h;
    this.hdr.setSize(w, h);
    this.comp.setSize(w, h);
    const hw = Math.max(1, w >> 1), hh = Math.max(1, h >> 1);
    this.ao.setSize(hw, hh);
    this.ao2.setSize(hw, hh);
    this.volume?.setSize(hw, hh);
    this.down.forEach((t, i) => t.setSize(Math.max(1, w >> (i + 1)), Math.max(1, h >> (i + 1))));
    this.upChain.forEach((t, i) => t.setSize(Math.max(1, w >> (i + 1)), Math.max(1, h >> (i + 1))));
    this.mFinal.uniforms.uRes.value.set(w, h);
  }

  #pass(mat, target) {
    this.quad.material = mat;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.scene, this.cam);
  }

  /** cut=true のときはカメラが切り替わったのでぶれを出さない */
  render(scene, camera, carMatrix, exposure, dt, cut) {
    const r = this.renderer;
    r.setRenderTarget(this.hdr);
    r.render(scene, camera);
    const auto = r.shadowMap.autoUpdate;
    r.shadowMap.autoUpdate = false;

    const a = this.mAo.uniforms;
    a.tDepth.value = this.hdr.depthTexture;
    a.uInvProj.value.copy(camera.projectionMatrixInverse);
    a.uProj.value.copy(camera.projectionMatrix);
    a.uPx.value.set(1 / this.w, 1 / this.h);
    this.#pass(this.mAo, this.ao);
    const b = this.mAoBlur.uniforms;
    b.tAo.value = this.ao.texture;
    b.uDir.value.set(2 / this.w, 0);
    this.#pass(this.mAoBlur, this.ao2);
    b.tAo.value = this.ao2.texture;
    b.uDir.value.set(0, 2 / this.h);
    this.#pass(this.mAoBlur, this.ao);

    const vol = this.volume.render(r, camera, this.hdr.depthTexture);
    const m = this.mComp.uniforms;
    m.tAo.value = this.ao.texture;
    m.tVol.value = vol;
    m.uNear.value = camera.near;
    m.uFar.value = camera.far;
    this.#pass(this.mComp, this.comp);

    const d = this.mDown.uniforms;
    let src = this.comp;
    d.uExposure.value = exposure;
    this.down.forEach((t, i) => {
      d.tSrc.value = src.texture;
      d.uPx.value.set(1 / src.width, 1 / src.height);
      d.uFirst.value = i === 0 ? 1 : 0;
      this.#pass(this.mDown, t);
      src = t;
    });
    const u = this.mUp.uniforms;
    for (let i = LEVELS - 2; i >= 0; i--) {
      const from = i === LEVELS - 2 ? this.down[LEVELS - 1] : this.upChain[i + 1];
      u.tSrc.value = from.texture;
      u.tAdd.value = this.down[i].texture;
      u.uPx.value.set(1 / from.width, 1 / from.height);
      u.uW.value = 0.62;
      this.#pass(this.mUp, this.upChain[i]);
    }

    const f = this.mFinal.uniforms;
    this.vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if (this.first || cut) {
      this.prevVP.copy(this.vp);
      this.prevCar.copy(carMatrix);
      this.first = false;
    }
    f.tVol.value = vol;
    const env = this.env;
    this.sun.set(env.sunDir.x, env.sunDir.y, env.sunDir.z, 0).applyMatrix4(this.vp);
    if (this.sun.w > 0) {
      const x = this.sun.x / this.sun.w * 0.5 + 0.5, y = this.sun.y / this.sun.w * 0.5 + 0.5;
      const out = Math.max(0, Math.abs(x - 0.5) - 0.5, Math.abs(y - 0.5) - 0.5);
      f.uSun.value.set(x, y, 0.6, Math.max(0, 1 - out * 3));
    } else f.uSun.value.w = 0;
    const sc = env.uniforms.uSunColor.value;
    f.uSunTint.value.copy(sc).multiplyScalar(1 / Math.max(sc.x, sc.y, sc.z));
    f.tBloom.value = this.upChain[0].texture;
    f.uInvVP.value.copy(this.vp).invert();
    f.uPrevVP.value.copy(this.prevVP);
    f.uCarInv.value.copy(carMatrix).invert();
    f.uCarPrev.value.copy(this.prevCar);
    f.uExposure.value = exposure;
    // 1/50 秒のシャッターに相当する長さにそろえる(描画速度に左右されない)
    f.uBlur.value = dt > 0 ? Math.min(1.4, 0.011 / dt) : 0;
    f.uTime.value += dt;
    this.#pass(this.mFinal, null);
    this.prevVP.copy(this.vp);
    this.prevCar.copy(carMatrix);
    r.shadowMap.autoUpdate = auto;
  }
}
