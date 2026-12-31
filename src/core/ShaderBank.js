// Shaders are the slowest thing a graphics driver does (often a second each on Windows). This bank makes sure that each one is
// compiled once, in the background, before anything asks for it: the page never waits for a shader inside a click or a frame.
export class ShaderBank {
  constructor(renderer, scene, camera) { Object.assign(this, { renderer, scene, camera }); this.hold = 0; renderer.debug.checkShaderErrors = !!globalThis.HS_DEBUG; /* asking for the error log would block until the compiler is done */ }
  /** three.js throws a shader away with its last material. New clothes would then compile the same shader again, so keep them all */
  keep() { for (const p of this.renderer.info.programs) if (!p.kept) { p.kept = true; p.usedTimes++; } }
  /** compile everything below these objects with the lights and sky of the scene. Resolves when the driver is done; nothing blocks */
  async ready(roots, limit = 30000) {
    const r = this.renderer, wait = new Set(); for (const o of roots) { if (!o) continue; for (const m of r.compile(o, this.camera, this.scene)) { const p = r.properties.get(m).currentProgram; if (p && !p.done) wait.add(p); } await slice(40); } this.keep(); const t = performance.now();
    while (wait.size) { for (const p of wait) if (p.isReady()) { p.done = true; wait.delete(p); } if (!wait.size || performance.now() - t > limit) break; await new Promise(f => setTimeout(f, 8)); }
  }
  /** the same for things that nobody waits for yet: a few at a time, so that something urgent never stands in a long queue */
  async later(roots) { for (let i = 0; i < roots.length; i += 2) { while (this.urgent) await new Promise(f => setTimeout(f, 60)); await this.ready(roots.slice(i, i + 2)); } }
}
/** lets the page paint and react between two pieces of work */
const chan = typeof MessageChannel === 'undefined' ? null : new MessageChannel(), queue = []; if (chan) chan.port1.onmessage = () => queue.shift()?.();
export const breath = () => new Promise(r => { if (chan) { queue.push(r); chan.port2.postMessage(0); } else setTimeout(r); });
let since = 0; /** same, but only when the current piece has already taken ms milliseconds */
export const slice = async (ms = 24) => { const n = performance.now(); if (n - since > ms * 4 || n - since < 0) { since = n; return breath().then(() => { since = performance.now(); }); } if (n - since > ms) { await breath(); since = performance.now(); } };
export const idleTime = () => new Promise(r => globalThis.requestIdleCallback ? requestIdleCallback(r, { timeout: 1200 }) : setTimeout(r, 60));
