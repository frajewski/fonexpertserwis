// Minimalny zamiennik 'firebase/firestore' do testów logiki transakcji (bez emulatora).
// Odwzorowuje: dokumenty w pamięci z wersjami, runTransaction z optymistyczną
// kontrolą współbieżności (odczytany dokument zmieniony przed zatwierdzeniem =
// ponowienie), atomowe zatwierdzenie (błąd w środku = brak jakichkolwiek zapisów).
export const store = new Map(); // ścieżka -> { data, v }
let autoId = 0;
export const resetStore = () => { store.clear(); autoId = 0; };
const tick = () => new Promise((r) => setTimeout(r, 0));

export const collection = (_db, name) => ({ type: 'col', path: name });
export const doc = (a, ...rest) => {
  if (a && a.type === 'col') { autoId += 1; return { type: 'doc', path: `${a.path}/auto${autoId}`, id: `auto${autoId}` }; }
  const path = rest.join('/');
  return { type: 'doc', path, id: path.split('/').pop() };
};
const snapOf = (ref) => {
  const e = store.get(ref.path);
  return { id: ref.id, exists: () => !!e, data: () => (e ? structuredClone(e.data) : undefined), _v: e ? e.v : 0 };
};
export const serverTimestamp = () => '__SERVER_TS__';

export const runTransaction = async (_db, fn) => {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const reads = new Map();
    const writes = [];
    const tx = {
      get: async (ref) => { await tick(); const s = snapOf(ref); reads.set(ref.path, s._v); return s; },
      set: (ref, data, opts) => { writes.push({ op: 'set', ref, data, merge: !!(opts && opts.merge) }); return tx; },
      update: (ref, data) => { writes.push({ op: 'update', ref, data }); return tx; },
    };
    const result = await fn(tx); // wyjątek = brak zapisów
    await tick();
    const stale = [...reads].some(([p, v]) => (store.has(p) ? store.get(p).v : 0) !== v);
    if (stale) continue;
    for (const w of writes) {
      const cur = store.get(w.ref.path);
      if (w.op === 'update' && !cur) throw new Error(`update nieistniejącego dokumentu ${w.ref.path}`);
      const data = w.op === 'update' || w.merge ? { ...(cur ? cur.data : {}), ...w.data } : w.data;
      store.set(w.ref.path, { data: structuredClone(data), v: (cur ? cur.v : 0) + 1 });
    }
    return result;
  }
  throw new Error('Transakcja: zbyt wiele ponowień');
};
const noop = () => { throw new Error('nieobsługiwane w fake'); };
export const getDoc = noop, getDocs = noop, addDoc = noop, updateDoc = noop, deleteDoc = noop, setDoc = noop,
  query = noop, where = noop, orderBy = noop, onSnapshot = noop, limit = noop, startAfter = noop;
