// ============================================================
//  complaints.js – reklamacje napraw (tryb ekspresowy)
//
//  Reklamacja = osobne zlecenie z numerem oryginału i sufiksem „-R”
//  (14/2026-R, kolejna 14/2026-R2), oznaczone priorytetem, z polem
//  complaint: {
//    originalRepairId, originalNumber, originalWork, originalIssuedAt,
//    warrantyEndDate, inWarranty, originalParts [{name, quantity}],
//    originalPartsSource, originalPartsInvoice, reason, details, reportedAt,
//    deadlineAt (+14 dni – §9 regulaminu), decision ('repair' | 'refund' |
//    'rejected' | null), decisionNote, refundAmount, decidedAt, decidedBy
//  }
//  Finanse: zwrot = serviceCost −kwota; naprawa gratis = części z „Prace
//  i części” (i ewentualny koszt spoza magazynu) jako partsCost oraz
//  serviceCost −koszt (łącznie 0 zł dla klienta) – RepairDetailPage
//  handleSaveWork lustrzanie odejmuje koszt części w reklamacji, więc
//  koszt reklamacji sam odejmuje się od zysku w statystykach.
// ============================================================
import { COMPANY } from '../constants/shopInfo';
import STATUS from '../constants/statuses';

export const COMPLAINT_DAYS = 14;

export const COMPLAINT_REASONS = [
  'Usterka wróciła / nie działa jak po naprawie',
  'Bateria trzyma krótko / wyłącza się',
  'Wyświetlacz / dotyk',
  'Ładowanie / gniazdo',
  'Inne',
];

export const DECISIONS = {
  repair: { label: 'Uznana – naprawa gratis', icon: '✅' },
  refund: { label: 'Uznana – zwrot pieniędzy', icon: '💸' },
  rejected: { label: 'Nieuznana', icon: '❌' },
};

const fmtDay = (iso) => new Date(iso).toLocaleDateString('pl-PL', { day: 'numeric', month: 'numeric' });

export const isComplaint = (r) => !!r?.complaint?.originalRepairId;

// Reklamacja, w której części są kosztem serwisu (nie ceną dla klienta):
// wszystko poza decyzją „nieuznana” (wtedy klient płaci za naprawę)
export const isFreeComplaint = (r) => isComplaint(r) && r.complaint.decision !== 'rejected';

// Dni do terminu odpowiedzi (ujemne = po terminie); null gdy decyzja już jest
export const daysToDeadline = (r) => {
  if (!isComplaint(r) || r.complaint.decision || !r.complaint.deadlineAt) return null;
  return Math.ceil((new Date(r.complaint.deadlineAt).getTime() - Date.now()) / 864e5);
};

export const nextComplaintNumber = (original, existingCount) =>
  `${original.displayNumber || original.id}-R${existingCount > 0 ? existingCount + 1 : ''}`;

// Dane nowego zlecenia reklamacyjnego z wydanego zlecenia
export function buildComplaintRepair(original, { reason, details, number }) {
  const now = new Date();
  const warrantyEnd = original.warrantyEndDate || null;
  const originalWork = original.workDescription || original.description || '';
  return {
    displayNumberOverride: number,
    customerId: original.customerId,
    brand: original.brand || '',
    model: original.model || '',
    imei: original.imei || '',
    screenLock: original.screenLock || '',
    description: `REKLAMACJA do zlecenia ${original.displayNumber}: ${reason}${details ? ` — ${details}` : ''}`,
    status: STATUS.ACCEPTED,
    priority: true,
    photos: [],
    partsCost: 0,
    serviceCost: 0,
    deposit: 0,
    estimateAccepted: true, // reklamacja nie czeka na akceptację kosztorysu
    documentType: original.documentType || '',
    customerNip: original.customerNip || '',
    termsAccepted: original.termsAccepted || null,
    complaint: {
      originalRepairId: original.id,
      originalNumber: original.displayNumber || '',
      originalWork: originalWork.slice(0, 300),
      originalIssuedAt: original.issuedAt || null,
      warrantyEndDate: warrantyEnd,
      inWarranty: !!warrantyEnd && new Date(warrantyEnd) >= now,
      // Co poszło w oryginalnej naprawie i skąd – do rozliczenia z dostawcą
      originalParts: (original.usedParts || []).map((p) => ({ name: p.name || '', quantity: p.quantity || 1, fromStock: !!p.partId })),
      originalPartsSource: original.partsSource || '',
      originalPartsInvoice: original.partsInvoiceNumber || '',
      reason,
      details: details || '',
      reportedAt: now.toISOString(),
      deadlineAt: new Date(now.getTime() + COMPLAINT_DAYS * 864e5).toISOString(),
      decision: null,
    },
  };
}

const device = (r) => `${r.brand || ''} ${r.model || ''}`.trim() || 'urządzenia';

export function complaintSmsText(r, kind, customerName = '') {
  const hi = `Dzień dobry${customerName ? ` ${customerName}` : ''}!`;
  const c = r.complaint || {};
  const raw = (c.decisionNote || '').trim().replace(/\.+$/, '');
  const note = raw ? ` ${raw.charAt(0).toUpperCase()}${raw.slice(1)}.` : '';
  switch (kind) {
    case 'intake':
      return `${hi} Przyjęliśmy reklamację ${device(r)} (zlecenie ${c.originalNumber}). Numer reklamacji: ${r.displayNumber}. `
        + `Zajmiemy się nią priorytetowo, odpowiedź najpóźniej do ${fmtDay(c.deadlineAt)}. Fonexpert`;
    case 'repair':
      return `${hi} Reklamacja ${r.displayNumber} (${device(r)}) uznana — naprawimy urządzenie bezpłatnie.${note} Damy znać SMS-em, gdy będzie gotowe. Fonexpert`;
    case 'refund':
      return `${hi} Reklamacja ${r.displayNumber} (${device(r)}) uznana — zwrócimy ${c.refundAmount || 0} zł.${note} Zapraszamy do punktu. Fonexpert`;
    case 'rejected':
      return `${hi} Reklamacja ${r.displayNumber} (${device(r)}) nie została uznana${raw ? `: ${raw}.` : '.'} Możemy wykonać płatną naprawę — zadzwoń: ${COMPANY.phone}. Fonexpert`;
    default:
      return '';
  }
}
