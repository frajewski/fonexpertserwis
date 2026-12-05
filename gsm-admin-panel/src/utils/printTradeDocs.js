// ============================================================
//  printTradeDocs.js – dokumenty modułu Skup:
//  • potwierdzenie wpłaty zadatku/zaliczki (rezerwacja telefonu),
//  • potwierdzenie przyjęcia reklamacji / odpowiedź na reklamację.
//  ⚠️ Treści prawne do weryfikacji przez prawnika (opis w tradeExtras.js).
// ============================================================
import { blockPrintInNativeApp } from './platform';
import { COMPANY as SHOP } from '../constants/shopInfo';
import { CLIENT_DEMANDS, SALE_DECISIONS, DEPOSIT_KINDS } from './tradeExtras';

const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString('pl-PL') : '—');
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const dev = (p) => esc(`${p.brand || ''} ${p.model || ''}`.trim());

const page = (title, body) => `
  <html><head><meta charset="utf-8" /><title>${esc(title)}</title>
  <style>
    body { font-family: -apple-system, Helvetica, Arial, sans-serif; padding: 24px; color: #111; font-size: 12px; line-height: 1.45; }
    .shopName { font-size: 16px; font-weight: 800; text-align: center; margin: 0; }
    .shopSub { font-size: 11px; color: #555; text-align: center; margin: 2px 0; }
    .divider { border-top: 1px solid #ccc; margin: 12px 0; }
    .title { font-size: 15px; font-weight: 700; text-align: center; margin: 4px 0 16px; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 14px; }
    td { border: 1px solid #ccc; padding: 6px 10px; font-size: 12px; vertical-align: top; }
    td:first-child { font-weight: 600; width: 38%; background: #f7f7f7; }
    .box { border: 2px solid #111; border-radius: 6px; padding: 10px 14px; margin: 14px 0; }
    .box .big { font-size: 15px; font-weight: 800; }
    .terms { font-size: 10.5px; color: #333; }
    .terms p { margin: 4px 0; }
    .signRow { display: flex; justify-content: space-around; margin-top: 40px; }
    .sign { text-align: center; width: 40%; }
    .signLine { border-top: 1px solid #999; margin-bottom: 6px; }
    .signLabel { font-size: 10px; color: #777; }
    @media print { @page { margin: 16mm; } }
  </style></head><body>
    <p class="shopName">${esc(SHOP.name)}</p>
    <p class="shopSub">${esc(SHOP.shopAddress)} · NIP ${esc(SHOP.nip)} · tel. ${esc(SHOP.phone)}</p>
    <div class="divider"></div>
    ${body}
  </body></html>`;

const signs = (a, b) => `<div class="signRow"><div class="sign"><div class="signLine"></div><p class="signLabel">${a}</p></div><div class="sign"><div class="signLine"></div><p class="signLabel">${b}</p></div></div>`;

export function buildDepositReceiptHtml(phone, r = phone.reservation) {
  if (!r) return page('Rezerwacja', '<p>Brak rezerwacji.</p>');
  const kind = DEPOSIT_KINDS[r.kind] ? r.kind : 'zadatek';
  const rest = Math.max(0, (r.price || 0) - (r.amount || 0));
  const terms = kind === 'zadatek'
    ? `<p>1. Wpłacona kwota stanowi <b>zadatek</b> w rozumieniu art. 394 Kodeksu cywilnego. Przy odbiorze urządzenia zadatek zalicza się na poczet ceny.</p>
       <p>2. Jeżeli Kupujący nie odbierze urządzenia do dnia ${fmtDate(r.until)} lub zrezygnuje z zakupu, Sprzedawca może odstąpić od umowy i zatrzymać zadatek.</p>
       <p>3. Jeżeli Sprzedawca nie wyda urządzenia w uzgodnionym terminie z przyczyn leżących po jego stronie, Kupujący może odstąpić od umowy i żądać zapłaty podwójnej wysokości zadatku.</p>
       <p>4. Jeżeli umowa nie dojdzie do skutku z przyczyn, za które żadna ze stron nie odpowiada albo odpowiadają obie strony, zadatek podlega zwrotowi.</p>`
    : `<p>1. Wpłacona kwota stanowi <b>zaliczkę</b> na poczet ceny i zalicza się na cenę przy odbiorze urządzenia.</p>
       <p>2. Jeżeli do sprzedaży nie dojdzie – z jakiejkolwiek przyczyny – zaliczka podlega zwrotowi w całości.</p>`;
  return page(`Potwierdzenie wpłaty ${kind} – ${phone.brand} ${phone.model}`, `
    <p class="title">POTWIERDZENIE WPŁATY ${kind === 'zadatek' ? 'ZADATKU' : 'ZALICZKI'} I REZERWACJI URZĄDZENIA</p>
    <table>
      <tr><td>Kupujący</td><td>${esc(r.name)}${r.phone ? `, tel. ${esc(r.phone)}` : ''}</td></tr>
      <tr><td>Urządzenie</td><td>${dev(phone)}${phone.storage ? `, ${esc(phone.storage)}` : ''}${phone.color ? `, ${esc(phone.color)}` : ''}</td></tr>
      <tr><td>IMEI</td><td>${esc(phone.imei || '—')}</td></tr>
      <tr><td>Uzgodniona cena</td><td>${r.price || 0} zł</td></tr>
      <tr><td>Wpłacono (${DEPOSIT_KINDS[kind].label.toLowerCase()})</td><td>${r.amount || 0} zł · ${esc(r.method || '')} · ${fmtDate(r.paidAt)}</td></tr>
      <tr><td>Do zapłaty przy odbiorze</td><td><b>${rest} zł</b></td></tr>
    </table>
    <div class="box"><div class="big">Rezerwacja do ${fmtDate(r.until)}</div>Do tego dnia urządzenie nie zostanie sprzedane innej osobie.</div>
    <div class="terms">${terms}
      <p>${kind === 'zadatek' ? 5 : 3}. Na sprzedane urządzenie przysługują uprawnienia z tytułu niezgodności towaru z umową oraz gwarancja Sprzedawcy na warunkach z karty gwarancyjnej.</p>
    </div>
    ${signs('Podpis sprzedawcy', 'Podpis kupującego')}`);
}

export function buildSaleComplaintHtml(phone, c) {
  const decided = !!c.decision;
  return page(`Reklamacja – ${phone.brand} ${phone.model}`, `
    <p class="title">${decided ? 'ODPOWIEDŹ NA REKLAMACJĘ' : 'POTWIERDZENIE PRZYJĘCIA REKLAMACJI'}</p>
    <table>
      <tr><td>Klient</td><td>${esc(c.name || '—')}${c.phone ? `, tel. ${esc(c.phone)}` : ''}</td></tr>
      <tr><td>Urządzenie</td><td>${dev(phone)} · IMEI ${esc(phone.imei || '—')}</td></tr>
      <tr><td>Data sprzedaży / cena</td><td>${fmtDate(c.soldAt)} · ${c.sellPrice || 0} zł</td></tr>
      <tr><td>Data zgłoszenia</td><td>${fmtDate(c.reportedAt)}</td></tr>
      <tr><td>Opis wady</td><td>${esc(c.reason)}${c.details ? ` – ${esc(c.details)}` : ''}</td></tr>
      <tr><td>Żądanie klienta</td><td>${esc(CLIENT_DEMANDS[c.demand] || c.demand)}</td></tr>
      <tr><td>Gwarancja sprzedawcy</td><td>${c.warrantyEndDate ? `do ${fmtDate(c.warrantyEndDate)}${c.inWarranty ? '' : ' (minęła)'}` : 'brak'}</td></tr>
    </table>
    ${decided ? `<div class="box"><div class="big">Decyzja: ${esc(SALE_DECISIONS[c.decision]?.label.replace(/^\S+\s/, '') || c.decision)}</div>
      ${c.decisionNote ? `<p>${esc(c.decisionNote)}</p>` : ''}
      ${c.refundAmount ? `<p>Kwota zwrotu: <b>${c.refundAmount} zł</b></p>` : ''}
      <p>Data odpowiedzi: ${fmtDate(c.decidedAt)}</p></div>`
    : `<div class="box"><div class="big">Odpowiedź do ${fmtDate(c.deadlineAt)}</div>Sprzedawca rozpatrzy reklamację w ciągu 14 dni od jej otrzymania.</div>`}
    <div class="terms">
      <p>Sprzedawca odpowiada wobec konsumenta za niezgodność towaru z umową istniejącą w chwili wydania i ujawnioną w ciągu 2 lat od wydania (ustawa o prawach konsumenta). Gwarancja sprzedawcy jest uprawnieniem dodatkowym i nie wyłącza, nie ogranicza ani nie zawiesza tych uprawnień.</p>
    </div>
    ${signs('Podpis sprzedawcy', 'Podpis klienta')}`);
}

export function printHtml(html) {
  if (blockPrintInNativeApp()) return;
  const w = window.open('', '_blank', 'width=720,height=900');
  if (!w) { alert('Przeglądarka zablokowała otwarcie okna wydruku. Zezwól na wyskakujące okna dla tej strony.'); return; }
  w.document.write(html); w.document.close(); w.focus();
  setTimeout(() => w.print(), 250);
}
