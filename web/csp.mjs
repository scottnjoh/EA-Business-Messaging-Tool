/**
 * Tells browsers to run only EA Meet's own code: a script that someone smuggles into a page does
 * nothing. For the web version only, where the server and the page share one address (VITE_API_URL=/),
 * and for the demo. The Windows app's window needs its own connection to the app around it.
 * After changing this, try blur, a PDF, a Word file and a call in a real browser.
 */
import crypto from 'node:crypto';

export default function csp() {
  let on = false;
  return {
    name: 'ea-meet-csp',
    apply: 'build',
    configResolved(config) { on = ['', '/', undefined].includes(config.env.VITE_API_URL); },
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        if (!on) return html;
        const own = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${crypto.createHash('sha256').update(m[1]).digest('base64')}'`);
        const rules = [
          "default-src 'self'",
          `script-src 'self' 'wasm-unsafe-eval' ${own.join(' ')}`.trim(), // wasm: background blur
          "style-src 'self' 'unsafe-inline'",
          "img-src 'self' data: blob: https:",
          "media-src 'self' data: blob: mediastream:",
          "font-src 'self' data:",
          "connect-src 'self' data: blob: https: wss:", // files may come from their own address
          "worker-src 'self' blob:",
          "object-src 'none'",
          "base-uri 'none'",
          "form-action 'self'",
        ];
        return html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${rules.join('; ')}" />`);
      },
    },
  };
}
