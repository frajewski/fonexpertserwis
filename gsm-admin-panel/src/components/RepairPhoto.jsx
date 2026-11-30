// Zdjęcie zlecenia pobierane przez SDK z autoryzacją pracownika (photoAccess.js)
import { useEffect, useState } from 'react';
import { loadPhotoBlobUrl } from '../firebase/photoAccess';

export default function RepairPhoto({ source, alt, className }) {
  const [src, setSrc] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    setSrc(null);
    setFailed(false);
    loadPhotoBlobUrl(source)
      .then((u) => { if (alive) setSrc(u); })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [source]);
  if (failed) return <span className="bk-muted">Nie udało się wczytać zdjęcia</span>;
  if (!src) return <span className="bk-muted">Ładowanie…</span>;
  return <img src={src} alt={alt} className={className} onClick={() => window.open(src, '_blank')} />;
}
