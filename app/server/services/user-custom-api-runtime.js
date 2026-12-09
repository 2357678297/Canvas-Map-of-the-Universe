import fs from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { env } from '../config/env.js';
import { createCollection } from '../crypto/store.js';
import { createUserCustomApiService } from './user-custom-api-service.js';
import { createCustomApiMediaService } from './custom-api-media.js';
import { effectiveMembership, loadBenefits } from './membership-service.js';
import { saveCanvasImage } from '../utils/canvas-image-store.js';
const dataDir = process.env.DATA_DIR || join(dirname(fileURLToPath(import.meta.url)), '..', 'data');
const users = createCollection('users');
export const userCustomApiService = createUserCustomApiService({ dataDir, userStore: users, encryptionKey: env.MASTER_ENCRYPTION_KEY });
export const userCustomApiMedia = createCustomApiMediaService({ service: userCustomApiService, saveAsset: saveCanvasImage, maxConcurrency: id => {
  const limit = effectiveMembership(users.findById(id), loadBenefits(dataDir)).maxConcurrentJobs;
  let jobs = []; try { const stored = JSON.parse(fs.readFileSync(join(dataDir, 'jobs.json'), 'utf8')); jobs = Array.isArray(stored) ? stored : Array.isArray(stored.jobs) ? stored.jobs : Object.values(stored.jobs || {}); } catch {}
  const officialActive = jobs.filter(job => String(job.userId) === String(id) && ['queued','running','validating','model_call','recovering'].includes(job.status)).length;
  return Math.max(0, limit - officialActive);
} });
