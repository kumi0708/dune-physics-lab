// キーボードとゲームパッドの入力をまとめる。
const DRIVE = {
  KeyW: 'up', ArrowUp: 'up', KeyS: 'down', ArrowDown: 'down',
  KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right', Space: 'hand',
};

export class Input {
  constructor() {
    this.held = new Set();
    this.handlers = new Map();
    this.pad = null;
    this.padButtons = [];
    addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.target instanceof HTMLInputElement && !DRIVE[e.code] && e.code !== 'KeyL') return;
      if (DRIVE[e.code]) {
        // ボタンにフォーカスがあるメニューでは Space を奪わない
        if (e.code === 'Space' && e.target instanceof HTMLButtonElement) return;
        this.held.add(DRIVE[e.code]);
        e.preventDefault();
        return;
      }
      const h = this.handlers.get(e.code);
      if (h && !e.repeat) {
        e.preventDefault();
        h();
      }
    });
    addEventListener('keyup', (e) => DRIVE[e.code] && this.held.delete(DRIVE[e.code]));
    addEventListener('blur', () => this.held.clear());
  }

  on(code, fn) {
    this.handlers.set(code, fn);
  }

  read(out) {
    const h = this.held;
    out.throttle = h.has('up') ? 1 : 0;
    out.brake = h.has('down') ? 1 : 0;
    out.steer = (h.has('left') ? 1 : 0) - (h.has('right') ? 1 : 0);
    out.handbrake = h.has('hand') ? 1 : 0;
    const pad = navigator.getGamepads?.().find((p) => p && p.mapping === 'standard');
    if (!pad) return;
    const dead = (v) => (Math.abs(v) < 0.12 ? 0 : (v - Math.sign(v) * 0.12) / 0.88);
    out.throttle = Math.max(out.throttle, pad.buttons[7].value);
    out.brake = Math.max(out.brake, pad.buttons[6].value);
    const s = dead(pad.axes[0]);
    if (s) out.steer = -s;
    if (pad.buttons[0].pressed) out.handbrake = 1;
    // X=復帰, Y=カメラ, Start=一時停止
    for (const [b, code] of [[2, 'KeyR'], [3, 'KeyC'], [9, 'Escape']]) {
      if (pad.buttons[b].pressed && !this.padButtons[b]) this.handlers.get(code)?.();
      this.padButtons[b] = pad.buttons[b].pressed;
    }
  }
}
