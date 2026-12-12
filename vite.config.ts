import { defineConfig, type Plugin } from 'vite';

// Strict CSP is injected for production builds only (Vite's dev server needs inline HMR).
// The ONLY external destination ever allowed is the optional Claude API (added in Stage 7).
const csp: Plugin = {
  name: 'typeforge-csp',
  apply: 'build',
  transformIndexHtml(html) {
    const policy = [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self'",
      "img-src 'self' data: blob:",
      "font-src 'self'",
      "worker-src 'self' blob:",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'none'",
    ].join('; ');
    return html.replace('<!--CSP-->', `<meta http-equiv="Content-Security-Policy" content="${policy}">`);
  },
};

export default defineConfig({
  plugins: [csp],
  base: './',
  build: { target: 'es2022' },
  server: { port: 5101, strictPort: true, host: 'localhost' },
  preview: { port: 4101, strictPort: true, host: 'localhost' },
});
