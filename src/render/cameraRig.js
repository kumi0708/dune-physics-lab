// 追従カメラ。どのモードでも砂に潜らない。
import * as THREE from 'three';

export const CAMERAS = ['chase', 'far', 'tyre', 'bonnet', 'aerial'];

export class CameraRig {
  constructor(camera, field, dom) {
    this.camera = camera;
    this.field = field;
    this.mode = 0;
    this.yaw = 0;
    this.orbitYaw = 0;
    this.orbitPitch = 0;
    this.zoom = 1;
    this.idle = 0;
    this.shake = 0;
    this.pos = new THREE.Vector3();
    this.look = new THREE.Vector3();
    this.lift = 0;
    this.title = false;
    this.t = 0;
    let drag = false;
    dom.addEventListener('pointerdown', (e) => { drag = true; dom.setPointerCapture(e.pointerId); });
    dom.addEventListener('pointerup', () => { drag = false; });
    dom.addEventListener('pointermove', (e) => {
      if (!drag) return;
      this.orbitYaw -= e.movementX * 0.006;
      this.orbitPitch = THREE.MathUtils.clamp(this.orbitPitch + e.movementY * 0.004, -0.35, 1.1);
      this.idle = 0;
    });
    dom.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoom = THREE.MathUtils.clamp(this.zoom * Math.exp(e.deltaY * 0.001), 0.5, 2.6);
    }, { passive: false });
  }

  snap(car) {
    this.yaw = car.heading;
    this.orbitYaw = this.orbitPitch = 0;
    this.first = true;
  }

  update(dt, pose, car) {
    const cam = this.camera;
    this.t += dt;
    this.idle += dt;
    const speed = Math.hypot(car.vel[0], car.vel[2]);
    if (this.idle > 2.5 && speed > 3) {
      const k = Math.exp(-1.6 * dt);
      this.orbitYaw *= k;
      this.orbitPitch *= k;
    }
    // 進行方向と車の向きの中間を追う
    let dir = car.heading;
    if (speed > 4 && car.speed > 0) {
      const vd = Math.atan2(car.vel[0], car.vel[2]);
      dir += Math.atan2(Math.sin(vd - dir), Math.cos(vd - dir)) * 0.45;
    }
    const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
    this.yaw += wrap(dir - this.yaw) * (1 - Math.exp(-3.6 * dt));
    const P = pose.pos;
    const local = (x, y, z) => new THREE.Vector3(x, y, z).applyQuaternion(pose.quat).add(P);
    let want, look, fov = 58, stiff = 14;

    if (this.title) {
      const a = this.t * 0.05 + 0.6;
      want = new THREE.Vector3(P.x + Math.sin(a) * 8.5, P.y + 1.9, P.z + Math.cos(a) * 8.5);
      look = P.clone().add(new THREE.Vector3(-Math.cos(a) * 2.2, 0.5, Math.sin(a) * 2.2));
      stiff = 3;
      fov = 46;
    } else if (this.mode === 2) {
      want = local(-2.3, 0.35, -3.5);
      look = local(-0.7, -0.35, -0.6);
      stiff = 20;
      fov = 52;
    } else if (this.mode === 3) {
      want = local(0, 1.02, 0.55);
      look = local(Math.sin(this.orbitYaw) * -8, 0.4 - this.orbitPitch * 6, 0.55 + Math.cos(this.orbitYaw) * 9);
      stiff = 0;
      fov = 72;
    } else if (this.mode === 4) {
      want = new THREE.Vector3(P.x + 0.01, P.y + 26 * this.zoom, P.z);
      want.x -= Math.sin(this.yaw) * 7;
      want.z -= Math.cos(this.yaw) * 7;
      look = P.clone();
      stiff = 8;
    } else {
      const far = this.mode === 1;
      const dist = (far ? 13 : 6.6) * this.zoom + speed * 0.045;
      const a = this.yaw + Math.PI + this.orbitYaw;
      const pitch = (far ? 0.3 : 0.26) + this.orbitPitch;
      want = new THREE.Vector3(P.x + Math.sin(a) * Math.cos(pitch) * dist, P.y + 0.45 + Math.sin(pitch) * dist, P.z + Math.cos(a) * Math.cos(pitch) * dist);
      look = P.clone().add(new THREE.Vector3(Math.sin(this.yaw) * 1.6, 0.55, Math.cos(this.yaw) * 1.6));
      fov = 56 + Math.min(16, speed * 0.42);
    }

    // 地面との距離を保つ
    if (this.mode !== 3 || this.title) {
      const clear = this.mode === 2 && !this.title ? 0.35 : 0.9;
      const ground = Math.max(this.field.heightAt(want.x, want.z), this.field.heightAt((want.x * 2 + P.x) / 3, (want.z * 2 + P.z) / 3) - 0.2);
      const need = Math.max(0, ground + clear - want.y);
      this.lift += (need - this.lift) * (1 - Math.exp(-(need > this.lift ? 16 : 3) * dt));
      want.y += Math.max(this.lift, 0);
    }

    // 目標位置は車と一緒に動かし、相対位置だけをならす(高速でも遅れない)
    const rel = want.clone().sub(P);
    const relLook = look.clone().sub(P);
    if (this.first || stiff === 0) {
      this.pos.copy(rel);
      this.look.copy(relLook);
      this.first = false;
      if (stiff !== 0) this.cut = true;
    } else {
      const k = 1 - Math.exp(-stiff * dt);
      this.pos.lerp(rel, k);
      this.look.lerp(relLook, k);
    }
    this.shake = Math.max(this.shake * Math.exp(-6 * dt), Math.min(1, car.impact) * 0.7);
    const s = this.shake * 0.1 + Math.min(0.012, speed * 0.0003) * (car.airTime > 0 ? 0 : 1);
    cam.position.copy(P).add(this.pos);
    cam.position.x += Math.sin(this.t * 61) * s;
    cam.position.y += Math.sin(this.t * 73 + 1) * s;
    const floor = this.field.heightAt(cam.position.x, cam.position.z) + 0.25;
    if (cam.position.y < floor) cam.position.y = floor;
    if (this.mode === 3 && !this.title) cam.up.set(0, 1, 0).applyQuaternion(pose.quat);
    else cam.up.set(0, 1, 0);
    cam.lookAt(P.clone().add(this.look));
    if (Math.abs(cam.fov - fov) > 0.05) {
      cam.fov += (fov - cam.fov) * Math.min(1, 4 * dt);
      cam.updateProjectionMatrix();
    }
    cam.updateMatrixWorld();
  }
}
