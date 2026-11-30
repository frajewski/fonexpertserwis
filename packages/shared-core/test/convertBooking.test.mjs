// Testy logiki convertBookingToRepair (zadanie 3) na zamienniku Firestore w pamięci.
// Sprawdzają logikę transakcji (idempotencja, atomowość, współbieżność); zachowanie
// prawdziwego Firestore potwierdza test ręczny w panelu.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const srcDir = path.join(here, '..', 'src');
const fakeUrl = pathToFileURL(path.join(here, 'fakeFirestore.mjs')).href;
let source = fs.readFileSync(path.join(srcDir, 'firestoreDb.js'), 'utf8')
  .replace("from 'firebase/firestore'", `from '${fakeUrl}'`)
  .replace("from './constants/statuses.js'", `from '${pathToFileURL(path.join(here, 'fakeStatuses.mjs')).href}'`)
  .replace(/from '\.\//g, `from '${pathToFileURL(srcDir).href}/`);
const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'convtest-')), 'firestoreDb.mjs');
fs.writeFileSync(tmp, source);
const { createFirestoreDb } = await import(pathToFileURL(tmp).href);
const fake = await import(fakeUrl);
const { store, resetStore } = fake;
const dbApi = createFirestoreDb({});
const year = new Date().getFullYear();

const seedBooking = (extra = {}) => store.set('bookingRequests/b1', { v: 1, data: {
  status: 'Zaakceptowany', brand: 'Apple', model: 'X', customerName: 'Jan', customerPhone: '111222333',
  termsAccepted: { version: '26.10.2026', at: '2026-11-30T10:00:00.000Z', via: 'online-rezerwacja' }, ...extra } });
const build = (bk, cid) => ({ customerId: cid, bookingId: bk.id, brand: bk.brand, model: bk.model, status: 'Przyjęte',
  ...(bk.termsAccepted ? { termsAccepted: bk.termsAccepted } : {}) });
const convert = (extra = {}) => dbApi.convertBookingToRepair({ bookingId: 'b1', customerId: null,
  walkIn: { name: 'Jan', phone: '111222333', email: '' }, buildRepairData: build, changedBy: 'Test', ...extra });
const repairs = () => [...store.keys()].filter((k) => k.startsWith('repairs/'));
const users = () => [...store.keys()].filter((k) => k.startsWith('users/'));

test('K1 poprawna konwersja: zlecenie, numer, token, klient, status, regulamin', async () => {
  resetStore(); seedBooking();
  const r = await convert();
  assert.equal(r.alreadyConverted, false);
  assert.equal(r.displayNumber, `1/${year}`);
  assert.match(r.trackingToken, /^[0-9a-f]{16}-[0-9a-f]{16}$/);
  assert.equal(repairs().length, 1);
  assert.equal(users().length, 1);
  const b = store.get('bookingRequests/b1').data;
  assert.equal(b.status, 'Przekształcony');
  assert.equal(b.linkedRepairId, r.id);
  assert.equal(b.customerId, store.get(users()[0]).data && users()[0].split('/')[1]);
  assert.equal(store.get(`repairs/${r.id}`).data.termsAccepted.version, '26.10.2026');
  assert.equal(store.get(`counters/${year}`).data.count, 1);
});

test('K2 ponowienie po konwersji zwraca to samo zlecenie, bez nowego numeru i klienta', async () => {
  resetStore(); seedBooking();
  const a = await convert();
  const b = await convert();
  assert.equal(b.alreadyConverted, true);
  assert.equal(b.id, a.id);
  assert.equal(repairs().length, 1);
  assert.equal(users().length, 1);
  assert.equal(store.get(`counters/${year}`).data.count, 1);
});

test('K3 dwa równoległe wywołania: jedno zlecenie, jeden numer, jeden klient', async () => {
  resetStore(); seedBooking();
  const [a, b] = await Promise.all([convert(), convert()]);
  assert.equal(a.id, b.id);
  assert.equal([a, b].filter((x) => x.alreadyConverted).length, 1);
  assert.equal(repairs().length, 1);
  assert.equal(store.get(`counters/${year}`).data.count, 1);
});

test('K4 błąd w trakcie (buildRepairData rzuca): nic nie zapisane, rezerwacja bez zmian', async () => {
  resetStore(); seedBooking();
  await assert.rejects(convert({ buildRepairData: () => { throw new Error('boom'); } }), /boom/);
  assert.equal(repairs().length, 0);
  assert.equal(users().length, 0);
  assert.equal(store.has(`counters/${year}`), false);
  assert.equal(store.get('bookingRequests/b1').data.status, 'Zaakceptowany');
});

test('K5 rezerwacja w złym statusie jest odrzucona bez zapisów', async () => {
  resetStore(); seedBooking({ status: 'Oczekuje' });
  await assert.rejects(convert(), /Zaakceptowany/);
  assert.equal(repairs().length, 0);
  assert.equal(users().length, 0);
});

test('K6 istniejący klient: nie tworzy nowego, zapisuje jego id', async () => {
  resetStore(); seedBooking();
  const r = await convert({ customerId: 'cust1', walkIn: null });
  assert.equal(users().length, 0);
  assert.equal(store.get(`repairs/${r.id}`).data.customerId, 'cust1');
  assert.equal(store.get('bookingRequests/b1').data.customerId, 'cust1');
});

test('K7 licznik numerów rośnie dla kolejnych rezerwacji', async () => {
  resetStore(); seedBooking();
  store.set('bookingRequests/b2', { v: 1, data: { status: 'Zaakceptowany', brand: 'Samsung', customerName: 'Ola', customerPhone: '1' } });
  const a = await convert();
  const b = await dbApi.convertBookingToRepair({ bookingId: 'b2', customerId: 'c', buildRepairData: build });
  assert.equal(a.displayNumber, `1/${year}`);
  assert.equal(b.displayNumber, `2/${year}`);
});

test('K8 powiązane zlecenie usunięte: czytelny błąd zamiast duplikatu', async () => {
  resetStore(); seedBooking({ status: 'Przekształcony', linkedRepairId: 'zgubione' });
  await assert.rejects(convert(), /powiązane zlecenie nie istnieje/);
  assert.equal(repairs().length, 0);
});
