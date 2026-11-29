// =====================================================================
//  Sincronización con Supabase (sin librerías: fetch directo a la API).
//  1. Sube lo pendiente (_pend = 1).
//  2. Baja lo que otros dispositivos subieron.
//  3. Envía los audios grabados a la función de Gemini.
// =====================================================================
(function () {
  const C = window.CONFIG;
  const TABLAS = ["productos", "operaciones", "lineas", "ajustes"]; // en este orden por las claves foráneas
  const CAMPOS = {
    productos: ["id", "nombre", "emoji", "unidad", "precio_venta", "categoria", "sinonimos", "stock_minimo", "activo", "oferta", "es_material", "falta", "receta", "updated_at"],
    operaciones: ["id", "tipo", "fecha", "total", "pago", "nota", "origen", "dispositivo", "anulada", "gasto_id", "gasto_mes", "updated_at"],
    lineas: ["id", "operacion_id", "producto_id", "cantidad", "precio_unitario", "subtotal", "oferta_id", "updated_at"],
    ajustes: ["id", "valor", "updated_at"],
  };
  let corriendo = false;

  function configurado() {
    return C.SUPABASE_URL && !C.SUPABASE_URL.includes("TU-PROYECTO") && !C.SUPABASE_ANON_KEY.includes("PEGA");
  }

  // ---------- Sesión ----------
  async function iniciarSesion(email, clave) {
    const r = await fetch(`${C.SUPABASE_URL}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: { apikey: C.SUPABASE_ANON_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: clave }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error_description || d.msg || "No se pudo iniciar sesión");
    await guardarSesion(d);
    return d.user;
  }

  async function guardarSesion(d) {
    await DB.escribirMeta("sesion", {
      access_token: d.access_token,
      refresh_token: d.refresh_token,
      expira: Date.now() + (d.expires_in - 60) * 1000,
      email: d.user && d.user.email,
    });
  }

  async function token() {
    const s = await DB.leerMeta("sesion");
    if (!s) throw new Error("sin_sesion");
    if (Date.now() < s.expira) return s.access_token;
    const r = await fetch(`${C.SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
      method: "POST",
      headers: { apikey: C.SUPABASE_ANON_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: s.refresh_token }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error("sesion_vencida");
    d.user = d.user || { email: s.email };
    await guardarSesion(d);
    return d.access_token;
  }

  async function cerrarSesion() {
    await DB.escribirMeta("sesion", null);
  }

  async function api(ruta, opciones = {}) {
    const t = await token();
    const r = await fetch(`${C.SUPABASE_URL}${ruta}`, {
      ...opciones,
      headers: {
        apikey: C.SUPABASE_ANON_KEY,
        Authorization: `Bearer ${t}`,
        "Content-Type": "application/json",
        ...(opciones.headers || {}),
      },
    });
    if (!r.ok) {
      const texto = await r.text();
      const e = new Error(`Error ${r.status}: ${texto.slice(0, 300)}`);
      e.status = r.status;
      throw e;
    }
    const texto = await r.text(); // con return=minimal Supabase responde 201 sin cuerpo
    return texto ? JSON.parse(texto) : null;
  }

  function limpiar(tabla, fila) {
    const o = {};
    for (const c of CAMPOS[tabla]) if (fila[c] !== undefined) o[c] = fila[c];
    return o;
  }

  // ---------- Subir ----------
  async function subir() {
    let subidos = 0;
    for (const tabla of TABLAS) {
      const filas = await DB.pendientes(tabla);
      for (let i = 0; i < filas.length; i += 200) {
        const lote = filas.slice(i, i + 200);
        await api(`/rest/v1/${tabla}?on_conflict=id`, {
          method: "POST",
          headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
          body: JSON.stringify(lote.map((f) => limpiar(tabla, f))),
        });
        // Marcar como subidos (solo si no cambiaron mientras tanto)
        const actuales = await Promise.all(lote.map((f) => DB.uno(tabla, f.id)));
        const marcar = actuales
          .filter((a, k) => a && a.updated_at === lote[k].updated_at)
          .map((a) => ({ ...a, _pend: 0 }));
        if (marcar.length) await DB.guardar({ [tabla]: marcar });
        subidos += lote.length;
      }
    }
    return subidos;
  }

  // ---------- Bajar ----------
  async function bajar() {
    let bajados = 0;
    for (const tabla of TABLAS) {
      const clave = `ultimo_${tabla}`;
      let desde = await DB.leerMeta(clave, "1970-01-01T00:00:00Z");
      for (;;) {
        const filas = await api(
          `/rest/v1/${tabla}?select=*&recibido_at=gte.${encodeURIComponent(desde)}&order=recibido_at.asc&limit=1000`
        );
        if (!filas.length) break;
        const guardar = [];
        for (const f of filas) {
          const local = await DB.uno(tabla, f.id);
          // Si aquí hay un cambio sin subir y es más nuevo, se queda el local.
          if (local && local._pend === 1 && local.updated_at > f.updated_at) continue;
          guardar.push({ ...f, _pend: 0 });
        }
        if (guardar.length) await DB.guardar({ [tabla]: guardar });
        bajados += guardar.length;
        const ultimo = filas[filas.length - 1].recibido_at;
        await DB.escribirMeta(clave, ultimo);
        if (filas.length < 1000 || ultimo === desde) break;
        desde = ultimo;
      }
    }
    return bajados;
  }

  // ---------- Audios -> Gemini ----------
  async function procesarAudios(catalogo) {
    const audios = (await DB.todos("audios")).filter((a) => a.estado === "grabado");
    let listos = 0;
    // Si la IA dijo "ocupada / límite alcanzado", esperar un rato antes de volver a intentar
    // (cada intento gasta cuota gratuita).
    const pausa = await DB.leerMeta("pausa_ia", 0);
    if (audios.length && Date.now() < pausa) return 0;
    for (const a of audios) {
      try {
        const audio = await Grabadora.aBase64(a.blob);
        const t = await token();
        const r = await fetch(`${C.SUPABASE_URL}/functions/v1/procesar-compra`, {
          method: "POST",
          headers: {
            apikey: C.SUPABASE_ANON_KEY,
            Authorization: `Bearer ${C.SUPABASE_ANON_KEY}`, // pasa el control automático de Supabase
            "x-user-token": t,                               // la función comprueba la sesión real
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ audio, mime: "audio/wav", catalogo }),
        });
        const d = await r.json().catch(() => ({}));
        if (r.status === 429) {
          await DB.escribirMeta("pausa_ia", Date.now() + 20 * 60 * 1000); // reintentar en 20 min
          await DB.guardar({ audios: [{ ...a, error: "La IA está ocupada o se alcanzó el límite gratuito de hoy. Se reintentará sola en unos 20 minutos. Mientras tanto puedes anotar la compra a mano." }] });
          break; // no insistir con los demás ahora
        }
        if (!r.ok || !d.ok) throw new Error(d.mensaje || d.error || `Error ${r.status}`);
        await DB.guardar({ audios: [{ ...a, estado: "borrador", borrador: d.borrador, error: null }] });
        listos++;
      } catch (e) {
        await DB.guardar({ audios: [{ ...a, error: String(e.message || e) }] });
      }
    }
    return listos;
  }

  async function sincronizar(catalogoFn) {
    if (corriendo) return { omitido: true };
    if (!configurado()) return { error: "La app no tiene configurado Supabase (config.js)." };
    if (!navigator.onLine) return { error: "Sin conexión" };
    corriendo = true;
    try {
      const subidos = await subir();
      const bajados = await bajar();
      const audios = await procesarAudios(catalogoFn ? catalogoFn() : []);
      await DB.escribirMeta("ultima_sync", new Date().toISOString());
      return { subidos, bajados, audios };
    } catch (e) {
      const m = String(e.message || e);
      if (m === "sin_sesion" || m === "sesion_vencida") return { error: "Inicia sesión en Ajustes para sincronizar." };
      return { error: m };
    } finally {
      corriendo = false;
    }
  }

  window.Sync = { configurado, iniciarSesion, cerrarSesion, sincronizar, ocupado: () => corriendo };
})();
