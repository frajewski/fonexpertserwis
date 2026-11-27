// ============================================================
//  trackingToken.js – token linku śledzenia naprawy (WSPÓŁDZIELONE)
//
//  Token jest jedyną „tajemnicą” w linku/QR przekazywanym klientowi
//  (<adres panelu klienta>/?token=…), więc musi być nieprzewidywalny:
//  128 bitów z kryptograficznego generatora (Web Crypto), nie z Math.random().
//
//  Format: 16 znaków hex „-” 16 znaków hex (np. 3fa9c1d27b40e855-91c0ab34d2e6f781).
//  Pasuje do TRACKING_TOKEN_RE w skanerze QR i do formatu starych tokenów
//  (base36-base36), więc stare linki i wydrukowane QR nadal działają.
// ============================================================

/** Format akceptowany przez skaner QR i funkcje (nowe i stare tokeny). */
export const TRACKING_TOKEN_RE = /^[a-z0-9]{4,16}-[a-z0-9]{4,16}$/;

const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

export const generateTrackingToken = () => {
  const c = globalThis.crypto;
  if (!c || typeof c.getRandomValues !== 'function') {
    // Świadomie bez cichego powrotu do Math.random()
    throw new Error('Brak kryptograficznego generatora losowego – nie można utworzyć tokenu.');
  }
  const bytes = c.getRandomValues(new Uint8Array(16));
  return `${hex(bytes.slice(0, 8))}-${hex(bytes.slice(8))}`;
};
