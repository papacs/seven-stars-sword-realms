// Entry: ?scene=<name> loads src/scenes/<name>.js (default: full game). Each scene module default-exports
// `async function (app)` that builds its content, registers systems with app.add(), then calls app.ready().
import { createApp } from './core/app.js';
import { setRendererForAssets } from './core/assets.js';

const params = new URLSearchParams(location.search);
const scenes = import.meta.glob('./scenes/*.js');
const loadScene = scenes[`./scenes/${params.get('scene') || 'full'}.js`] ?? scenes['./scenes/full.js'];

async function boot() {
  const canvas = document.getElementById('c');
  const app = await createApp({ canvas });
  setRendererForAssets(app.renderer);
  app.progress(0.02, '');
  const mod = await loadScene();
  await mod.default(app);
}

boot().catch((err) => {
  console.error(err);
  document.getElementById('load')?.classList.add('failed');
  const l = document.getElementById('loadLabel');
  if (l) l.textContent = '加载中断，请检查网络和浏览器的 WebGL 2 支持。ERROR: ' + (err?.message ?? err);
});
