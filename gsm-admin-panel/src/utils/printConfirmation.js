// ============================================================
//  printConfirmation.js – generowanie i drukowanie potwierdzenia
//  przyjęcia urządzenia z panelu webowego.
//
//  Potwierdzenie zawiera kod QR z linkiem śledzenia
//  (SHOP.clientUrl/?token=…) do panelu klienta.
//
//  Drukowanie: window.print() w nowym oknie z wygenerowanym HTML-em.
//  W aplikacji Android (Capacitor) drukowanie jest zablokowane
//  (blockPrintInNativeApp) – tam używa się „Udostępnij PDF”.
// ============================================================

import { blockPrintInNativeApp } from './platform';
import SHOP from '../constants/shopInfo';
import { signatureBlockHtml } from '../signature/signatureData';
import { consentCss, consentLineHtml, serviceTermsText, intakeInfoHtml } from './termsConsent';

const fmtDate = (iso) => iso ? new Date(iso).toLocaleDateString('pl-PL') : '—';

// Treść dokumentu jako HTML – wspólna dla drukowania i udostępniania (PDF)
// group – wszystkie pozycje zlecenia z kilkoma urządzeniami (25/2026-1, -2…) albo null:
// wtedy jedno potwierdzenie na całe zlecenie z tabelą urządzeń i sumą
export function buildRepairConfirmationHtml(repair, customer, shopSettings, group = null) {
  const items = Array.isArray(group) && group.length > 1 ? group : null;
  const priceOf = (r) => (r.partsCost || 0) + (r.serviceCost || 0);
  const total = items ? items.reduce((sum, r) => sum + priceOf(r), 0) : priceOf(repair);
  const orderNumber = items ? repair.groupNumber : (repair.displayNumber || repair.id);
  const complaint = repair.complaint?.originalRepairId ? repair.complaint : null;
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const trackingUrl = repair.trackingToken
    ? `${SHOP.clientUrl}/?token=${repair.trackingToken}`
    : null;
  const qrCodeUrl = trackingUrl
    ? `https://api.qrserver.com/v1/create-qr-code/?size=130x130&margin=0&data=${encodeURIComponent(trackingUrl)}`
    : null;

  const row = (label, value) =>
    value ? `<div class="row"><span class="rowLabel">${label}:</span> <span class="rowValue">${value}</span></div>` : '';

  const html = `
    <html>
      <head>
        <meta charset="utf-8" />
        <title>Potwierdzenie #${orderNumber}</title>
        <style>
          body { font-family: -apple-system, Helvetica, Arial, sans-serif; padding: 24px; color: #111; }
          .shopName { font-size: 18px; font-weight: 800; text-align: center; margin: 0; }
          .shopSub { font-size: 15px; font-weight: 700; color: #111; text-align: center; margin: 3px 0; }
          .divider { border-top: 1px solid #ccc; margin: 14px 0; }
          .miniDivider { border-top: 1px solid #eee; margin: 8px 0; }
          .title { font-size: 15px; font-weight: 700; text-align: center; margin: 4px 0; }
          .repairId { font-size: 22px; font-weight: 900; color: #111; text-align: center; margin: 8px 0; letter-spacing: 0.5px; }
          .rowValuePhone { color: #111; font-size: 16px; font-weight: 800; }
          .docType { font-size: 13px; font-weight: 800; text-align: center; letter-spacing: 1px; margin: 8px 0 16px; }
          .twoCol { display: flex; gap: 24px; }
          .col { flex: 1; }
          .colTitle { font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 8px; }
          .row { font-size: 13px; margin-bottom: 4px; }
          .rowLabel { color: #555; }
          .rowValue { color: #111; }
          .totalRow { display: flex; justify-content: space-between; margin-top: 6px; padding-top: 6px; border-top: 1px solid #ccc; }
          .totalLabel, .totalValue { font-size: 16px; font-weight: 800; }
          .signRow { display: flex; justify-content: space-around; margin-top: 44px; }
          .sign { text-align: center; width: 40%; }
          .signLine { border-top: 1px solid #999; margin-bottom: 6px; }
          .signLabel { font-size: 11px; color: #777; }
          .footerPhone {
            text-align: center;
            margin-top: 24px;
            padding: 12px;
            border: 2px solid #111;
            border-radius: 8px;
            font-size: 18px;
            font-weight: 900;
          }
          .headerRow { position: relative; }
          .qrBox { position: absolute; top: 0; right: 0; text-align: center; width: 100px; }
          .qrLabel { font-size: 9px; color: #555; margin-top: 2px; }
          .devTable { width: 100%; border-collapse: collapse; font-size: 12px; margin-top: 4px; }
          .devTable th { text-align: left; font-size: 10.5px; text-transform: uppercase; color: #555; border-bottom: 1px solid #ccc; padding: 4px 6px; }
          .devTable td { border-bottom: 1px solid #eee; padding: 6px; vertical-align: top; }
          .devTable td.num, .devTable th.num { text-align: right; white-space: nowrap; }
          ${consentCss}
          @media print { @page { margin: 16mm; } }
        </style>
      </head>
      <body>
        <div class="headerRow">
          <p class="shopName">${shopSettings.shopName}</p>
          <p class="shopSub">${shopSettings.shopAddress}</p>
          <p class="shopSub">${shopSettings.shopPhone}</p>
          ${qrCodeUrl ? `<div class="qrBox"><img src="${qrCodeUrl}" width="80" height="80" /><p class="qrLabel">Zeskanuj, aby<br/>śledzić status</p></div>` : ''}
        </div>
        <div class="divider"></div>

        <p class="title">${complaint ? 'POTWIERDZENIE PRZYJĘCIA REKLAMACJI' : 'POTWIERDZENIE PRZYJĘCIA URZĄDZENIA'}</p>
        <p class="repairId">NR ZLECENIA: #${orderNumber}</p>
        ${repair.documentType ? `<p class="docType">${repair.documentType === 'Faktura' ? '📄 FAKTURA' : '🧾 PARAGON'}</p>` : ''}

        <div class="twoCol">
          <div class="col">
            <p class="colTitle">KLIENT</p>
            ${row('Imię i nazwisko', customer?.name)}
            ${customer?.phone ? `<div class="row"><span class="rowLabel">Telefon:</span> <span class="rowValuePhone">${customer.phone}</span></div>` : ''}
            ${row('NIP', repair.customerNip)}
            <div class="miniDivider"></div>
            ${row('Data przyjęcia', fmtDate(repair.createdAt))}
            ${row('Przyjął', shopSettings.shopName)}
          </div>
          ${items ? '' : `<div class="col">
            <p class="colTitle">URZĄDZENIE</p>
            ${row('Marka / Model', `${repair.brand} ${repair.model}`)}
            ${row('IMEI / S/N', repair.imei || '—')}
            ${row('Opis usterki', repair.description)}
            ${row('Wzór blokady', repair.screenLock || '[ ________________ ]')}
          </div>`}
        </div>
        ${items ? `
          <div class="divider"></div>
          <p class="colTitle">URZĄDZENIA (${items.length})</p>
          <table class="devTable">
            <thead><tr><th>Poz.</th><th>Marka / model</th><th>IMEI / S/N</th><th>Opis usterki</th><th>Blokada</th><th class="num">Cena</th></tr></thead>
            <tbody>
              ${items.map((r) => `<tr><td>-${r.itemIndex}</td><td>${esc(r.brand)} ${esc(r.model)}</td><td>${esc(r.imei || '—')}</td><td>${esc(r.description)}</td><td>${esc(r.screenLock || '______')}</td><td class="num">${priceOf(r)} zł</td></tr>`).join('')}
            </tbody>
          </table>` : ''}

        <div class="divider"></div>
        <p class="colTitle">KOSZTORYS</p>
        <div class="totalRow">
          <span class="totalLabel">ŁĄCZNIE:</span>
          <span class="totalValue">${total} zł</span>
        </div>

        ${complaint ? `
          <div class="infoBox">
            <p>Reklamacja do zlecenia nr ${esc(complaint.originalNumber)}</p>
            <ul>
              <li>Powód: ${esc(complaint.reason)}${complaint.details ? ` — ${esc(complaint.details)}` : ''}</li>
              <li>Gwarancja: ${complaint.inWarranty ? `tak, do ${fmtDate(complaint.warrantyEndDate)}` : complaint.warrantyEndDate ? `zakończona ${fmtDate(complaint.warrantyEndDate)}` : 'brak zapisanej w zleceniu'}</li>
              <li>Data zgłoszenia: ${fmtDate(complaint.reportedAt)}. Odpowiemy najpóźniej do ${fmtDate(complaint.deadlineAt)} (14 dni, §9 Regulaminu serwisu) — SMS-em lub e-mailem.</li>
            </ul>
          </div>` : intakeInfoHtml()}
        ${consentLineHtml(serviceTermsText(), repair.termsAccepted)}

        <div class="divider"></div>
        <div class="signRow">
          ${signatureBlockHtml(repair.signatures?.intake, 'Podpis klienta')}
          <div class="sign"><div class="signLine"></div><p class="signLabel">Podpis serwisanta</p></div>
        </div>

        <div class="footerPhone">📞 Pytania? Zadzwoń: ${shopSettings.shopPhone}</div>
      </body>
    </html>
  `;
  return html;
}

export function printRepairConfirmation(repair, customer, shopSettings, group = null) {
  if (blockPrintInNativeApp()) return;
  const html = buildRepairConfirmationHtml(repair, customer, shopSettings, group);

  // Otwiera nowe okno z dokumentem i wywołuje natywny dialog drukowania
  // przeglądarki – stamtąd użytkownik może wydrukować na drukarce albo
  // zapisać jako PDF (to standardowa opcja w dialogu drukowania każdej
  // przeglądarki), w zależności co akurat potrzebuje
  const printWindow = window.open('', '_blank', 'width=720,height=900');
  if (!printWindow) {
    alert('Przeglądarka zablokowała otwarcie okna drukowania. Zezwól na wyskakujące okna dla tej strony.');
    return;
  }
  printWindow.document.write(html);
  printWindow.document.close();
  printWindow.focus();
  // Małe opóźnienie, żeby przeglądarka zdążyła w pełni wyrenderować dokument
  // przed otwarciem dialogu drukowania (inaczej czasem drukuje pustą stronę)
  setTimeout(() => printWindow.print(), 250);
}
