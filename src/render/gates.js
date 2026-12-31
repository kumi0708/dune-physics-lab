// ウェイポイントの旗。砂面の高さに追従する。
import * as THREE from 'three';

export class Gates {
  constructor(scene, field) {
    this.field = field;
    this.group = new THREE.Group();
    scene.add(this.group);
    this.mats = [0xe4571b, 0xf3ead6].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.75, side: THREE.DoubleSide }));
    const pole = new THREE.MeshStandardMaterial({ color: 0x26282a, roughness: 0.6 });
    const cloth = new THREE.PlaneGeometry(0.75, 3.1, 4, 14);
    cloth.translate(0.375, 0, 0);
    this.gates = [0, 1].map((k) => {
      const g = new THREE.Group();
      const flags = [1, -1].map((s) => {
        const f = new THREE.Group();
        const p = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.045, 5.4, 8), pole);
        p.position.y = 2.2;
        const c = new THREE.Mesh(cloth.clone(), this.mats[k]);
        c.position.y = 3.2;
        f.add(p, c);
        g.add(f);
        return { group: f, cloth: c, side: s };
      });
      this.group.add(g);
      return { group: g, flags };
    });
    this.base = cloth.attributes.position.array.slice();
    this.beam = new THREE.Mesh(
      new THREE.CylinderGeometry(1, 1, 90, 24, 1, true),
      new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
        uniforms: { uT: { value: 0 } },
        vertexShader: 'varying vec3 vP; varying vec3 vN; void main(){ vP=position; vN=normalize(normalMatrix*normal); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
        fragmentShader: 'varying vec3 vP; varying vec3 vN; uniform float uT; void main(){ float h=(vP.y+45.0)/90.0; float a=pow(1.0-h,3.0)*(0.25+0.75*pow(abs(vN.z),2.0)); gl_FragColor=vec4(vec3(1.0,0.36,0.1)*a*2.2*uT,1.0); }',
      }),
    );
    this.beam.scale.set(0.5, 1, 0.5);
    this.beam.frustumCulled = false;
    this.beam.renderOrder = 7;
    this.group.add(this.beam);
    this.t = 0;
  }

  /** next: 次の WP, after: その次。dir は進行方向 */
  update(dt, next, after, camera) {
    this.group.visible = !!next;
    if (!next) return;
    this.t += dt;
    [next, after].forEach((w, k) => {
      const g = this.gates[k];
      g.group.visible = !!w;
      if (!w) return;
      const px = Math.cos(w.dir || 0), pz = -Math.sin(w.dir || 0);
      for (const f of g.flags) {
        const x = w.x + px * f.side * w.radius * 0.62;
        const z = w.z + pz * f.side * w.radius * 0.62;
        f.group.position.set(x, this.field.heightAt(x, z), z);
        f.group.rotation.y = -0.32;
        const p = f.cloth.geometry.attributes.position;
        for (let i = 0; i < p.count; i++) {
          const bx = this.base[i * 3], by = this.base[i * 3 + 1];
          p.array[i * 3 + 2] = Math.sin(bx * 5 - this.t * 7 + by * 1.4 + k + f.side) * 0.12 * (bx / 0.75);
        }
        p.needsUpdate = true;
      }
    });
    const y = this.field.heightAt(next.x, next.z);
    this.beam.position.set(next.x, y + 44, next.z);
    const d = Math.hypot(camera.position.x - next.x, camera.position.z - next.z);
    this.beam.material.uniforms.uT.value = THREE.MathUtils.clamp((d - 10) / 40, 0, 1);
    const s = 0.4 + d * 0.004;
    this.beam.scale.set(s, 1, s);
  }
}
