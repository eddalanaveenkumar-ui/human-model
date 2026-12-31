import { weaveMaps } from '../clothing/fabrics.js';
import { faceMap } from '../human/faceMap.js';
const jobs = { weave: weaveMaps, face: faceMap };
onmessage = e => { const { id, job, args } = e.data, out = jobs[job](...args); postMessage({ id, out }, (ArrayBuffer.isView(out) ? [out] : Object.values(out)).map(a => a.buffer)); };
