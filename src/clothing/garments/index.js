// Every garment module is registered here. Batches of ten are added as batch01.js ... batch10.js.
import { TEST_TEE, TEST_COAT, TEST_TROUSERS } from './calibration.js';
export function registerAll(registry) { for (const d of [TEST_TEE, TEST_COAT, TEST_TROUSERS]) registry.register(d); return registry; }
