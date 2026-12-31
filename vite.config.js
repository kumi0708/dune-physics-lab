import { defineConfig } from 'vite';

export default defineConfig({
  // GitHub Pages では https://<user>.github.io/<repo>/ の下に置かれるので、読み込み先を相対パスにする
  base: './',
});
