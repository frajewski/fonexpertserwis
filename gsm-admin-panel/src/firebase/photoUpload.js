// ============================================================
//  photoUpload.js – upload zdjęć specyficzny dla przeglądarki
//
//  input type="file" (PWA) i natywny aparat (Capacitor, utils/nativeCamera.js)
//  dają obiekt File/Blob, który po kompresji trafia do Storage:
//  repairs/{repairId}/... (zlecenia) i trade/{phoneId}/... (skup).
//  Zdjęcia od klientów z panelu gsmw leżą osobno w bookingUploads/<uid>/.
// ============================================================

import { ref, uploadBytes, deleteObject } from 'firebase/storage';
import { storage } from './firebaseConfig';
import { isOnlineNow, PHOTO_OFFLINE_MESSAGE } from '../network/networkStatus';
import { devWarn } from '../utils/devLog';

// Kompresuje i skaluje zdjęcie w przeglądarce PRZED wgraniem do Storage,
// używając natywnego Canvas API (brak potrzeby dodatkowej biblioteki).
// Docelowo Full HD (1920 px szerokości), kompresja JPEG – stały rozmiar
// plików niezależnie od urządzenia, z którego wgrano zdjęcie.
const compressImageFile = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = (e) => {
    const img = new Image();
    img.onload = () => {
      const maxWidth = 1920;
      const scale = Math.min(1, maxWidth / img.width);
      const canvas = document.createElement('canvas');
      canvas.width = img.width * scale;
      canvas.height = img.height * scale;

      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('Kompresja zdjęcia nie powiodła się'))),
        'image/jpeg',
        0.7
      );
    };
    img.onerror = () => reject(new Error('Nie udało się odczytać pliku jako obrazu (nieobsługiwany format?)'));
    img.src = e.target.result;
  };
  reader.onerror = () => reject(new Error('Nie udało się odczytać pliku z dysku'));
  reader.readAsDataURL(file);
});

// Wspólna ścieżka uploadu dla KAŻDEGO źródła zdjęcia: pliku z <input
// type="file"> (przeglądarka/PWA) i zdjęcia z natywnego aparatu (Capacitor,
// zamieniane wcześniej na File w utils/nativeCamera.js). Kompresja → Storage
// → ścieżka w Storage; do Firestore trafia wyłącznie ścieżka (nie adres URL
// z tokenem pobrania, który omija reguły), nigdy sam obraz.
//
// Bez sieci upload w ogóle nie startuje (czytelny komunikat zamiast
// kilkuminutowego „Wgrywam…”). Kolejki offline celowo nie ma – w przyszłości
// można ją dodać właśnie tutaj, w jednym miejscu.
export const uploadImageToStorage = async (folderPath, file) => {
  if (!isOnlineNow()) throw new Error(PHOTO_OFFLINE_MESSAGE);
  const compressedBlob = await compressImageFile(file);
  const fileName = `${Date.now()}_${Math.random().toString(36).slice(2)}.jpg`;
  const storageRef = ref(storage, `${folderPath}/${fileName}`);
  try {
    await uploadBytes(storageRef, compressedBlob, { contentType: 'image/jpeg' });
    return storageRef.fullPath;
  } catch (err) {
    // Połączenie zerwane w trakcie wysyłania → zrozumiały komunikat zamiast kodu Firebase
    if (!isOnlineNow() || err?.code === 'storage/retry-limit-exceeded') {
      throw new Error(PHOTO_OFFLINE_MESSAGE);
    }
    throw err;
  }
};

export const uploadRepairPhotoWeb = (repairId, file) =>
  uploadImageToStorage(`repairs/${repairId}`, file);

export const uploadTradePhotoWeb = (phoneId, file) =>
  uploadImageToStorage(`trade/${phoneId}`, file);

// Przyjmuje stary adres URL albo nową ścieżkę – ref() obsługuje obie postaci.
export const deletePhotoByUrlWeb = async (url) => {
  try {
    const storageRef = ref(storage, url);
    await deleteObject(storageRef);
  } catch (error) {
    devWarn('Nie udało się usunąć zdjęcia ze Storage:', error);
  }
};
