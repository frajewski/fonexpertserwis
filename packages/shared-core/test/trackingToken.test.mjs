// Testy tokenu śledzenia – bez emulatora, tylko Node ≥ 20:
//   node --test packages/shared-core/test/trackingToken.test.mjs
// „Stary generator” to dosłowna kopia funkcji sprzed zmiany (commit 9b81f7d) –
// służy do porównania PRZED/PO w tych samych testach.
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateTrackingToken, TRACKING_TOKEN_RE } from '../src/utils/trackingToken.js';

const oldGenerate = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`;

const N = 200_000;

test('T1 format: nowy token = 16 hex + "-" + 16 hex i spełnia TRACKING_TOKEN_RE', () => {
  for (let i = 0; i < 1000; i += 1) {
    const t = generateTrackingToken();
    assert.match(t, /^[0-9a-f]{16}-[0-9a-f]{16}$/);
    assert.match(t, TRACKING_TOKEN_RE);
  }
});

test(`T2 unikalność: ${N} nowych tokenów bez kolizji`, () => {
  const seen = new Set();
  for (let i = 0; i < N; i += 1) seen.add(generateTrackingToken());
  assert.equal(seen.size, N);
});

test('T3 losowość bitów: każdy z 128 bitów ≈ 50% jedynek (5σ)', () => {
  const S = 20_000;
  const ones = new Array(128).fill(0);
  for (let i = 0; i < S; i += 1) {
    const hexStr = generateTrackingToken().replace('-', '');
    for (let b = 0; b < 32; b += 1) {
      const nib = parseInt(hexStr[b], 16);
      for (let k = 0; k < 4; k += 1) if (nib & (1 << (3 - k))) ones[b * 4 + k] += 1;
    }
  }
  const tol = 5 * Math.sqrt(S * 0.25);
  ones.forEach((c, i) => assert.ok(Math.abs(c - S / 2) < tol, `bit ${i}: ${c}/${S}`));
});

test('T4 PRZED: stary token zawiera czas – pierwsza część = Date.now() w base36 (jawna dla atakującego)', () => {
  const before = Date.now().toString(36);
  const t = oldGenerate();
  const after = Date.now().toString(36);
  const prefix = t.split('-')[0];
  assert.ok(prefix === before || prefix === after);
  assert.equal(prefix.length, 8);
});

test('T5 PO: nowy token nie zawiera czasu ani wspólnego prefiksu', () => {
  const a = generateTrackingToken().split('-')[0];
  const prefixes = new Set();
  for (let i = 0; i < 1000; i += 1) prefixes.add(generateTrackingToken().slice(0, 4));
  assert.ok(prefixes.size > 900, `zbyt mało różnych prefiksów: ${prefixes.size}`);
  assert.notEqual(a, Date.now().toString(36));
});

test('T6 PRZED: tokeny z tej samej sekundy mają wspólny prefiks czasowy (≥ 6 z 8 znaków)', () => {
  const tokens = Array.from({ length: 50 }, oldGenerate).map((t) => t.split('-')[0]);
  const same = tokens.filter((p) => p.slice(0, 6) === tokens[0].slice(0, 6)).length;
  assert.equal(same, 50);
});

test('T7 fail-closed: bez Web Crypto generator rzuca błąd, nie wraca do Math.random()', () => {
  const desc = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true });
  try {
    assert.throws(() => generateTrackingToken(), /kryptograficznego/);
  } finally {
    Object.defineProperty(globalThis, 'crypto', desc);
  }
});

test('T8 walidator formatu: przyjmuje stare i nowe tokeny, odrzuca śmieci', () => {
  assert.ok(TRACKING_TOKEN_RE.test(oldGenerate()));            // stary (base36-base36)
  assert.ok(TRACKING_TOKEN_RE.test(generateTrackingToken()));  // nowy
  for (const bad of ['', 'abc', 'a-b', '../etc/passwd', 'UPPER-CASE12', 'with space-abcd1234', 'x'.repeat(40), `${'a'.repeat(17)}-${'b'.repeat(8)}`, "abcd1234-'; drop"]) {
    assert.ok(!TRACKING_TOKEN_RE.test(bad), `powinien odrzucić: ${bad}`);
  }
});
