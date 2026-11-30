// ============================================================
//  photoAccess.js – odczyt zdjęć zleceń z Cloud Storage z autoryzacją
//
//  Zdjęcia zleceń (repairs/, trade/) czyta tylko personel (storage.rules).
//  Adres URL z tokenem pobrania omija reguły, dlatego panel nie używa go
//  do wyświetlania: pobiera plik przez SDK (getBlob) z tokenem logowania
//  zalogowanego pracownika i pokazuje go jako lokalny adres blob:.
//  Obsługuje oba zapisy w repairPhotos: starą (pełny adres URL) i nową
//  (ścieżka w Storage, np. repairs/{id}/plik.jpg).
// ============================================================

import { ref, getBlob } from 'firebase/storage';
import { storage } from './firebaseConfig';

// Zapisana wartość (adres https://firebasestorage... albo ścieżka) → referencja
// bez tokenu. ref() sam wyciąga ścieżkę z adresu, token jest pomijany.
export const photoRef = (urlOrPath) => ref(storage, urlOrPath);

// Ścieżka w Storage (np. repairs/abc/1.jpg) – do porównań i usuwania.
export const photoPath = (urlOrPath) => photoRef(urlOrPath).fullPath;

const cache = new Map(); // ścieżka → Promise<blob: URL>

export const loadPhotoBlobUrl = (urlOrPath) => {
  const path = photoPath(urlOrPath);
  if (!cache.has(path)) {
    const p = getBlob(ref(storage, path)).then((blob) => URL.createObjectURL(blob));
    p.catch(() => cache.delete(path)); // błąd nie zostaje w pamięci podręcznej
    cache.set(path, p);
  }
  return cache.get(path);
};

export const forgetPhoto = (urlOrPath) => {
  const path = photoPath(urlOrPath);
  const p = cache.get(path);
  cache.delete(path);
  if (p) p.then((u) => URL.revokeObjectURL(u)).catch(() => {});
};
