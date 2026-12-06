#!/usr/bin/env node
/**
 * Drive -> index builder.
 *
 * Reads the seven course folders listed in www/data.js and rewrites www/materials.json
 * (plus www/data/index-meta.json) from what is actually in Drive right now.
 *
 * Two sources:
 *   --source api        Google Drive API v3 with a public API key (GOOGLE_API_KEY).
 *                       Needs the Drive API enabled and each course folder shared as
 *                       "anyone with the link -> viewer". Gives id, name, mimeType,
 *                       size and modifiedTime.
 *   --source folderview The public folder listing Google serves at
 *                       drive.google.com/embeddedfolderview. No credential at all,
 *                       but no size and no mime type, and it is an undocumented page.
 *
 * Output rules that the app depends on (study/core.mjs validateCatalog):
 *   - every entry has id, title, course, component in {lectures,practical}, url, format
 *   - ids are unique
 *   - urls stay on drive.google.com / docs.google.com
 * Anything that breaks those rules makes the whole catalog invalid, and the app then
 * keeps the catalog it already has. So this script drops the bad row and reports it.
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';

const FOLDER_MIME = 'application/vnd.google-apps.folder';
const NATIVE_DOCS = {
  'application/vnd.google-apps.document': ['document', 'DOC'],
  'application/vnd.google-apps.spreadsheet': ['spreadsheets', 'SHEET'],
  'application/vnd.google-apps.presentation': ['presentation', 'PPT'],
  'application/vnd.google-apps.drawing': ['drawings', 'DRAW'],
};
const SKIP_MIME = new Set([
  'application/vnd.google-apps.shortcut',
  'application/vnd.google-apps.form',
  'application/vnd.google-apps.site',
  'application/vnd.google-apps.map',
  'application/vnd.google-apps.script',
]);

// Folder names win over file names, because a file dropped into "سكاشن" is practical
// material whatever it is called. تطبيق / سكشن are checked before محاضرة so that
// "تطبيقات المحاضرة الثانية" lands in practical, where it belongs.
const SUMMARIES = /ملخص|ملخصات|summary|summaries/i;
const POSTERS = /بوستر|بوسترات|poster/i;
const PRACTICAL = /سكشن|سكاشن|عملي|عملى|تطبيق|تطبيقات|تمارين|نماذج|practi|\bsec\b|section|\blab\b|tutorial/i;
const LECTURE = /محاضر|نظري|lec|theor/i;
// Checked in this order: a folder called "ملخصات" wins over a file called "ملخص المحاضرة".
const COMPONENT_HINTS = [[SUMMARIES, 'summaries'], [POSTERS, 'posters'], [PRACTICAL, 'practical'], [LECTURE, 'lectures']];

export function componentFor(path = [], name = '') {
  for (const part of [...path].reverse()) {
    for (const [pattern, component] of COMPONENT_HINTS) if (pattern.test(part)) return { component, guessed: false, fromFolder: true };
  }
  for (const [pattern, component] of COMPONENT_HINTS) if (pattern.test(name)) return { component, guessed: false, fromFolder: false };
  return { component: 'lectures', guessed: true, fromFolder: false };
}

// His root folder holds one folder per subject. The names are his, the ids are ours.
const COURSE_HINTS = [
  [/منزلي/, 'homeeconomics'], [/ريف/, 'rural'], [/رياض|حساب/, 'math'],
  [/كيمياء/, 'chemistry'], [/نبات/, 'botany'], [/حيوان/, 'zoology'], [/اقتصاد/, 'economics'],
];
export function courseIdForName(name) {
  // "إقتصاد عام" and "اقتصاد عام" are the same subject; his folders are not spelled consistently.
  const plain = String(name || '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه');
  for (const [pattern, id] of COURSE_HINTS) if (pattern.test(plain)) return id;
  return null;
}

export function formatFor(name, mimeType) {
  const native = mimeType && NATIVE_DOCS[mimeType];
  if (native) return native[1];
  const text = String(name || '').trim();
  const trailing = /\.([a-z0-9]{1,6})$/i.exec(text);
  if (trailing) return trailing[1].toUpperCase();
  // Some Drive names carry the extension at the front: ".pdf المحاضرة الخامسة".
  const leading = /^\.([a-z0-9]{1,6})\s/i.exec(text);
  if (leading) return leading[1].toUpperCase();
  if (mimeType) {
    const sub = (mimeType.split('/')[1] || '').replace(/^(vnd|x)-/, '').replace(/[^a-z0-9]/gi, '');
    if (sub) return sub.slice(0, 8).toUpperCase();
  }
  return 'FILE';
}

export function urlFor(id, mimeType) {
  const native = mimeType && NATIVE_DOCS[mimeType];
  if (native) return `https://docs.google.com/${native[0]}/d/${id}/edit`;
  return `https://drive.google.com/file/d/${id}/view`;
}

// Same document uploaded twice gets two ids and two names that differ only in spacing
// and extension. Compare on this key inside one course+component, keep one, report the rest.
export function titleKey(name) {
  return String(name || '')
    .replace(/[\u0640\u064B-\u0652]/g, '')
    .replace(/\.(pdf|docx?|pptx?|xlsx?|zip|rar|mp4|png|jpe?g)$/i, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[\s\u00a0._-]+/g, '')
    .toLowerCase();
}

const isIso = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value);

export function buildIndex({ files, courses, keepTitleDuplicates = false }) {
  const courseIds = new Set(courses.map(c => c.id));
  const skipped = [], suppressed = [], guessed = [];
  const byId = new Map(), byTitle = new Map();

  for (const file of files) {
    if (!file || typeof file.id !== 'string' || !/^[-\w]{10,200}$/.test(file.id)) { skipped.push({ id: file?.id || null, name: file?.name || '', reason: 'bad-id' }); continue; }
    if (file.kind === 'folder' || file.mimeType === FOLDER_MIME) { skipped.push({ id: file.id, name: file.name, reason: 'folder' }); continue; }
    if (file.trashed) { skipped.push({ id: file.id, name: file.name, reason: 'trashed' }); continue; }
    if (file.mimeType && SKIP_MIME.has(file.mimeType)) { skipped.push({ id: file.id, name: file.name, reason: 'unsupported-type' }); continue; }
    if (!courseIds.has(file.course)) { skipped.push({ id: file.id, name: file.name, reason: 'unknown-course' }); continue; }

    const title = String(file.name || '').replace(/\s+/g, ' ').trim().slice(0, 300);
    if (!title) { skipped.push({ id: file.id, name: file.name, reason: 'untitled' }); continue; }

    if (byId.has(file.id)) { skipped.push({ id: file.id, name: title, reason: 'same-id-twice' }); continue; }

    const { component, guessed: isGuess, fromFolder } = componentFor(file.path || [], title);
    // A tab decided by a real folder outranks one decided by the file name, which outranks a guess.
    const score = fromFolder ? 2 : (isGuess ? 0 : 1);
    const key = `${file.course}|${titleKey(title)}`;
    if (!keepTitleDuplicates && byTitle.has(key)) {
      const keptId = byTitle.get(key);
      const kept = byId.get(keptId);
      const keptScore = kept?.score ?? 0;
      // Two uploads of one document: keep the newer one when Drive tells us the dates.
      const newer = kept && isIso(file.modified) && isIso(kept.modified) && Date.parse(file.modified) > Date.parse(kept.modified);
      if (score > keptScore || (score === keptScore && newer)) {
        suppressed.push({ id: keptId, name: kept.title, kept: file.id });
        byId.delete(keptId);
      } else {
        suppressed.push({ id: file.id, name: title, kept: keptId });
        continue;
      }
    }
    byTitle.set(key, file.id);
    if (isGuess) guessed.push({ id: file.id, name: title, component });

    const material = {
      id: file.id,
      score,
      title,
      url: urlFor(file.id, file.mimeType),
      course: file.course,
      component,
      format: formatFor(title, file.mimeType),
    };
    if (Number.isFinite(Number(file.size)) && Number(file.size) > 0) material.size = Number(file.size);
    if (typeof file.modified === 'string' && file.modified) material.modified = file.modified;
    byId.set(file.id, material);
  }

  const order = new Map(courses.map((c, i) => [c.id, i]));
  const componentOrder = { lectures: 0, practical: 1 };
  for (const material of byId.values()) delete material.score;
  const materials = [...byId.values()].sort((a, b) =>
    (order.get(a.course) ?? 99) - (order.get(b.course) ?? 99)
    || componentOrder[a.component] - componentOrder[b.component]
    || a.title.localeCompare(b.title, 'ar', { numeric: true }));

  return { materials, skipped, suppressed, guessed };
}

function folderIdFromUrl(url) {
  const match = /\/folders\/([-\w]+)/.exec(String(url || ''));
  return match ? match[1] : null;
}

async function loadCourses(file = 'www/data.js') {
  const context = vm.createContext({});
  vm.runInContext(await readFile(file, 'utf8'), context);
  const courses = vm.runInContext('COURSES.map(c => ({ id: c.id, name: c.name, short: c.short, folder: c.folder }))', context);
  return courses.map(c => ({ ...c, folderId: folderIdFromUrl(c.folder) })).filter(c => c.folderId);
}

/* ------------------------------- Drive API ------------------------------- */

async function apiChildren(folderId, key) {
  const files = [];
  let pageToken = '';
  for (let page = 0; page < 20; page++) {
    const params = new URLSearchParams({
      q: `'${folderId}' in parents and trashed = false`,
      key,
      pageSize: '200',
      orderBy: 'name',
      fields: 'nextPageToken,files(id,name,mimeType,size,modifiedTime,trashed)',
      supportsAllDrives: 'true',
      includeItemsFromAllDrives: 'true',
    });
    if (pageToken) params.set('pageToken', pageToken);
    const response = await fetch(`https://www.googleapis.com/drive/v3/files?${params}`);
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`drive-api ${response.status}: ${body?.error?.message || 'request failed'}`);
    files.push(...(body.files || []));
    pageToken = body.nextPageToken || '';
    if (!pageToken) break;
  }
  return files;
}

async function collectApi(targets, key) {
  const out = [];
  async function walk(folderId, course, path, depth) {
    if (depth > 4) return;
    for (const item of await apiChildren(folderId, key)) {
      if (item.mimeType === FOLDER_MIME) await walk(item.id, course, [...path, item.name], depth + 1);
      else out.push({ id: item.id, name: item.name, mimeType: item.mimeType, size: item.size,
        modified: item.modifiedTime, trashed: !!item.trashed, course, path });
    }
  }
  for (const target of targets) await walk(target.folderId, target.course, target.path, 0);
  return out;
}

/* ---------------------------- Folder listing ----------------------------- */

const FOLDER_VIEW = 'https://drive.google.com/embeddedfolderview?id=';
const ENTRY_SPLIT = 'flip-entry" id="entry-';

async function folderViewChildren(folderId) {
  const response = await fetch(`${FOLDER_VIEW}${folderId}#list`, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; shatby-index/1.0)', Accept: 'text/html' },
  });
  if (!response.ok) throw new Error(`folderview ${response.status} for ${folderId}`);
  const html = await response.text();
  const chunks = html.split(ENTRY_SPLIT).slice(1);
  const items = [];
  for (const chunk of chunks) {
    const id = /^([-\w]+)/.exec(chunk);
    if (!id) continue;
    const isFolder = chunk.includes('/drive/folders/');
    const title = /<div class="flip-entry-title">([\s\S]*?)<\/div>/.exec(chunk);
    const modified = /<div class="flip-entry-last-modified"><div>([\s\S]*?)<\/div>/.exec(chunk);
    const name = title ? title[1].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ').trim() : '';
    items.push({ id: id[1], name, kind: isFolder ? 'folder' : 'file', modified: modified ? modified[1].trim() : undefined });
  }
  return items;
}

async function collectFolderView(targets, pauseMs = 250) {
  const out = [];
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  async function walk(folderId, course, path, depth) {
    if (depth > 4) return;
    for (const item of await folderViewChildren(folderId)) {
      await sleep(pauseMs);
      if (item.kind === 'folder') await walk(item.id, course, [...path, item.name], depth + 1);
      else out.push({ id: item.id, name: item.name, modified: item.modified, course, path });
    }
  }
  for (const target of targets) await walk(target.folderId, target.course, target.path, 0);
  return out;
}

/* ---------------------------------- CLI ---------------------------------- */

function arg(name, fallback = null) {
  const index = process.argv.indexOf(`--${name}`);
  return index > -1 && process.argv[index + 1] && !process.argv[index + 1].startsWith('--') ? process.argv[index + 1] : fallback;
}
const flag = name => process.argv.includes(`--${name}`);

// --root <folder id or url>: read the subject folders from the root he actually maintains
// and match them to course ids by name, instead of trusting the ids baked into www/data.js.
// His root holds "ترم أول", which holds the subjects, so descend until a level names a subject.
async function applyRoot(courses, rootArg, key) {
  if (!rootArg) return courses;
  const rootId = folderIdFromUrl(rootArg) || String(rootArg).trim();
  const foldersIn = async id => key
    ? (await apiChildren(id, key)).filter(item => item.mimeType === FOLDER_MIME).map(item => ({ id: item.id, name: item.name }))
    : (await folderViewChildren(id)).filter(item => item.kind === 'folder');
  let level = await foldersIn(rootId), subjects = [];
  for (let depth = 0; depth < 3 && level.length; depth++) {
    if (level.some(child => courseIdForName(child.name))) { subjects = level; break; }
    const next = [];
    for (const child of level) next.push(...await foldersIn(child.id));
    level = next;
  }
  const matched = new Map(), unmatched = [];
  for (const child of subjects) {
    const id = courseIdForName(child.name);
    if (id && !matched.has(id)) matched.set(id, child);
    else if (!id) unmatched.push(child.name);
  }
  if (!matched.size) throw new Error(`no subject folder under ${rootId} matched a course id`);
  for (const name of unmatched) console.log(`  ! folder "${name}" is not a subject this app knows; skipped`);
  const missing = courses.filter(c => !matched.has(c.id)).map(c => c.id);
  if (missing.length) console.log(`  ! no folder under the root for: ${missing.join(', ')} (keeping the id from www/data.js)`);
  return courses.map(c => matched.has(c.id) ? { ...c, folderId: matched.get(c.id).id, folderName: matched.get(c.id).name } : c);
}

// The seven folders the 0.4.0 catalog was built from. He still keeps material there, so both
// sets are read and merged by Drive file id.
const LEGACY_FOLDERS = {
  chemistry: '1MSS-a9_huHM6n50LUfc1zdhuSc69zckM',
  economics: '1920gb0yNwKfIY45yPszSvQGi_es19Mg-',
  homeeconomics: '12Saijr73ILgKiNR9xTP-A-flf2Mz7NRK',
  math: '1XzIWYTa6aDiE0kMPjSnZj1ipYhoxTAda',
  botany: '1n47Ix6IGvQxcTDVORugYb01hRn2p2tqj',
  zoology: '1zzc6LkcVMlTwtUM6cm46_FFe_gSNLRYy',
  rural: '1UlR9ASvh52FjRO-ceAQHDyJWdaWh7_Tn',
};

function targetsFor(courses) {
  const targets = courses.map(c => ({ folderId: c.folderId, course: c.id, path: [] }));
  if (flag('legacy') || !flag('no-legacy')) {
    for (const [course, folderId] of Object.entries(LEGACY_FOLDERS)) {
      if (courses.some(c => c.id === course) && !targets.some(t => t.folderId === folderId)) {
        targets.push({ folderId, course, path: [] });
      }
    }
  }
  return targets;
}

async function main() {
  const source = arg('source', process.env.GOOGLE_API_KEY ? 'api' : 'folderview');
  const outPath = arg('out', 'www/materials.json');
  const metaPath = arg('meta', 'www/data/index-meta.json');
  let courses = await loadCourses();
  if (!courses.length) throw new Error('no course folders found in www/data.js');

  let files, root = null;
  if (source === 'api') {
    const key = process.env.GOOGLE_API_KEY || arg('key');
    if (!key) throw new Error('GOOGLE_API_KEY is not set (or use --source folderview)');
    courses = await applyRoot(courses, arg('root'), key);
    root = arg('root');
    files = await collectApi(targetsFor(courses), key);
  } else if (source === 'folderview') {
    courses = await applyRoot(courses, arg('root'), null);
    root = arg('root');
    files = await collectFolderView(targetsFor(courses));
  } else {
    throw new Error(`unknown --source ${source}`);
  }
  console.log(`Indexing ${courses.length} course folders via ${source}${root ? ` from root ${root}` : ''}.`);

  const { materials, skipped, suppressed, guessed } = buildIndex({
    files, courses, keepTitleDuplicates: flag('keep-title-duplicates'),
  });

  let previous = [];
  try { previous = JSON.parse(await readFile(outPath, 'utf8')); } catch {}
  const before = new Set((Array.isArray(previous) ? previous : []).map(m => m.id));
  const after = new Set(materials.map(m => m.id));
  const added = materials.filter(m => !before.has(m.id)).map(m => ({ id: m.id, title: m.title }));
  const removed = (Array.isArray(previous) ? previous : []).filter(m => !after.has(m.id)).map(m => ({ id: m.id, title: m.title }));

  if (!materials.length) throw new Error('index is empty; refusing to overwrite ' + outPath);
  // A partial parse (Google markup drift) can drop a few files without looking like a failure.
  // 90% means any drop over a tenth stops the publish instead of shipping a truncated index.
  if (before.size >= 10 && after.size < before.size * 0.9 && !flag('force')) {
    throw new Error(`index shrank from ${before.size} to ${after.size} files (more than 10%); re-run with --force if that is real`);
  }

  const perCourse = Object.fromEntries(courses.map(c => [c.id, {
    lectures: materials.filter(m => m.course === c.id && m.component === 'lectures').length,
    practical: materials.filter(m => m.course === c.id && m.component === 'practical').length,
  }]));
  const rawPerCourse = Object.fromEntries(courses.map(c => [c.id, files.filter(f => f.course === c.id).length]));
  const meta = {
    schemaVersion: 1,
    rawPerCourse,
    generatedAt: new Date().toISOString(),
    source,
    root: root || null,
    materialCount: materials.length,
    perCourse,
    added,
    removed,
    guessedComponents: guessed,
    suppressedDuplicates: suppressed,
    skipped,
  };

  if (flag('dry-run')) {
    console.log(JSON.stringify(meta, null, 2));
    console.log(`Dry run: ${materials.length} files (${added.length} new, ${removed.length} gone, ${suppressed.length} duplicates folded, ${guessed.length} component guesses).`);
    return;
  }
  await mkdir('www/data', { recursive: true });
  await writeFile(outPath, JSON.stringify(materials) + '\n');
  await writeFile(metaPath, JSON.stringify(meta, null, 2) + '\n');
  console.log(`Indexed ${materials.length} files: ${added.length} new, ${removed.length} gone, ${suppressed.length} duplicates folded, ${guessed.length} component guesses, ${skipped.length} skipped.`);
  for (const m of added) console.log(`  + ${m.title.slice(0, 70)}`);
  for (const m of removed) console.log(`  - ${m.title.slice(0, 70)}`);
  for (const m of suppressed) console.log(`  = duplicate of ${m.kept}: ${m.name.slice(0, 60)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error('drive-index failed:', error.message); process.exit(1); });
}
