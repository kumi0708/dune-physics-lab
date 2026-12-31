// 空気中の砂塵。砂丘の影が作る光の筋と、砂煙を半分の解像度で描き、奥行きを見て本画面へ重ねる。
import * as THREE from 'three';
import { ENV_GLSL } from './env.js';

export class Volume {
  constructor(env, terrain, fx) {
    this.fx = fx;
    this.target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.scene = new THREE.Scene();
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.uniforms = {
      ...env.uniforms,
      tDepth: { value: null },
      uInvVP: { value: new THREE.Matrix4() },
      uEyePos: { value: new THREE.Vector3() },
      uWind: terrain.uniforms.uWind,
      uWindPower: terrain.uniforms.uWindPower,
    };
    const quad = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      depthTest: false,
      depthWrite: false,
      vertexShader: 'varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uniform highp sampler2D tDepth; uniform mat4 uInvVP; uniform vec3 uEyePos; uniform vec2 uWind; uniform float uWindPower;
        ${ENV_GLSL}
        void main() {
          float z = texelFetch(tDepth, ivec2(gl_FragCoord.xy) * 2, 0).r;
          vec4 w = uInvVP * vec4(vUv * 2.0 - 1.0, z * 2.0 - 1.0, 1.0);
          vec3 d = w.xyz / w.w - uEyePos;
          float len = length(d);
          d /= len;
          len = min(len, 260.0);
          float j = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          float mu = dot(d, uSunDir);
          float ph = 0.16 + 0.95 * (1.0 - 0.52) / pow(1.52 - 1.44 * mu, 1.5) * 0.42;
          vec3 amb = ambientLight(vec3(0.0, 1.0, 0.0)) * 0.42;
          vec3 sum = vec3(0.0);
          float T = 1.0, last = 0.0;
          const int N = 14;
          for (int i = 0; i < N; i++) {
            float s = (float(i) + j) / float(N);
            float t = s * s * len;
            float e = (float(i) + 1.0) / float(N);
            float next = e * e * len, dt = next - last;
            last = next;
            vec3 p = uEyePos + d * t;
            // 低い所ほど濃く、風下へ流れるむらがある
            float gust = texture2D(uNoise, (p.xz - uWind * uTime * 6.0) * 0.0045).r;
            float dens = exp(-max(p.y + 2.0, 0.0) * 0.085) * (0.35 + 1.5 * gust * gust) * (0.0011 + 0.0026 * uWindPower);
            float ex = exp(-dens * dt);
            float sh = duneShadeFast(p);
            sum += T * (1.0 - ex) * vec3(1.0, 0.86, 0.68) * (uSunColor * ph * sh + amb);
            T *= ex;
          }
          gl_FragColor = vec4(sum, 1.0 - T);
        }`,
    }));
    quad.frustumCulled = false;
    this.scene.add(quad);
    this.vp = new THREE.Matrix4();
  }

  setSize(w, h) {
    this.target.setSize(w, h);
  }

  render(renderer, camera, depth) {
    const u = this.uniforms;
    u.tDepth.value = depth;
    u.uEyePos.value.copy(camera.position);
    u.uInvVP.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).invert();
    renderer.setRenderTarget(this.target);
    renderer.render(this.scene, this.cam);
    this.fx.dustUniforms.tDepth.value = depth;
    this.fx.dustUniforms.uInvProj.value.copy(camera.projectionMatrixInverse);
    const auto = renderer.autoClear;
    renderer.autoClear = false;
    renderer.render(this.fx.dustScene, camera);
    renderer.autoClear = auto;
    return this.target.texture;
  }
}
