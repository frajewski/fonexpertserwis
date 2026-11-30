const admin = require("firebase-admin");
const BUCKET = "gsmserviceapp-ff8f6.firebasestorage.app";
const args = process.argv.slice(2);
const apply = args.includes("--apply");
const files = [], prefixes = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--file") files.push(args[++i]);
  if (args[i] === "--prefix") prefixes.push(args[++i]);
}
if (!files.length && !prefixes.length) { console.error("Podaj --file lub --prefix"); process.exit(1); }
admin.initializeApp({ storageBucket: BUCKET });
const bucket = admin.storage().bucket();
(async () => {
  let list = files.map((f) => bucket.file(f));
  for (const p of prefixes) { const [fs] = await bucket.getFiles({ prefix: p }); list = list.concat(fs); }
  let withToken = 0, revoked = 0;
  for (const f of list) {
    const [md] = await f.getMetadata();
    const has = !!(md.metadata && md.metadata.firebaseStorageDownloadTokens);
    if (!has) continue;
    withToken++;
    console.log((apply ? "UNIEWAŻNIAM " : "MA TOKEN     ") + f.name);
    if (apply) { await f.setMetadata({ metadata: { firebaseStorageDownloadTokens: null } }); revoked++; }
  }
  console.log(`Plików: ${list.length}, z tokenem: ${withToken}, unieważnionych: ${revoked}${apply ? "" : " (podgląd, bez zmian)"}`);
})().catch((e) => { console.error(e.message); process.exit(1); });
