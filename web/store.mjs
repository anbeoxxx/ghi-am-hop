export const mock = new URLSearchParams(location.search).get("mock") === "1";
const db = new Promise((resolve, reject) => {
  const req = indexedDB.open(mock ? "hop-demo" : "hop", 1);
  req.onupgradeneeded = () => {
    for (const key of ["sessions", "audio", "tokens", "pcm"])
      req.result.createObjectStore(key);
  };
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});
export async function io(table, method, ...args) {
  const database = await db;
  return new Promise((resolve, reject) => {
    const tx = database.transaction(
      table,
      method.startsWith("get") ? "readonly" : "readwrite",
    );
    const req = tx.objectStore(table)[method](...args);
    tx.oncomplete = () => resolve(req.result);
    tx.onabort = () => reject(tx.error);
  });
}
export const range = (id) => IDBKeyRange.bound([id, 0], [id, Infinity]);
export const save = (s) => io("sessions", "put", { ...s }, s.id);
export const chunks = (table, id) => io(table, "getAll", range(id));
export async function audio(s) {
  return new Blob(await chunks("audio", s.id), {
    type: s.ext === "m4a" ? "audio/mp4" : "audio/" + s.ext,
  });
}
export async function removeAudio(s) {
  if (!s.confirmed || !s.audio) return;
  await io("audio", "delete", range(s.id));
  s.removed = true;
  await save(s);
}

export async function deleteLocal(id) {
  const database = await db;
  return new Promise((resolve, reject) => {
    const parts = ["audio", "tokens", "pcm"];
    const tx = database.transaction(["sessions", ...parts], "readwrite");
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
    tx.objectStore("sessions").delete(id);
    for (const name of parts) tx.objectStore(name).delete(range(id));
  });
}
