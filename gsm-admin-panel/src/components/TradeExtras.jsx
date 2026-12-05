// ============================================================
//  TradeExtras.jsx – w szczegółach telefonu (Skup):
//  • TradeReservation – zadatek/zaliczka i rezerwacja dla klienta,
//  • TradeSaleComplaints – reklamacja sprzedanego telefonu (14 dni).
//  Model danych i podstawy prawne: utils/tradeExtras.js
// ============================================================
import { useState } from 'react';
import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase/firebaseConfig';
import useStore from '../store/useStore';
import DocumentShareButtons from './DocumentShareButtons';
import { safeFileName } from '../documents/shareDocument';
import { PAYMENT_METHODS, PAYMENT_ICONS } from '../constants/paymentMethods';
import {
  DEPOSIT_KINDS, RESERVATION_DAYS, activeReservation, isReservationOverdue, buildReservation,
  closeReservationPatch, SALE_COMPLAINT_REASONS, CLIENT_DEMANDS, SALE_DECISIONS, openSaleComplaint,
  legalStatusAt, buildSaleComplaint, daysLeft, withdrawSalePatch, saleComplaintSmsText, toNum,
} from '../utils/tradeExtras';
import { buildDepositReceiptHtml, buildSaleComplaintHtml, printHtml } from '../utils/printTradeDocs';
import { triggerHaptic } from '../native/haptics';
import { failMessage } from '../utils/friendlyError';
import './ComplaintPanel.css';
import './TradeExtras.css';

const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString('pl-PL') : '—');
const DAY = 24 * 60 * 60 * 1000;
const devName = (p) => `${p.brand || ''} ${p.model || ''}`.trim();
const fileTag = (p) => (p.imei ? p.imei.slice(-4) : p.id.slice(0, 6));

function SmsSend({ to, initial, kind }) {
  const [text, setText] = useState(initial);
  const [state, setState] = useState('');
  if (!to) return <p className="cp-hint">Brak numeru klienta – przekaż informację osobiście.</p>;
  const send = async () => {
    if (!text.trim() || state === 'sending') return;
    setState('sending');
    try {
      await httpsCallable(functions, 'sendSmsToCustomer')({ phone: to, text: text.trim(), kind });
      setState('sent');
      triggerHaptic('success');
    } catch (e) {
      setState('');
      alert(e?.message || 'Nie udało się wysłać SMS.');
    }
  };
  return (
    <details className="cp-step">
      <summary>📲 SMS do klienta</summary>
      <div className="cp-sms">
        <textarea className="cp-input" rows={3} value={text} onChange={(e) => setText(e.target.value)} />
        <button type="button" className="cp-btn cp-btn-primary" disabled={state === 'sending' || state === 'sent'} onClick={send}>
          {state === 'sending' ? 'Wysyłam…' : state === 'sent' ? '✓ Wysłano' : 'Wyślij SMS'}
        </button>
      </div>
    </details>
  );
}

const Chips = ({ options, value, onChange }) => (
  <div className="cp-reasons">
    {options.map(([v, label]) => (
      <button key={v} type="button" className={`cp-chip ${value === v ? 'cp-chip-on' : ''}`} onClick={() => onChange(v)}>{label}</button>
    ))}
  </div>
);

// ---------------- Zadatek / rezerwacja ----------------
export function TradeReservation({ phone, currentUser }) {
  const updatePhone = useStore((s) => s.updatePhone);
  const r = activeReservation(phone);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [tel, setTel] = useState('');
  const [price, setPrice] = useState(phone.webPrice ? String(phone.webPrice) : '');
  const [amount, setAmount] = useState('');
  const [kind, setKind] = useState('zadatek');
  const [method, setMethod] = useState('gotówka');
  const [days, setDays] = useState(RESERVATION_DAYS);
  const [busy, setBusy] = useState(false);

  const history = phone.reservationHistory || [];
  if (phone.status === 'Sprzedany' && !r) return null;

  const run = async (patch, msg) => {
    setBusy(true);
    try { await updatePhone(phone.id, patch); triggerHaptic('success'); return true; }
    catch (e) { triggerHaptic('error'); alert(failMessage(msg, e)); return false; }
    finally { setBusy(false); }
  };

  const create = async () => {
    if (!name.trim()) return alert('Wpisz imię i nazwisko klienta.');
    if (toNum(amount) <= 0) return alert('Wpisz kwotę wpłaty.');
    if (toNum(price) > 0 && toNum(amount) > toNum(price)) return alert('Wpłata jest wyższa niż cena.');
    const reservation = buildReservation({ name, phone: tel, price, amount, kind, method, days, by: currentUser?.name, wasWebListed: phone.webListed });
    // Zarezerwowany telefon znika z oferty na stronie, wraca po anulowaniu
    if (await run({ reservation, ...(phone.webListed ? { webListed: false } : {}) }, 'Nie udało się zapisać rezerwacji')) setOpen(false);
  };

  const extend = () => run({ reservation: { ...r, until: new Date(Math.max(new Date(r.until).getTime(), Date.now()) + RESERVATION_DAYS * DAY).toISOString() } }, 'Nie udało się przedłużyć');
  const forfeit = () => window.confirm(`Klient zrezygnował – zadatek ${r.amount} zł zostaje u Ciebie. Telefon wraca do sprzedaży. Zapisać?`)
    && run(closeReservationPatch(phone, 'forfeited'), 'Nie udało się zapisać');
  const refund = () => window.confirm(`Zwracasz klientowi ${r.amount} zł i zdejmujesz rezerwację?`)
    && run(closeReservationPatch(phone, 'refunded'), 'Nie udało się zapisać');

  if (!r) {
    return (
      <div className="td-card cp">
        <div className="cp-head">
          <h2 className="td-section-title">Zadatek / rezerwacja</h2>
          {!open && <button type="button" className="cp-btn" onClick={() => setOpen(true)}>💰 Przyjmij zadatek</button>}
        </div>
        {open && (
          <div className="cp-form">
            <input className="cp-input" placeholder="Imię i nazwisko klienta" value={name} onChange={(e) => setName(e.target.value)} />
            <input className="cp-input" inputMode="tel" placeholder="Telefon klienta" value={tel} onChange={(e) => setTel(e.target.value)} />
            <div className="te-row">
              <input className="cp-input" inputMode="decimal" placeholder="Uzgodniona cena (zł)" value={price} onChange={(e) => setPrice(e.target.value)} />
              <input className="cp-input" inputMode="decimal" placeholder="Wpłata (zł)" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </div>
            <Chips options={Object.entries(DEPOSIT_KINDS).map(([k, v]) => [k, v.label])} value={kind} onChange={setKind} />
            <p className="cp-hint">{DEPOSIT_KINDS[kind].hint}</p>
            <Chips options={PAYMENT_METHODS.map((m) => [m, `${PAYMENT_ICONS[m]} ${m}`])} value={method} onChange={setMethod} />
            <span className="te-label">Odbiór do:</span>
            <Chips options={[3, 7, 14].map((d) => [d, `${d} dni`])} value={days} onChange={setDays} />
            <p className="cp-hint">Wpłatę nabij na kasę fiskalną od razu przy przyjęciu.</p>
            <div className="cp-actions">
              <button type="button" className="cp-btn" onClick={() => setOpen(false)}>Anuluj</button>
              <button type="button" className="cp-btn cp-btn-primary" disabled={busy} onClick={create}>{busy ? 'Zapisuję…' : 'Zapisz rezerwację'}</button>
            </div>
          </div>
        )}
        {history.length > 0 && (
          <details className="cp-step">
            <summary>Poprzednie rezerwacje ({history.length})</summary>
            {history.slice().reverse().map((h, i) => (
              <p key={i} className="cp-hint">{fmtDate(h.paidAt)} · {h.name} · {DEPOSIT_KINDS[h.kind]?.label || h.kind} {h.amount} zł → {{ completed: 'kupił', forfeited: 'zadatek zatrzymany', refunded: 'zwrócono' }[h.status] || h.status}</p>
            ))}
          </details>
        )}
      </div>
    );
  }

  const overdue = isReservationOverdue(r);
  const rest = Math.max(0, (r.price || 0) - (r.amount || 0));
  return (
    <div className={`td-card cp ${overdue ? 'cp-active' : 'te-reserved'}`}>
      <div className="cp-head">
        <h2 className="td-section-title">🔒 Zarezerwowany</h2>
        <span className={`cp-deadline ${overdue ? 'cp-bad' : ''}`}>{overdue ? `po terminie (${fmtDate(r.until)})` : `do ${fmtDate(r.until)}`}</span>
      </div>
      <dl className="cp-facts">
        <dt>Klient</dt><dd>{r.name}{r.phone && <> · <a href={`tel:${r.phone}`}>{r.phone}</a></>}</dd>
        <dt>{DEPOSIT_KINDS[r.kind]?.label || 'Wpłata'}</dt><dd>{r.amount} zł · {r.method} · {fmtDate(r.paidAt)}</dd>
        {r.price > 0 && <><dt>Cena</dt><dd>{r.price} zł · <b>do dopłaty {rest} zł</b></dd></>}
      </dl>
      <div className="cp-actions te-left">
        <button type="button" className="cp-btn" onClick={() => printHtml(buildDepositReceiptHtml(phone))}>📄 Potwierdzenie</button>
        <DocumentShareButtons className="cp-btn" docLabel="potwierdzenie" buildHtml={() => buildDepositReceiptHtml(phone)}
          fileName={`${safeFileName('FonExpert_Zadatek', phone.brand, phone.model, fileTag(phone))}.pdf`}
          title={`FonExpert — potwierdzenie wpłaty: ${devName(phone)}`} />
      </div>
      <SmsSend to={r.phone} kind="trade-reservation"
        initial={`Fonexpert: ${devName(phone)} czeka na Ciebie do ${fmtDate(r.until)}. Wpłacono ${r.amount} zł${r.price ? `, do dopłaty ${rest} zł` : ''}. Pasaż Kaufland Płońsk, pon.–sob. 9–21.`} />
      <div className="cp-actions te-left">
        <button type="button" className="cp-btn" disabled={busy} onClick={extend}>⏩ Przedłuż o {RESERVATION_DAYS} dni</button>
        {r.kind === 'zadatek' && <button type="button" className="cp-btn cp-btn-warn" disabled={busy} onClick={forfeit}>Zrezygnował – zadatek zostaje</button>}
        <button type="button" className="cp-btn" disabled={busy} onClick={refund}>↩️ Zwrot wpłaty</button>
      </div>
      <p className="cp-hint">Sprzedaż zrobisz jak zwykle w „Finanse” – wpłata zaliczy się sama.</p>
    </div>
  );
}

// ---------------- Reklamacja sprzedanego telefonu ----------------
export function TradeSaleComplaints({ phone, isAdmin, currentUser }) {
  const updatePhone = useStore((s) => s.updatePhone);
  const list = phone.saleComplaints || [];
  const openC = openSaleComplaint(phone);
  const [formOpen, setFormOpen] = useState(false);
  const [name, setName] = useState('');
  const [tel, setTel] = useState('');
  const [reason, setReason] = useState(SALE_COMPLAINT_REASONS[0]);
  const [details, setDetails] = useState('');
  const [demand, setDemand] = useState('repair');
  const [deciding, setDeciding] = useState(null);
  const [note, setNote] = useState('');
  const [money, setMoney] = useState('');
  const [busy, setBusy] = useState(false);

  const sold = phone.status === 'Sprzedany';
  if (!sold && list.length === 0) return null;

  const saveList = async (next, extra = {}) => {
    setBusy(true);
    try { await updatePhone(phone.id, { saleComplaints: next, ...extra }); triggerHaptic('success'); return true; }
    catch (e) { triggerHaptic('error'); alert(failMessage('Nie udało się zapisać reklamacji', e)); return false; }
    finally { setBusy(false); }
  };
  const replace = (c) => list.map((x) => (x.id === c.id ? c : x));

  const create = async () => {
    const c = buildSaleComplaint(phone, { name, phone: tel, reason, details, demand });
    if (await saveList([...list, c])) { setFormOpen(false); setDetails(''); }
  };

  const decide = async (c) => {
    if (deciding === 'rejected' && !note.trim()) return alert('Wpisz powód odrzucenia – klient musi go dostać.');
    const amount = toNum(money);
    if ((deciding === 'discount' || deciding === 'withdraw') && amount <= 0) return alert('Wpisz kwotę.');
    const done = {
      ...c, decision: deciding, decisionNote: note.trim(), decidedAt: new Date().toISOString(), decidedBy: currentUser?.name || '',
      cost: deciding === 'repair' || deciding === 'replace' || deciding === 'discount' ? amount : 0,
      refundAmount: deciding === 'withdraw' || deciding === 'discount' ? amount : 0,
    };
    let extra = {};
    if (deciding === 'withdraw') {
      if (!window.confirm(`Zwrot ${amount} zł – telefon wraca na stan jako „Skupiony”, a sprzedaż trafia do historii. Dalej?`)) return;
      extra = withdrawSalePatch(phone, amount);
    }
    if (await saveList(replace(done), extra)) { setDeciding(null); setNote(''); setMoney(''); }
  };

  const undo = (c) => window.confirm('Cofnąć decyzję?')
    && saveList(replace({ ...c, decision: null, decisionNote: '', decidedAt: null, cost: 0, refundAmount: 0 }));

  const legalNow = legalStatusAt(phone);

  return (
    <div className={`td-card cp ${openC ? 'cp-active' : ''}`}>
      <div className="cp-head">
        <h2 className="td-section-title">Reklamacja</h2>
        {sold && !openC && !formOpen && <button type="button" className="cp-btn cp-btn-warn" onClick={() => setFormOpen(true)}>⚠️ Zgłoś reklamację</button>}
      </div>

      {formOpen && (
        <div className="cp-form">
          <p className="cp-warranty">
            <span className={legalNow.inWarranty ? 'cp-ok' : 'cp-muted'}>Gwarancja sklepu: {legalNow.warrantyEndDate ? `do ${fmtDate(legalNow.warrantyEndDate)}` : 'brak'}</span>
            {' · '}
            <span className={legalNow.inStatutory ? 'cp-ok' : 'cp-bad'}>Ustawowo (2 lata): do {fmtDate(legalNow.statutoryEnd)}</span>
          </p>
          {!legalNow.inWarranty && legalNow.inStatutory && (
            <p className="cp-hint">Gwarancja minęła, ale konsumentowi dalej przysługuje reklamacja z tytułu niezgodności z umową (2 lata) – przyjmij ją i rozpatrz.</p>
          )}
          <input className="cp-input" placeholder="Imię i nazwisko klienta" value={name} onChange={(e) => setName(e.target.value)} />
          <input className="cp-input" inputMode="tel" placeholder="Telefon klienta" value={tel} onChange={(e) => setTel(e.target.value)} />
          <Chips options={SALE_COMPLAINT_REASONS.map((x) => [x, x])} value={reason} onChange={setReason} />
          <textarea className="cp-input" rows={2} placeholder="Szczegóły (opcjonalnie)" value={details} onChange={(e) => setDetails(e.target.value)} />
          <span className="te-label">Klient żąda:</span>
          <Chips options={Object.entries(CLIENT_DEMANDS)} value={demand} onChange={setDemand} />
          <div className="cp-actions">
            <button type="button" className="cp-btn" onClick={() => setFormOpen(false)}>Anuluj</button>
            <button type="button" className="cp-btn cp-btn-primary" disabled={busy} onClick={create}>{busy ? 'Zapisuję…' : 'Przyjmij reklamację'}</button>
          </div>
        </div>
      )}

      {list.slice().reverse().map((c) => {
        const left = daysLeft(c.deadlineAt);
        const isOpen = !c.decision;
        return (
          <div key={c.id} className="te-complaint">
            <div className="cp-head">
              <strong>#{c.no} · {fmtDate(c.reportedAt)}</strong>
              {isOpen
                ? <span className={`cp-deadline ${left <= 3 ? 'cp-bad' : ''}`}>{left >= 0 ? `odpowiedź za ${left} dni` : `po terminie ${-left} dni!`}</span>
                : <span className="cp-deadline">{SALE_DECISIONS[c.decision]?.label}</span>}
            </div>
            <dl className="cp-facts">
              <dt>Klient</dt><dd>{c.name || '—'}{c.phone && <> · <a href={`tel:${c.phone}`}>{c.phone}</a></>}</dd>
              <dt>Wada</dt><dd>{c.reason}{c.details ? ` – ${c.details}` : ''}</dd>
              <dt>Żądanie</dt><dd>{CLIENT_DEMANDS[c.demand] || c.demand}</dd>
              <dt>Sprzedaż</dt><dd>{fmtDate(c.soldAt)} · {c.sellPrice} zł · gwarancja {c.inWarranty ? 'aktywna' : 'minęła / brak'}</dd>
              {c.decisionNote && <><dt>Uzasadnienie</dt><dd>{c.decisionNote}</dd></>}
              {(c.cost > 0 || c.refundAmount > 0) && <><dt>Koszt dla Ciebie</dt><dd>{c.decision === 'withdraw' ? `zwrot ${c.refundAmount} zł (telefon wrócił na stan)` : `${c.cost} zł`}</dd></>}
            </dl>
            <div className="cp-actions te-left">
              <button type="button" className="cp-btn" onClick={() => printHtml(buildSaleComplaintHtml(phone, c))}>📄 {isOpen ? 'Potwierdzenie' : 'Odpowiedź'}</button>
              <DocumentShareButtons className="cp-btn" docLabel="dokument" buildHtml={() => buildSaleComplaintHtml(phone, c)}
                fileName={`${safeFileName('FonExpert_Reklamacja', phone.brand, phone.model, fileTag(phone))}.pdf`}
                title={`FonExpert — reklamacja: ${devName(phone)}`} />
            </div>
            <SmsSend key={`${c.id}-${c.decision || 'open'}`} to={c.phone} kind={`trade-complaint-${c.decision || 'intake'}`} initial={saleComplaintSmsText(c, phone)} />

            {isOpen && isAdmin && (
              <div className="cp-decide">
                <span className="te-label">Decyzja:</span>
                <Chips options={Object.entries(SALE_DECISIONS).map(([k, v]) => [k, v.label])} value={deciding} onChange={(v) => { setDeciding(v); setMoney(v === 'withdraw' ? String(c.sellPrice || '') : ''); }} />
                {deciding === 'repair' && <input className="cp-input" inputMode="decimal" placeholder="Koszt naprawy dla Ciebie (zł, opcjonalnie)" value={money} onChange={(e) => setMoney(e.target.value)} />}
                {deciding === 'replace' && <input className="cp-input" inputMode="decimal" placeholder="Strata na wymianie (zł, opcjonalnie)" value={money} onChange={(e) => setMoney(e.target.value)} />}
                {deciding === 'discount' && <input className="cp-input" inputMode="decimal" placeholder="Kwota obniżki (zł)" value={money} onChange={(e) => setMoney(e.target.value)} />}
                {deciding === 'withdraw' && (
                  <>
                    <input className="cp-input" inputMode="decimal" placeholder="Kwota zwrotu (zł)" value={money} onChange={(e) => setMoney(e.target.value)} />
                    <p className="cp-hint">Zwrot pieniędzy przysługuje, gdy naprawa/wymiana jest niemożliwa, nie udała się albo wada jest istotna. Telefon wraca na stan.</p>
                  </>
                )}
                {deciding && <textarea className="cp-input" rows={2} placeholder={deciding === 'rejected' ? 'Powód odrzucenia (wymagany), np. uszkodzenie mechaniczne' : deciding === 'replace' ? 'Na jaki telefon wymieniono (opcjonalnie)' : 'Notatka dla klienta (opcjonalnie)'} value={note} onChange={(e) => setNote(e.target.value)} />}
                {deciding && (
                  <div className="cp-actions">
                    <button type="button" className="cp-btn" onClick={() => setDeciding(null)}>Anuluj</button>
                    <button type="button" className="cp-btn cp-btn-primary" disabled={busy} onClick={() => decide(c)}>Zapisz decyzję</button>
                  </div>
                )}
              </div>
            )}
            {!isOpen && isAdmin && c.decision !== 'withdraw' && (
              <button type="button" className="cp-link cp-undo" onClick={() => undo(c)}>Cofnij decyzję</button>
            )}
          </div>
        );
      })}
    </div>
  );
}
