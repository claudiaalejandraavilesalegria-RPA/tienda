// =====================================================================
//  Base de datos local (IndexedDB). Todo se guarda aquí primero.
//  Campo _pend = 1 significa "todavía no subido a Supabase".
// =====================================================================
(function () {
  const NOMBRE = "tienda";
  const VERSION = 2;
  let conexion = null;

  function abrir() {
    if (conexion) return Promise.resolve(conexion);
    return new Promise((ok, mal) => {
      const req = indexedDB.open(NOMBRE, VERSION);
      req.onupgradeneeded = (ev) => {
        const db = req.result;
        if (ev.oldVersion < 1) crearV1(db);
        if (ev.oldVersion < 2) {
          // v2: ajustes compartidos entre dispositivos (márgenes, etc.)
          const ajustes = db.createObjectStore("ajustes", { keyPath: "id" });
          ajustes.createIndex("_pend", "_pend");
        }
      };
      req.onsuccess = () => { conexion = req.result; ok(conexion); };
      req.onerror = () => mal(req.error);
    });
  }

  function crearV1(db) {
        const productos = db.createObjectStore("productos", { keyPath: "id" });
        productos.createIndex("_pend", "_pend");
        const ops = db.createObjectStore("operaciones", { keyPath: "id" });
        ops.createIndex("_pend", "_pend");
        ops.createIndex("fecha", "fecha");
        const lineas = db.createObjectStore("lineas", { keyPath: "id" });
        lineas.createIndex("_pend", "_pend");
        lineas.createIndex("operacion_id", "operacion_id");
        db.createObjectStore("audios", { keyPath: "id" });
        db.createObjectStore("meta", { keyPath: "clave" });
  }

  function promesa(req) {
    return new Promise((ok, mal) => {
      req.onsuccess = () => ok(req.result);
      req.onerror = () => mal(req.error);
    });
  }

  async function todos(tabla) {
    const db = await abrir();
    return promesa(db.transaction(tabla).objectStore(tabla).getAll());
  }

  async function uno(tabla, id) {
    const db = await abrir();
    return promesa(db.transaction(tabla).objectStore(tabla).get(id));
  }

  async function pendientes(tabla) {
    const db = await abrir();
    return promesa(db.transaction(tabla).objectStore(tabla).index("_pend").getAll(1));
  }

  // Guarda varios registros de varias tablas en UNA transacción:
  // o se guarda todo (venta + sus líneas) o no se guarda nada.
  async function guardar(cambios) {
    const db = await abrir();
    const tablas = Object.keys(cambios);
    return new Promise((ok, mal) => {
      const tx = db.transaction(tablas, "readwrite");
      for (const t of tablas) {
        const store = tx.objectStore(t);
        for (const fila of cambios[t]) store.put(fila);
      }
      tx.oncomplete = () => ok();
      tx.onerror = () => mal(tx.error);
      tx.onabort = () => mal(tx.error);
    });
  }

  async function borrar(tabla, id) {
    const db = await abrir();
    const tx = db.transaction(tabla, "readwrite");
    tx.objectStore(tabla).delete(id);
    return new Promise((ok, mal) => { tx.oncomplete = ok; tx.onerror = () => mal(tx.error); });
  }

  async function leerMeta(clave, porDefecto = null) {
    const fila = await uno("meta", clave);
    return fila ? fila.valor : porDefecto;
  }

  async function escribirMeta(clave, valor) {
    return guardar({ meta: [{ clave, valor }] });
  }

  function nuevoId() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
    const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }

  window.DB = { abrir, todos, uno, pendientes, guardar, borrar, leerMeta, escribirMeta, nuevoId };
})();
