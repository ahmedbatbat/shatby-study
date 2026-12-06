export const STATE_KEY = 'shatby-study-v1';
export const CATALOG_KEY = 'shatby-catalog-v1';
export const CLOUD_CONFIG_KEY = 'shatby-cloud-config-v1';
export const CATALOG_URL = 'https://shatby-study.ahmeddalida401.chatgpt.site/data/current.json';
export const CONFIG_URL = 'https://shatby-study.ahmeddalida401.chatgpt.site/cloud-config.json';
export const COMPONENTS = ['lectures', 'practical', 'posters', 'summaries'];
const object = value => !!value && typeof value === 'object' && !Array.isArray(value);
const ids = values => [...new Set(Array.isArray(values) ? values.filter(x => typeof x === 'string' && x.length < 200) : [])];
const courseId = value => /^[a-z0-9_-]{1,40}$/.test(value || '') ? value : null;
const oneOf = (value, values, fallback) => values.includes(value) ? value : fallback;
const minutesValue = (value, fallback = 25) => Math.min(360, Math.max(10, Math.round(Number(value) || fallback)));
export const clock = value => /^\d{2}:\d{2}$/.test(value || '') ? Number(value.slice(0, 2)) * 60 + Number(value.slice(3)) : NaN;
export const time = minutes => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
export const validTime = value => Number.isFinite(clock(value)) && clock(value) < 1440 && Number(value.slice(3)) < 60;
export function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
  const date = new Date(value + 'T12:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
export function cairoParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date);
  const p = Object.fromEntries(parts.filter(p => p.type !== 'literal').map(p => [p.type, p.value]));
  const iso = `${p.year}-${p.month}-${p.day}`;
  return { iso, day: (new Date(iso + 'T12:00:00Z').getUTCDay() + 1) % 7, minutes: Number(p.hour) * 60 + Number(p.minute) };
}
export function addDays(iso, count) {
  return new Date(new Date(iso + 'T12:00:00Z').getTime() + count * 86400000).toISOString().slice(0, 10);
}
export function cairoDate(iso, hhmm) {
  if (!validDate(iso) || !validTime(hhmm)) return null;
  const wanted = new Date(iso + 'T' + hhmm + ':00Z').getTime();
  let result = wanted;
  for (let i = 0; i < 3; i++) {
    const p = cairoParts(new Date(result));
    result += wanted - new Date(p.iso + 'T' + time(p.minutes) + ':00Z').getTime();
  }
  const check = cairoParts(new Date(result));
  return check.iso === iso && check.minutes === clock(hhmm) ? new Date(result) : null;
}
export function normalizeState(raw = {}) {
  if (!object(raw)) raw = {};
  const section = Number(raw.profile?.section);
  return {
    profile: Number.isInteger(section) && section >= 1 && section <= 20 && typeof raw.profile?.name === 'string' ? { name: raw.profile.name.slice(0, 40), section } : null,
    done: object(raw.done) ? Object.fromEntries(Object.entries(raw.done).filter(([id, v]) => id.length < 200 && typeof v === 'boolean')) : {},
    tasks: (Array.isArray(raw.tasks) ? raw.tasks : []).filter(t => object(t) && typeof t.id === 'string' && typeof t.title === 'string').slice(0, 200).map(t => {
      const minutes = minutesValue(t.minutes);
      return { id: t.id.slice(0, 200), title: t.title.slice(0, 150), done: !!t.done, minutes, remainingMinutes: t.done ? 0 : Math.min(minutes, Math.max(0, Number.isFinite(Number(t.remainingMinutes)) ? Math.round(Number(t.remainingMinutes)) : minutes)), course: courseId(t.course), kind: oneOf(t.kind, ['study','review','questions','watch','summary'], 'study'), priority: oneOf(t.priority, ['high','normal','low'], 'normal'), difficulty: t.difficulty === 'hard' ? 'hard' : 'normal', file: typeof t.file === 'string' ? t.file.slice(0, 200) : null, source: typeof t.source === 'string' ? t.source.slice(0, 250) : null, due: typeof t.due === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(t.due) && validDate(t.due.slice(0, 10)) && validTime(t.due.slice(11)) ? t.due : null, createdAt: typeof t.createdAt === 'string' && Number.isFinite(Date.parse(t.createdAt)) ? t.createdAt : null, postponedOn: validDate(t.postponedOn) ? t.postponedOn : null };
    }),
    last: typeof raw.last === 'string' ? raw.last.slice(0, 200) : null,
    goal: typeof raw.goal === 'string' ? raw.goal.slice(0, 40) : null,
    favorites: ids(raw.favorites).slice(0, 500),
    history: (Array.isArray(raw.history) ? raw.history : []).filter(h => typeof h.id === 'string' && h.id.length < 200 && typeof h.at === 'string' && Number.isFinite(Date.parse(h.at))).slice(0, 20).map(h => ({id:h.id,at:h.at})),
    plans: object(raw.plans) ? Object.fromEntries(Object.entries(raw.plans).filter(([date, p]) => validDate(date) && object(p) && Array.isArray(p.entries)).slice(-30).map(([date, p]) => [date, { budget: Math.min(720, Math.max(30, Number(p.budget) || 60)), energy: oneOf(p.energy, ['light','normal','focused'], 'normal'), mode: oneOf(p.mode, ['balanced','exam','catchup','quick'], 'balanced'), selection: p.selection === 'manual' ? 'manual' : 'auto', selectedTaskIds: ids(p.selectedTaskIds).slice(0, 200), completedAt: typeof p.completedAt === 'string' && Number.isFinite(Date.parse(p.completedAt)) ? p.completedAt : null, entries: p.entries.filter(e => object(e) && typeof e.id === 'string' && typeof e.title === 'string').slice(0, 48).map((e, index) => ({ id: e.id.slice(0, 300), title: e.title.slice(0, 150), minutes: minutesValue(e.minutes || (validTime(e.start) && validTime(e.end) ? clock(e.end) - clock(e.start) : 25)), done: !!e.done, course:courseId(e.course),kind:oneOf(e.kind,['study','review','questions','watch','summary'],'study'),file:typeof e.file==='string'?e.file.slice(0,200):null,task:typeof e.task==='string'?e.task.slice(0,200):null,reason:typeof e.reason==='string'?e.reason.slice(0,150):'',source:typeof e.source==='string'?e.source.slice(0,250):null, order:Number.isFinite(Number(e.order))?Number(e.order):index })) }])) : {},
    planner: { weeklyMinutes: Array.from({length: 7}, (_, i) => Math.min(720, Math.max(0, Math.round(Number(raw.planner?.weeklyMinutes?.[i]) || 0)))) },
    reminders: { classes: !!raw.reminders?.classes, tasks: !!raw.reminders?.tasks, lead: [5, 10, 15, 30].includes(Number(raw.reminders?.lead)) ? Number(raw.reminders.lead) : 15 },
    syncMeta: object(raw.syncMeta) ? raw.syncMeta : { fields: {}, tombstones: {} }
  };
}
export function editPlanEntry({ plan, id, title, minutes }) {
  const current = plan?.entries.find(e => e.id === id);
  if (!current || typeof title !== 'string' || !title.trim()) throw new Error('plan-edit');
  minutes = minutesValue(minutes, current.minutes);
  const otherMinutes = plan.entries.filter(e => e.id !== id).reduce((sum, e) => sum + e.minutes, 0);
  if (otherMinutes + minutes > plan.budget) throw new Error('plan-budget');
  return { ...plan, completedAt: null, entries: plan.entries.map(e => e.id === id ? {...e,title:title.trim().slice(0,150),minutes} : e) };
}
export function validateCatalog(raw) {
  if (!object(raw) || raw.schemaVersion !== 1 || !Number.isInteger(raw.version) || raw.version < 1 || !Number.isFinite(Date.parse(raw.publishedAt))) throw new Error('catalog-version');
  if (!Array.isArray(raw.courses) || raw.courses.length < 1 || raw.courses.length > 30) throw new Error('catalog-courses');
  const courseIds = new Set();
  for (const c of raw.courses) {
    if (!/^[a-z0-9_-]{1,40}$/.test(c.id || '') || courseIds.has(c.id) || typeof c.name !== 'string' || typeof c.short !== 'string' || c.name.length > 160 || c.short.length > 70 || /[<>&"']/.test(c.name + c.short + (c.code || '')) || !/^https:\/\/drive\.google\.com\//.test(c.folder || '')) throw new Error('catalog-course');
    courseIds.add(c.id);
  }
  if (!object(raw.schedules) || !object(raw.groups)) throw new Error('catalog-schedules');
  for (let n = 1; n <= 20; n++) {
    if (!['A', 'B', 'C', 'D'].includes(raw.groups[n]) || !Array.isArray(raw.schedules[n]) || raw.schedules[n].length > 80) throw new Error('catalog-section');
    for (const s of raw.schedules[n]) {
      if (!Number.isInteger(s.day) || s.day < 0 || s.day > 6 || !validTime(s.start) || !validTime(s.end) || clock(s.end) <= clock(s.start) || !courseIds.has(s.course) || typeof s.type !== 'string' || typeof s.place !== 'string' || s.type.length > 80 || s.place.length > 160 || !['group', 'section'].includes(s.audience)) throw new Error('catalog-slot');
    }
  }
  if (!Array.isArray(raw.materials) || raw.materials.length > 5000) throw new Error('catalog-materials');
  const fileIds = new Set();
  for (const m of raw.materials) {
    if (typeof m.id !== 'string' || m.id.length > 200 || fileIds.has(m.id) || typeof m.title !== 'string' || m.title.length > 300 || !courseIds.has(m.course) || !COMPONENTS.includes(m.component) || !/^https:\/\/(drive|docs)\.google\.com\//.test(m.url || '') || typeof m.format !== 'string') throw new Error('catalog-material');
    fileIds.add(m.id);
  }
  return raw;
}
export function candidatesFor({ state, courses, materials, slots = [], iso, day = 0 }) {
  const priority = { high: 0, normal: 1, low: 2 };
  const candidates = state.tasks.filter(t => !t.done && (t.remainingMinutes ?? t.minutes) > 0 && t.postponedOn !== iso).sort((a, b) => (priority[a.priority] ?? 1) - (priority[b.priority] ?? 1) || String(a.createdAt || '').localeCompare(String(b.createdAt || ''))).map(t => ({ source: 'task:' + t.id, title: t.title, minutes: t.remainingMinutes ?? t.minutes ?? 25, task: t.id, course: t.course, kind: t.kind || 'study', priority: t.priority || 'normal', difficulty: t.difficulty || 'normal', file: t.file, reason: t.difficulty === 'hard' ? 'مهمة تقيلة؛ هنقسمها لخطوات' : t.priority === 'high' ? 'أولوية مهمة' : 'من مهامك' }));
  const used = new Set(candidates.filter(c => c.file).map(c => c.file));
  const nextDay = (day + 1) % 7;
  const ordered = [...slots.filter(s => s.day === nextDay && s.type !== 'محاضرة').map(s => ({ s, prepare: true })), ...slots.filter(s => s.day === day).map(s => ({ s, prepare: false }))];
  const seen = new Set();
  for (const { s, prepare } of ordered) {
    const key = s.course + ':' + (prepare ? 'prepare' : 'review');
    if (seen.has(key)) continue;
    seen.add(key);
    const c = courses.find(c => c.id === s.course);
    const component = s.type === 'محاضرة' ? 'lectures' : 'practical';
    const file = materials.find(m => m.course === s.course && m.component === component && !state.done[m.id] && !used.has(m.id));
    if (file) used.add(file.id);
    candidates.push({ source: key, title: `${prepare ? 'أجهّز' : 'أراجع'} ${c?.short || s.course} · ${s.type}`, minutes: 25, course: s.course, kind: prepare ? 'study' : 'review', priority: 'normal', file: file?.id || null, reason: prepare ? 'عشان حصة بكرة' : 'من جدول اليوم' });
  }
  for (const m of materials) if (!state.done[m.id] && !used.has(m.id)) {
    candidates.push({ source: 'file:' + m.id, title: m.title, minutes: 25, course: m.course, kind: 'study', priority: 'low', file: m.id, reason: 'ملف لسه مخلصتوش' });
    used.add(m.id);
  }
  return candidates;
}
export function buildPlan({ iso, budget, energy = 'normal', mode = 'balanced', selection = 'auto', selectedTaskIds = [], candidates, previous = [] }) {
  if (!validDate(iso)) throw new Error('plan-date');
  budget = Math.min(720, Math.max(30, Math.round(Number(budget) || 60)));
  energy = oneOf(energy, ['light','normal','focused'], 'normal');
  mode = oneOf(mode, ['balanced','exam','catchup','quick'], 'balanced');
  selection = selection === 'manual' ? 'manual' : 'auto';
  const selected = new Set(ids(selectedTaskIds));
  let ordered = [...candidates].filter(c => selection !== 'manual' || (c.task && selected.has(c.task)));
  const priority = { high: 0, normal: 1, low: 2 };
  const score = c => mode === 'exam' ? (['questions','review'].includes(c.kind) ? 0 : 2) + (priority[c.priority] || 0) : mode === 'catchup' ? (String(c.source).startsWith('catchup:') ? 0 : 2) + (priority[c.priority] || 0) : priority[c.priority] || 0;
  ordered.sort((a, b) => mode === 'quick' ? a.minutes - b.minutes : score(a) - score(b));
  const maxChunk = { light: 25, normal: 40, focused: 60 }[energy], entries = [];
  let total = 0;
  for (const c of ordered) {
    let left = Math.min(minutesValue(c.minutes), budget - total), part = 0;
    while (left >= 10 && total < budget) {
      const minutes = Math.min(maxChunk, left, budget - total);
      if (minutes < 10) break;
      const base = `${iso}:${c.source}:${part}`;
      const old = previous.find(e => e.id === base || (e.task && e.task === c.task && e.order === part));
      entries.push({ ...c, id: base, minutes, done: !!old?.done, order: entries.length, reason: c.minutes > maxChunk ? `${c.reason || 'من خطتك'} · جزء ${part + 1}` : c.reason });
      total += minutes; left -= minutes; part++;
    }
    if (total >= budget) break;
  }
  return { budget, energy, mode, selection, selectedTaskIds: [...selected], entries, total, remaining: Math.max(0, budget - total), limited: total < budget, completedAt: null };
}
export function sessionStatus(slots, now = new Date()) {
  const p = cairoParts(now);
  const current = slots.filter(s => s.day === p.day && clock(s.start) <= p.minutes && clock(s.end) > p.minutes);
  const upcoming = slots.map(s => { let offset = (s.day - p.day + 7) % 7; if (!offset && clock(s.start) <= p.minutes) offset = 7; const at = cairoDate(addDays(p.iso, offset), s.start); return { ...s, offset, minutesUntil: at ? Math.ceil((at - now) / 60000) : Infinity }; }).sort((a, b) => a.minutesUntil - b.minutesUntil)[0];
  return { current, upcoming };
}
export function notificationBatch({ state, slots, courses, now = new Date() }) {
  const p = cairoParts(now), result = [], usedIds = new Set();
  function idFor(key, category) {
    let hash = 2166136261;
    for (const c of key) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619) >>> 0;
    let id = category * 1_000_000 + hash % 900_000;
    while (usedIds.has(id)) id++;
    usedIds.add(id); return id;
  }
  if (state.reminders.classes && state.profile) for (let offset = 0; offset < 14; offset++) {
    const iso = addDays(p.iso, offset), day = (new Date(iso + 'T12:00:00Z').getUTCDay() + 1) % 7;
    for (const s of slots.filter(s => s.day === day)) {
      const date = cairoDate(iso, s.start);
      if (!date) continue;
      const at = new Date(date.getTime() - state.reminders.lead * 60000);
      if (at <= now) continue;
      const c = courses.find(c => c.id === s.course);
      result.push({ id: idFor(`${state.profile.section}:${iso}:${s.course}:${s.type}:${s.start}:${s.place}`, 1), title: `قرب وقت ${c?.short || s.course}`, body: `${s.type} ${s.start} · ${s.place}`, schedule: { at, allowWhileIdle: false }, channelId: 'study-reminders', extra: { source: 'shatby', route: '/course/' + s.course + (s.type === 'محاضرة' ? '' : '/practical') } });
    }
  }
  if (state.reminders.tasks) for (const t of state.tasks.filter(t => !t.done && t.due)) {
    const at = cairoDate(t.due.slice(0, 10), t.due.slice(11));
    if (at && at > now) result.push({ id: idFor(t.id, 2), title: 'خطوة صغيرة مستنياك', body: t.title, schedule: { at, allowWhileIdle: false }, channelId: 'study-reminders', extra: { source: 'shatby', route: '/tasks' } });
  }
  return result;
}
