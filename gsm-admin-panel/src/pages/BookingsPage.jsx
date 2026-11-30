// ============================================================
//  BookingsPage.jsx – „Rezerwacje” (/rezerwacje)
//
//  Zgłoszenia ze strony klienta („Umów naprawę”, gsmw). Kliknięcie w zgłoszenie
//  rozwija pełne szczegóły.
//
//  Ścieżka domyślna – WYCENA DO AKCEPTACJI: „Wyślij wycenę” zapisuje cenę,
//  zadatek i losowy quoteToken, status „Wycena wysłana” i proponuje SMS
//  z linkiem SHOP.clientUrl/wycena/<token>. Klient potwierdza tam wycenę
//  i regulamin (funkcja respondBookingQuoteWeb), dostaje numer rezerwacji
//  i instrukcję zadatku, a personel – push.
//
//  Ścieżka skrócona (stały klient) – „Przyjmij bez wyceny”:
//    • nadaje numer rezerwacji (R001/2026 – licznik w counters/bookings-ROK),
//    • zapisuje odpowiedź dla klienta, wstępną cenę i ewentualny zadatek,
//    • proponuje SMS z numerem i – przy zadatku – instrukcją wpłaty BLIK-iem
//      na numer telefonu z numerem rezerwacji w tytule.
//  Wpłatę zadatku oznaczasz ręcznie; przy tworzeniu zlecenia przechodzi ona
//  do zlecenia jako zadatek (i do raportu Kasy).
// ============================================================

import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { doc, runTransaction } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '../firebase/firebaseConfig';
import StoragePhotos from '../components/StoragePhotos';
import useStore from '../store/useStore';
import { BOOKING_STATUS, BOOKING_STATUS_ICONS } from '../constants/bookingStatuses';
import STATUS from '../constants/statuses';
import SHOP from '../constants/shopInfo';
import './BookingsPage.css';

const TONE = {
  [BOOKING_STATUS.PENDING]: 'wait', [BOOKING_STATUS.QUOTED]: 'info', [BOOKING_STATUS.ACCEPTED]: 'good',
  [BOOKING_STATUS.RESCHEDULED]: 'info', [BOOKING_STATUS.REJECTED]: 'warn', [BOOKING_STATUS.CONVERTED]: 'neutral',
};
const ACTIVE = [BOOKING_STATUS.PENDING, BOOKING_STATUS.QUOTED, BOOKING_STATUS.ACCEPTED];

const normalizePhone = (v) => (v || '').replace(/\D/g, '').replace(/^48/, '');
const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString('pl-PL', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—');
const fmtDateTime = (iso) => (iso ? new Date(iso).toLocaleString('pl-PL', { dateStyle: 'short', timeStyle: 'short' }) : '—');
const fmtPreferred = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || '')
  ? new Date(`${v}T12:00:00`).toLocaleDateString('pl-PL', { weekday: 'long', day: 'numeric', month: 'long' })
  : v);
const toNumber = (v) => parseFloat(String(v || '').replace(',', '.')) || 0;
const deviceName = (b) => [b.brand, b.model].filter(Boolean).join(' ');

// Kolejny numer rezerwacji: R001/2026, R002/2026… (transakcja – bez duplikatów)
async function nextBookingNumber() {
  const year = new Date().getFullYear();
  const ref = doc(db, 'counters', `bookings-${year}`);
  const seq = await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    const next = (snap.exists() ? snap.data().last || 0 : 0) + 1;
    tx.set(ref, { last: next }, { merge: true });
    return next;
  });
  return `R${String(seq).padStart(3, '0')}/${year}`;
}

// Losowy token linku do wyceny (32 znaki hex)
const newQuoteToken = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) => x.toString(16).padStart(2, '0')).join('');
const quoteUrl = (token) => `${SHOP.clientUrl}/wycena/${token}`;
// Wycena jest ważna 48 h – potem funkcja expireBookingQuotes anuluje rezerwację
const QUOTE_VALID_HOURS = 48;
const quoteExpiry = (b) => b.quoteExpiresAt
  || (b.quotedAt ? new Date(new Date(b.quotedAt).getTime() + QUOTE_VALID_HOURS * 3600e3).toISOString() : null);
const hoursLeft = (b) => (quoteExpiry(b) ? Math.max(0, Math.ceil((new Date(quoteExpiry(b)).getTime() - Date.now()) / 3600e3)) : null);
const fmtUntil = (iso) => new Date(iso).toLocaleString('pl-PL', { weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });

function quoteSmsText(b, { price, note, deposit, token, expiresAt }) {
  return [
    `Dzień dobry! Wycena naprawy ${deviceName(b) || 'urządzenia'}: ${price} zł.`,
    note,
    deposit ? `Rezerwacja terminu wymaga zadatku ${deposit} zł.` : '',
    `Potwierdź wycenę${expiresAt ? ` do ${fmtUntil(expiresAt)}` : ' w ciągu 48 h'}: ${quoteUrl(token)}`,
    SHOP.name,
  ].filter(Boolean).join(' ');
}

function acceptSmsText(b, { number, note, price, deposit }) {
  return [
    `Dzień dobry! Rezerwacja ${number} (${deviceName(b)}) przyjęta.`,
    note,
    price ? `Wstępna cena: ${price} zł.` : '',
    deposit ? `Prosimy o zadatek ${deposit} zł BLIK-iem na nr ${SHOP.blikPhone}, w tytule: ${number}. W razie rezygnacji lub nieprzybycia bez wcześniejszego powiadomienia zadatek przepada.` : '',
    SHOP.name,
  ].filter(Boolean).join(' ');
}

// Wysyłka przez bramkę; wpis trafia do historii SMS zgłoszenia
async function sendBookingSms(booking, text) {
  await httpsCallable(functions, 'sendSmsToCustomer')({ phone: booking.customerPhone, text, bookingId: booking.id, kind: 'booking' });
}

function Detail({ label, children }) {
  return (
    <>
      <dt className="bk-dt">{label}</dt>
      <dd className="bk-dd">{children}</dd>
    </>
  );
}

export default function BookingsPage() {
  const navigate = useNavigate();
  const bookings = useStore((s) => s.getVisibleBookings());
  const updateBooking = useStore((s) => s.updateBooking);
  const deleteBooking = useStore((s) => s.deleteBooking);
  const isAdmin = useStore((s) => s.currentUser?.role === 'admin');
  const getUserById = useStore((s) => s.getUserById);
  const customers = useStore((s) => s.getCustomers());
  const convertBookingToRepair = useStore((s) => s.convertBookingToRepair);

  const [openId, setOpenId] = useState(null);
  const [showAll, setShowAll] = useState(false);
  const [drafts, setDrafts] = useState({});
  const [busyId, setBusyId] = useState(null);
  // Okienko edycji SMS przed wysłaniem: { booking, text, resolve, sending }
  const [smsDialog, setSmsDialog] = useState(null);

  // Pokazuje treść do edycji; zwraca obietnicę, która kończy się po wysłaniu albo „Nie wysyłaj”
  const offerSms = (booking, text) => {
    if (!booking.customerPhone) { alert('Zgłoszenie nie ma numeru telefonu – SMS nie zostanie wysłany.'); return Promise.resolve(); }
    return new Promise((resolve) => setSmsDialog({ booking, text, resolve, sending: false }));
  };
  const closeSmsDialog = () => { smsDialog?.resolve(); setSmsDialog(null); };
  const confirmSmsDialog = async () => {
    const text = smsDialog.text.trim();
    if (!text) { alert('Treść SMS jest pusta.'); return; }
    setSmsDialog((d) => ({ ...d, sending: true }));
    try {
      await sendBookingSms(smsDialog.booking, text);
      closeSmsDialog();
    } catch (err) {
      alert(err?.message || 'Nie udało się wysłać SMS.');
      setSmsDialog((d) => (d ? { ...d, sending: false } : d));
    }
  };

  // Zadatek domyślnie zaznaczony – nowy klient bez zadatku często nie odbiera telefonu
  const draft = (id) => ({ note: '', price: '', depositRequired: true, deposit: '', ...(drafts[id] || {}) });
  const setDraft = (id, k, v) => setDrafts((p) => ({ ...p, [id]: { ...draft(id), ...(p[id] || {}), [k]: v } }));

  const sorted = [...bookings].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  const visible = showAll ? sorted : sorted.filter((b) => ACTIVE.includes(b.status));

  const withBusy = (id, fn) => async (...args) => {
    setBusyId(id);
    try { await fn(...args); } catch (err) { alert(err?.message || 'Coś poszło nie tak.'); } finally { setBusyId(null); }
  };

  const handleAccept = (b) => withBusy(b.id, async () => {
    const d = draft(b.id);
    const note = d.note.trim();
    if (!note) { alert('Wpisz odpowiedź dla klienta (np. termin wizyty).'); return; }
    const price = toNumber(d.price);
    const deposit = d.depositRequired ? toNumber(d.deposit) : 0;
    if (d.depositRequired && deposit <= 0) { alert('Podaj kwotę zadatku.'); return; }
    const number = b.bookingNumber || await nextBookingNumber();
    await updateBooking(b.id, {
      status: BOOKING_STATUS.ACCEPTED,
      bookingNumber: number,
      adminNote: note,
      estimatedPrice: price,
      depositRequired: deposit > 0,
      depositAmount: deposit,
      depositPaidAt: null,
      acceptedAt: new Date().toISOString(),
    });
    await offerSms(b, acceptSmsText(b, { number, note, price, deposit }));
  })();

  // Wycena do akceptacji przez klienta (link w SMS-ie)
  const handleQuote = (b) => withBusy(b.id, async () => {
    const d = draft(b.id);
    const price = toNumber(d.price) || (b.quoteExpired ? b.estimatedPrice : 0);
    if (price <= 0) { alert('Podaj cenę naprawy – to ona trafia do klienta do akceptacji.'); return; }
    const deposit = b.quoteExpired && !toNumber(d.price) ? (b.depositAmount || 0) : (d.depositRequired ? toNumber(d.deposit) : 0);
    if (!b.quoteExpired && d.depositRequired && deposit <= 0) { alert('Podaj kwotę zadatku albo odznacz „Wymagaj zadatku”.'); return; }
    const note = d.note.trim() || (b.quoteExpired ? b.adminNote || '' : '');
    const token = b.quoteToken || newQuoteToken();
    const quotedAt = new Date().toISOString();
    const expiresAt = new Date(Date.now() + QUOTE_VALID_HOURS * 3600e3).toISOString();
    await updateBooking(b.id, {
      status: BOOKING_STATUS.QUOTED,
      quoteToken: token,
      adminNote: note,
      estimatedPrice: price,
      depositRequired: deposit > 0,
      depositAmount: deposit,
      depositPaidAt: null,
      quotedAt,
      quoteExpiresAt: expiresAt,
      quoteExpired: false,
      declinedByClient: false,
    });
    await offerSms(b, quoteSmsText(b, { price, note, deposit, token, expiresAt }));
  })();

  const handleQuoteResend = (b) => withBusy(b.id, async () => {
    await offerSms(b, quoteSmsText(b, { price: b.estimatedPrice, note: b.adminNote, deposit: b.depositAmount, token: b.quoteToken, expiresAt: quoteExpiry(b) }));
  })();

  // Klient potwierdził telefonicznie albo osobiście – przyjmujemy bez kliknięcia w link
  const handleQuoteManualAccept = (b) => withBusy(b.id, async () => {
    if (!window.confirm('Klient potwierdził wycenę telefonicznie lub osobiście? Nadam numer rezerwacji.')) return;
    const number = b.bookingNumber || await nextBookingNumber();
    await updateBooking(b.id, {
      status: BOOKING_STATUS.ACCEPTED, bookingNumber: number, acceptedAt: new Date().toISOString(), acceptedVia: 'telefon',
    });
    await offerSms(b, acceptSmsText(b, { number, note: '', price: b.estimatedPrice, deposit: b.depositAmount }));
  })();

  const handleReject = (b) => withBusy(b.id, async () => {
    const note = draft(b.id).note.trim();
    if (!note) { alert('Wpisz powód odrzucenia (trafi do klienta).'); return; }
    if (!window.confirm('Na pewno odrzucić to zgłoszenie?')) return;
    await updateBooking(b.id, { status: BOOKING_STATUS.REJECTED, adminNote: note });
    await offerSms(b, `Dzień dobry! Dot. zgłoszenia naprawy ${deviceName(b)}: ${note} ${SHOP.name}`);
  })();

  const handleDepositPaid = (b) => withBusy(b.id, async () => {
    if (!window.confirm(`Potwierdzić wpłatę zadatku ${b.depositAmount} zł (tytuł: ${b.bookingNumber})?`)) return;
    await updateBooking(b.id, { depositPaidAt: new Date().toISOString() });
  })();

  const handleResend = (b) => withBusy(b.id, async () => {
    await offerSms(b, acceptSmsText(b, {
      number: b.bookingNumber, note: b.adminNote, price: b.estimatedPrice, deposit: b.depositPaidAt ? 0 : b.depositAmount,
    }));
  })();

  const handleDelete = (b) => withBusy(b.id, async () => {
    const label = [b.bookingNumber, deviceName(b), b.customerName].filter(Boolean).join(' · ');
    if (!window.confirm(`Usunąć zgłoszenie „${label}”? Tego nie da się cofnąć.`)) return;
    await deleteBooking(b.id);
    setOpenId(null);
  })();

  // Zgłoszenie ze strony nie ma konta klienta – szukamy klienta po numerze
  // telefonu, a jeśli go nie ma, zakładamy klienta „z ulicy”.
  const handleConvert = (b) => withBusy(b.id, async () => {
    if (b.depositRequired && !b.depositPaidAt
      && !window.confirm('Zadatek nie jest oznaczony jako wpłacony. Utworzyć zlecenie mimo to?')) return;
    if (!window.confirm('Utworzyć zlecenie naprawy z tej rezerwacji?')) return;
    // Klient: istniejący (konto albo ten sam telefon) lub nowy „z ulicy” – nowego tworzy
    // dopiero transakcja razem ze zleceniem, żeby przy błędzie nie zostawał osierocony.
    let customerId = b.customerId || null;
    if (!customerId) {
      const phone = normalizePhone(b.customerPhone);
      customerId = (phone ? customers.find((c) => normalizePhone(c.phone) === phone) : null)?.id || null;
    }
    // Dane zlecenia budowane ze świeżej rezerwacji odczytanej w transakcji
    const buildRepairData = (bk, cid) => {
      const issueText = bk.needsDiagnosis ? 'Diagnoza' : (bk.issues || []).join(', ');
      return {
        customerId: cid,
        customerName: bk.customerName || '',
        customerPhone: bk.customerPhone || '',
        bookingId: bk.id,
        brand: bk.brand,
        model: bk.model || '',
        imei: '',
        description: [issueText, bk.description, bk.bookingNumber && `(rezerwacja ${bk.bookingNumber})`].filter(Boolean).join(' — '),
        status: STATUS.ACCEPTED,
        photos: [],
        repairPhotos: (bk.photoPaths || []).slice(0, 5),
        partsCost: 0,
        serviceCost: bk.estimatedPrice || 0,
        deposit: bk.depositPaidAt ? (bk.depositAmount || 0) : 0,
        estimateAccepted: bk.estimatedPrice > 0 ? true : null,
        ...(bk.termsAccepted?.version && bk.termsAccepted?.at ? { termsAccepted: bk.termsAccepted } : {}),
        screenLock: '',
        documentType: '',
        customerNip: '',
      };
    };
    try {
      const repair = await convertBookingToRepair({
        bookingId: b.id,
        customerId,
        walkIn: customerId ? null : { name: b.customerName || 'Klient', phone: b.customerPhone || '', email: '' },
        buildRepairData,
      });
      navigate(`/zlecenia/${repair.id}`);
    } catch (err) {
      console.error('Konwersja rezerwacji nie powiodła się:', err);
      window.alert(err?.message || 'Nie udało się utworzyć zlecenia. Spróbuj ponownie – dane nie zostały zapisane częściowo.');
    }
  })();

  return (
    <div className="bk-page">
      <header className="bk-header">
        <h1 className="bk-title">Rezerwacje</h1>
        <div className="bk-tabs">
          <button type="button" className={`bk-tab ${!showAll ? 'bk-tab-on' : ''}`} onClick={() => setShowAll(false)}>
            Aktywne ({sorted.filter((b) => ACTIVE.includes(b.status)).length})
          </button>
          <button type="button" className={`bk-tab ${showAll ? 'bk-tab-on' : ''}`} onClick={() => setShowAll(true)}>
            Wszystkie ({sorted.length})
          </button>
        </div>
      </header>

      <div className="bk-list">
        {visible.map((b) => {
          const customer = b.customerId ? getUserById(b.customerId) : null;
          const tone = TONE[b.status] || 'neutral';
          const isOpen = openId === b.id;
          const d = draft(b.id);
          const busy = busyId === b.id;
          const issueSummary = b.needsDiagnosis ? '🔍 Diagnoza' : (b.issues || []).join(', ');
          const phone = b.customerPhone || customer?.phone || '';
          const depositPending = b.depositRequired && !b.depositPaidAt;

          return (
            <div key={b.id} className={`bk-card ${isOpen ? 'bk-card-open' : ''}`}>
              <div className="bk-row-top" onClick={() => setOpenId(isOpen ? null : b.id)}>
                <div>
                  <div className="bk-device">
                    {b.bookingNumber && <span className="bk-number">{b.bookingNumber}</span>}
                    {deviceName(b) || 'Urządzenie'}
                  </div>
                  <div className="bk-customer">
                    {customer?.name || b.customerName || 'Klient bez konta'}
                    {b.company && ` · ${b.company}`}
                    {phone && ` · ${phone}`}
                  </div>
                  {(issueSummary || b.description) && <div className="bk-desc">{issueSummary || b.description}</div>}
                </div>
                <div className="bk-row-right">
                  <span className={`bk-badge bk-badge-${tone}`}>{BOOKING_STATUS_ICONS[b.status]} {b.status}</span>
                  {depositPending && b.status === BOOKING_STATUS.ACCEPTED && <span className="bk-badge bk-badge-wait">💰 czeka na zadatek</span>}
                  {b.status === BOOKING_STATUS.QUOTED && hoursLeft(b) !== null && (
                    <span className={`bk-badge ${hoursLeft(b) <= 12 ? 'bk-badge-warn' : 'bk-badge-info'}`}>⏱ ważna jeszcze {hoursLeft(b)} h</span>
                  )}
                  {b.declinedByClient && <span className="bk-badge bk-badge-warn">klient zrezygnował</span>}
                  {b.quoteExpired && <span className="bk-badge bk-badge-warn">wycena wygasła</span>}
                  {b.quoteExpired && b.expiredSmsFailed && <span className="bk-badge bk-badge-warn">SMS o anulowaniu nie wyszedł</span>}
                  <span className="bk-date">{fmtDate(b.createdAt)}</span>
                </div>
              </div>

              {isOpen && (
                <div className="bk-body">
                  <dl className="bk-details">
                    {b.bookingNumber && <Detail label="Nr rezerwacji"><strong>{b.bookingNumber}</strong></Detail>}
                    <Detail label="Klient">{customer?.name || b.customerName || '—'}</Detail>
                    <Detail label="Telefon">{phone ? <a href={`tel:${phone}`}>{phone}</a> : '—'}</Detail>
                    {b.company && <Detail label="Firma">{b.company}</Detail>}
                    <Detail label="Urządzenie">{[b.deviceType, deviceName(b)].filter(Boolean).join(' · ') || '—'}</Detail>
                    <Detail label="Usterka">
                      {b.needsDiagnosis ? <span className="bk-chip bk-chip-diag">🔍 Potrzebna diagnoza</span>
                        : (b.issues || []).length ? (b.issues || []).map((i) => <span key={i} className="bk-chip">{i}</span>)
                          : '—'}
                    </Detail>
                    <Detail label="Opis klienta"><span className="bk-pre">{b.description || '—'}</span></Detail>
                    {(b.photoPaths || []).length > 0 && (
                      <Detail label={`Zdjęcia (${b.photoPaths.length})`}><StoragePhotos paths={b.photoPaths} /></Detail>
                    )}
                    <Detail label="Preferowany termin">{b.preferredDate ? fmtPreferred(b.preferredDate) : 'dowolny'}</Detail>
                    <Detail label="Zgłoszono">{fmtDateTime(b.createdAt)}{b.source === 'web' ? ' · ze strony' : ''}</Detail>
                    {b.adminNote && <Detail label="Odpowiedź serwisu">{b.adminNote}</Detail>}
                    {b.estimatedPrice > 0 && <Detail label={b.quotedAt ? 'Wycena' : 'Wstępna cena'}>{b.estimatedPrice} zł</Detail>}
                    {b.quotedAt && (
                      <Detail label="Wycena wysłana">
                        {fmtDateTime(b.quotedAt)}
                        {b.status === BOOKING_STATUS.QUOTED && <> · <strong className="bk-wait">czeka na klienta, ważna do {fmtUntil(quoteExpiry(b))}</strong></>}
                        {b.quoteExpired && <> · <strong className="bk-wait">wygasła {b.expiredAt ? fmtDateTime(b.expiredAt) : ''} – rezerwacja anulowana</strong></>}
                        {b.acceptedVia === 'online' && <> · <strong className="bk-ok">przyjęta online {fmtDateTime(b.clientRespondedAt)}</strong></>}
                        {b.acceptedVia === 'telefon' && <> · <strong className="bk-ok">potwierdzona telefonicznie</strong></>}
                        {b.declinedByClient && <> · <strong className="bk-wait">klient zrezygnował {fmtDateTime(b.clientRespondedAt)}</strong></>}
                      </Detail>
                    )}
                    {b.quoteToken && b.status === BOOKING_STATUS.QUOTED && (
                      <Detail label="Link dla klienta"><a href={quoteUrl(b.quoteToken)} target="_blank" rel="noreferrer">{quoteUrl(b.quoteToken).replace(/^https?:\/\//, '')}</a></Detail>
                    )}
                    {b.depositRequired && (
                      <Detail label="Zadatek">
                        {b.depositAmount} zł BLIK na {SHOP.blikPhone} ·{' '}
                        {b.depositPaidAt ? <strong className="bk-ok">wpłacony {fmtDateTime(b.depositPaidAt)}</strong> : <strong className="bk-wait">czeka na wpłatę</strong>}
                      </Detail>
                    )}
                  </dl>

                  {b.status === BOOKING_STATUS.PENDING && (
                    <div className="bk-actions">
                      <textarea
                        className="bk-note"
                        placeholder="Uwagi dla klienta (opcjonalnie przy wycenie) – np. „Ekran oryginalny, naprawa w 1 dzień, zapraszamy w czwartek o 12:00.”"
                        value={d.note}
                        onChange={(e) => setDraft(b.id, 'note', e.target.value)}
                      />
                      <div className="bk-inline">
                        <input className="bk-price" inputMode="decimal" placeholder="Cena naprawy (zł)" value={d.price} onChange={(e) => setDraft(b.id, 'price', e.target.value)} />
                        <label className="bk-check">
                          <input type="checkbox" checked={d.depositRequired} onChange={(e) => setDraft(b.id, 'depositRequired', e.target.checked)} />
                          Wymagaj zadatku BLIK
                        </label>
                        {d.depositRequired && (
                          <input className="bk-price bk-price-sm" inputMode="decimal" placeholder="Kwota zadatku (zł)" value={d.deposit} onChange={(e) => setDraft(b.id, 'deposit', e.target.value)} />
                        )}
                      </div>
                      {toNumber(d.price) > 0 && (
                        <p className="bk-preview">
                          <span>Podgląd SMS z wyceną:</span>{' '}
                          {quoteSmsText(b, {
                            price: toNumber(d.price),
                            note: d.note.trim(),
                            deposit: d.depositRequired ? toNumber(d.deposit) : 0,
                            token: b.quoteToken || '…',
                          })}
                        </p>
                      )}
                      <div className="bk-actions-row">
                        <button className="bk-btn-warn" disabled={busy} onClick={() => handleReject(b)}>Odrzuć</button>
                        <button className="bk-btn-ghost" disabled={busy} onClick={() => handleAccept(b)}
                          title="Dla stałych klientów: od razu numer rezerwacji, bez akceptacji wyceny przez klienta. Wymaga treści odpowiedzi.">
                          Przyjmij bez wyceny
                        </button>
                        <button className="bk-btn-primary" disabled={busy} onClick={() => handleQuote(b)}>
                          {busy ? 'Zapisuję…' : '💬 Wyślij wycenę do akceptacji'}
                        </button>
                      </div>
                    </div>
                  )}

                  {b.status === BOOKING_STATUS.QUOTED && (
                    <div className="bk-actions">
                      <p className="bk-hint">
                        Klient dostał link do wyceny, ważny do {fmtUntil(quoteExpiry(b))}. Po akceptacji dostaniesz powiadomienie,
                        a rezerwacja dostanie numer i przejdzie do „Zaakceptowany” {b.depositRequired ? '(dalej: zadatek)' : ''}.
                        Bez odpowiedzi w 48 h rezerwacja anuluje się sama.
                      </p>
                      <textarea
                        className="bk-note"
                        placeholder="Powód (tylko przy odrzuceniu – trafi do klienta)"
                        value={d.note}
                        onChange={(e) => setDraft(b.id, 'note', e.target.value)}
                      />
                      <div className="bk-actions-row bk-actions-wrap">
                        <button className="bk-btn-warn" disabled={busy} onClick={() => handleReject(b)}>Odrzuć</button>
                        <button className="bk-btn-ghost" disabled={busy} onClick={() => handleQuoteResend(b)}>📲 Przypomnij SMS-em</button>
                        <button className="bk-btn-primary" disabled={busy} onClick={() => handleQuoteManualAccept(b)}>☎️ Klient potwierdził telefonicznie</button>
                      </div>
                    </div>
                  )}

                  {b.status === BOOKING_STATUS.ACCEPTED && (
                    <div className="bk-actions-row bk-actions-wrap">
                      <button className="bk-btn-ghost" disabled={busy} onClick={() => handleResend(b)}>📲 Wyślij SMS ponownie</button>
                      {depositPending && (
                        <button className="bk-btn-ghost" disabled={busy} onClick={() => handleDepositPaid(b)}>💰 Zadatek wpłacony</button>
                      )}
                      <button className="bk-btn-primary" disabled={busy} onClick={() => handleConvert(b)}>
                        {busy ? 'Chwila…' : '🔧 Utwórz zlecenie naprawy'}
                      </button>
                    </div>
                  )}

                  {b.status === BOOKING_STATUS.REJECTED && b.quoteExpired && (
                    <div className="bk-actions-row bk-actions-wrap">
                      <button className="bk-btn-primary" disabled={busy} onClick={() => handleQuote(b)}>
                        {busy ? 'Zapisuję…' : `↻ Wyślij tę samą wycenę ponownie (${b.estimatedPrice} zł, nowe 48 h)`}
                      </button>
                    </div>
                  )}

                  {b.status === BOOKING_STATUS.CONVERTED && b.linkedRepairId && (
                    <div className="bk-actions-row">
                      <button className="bk-btn-primary" onClick={() => navigate(`/zlecenia/${b.linkedRepairId}`)}>Otwórz zlecenie →</button>
                    </div>
                  )}

                  {isAdmin && (
                    <div className="bk-actions-row bk-delete-row">
                      <button className="bk-btn-delete" disabled={busy} onClick={() => handleDelete(b)}>🗑 Usuń zgłoszenie</button>
                    </div>
                  )}

                  {(b.smsLog || []).length > 0 && (
                    <div className="bk-sms-log">
                      {[...b.smsLog].sort((x, y) => (y.at || '').localeCompare(x.at || '')).map((m, i) => (
                        <div key={`${m.at}-${i}`} className="bk-sms-item">
                          <span className="bk-sms-meta">📲 {fmtDateTime(m.at)}</span> {m.text}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}

        {smsDialog && (
          <div className="bk-modal-backdrop" role="presentation" onClick={() => !smsDialog.sending && closeSmsDialog()}>
            <div className="bk-modal" role="dialog" aria-modal="true" aria-label="SMS do klienta" onClick={(e) => e.stopPropagation()}>
              <h2 className="bk-modal-title">SMS do klienta</h2>
              <p className="bk-modal-sub">Na numer {smsDialog.booking.customerPhone} · możesz poprawić treść przed wysłaniem</p>
              <textarea
                className="bk-note bk-modal-text"
                rows={6}
                value={smsDialog.text}
                onChange={(e) => setSmsDialog((d) => ({ ...d, text: e.target.value }))}
                autoFocus
              />
              <div className="bk-modal-count">{smsDialog.text.length} znaków</div>
              <div className="bk-actions-row">
                <button className="bk-btn-ghost" disabled={smsDialog.sending} onClick={closeSmsDialog}>Nie wysyłaj</button>
                <button className="bk-btn-primary" disabled={smsDialog.sending} onClick={confirmSmsDialog}>
                  {smsDialog.sending ? 'Wysyłam…' : '📲 Wyślij SMS'}
                </button>
              </div>
            </div>
          </div>
        )}

        {visible.length === 0 && (
          <div className="bk-empty">{showAll ? 'Brak zgłoszeń rezerwacji' : 'Brak aktywnych rezerwacji'}</div>
        )}
      </div>
    </div>
  );
}

