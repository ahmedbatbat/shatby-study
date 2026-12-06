import { readFile, mkdir, writeFile } from 'node:fs/promises';
import vm from 'node:vm';
import { validateCatalog } from '../study/core.mjs';

// Packs www/data.js + www/materials.json into the catalog the app downloads.
// Run `npm run index` first so materials.json reflects Drive.
const force = process.argv.includes('--force');
const context = vm.createContext({});
vm.runInContext(await readFile('www/data.js', 'utf8'), context);
const data = vm.runInContext(`({courses:COURSES,groups:Object.fromEntries(Array.from({length:20},(_,i)=>[i+1,groupFor(i+1)])),schedules:Object.fromEntries(Array.from({length:20},(_,i)=>[i+1,scheduleFor(i+1)]))})`, context);
const target = 'www/data/current.json';
let previous = null; try { previous = JSON.parse(await readFile(target, 'utf8')); } catch {}
const materials = JSON.parse(await readFile('www/materials.json', 'utf8'));
if (!Array.isArray(materials) || !materials.length) throw new Error('www/materials.json is empty; run `npm run index` first');
let meta = null; try { meta = JSON.parse(await readFile('www/data/index-meta.json', 'utf8')); } catch {}
const before = Array.isArray(previous?.materials) ? previous.materials : [];
if (!force && before.length >= 10 && materials.length < before.length * 0.5) {
  throw new Error(`materials dropped from ${before.length} to ${materials.length}; re-run with --force if that is real`);
}
const sourceObservedAt = String(meta?.generatedAt || new Date().toISOString()).slice(0, 10);
const unchanged = previous && JSON.stringify([previous.courses, previous.groups, previous.schedules, previous.materials]) === JSON.stringify([data.courses, data.groups, data.schedules, materials]);
const catalog = validateCatalog({ schemaVersion: 1, version: unchanged ? previous.version : (previous?.version || 0) + 1,
  publishedAt: unchanged ? previous.publishedAt : new Date().toISOString(), sourceObservedAt, ...data, materials });
await mkdir('www/data', { recursive: true });
await writeFile(target, JSON.stringify(catalog, null, 2) + '\n');
const beforeIds = new Set(before.map(m => m.id)), afterIds = new Set(materials.map(m => m.id));
const added = materials.filter(m => !beforeIds.has(m.id)).length, removed = before.filter(m => !afterIds.has(m.id)).length;
console.log(`Catalog ${catalog.version}${unchanged ? ' (unchanged)' : ''}: 20 sections, ${catalog.courses.length} courses, ${materials.length} files (${added} new, ${removed} gone), observed ${sourceObservedAt}.`);
