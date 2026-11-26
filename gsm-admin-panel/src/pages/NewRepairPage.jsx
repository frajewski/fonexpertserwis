import { useState, useMemo, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import useStore from '../store/useStore';
import brands from '../constants/brands';
import { DOCUMENT_TYPE, documentTypeList } from '../constants/documentTypes';
import STATUS from '../constants/statuses';
import { uploadRepairPhotoWeb } from '../firebase/photoUpload';
import CameraButton from '../components/CameraButton';
import { ScanImeiButton } from '../scanner/ScanButtons';
import { isOnlineNow } from '../network/networkStatus';
import { triggerHaptic } from '../native/haptics';
import { failMessage } from '../utils/friendlyError';
import SignatureField from '../signature/SignaturePad';
import { stampSignature } from '../signature/signatureData';
import TermsCheckbox from '../components/TermsCheckbox';
import { termsAcceptance } from '../utils/termsConsent';
import './NewRepairPage.css';

const normalizePhone = (v) => (v || '').replace(/\D/g, '').replace(/^48/, '');

let deviceSeq = 0;
const newDevice = () => ({
  key: `d${(deviceSeq += 1)}`,
  brand: '', model: '', imei: '', description: '', screenLock: '', price: '', partsCost: '',
  photoFiles: [], // File[] z <input type="file">
  cameraPhotos: [], // { file, url } z natywnego aparatu
});

export default function NewRepairPage() {
  const navigate = useNavigate();
  const currentUser = useStore((s) => s.currentUser);
  const addRepair = useStore((s) => s.addRepair);
  const addWalkInCustomer = useStore((s) => s.addWalkInCustomer);
  const customers = useStore((s) => s.getCustomers());

  const isAdmin = currentUser?.role === 'admin';

  // Kilka urządzeń w jednym zleceniu: każde dostaje pozycję 25/2026-1, -2…
  // (własny status, cena i gwarancja). Klient, data, dokument, zadatek
  // i podpis są wspólne.
  const [devices, setDevices] = useState(() => [newDevice()]);
  const updateDevice = (key, patch) => setDevices((list) => list.map((d) => (d.key === key ? { ...d, ...patch } : d)));
  const addDevice = () => setDevices((list) => [...list, newDevice()]);
  const removeDevice = (key) => setDevices((list) => {
    const gone = list.find((d) => d.key === key);
    gone?.cameraPhotos.forEach((p) => URL.revokeObjectURL(p.url));
    return list.filter((d) => d.key !== key);
  });
  // Domyślnie dziś, ale edytowalne – żeby dało się wpisać zaległe zlecenie
  // (np. klient przyszedł kilka dni temu, a wpisujemy to do systemu teraz)
  const [acceptedDate, setAcceptedDate] = useState(() => new Date().toISOString().slice(0, 10));
  // Zdjęcia z natywnego aparatu: { file, url } – url to podgląd (object URL),
  // zwalniany przy usunięciu zdjęcia / urządzenia / wyjściu z ekranu
  const devicesRef = useRef(devices);
  devicesRef.current = devices;
  useEffect(() => () => devicesRef.current.forEach((d) => d.cameraPhotos.forEach((p) => URL.revokeObjectURL(p.url))), []);
  const photoCount = (d) => d.photoFiles.length + d.cameraPhotos.length;
  const handleCameraPhoto = (key, file) => setDevices((list) => list.map((d) => (
    d.key !== key || photoCount(d) >= 5 ? d : { ...d, cameraPhotos: [...d.cameraPhotos, { file, url: URL.createObjectURL(file) }] }
  )));
  const removeCameraPhoto = (key, index) => setDevices((list) => list.map((d) => {
    if (d.key !== key) return d;
    URL.revokeObjectURL(d.cameraPhotos[index].url);
    return { ...d, cameraPhotos: d.cameraPhotos.filter((_, i) => i !== index) };
  }));

  const [documentType, setDocumentType] = useState(DOCUMENT_TYPE.RECEIPT);
  const [customerNip, setCustomerNip] = useState('');

  // Pracownik wpisuje jedną cenę na urządzenie (podaną telefonicznie przez admina);
  // admin może opcjonalnie rozwinąć rozbicie wewnętrzne (koszt części) do rozliczeń
  const [depositInput, setDepositInput] = useState('');
  const [showBreakdown, setShowBreakdown] = useState(false);
  const toNum = (v) => parseFloat(String(v || '').replace(',', '.')) || 0;
  const totalPrice = devices.reduce((sum, d) => sum + toNum(d.price), 0);

  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [customerSearch, setCustomerSearch] = useState('');
  const [showCustomerResults, setShowCustomerResults] = useState(false);
  const [showNewCustomerForm, setShowNewCustomerForm] = useState(false);
  const [newCustomerName, setNewCustomerName] = useState('');
  const [newCustomerPhone, setNewCustomerPhone] = useState('');
  const [newCustomerEmail, setNewCustomerEmail] = useState('');

  const selectedCustomer = customers.find((c) => c.id === selectedCustomerId) || null;

  const matchingCustomers = useMemo(() => {
    const q = customerSearch.toLowerCase().trim();
    const qPhone = normalizePhone(customerSearch);
    if (!q) return [];
    return customers
      .filter((c) =>
        c.name?.toLowerCase().includes(q) ||
        (qPhone.length >= 3 && normalizePhone(c.phone).includes(qPhone))
      )
      .slice(0, 8);
  }, [customers, customerSearch]);

  const [loading, setLoading] = useState(false);
  const [intakeSignature, setIntakeSignature] = useState(null); // podpis klienta przy przyjęciu (opcjonalny)
  const [termsAccepted, setTermsAccepted] = useState(false); // akceptacja regulaminu przez klienta (przed podpisem)
  const [error, setError] = useState('');

  const handleAddWalkInCustomer = async () => {
    if (!newCustomerName.trim()) {
      setError('Podaj imię i nazwisko klienta.');
      return;
    }
    try {
      const created = await addWalkInCustomer({
        name: newCustomerName.trim(),
        phone: newCustomerPhone.trim(),
        email: newCustomerEmail.trim(),
      });
      setSelectedCustomerId(created.id);
      setShowNewCustomerForm(false);
      setNewCustomerName('');
      setNewCustomerPhone('');
      setNewCustomerEmail('');
      setError('');
    } catch (err) {
      setError(failMessage('Nie udało się dodać klienta', err));
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    for (let n = 0; n < devices.length; n += 1) {
      const d = devices[n];
      const which = devices.length > 1 ? ` (urządzenie ${n + 1})` : '';
      if (!d.brand)              { setError(`Wybierz markę urządzenia${which}.`); return; }
      if (!d.model.trim())       { setError(`Podaj model urządzenia${which}.`); return; }
      if (!d.description.trim()) { setError(`Opisz usterkę${which}.`); return; }
    }
    if (!selectedCustomerId) { setError('Wybierz klienta.'); return; }
    if (intakeSignature && !termsAccepted) {
      setError('Klient podpisał się na ekranie – zaznacz też akceptację regulaminu (klient powinien ją zaznaczyć przed podpisem).');
      return;
    }
    if (documentType === DOCUMENT_TYPE.INVOICE && !customerNip.trim()) {
      setError('Faktura wymaga podania NIP klienta.');
      return;
    }
    // Bez sieci nie zaczynamy zapisu (inaczej „Zapisywanie…” czekałoby na sieć,
    // a zdjęcia i tak nie mogłyby zostać wysłane). Formularz i podgląd zostają.
    if (!isOnlineNow()) {
      setError('Brak połączenia z Internetem. Zlecenie nie zostało zapisane — dane i zdjęcia zostają w formularzu.');
      triggerHaptic('warning');
      return;
    }

    setLoading(true);
    try {
      const depositAmount = toNum(depositInput);
      const common = {
        customerId: selectedCustomerId,
        status: STATUS.ACCEPTED,
        photos: [],
        createdAt: acceptedDate ? new Date(acceptedDate).toISOString() : undefined,
        estimateAccepted: null,
        documentType,
        customerNip: customerNip.trim(),
        termsAccepted: termsAccepted ? termsAcceptance() : null,
        ...(intakeSignature ? { signatures: { intake: stampSignature(intakeSignature, currentUser?.name) } } : {}),
      };
      const items = devices.map((d, n) => {
        const price = toNum(d.price);
        const costData = isAdmin && showBreakdown
          ? { partsCost: toNum(d.partsCost), serviceCost: price - toNum(d.partsCost) }
          : { partsCost: 0, serviceCost: price };
        return {
          ...common,
          brand: d.brand,
          model: d.model.trim(),
          imei: d.imei.trim(),
          description: d.description.trim(),
          screenLock: d.screenLock.trim(),
          ...costData,
          // Zadatek za całe zlecenie zapisujemy przy pierwszym urządzeniu (raport Kasy liczy go raz)
          deposit: n === 0 ? depositAmount : 0,
        };
      });

      // Krok 1: zlecenia bez zdjęć – id jest częścią ścieżki w Storage (repairs/{id}/...)
      const created = await useStore.getState().addRepairGroup(items);

      // Krok 2: zdjęcia każdego urządzenia do jego zlecenia
      await Promise.all(created.map(async (repair, n) => {
        const d = devices[n];
        const files = [...d.photoFiles, ...d.cameraPhotos.map((p) => p.file)].slice(0, 5);
        if (files.length === 0) return;
        const uploadedUrls = await Promise.all(files.map((file) => uploadRepairPhotoWeb(repair.id, file)));
        await useStore.getState().updateRepair(repair.id, { repairPhotos: uploadedUrls });
      }));

      const newRepair = created[0];
      triggerHaptic('success');
      navigate(`/zlecenia/${newRepair.id}`);
    } catch (err) {
      setLoading(false);
      setError(failMessage('Nie udało się dodać zlecenia', err));
      triggerHaptic('error');
    }
  };

  return (
    <div className="nr-page">
      <button className="nr-back" onClick={() => navigate('/')}>← Wszystkie zlecenia</button>
      <h1 className="nr-title">Nowe zlecenie</h1>

      <form className="nr-form" onSubmit={handleSubmit}>
        {/* KLIENT */}
        <section className="nr-card">
          <h2 className="nr-section-title">Klient</h2>
          {!showNewCustomerForm ? (
            <>
              {selectedCustomer ? (
                <div className="nr-customer-picked">
                  <div>
                    <div className="nr-customer-picked-name">{selectedCustomer.name}</div>
                    <div className="nr-customer-picked-phone">{selectedCustomer.phone || 'Brak numeru'}</div>
                  </div>
                  <button
                    type="button"
                    className="nr-link-btn"
                    onClick={() => { setSelectedCustomerId(''); setCustomerSearch(''); }}
                  >
                    Zmień
                  </button>
                </div>
              ) : (
                <div className="nr-customer-search-wrap">
                  <input
                    className="nr-input"
                    placeholder="Szukaj: imię lub telefon…"
                    value={customerSearch}
                    onChange={(e) => { setCustomerSearch(e.target.value); setShowCustomerResults(true); }}
                    onFocus={() => setShowCustomerResults(true)}
                    onBlur={() => setTimeout(() => setShowCustomerResults(false), 150)}
                  />
                  {showCustomerResults && customerSearch.trim() && (
                    <div className="nr-customer-results">
                      {matchingCustomers.length === 0 ? (
                        <div className="nr-customer-result-empty">Brak wyników — dodaj jako nowego klienta poniżej</div>
                      ) : (
                        matchingCustomers.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            className="nr-customer-result-row"
                            onClick={() => { setSelectedCustomerId(c.id); setCustomerSearch(''); setShowCustomerResults(false); }}
                          >
                            <span className="nr-customer-result-name">{c.name}</span>
                            <span className="nr-customer-result-phone">{c.phone || '—'}</span>
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </div>
              )}
              <button type="button" className="nr-link-btn" onClick={() => setShowNewCustomerForm(true)}>
                + Dodaj nowego klienta
              </button>
            </>
          ) : (
            <div className="nr-new-customer">
              <input className="nr-input" placeholder="Imię i nazwisko *" value={newCustomerName} onChange={(e) => setNewCustomerName(e.target.value)} />
              <input className="nr-input" placeholder="Telefon" value={newCustomerPhone} onChange={(e) => setNewCustomerPhone(e.target.value)} />
              <input className="nr-input" placeholder="Email (opcjonalnie)" value={newCustomerEmail} onChange={(e) => setNewCustomerEmail(e.target.value)} />
              <div className="nr-new-customer-actions">
                <button type="button" className="nr-btn-ghost" onClick={() => setShowNewCustomerForm(false)}>Anuluj</button>
                <button type="button" className="nr-btn-primary-sm" onClick={handleAddWalkInCustomer}>Zapisz klienta</button>
              </div>
            </div>
          )}
        </section>

        {/* URZĄDZENIA */}
        {devices.map((d, n) => (
          <section className="nr-card" key={d.key}>
            <div className="nr-device-head">
              <h2 className="nr-section-title">{devices.length > 1 ? `Urządzenie ${n + 1}` : 'Urządzenie'}</h2>
              {devices.length > 1 && (
                <button type="button" className="nr-link-btn nr-device-remove" onClick={() => removeDevice(d.key)}>Usuń urządzenie</button>
              )}
            </div>
            <div className="nr-row">
              <label className="nr-field">
                <span className="nr-label">Marka *</span>
                <select className="nr-select" value={d.brand} onChange={(e) => updateDevice(d.key, { brand: e.target.value })}>
                  <option value="">— Wybierz —</option>
                  {brands.map((b) => <option key={b.value} value={b.value}>{b.label}</option>)}
                </select>
              </label>
              <label className="nr-field">
                <span className="nr-label">Model *</span>
                <input className="nr-input" value={d.model} onChange={(e) => updateDevice(d.key, { model: e.target.value })} placeholder="np. Galaxy S24" />
              </label>
            </div>
            <label className="nr-field">
              <span className="nr-label">IMEI (opcjonalnie)</span>
              <div className="scan-row">
                <input className="nr-input" value={d.imei} onChange={(e) => updateDevice(d.key, { imei: e.target.value })} placeholder="15 cyfr" maxLength={15} />
                <ScanImeiButton onImei={(v) => updateDevice(d.key, { imei: v })} />
              </div>
            </label>
            <label className="nr-field">
              <span className="nr-label">Opis usterki *</span>
              <textarea className="nr-textarea" rows={3} value={d.description} onChange={(e) => updateDevice(d.key, { description: e.target.value })} placeholder="Co się dzieje z urządzeniem?" />
            </label>
            <div className="nr-row">
              <label className="nr-field">
                <span className="nr-label">Blokada ekranu (opcjonalnie)</span>
                <input className="nr-input" value={d.screenLock} onChange={(e) => updateDevice(d.key, { screenLock: e.target.value })} placeholder="PIN / wzór" />
              </label>
              <label className="nr-field">
                <span className="nr-label">Cena naprawy (zł, opcjonalnie)</span>
                <input className="nr-input" inputMode="decimal" value={d.price} onChange={(e) => updateDevice(d.key, { price: e.target.value })} placeholder="0.00" />
              </label>
            </div>
            {isAdmin && showBreakdown && (
              <div className="nr-row">
                <label className="nr-field">
                  <span className="nr-label">Koszt części (zł)</span>
                  <input className="nr-input" inputMode="decimal" value={d.partsCost} onChange={(e) => updateDevice(d.key, { partsCost: e.target.value })} placeholder="0.00" />
                </label>
                <div className="nr-computed-service">
                  Usługa (wyliczona): <strong>{(toNum(d.price) - toNum(d.partsCost)).toFixed(2)} zł</strong>
                  {toNum(d.price) - toNum(d.partsCost) < 0 && ' — cena jest mniejsza niż koszt części!'}
                </div>
              </div>
            )}
            <label className="nr-field">
              <span className="nr-label">Zdjęcia urządzenia (opcjonalnie, max 5)</span>
              <input
                className="nr-input"
                type="file"
                accept="image/*"
                multiple
                onChange={(e) => updateDevice(d.key, { photoFiles: Array.from(e.target.files).slice(0, 5 - d.cameraPhotos.length) })}
              />
              <CameraButton
                className="nr-camera-btn"
                disabled={photoCount(d) >= 5}
                label={photoCount(d) >= 5 ? 'Limit 5 zdjęć' : '📷 Zrób zdjęcie'}
                onPhoto={(file) => handleCameraPhoto(d.key, file)}
              />
              {photoCount(d) > 0 && (
                <div className="nr-photo-preview">
                  {d.photoFiles.map((f, i) => (
                    <img key={i} src={URL.createObjectURL(f)} alt={`Zdjęcie ${i + 1}`} className="nr-photo-thumb" />
                  ))}
                  {d.cameraPhotos.map((p, i) => (
                    <div key={p.url} className="nr-photo-thumb-wrap">
                      <img src={p.url} alt={`Zdjęcie z aparatu ${i + 1}`} className="nr-photo-thumb" />
                      <button type="button" className="nr-photo-remove" onClick={(e) => { e.preventDefault(); removeCameraPhoto(d.key, i); }} aria-label="Usuń zdjęcie">✕</button>
                    </div>
                  ))}
                </div>
              )}
            </label>
          </section>
        ))}

        <button type="button" className="nr-add-device" onClick={addDevice}>+ Dodaj kolejne urządzenie tego klienta</button>

        <section className="nr-card">
          <label className="nr-field">
            <span className="nr-label">Data przyjęcia</span>
            <input type="date" className="nr-input" value={acceptedDate} onChange={(e) => setAcceptedDate(e.target.value)} />
          </label>
        </section>

        {/* DOKUMENT */}
        <section className="nr-card">
          <h2 className="nr-section-title">Dokument sprzedaży</h2>
          <div className="nr-doc-toggle">
            {documentTypeList.map((dt) => (
              <button
                key={dt}
                type="button"
                className={`nr-doc-option ${documentType === dt ? 'nr-doc-option-active' : ''}`}
                onClick={() => setDocumentType(dt)}
              >
                {dt}
              </button>
            ))}
          </div>
          {documentType === DOCUMENT_TYPE.INVOICE && (
            <label className="nr-field">
              <span className="nr-label">NIP klienta *</span>
              <input className="nr-input" value={customerNip} onChange={(e) => setCustomerNip(e.target.value)} placeholder="000-000-00-00" />
            </label>
          )}
        </section>

        {/* KOSZTORYS */}
        <section className="nr-card">
          <h2 className="nr-section-title">Wstępny kosztorys</h2>
          {devices.length > 1 && (
            <div className="nr-total">Razem za {devices.length} urządzenia: <strong>{totalPrice.toFixed(2)} zł</strong></div>
          )}
          <label className="nr-field">
            <span className="nr-label">Zadatek wpłacony (zł, opcjonalnie{devices.length > 1 ? ', za całe zlecenie' : ''})</span>
            <input
              className="nr-input"
              value={depositInput}
              onChange={(e) => setDepositInput(e.target.value)}
              placeholder="np. 50.00 — na poczet zamówienia części"
            />
          </label>
          {isAdmin && (
            <button type="button" className="nr-link-btn" onClick={() => setShowBreakdown(!showBreakdown)}>
              {showBreakdown ? '▲ Zwiń rozbicie wewnętrzne' : '🔍 Rozbij na części/usługę (tylko admin)'}
            </button>
          )}
        </section>

        {/* PODPIS KLIENTA */}
        <section className="nr-card">
          <h2 className="nr-section-title">Regulamin i podpis klienta</h2>
          <TermsCheckbox checked={termsAccepted} onChange={setTermsAccepted} disabled={loading} />
          <SignatureField
            value={intakeSignature}
            onChange={setIntakeSignature}
            label="Podpis klienta – przyjęcie"
            hint="Klient potwierdza przekazanie urządzenia, opis usterki i wstępny kosztorys. Podpis trafi na potwierdzenie przyjęcia (PDF / wydruk). Bez zaznaczenia regulaminu tutaj klient zaznacza je ręcznie na wydruku."
            disabled={loading}
          />
        </section>

        {error && <div className="nr-error">{error}</div>}

        <button className="nr-submit" type="submit" disabled={loading}>
          {loading
            ? (devices.some((d) => photoCount(d) > 0) ? 'Wgrywam zdjęcia…' : 'Zapisuję…')
            : devices.length > 1 ? `Dodaj zlecenie (${devices.length} urządzenia)` : 'Dodaj zlecenie'}
        </button>
      </form>
    </div>
  );
}
