// ============================================================
//  tradeExtras.js – zadatek/rezerwacja i reklamacja sprzedanego telefonu
//  (moduł Skup). Dane siedzą w dokumencie telefonu (phones/{id}):
//
//  reservation: { name, phone, price, amount, kind: 'zadatek'|'zaliczka',
//    method, paidAt, until, by, status: 'active', wasWebListed }
//  reservationHistory: [ ...zamknięte rezerwacje ze statusem
//    completed | forfeited (zadatek zatrzymany) | refunded (zwrócony) ]
//  saleComplaints: [ { id, no, name, phone, reportedAt, deadlineAt, reason,
//    details, demand, soldAt, sellPrice, warrantyEndDate, inWarranty,
//    statutoryEnd, inStatutory, decision, decisionNote, cost, refundAmount,
//    decidedAt, decidedBy } ]
//
//  Prawo (do weryfikacji przez prawnika):
//  • zadatek – art. 394 k.c.: przy odbiorze zalicza się na cenę; klient
//    rezygnuje → sklep może go zatrzymać; sklep nie wyda → klient może
//    żądać podwójnej kwoty. Zaliczka – zawsze do zwrotu.
//  • reklamacja konsumenta – ustawa o prawach konsumenta: odpowiedzialność
//    za niezgodność z umową 2 lata od wydania (art. 43c, także towar używany),
//    odpowiedź w 14 dni (art. 7a), inaczej żądanie uznane. Najpierw naprawa
//    lub wymiana, obniżka/zwrot pieniędzy w dalszej kolejności (art. 43d–43e).
//  • gwarancja sklepu (1–6 mies.) jest DODATKOWA, nie zastępuje powyższego.
// ============================================================

export const RESERVATION_DAYS = 7;
export const SALE_COMPLAINT_DAYS = 14;
export const STATUTORY_MONTHS = 24;

export const DEPOSIT_KINDS = {
  zadatek: { label: 'Zadatek', hint: 'Klient rezygnuje → zostaje u Ciebie. Ty nie wydasz telefonu → oddajesz podwójnie.' },
  zaliczka: { label: 'Zaliczka', hint: 'Zawsze do zwrotu, gdy klient zrezygnuje.' },
};

const DAY = 24 * 60 * 60 * 1000;
const addMonths = (iso, m) => { const d = new Date(iso); d.setMonth(d.getMonth() + m); return d.toISOString(); };
const toNum = (v) => Math.max(0, Number(String(v ?? '').replace(',', '.')) || 0);
export { toNum };

export const activeReservation = (p) => (p?.reservation?.status === 'active' ? p.reservation : null);
export const isReservationOverdue = (r) => {
  if (!r?.until) return false;
  const end = new Date(r.until); end.setHours(23, 59, 59, 999);
  return end.getTime() < Date.now();
};

export function buildReservation({ name, phone, price, amount, kind, method, days, by, wasWebListed }) {
  const now = new Date();
  return {
    name: name.trim(), phone: phone.trim(), price: toNum(price), amount: toNum(amount),
    kind: kind === 'zaliczka' ? 'zaliczka' : 'zadatek', method: method || 'gotówka',
    paidAt: now.toISOString(), until: new Date(now.getTime() + (Number(days) || RESERVATION_DAYS) * DAY).toISOString(),
    by: by || '', status: 'active', wasWebListed: !!wasWebListed,
  };
}

// Zamknięcie rezerwacji: patch do updatePhone (historia + przywrócenie na stronę)
export function closeReservationPatch(phone, status, extra = {}) {
  const r = phone.reservation;
  if (!r) return {};
  const closed = { ...r, ...extra, status, closedAt: new Date().toISOString() };
  return {
    reservation: null,
    reservationHistory: [...(phone.reservationHistory || []), closed],
    // Wraca na stronę tylko gdy telefon dalej jest na sprzedaż
    ...(status !== 'completed' && r.wasWebListed ? { webListed: true } : {}),
  };
}

// ---------- Reklamacje sprzedaży ----------
export const SALE_COMPLAINT_REASONS = [
  'Nie ładuje', 'Bateria trzyma krótko', 'Ekran / dotyk', 'Głośnik / mikrofon', 'Aparat',
  'Zasięg / Wi-Fi / Bluetooth', 'Face ID / Touch ID', 'Restartuje się / zawiesza', 'Niezgodny z opisem', 'Inne',
];

// Czego żąda klient (kolejność z ustawy: najpierw naprawa / wymiana)
export const CLIENT_DEMANDS = {
  repair: 'Naprawa', replace: 'Wymiana na inny', discount: 'Obniżenie ceny', withdraw: 'Zwrot pieniędzy (odstąpienie)',
};

export const SALE_DECISIONS = {
  repair: { label: '🔧 Naprawiony', sms: 'naprawiony bezpłatnie' },
  replace: { label: '🔄 Wymieniony', sms: 'wymieniony na inny egzemplarz' },
  discount: { label: '💸 Obniżka ceny', sms: 'uznana – obniżamy cenę' },
  withdraw: { label: '↩️ Zwrot pieniędzy', sms: 'uznana – zwracamy pieniądze' },
  rejected: { label: '❌ Nieuznana', sms: 'nieuznana' },
};

export const openSaleComplaint = (p) => (p?.saleComplaints || []).find((c) => !c.decision) || null;

export function legalStatusAt(phone, atIso = new Date().toISOString()) {
  const at = new Date(atIso);
  const soldAt = phone.soldAt || null;
  const warrantyEndDate = phone.warrantyEndDate || (soldAt && phone.warrantyMonths ? addMonths(soldAt, phone.warrantyMonths) : null);
  const statutoryEnd = soldAt ? addMonths(soldAt, STATUTORY_MONTHS) : null;
  return {
    warrantyEndDate, inWarranty: !!warrantyEndDate && new Date(warrantyEndDate) >= at,
    statutoryEnd, inStatutory: !!statutoryEnd && new Date(statutoryEnd) >= at,
  };
}

export function buildSaleComplaint(phone, { name, phone: tel, reason, details, demand }) {
  const now = new Date();
  const legal = legalStatusAt(phone, now.toISOString());
  return {
    id: `c${now.getTime()}`, no: (phone.saleComplaints || []).length + 1,
    name: (name || '').trim(), phone: (tel || '').trim(),
    reportedAt: now.toISOString(), deadlineAt: new Date(now.getTime() + SALE_COMPLAINT_DAYS * DAY).toISOString(),
    reason, details: (details || '').trim(), demand: demand || 'repair',
    soldAt: phone.soldAt || null, sellPrice: phone.sellPrice || 0, ...legal,
    decision: null, decisionNote: '', cost: 0, refundAmount: 0, decidedAt: null, decidedBy: '',
  };
}

export const daysLeft = (iso) => Math.ceil((new Date(iso).getTime() - Date.now()) / DAY);

// Odstąpienie: telefon wraca na stan, sprzedaż ląduje w historii
export function withdrawSalePatch(phone, refundAmount) {
  return {
    status: 'Skupiony',
    saleHistory: [...(phone.saleHistory || []), {
      soldAt: phone.soldAt || null, sellPrice: phone.sellPrice || 0, paymentMethod: phone.paymentMethod || '',
      warrantyMonths: phone.warrantyMonths || 0, returnedAt: new Date().toISOString(), refundAmount: toNum(refundAmount),
    }],
    sellPrice: 0, soldAt: null, warrantyMonths: 0, warrantyEndDate: null, paymentMethod: null, depositApplied: 0,
  };
}

export function saleComplaintSmsText(c, phone) {
  const dev = `${phone.brand || ''} ${phone.model || ''}`.trim();
  if (!c.decision) return `Fonexpert: przyjęliśmy reklamację telefonu ${dev}. Odpowiemy najpóźniej do ${new Date(c.deadlineAt).toLocaleDateString('pl-PL')}.`;
  const d = SALE_DECISIONS[c.decision];
  const note = c.decisionNote ? ` ${c.decisionNote.charAt(0).toUpperCase()}${c.decisionNote.slice(1)}${/[.!?]$/.test(c.decisionNote) ? '' : '.'}` : '';
  return `Fonexpert: reklamacja telefonu ${dev} – ${d?.sms || c.decision}.${note} Tel. 739 696 665.`;
}
