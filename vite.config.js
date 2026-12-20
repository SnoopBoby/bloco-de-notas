import { defineConfig } from 'vite';

// base relativo: funciona em https://usuario.github.io/bloco-de-notas/ sem configurar o nome do repositório.
export default defineConfig({
  base: './',
  build: { target: 'es2022', sourcemap: false },
  test: { environment: 'node' },
});
