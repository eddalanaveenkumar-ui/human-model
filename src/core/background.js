// One background thread for number crunching. Without workers (some embedded pages) the same functions run here instead.
import code from './jobs.worker.js';
import { weaveMaps } from '../clothing/fabrics.js';
import { faceMap } from '../human/faceMap.js';
const here = { weave: (name, N) => weaveMaps(name, N), face: N => faceMap(N) }; let w, id = 0; const wait = new Map();
function start() { if (w !== undefined) return w; try { w = new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))); w.onmessage = e => { wait.get(e.data.id)?.ok(e.data.out); wait.delete(e.data.id); }; w.onerror = () => { w = null; for (const j of wait.values()) j.ok(here[j.job](...j.args)); wait.clear(); }; } catch { w = null; } return w; }
/** @returns promise of the result of a job: weave(name, size) or face(size) */
export const background = (job, ...args) => new Promise(ok => { const t = start(); if (!t) { setTimeout(() => ok(here[job](...args))); return; } wait.set(++id, { ok, job, args }); t.postMessage({ id, job, args }); });
