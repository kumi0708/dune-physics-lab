import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

// 配布物にも著作権表示を添える(MIT と OFL の条件)
const licenses = {
  name: 'licenses',
  generateBundle() {
    for (const [from, to] of [['LICENSE', 'LICENSE.txt'], ['THIRD_PARTY_NOTICES.md', 'THIRD_PARTY_NOTICES.txt']]) {
      this.emitFile({ type: 'asset', fileName: to, source: readFileSync(new URL(from, import.meta.url), 'utf8') });
    }
  },
};

export default defineConfig({
  // GitHub Pages では https://<user>.github.io/<repo>/ の下に置かれるので、読み込み先を相対パスにする
  base: './',
  plugins: [licenses],
});
