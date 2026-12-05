// ============================================================
//  ComplaintPanel.jsx – reklamacje w szczegółach zlecenia (tryb ekspresowy)
//
//  • Zlecenie wydane (nie reklamacja): lista reklamacji + „Zgłoś reklamację”
//    (powód jednym kliknięciem) → nowe zlecenie 14/2026-R (normalnie w kolejce).
//  • Zlecenie-reklamacja: do którego zlecenia, gwarancja, termin 14 dni,
//    decyzja jednym kliknięciem (admin) i gotowy SMS do klienta.
//  Model danych i teksty SMS: utils/complaints.js
// ============================================================
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase/firebaseConfig';
import useStore from '../store/useStore';
import STATUS from '../constants/statuses';
import {
  COMPLAINT_REASONS, DECISIONS, isComplaint, daysToDeadline, nextComplaintNumber,
  buildComplaintRepair, complaintSmsText,
} from '../utils/complaints';
import { failMessage } from '../utils/friendlyError';
import { triggerHaptic } from '../native/haptics';
import './ComplaintPanel.css';

const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString('pl-PL') : '—');
const toNum = (v) => parseFloat(String(v || '').replace(',', '.')) || 0;

function SmsBox({ repair, customer, kind, onSent }) {
  const [text, setText] = useState(() => complaintSmsText(repair, kind, customer?.name?.split(' ')[0] || ''));
  const [state, setState] = useState('');
  useEffect(() => { setText(complaintSmsText(repair, kind, customer?.name?.split(' ')[0] || '')); }, [kind, repair.complaint?.decision]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!customer?.phone) return <p className="cp-hint">Klient nie ma numeru telefonu – przekaż informację osobiście.</p>;
  const send = async () => {
    if (!text.trim() || state === 'sending') return;
    setState('sending');
    try {
      await httpsCallable(functions, 'sendSmsToCustomer')({ phone: customer.phone, text: text.trim(), repairId: repair.id, kind: `complaint-${kind}` });
      setState('sent');
      triggerHaptic('success');
      onSent?.();
    } catch (e) {
      setState('');
      alert(e?.message || 'Nie udało się wysłać SMS.');
    }
  };
  return (
    <div className="cp-sms">
      <textarea className="cp-input cp-sms-text" rows={4} value={text} onChange={(e) => setText(e.target.value)} />
      <button type="button" className="cp-btn cp-btn-primary" disabled={state === 'sending' || state === 'sent'} onClick={send}>
        {state === 'sending' ? 'Wysyłam…' : state === 'sent' ? '✓ Wysłano' : '📲 Wyślij SMS'}
      </button>
    </div>
  );
}

export default function ComplaintPanel({ repair, customer, isAdmin }) {
  const navigate = useNavigate();
  const addRepair = useStore((s) => s.addRepair);
  const updateRepair = useStore((s) => s.updateRepair);
  const getComplaintsFor = useStore((s) => s.getComplaintsFor);
  const getRepairById = useStore((s) => s.getRepairById);

  const complaintOrder = isComplaint(repair);
  const [list, setList] = useState([]);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState(COMPLAINT_REASONS[0]);
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const [deciding, setDeciding] = useState(null); // 'repair' | 'refund' | 'rejected'
  const [note, setNote] = useState('');
  const [amount, setAmount] = useState('');
  const [partsCost, setPartsCost] = useState('');

  // Reklamacje tego zlecenia (tylko w zleceniu oryginalnym)
  useEffect(() => {
    let off = false;
    if (complaintOrder) return undefined;
    getComplaintsFor(repair.id).then((l) => { if (!off) setList(l); }).catch(() => {});
    return () => { off = true; };
  }, [repair.id, complaintOrder, getComplaintsFor]);

  // ---------- ZLECENIE ORYGINALNE ----------
  if (!complaintOrder) {
    const canReport = repair.status === STATUS.DELIVERED;
    if (!canReport && list.length === 0) return null;
    const warrantyEnd = repair.warrantyEndDate;
    const inWarranty = !!warrantyEnd && new Date(warrantyEnd) >= new Date();

    const create = async () => {
      setBusy(true);
      try {
        const number = nextComplaintNumber(repair, list.length);
        const created = await addRepair(buildComplaintRepair(repair, { reason, details: details.trim(), number }));
        await updateRepair(repair.id, { complaintIds: [...(repair.complaintIds || []), created.id] });
        triggerHaptic('success');
        navigate(`/zlecenia/${created.id}`);
      } catch (e) {
        alert(failMessage('Nie udało się przyjąć reklamacji', e));
      } finally {
        setBusy(false);
      }
    };

    return (
      <div className="rd-card cp">
        <div className="cp-head">
          <h2 className="rd-section-title">Reklamacje{list.length ? ` (${list.length})` : ''}</h2>
          {canReport && !open && (
            <button type="button" className="cp-btn cp-btn-warn" onClick={() => setOpen(true)}>⚠️ Zgłoś reklamację</button>
          )}
        </div>

        {list.map((c) => (
          <button key={c.id} type="button" className="cp-item" onClick={() => navigate(`/zlecenia/${c.id}`)}>
            <span className="cp-item-num">{c.displayNumber}</span>
            <span className="cp-item-text">{c.complaint?.reason}</span>
            <span className="cp-item-state">
              {c.complaint?.decision ? `${DECISIONS[c.complaint.decision].icon} ${DECISIONS[c.complaint.decision].label}` : '⏳ w trakcie'}
              {' · '}{c.status}
            </span>
          </button>
        ))}

        {open && (
          <div className="cp-form">
            <p className={`cp-warranty ${inWarranty ? 'cp-ok' : 'cp-bad'}`}>
              {inWarranty
                ? `🛡️ W gwarancji (${repair.warrantyMonths} mies., do ${fmtDate(warrantyEnd)})`
                : warrantyEnd
                  ? `Gwarancja skończyła się ${fmtDate(warrantyEnd)} — konsumentowi i tak mogą przysługiwać uprawnienia z ustawy (rękojmia).`
                  : 'Zlecenie bez zapisanej gwarancji — sprawdź dokument wydania.'}
            </p>
            <div className="cp-reasons" role="group" aria-label="Powód reklamacji">
              {COMPLAINT_REASONS.map((r) => (
                <button key={r} type="button" className={`cp-chip ${reason === r ? 'cp-chip-on' : ''}`} onClick={() => setReason(r)}>{r}</button>
              ))}
            </div>
            <textarea className="cp-input" rows={2} placeholder="Co dokładnie mówi klient? (opcjonalnie)" value={details} onChange={(e) => setDetails(e.target.value)} />
            <div className="cp-actions">
              <button type="button" className="cp-btn" disabled={busy} onClick={() => setOpen(false)}>Anuluj</button>
              <button type="button" className="cp-btn cp-btn-primary" disabled={busy} onClick={create}>
                {busy ? 'Zapisuję…' : `Przyjmij reklamację → ${nextComplaintNumber(repair, list.length)}`}
              </button>
            </div>
            <p className="cp-hint">Powstanie zlecenie z priorytetem 🔥 i terminem odpowiedzi 14 dni. Dalej działa jak zwykłe zlecenie: statusy, wydruk, SMS „gotowe do odbioru”.</p>
          </div>
        )}
      </div>
    );
  }

  // ---------- ZLECENIE-REKLAMACJA ----------
  const c = repair.complaint;
  const original = getRepairById(c.originalRepairId);
  const days = daysToDeadline(repair);
  const deadlineTone = days === null ? '' : days <= 0 ? 'cp-bad' : days <= 3 ? 'cp-warn' : 'cp-ok';

  const decide = async () => {
    if (deciding === 'rejected' && !note.trim()) { alert('Wpisz powód odrzucenia — trafi do klienta w SMS-ie.'); return; }
    if (deciding === 'refund' && toNum(amount) <= 0) { alert('Podaj kwotę zwrotu.'); return; }
    setBusy(true);
    try {
      const now = new Date().toISOString();
      const patch = {
        complaint: { ...c, decision: deciding, decisionNote: note.trim(), decidedAt: now, refundAmount: deciding === 'refund' ? toNum(amount) : 0 },
      };
      // Koszt reklamacji trafia do statystyk jako strata (cena dla klienta 0 zł)
      // Zwrot: strata = kwota zwrotu (koszty części, jeśli były, zostają)
      if (deciding === 'refund') patch.serviceCost = (repair.serviceCost || 0) - toNum(amount);
      // Naprawa gratis: części z „Prace i części” liczą się same; tu tylko koszt spoza magazynu
      if (deciding === 'repair' && toNum(partsCost) > 0) {
        patch.partsCost = (repair.partsCost || 0) + toNum(partsCost);
        patch.serviceCost = (repair.serviceCost || 0) - toNum(partsCost);
      }
      // Nieuznana: klient płaci – zdejmujemy lustrzaną stratę, cenę ustawisz w Kosztorysie
      if (deciding === 'rejected') patch.serviceCost = 0;
      await updateRepair(repair.id, patch);
      setDeciding(null);
      triggerHaptic('success');
    } catch (e) {
      alert(failMessage('Nie udało się zapisać decyzji', e));
    } finally {
      setBusy(false);
    }
  };

  const reopen = async () => {
    if (!window.confirm('Cofnąć decyzję?')) return;
    const patch = { complaint: { ...c, decision: null, decisionNote: '', decidedAt: null, refundAmount: 0 } };
    if (c.decision === 'refund') patch.serviceCost = (repair.serviceCost || 0) + (c.refundAmount || 0);
    // Po „nieuznanej” wracamy do reklamacji na koszt serwisu: koszt części znów jako strata
    if (c.decision === 'rejected') patch.serviceCost = -(repair.partsCost || 0);
    await updateRepair(repair.id, patch);
  };

  const introSent = (repair.smsLog || []).some((m) => m.kind === 'complaint-intake');

  return (
    <div className="rd-card cp cp-active">
      <div className="cp-head">
        <h2 className="rd-section-title">🔴 Reklamacja</h2>
        {days !== null && (
          <span className={`cp-deadline ${deadlineTone}`}>
            {days > 0 ? `odpowiedź do ${fmtDate(c.deadlineAt)} · zostało ${days} dni` : days === 0 ? 'termin odpowiedzi: dziś!' : `termin minął ${-days} dni temu!`}
          </span>
        )}
      </div>
      <dl className="cp-facts">
        <dt>Dotyczy zlecenia</dt>
        <dd><button type="button" className="cp-link" onClick={() => navigate(`/zlecenia/${c.originalRepairId}`)}>{c.originalNumber}</button>{original?.issuedAt ? ` · wydane ${fmtDate(original.issuedAt)}` : c.originalIssuedAt ? ` · wydane ${fmtDate(c.originalIssuedAt)}` : ''}</dd>
        {c.originalWork && <><dt>Wtedy zrobiono</dt><dd>{c.originalWork}</dd></>}
        {(c.originalParts || []).length > 0 && (
          <><dt>Użyte części</dt><dd>{c.originalParts.map((p) => `${p.name} × ${p.quantity}`).join(', ')}</dd></>
        )}
        {(c.originalPartsSource || c.originalPartsInvoice) && (
          <><dt>Dostawca części</dt><dd>{c.originalPartsSource || '—'}{c.originalPartsInvoice ? ` · faktura ${c.originalPartsInvoice}` : ''}</dd></>
        )}
        <dt>Gwarancja</dt>
        <dd className={c.inWarranty ? 'cp-ok' : 'cp-bad'}>{c.inWarranty ? `tak, do ${fmtDate(c.warrantyEndDate)}` : c.warrantyEndDate ? `skończyła się ${fmtDate(c.warrantyEndDate)}` : 'brak zapisanej'}</dd>
        <dt>Zgłoszono</dt><dd>{fmtDate(c.reportedAt)} · {c.reason}{c.details ? ` — ${c.details}` : ''}</dd>
        {c.decision && <><dt>Decyzja</dt><dd><strong>{DECISIONS[c.decision].icon} {DECISIONS[c.decision].label}</strong>{c.refundAmount ? ` · ${c.refundAmount} zł` : ''}{c.decisionNote ? ` — ${c.decisionNote}` : ''} <span className="cp-muted">({fmtDate(c.decidedAt)})</span></dd></>}
      </dl>

      {!c.decision && !introSent && (
        <details className="cp-step" open>
          <summary>1. SMS o przyjęciu reklamacji</summary>
          <SmsBox repair={repair} customer={customer} kind="intake" />
        </details>
      )}

      {!c.decision && (isAdmin ? (
        <div className="cp-decide">
          <p className="cp-step-title">{introSent ? '' : '2. '}Decyzja</p>
          <div className="cp-reasons">
            {Object.entries(DECISIONS).map(([k, d]) => (
              <button key={k} type="button" className={`cp-chip ${deciding === k ? 'cp-chip-on' : ''}`} onClick={() => setDeciding(k)}>{d.icon} {d.label}</button>
            ))}
          </div>
          {deciding && (
            <div className="cp-form">
              {deciding === 'refund' && (
                <input className="cp-input" inputMode="decimal" placeholder={`Kwota zwrotu (zł)${original ? ` — naprawa kosztowała ${(original.serviceCost || 0) + (original.partsCost || 0)} zł` : ''}`} value={amount} onChange={(e) => setAmount(e.target.value)} />
              )}
              {deciding === 'repair' && (
                <>
                  <p className="cp-hint">Części z magazynu dodaj jak zwykle w „Prace i części” — koszt policzy się sam jako koszt reklamacji (klient płaci 0 zł).{(repair.partsCost || 0) > 0 ? ` Teraz: ${repair.partsCost} zł.` : ''}</p>
                  <input className="cp-input" inputMode="decimal" placeholder="Dodatkowy koszt spoza magazynu (zł, opcjonalnie)" value={partsCost} onChange={(e) => setPartsCost(e.target.value)} />
                </>
              )}
              <input className="cp-input" placeholder={deciding === 'rejected' ? 'Powód (np. ślady zalania, uszkodzenie mechaniczne) *' : 'Dopisek do SMS-a (opcjonalnie)'} value={note} onChange={(e) => setNote(e.target.value)} />
              <div className="cp-actions">
                <button type="button" className="cp-btn" disabled={busy} onClick={() => setDeciding(null)}>Anuluj</button>
                <button type="button" className="cp-btn cp-btn-primary" disabled={busy} onClick={decide}>{busy ? 'Zapisuję…' : 'Zapisz decyzję'}</button>
              </div>
            </div>
          )}
        </div>
      ) : <p className="cp-hint">Decyzję o reklamacji podejmuje właściciel.</p>)}

      {c.decision && (
        <>
          <details className="cp-step" open={!(repair.smsLog || []).some((m) => m.kind === `complaint-${c.decision}`)}>
            <summary>SMS z decyzją</summary>
            <SmsBox repair={repair} customer={customer} kind={c.decision} />
          </details>
          {isAdmin && <button type="button" className="cp-link cp-undo" onClick={reopen}>Cofnij decyzję</button>}
        </>
      )}
    </div>
  );
}
