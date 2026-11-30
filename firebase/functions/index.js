const admin = require("firebase-admin");
const { onCall, HttpsError } = require("firebase-functions/v2/https");

if (!admin.apps.length) {
  admin.initializeApp();
}

const db = admin.firestore();
const FieldValue = admin.firestore.FieldValue;

/**
 * Pomocnicze
 */
function normalizePhone(phone = "") {
  return String(phone).replace(/\D/g, "");
}

function phoneMatches(inputPhone, storedPhone) {
  const input = normalizePhone(inputPhone);
  const stored = normalizePhone(storedPhone);

  if (!input || !stored) return false;

  return input === stored || input.endsWith(stored) || stored.endsWith(input);
}

function getUserPhone(userData = {}) {
  return (
    userData.phone ||
    userData.phoneNumber ||
    userData.customerPhone ||
    userData.tel ||
    userData.mobile ||
    ""
  );
}

function getRepairPhone(repairData = {}) {
  return (
    repairData.phone ||
    repairData.phoneNumber ||
    repairData.customerPhone ||
    repairData.clientPhone ||
    repairData.tel ||
    repairData.mobile ||
    ""
  );
}

// Aktualna wersja Regulaminu serwisu (data „Obowiązuje od”).
// Trzymaj w zgodzie z: gsm-admin-panel/src/constants/shopInfo.js (TERMS.version)
// oraz gsmw/src/data/regulamin.js (REGULAMIN_VERSION).
const TERMS_VERSION = "26.10.2026";

function repairToPublicData(doc) {
  const data = doc.data() || {};

  return {
    id: doc.id,
    displayNumber: data.displayNumber || "",
    // Kilka urządzeń w jednym zleceniu: 25/2026 → pozycje 25/2026-1, -2…
    groupNumber: data.groupNumber || "",
    itemIndex: Number(data.itemIndex || 0),
    itemCount: Number(data.itemCount || 0),
    brand: data.brand || "",
    model: data.model || "",
    description: data.description || "",
    status: data.status || "Przyjęte",
    createdAt:
      data.createdAt ||
      data.createdAtServer?.toDate?.()?.toISOString?.() ||
      null,
    // Klient widzi tylko cenę łączną. Rozbicie na koszt części i usługę (marżę) to
    // dane wewnętrzne serwisu i nie opuszczają funkcji. partsCost/serviceCost
    // zostają w odpowiedzi tylko dla starszych wersji portalu w pamięci
    // przeglądarek (suma bez zmian: części 0, usługa = cena łączna).
    totalCost: Number(data.partsCost || 0) + Number(data.serviceCost || 0),
    partsCost: 0,
    serviceCost: Number(data.partsCost || 0) + Number(data.serviceCost || 0),
    estimateAccepted: data.estimateAccepted ?? null,
    // Akceptacja regulaminu serwisu (online z linku SMS albo w punkcie)
    termsAccepted: data.termsAccepted && data.termsAccepted.at
      ? { version: String(data.termsAccepted.version || ""), at: String(data.termsAccepted.at) }
      : null,
    termsVersion: TERMS_VERSION,
    warrantyMonths: Number(data.warrantyMonths || 0),
    warrantyEndDate: data.warrantyEndDate || null,
    // Historia etapów dla klienta: tylko data i status (bez autora zmiany i notatek wewnętrznych)
    history: Array.isArray(data.history)
      ? data.history
          .filter((h) => h && h.date && h.status)
          .map((h) => ({ date: String(h.date), status: String(h.status) }))
          .slice(-30)
      : [],
    // Proponowany termin wizyty/naprawy – tylko to, co klient ma zobaczyć
    proposedSlot: data.proposedSlot && data.proposedSlot.at
      ? {
          at: data.proposedSlot.at,
          status: data.proposedSlot.status || "pending",
          respondedAt: data.proposedSlot.respondedAt || null,
          counterAt: data.proposedSlot.counterAt || null,
        }
      : null,
  };
}

async function assertPhoneMatchesRepair(repair, inputPhone) {
  const directPhone = getRepairPhone(repair);

  if (directPhone && phoneMatches(inputPhone, directPhone)) {
    return true;
  }

  if (!repair.customerId) {
    return false;
  }

  const userDoc = await db.collection("users").doc(repair.customerId).get();

  if (!userDoc.exists) {
    return false;
  }

  const user = userDoc.data() || {};
  const userPhone = getUserPhone(user);

  return phoneMatches(inputPhone, userPhone);
}


// Format tokenu śledzenia (nowe: hex-hex 16+16, stare: base36-base36). Zły format
// odrzucamy bez zapytania do bazy. Musi się zgadzać z TRACKING_TOKEN_RE
// w packages/shared-core/src/utils/trackingToken.js.
const TRACKING_TOKEN_RE = /^[a-z0-9]{4,16}-[a-z0-9]{4,16}$/;
const cleanTrackingToken = (token) => {
  const clean = String(token || "").trim();
  if (!TRACKING_TOKEN_RE.test(clean)) {
    throw new HttpsError("not-found", "Nie znaleziono zlecenia.");
  }
  return clean;
};

/**
 * Znajduje zlecenie do decyzji o kosztorysie: albo po tokenie z linku
 * śledzenia (klient klika w link z SMS-a), albo po repairId + telefonie
 * (klient wyszukał zlecenie ręcznie).
 */
async function resolveRepairForDecision({ repairId, phone, token, checkEstimate = true }) {
  if (token) {
    const cleanToken = cleanTrackingToken(token);
    const snap = await db
      .collection("repairs")
      .where("trackingToken", "==", cleanToken)
      .limit(1)
      .get();

    if (snap.empty) {
      throw new HttpsError("not-found", "Nie znaleziono zlecenia.");
    }

    const doc = snap.docs[0];

    if (repairId && doc.id !== repairId) {
      throw new HttpsError("permission-denied", "Token nie pasuje do zlecenia.");
    }

    const data = doc.data() || {};

    if (checkEstimate && data.estimateAccepted !== null && data.estimateAccepted !== undefined) {
      throw new HttpsError("failed-precondition", "Decyzja o kosztorysie została już zapisana.");
    }

    if (data.status === "Anulowane" || data.status === "Odwołane" || data.status === "Odebrane") {
      throw new HttpsError("failed-precondition", "To zlecenie jest już zamknięte.");
    }

    return doc.ref;
  }

  if (!repairId || !phone) {
    throw new HttpsError("invalid-argument", "Brakuje ID zlecenia albo telefonu.");
  }

  const ref = db.collection("repairs").doc(repairId);
  const doc = await ref.get();

  if (!doc.exists) {
    throw new HttpsError("not-found", "Nie znaleziono zlecenia.");
  }

  const matches = await assertPhoneMatchesRepair(doc.data() || {}, phone);

  if (!matches) {
    throw new HttpsError("permission-denied", "Numer telefonu nie pasuje do zlecenia.");
  }

  return ref;
}

/**
 * Funkcja używana przez panel webowy:
 * wyszukiwanie jednego zlecenia po numerze zlecenia i telefonie.
 */
exports.lookupRepair = onCall(
  {
    region: "us-central1",
  },
  async (request) => {
    try {
      const { displayNumber, phone } = request.data || {};

      if (!request.auth) {
        throw new HttpsError("unauthenticated", "Brak sesji użytkownika.");
      }

      if (!displayNumber || !phone) {
        throw new HttpsError(
          "invalid-argument",
          "Brakuje numeru zlecenia albo telefonu."
        );
      }

      const cleanDisplayNumber = String(displayNumber).trim();

      let repairsSnap = await db
        .collection("repairs")
        .where("displayNumber", "==", cleanDisplayNumber)
        .limit(10)
        .get();

      // Klient wpisał numer zlecenia z kilkoma urządzeniami („25/2026”) –
      // pokazujemy pierwszą pozycję, pozostałe są na stronie statusu
      if (repairsSnap.empty) {
        repairsSnap = await db
          .collection("repairs")
          .where("groupNumber", "==", cleanDisplayNumber)
          .limit(20)
          .get();
      }

      if (repairsSnap.empty) {
        throw new HttpsError("not-found", "Nie znaleziono zlecenia.");
      }

      for (const repairDoc of repairsSnap.docs) {
        const repair = repairDoc.data() || {};
        const matches = await assertPhoneMatchesRepair(repair, phone);

        if (matches) {
          return repairToPublicData(repairDoc);
        }
      }

      throw new HttpsError(
        "permission-denied",
        "Numer telefonu nie pasuje do zlecenia."
      );
    } catch (err) {
      console.error("lookupRepair error:", err);

      if (err instanceof HttpsError) {
        throw err;
      }

      throw new HttpsError("internal", err.message || "Błąd serwera.");
    }
  }
);

/**
 * Funkcja używana przez panel webowy:
 * pobiera wszystkie zlecenia klienta po numerze telefonu.
 */
exports.lookupRepairsByPhone = onCall(
  {
    region: "us-central1",
  },
  async (request) => {
    try {
      const { phone } = request.data || {};

      if (!request.auth) {
        throw new HttpsError("unauthenticated", "Brak sesji użytkownika.");
      }

      if (!phone) {
        throw new HttpsError("invalid-argument", "Brakuje numeru telefonu.");
      }

      const matchedUserIds = [];

      const usersSnap = await db.collection("users").limit(1000).get();

      usersSnap.forEach((userDoc) => {
        const user = userDoc.data() || {};
        const storedPhone = getUserPhone(user);

        if (phoneMatches(phone, storedPhone)) {
          matchedUserIds.push(userDoc.id);
        }
      });

      const repairs = [];

      if (matchedUserIds.length > 0) {
        for (const userId of matchedUserIds) {
          const repairsSnap = await db
            .collection("repairs")
            .where("customerId", "==", userId)
            .get();

          repairsSnap.forEach((repairDoc) => {
            repairs.push(repairToPublicData(repairDoc));
          });
        }
      }

      /**
       * Dodatkowy fallback:
       * gdyby kiedyś telefon był zapisany bezpośrednio w repairs jako customerPhone.
       */
      const allRepairsSnap = await db.collection("repairs").limit(1000).get();

      allRepairsSnap.forEach((repairDoc) => {
        const repair = repairDoc.data() || {};
        const repairPhone = getRepairPhone(repair);

        if (repairPhone && phoneMatches(phone, repairPhone)) {
          const alreadyAdded = repairs.some((r) => r.id === repairDoc.id);
          if (!alreadyAdded) {
            repairs.push(repairToPublicData(repairDoc));
          }
        }
      });

      repairs.sort((a, b) => {
        return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
      });

      return { repairs };
    } catch (err) {
      console.error("lookupRepairsByPhone error:", err);

      if (err instanceof HttpsError) {
        throw err;
      }

      throw new HttpsError("internal", err.message || "Błąd serwera.");
    }
  }
);

/**
 * Akceptacja kosztorysu z panelu webowego.
 */
/**
 * Klient odpowiada na proponowany termin (link śledzenia albo nr zlecenia + telefon).
 * data: { repairId?, phone?, token?, accept: boolean, note?: string }
 */
exports.respondToSlotWeb = onCall(
  { region: "us-central1" },
  async (request) => {
    try {
      const { repairId, phone, token, accept, note, counterAt } = request.data || {};
      if (!request.auth) {
        throw new HttpsError("unauthenticated", "Brak sesji użytkownika.");
      }
      // Termin zaproponowany przez klienta: przyszłość, najwyżej 90 dni
      let counter = null;
      if (!accept && counterAt) {
        const t = new Date(String(counterAt)).getTime();
        if (Number.isNaN(t) || t < Date.now() - 5 * 60 * 1000 || t > Date.now() + 90 * 24 * 60 * 60 * 1000) {
          throw new HttpsError("invalid-argument", "Wybierz termin z najbliższych 90 dni.");
        }
        counter = new Date(t).toISOString();
      }
      if (typeof accept !== "boolean") {
        throw new HttpsError("invalid-argument", "Brak odpowiedzi na termin.");
      }

      const repairRef = await resolveRepairForDecision({ repairId, phone, token, checkEstimate: false });
      const snap = await repairRef.get();
      const slot = (snap.data() || {}).proposedSlot;
      if (!slot || !slot.at) {
        throw new HttpsError("failed-precondition", "Brak proponowanego terminu.");
      }
      if (slot.status && slot.status !== "pending") {
        throw new HttpsError("failed-precondition", "Odpowiedź na ten termin została już zapisana.");
      }

      const now = new Date().toISOString();
      await repairRef.update({
        "proposedSlot.status": accept ? "accepted" : "declined",
        "proposedSlot.respondedAt": now,
        "proposedSlot.customerNote": String(note || "").trim().slice(0, 300),
        "proposedSlot.counterAt": counter,
        history: FieldValue.arrayUnion({
          date: now,
          status: accept ? "Klient potwierdził proponowany termin" : "Klient prosi o inny termin",
        }),
      });
      return { ok: true, status: accept ? "accepted" : "declined" };
    } catch (err) {
      console.error("respondToSlotWeb error:", err);
      if (err instanceof HttpsError) throw err;
      throw new HttpsError("internal", err.message || "Błąd serwera.");
    }
  }
);

exports.acceptEstimateWeb = onCall(
  {
    region: "us-central1",
  },
  async (request) => {
    try {
      const { repairId, phone, token } = request.data || {};

      if (!request.auth) {
        throw new HttpsError("unauthenticated", "Brak sesji użytkownika.");
      }

      const repairRef = await resolveRepairForDecision({ repairId, phone, token });

      await repairRef.update({
        estimateAccepted: true,
        history: FieldValue.arrayUnion({
          date: new Date().toISOString(),
          status: "Kosztorys zaakceptowany przez klienta",
        }),
      });

      return { ok: true };
    } catch (err) {
      console.error("acceptEstimateWeb error:", err);

      if (err instanceof HttpsError) {
        throw err;
      }

      throw new HttpsError("internal", err.message || "Błąd serwera.");
    }
  }
);

/**
 * Odrzucenie kosztorysu z panelu webowego.
 */
/**
 * Akceptacja Regulaminu serwisu przez klienta na stronie statusu
 * (link z SMS-a z tokenem albo nr zlecenia + telefon).
 * data: { repairId?, phone?, token?, version }
 * Zapisuje { version, at, via } w repair.termsAccepted + wpis w historii.
 */
exports.acceptTermsWeb = onCall(
  { region: "us-central1" },
  async (request) => {
    try {
      const { repairId, phone, token, version } = request.data || {};
      if (!request.auth) {
        throw new HttpsError("unauthenticated", "Brak sesji użytkownika.");
      }
      if (String(version || "") !== TERMS_VERSION) {
        throw new HttpsError("failed-precondition", "Regulamin został zaktualizowany. Odśwież stronę i przeczytaj aktualną wersję.");
      }

      const repairRef = await resolveRepairForDecision({ repairId, phone, token, checkEstimate: false });
      const snap = await repairRef.get();
      const current = (snap.data() || {}).termsAccepted;
      if (current && current.at && current.version === TERMS_VERSION) {
        return { ok: true, termsAccepted: { version: current.version, at: current.at }, already: true };
      }

      const now = new Date().toISOString();
      const termsAccepted = {
        version: TERMS_VERSION,
        at: now,
        via: token ? "online-link" : "online-numer-telefon",
      };
      const groupId = (snap.data() || {}).groupId;
      const refs = [repairRef];
      if (groupId) {
        // Regulamin akceptuje klient za całe zlecenie z kilkoma urządzeniami
        const siblings = await db.collection("repairs").where("groupId", "==", groupId).limit(20).get();
        siblings.docs.forEach((d) => { if (d.id !== repairRef.id && !(d.data() || {}).termsAccepted) refs.push(d.ref); });
      }
      const batch = db.batch();
      refs.forEach((r) => batch.update(r, {
        termsAccepted,
        history: FieldValue.arrayUnion({ date: now, status: "Klient zaakceptował regulamin online" }),
      }));
      await batch.commit();
      return { ok: true, termsAccepted: { version: TERMS_VERSION, at: now } };
    } catch (err) {
      console.error("acceptTermsWeb error:", err);
      if (err instanceof HttpsError) throw err;
      throw new HttpsError("internal", err.message || "Błąd serwera.");
    }
  }
);

exports.rejectEstimateWeb = onCall(
  {
    region: "us-central1",
  },
  async (request) => {
    try {
      const { repairId, phone, token } = request.data || {};

      if (!request.auth) {
        throw new HttpsError("unauthenticated", "Brak sesji użytkownika.");
      }

      const repairRef = await resolveRepairForDecision({ repairId, phone, token });

      await repairRef.update({
        estimateAccepted: false,
        status: "Anulowane",
        history: FieldValue.arrayUnion({
          date: new Date().toISOString(),
          status: "Kosztorys odrzucony przez klienta",
        }),
      });

      return { ok: true };
    } catch (err) {
      console.error("rejectEstimateWeb error:", err);

      if (err instanceof HttpsError) {
        throw err;
      }

      throw new HttpsError("internal", err.message || "Błąd serwera.");
    }
  }
);

// ------------------------------------------------------------
//  Wycena rezerwacji – klient potwierdza ją na stronie /wycena/:token
//  (link z SMS-a). Panel ustawia status „Wycena wysłana” i quoteToken;
//  po akceptacji funkcja nadaje numer rezerwacji (R001/2026) i ustawia
//  „Zaakceptowany” – dalej zadatek i zlecenie jak dotąd.
//  Statusy muszą się zgadzać z shared-core/constants/bookingStatuses.js.
// ------------------------------------------------------------
const BOOKING_QUOTED = "Wycena wysłana";
const BOOKING_ACCEPTED = "Zaakceptowany";
const BOOKING_REJECTED = "Odrzucony";
const QUOTE_VALID_HOURS = 48; // ważność wyceny – po tym czasie rezerwacja jest anulowana

// Anulowanie po terminie + SMS do klienta: expireBookingQuotes w reviewSms.js
// Termin ważności: quoteExpiresAt zapisany przez panel, a dla starszych wycen quotedAt + 48 h
const quoteExpiresAt = (b) => b.quoteExpiresAt
  || (b.quotedAt ? new Date(new Date(b.quotedAt).getTime() + QUOTE_VALID_HOURS * 3600e3).toISOString() : null);
const isQuoteExpired = (b) => b.status === BOOKING_QUOTED && !!quoteExpiresAt(b) && new Date(quoteExpiresAt(b)).getTime() <= Date.now();

async function findBookingByQuoteToken(token) {
  const clean = String(token || "").trim();
  if (!/^[a-f0-9]{24,64}$/.test(clean)) {
    throw new HttpsError("not-found", "Nieprawidłowy link do wyceny.");
  }
  const snap = await db.collection("bookingRequests").where("quoteToken", "==", clean).limit(1).get();
  if (snap.empty) throw new HttpsError("not-found", "Nie znaleziono wyceny. Sprawdź link z SMS-a.");
  return snap.docs[0];
}

// BIAŁA LISTA pól widocznych dla klienta (bez notatek wewnętrznych i zdjęć)
function bookingQuoteToPublic(doc) {
  const b = doc.data() || {};
  // Wygasła, a harmonogram jeszcze jej nie anulował – klient i tak widzi „wygasła”
  const expired = isQuoteExpired(b) || !!b.quoteExpired;
  return {
    status: isQuoteExpired(b) ? BOOKING_REJECTED : (b.status || ""),
    quoteExpired: expired,
    quoteExpiresAt: quoteExpiresAt(b),
    brand: b.brand || "",
    model: b.model || "",
    deviceType: b.deviceType || "",
    issues: Array.isArray(b.issues) ? b.issues : [],
    needsDiagnosis: !!b.needsDiagnosis,
    description: String(b.description || "").slice(0, 500),
    customerFirstName: String(b.customerName || "").trim().split(/\s+/)[0] || "",
    preferredDate: b.preferredDate || "",
    price: Number(b.estimatedPrice || 0),
    note: b.adminNote || "",
    depositRequired: !!b.depositRequired,
    depositAmount: Number(b.depositAmount || 0),
    depositPaid: !!b.depositPaidAt,
    bookingNumber: b.bookingNumber || "",
    quotedAt: b.quotedAt || null,
    clientRespondedAt: b.clientRespondedAt || null,
    declinedByClient: !!b.declinedByClient,
    termsVersion: TERMS_VERSION,
  };
}

exports.getBookingQuoteWeb = onCall({ region: "us-central1" }, async (request) => {
  try {
    if (!request.auth) throw new HttpsError("unauthenticated", "Brak sesji użytkownika.");
    const doc = await findBookingByQuoteToken((request.data || {}).token);
    return { quote: bookingQuoteToPublic(doc) };
  } catch (err) {
    console.error("getBookingQuoteWeb error:", err);
    if (err instanceof HttpsError) throw err;
    throw new HttpsError("internal", err.message || "Błąd serwera.");
  }
});

exports.respondBookingQuoteWeb = onCall({ region: "us-central1" }, async (request) => {
  try {
    if (!request.auth) throw new HttpsError("unauthenticated", "Brak sesji użytkownika.");
    const { token, accept, termsVersion } = request.data || {};
    if (typeof accept !== "boolean") throw new HttpsError("invalid-argument", "Brak odpowiedzi.");
    if (accept && String(termsVersion || "") !== TERMS_VERSION) {
      throw new HttpsError("failed-precondition", "Regulamin został zaktualizowany. Odśwież stronę i przeczytaj aktualną wersję.");
    }
    const found = await findBookingByQuoteToken(token);
    const ref = found.ref;
    const year = new Date().getFullYear();
    const counterRef = db.collection("counters").doc(`bookings-${year}`);

    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const b = snap.data() || {};
      if (b.status !== BOOKING_QUOTED) {
        throw new HttpsError("failed-precondition", b.quoteExpired
          ? "Wycena wygasła. Zadzwoń do nas, a przygotujemy nową."
          : "Odpowiedź na tę wycenę została już zapisana.");
      }
      const now = new Date().toISOString();
      if (isQuoteExpired(b)) {
        tx.update(ref, { status: BOOKING_REJECTED, quoteExpired: true, expiredAt: now });
        return;
      }
      if (!accept) {
        tx.update(ref, { status: BOOKING_REJECTED, declinedByClient: true, clientRespondedAt: now });
        return;
      }
      let number = b.bookingNumber || "";
      if (!number) {
        const c = await tx.get(counterRef);
        const next = (c.exists ? c.data().last || 0 : 0) + 1;
        tx.set(counterRef, { last: next }, { merge: true });
        number = `R${String(next).padStart(3, "0")}/${year}`;
      }
      tx.update(ref, {
        status: BOOKING_ACCEPTED,
        bookingNumber: number,
        clientRespondedAt: now,
        acceptedAt: now,
        acceptedVia: "online",
        termsAccepted: { version: TERMS_VERSION, at: now, via: "online-wycena" },
      });
    });

    const fresh = await ref.get();
    if (fresh.data().quoteExpired && accept) {
      throw new HttpsError("failed-precondition", "Wycena wygasła (była ważna 48 godzin). Zadzwoń do nas, a przygotujemy nową.");
    }
    return { quote: bookingQuoteToPublic(fresh) };
  } catch (err) {
    console.error("respondBookingQuoteWeb error:", err);
    if (err instanceof HttpsError) throw err;
    throw new HttpsError("internal", err.message || "Błąd serwera.");
  }
});

/**
 * Formularz "Umów naprawę" z panelu webowego.
 * Zapisuje zgłoszenie do kolekcji bookingRequests.
 */
exports.createBookingRequestWeb = onCall(
  {
    region: "us-central1",
  },
  async (request) => {
    try {
      const data = request.data || {};

      if (!request.auth) {
        throw new HttpsError("unauthenticated", "Brak sesji użytkownika.");
      }

      const name = String(data.name || "").trim();
      const phone = normalizePhone(data.phone || "");
      const company = String(data.company || "").trim();
      const brand = String(data.brand || "").trim();
      const model = String(data.model || "").trim();
      const description = String(data.description || "").trim();
      const preferredDate = String(data.preferredDate || "").trim().slice(0, 20);
      if (preferredDate) {
        // Data YYYY-MM-DD nie może być wcześniejsza niż dziś (czas polski)
        const todayPl = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Warsaw" }).format(new Date());
        if (!/^\d{4}-\d{2}-\d{2}$/.test(preferredDate) || preferredDate < todayPl) {
          throw new HttpsError("invalid-argument", "Preferowany termin nie może być wcześniejszy niż dzisiaj.");
        }
      }
      const ALLOWED_ISSUES = [
        "Zbity ekran / wyświetlacz", "Bateria", "Gniazdo ładowania", "Aparat", "Głośnik / mikrofon",
        "Zalanie", "Nie włącza się", "Tylna szybka / obudowa", "Oprogramowanie / blokada", "Inne",
      ];
      const issues = Array.isArray(data.issues)
        ? [...new Set(data.issues.filter((i) => ALLOWED_ISSUES.includes(i)))]
        : [];
      const needsDiagnosis = data.needsDiagnosis === true && issues.length === 0;
      // Zdjęcia: tylko ścieżki z folderu tej sesji (bookingUploads/<uid>/…), maks. 5
      const photoPaths = Array.isArray(data.photoPaths)
        ? data.photoPaths
            .filter((p) => typeof p === "string" && p.startsWith(`bookingUploads/${request.auth?.uid}/`) && !p.includes("..") && p.length < 200)
            .slice(0, 5)
        : [];
      const deviceType = ["Smartfon", "Tablet", "Laptop", "Inne"].includes(data.deviceType) ? data.deviceType : "";

      if (!name || !phone || !brand) {
        throw new HttpsError(
          "invalid-argument",
          "Wypełnij imię i nazwisko, telefon i markę urządzenia."
        );
      }
      if (data.acceptTerms !== true) {
        throw new HttpsError("invalid-argument", "Zaakceptuj zasady rezerwacji i zadatku.");
      }
      // Wersja regulaminu, którą klient widział w formularzu. Brak pola = starsza
      // wersja portalu (zgłoszenie bez wersji); inna niż aktualna = strona sprzed zmiany.
      const termsVersion = String(data.termsVersion || "");
      if (termsVersion && termsVersion !== TERMS_VERSION) {
        throw new HttpsError("failed-precondition", "Regulamin został zaktualizowany. Odśwież stronę i zaakceptuj aktualną wersję.");
      }
      if (!description && issues.length === 0 && !needsDiagnosis) {
        throw new HttpsError(
          "invalid-argument",
          "Zaznacz, co jest uszkodzone, albo wybierz, że potrzebna jest diagnoza."
        );
      }

      const docRef = await db.collection("bookingRequests").add({
        customerId: null, // brak konta — zgłoszenie "papierowe", admin przypisze klienta później
        customerName: name,
        customerPhone: phone,
        company,
        brand,
        model,
        description: description.slice(0, 2000),
        deviceType,
        photoPaths,
        issues,
        needsDiagnosis,
        termsAcceptedAt: new Date().toISOString(),
        ...(termsVersion ? { termsAccepted: { version: termsVersion, at: new Date().toISOString(), via: "online-rezerwacja" } } : {}),
        preferredDate,
        status: "Oczekuje", // BOOKING_STATUS.PENDING – musi się zgadzać z constants/bookingStatuses.js,
        // inaczej panel admina (BookingsPage.jsx) nie rozpoznaje statusu i nie pokazuje
        // przycisków akcji (akceptuj/odrzuć), więc zgłoszenie wygląda jakby "nie dało się otworzyć"
        source: "web",
        createdAt: new Date().toISOString(),
        createdAtServer: FieldValue.serverTimestamp(),
        authUid: request.auth.uid,
      });

      return {
        ok: true,
        id: docRef.id,
      };
    } catch (err) {
      console.error("createBookingRequestWeb error:", err);

      if (err instanceof HttpsError) {
        throw err;
      }

      throw new HttpsError("internal", err.message || "Błąd serwera.");
    }
  }
);


/**
 * Zapytanie o wycenę urządzenia do skupu (zakładka „Skup i sprzedaż” w panelu klienta).
 * Zapis tylko przez funkcję; czyta i obsługuje wyłącznie admin.
 */
exports.createBuybackRequestWeb = onCall(
  { region: "us-central1" },
  async (request) => {
    try {
      if (!request.auth) throw new HttpsError("unauthenticated", "Brak sesji użytkownika.");
      const data = request.data || {};
      const str = (v, max) => String(v || "").trim().slice(0, max);

      const name = str(data.name, 120);
      const phone = normalizePhone(data.phone || "");
      const deviceType = ["Smartfon", "Tablet", "Laptop", "Smartwatch", "Inne"].includes(data.deviceType) ? data.deviceType : "";
      const brand = str(data.brand, 60);
      const model = str(data.model, 80);
      const storage = str(data.storage, 30);
      const CONDITIONS = ["Jak nowy", "Bardzo dobry", "Dobry", "Widoczne ślady użytkowania", "Uszkodzony"];
      const condition = CONDITIONS.includes(data.condition) ? data.condition : "";
      const batteryHealth = Number.isFinite(Number(data.batteryHealth)) && Number(data.batteryHealth) > 0
        ? Math.min(100, Math.round(Number(data.batteryHealth))) : null;
      const ACCESSORIES = ["Pudełko", "Ładowarka / kabel", "Dowód zakupu", "Etui / szkło"];
      const accessories = Array.isArray(data.accessories)
        ? [...new Set(data.accessories.filter((a) => ACCESSORIES.includes(a)))] : [];
      const description = str(data.description, 2000);
      const photoPaths = Array.isArray(data.photoPaths)
        ? data.photoPaths
            .filter((p) => typeof p === "string" && p.startsWith(`bookingUploads/${request.auth.uid}/`) && !p.includes("..") && p.length < 200)
            .slice(0, 5)
        : [];

      if (!name || !phone || !brand || !model) {
        throw new HttpsError("invalid-argument", "Podaj markę, model, imię i numer telefonu.");
      }
      if (!condition) throw new HttpsError("invalid-argument", "Wybierz stan urządzenia.");
      if (data.acceptPrivacy !== true) throw new HttpsError("invalid-argument", "Zaakceptuj informację o przetwarzaniu danych.");

      // Prosta ochrona przed spamem: maks. 5 zapytań na sesję na dobę
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const recent = await db.collection("buybackRequests")
        .where("authUid", "==", request.auth.uid).where("createdAt", ">=", since).limit(5).get();
      if (recent.size >= 5) throw new HttpsError("resource-exhausted", "Wysłano już kilka zapytań — zadzwoń do nas, chętnie pomożemy.");

      const now = new Date().toISOString();
      const ref = await db.collection("buybackRequests").add({
        customerName: name,
        customerPhone: phone,
        deviceType, brand, model, storage, condition, batteryHealth, accessories, description, photoPaths,
        status: "Nowe",
        offerPrice: null,
        adminNote: "",
        privacyAcceptedAt: now,
        source: "web",
        createdAt: now,
        createdAtServer: FieldValue.serverTimestamp(),
        authUid: request.auth.uid,
      });
      return { ok: true, id: ref.id };
    } catch (err) {
      console.error("createBuybackRequestWeb error:", err);
      if (err instanceof HttpsError) throw err;
      throw new HttpsError("internal", err.message || "Błąd serwera.");
    }
  }
);


/**
 * Funkcja używana przez panel webowy:
 * wyszukiwanie zlecenia po bezpiecznym tokenie z linku śledzenia.
 * Przykład linku: <adres panelu klienta>/?token=abc123
 */
exports.lookupRepairByToken = onCall(
  {
    region: "us-central1",
  },
  async (request) => {
    try {
      const { token } = request.data || {};

      if (!token) {
        throw new HttpsError("invalid-argument", "Brakuje tokenu śledzenia.");
      }

      const cleanToken = cleanTrackingToken(token);

      const repairsSnap = await db
        .collection("repairs")
        .where("trackingToken", "==", cleanToken)
        .limit(1)
        .get();

      if (repairsSnap.empty) {
        throw new HttpsError("not-found", "Nie znaleziono zlecenia.");
      }

      const found = repairsSnap.docs[0];
      const result = repairToPublicData(found);
      const groupId = (found.data() || {}).groupId;
      if (groupId) {
        // Pozostałe urządzenia z tego samego zlecenia – z ich tokenami, żeby
        // klient mógł je otworzyć (to ten sam klient, ten sam link z SMS-a)
        const siblings = await db.collection("repairs").where("groupId", "==", groupId).limit(20).get();
        result.group = siblings.docs
          .filter((d) => d.id !== found.id)
          .map((d) => ({ ...repairToPublicData(d), trackingToken: (d.data() || {}).trackingToken || "" }))
          .sort((a, b) => a.itemIndex - b.itemIndex);
      }
      return result;
    } catch (err) {
      console.error("lookupRepairByToken error:", err);

      if (err instanceof HttpsError) {
        throw err;
      }

      throw new HttpsError("internal", err.message || "Błąd serwera.");
    }
  }
);

/**
 * Funkcje ról — zostawione, bo masz je już wdrożone w Firebase.
 * Dzięki temu po podmianie pliku nie znikną z projektu.
 */

exports.decideInitialRole = onCall(
  {
    region: "us-central1",
  },
  async (request) => {
    try {
      if (!request.auth) {
        throw new HttpsError("unauthenticated", "Brak sesji użytkownika.");
      }

      const uid = request.auth.uid;
      const email = request.auth.token.email || "";
      const userRef = db.collection("users").doc(uid);
      const userDoc = await userRef.get();

      if (userDoc.exists) {
        const existing = userDoc.data() || {};
        return {
          role: existing.role || "customer",
          alreadyExists: true,
        };
      }

      const usersSnap = await db.collection("users").limit(1).get();
      const role = usersSnap.empty ? "admin" : "customer";

      await userRef.set(
        {
          email,
          role,
          createdAt: new Date().toISOString(),
          createdAtServer: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

      await admin.auth().setCustomUserClaims(uid, { role });

      return {
        role,
        alreadyExists: false,
      };
    } catch (err) {
      console.error("decideInitialRole error:", err);

      if (err instanceof HttpsError) {
        throw err;
      }

      throw new HttpsError("internal", err.message || "Błąd serwera.");
    }
  }
);

exports.syncOwnRoleClaim = onCall(
  {
    region: "us-central1",
  },
  async (request) => {
    try {
      if (!request.auth) {
        throw new HttpsError("unauthenticated", "Brak sesji użytkownika.");
      }

      const uid = request.auth.uid;
      const userDoc = await db.collection("users").doc(uid).get();

      if (!userDoc.exists) {
        throw new HttpsError("not-found", "Nie znaleziono profilu użytkownika.");
      }

      const user = userDoc.data() || {};
      const role = user.role || "customer";

      await admin.auth().setCustomUserClaims(uid, { role });

      return { role };
    } catch (err) {
      console.error("syncOwnRoleClaim error:", err);

      if (err instanceof HttpsError) {
        throw err;
      }

      throw new HttpsError("internal", err.message || "Błąd serwera.");
    }
  }
);

exports.setUserRoleClaim = onCall(
  {
    region: "us-central1",
  },
  async (request) => {
    try {
      if (!request.auth) {
        throw new HttpsError("unauthenticated", "Brak sesji użytkownika.");
      }

      const callerUid = request.auth.uid;
      const callerDoc = await db.collection("users").doc(callerUid).get();
      const caller = callerDoc.data() || {};

      if (caller.role !== "admin") {
        throw new HttpsError("permission-denied", "Tylko admin może zmieniać role.");
      }

      // Klient (useStore.js) wysyła { targetUid, newRole } – patrz
      // packages/shared-core/src/useStore.js, updateUserRole(). Wcześniej
      // ta funkcja czytała { uid, role }, przez co ZAWSZE dostawała undefined
      // i odrzucała każdą próbę zmiany roli.
      const { targetUid, newRole } = request.data || {};
      const uid = targetUid;
      const role = newRole;

      if (!uid || !role) {
        throw new HttpsError("invalid-argument", "Brakuje UID albo roli.");
      }

      // "worker" – realna rola używana w całej apce (constants/roles.js,
      // firestore.rules isStaff()). "technician" nigdzie się nie używa –
      // było literówką, przez którą nadanie roli Pracownik zawsze failowało.
      const allowedRoles = ["admin", "worker", "customer"];

      if (!allowedRoles.includes(role)) {
        throw new HttpsError("invalid-argument", "Nieprawidłowa rola.");
      }

      await db.collection("users").doc(uid).set({ role }, { merge: true });
      await admin.auth().setCustomUserClaims(uid, { role });

      return { ok: true, uid, role };
    } catch (err) {
      console.error("setUserRoleClaim error:", err);

      if (err instanceof HttpsError) {
        throw err;
      }

      throw new HttpsError("internal", err.message || "Błąd serwera.");
    }
  }
);
Object.assign(exports, require("./b2b"));
Object.assign(exports, require("./shopOffer"));
Object.assign(exports, require("./push"));
Object.assign(exports, require("./reviewSms"));
Object.assign(exports, require("./backup"));
