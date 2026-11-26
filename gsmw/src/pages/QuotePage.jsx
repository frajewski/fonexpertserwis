// ============================================================
//  QuotePage.jsx – /wycena/:token – klient potwierdza wycenę rezerwacji
//  Link przychodzi SMS-em z panelu (Rezerwacje → „Wyślij wycenę”).
//  Dane: funkcje getBookingQuoteWeb / respondBookingQuoteWeb (biała lista pól).
//  Po akceptacji: numer rezerwacji + instrukcja zadatku BLIK.
// ============================================================
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import SHOP from '../shop';
import { getBookingQuote, respondBookingQuote } from '../firebase/firestoreApi';
import { IconCheck, IconCall, IconInfo, IconShield, IconTag, IconX } from '../layout/icons';
import { usePageMeta } from '../utils/seo';
import './QuotePage.css';

const fmtPrice = (n) => `${Number(n).toLocaleString('pl-PL')} zł`;
const fmtUntil = (iso) => new Date(iso).toLocaleString('pl-PL', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
const fmtDay = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || '')
  ? new Date(`${v}T12:00:00`).toLocaleDateString('pl-PL', { weekday: 'long', day: 'numeric', month: 'long' })
  : '');

export default function QuotePage() {
  const { token } = useParams();
  const [quote, setQuote] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [confirmDecline, setConfirmDecline] = useState(false);

  usePageMeta({ title: 'Wycena naprawy', noindex: true });

  useEffect(() => {
    let off = false;
    getBookingQuote(token)
      .then((q) => { if (!off) setQuote(q); })
      .catch((e) => { if (!off) setError(e.message || 'Nie udało się wczytać wyceny.'); })
      .finally(() => { if (!off) setLoading(false); });
    return () => { off = true; };
  }, [token]);

  const respond = async (accept) => {
    setActionError('');
    setBusy(true);
    try {
      setQuote(await respondBookingQuote(token, accept, quote.termsVersion));
    } catch (e) {
      setActionError(e.message || 'Nie udało się zapisać odpowiedzi.');
    } finally {
      setBusy(false);
    }
  };

  const device = quote ? [quote.brand, quote.model].filter(Boolean).join(' ') || 'Urządzenie' : '';
  const issue = quote ? (quote.needsDiagnosis ? 'Diagnoza' : (quote.issues || []).join(', ')) : '';
  const pending = quote?.status === 'Wycena wysłana';
  const accepted = quote && ['Zaakceptowany', 'Przekształcony'].includes(quote.status);
  const declined = quote?.status === 'Odrzucony';

  return (
    <main className="qp">
      <section className="ui-hero ui-hero-compact">
        <div className="ui-wrap ui-hero-inner">
          <p className="ui-eyebrow">Wycena naprawy</p>
          <h1 className="ui-h1">{quote?.customerFirstName ? `${quote.customerFirstName}, oto wycena` : 'Wycena naprawy'}</h1>
          <p className="ui-lead">Sprawdź cenę i potwierdź — wtedy zarezerwujemy dla Ciebie termin i części.</p>
        </div>
      </section>

      <div className="ui-wrap ui-wrap-narrow qp-main">
        {loading ? (
          <div className="ui-card ui-card-pad qp-state"><span className="qp-spinner" aria-hidden="true" /> Wczytuję wycenę…</div>
        ) : error ? (
          <div className="ui-card ui-card-pad qp-state" role="alert">
            <IconInfo size={24} />
            <p>{error}</p>
            <a className="ui-btn ui-btn-secondary" href={SHOP.phoneHref}><IconCall size={18} /> {SHOP.phone}</a>
          </div>
        ) : (
          <>
            <section className="ui-card ui-card-pad qp-card" aria-label="Wycena">
              <div className="qp-device">
                <span className="ui-icon-tile"><IconTag size={22} /></span>
                <div>
                  <strong>{device}</strong>
                  {issue && <span>{issue}</span>}
                </div>
              </div>
              <div className="qp-price">
                <span>Cena naprawy</span>
                <strong>{fmtPrice(quote.price)}</strong>
              </div>
              {quote.note && <p className="qp-note">{quote.note}</p>}
              <dl className="qp-facts">
                {quote.preferredDate && <><dt>Twój preferowany termin</dt><dd>{fmtDay(quote.preferredDate)}</dd></>}
                {quote.depositRequired && <><dt>Zadatek</dt><dd>{fmtPrice(quote.depositAmount)} — zaliczany na poczet ceny</dd></>}
                {pending && quote.quoteExpiresAt && <><dt>Wycena ważna do</dt><dd>{fmtUntil(quote.quoteExpiresAt)}</dd></>}
              </dl>
            </section>

            {actionError && <div className="qp-error" role="alert">{actionError}</div>}

            {pending && (
              <section className="ui-card ui-card-pad qp-card qp-decide" aria-label="Potwierdzenie">
                <label className="qp-check">
                  <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
                  <span>
                    Akceptuję wycenę oraz <Link to="/regulamin" target="_blank">Regulamin serwisu</Link>
                    {quote.depositRequired && <> i <Link to="/zasady-rezerwacji" target="_blank">zasady zadatku</Link> (zadatek przepada przy rezygnacji lub nieprzybyciu bez uprzedzenia)</>}.
                  </span>
                </label>
                <div className="ui-btn-row qp-btns">
                  {confirmDecline ? (
                    <>
                      <span className="qp-ask">Na pewno rezygnujesz z naprawy?</span>
                      <button type="button" className="ui-btn ui-btn-secondary" disabled={busy} onClick={() => setConfirmDecline(false)}>Wróć</button>
                      <button type="button" className="ui-btn ui-btn-secondary qp-decline" disabled={busy} onClick={() => respond(false)}>Tak, rezygnuję</button>
                    </>
                  ) : (
                    <>
                      <button type="button" className="ui-btn ui-btn-secondary" disabled={busy} onClick={() => setConfirmDecline(true)}>Rezygnuję</button>
                      <button type="button" className="ui-btn ui-btn-primary ui-btn-lg" disabled={!checked || busy} onClick={() => respond(true)}>
                        {busy ? 'Zapisuję…' : <><IconCheck size={18} /> Akceptuję wycenę</>}
                      </button>
                    </>
                  )}
                </div>
                <p className="qp-fine">Masz pytania? Zadzwoń: <a href={SHOP.phoneHref}>{SHOP.phone}</a></p>
              </section>
            )}

            {accepted && (
              <section className="ui-card ui-card-pad qp-card qp-done" aria-live="polite">
                <span className="ui-icon-tile ui-icon-tile-green"><IconCheck size={22} /></span>
                <h2>Wycena potwierdzona — dziękujemy!</h2>
                <p>Numer Twojej rezerwacji: <strong className="qp-number">{quote.bookingNumber}</strong></p>
                {quote.depositRequired && !quote.depositPaid ? (
                  <div className="qp-blik">
                    <strong>Wpłać zadatek {fmtPrice(quote.depositAmount)} BLIK-iem na telefon</strong>
                    <ol>
                      <li>W aplikacji banku wybierz <b>Przelew na telefon BLIK</b>.</li>
                      <li>Numer odbiorcy: <b>{SHOP.phone}</b></li>
                      <li>Kwota: <b>{fmtPrice(quote.depositAmount)}</b>, tytuł: <b>{quote.bookingNumber}</b></li>
                    </ol>
                    <p>Rezerwacja jest potwierdzona po wpłacie. Damy znać SMS-em o terminie.</p>
                  </div>
                ) : (
                  <p>{quote.depositPaid ? 'Zadatek otrzymaliśmy. ' : ''}Odezwiemy się SMS-em z terminem. Zapraszamy do {SHOP.addressLine1}.</p>
                )}
              </section>
            )}

            {declined && (
              <section className="ui-card ui-card-pad qp-card qp-done">
                <span className="ui-icon-tile"><IconX size={22} /></span>
                <h2>{quote.quoteExpired ? 'Wycena wygasła' : quote.declinedByClient ? 'Rezygnacja zapisana' : 'Zgłoszenie zostało zamknięte'}</h2>
                <p>
                  {quote.quoteExpired ? 'Wycena była ważna 48 godzin i rezerwacja została anulowana. ' : ''}
                  {quote.quoteExpired ? 'Chcesz jednak naprawić urządzenie? Zadzwoń' : 'Jeśli zmienisz zdanie albo masz pytania, zadzwoń'}: <a href={SHOP.phoneHref}>{SHOP.phone}</a>
                  {quote.quoteExpired && <> albo <Link to="/umow-naprawe">wyślij nowe zgłoszenie</Link></>}.
                </p>
              </section>
            )}

            <p className="qp-legal"><IconShield size={14} /> Cena brutto. Dokładny zakres naprawy potwierdzimy po obejrzeniu urządzenia — wyższy koszt zawsze uzgadniamy z Tobą przed naprawą.</p>
          </>
        )}
      </div>
    </main>
  );
}
