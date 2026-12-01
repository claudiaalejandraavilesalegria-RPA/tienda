// =====================================================================
//  App de la tienda: pantallas y lógica.
//  Todo funciona sin internet; la sincronización ocurre sola cuando hay.
// =====================================================================
(function () {
  const C = window.CONFIG;
  const DIVISIBLES = ["kg", "litro", "libra"];
  const UNIDADES = ["unidad", "kg", "libra", "litro", "paquete", "docena", "bolsa", "caja", "bandeja"];
  const EMOJIS = ["🍌", "🍊", "🍎", "🍋", "🍇", "🍉", "🍍", "🥭", "🍓", "🥑", "🥔", "🧅", "🍅", "🥕", "🥬", "🌶️", "🧄", "🌽", "🥒", "🫑", "🥚", "🍞", "🍚", "🍬", "🧂", "☕", "🍝", "🛢️", "🥛", "🧀", "🧴", "🧻", "🧼", "🧽", "🪥", "🕯️", "🥤", "🍫", "🥗", "📦"];

  const S = {
    productos: [], operaciones: [], lineas: [], audios: [],
    stock: new Map(), vista: "vender", carrito: [], filtro: "", categoria: "Todas",
    periodo: "hoy", soloPocoStock: false, editor: null, sesion: null,
    estadoSync: { texto: "", tipo: "gris" }, dispositivo: "",
    margenes: null, gastos: null, verMateriales: false,
  };

  // Gastos: transporte por cada día con compras + gastos fijos mensuales (se comparten entre dispositivos).
  const GASTOS_INICIALES = {
    transporte: { activo: true, litros: 4, precio: 7 },
    fijos: [
      { id: "alquiler", nombre: "Alquiler", mensual: 0 },
      { id: "agua", nombre: "Agua", mensual: 0 },
      { id: "luz", nombre: "Luz", mensual: 0 },
    ],
  };
  const copia = (o) => JSON.parse(JSON.stringify(o));
  const esMat = (p) => !!(p && p.es_material);
  const esPropio = (p) => !!(p && p.receta && p.receta.ingredientes);

  // Margen (sobre el precio de venta) y merma por categoría, para sugerir precios. Se guarda en este dispositivo.
  const MARGENES_INICIALES = {
    Abarrotes: { margen: 15, merma: 0 },
    Frutas: { margen: 35, merma: 10 },
    Verduras: { margen: 35, merma: 10 },
    Hogar: { margen: 25, merma: 0 },
    Otros: { margen: 25, merma: 0 },
    Preparados: { margen: 40, merma: 0 },
  };

  // ---------------- Utilidades ----------------
  const $ = (s) => document.querySelector(s);
  const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmtDinero = new Intl.NumberFormat("es-BO", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const bs = (n) => `${C.MONEDA} ${fmtDinero.format(Number(n) || 0)}`;
  const cant = (n) => {
    const x = Math.round((Number(n) || 0) * 1000) / 1000;
    return String(x).replace(".", ",");
  };
  const num = (t) => {
    const x = parseFloat(String(t ?? "").trim().replace(",", "."));
    return Number.isFinite(x) ? x : 0;
  };
  const redondear = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;
  // En Bolivia no hay monedas de 1 ni 5 centavos: precios, subtotales y descuentos van en múltiplos de 0,10, siempre redondeados hacia arriba.
  const redondearBs = (n) => Math.ceil((Number(n) || 0) * 10 - 1e-9) / 10;
  const ahora = () => new Date().toISOString();
  const normal = (t) => String(t || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();
  const prod = (id) => S.productos.find((p) => p.id === id);
  const vivos = () => S.productos.filter((p) => !p.eliminado); // productos no eliminados (las listas usan esta)
  const esDivisible = (p) => p && DIVISIBLES.includes(p.unidad);
  const hora = (iso) => new Date(iso).toLocaleTimeString("es-BO", { hour: "2-digit", minute: "2-digit" });
  const fechaCorta = (iso) => new Date(iso).toLocaleDateString("es-BO", { day: "2-digit", month: "2-digit" });

  function toast(texto, tipo = "ok") {
    const t = document.createElement("div");
    t.className = `toast ${tipo}`;
    t.textContent = texto;
    $("#toasts").appendChild(t);
    setTimeout(() => t.remove(), 2800);
  }

  // ---------------- Datos ----------------
  async function recargar() {
    const [productos, operaciones, lineas, audios, ajustes] = await Promise.all([
      DB.todos("productos"), DB.todos("operaciones"), DB.todos("lineas"), DB.todos("audios"), DB.todos("ajustes"),
    ]);
    const filaMargenes = ajustes.find((a) => a.id === "margenes");
    // (si se está escribiendo un margen y aún no se guardó, no pisarlo)
    if (!temporizadorAjuste) S.margenes = filaMargenes && filaMargenes.valor ? filaMargenes.valor : JSON.parse(JSON.stringify(MARGENES_INICIALES));
    const filaGastos = ajustes.find((a) => a.id === "gastos");
    if (!temporizadorGastos) S.gastos = filaGastos && filaGastos.valor ? filaGastos.valor : copia(GASTOS_INICIALES);
    productos.sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
    operaciones.sort((a, b) => (a.fecha < b.fecha ? 1 : -1));
    audios.sort((a, b) => (a.fecha < b.fecha ? 1 : -1));
    Object.assign(S, { productos, operaciones, lineas, audios });
    calcularStock();
  }

  function calcularStock() {
    const ops = new Map(S.operaciones.map((o) => [o.id, o]));
    const stock = new Map();
    for (const l of S.lineas) {
      const o = ops.get(l.operacion_id);
      if (!o || o.anulada) continue;
      const signo = o.tipo === "venta" ? -1 : 1;
      stock.set(l.producto_id, (stock.get(l.producto_id) || 0) + signo * num(l.cantidad));
    }
    S.stock = stock;
  }

  const stockDe = (id) => redondear(S.stock.get(id) || 0, 3);

  // ---- Descuentos ----
  // p.oferta = { id, cantidad, tipo: "bs" | "pct", valor }. Lo que queda con descuento se calcula
  // restando las ventas (no anuladas) cuyas líneas llevan ese oferta_id, así funciona entre dispositivos.
  function precioOferta(p) {
    const o = p && p.oferta, precio = num(p && p.precio_venta);
    if (!o) return precio;
    if (o.tipo === "fijo") return redondearBs(num(o.valor)); // "precio anterior": precio fijo
    return redondearBs(Math.max(0, o.tipo === "pct" ? precio * (1 - num(o.valor) / 100) : precio - num(o.valor)));
  }
  function ofertaRestante(p) {
    const o = p && p.oferta;
    if (!o || !o.id) return 0;
    const ops = new Map(S.operaciones.map((x) => [x.id, x]));
    let vendido = 0;
    for (const l of S.lineas) {
      if (l.oferta_id !== o.id) continue;
      const op = ops.get(l.operacion_id);
      if (op && op.tipo === "venta" && !op.anulada) vendido += num(l.cantidad);
    }
    return Math.max(0, redondear(num(o.cantidad) - vendido, 3));
  }
  const ofertaActiva = (p) => ofertaRestante(p) > 0;
  const textoDescuento = (o) => (o.tipo === "pct" ? `-${cant(o.valor)}%` : o.tipo === "fijo" ? `a ${bs(o.valor)}` : `-${bs(o.valor)}`);
  const esPrecioAnterior = (p) => !!(p && p.oferta && p.oferta.motivo === "precio anterior");

  function ultimoCosto(productoId) {
    const ops = new Map(S.operaciones.map((o) => [o.id, o]));
    let mejor = null;
    for (const l of S.lineas) {
      if (l.producto_id !== productoId) continue;
      const o = ops.get(l.operacion_id);
      if (!o || o.anulada || !(o.tipo === "compra" || (o.tipo === "produccion" && num(l.cantidad) > 0))) continue;
      if (!mejor || o.fecha > mejor.fecha) mejor = { fecha: o.fecha, costo: num(l.precio_unitario) };
    }
    return mejor ? mejor.costo : null;
  }

  function margenDe(categoria) {
    const M = S.margenes || MARGENES_INICIALES;
    return M[categoria] || MARGENES_INICIALES[categoria] || M.Otros || MARGENES_INICIALES.Otros;
  }
  // precio = (costo ÷ (1 − merma)) ÷ (1 − margen), redondeado hacia arriba a 0,10 (o 0,50 si pasa de Bs 2).
  function precioSugerido(costo, categoria) {
    const { margen, merma } = margenDe(categoria || "Otros");
    const base = num(costo) / (1 - Math.min(num(merma), 90) / 100) / (1 - Math.min(num(margen), 90) / 100);
    if (!base) return 0;
    const paso = base >= 2 ? 0.5 : 0.1;
    return redondear(Math.ceil(redondear(base / paso, 6)) * paso, 2);
  }
  const margenReal = (precio, costo) => (num(precio) ? (num(precio) - num(costo)) / num(precio) : null);
  // Ganancia por unidad; si la categoría tiene merma, se descuenta (el costo real sube).
  function textoGanancia(precio, costo, categoria = null) {
    if (num(precio) < num(costo)) return `<span class="aviso">⚠️ pierdes ${bs(num(costo) - num(precio))} por unidad</span>`;
    const merma = categoria ? num(margenDe(categoria).merma) : 0;
    const real = num(costo) / (1 - Math.min(merma, 90) / 100);
    const m = margenReal(precio, real);
    if (m === null) return "";
    if (m < 0) return `<span class="aviso">⚠️ con la merma (${cant(merma)} %) casi no ganas</span>`;
    return `ganas ~${bs(num(precio) - real)} (${Math.round(m * 100)} %)${merma ? " contando merma" : ""}`;
  }

  async function guardarOperacion(tipo, items, extra = {}) {
    const id = DB.nuevoId();
    const t = ahora();
    const lineas = items.map((it) => ({
      id: DB.nuevoId(), operacion_id: id, producto_id: it.producto_id,
      cantidad: redondear(it.cantidad, 3), precio_unitario: redondear(it.precio_unitario, 4),
      subtotal: redondear(it.subtotal, 2), oferta_id: it.oferta_id || null, updated_at: t, _pend: 1,
    }));
    const total = extra.total !== undefined ? redondear(num(extra.total), 2) : redondear(lineas.reduce((s, l) => s + l.subtotal, 0), 2);
    const op = {
      id, tipo, fecha: t, total, pago: extra.pago ?? null, nota: extra.nota || null,
      gasto_id: extra.gasto_id || null, gasto_mes: extra.gasto_mes || null,
      origen: extra.origen || "manual", dispositivo: S.dispositivo, anulada: false, updated_at: t, _pend: 1,
    };
    await DB.guardar({ operaciones: [op], lineas });
    await recargar();
    programarSync();
    return op;
  }

  // Ajustes compartidos: se suben a Supabase y llegan a todos los dispositivos.
  async function guardarAjuste(id, valor) {
    await DB.guardar({ ajustes: [{ id, valor, updated_at: ahora(), _pend: 1 }] });
  }
  let temporizadorAjuste = null, temporizadorGastos = null;
  function guardarGastosLuego() {
    clearTimeout(temporizadorGastos);
    temporizadorGastos = setTimeout(async () => { temporizadorGastos = null; await guardarAjuste("gastos", S.gastos); programarSync(); }, 600);
  }
  function guardarMargenesLuego() {
    clearTimeout(temporizadorAjuste);
    temporizadorAjuste = setTimeout(async () => { temporizadorAjuste = null; await guardarAjuste("margenes", S.margenes); programarSync(); }, 600);
  }

  // Editar un movimiento: las líneas quitadas quedan en 0 (así se sincroniza el cambio).
  async function actualizarOperacion(op, items, extra = {}) {
    const t = ahora();
    const existentes = S.lineas.filter((l) => l.operacion_id === op.id);
    const usados = new Set();
    const lineas = items.map((it) => {
      const id = it.lineaId || DB.nuevoId();
      usados.add(id);
      const prev = existentes.find((l) => l.id === id) || {};
      return {
        ...prev, id, operacion_id: op.id, producto_id: it.producto_id,
        cantidad: redondear(num(it.cantidad), 3), precio_unitario: redondear(num(it.precio_unitario), 4),
        subtotal: redondear(num(it.subtotal), 2), oferta_id: it.oferta_id !== undefined ? it.oferta_id : (prev.oferta_id || null),
        updated_at: t, _pend: 1,
      };
    });
    const quitadas = existentes.filter((l) => !usados.has(l.id) && num(l.cantidad) !== 0)
      .map((l) => ({ ...l, cantidad: 0, subtotal: 0, updated_at: t, _pend: 1 }));
    const total = extra.total !== undefined ? redondear(num(extra.total), 2) : redondear(lineas.reduce((x, l) => x + l.subtotal, 0), 2);
    const nueva = { ...op, ...extra, total, updated_at: t, _pend: 1 };
    await DB.guardar({ operaciones: [nueva], lineas: [...lineas, ...quitadas] });
    await recargar();
    programarSync();
    return nueva;
  }

  async function guardarProducto(p) {
    const fila = { ...p, updated_at: ahora(), _pend: 1 };
    await DB.guardar({ productos: [fila] });
    return fila;
  }

  // ---------------- Sincronización ----------------
  let temporizadorSync = null;
  function programarSync() {
    clearTimeout(temporizadorSync);
    temporizadorSync = setTimeout(() => sincronizar(true), 3000);
  }

  async function contarPendientes() {
    const listas = await Promise.all(["productos", "operaciones", "lineas", "ajustes"].map((t) => DB.pendientes(t)));
    return listas.reduce((n, l) => n + l.length, 0);
  }

  async function actualizarIndicador() {
    const pend = await contarPendientes();
    const audios = S.audios.filter((a) => a.estado === "grabado").length;
    let texto, tipo;
    if (!navigator.onLine) { texto = pend ? `Sin internet · ${pend} por subir` : "Sin internet"; tipo = "gris"; }
    else if (Sync.ocupado()) { texto = "Sincronizando…"; tipo = "azul"; }
    else if (!S.sesion) { texto = "Sin sesión"; tipo = "amarillo"; }
    else if (pend || audios) { texto = `${pend + audios} pendientes`; tipo = "amarillo"; }
    else { texto = "Al día"; tipo = "verde"; }
    S.estadoSync = { texto, tipo };
    const el = $("#sync");
    if (el) { el.className = `sync ${tipo}`; el.textContent = texto; }
  }

  async function sincronizar(silencioso = false) {
    if (!S.sesion) { await actualizarIndicador(); return; }
    const pintar = setTimeout(actualizarIndicador, 0);
    const r = await Sync.sincronizar(() =>
      vivos().filter((p) => p.activo !== false).map((p) => ({ id: p.id, nombre: p.nombre, unidad: p.unidad, sinonimos: p.sinonimos || [] }))
    );
    clearTimeout(pintar);
    if (r.omitido) return;
    await recargar();
    if (r.error) {
      if (!silencioso) toast(r.error, "error");
    } else {
      if (!silencioso) toast("Sincronizado ✓");
      if (r.audios) toast(`${r.audios} compra(s) por audio lista(s) para revisar`, "info");
    }
    render();
  }

  // ---------------- Estructura ----------------
  function render() {
    document.querySelectorAll(".tabs button").forEach((b) => b.classList.toggle("activo", b.dataset.vista === S.vista));
    const vistas = { vender: vVender, compras: vCompras, productos: vProductos, caja: vCaja, ajustes: vAjustes };
    $("#vista").innerHTML = vistas[S.vista]();
    const badge = S.audios.filter((a) => a.estado === "borrador").length;
    const b = document.querySelector('.tabs [data-vista="compras"] .badge');
    if (b) { b.textContent = badge; b.hidden = !badge; }
    actualizarIndicador();
  }

  function abrirModal(html, clase = "") {
    $("#modal").innerHTML = `<div class="fondo" data-a="cerrar-fondo"></div><div class="caja-modal ${clase}">${html}</div>`;
    $("#modal").hidden = false;
    document.body.classList.add("con-modal");
  }
  function cerrarModal() {
    $("#modal").hidden = true;
    $("#modal").innerHTML = "";
    document.body.classList.remove("con-modal");
  }

  // ================= VENDER =================
  function categorias() {
    const set = new Set(vivos().filter((p) => p.activo !== false && !esMat(p)).map((p) => p.categoria || "Otros"));
    return ["Todas", ...[...set].sort()];
  }

  function vVender() {
    const f = normal(S.filtro);
    const lista = vivos().filter((p) =>
      p.activo !== false && !esMat(p) &&
      (S.categoria === "Todas" || (p.categoria || "Otros") === S.categoria) &&
      (!f || normal(p.nombre).includes(f) || (p.sinonimos || []).some((s) => normal(s).includes(f)))
    );
    const total = S.carrito.reduce((s, i) => s + i.subtotal, 0);

    return `
      <div class="buscador">
        <input type="search" placeholder="🔍 Buscar producto" value="${esc(S.filtro)}" data-in="filtro">
      </div>
      <div class="chips">${categorias().map((c) => `<button class="chip ${c === S.categoria ? "activo" : ""}" data-a="categoria" data-v="${esc(c)}">${esc(c)}</button>`).join("")}</div>
      ${!S.productos.length ? `<div class="vacio">Todavía no hay productos.<br><button class="btn" data-a="ir" data-v="productos">➕ Agregar productos</button></div>` : ""}
      <div class="grilla">
        ${lista.map((p) => {
          const st = stockDe(p.id);
          const poco = st <= num(p.stock_minimo);
          const of = ofertaActiva(p);
          return `<button class="tarjeta ${of ? "con-oferta" : ""}" data-a="agregar" data-id="${p.id}">
            ${of ? `<span class="cinta">🏷️ ${bs(precioOferta(p))}</span>` : ""}
            <span class="emoji">${esc(p.emoji || "📦")}</span>
            <span class="nombre">${esc(p.nombre)}</span>
            <span class="precio">${num(p.precio_venta) ? `${bs(p.precio_venta)}<small>/${esc(p.unidad)}</small>` : `<span class="aviso">⚠️ sin precio</span>`}</span>
            <span class="stock ${poco ? "bajo" : ""}">Hay ${cant(st)}</span>
          </button>`;
        }).join("")}
      </div>
      <div class="espacio-carrito"></div>
      <div class="carrito ${S.carrito.length ? "" : "vacio-c"}">
        ${S.carrito.length ? `
          <div class="items">
            ${S.carrito.map((it, k) => {
              const p = prod(it.producto_id);
              return `<div class="item">
                <span class="i-nombre">${esc(p?.emoji || "")} ${esc(p?.nombre || "?")}${it.oferta_id ? `<small class="tag-of">🏷️ desc.</small>` : ""}</span>
                <span class="i-controles">
                  <button class="mini" data-a="menos" data-k="${k}">−</button>
                  <button class="i-cant" data-a="editar-item" data-k="${k}">${cant(it.cantidad)} ${esc(p?.unidad === "unidad" ? "" : p?.unidad || "")}</button>
                  <button class="mini" data-a="mas" data-k="${k}">+</button>
                </span>
                <span class="i-sub">${bs(it.subtotal)}</span>
                <button class="quitar" data-a="quitar-item" data-k="${k}" aria-label="Quitar ${esc(p?.nombre || "")}">✕</button>
              </div>`;
            }).join("")}
          </div>
          <div class="pie-carrito">
            <button class="btn sec" data-a="vaciar">Borrar</button>
            <button class="btn grande" data-a="cobrar">Cobrar ${bs(total)}</button>
          </div>` : `<div class="pista">Toca un producto para venderlo</div>`}
      </div>`;
  }

  // ---- Aviso de venta sin stock ----
  // Permite vender igual (puede faltar registrar una compra), pero pide confirmación.
  let accionPendiente = null;
  function enCarrito(id) {
    return S.carrito.reduce((s, i) => (i.producto_id === id ? s + i.cantidad : s), 0);
  }
  function conStock(p, cantidadTotal, continuar) {
    const hay = stockDe(p.id);
    if (cantidadTotal <= hay + 1e-9) return continuar();
    accionPendiente = continuar;
    const u = p.unidad === "unidad" ? "" : ` ${p.unidad}`;
    abrirModal(`
      <h2>⚠️ No hay suficiente ${esc(p.nombre)}</h2>
      <p>Según la app hay <b>${cant(hay)}${esc(u)}</b> y quieres vender <b>${cant(cantidadTotal)}${esc(u)}</b>.</p>
      <p class="sub">Puede que falte registrar una compra o corregir el stock en Productos.</p>
      <div class="acciones">
        <button class="btn sec" data-a="cerrar">No vender</button>
        <button class="btn" data-a="vender-igual">Vender igual</button>
      </div>`);
  }

  function agregarAlCarrito(p, cantidad, conDescuento = false) {
    const ofertaId = conDescuento && p.oferta ? p.oferta.id : null;
    const precio = ofertaId ? precioOferta(p) : num(p.precio_venta);
    const existente = S.carrito.find((i) => i.producto_id === p.id && (i.oferta_id || null) === ofertaId);
    if (existente) {
      existente.cantidad = redondear(existente.cantidad + cantidad, 3);
      existente.subtotal = redondearBs(existente.cantidad * existente.precio_unitario);
    } else {
      S.carrito.push({ producto_id: p.id, oferta_id: ofertaId, cantidad, precio_unitario: precio, subtotal: redondearBs(cantidad * precio) });
    }
    render();
  }

  // Cuánto del descuento ya está en el carrito (sin contar la fila k, si se está editando).
  function descuentoEnCarrito(p, sinFila = null) {
    return S.carrito.reduce((s, i, k) => (k !== sinFila && i.producto_id === p.id && i.oferta_id && p.oferta && i.oferta_id === p.oferta.id ? s + i.cantidad : s), 0);
  }
  function cabeDescuento(p, cantidadTotal, yaEnCarrito = 0) {
    const queda = ofertaRestante(p);
    if (cantidadTotal <= queda + 1e-9) return true;
    const u = p.unidad === "unidad" ? "" : ` ${p.unidad}`;
    const libres = Math.max(0, redondear(queda - yaEnCarrito, 3));
    toast(yaEnCarrito ? `Solo quedan ${cant(libres)}${u} más con descuento (${cant(yaEnCarrito)}${u} ya están en el carrito)` : `Solo quedan ${cant(queda)}${u} con descuento`, "error");
    return false;
  }

  function modalElegirPrecio(p) {
    const u = p.unidad === "unidad" ? "" : ` ${p.unidad}`;
    const libres = redondear(ofertaRestante(p) - descuentoEnCarrito(p), 3);
    abrirModal(`
      <h2>${esc(p.emoji || "")} ${esc(p.nombre)}</h2>
      <p class="sub">¿Con qué precio lo vendes?</p>
      <div class="opciones-precio">
        <button class="btn sec op-precio" data-a="elegir-precio" data-id="${p.id}" data-o="0">
          <span>Precio normal</span><b>${bs(p.precio_venta)}<small>/${esc(p.unidad)}</small></b></button>
        <button class="btn op-precio oferta" data-a="elegir-precio" data-id="${p.id}" data-o="1" ${libres <= 0 ? "disabled" : ""}>
          <span>🏷️ ${p.oferta.motivo === "precio anterior" ? "Precio anterior" : `Con descuento (${esc(textoDescuento(p.oferta))})`}</span><b>${bs(precioOferta(p))}<small>/${esc(p.unidad)}</small></b>
          <small class="queda">${libres > 0 ? `Quedan ${cant(libres)}${esc(u)}` : "Ya está todo en el carrito"}</small></button>
      </div>
      <div class="acciones"><button class="btn sec" data-a="cerrar">Cancelar</button></div>`);
  }

  function venderProducto(p, conDescuento) {
    if (esDivisible(p)) return modalCantidad(p, null, conDescuento);
    if (conDescuento && !cabeDescuento(p, descuentoEnCarrito(p) + 1, descuentoEnCarrito(p))) return;
    conStock(p, enCarrito(p.id) + 1, () => agregarAlCarrito(p, 1, conDescuento));
  }

  function modalCantidad(p, k = null, conDescuento = false) {
    const fila = k !== null ? S.carrito[k] : null;
    const actual = fila ? fila.cantidad : 0;
    const desc = fila ? !!fila.oferta_id : conDescuento;
    const precio = fila ? fila.precio_unitario : desc ? precioOferta(p) : num(p.precio_venta);
    abrirModal(`
      <h2>${esc(p.emoji || "")} ${esc(p.nombre)}</h2>
      <p class="sub">${desc ? "🏷️ Con descuento: " : ""}${bs(precio)} por ${esc(p.unidad)}${desc ? ` · quedan ${cant(redondear(ofertaRestante(p) - descuentoEnCarrito(p, k), 3))} ${esc(p.unidad)}` : ""}</p>
      ${esDivisible(p) ? `
      <h3>¿Cuánto?</h3>
      <div class="botones-rapidos">
        ${[0.25, 0.5, 1, 2, 5].map((q) => `<button class="btn sec" data-a="cant-rapida" data-v="${q}">${q === 0.25 ? "¼" : q === 0.5 ? "½" : q} ${esc(p.unidad)}</button>`).join("")}
      </div>
      <h3>…o por plata</h3>
      <div class="botones-rapidos">
        ${[1, 2, 5, 10, 20].map((m) => `<button class="btn sec" data-a="monto-rapido" data-v="${m}">${C.MONEDA} ${m}</button>`).join("")}
      </div>` : ""}
      <label>Cantidad (${esc(p.unidad)})
        <input id="m-cant" inputmode="decimal" value="${actual ? cant(actual) : ""}" placeholder="0" data-in="m-cant">
      </label>
      <p class="calculo" id="m-calc">${actual ? `= ${bs(actual * precio)}` : ""}</p>
      <div class="acciones">
        <button class="btn sec" data-a="cerrar">Cancelar</button>
        <button class="btn" data-a="cant-ok" data-id="${p.id}" data-precio="${precio}" data-o="${desc ? 1 : 0}" ${k !== null ? `data-k="${k}"` : ""}>Listo</button>
      </div>`);
    setTimeout(() => $("#m-cant")?.focus(), 50);
  }

  function modalCobrar() {
    const total = redondear(S.carrito.reduce((s, i) => s + i.subtotal, 0), 2);
    const billetes = [10, 20, 50, 100, 200].filter((b) => b >= total);
    abrirModal(`
      <h2>Cobrar</h2>
      <div class="total-grande">${bs(total)}</div>
      <h3>¿Con cuánto paga?</h3>
      <div class="botones-rapidos">
        <button class="btn sec" data-a="pago-rapido" data-v="${total}">Exacto</button>
        ${billetes.map((b) => `<button class="btn sec" data-a="pago-rapido" data-v="${b}">${C.MONEDA} ${b}</button>`).join("")}
      </div>
      <label>Pagó con<input id="m-pago" inputmode="decimal" placeholder="opcional" data-in="m-pago"></label>
      <p class="calculo" id="m-cambio"></p>
      <div class="acciones">
        <button class="btn sec" data-a="cerrar">Volver</button>
        <button class="btn grande" data-a="confirmar-venta">✓ Vender</button>
      </div>`);
  }

  function mostrarCambio() {
    const total = S.carrito.reduce((s, i) => s + i.subtotal, 0);
    const pago = num($("#m-pago")?.value);
    const el = $("#m-cambio");
    if (!el) return;
    if (!pago) { el.textContent = ""; return; }
    const cambio = redondear(pago - total, 2);
    el.innerHTML = cambio >= 0 ? `Cambio: <b>${bs(cambio)}</b>` : `<span class="aviso">Faltan ${bs(-cambio)}</span>`;
  }

  // ================= COMPRAS =================
  let relojGrabacion = null;

  function panelFaltaComprar() {
    const mats = vivos().filter((p) => esMat(p) && p.falta && p.activo !== false);
    const pocos = vivos().filter((p) => !esMat(p) && p.activo !== false && num(p.stock_minimo) > 0 && stockDe(p.id) <= num(p.stock_minimo));
    if (!mats.length && !pocos.length) return "";
    return `<h2>🛒 Falta comprar</h2>
      <div class="lista">
        ${mats.map((p) => `<div class="fila"><span>${esc(p.emoji || "")} <b>${esc(p.nombre)}</b> <small class="sub">material</small></span>
          <button class="link" data-a="falta" data-id="${p.id}">Ya no falta</button></div>`).join("")}
        ${pocos.map((p) => `<div class="fila"><span>${esc(p.emoji || "")} <b>${esc(p.nombre)}</b></span>
          <span class="stock-m bajo">quedan ${cant(stockDe(p.id))}<small> ${esc(p.unidad)}</small></span></div>`).join("")}
      </div>`;
  }

  function vCompras() {
    const grabando = Grabadora.grabando();
    const compras = S.operaciones.filter((o) => o.tipo === "compra" && !o.anulada).slice(0, 15);
    const audios = S.audios;
    return `
      <div class="panel centro">
        ${grabando ? `
          <div class="grabando"><span class="punto"></span> Grabando <b id="reloj">0:00</b></div>
          <p class="sub">Di qué compraste, cuánto y cuánto pagaste.<br>Ej: “dos arrobas de papa a 120 bolivianos”.</p>
          <div class="acciones">
            <button class="btn sec" data-a="cancelar-grab">Cancelar</button>
            <button class="btn grande rojo" data-a="terminar-grab">⏹ Terminar</button>
          </div>` : `
          <button class="btn enorme" data-a="grabar">🎤 Grabar compra</button>
          <button class="btn sec ancho" data-a="compra-manual">✍️ Anotar compra a mano</button>`}
      </div>

      ${audios.length ? `<h2>Audios</h2>
      <div class="lista">
        ${audios.map((a) => `
          <div class="fila">
            <div>
              <b>${fechaCorta(a.fecha)} ${hora(a.fecha)}</b> · ${a.segundos || 0} s<br>
              <small>${a.estado === "borrador" ? "✅ Listo para revisar" : "🎙️ Pendiente de anotar"}</small>
            </div>
            <div class="fila-acciones">
              ${a.estado === "borrador" ? `<button class="btn" data-a="revisar" data-id="${a.id}">Revisar</button>`
                : `<button class="btn sec" data-a="manual-audio" data-id="${a.id}">Escuchar y anotar</button>`}
            </div>
          </div>`).join("")}
      </div>` : ""}

      ${panelFaltaComprar()}

      <h2>Últimas compras</h2>
      ${compras.length ? `<div class="lista">${compras.map(filaOperacion).join("")}</div>` : `<p class="vacio">Todavía no hay compras.</p>`}`;
  }

  async function empezarGrabacion() {
    try {
      await Grabadora.empezar();
    } catch (e) {
      toast("No se pudo usar el micrófono. Revisa los permisos.", "error");
      return;
    }
    render();
    relojGrabacion = setInterval(() => {
      const s = Grabadora.segundos();
      const el = $("#reloj");
      if (el) el.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
      if (s >= 180) terminarGrabacion(); // máximo 3 minutos
    }, 500);
  }

  async function terminarGrabacion() {
    clearInterval(relojGrabacion);
    const r = await Grabadora.terminar();
    if (r && r.segundos >= 1) {
      await DB.guardar({ audios: [{ id: DB.nuevoId(), fecha: ahora(), segundos: r.segundos, blob: r.blob, estado: "grabado", error: null }] });
      toast(navigator.onLine ? "Audio guardado. Procesando…" : "Audio guardado. Se procesará cuando haya internet.");
      await recargar();
      sincronizar(true);
    }
    render();
  }

  // ----- Editor de compra (desde audio o a mano) -----
  function editarCompra(o) {
    const lineas = S.lineas.filter((l) => l.operacion_id === o.id && num(l.cantidad) !== 0).map((l) => {
      const p = prod(l.producto_id);
      return {
        lineaId: l.id, producto_id: l.producto_id, nombre_nuevo: "", nombre_dicho: "", unidad: p ? p.unidad : "unidad",
        cantidad: cant(l.cantidad), costo: cant(l.subtotal), precio: p && num(p.precio_venta) ? cant(p.precio_venta) : "",
        categoria: p ? p.categoria || "Otros" : "Otros", duda: "",
      };
    });
    if (!lineas.length) lineas.push(lineaVacia());
    S.editor = { editId: o.id, audioId: null, transcripcion: "", nota: o.nota || "", lineas, conBlob: false };
    pintarEditor();
  }

  function abrirEditor(audio = null) {
    const b = audio?.borrador;
    const lineas = b ? (b.items || []).map((it) => {
      const p = it.producto_id ? prod(it.producto_id) : null;
      return {
        producto_id: p ? p.id : "nuevo",
        nombre_nuevo: it.nombre_sugerido || it.nombre_dicho || "",
        nombre_dicho: it.nombre_dicho || "",
        unidad: p ? p.unidad : (UNIDADES.includes(it.unidad) ? it.unidad : "unidad"),
        cantidad: cant(it.cantidad), costo: it.costo_total ? cant(it.costo_total) : "",
        precio: p && num(p.precio_venta) ? cant(p.precio_venta) : "", categoria: p ? p.categoria || "Otros" : "Otros",
        duda: it.duda || "",
      };
    }) : [];
    if (!lineas.length) lineas.push(lineaVacia());
    S.editor = { audioId: audio?.id || null, transcripcion: b?.transcripcion || "", nota: b?.proveedor || "", lineas, conBlob: !!audio?.blob };
    pintarEditor();
  }

  const lineaVacia = () => ({ producto_id: "", nombre_nuevo: "", nombre_dicho: "", unidad: "unidad", cantidad: "", costo: "", precio: "", categoria: "Otros", duda: "" });
  const CATEGORIAS_BASE = ["Frutas", "Verduras", "Abarrotes", "Hogar", "Preparados", "Otros"];
  const listaCategorias = (conMateriales = false) => [...new Set([...CATEGORIAS_BASE, ...vivos().filter((x) => !esMat(x)).map((x) => x.categoria).filter(Boolean)])]
    .concat(conMateriales ? ["Materiales"] : []);

  function pintarEditor() {
    const E = S.editor;
    const audio = E.audioId ? S.audios.find((a) => a.id === E.audioId) : null;
    const opciones = (sel) => `
      <option value="" ${!sel ? "selected" : ""}>— Elegir producto —</option>
      <option value="nuevo" ${sel === "nuevo" ? "selected" : ""}>➕ Producto nuevo</option>
      ${vivos().map((p) => `<option value="${p.id}" ${sel === p.id ? "selected" : ""}>${esc(p.emoji || "")} ${esc(p.nombre)} (${esc(p.unidad)})${esMat(p) ? " · material" : ""}</option>`).join("")}`;

    abrirModal(`
      <h2>${E.editId ? "✏️ Editar compra" : E.audioId ? "Revisar compra" : "Anotar compra"}</h2>
      ${audio?.blob ? `<audio controls src="${URL.createObjectURL(audio.blob)}"></audio>` : ""}
      ${E.transcripcion ? `<p class="transcripcion">“${esc(E.transcripcion)}”</p>` : ""}
      <div class="lineas-editor">
        ${E.lineas.map((l, k) => `
          <div class="linea-ed">
            ${l.nombre_dicho ? `<div class="dicho">Dijo: “${esc(l.nombre_dicho)}”</div>` : ""}
            <select data-ch="ed-prod" data-k="${k}">${opciones(l.producto_id)}</select>
            ${l.producto_id === "nuevo" ? `
              <div class="dos">
                <input placeholder="Nombre del producto" value="${esc(l.nombre_nuevo)}" data-in="ed-nombre" data-k="${k}">
                <select data-ch="ed-unidad" data-k="${k}">${UNIDADES.map((u) => `<option ${u === l.unidad ? "selected" : ""}>${u}</option>`).join("")}</select>
              </div>
              <label>Categoría<select data-ch="ed-cat" data-k="${k}">${listaCategorias(true).map((c) => `<option ${c === l.categoria ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></label>` : ""}
            <div class="dos">
              <label>Cantidad<input inputmode="decimal" value="${esc(l.cantidad)}" data-in="ed-cant" data-k="${k}"></label>
              <label>Pagó en total (${C.MONEDA})<input inputmode="decimal" value="${esc(l.costo)}" data-in="ed-costo" data-k="${k}"></label>
            </div>
            <div class="derivado" id="ed-der-${k}">${derivadoLinea(l)}</div>
            ${esLineaMaterial(l) ? "" : `<label class="precio-venta">Precio de venta (${C.MONEDA} por <span id="ed-u-${k}">${esc(unidadLinea(l))}</span>)
              <input inputmode="decimal" value="${esc(l.precio)}" id="ed-precio-${k}" data-in="ed-precio" data-k="${k}" placeholder="0"></label>
            <div class="sugerencia" id="ed-sug-${k}">${sugerenciaLinea(l, k)}</div>`}
            ${l.duda ? `<div class="duda">❓ ${esc(l.duda)}</div>` : ""}
            <button class="link rojo" data-a="ed-quitar" data-k="${k}">Quitar</button>
          </div>`).join("")}
      </div>
      <button class="btn sec ancho" data-a="ed-agregar">➕ Otro producto</button>
      <label>Nota (proveedor, mercado…)<input value="${esc(E.nota)}" data-in="ed-nota"></label>
      <div class="total-grande" id="ed-total">${bs(totalEditor())}</div>
      <div class="acciones">
        ${E.audioId ? `<button class="btn sec rojo-t" data-a="ed-descartar">Borrar audio</button>` : `<button class="btn sec" data-a="cerrar">Cancelar</button>`}
        <button class="btn grande" data-a="ed-guardar">✓ Guardar compra</button>
      </div>`, "alto");
  }

  const esLineaMaterial = (l) => (l.producto_id === "nuevo" ? l.categoria === "Materiales" : esMat(prod(l.producto_id)));
  const unidadLinea = (l) => (l.producto_id && l.producto_id !== "nuevo" ? prod(l.producto_id)?.unidad : l.unidad) || "unidad";
  const categoriaLinea = (l) => (l.producto_id && l.producto_id !== "nuevo" ? prod(l.producto_id)?.categoria : l.categoria) || "Otros";
  function sugerenciaLinea(l, k) {
    if (esLineaMaterial(l)) return "";
    const c = num(l.cantidad), t = num(l.costo);
    if (!c || !t) return "";
    const costo = t / c, cat = categoriaLinea(l), m = margenDe(cat);
    const sug = precioSugerido(costo, cat);
    const p = num(l.precio);
    const ahora = p ? `Con ${bs(p)}: ${textoGanancia(p, costo, cat)}<br>` : "";
    const igual = Math.abs(p - sug) < 0.005;
    return `${ahora}💡 Sugerido <b>${bs(sug)}</b> <small>(${esc(cat)}: ${cant(m.margen)} % margen${num(m.merma) ? `, ${cant(m.merma)} % merma` : ""})</small>
      ${igual ? "" : `<button class="btn sec mini-btn" data-a="ed-usar-precio" data-k="${k}" data-v="${sug}">Usar</button>`}`;
  }

  function derivadoLinea(l) {
    const c = num(l.cantidad), t = num(l.costo);
    if (!c || !t) return "";
    const unidad = l.producto_id && l.producto_id !== "nuevo" ? prod(l.producto_id)?.unidad : l.unidad;
    const unit = t / c;
    let txt = `= ${bs(unit)} por ${esc(unidad || "unidad")}`;
    if (l.producto_id && l.producto_id !== "nuevo") {
      const antes = ultimoCosto(l.producto_id);
      if (antes) {
        const dif = (unit - antes) / antes;
        if (Math.abs(dif) > 0.4) txt += ` <span class="aviso">⚠️ la última vez costó ${bs(antes)} (${dif > 0 ? "+" : ""}${Math.round(dif * 100)} %). ¿Está bien?</span>`;
      }

    }
    return txt;
  }

  const totalEditor = () => S.editor.lineas.reduce((s, l) => s + num(l.costo), 0);

  // Productos cuyo precio sube en esta compra y que todavía tienen stock comprado antes.
  function subidasConStock(validas) {
    const vistos = new Set(), lista = [];
    for (const l of validas) {
      if (!l.producto_id || l.producto_id === "nuevo" || vistos.has(l.producto_id)) continue;
      vistos.add(l.producto_id);
      const p = prod(l.producto_id), nuevo = redondearBs(num(l.precio)), viejo = num(p.precio_venta);
      const queda = stockDe(p.id);
      const activa = ofertaActiva(p);
      if (viejo > 0 && nuevo > viejo + 0.004 && queda > 0) lista.push({ p, viejo, nuevo, queda, conOferta: activa && !esPrecioAnterior(p), habiaAnterior: activa && esPrecioAnterior(p) });
    }
    return lista;
  }

  function modalPrecioAnterior(lista) {
    abrirModal(`
      <h2>💲 Subió el precio</h2>
      <p class="sub">Todavía hay mercadería comprada antes. ¿La sigues vendiendo al precio anterior?</p>
      <div class="lista-anterior">
        ${lista.map((x) => { const u = x.p.unidad === "unidad" ? "" : ` ${x.p.unidad}`; return `
        <label class="check fila-anterior">
          <input type="checkbox" data-anterior="${x.p.id}" ${x.conOferta ? "disabled" : "checked"}>
          <span>${esc(x.p.emoji || "")} <b>${esc(x.p.nombre)}</b>: quedan <b>${cant(x.queda)}${esc(u)}</b><br>
            <small>${x.conOferta ? "Ya tiene un descuento activo; no se cambia." : `Seguir a ${bs(x.viejo)} (lo nuevo a ${bs(x.nuevo)})${x.habiaAnterior ? `. Incluye lo que estaba a ${bs(precioOferta(x.p))}.` : ""}`}</small></span>
        </label>`; }).join("")}
      </div>
      <p class="sub">Si no marcas, todo se vende al precio nuevo.</p>
      <div class="acciones">
        <button class="btn sec" data-a="ed-volver">Volver</button>
        <button class="btn grande" data-a="ed-guardar-final">✓ Guardar compra</button>
      </div>`);
  }

  async function guardarCompra(decisiones = null) {
    const E = S.editor;
    const validas = E.lineas.filter((l) => l.producto_id || l.nombre_nuevo);
    if (!validas.length) return toast("Agrega al menos un producto", "error");
    for (const l of validas) {
      if (!l.producto_id) return toast("Elige el producto en cada línea", "error");
      if (l.producto_id === "nuevo" && !l.nombre_nuevo.trim()) return toast("Escribe el nombre del producto nuevo", "error");
      if (num(l.cantidad) <= 0) return toast("Revisa las cantidades", "error");
    }
    const subidas = E.editId ? [] : subidasConStock(validas);
    if (subidas.length && !decisiones) return modalPrecioAnterior(subidas);
    const mantener = new Map(subidas.filter((x) => !x.conOferta && decisiones && decisiones.has(x.p.id)).map((x) => [x.p.id, x]));
    const items = [], cambiosPrecio = [];
    for (const l of validas) {
      let p;
      if (l.producto_id === "nuevo") {
        // ¿Ya existe con ese nombre?
        p = vivos().find((x) => normal(x.nombre) === normal(l.nombre_nuevo));
        if (!p) {
          p = await guardarProducto({
            id: DB.nuevoId(), nombre: l.nombre_nuevo.trim(), emoji: l.categoria === "Materiales" ? "🛍️" : "📦", unidad: l.unidad,
            precio_venta: l.categoria === "Materiales" ? 0 : redondearBs(num(l.precio)), categoria: l.categoria || "Otros", sinonimos: [], stock_minimo: 0, activo: true,
            es_material: l.categoria === "Materiales", falta: false,
          });
          S.productos.push(p);
        }
      } else {
        p = prod(l.producto_id);
        // Aprender cómo le dicen al producto
        const dicho = normal(l.nombre_dicho);
        if (dicho && dicho !== normal(p.nombre) && !(p.sinonimos || []).some((s) => normal(s) === dicho)) {
          p = await guardarProducto({ ...p, sinonimos: [...(p.sinonimos || []), l.nombre_dicho.trim()] });
        }
        const nuevoPrecio = redondearBs(num(l.precio));
        if (nuevoPrecio > 0 && Math.abs(nuevoPrecio - num(p.precio_venta)) >= 0.005) {
          const m = mantener.get(p.id);
          // Lo que ya había se sigue vendiendo al precio anterior (como un descuento por esa cantidad).
          let oferta = p.oferta;
          if (m) oferta = { id: DB.nuevoId(), cantidad: redondear(m.queda, 3), tipo: "fijo", valor: redondear(m.viejo, 2), motivo: "precio anterior" };
          // Si el precio baja hasta (o por debajo de) el "precio anterior", ya no tiene sentido: todo al precio nuevo.
          else if (esPrecioAnterior(p) && nuevoPrecio <= num(p.oferta.valor) + 0.004) oferta = null;
          // Subió y eligieron NO mantener el precio anterior: todo al precio nuevo.
          else if (esPrecioAnterior(p) && subidas.some((x) => x.p.id === p.id)) oferta = null;
          p = await guardarProducto({ ...p, precio_venta: nuevoPrecio, oferta });
          cambiosPrecio.push(`${p.nombre} → ${bs(nuevoPrecio)}${m ? ` (${cant(m.queda)} ${p.unidad} siguen a ${bs(m.viejo)})` : ""}`);
        }
      }
      const c = num(l.cantidad), t = num(l.costo);
      items.push({ lineaId: l.lineaId, producto_id: p.id, cantidad: c, precio_unitario: c ? t / c : 0, subtotal: t });
    }
    if (E.editId) await actualizarOperacion(S.operaciones.find((o) => o.id === E.editId), items, { nota: E.nota || null });
    else await guardarOperacion("compra", items, { nota: E.nota, origen: E.audioId ? "audio" : "manual" });
    // Materiales comprados: se quita el aviso "falta comprar".
    for (const id of new Set(items.map((i) => i.producto_id))) {
      const p = prod(id);
      if (esMat(p) && p.falta) await guardarProducto({ ...p, falta: false });
    }
    if (E.audioId) await DB.borrar("audios", E.audioId);
    S.editor = null;
    cerrarModal();
    await recargar();
    const sinPrecio = items.filter((i) => !esMat(prod(i.producto_id)) && !num(prod(i.producto_id)?.precio_venta)).length;
    toast(E.editId ? "Compra corregida ✓" : "Compra guardada ✓");
    if (cambiosPrecio.length) toast(`Precio actualizado: ${cambiosPrecio.join(", ")}`, "info");
    if (sinPrecio) toast(`${sinPrecio} producto(s) nuevo(s) sin precio de venta. Ponlo en Productos.`, "info");
    render();
  }

  // ================= PRODUCTOS =================
  function ultimaCompra(productoId) {
    const ops = new Map(S.operaciones.map((o) => [o.id, o]));
    let mejor = null;
    for (const l of S.lineas) {
      if (l.producto_id !== productoId) continue;
      const o = ops.get(l.operacion_id);
      if (!o || o.tipo !== "compra" || o.anulada) continue;
      if (!mejor || o.fecha > mejor.fecha) mejor = { fecha: o.fecha, costo: num(l.precio_unitario), cantidad: num(l.cantidad) };
    }
    return mejor;
  }

  function pestanasProductos() {
    const nMat = vivos().filter((p) => esMat(p) && p.falta).length;
    return `<div class="chips">
      <button class="chip ${!S.verMateriales ? "activo" : ""}" data-a="ver-materiales" data-v="0">🛒 Para vender</button>
      <button class="chip ${S.verMateriales ? "activo" : ""}" data-a="ver-materiales" data-v="1">🧻 Materiales${nMat ? ` <span class="globo">${nMat}</span>` : ""}</button>
    </div>`;
  }

  function filaMaterial(p) {
    const u = ultimaCompra(p.id);
    return `<div class="fila material ${p.falta ? "falta" : ""} ${p.activo === false ? "inactivo" : ""}">
      <button class="crece clic sin-borde" data-a="editar-prod" data-id="${p.id}">
        <span class="emoji-m">${esc(p.emoji || "📦")}</span>
        <span><b>${esc(p.nombre)}</b><br><small>${u ? `Última compra: ${bs(u.costo)} / ${esc(p.unidad)} · ${fechaCorta(u.fecha)}` : "Sin compras todavía"}</small></span>
      </button>
      <button class="btn ${p.falta ? "" : "sec"} mini-btn" data-a="falta" data-id="${p.id}">${p.falta ? "⚠️ Falta comprar" : "Queda poco"}</button>
      <button class="btn sec mini-btn" data-a="compra-material" data-id="${p.id}">💸 Compra</button>
    </div>`;
  }

  function vMateriales() {
    const f = normal(S.filtro);
    const lista = vivos().filter((p) => esMat(p) && (!f || normal(p.nombre).includes(f)))
      .sort((a, b) => (b.falta ? 1 : 0) - (a.falta ? 1 : 0));
    return `
      ${pestanasProductos()}
      <p class="sub">Bolsas, bandejas, plástico… No se venden. Cuando veas que se acaban, toca <b>Queda poco</b> y aparecerán en <b>Falta comprar</b> (en Compras). Al anotar la compra se quita el aviso solo.</p>
      <div class="buscador fila-b">
        <input type="search" placeholder="🔍 Buscar" value="${esc(S.filtro)}" data-in="filtro">
        <button class="btn" data-a="nuevo-material">➕ Nuevo</button>
      </div>
      <div class="lista">${lista.map(filaMaterial).join("") || `<p class="vacio">Todavía no hay materiales.</p>`}</div>`;
  }

  // ================= PRODUCTOS PROPIOS (preparados) =================
  // Una "preparación" saca del stock los ingredientes y suma las bandejas que salieron.
  function abrirPreparacion(p = null) {
    const r = p && p.receta;
    S.prep = {
      productoId: p ? p.id : null, nombre: p ? p.nombre : "", unidad: p ? p.unidad : "bandeja",
      ingredientes: r ? r.ingredientes.map((i) => ({ producto_id: i.producto_id, cantidad: cant(i.cantidad) })) : [{ producto_id: "", cantidad: "" }],
      rinde: r ? cant(r.rinde) : "", precio: p && num(p.precio_venta) ? cant(p.precio_venta) : "",
    };
    pintarPrep();
  }
  function costoIngrediente(i) {
    const p = prod(i.producto_id), q = num(i.cantidad);
    if (!p || !q) return { costo: 0, falta: false, p, q };
    const c = ultimoCosto(p.id);
    return { costo: c ? c * q : 0, unit: c, sinCosto: !c, p, q };
  }
  function resumenPrep() {
    const P = S.prep;
    const ings = P.ingredientes.map(costoIngrediente).filter((x) => x.p && x.q);
    const total = redondear(ings.reduce((s, x) => s + x.costo, 0), 2);
    const rinde = num(P.rinde);
    const unit = rinde ? total / rinde : 0;
    return { ings, total, rinde, unit, sinCosto: ings.filter((x) => x.sinCosto) };
  }
  function textoResumenPrep() {
    const P = S.prep, R = resumenPrep();
    if (!R.ings.length) return "Agrega los ingredientes que usaste.";
    const u = P.unidad;
    let t = `Costo de ingredientes: <b>${bs(R.total)}</b>`;
    if (R.sinCosto.length) t += `<br><span class="aviso">⚠️ Sin precio de compra: ${R.sinCosto.map((x) => esc(x.p.nombre)).join(", ")} (no se cuenta)</span>`;
    if (!R.rinde) return `${t}<br>Escribe cuántas ${esc(u)}s salieron.`;
    const sug = precioSugerido(R.unit, "Preparados"), m = margenDe("Preparados");
    const p = num(P.precio);
    return `${t} → <b>${bs(R.unit)}</b> por ${esc(u)}<br>
      ${p ? `Con ${bs(p)}: ${textoGanancia(p, R.unit)}<br>` : ""}
      💡 Sugerido <b>${bs(sug)}</b> <small>(Preparados: ${cant(m.margen)} % margen)</small>
      ${Math.abs(p - sug) < 0.005 ? "" : `<button class="btn sec mini-btn" data-a="pr-usar" data-v="${sug}">Usar</button>`}`;
  }
  function infoIngrediente(i) {
    const x = costoIngrediente(i);
    if (!x.p) return "";
    const u = x.p.unidad === "unidad" ? "" : ` ${x.p.unidad}`;
    const hay = stockDe(x.p.id);
    return `${esMat(x.p) ? "material" : `hay ${cant(hay)}${esc(u)}`}${x.unit ? ` · ${bs(x.unit)} c/u${x.q ? ` → <b>${bs(x.costo)}</b>` : ""}` : ` · <span class="aviso">sin precio de compra</span>`}
      ${!esMat(x.p) && x.q > hay + 1e-9 ? ` <span class="aviso">⚠️ no alcanza</span>` : ""}`;
  }
  function pintarPrep() {
    const P = S.prep;
    const nuevo = !P.productoId;
    const opciones = (sel) => `<option value="" ${!sel ? "selected" : ""}>— Elegir —</option>` +
      vivos().filter((p) => p.activo !== false && p.id !== P.productoId)
        .map((p) => `<option value="${p.id}" ${sel === p.id ? "selected" : ""}>${esc(p.emoji || "")} ${esc(p.nombre)} (${esc(p.unidad)})${esMat(p) ? " · material" : ""}</option>`).join("");
    abrirModal(`
      <h2>🥗 ${nuevo ? "Crear producto propio" : `Preparar ${esc(P.nombre)}`}</h2>
      ${nuevo ? `<div class="dos">
        <label>Nombre<input id="pr-nombre" value="${esc(P.nombre)}" placeholder="Bandeja de verduras" data-in="pr-nombre"></label>
        <label>Se vende por<select data-ch="pr-unidad">${UNIDADES.map((u) => `<option ${u === P.unidad ? "selected" : ""}>${u}</option>`).join("")}</select></label>
      </div>` : ""}
      <h3>¿Qué usaste?</h3>
      <div class="lineas-editor">
        ${P.ingredientes.map((i, k) => `
          <div class="linea-ed">
            <select data-ch="pr-ing" data-k="${k}">${opciones(i.producto_id)}</select>
            <div class="fila-b">
              <input inputmode="decimal" placeholder="Cantidad" value="${esc(i.cantidad)}" data-in="pr-cant" data-k="${k}">
              <span class="unidad-ing">${esc(prod(i.producto_id)?.unidad || "")}</span>
              <button class="quitar" data-a="pr-quitar" data-k="${k}" aria-label="Quitar">✕</button>
            </div>
            <div class="derivado" id="pr-info-${k}">${infoIngrediente(i)}</div>
          </div>`).join("")}
      </div>
      <button class="btn sec ancho" data-a="pr-agregar">➕ Otro ingrediente</button>
      <div class="dos">
        <label>¿Cuántas ${esc(P.unidad)}s salieron?<input inputmode="decimal" value="${esc(P.rinde)}" data-in="pr-rinde"></label>
        <label>Precio de venta (${C.MONEDA})<input id="pr-precio" inputmode="decimal" value="${esc(P.precio)}" data-in="pr-precio"></label>
      </div>
      <div class="sugerencia" id="pr-res">${textoResumenPrep()}</div>
      <p class="sub">Al guardar, los ingredientes se descuentan del stock y se suman las ${esc(P.unidad)}s.</p>
      <div class="acciones">
        <button class="btn sec" data-a="cerrar">Cancelar</button>
        <button class="btn grande" data-a="pr-guardar">✓ Guardar</button>
      </div>`, "alto");
  }
  function actualizarPrep(k = null) {
    if (k !== null) { const el = $(`#pr-info-${k}`); if (el) el.innerHTML = infoIngrediente(S.prep.ingredientes[k]); }
    const r = $("#pr-res"); if (r) r.innerHTML = textoResumenPrep();
  }
  async function guardarPrep() {
    const P = S.prep;
    const nombre = (P.nombre || "").trim();
    if (!P.productoId) {
      if (!nombre) return toast("Escribe el nombre del producto", "error");
      if (vivos().some((x) => normal(x.nombre) === normal(nombre))) return toast("Ya existe un producto con ese nombre", "error");
    }
    const ings = P.ingredientes.filter((i) => i.producto_id && num(i.cantidad) > 0);
    if (!ings.length) return toast("Agrega al menos un ingrediente con cantidad", "error");
    const R = resumenPrep();
    if (!R.rinde) return toast(`Escribe cuántas ${P.unidad}s salieron`, "error");
    const faltan = ings.filter((i) => !esMat(prod(i.producto_id)) && num(i.cantidad) > stockDe(i.producto_id) + 1e-9);
    if (faltan.length && !confirm(`Según la app no alcanza: ${faltan.map((i) => prod(i.producto_id).nombre).join(", ")}.\n¿Guardar igual?`)) return;
    const receta = { ingredientes: ings.map((i) => ({ producto_id: i.producto_id, cantidad: redondear(num(i.cantidad), 3) })), rinde: redondear(R.rinde, 3) };
    const precio = redondearBs(num(P.precio));
    let p;
    if (P.productoId) {
      const base = prod(P.productoId);
      p = await guardarProducto({ ...base, receta, precio_venta: precio > 0 ? precio : base.precio_venta });
    } else {
      p = await guardarProducto({
        id: DB.nuevoId(), nombre, emoji: "🥗", unidad: P.unidad, precio_venta: precio, categoria: "Preparados",
        sinonimos: [], stock_minimo: 0, activo: true, es_material: false, falta: false, receta,
      });
      S.productos.push(p);
    }
    const unit = R.unit;
    const lineas = ings.map((i) => {
      const c = ultimoCosto(i.producto_id) || 0;
      return { producto_id: i.producto_id, cantidad: -num(i.cantidad), precio_unitario: c, subtotal: 0 };
    });
    lineas.push({ producto_id: p.id, cantidad: R.rinde, precio_unitario: unit, subtotal: R.total });
    await guardarOperacion("produccion", lineas, { total: R.total, nota: `${cant(R.rinde)} ${p.unidad} de ${p.nombre}` });
    S.prep = null; cerrarModal();
    toast(`Listo: +${cant(R.rinde)} ${p.unidad} de ${p.nombre} ✓`);
    if (!num(p.precio_venta)) toast("Falta el precio de venta. Ponlo en Productos.", "info");
    render();
  }

  function vProductos() {
    if (S.verMateriales) return vMateriales();
    const f = normal(S.filtro);
    const lista = vivos().filter((p) => !esMat(p) &&
      (!f || normal(p.nombre).includes(f)) &&
      (!S.soloPocoStock || (p.activo !== false && stockDe(p.id) <= num(p.stock_minimo)))
    );
    const negativos = vivos().filter((p) => !esMat(p) && stockDe(p.id) < 0);
    return `
      ${pestanasProductos()}
      ${negativos.length ? `
      <div class="panel revisar">
        <b>⚠️ Stock negativo – revisar</b>
        <p class="sub">Se vendió más de lo registrado. Falta anotar una compra o corregir el stock después de contar.</p>
        ${negativos.map((p) => `<button class="fila clic" data-a="contar" data-id="${p.id}">
          <span class="emoji-m">${esc(p.emoji || "📦")}</span>
          <span class="crece"><b>${esc(p.nombre)}</b></span>
          <span class="stock-m bajo">${cant(stockDe(p.id))}<small> ${esc(p.unidad)}</small></span>
        </button>`).join("")}
      </div>` : ""}
      <div class="buscador fila-b">
        <input type="search" placeholder="🔍 Buscar" value="${esc(S.filtro)}" data-in="filtro">
        <button class="btn" data-a="nuevo-prod">➕ Nuevo</button>
      </div>
      <button class="btn sec ancho" data-a="nuevo-propio">🥗 Crear producto propio (bandejas, preparados…)</button>
      <label class="check"><input type="checkbox" data-ch="poco-stock" ${S.soloPocoStock ? "checked" : ""}> Solo lo que se está acabando</label>
      <div class="lista">
        ${lista.map((p) => {
          const st = stockDe(p.id);
          const poco = st <= num(p.stock_minimo);
          return `<button class="fila clic ${p.activo === false ? "inactivo" : ""}" data-a="editar-prod" data-id="${p.id}">
            <span class="emoji-m">${esc(p.emoji || "📦")}</span>
            <span class="crece"><b>${esc(p.nombre)}</b><br>
              <small>${num(p.precio_venta) ? `${bs(p.precio_venta)} / ${esc(p.unidad)}` : `<span class="aviso">⚠️ sin precio</span>`}</small>
              ${esPropio(p) ? `<small class="tag-propio">🥗 propio</small>` : ""}
              ${ofertaActiva(p) ? `<br><small class="tag-of">🏷️ ${cant(ofertaRestante(p))} ${esc(p.unidad)} a ${bs(precioOferta(p))}</small>` : ""}</span>
            <span class="stock-m ${poco ? "bajo" : ""}">${cant(st)}<small> ${esc(p.unidad)}</small></span>
          </button>`;
        }).join("") || `<p class="vacio">No hay productos.</p>`}
      </div>
      ${!S.productos.length ? `<button class="btn sec ancho" data-a="ejemplos">Cargar productos de ejemplo</button>` : ""}`;
  }

  function modalProducto(p = null, material = false) {
    const n = p || { id: "", nombre: "", emoji: material ? "🛍️" : "📦", unidad: "unidad", precio_venta: "", categoria: material ? "Materiales" : "", sinonimos: [], stock_minimo: 0, activo: true, es_material: material };
    const mat = esMat(n);
    const u = p ? ultimaCompra(p.id) : null;
    const cats = [...new Set(["Frutas", "Verduras", "Abarrotes", "Hogar", "Otros", ...vivos().map((x) => x.categoria).filter(Boolean)])];
    abrirModal(`
      <h2>${p ? (mat ? "Editar material" : "Editar producto") : (mat ? "Nuevo material" : "Nuevo producto")}</h2>
      <label>Nombre<input id="p-nombre" value="${esc(n.nombre)}"></label>
      <label class="check"><input id="p-mat" type="checkbox" data-ch="p-mat" ${mat ? "checked" : ""}> 🧻 Es material (bolsas, bandejas…): no se vende</label>
      <div class="solo-material">
        ${u ? `<div class="sugerencia caja-costo">Última compra: <b>${bs(u.costo)}</b> por ${esc(n.unidad)} (${cant(u.cantidad)} el ${fechaCorta(u.fecha)})</div>` : ""}
        <label class="check"><input id="p-falta" type="checkbox" ${n.falta ? "checked" : ""}> ⚠️ Queda poco / falta comprar</label>
      </div>
      <label>Ícono</label>
      <div class="emojis">${EMOJIS.map((e) => `<button class="em ${e === n.emoji ? "activo" : ""}" data-a="elegir-emoji" data-v="${e}">${e}</button>`).join("")}</div>
      <input id="p-emoji" type="hidden" value="${esc(n.emoji || "📦")}">
      <div class="dos">
        <label><span class="solo-venta-i">Se vende por</span><span class="solo-material-i">Se compra por</span><select id="p-unidad" data-ch="o-prev">${UNIDADES.map((u) => `<option ${u === n.unidad ? "selected" : ""}>${u}</option>`).join("")}</select></label>
        <label class="solo-venta">Precio de venta (${C.MONEDA})<input id="p-precio" inputmode="decimal" data-in="o-prev" value="${n.precio_venta === "" ? "" : cant(n.precio_venta)}"></label>
      </div>
      <div class="dos solo-venta">
        <label>Categoría<input id="p-cat" list="cats" value="${esc(mat ? "" : n.categoria || "")}"><datalist id="cats">${cats.map((c) => `<option value="${esc(c)}">`).join("")}</datalist></label>
        <label>Avisar si quedan menos de<input id="p-min" inputmode="decimal" value="${cant(n.stock_minimo || 0)}"></label>
      </div>
      <div class="solo-venta">
      ${p && esPropio(p) ? `<button class="btn ancho" data-a="preparar" data-id="${p.id}">🥗 Preparar más</button>` : ""}
      ${p && !mat ? infoCosto(p) : ""}
      ${seccionDescuento(mat ? null : p)}
      </div>
      <label>Otros nombres (separados por coma)<input id="p-sin" value="${esc((n.sinonimos || []).join(", "))}" placeholder="papita, papa blanca"></label>
      ${p ? `<label class="check"><input id="p-activo" type="checkbox" ${n.activo !== false ? "checked" : ""}> <span class="solo-venta-i">Se vende actualmente</span><span class="solo-material-i">Se usa actualmente</span></label>
      <div class="caja-stock solo-venta">Stock actual: <b>${cant(stockDe(p.id))} ${esc(p.unidad)}</b>
        <button class="btn sec" data-a="contar" data-id="${p.id}">Corregir stock</button></div>` : ""}
      ${p ? `<button class="btn sec rojo-t ancho" data-a="eliminar-prod" data-id="${p.id}">🗑️ Eliminar ${mat ? "material" : "producto"}</button>` : ""}
      <div class="acciones">
        <button class="btn sec" data-a="cerrar">Cancelar</button>
        <button class="btn" data-a="guardar-prod" data-id="${p ? p.id : ""}">Guardar</button>
      </div>`, `alto ${mat ? "es-mat" : ""}`);
    vistaPreviaDescuento();
  }

  function infoCosto(p) {
    const costo = ultimoCosto(p.id);
    if (!costo) return "";
    const sug = precioSugerido(costo, p.categoria || "Otros");
    return `<div class="sugerencia caja-costo">Última compra: <b>${bs(costo)}</b> por ${esc(p.unidad)}.
      ${num(p.precio_venta) ? `Con ${bs(p.precio_venta)} ${textoGanancia(p.precio_venta, costo, p.categoria || "Otros")}.` : ""}<br>
      💡 Sugerido <b>${bs(sug)}</b> <button class="btn sec mini-btn" data-a="usar-precio-prod" data-v="${sug}">Usar</button></div>`;
  }

  function seccionDescuento(p) {
    const activa = p && ofertaActiva(p);
    const o = !activa ? { tipo: "bs", valor: "" }
      : p.oferta.tipo === "fijo" ? { tipo: "bs", valor: redondear(num(p.precio_venta) - num(p.oferta.valor), 2) } : p.oferta;
    const queda = activa ? ofertaRestante(p) : "";
    return `
      <div class="caja-oferta">
        <b>🏷️ Descuento</b> <small class="sub">(ej. mercadería más vieja)</small>
        <div class="dos">
          <label>Cantidad con descuento (<span id="o-u">${esc(p ? p.unidad : "unidad")}</span>)<input id="o-cant" inputmode="decimal" value="${activa ? cant(queda) : ""}" placeholder="0" data-in="o-prev"></label>
          <label>Descuento<span class="fila-b"><input id="o-valor" inputmode="decimal" value="${activa ? cant(o.valor) : ""}" placeholder="0" data-in="o-prev">
            <select id="o-tipo" data-ch="o-prev"><option value="bs" ${o.tipo === "bs" ? "selected" : ""}>${C.MONEDA}</option><option value="pct" ${o.tipo === "pct" ? "selected" : ""}>%</option></select></span></label>
        </div>
        <p class="sub" id="o-prev"></p>
        ${activa ? `<button class="link rojo" data-a="quitar-oferta">Quitar descuento</button>` : ""}
      </div>`;
  }
  function vistaPreviaDescuento() {
    const el = $("#o-prev"); if (!el) return;
    const q = num($("#o-cant").value), v = num($("#o-valor").value), tipo = $("#o-tipo").value, precio = num($("#p-precio").value);
    if (!q || !v) { el.textContent = "Sin descuento"; return; }
    const nuevo = precioOferta({ precio_venta: precio, oferta: { tipo, valor: v } });
    el.innerHTML = `${cant(q)} ${esc($("#p-unidad").value)} a <b>${bs(nuevo)}</b> en vez de ${bs(precio)}`;
  }
  function leerDescuento(base, precio) {
    const q = num($("#o-cant").value), v = num($("#o-valor").value), tipo = $("#o-tipo").value;
    if (!q || !v) return { oferta: null };
    if (tipo === "pct" && v >= 100) return { error: "El descuento en % debe ser menor a 100" };
    if (tipo === "bs" && v >= precio) return { error: "El descuento no puede ser mayor que el precio" };
    const actual = base && ofertaActiva(base) ? base.oferta : null;
    // Si no cambió nada se mantiene la misma oferta (para no reiniciar lo ya vendido).
    const mismoValor = actual && (actual.tipo === "fijo"
      ? tipo === "bs" && Math.abs(redondear(precio - num(actual.valor), 2) - v) < 0.005
      : actual.tipo === tipo && num(actual.valor) === v);
    if (mismoValor && Math.abs(ofertaRestante(base) - q) < 1e-9) return { oferta: actual };
    return { oferta: { id: DB.nuevoId(), cantidad: redondear(q, 3), tipo, valor: redondear(v, 2) } };
  }

  async function guardarProdDesdeModal(id) {
    const nombre = $("#p-nombre").value.trim();
    if (!nombre) return toast("Falta el nombre", "error");
    const repetido = vivos().find((x) => normal(x.nombre) === normal(nombre) && x.id !== id);
    if (repetido) return toast("Ya existe un producto con ese nombre", "error");
    const base = id ? prod(id) : { id: DB.nuevoId() };
    const mat = $("#p-mat").checked;
    const precio = redondearBs(num($("#p-precio").value));
    const d = mat ? { oferta: null } : leerDescuento(id ? base : null, precio);
    if (d.error) return toast(d.error, "error");
    await guardarProducto({
      ...base, nombre, oferta: d.oferta,
      es_material: mat, falta: mat ? $("#p-falta").checked : false,
      emoji: $("#p-emoji").value || "📦",
      unidad: $("#p-unidad").value,
      precio_venta: mat ? 0 : precio,
      categoria: mat ? "Materiales" : ($("#p-cat").value.trim() || "Otros"),
      stock_minimo: num($("#p-min").value),
      sinonimos: $("#p-sin").value.split(",").map((s) => s.trim()).filter(Boolean),
      activo: id ? $("#p-activo").checked : true,
    });
    cerrarModal();
    await recargar();
    programarSync();
    toast("Producto guardado ✓");
    render();
  }

  // Eliminar = marcar como eliminado. No se borra de verdad porque las compras y ventas
  // anteriores lo referencian; así el historial de Caja sigue completo.
  async function eliminarProducto(id) {
    const p = prod(id);
    if (!p) return;
    if (!confirm(`¿Eliminar “${p.nombre}”?\n\nDejará de aparecer en la app. Las ventas y compras anteriores se conservan.`)) return;
    await guardarProducto({ ...p, eliminado: true, activo: false, falta: false });
    cerrarModal();
    await recargar();
    programarSync();
    toast(`“${p.nombre}” eliminado ✓`);
    render();
  }

  function modalContar(p) {
    abrirModal(`
      <h2>Corregir stock</h2>
      <p>${esc(p.emoji || "")} <b>${esc(p.nombre)}</b><br>La app calcula que hay <b>${cant(stockDe(p.id))} ${esc(p.unidad)}</b>.</p>
      <label>¿Cuánto hay realmente? (${esc(p.unidad)})<input id="c-real" inputmode="decimal"></label>
      <label>Motivo<input id="c-nota" placeholder="conteo, se malogró, regalo…"></label>
      <div class="acciones">
        <button class="btn sec" data-a="cerrar">Cancelar</button>
        <button class="btn" data-a="contar-ok" data-id="${p.id}">Guardar</button>
      </div>`);
    setTimeout(() => $("#c-real")?.focus(), 50);
  }

  async function cargarEjemplos() {
    const ej = [
      ["🥔", "Papa", "kg", 5, "Verduras", ["papita"]], ["🧅", "Cebolla", "kg", 6, "Verduras", []],
      ["🍅", "Tomate", "kg", 8, "Verduras", []], ["🥕", "Zanahoria", "kg", 5, "Verduras", []],
      ["🥬", "Lechuga", "unidad", 3, "Verduras", []], ["🌶️", "Locoto", "unidad", 1, "Verduras", []],
      ["🧄", "Ajo", "unidad", 1.5, "Verduras", ["cabeza de ajo"]],
      ["🍌", "Plátano", "unidad", 0.5, "Frutas", ["banano"]], ["🍊", "Naranja", "unidad", 0.5, "Frutas", []],
      ["🍎", "Manzana", "kg", 12, "Frutas", []], ["🍋", "Limón", "unidad", 0.3, "Frutas", []],
      ["☕", "Café molido 250 g", "unidad", 20, "Abarrotes", ["café"]], ["🍚", "Arroz", "kg", 9, "Abarrotes", []],
      ["🍬", "Azúcar", "kg", 7, "Abarrotes", []], ["🛢️", "Aceite 1 L", "unidad", 15, "Abarrotes", ["aceite"]],
      ["🍝", "Fideo 400 g", "paquete", 5, "Abarrotes", ["fideo"]], ["🥚", "Huevo", "unidad", 1, "Abarrotes", []],
      ["🧴", "Detergente 1 kg", "unidad", 18, "Hogar", ["detergente", "omo"]],
      ["🧻", "Papel higiénico x4", "paquete", 10, "Hogar", ["papel"]], ["🧼", "Jabón de ropa", "unidad", 5, "Hogar", ["jabón"]],
    ];
    const t = ahora();
    await DB.guardar({
      productos: ej.map(([emoji, nombre, unidad, precio, categoria, sinonimos]) => ({
        id: DB.nuevoId(), nombre, emoji, unidad, precio_venta: precio, categoria, sinonimos,
        stock_minimo: 0, activo: true, updated_at: t, _pend: 1,
      })),
    });
    await recargar();
    programarSync();
    toast("Productos de ejemplo cargados. Revisa los precios.", "info");
    render();
  }

  // ================= CAJA =================
  function rangoPeriodo() {
    const ini = new Date(); ini.setHours(0, 0, 0, 0);
    const fin = new Date(ini); fin.setDate(fin.getDate() + 1);
    if (S.periodo === "ayer") { ini.setDate(ini.getDate() - 1); fin.setDate(fin.getDate() - 1); }
    if (S.periodo === "semana") ini.setDate(ini.getDate() - 6);
    if (S.periodo === "mes") ini.setDate(1);
    return [ini.toISOString(), fin.toISOString()];
  }

  const diaLocal = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const mesLocal = (d) => diaLocal(d).slice(0, 7);
  const diasDelMes = (d) => new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  const nombreMes = (m) => new Date(`${m}-15T12:00:00`).toLocaleDateString("es-BO", { month: "long", year: "numeric" });
  const costoTransporte = () => { const t = (S.gastos || GASTOS_INICIALES).transporte; return t && t.activo ? redondear(num(t.litros) * num(t.precio), 2) : 0; };

  // Gastos de un periodo: transporte (por día con compras) + parte diaria de los gastos fijos
  // (si se anotó el pago real de ese mes, se usa el real en vez del estimado) + otros gastos anotados.
  function gastosPeriodo(ini, fin) {
    const G = S.gastos || GASTOS_INICIALES;
    const validas = S.operaciones.filter((o) => !o.anulada);
    const fechasCompra = new Set(validas.filter((o) => o.tipo === "compra" && o.fecha >= ini && o.fecha < fin).map((o) => diaLocal(new Date(o.fecha))));
    const porDia = costoTransporte();
    const transporte = { dias: fechasCompra.size, porDia, total: redondear(fechasCompra.size * porDia, 2) };

    const idsFijos = new Set((G.fijos || []).map((f) => f.id));
    const pagos = validas.filter((o) => o.tipo === "gasto");
    const hasta = new Date(Math.min(new Date(fin).getTime(), (() => { const h = new Date(); h.setHours(24, 0, 0, 0); return h.getTime(); })()));
    const fijos = (G.fijos || []).filter((f) => f.nombre).map((f) => {
      let total = 0, reales = 0, dias = 0;
      for (let d = new Date(ini); d < hasta; d.setDate(d.getDate() + 1)) {
        const mes = mesLocal(d);
        const real = pagos.filter((o) => o.gasto_id === f.id && o.gasto_mes === mes).reduce((x, o) => x + num(o.total), 0);
        total += (real > 0 ? real : num(f.mensual)) / diasDelMes(d);
        if (real > 0) reales++;
        dias++;
      }
      return { id: f.id, nombre: f.nombre, total: redondear(total, 2), real: reales > 0 && reales === dias, mixto: reales > 0 && reales < dias };
    });
    const otros = pagos.filter((o) => (!o.gasto_id || !idsFijos.has(o.gasto_id)) && o.fecha >= ini && o.fecha < fin);
    const totalOtros = redondear(otros.reduce((x, o) => x + num(o.total), 0), 2);
    const total = redondear(transporte.total + fijos.reduce((x, f) => x + f.total, 0) + totalOtros, 2);
    return { transporte, fijos, otros: totalOtros, nOtros: otros.length, total };
  }

  function vCaja() {
    const [ini, fin] = rangoPeriodo();
    const ops = S.operaciones.filter((o) => o.fecha >= ini && o.fecha < fin);
    const validas = ops.filter((o) => !o.anulada);
    const ventas = validas.filter((o) => o.tipo === "venta");
    const compras = validas.filter((o) => o.tipo === "compra");
    const tv = ventas.reduce((s, o) => s + num(o.total), 0);
    const tc = compras.reduce((s, o) => s + num(o.total), 0);
    const idsCompra = new Set(compras.map((o) => o.id));
    const tMat = S.lineas.filter((l) => idsCompra.has(l.operacion_id) && esMat(prod(l.producto_id))).reduce((s, l) => s + num(l.subtotal), 0);
    const G = gastosPeriodo(ini, fin);
    const queda = tv - tc - G.total;

    const idsVenta = new Set(ventas.map((o) => o.id));
    const porProducto = new Map();
    for (const l of S.lineas) if (idsVenta.has(l.operacion_id) && num(l.cantidad) !== 0) {
      const x = porProducto.get(l.producto_id) || { cantidad: 0, total: 0 };
      x.cantidad += num(l.cantidad); x.total += num(l.subtotal);
      porProducto.set(l.producto_id, x);
    }
    const top = [...porProducto.entries()].sort((a, b) => b[1].total - a[1].total).slice(0, 5);
    const nombres = { hoy: "Hoy", ayer: "Ayer", semana: "7 días", mes: "Este mes" };

    return `
      <div class="chips">${Object.entries(nombres).map(([k, v]) => `<button class="chip ${S.periodo === k ? "activo" : ""}" data-a="periodo" data-v="${k}">${v}</button>`).join("")}</div>
      <div class="resumen">
        <div class="cuadro verde"><small>Ventas (${ventas.length})</small><b>${bs(tv)}</b></div>
        <div class="cuadro rojo"><small>Compras (${compras.length})</small><b>${bs(tc)}</b>${tMat ? `<small>materiales ${bs(tMat)}</small>` : ""}</div>
        <div class="cuadro naranja"><small>Gastos</small><b>${bs(G.total)}</b></div>
        <div class="cuadro ${queda >= 0 ? "azul" : "rojo"}"><small>Queda</small><b>${bs(queda)}</b></div>
      </div>
      <p class="sub centro">Queda = ventas − compras − gastos. Es aproximado: lo comprado que aún no se vendió cuenta como gasto.</p>
      <details class="panel detalle-gastos">
        <summary><b>Gastos del periodo: ${bs(G.total)}</b></summary>
        <div class="fila"><span>🚚 Transporte <small class="sub">${G.transporte.dias} día(s) con compras × ${bs(G.transporte.porDia)}</small></span><b>${bs(G.transporte.total)}</b></div>
        ${G.fijos.filter((f) => f.total > 0).map((f) => `<div class="fila"><span>🏠 ${esc(f.nombre)} <small class="sub">${f.real ? "pago real" : f.mixto ? "real + estimado" : "estimado"}</small></span><b>${bs(f.total)}</b></div>`).join("")}
        ${G.nOtros ? `<div class="fila"><span>🧾 Otros gastos <small class="sub">${G.nOtros}</small></span><b>${bs(G.otros)}</b></div>` : ""}
        <p class="sub">Los gastos fijos se reparten por día. Montos y transporte se cambian en ⚙️ Ajustes.</p>
      </details>
      <button class="btn sec ancho" data-a="nuevo-gasto">➕ Anotar gasto</button>
      ${top.length ? `<h2>Lo más vendido</h2><div class="lista">${top.map(([id, x]) => {
        const p = prod(id);
        return `<div class="fila"><span>${esc(p?.emoji || "")} ${esc(p?.nombre || "?")}</span><span>${cant(x.cantidad)} ${esc(p?.unidad || "")} · <b>${bs(x.total)}</b></span></div>`;
      }).join("")}</div>` : ""}
      <h2>Movimientos</h2>
      ${ops.length ? `<div class="lista">${ops.map(filaOperacion).join("")}</div>` : `<p class="vacio">No hay movimientos en este periodo.</p>`}`;
  }

  function modalGasto(op = null) {
    const fijos = ((S.gastos || GASTOS_INICIALES).fijos || []).filter((f) => f.nombre);
    const hoy = new Date(), antes = new Date(hoy.getFullYear(), hoy.getMonth() - 1, 15);
    const sel = op ? (op.gasto_id || "otro") : (fijos[0] ? fijos[0].id : "otro");
    const meses = [...new Set([mesLocal(hoy), mesLocal(antes), ...(op && op.gasto_mes ? [op.gasto_mes] : [])])];
    abrirModal(`
      <h2>${op ? "✏️ Editar gasto" : "➕ Anotar gasto"}</h2>
      <label>¿Qué gasto?<select id="g-fijo" data-ch="g-fijo">
        ${fijos.map((f) => `<option value="${esc(f.id)}" ${sel === f.id ? "selected" : ""}>${esc(f.nombre)}</option>`).join("")}
        <option value="otro" ${sel === "otro" ? "selected" : ""}>Otro gasto (reparación, etc.)</option>
      </select></label>
      <div class="dos">
        <label>Monto (${C.MONEDA})<input id="g-monto" inputmode="decimal" placeholder="0" value="${op ? cant(op.total) : ""}"></label>
        <label id="g-mes-caja" ${sel === "otro" ? "hidden" : ""}>¿De qué mes?<select id="g-mes">
          ${meses.map((m) => `<option value="${m}" ${op && op.gasto_mes === m ? "selected" : ""}>${esc(nombreMes(m))}</option>`).join("")}
        </select></label>
      </div>
      <label>Nota<input id="g-nota" placeholder="opcional" value="${esc(op ? op.nota || "" : "")}"></label>
      <p class="sub">El pago real de un gasto fijo reemplaza al monto estimado de ese mes.</p>
      <div class="acciones">
        <button class="btn sec" data-a="cerrar">Cancelar</button>
        <button class="btn" data-a="guardar-gasto" ${op ? `data-id="${op.id}"` : ""}>Guardar</button>
      </div>`);
    setTimeout(() => $("#g-monto")?.focus(), 50);
  }

  function editarOperacion(o) {
    if (o.tipo === "compra") return editarCompra(o);
    if (o.tipo === "gasto") return modalGasto(o);
    S.edOp = {
      opId: o.id, tipo: o.tipo, nota: o.nota || "",
      lineas: S.lineas.filter((l) => l.operacion_id === o.id && num(l.cantidad) !== 0).map((l) => ({
        lineaId: l.id, producto_id: l.producto_id, cantidad: cant(l.cantidad), precio: cant(l.precio_unitario), oferta_id: l.oferta_id || null,
      })),
    };
    pintarEdOp();
  }
  function pintarEdOp() {
    const E = S.edOp, venta = E.tipo === "venta";
    const opciones = (sel) => `<option value="" ${!sel ? "selected" : ""}>— Elegir —</option>` +
      vivos().filter((p) => !venta || !esMat(p)).map((p) => `<option value="${p.id}" ${sel === p.id ? "selected" : ""}>${esc(p.emoji || "")} ${esc(p.nombre)} (${esc(p.unidad)})</option>`).join("");
    const total = E.lineas.reduce((x, l) => x + num(l.cantidad) * num(l.precio), 0);
    abrirModal(`
      <h2>✏️ Editar ${venta ? "venta" : "ajuste de stock"}</h2>
      ${venta ? "" : `<p class="sub">Cantidad positiva = se sumó al stock; negativa = se restó.</p>`}
      <div class="lineas-editor">
        ${E.lineas.map((l, k) => `
          <div class="linea-ed">
            <select data-ch="eo-prod" data-k="${k}">${opciones(l.producto_id)}</select>
            <div class="${venta ? "tres" : "fila-b"}">
              <label>Cantidad${prod(l.producto_id) ? ` (${esc(prod(l.producto_id).unidad)})` : ""}<input inputmode="decimal" value="${esc(l.cantidad)}" data-in="eo-cant" data-k="${k}"></label>
              ${venta ? `<label>Precio (${C.MONEDA})<input inputmode="decimal" value="${esc(l.precio)}" data-in="eo-precio" data-k="${k}"></label>
              <span class="i-sub" id="eo-sub-${k}">${bs(num(l.cantidad) * num(l.precio))}</span>` : ""}
              <button class="quitar" data-a="eo-quitar" data-k="${k}" aria-label="Quitar">✕</button>
            </div>
            ${l.oferta_id ? `<small class="tag-of">🏷️ con descuento</small>` : ""}
          </div>`).join("")}
      </div>
      <button class="btn sec ancho" data-a="eo-agregar">➕ Otro producto</button>
      <label>Nota<input value="${esc(E.nota)}" data-in="eo-nota"></label>
      ${venta ? `<div class="total-grande" id="eo-total">${bs(total)}</div>` : ""}
      <div class="acciones">
        <button class="btn sec" data-a="cerrar">Cancelar</button>
        <button class="btn grande" data-a="eo-guardar">✓ Guardar cambios</button>
      </div>`, "alto");
  }
  function actualizarTotalEdOp(k) {
    const E = S.edOp, l = E.lineas[k];
    const sub = $(`#eo-sub-${k}`); if (sub) sub.textContent = bs(num(l.cantidad) * num(l.precio));
    const t = $("#eo-total"); if (t) t.textContent = bs(E.lineas.reduce((x, y) => x + num(y.cantidad) * num(y.precio), 0));
  }
  async function guardarEdOp() {
    const E = S.edOp, venta = E.tipo === "venta";
    const validas = E.lineas.filter((l) => l.producto_id && num(l.cantidad) !== 0);
    if (!validas.length) return toast(venta ? "La venta quedó vacía. Si no corresponde, mejor anúlala." : "Agrega al menos un producto", "error");
    if (venta && validas.some((l) => num(l.cantidad) < 0)) return toast("En una venta las cantidades deben ser positivas", "error");
    const op = S.operaciones.find((o) => o.id === E.opId);
    const items = validas.map((l) => ({
      lineaId: l.lineaId, producto_id: l.producto_id, cantidad: num(l.cantidad),
      precio_unitario: venta ? num(l.precio) : 0, subtotal: venta ? redondearBs(num(l.cantidad) * num(l.precio)) : 0,
      oferta_id: l.oferta_id || null,
    }));
    await actualizarOperacion(op, items, { nota: E.nota.trim() || null });
    S.edOp = null; cerrarModal(); toast(venta ? "Venta corregida ✓" : "Ajuste corregido ✓"); render();
  }

  function filaOperacion(o) {
    const lineas = S.lineas.filter((l) => l.operacion_id === o.id);
    const fijo = o.tipo === "gasto" && o.gasto_id ? ((S.gastos || GASTOS_INICIALES).fijos || []).find((f) => f.id === o.gasto_id) : null;
    const resumen = o.tipo === "gasto"
      ? `${fijo ? fijo.nombre : "Otro gasto"}${o.gasto_mes ? ` (${nombreMes(o.gasto_mes)})` : ""}`
      : o.tipo === "produccion" ? (o.nota || "")
      : lineas.filter((l) => num(l.cantidad) !== 0).map((l) => `${cant(l.cantidad)} ${prod(l.producto_id)?.nombre || "?"}${l.oferta_id ? " 🏷️" : ""}`).join(", ");
    const icono = { venta: "🟢", compra: "🔴", ajuste: "⚙️", gasto: "🟠", produccion: "🥗" }[o.tipo] || "•";
    const titulo = { produccion: "Preparación" }[o.tipo] || o.tipo[0].toUpperCase() + o.tipo.slice(1);
    return `<div class="fila ${o.anulada ? "anulada" : ""}">
      <div class="crece"><b>${icono} ${titulo}</b> · ${fechaCorta(o.fecha)} ${hora(o.fecha)}${o.anulada ? " · ANULADA" : ""}<br>
        <small>${esc(resumen)}${o.nota && o.tipo !== "produccion" ? ` · ${esc(o.nota)}` : ""}</small></div>
      <div class="derecha">${o.tipo !== "ajuste" ? `<b>${bs(o.total)}</b>` : ""}
        ${!o.anulada ? `<br>${o.tipo !== "produccion" ? `<button class="link" data-a="editar-op" data-id="${o.id}">Editar</button> · ` : ""}<button class="link rojo" data-a="anular" data-id="${o.id}">Anular</button>` : ""}</div>
    </div>`;
  }

  // ================= AJUSTES =================
  const textoTransporte = () => { const t = S.gastos.transporte; return t.activo ? `= ${bs(costoTransporte())} por cada día con compras` : "Desactivado"; };
  const actualizarTextoTransporte = () => { const el = $("#texto-transporte"); if (el) el.textContent = textoTransporte(); };
  const ejemploMargen = (c) => `costo ${bs(10)} → ${bs(precioSugerido(10, c))}`;

  function vAjustes() {
    const configurado = Sync.configurado();
    return `
      <h2>Sincronización</h2>
      <div class="panel">
        <p>Estado: <b>${esc(S.estadoSync.texto)}</b><br>
        Última vez: <b id="ultima-sync">…</b></p>
        ${!configurado ? `<p class="aviso">Falta configurar Supabase en el archivo config.js.</p>` : ""}
        ${S.sesion ? `
          <p>Cuenta: <b>${esc(S.sesion.email || "")}</b></p>
          <div class="acciones">
            <button class="btn sec" data-a="salir">Cerrar sesión</button>
            <button class="btn" data-a="sincronizar">🔄 Sincronizar ahora</button>
          </div>` : `
          <label>Correo<input id="l-email" type="email" autocomplete="username"></label>
          <label>Contraseña<input id="l-clave" type="password" autocomplete="current-password"></label>
          <button class="btn ancho" data-a="entrar" ${configurado ? "" : "disabled"}>Entrar</button>
          <p class="sub">Se necesita internet solo esta vez. Después la app funciona sin conexión.</p>`}
      </div>

      <h2>Gastos</h2>
      <div class="panel">
        <b>🚚 Transporte</b>
        <label class="check"><input type="checkbox" data-ch="transporte-activo" ${S.gastos.transporte.activo ? "checked" : ""}> Sumar transporte por cada día que se anotan compras</label>
        <div class="dos">
          <label>Litros de gasolina<input inputmode="decimal" value="${cant(S.gastos.transporte.litros)}" data-in="transporte" data-campo="litros"></label>
          <label>${C.MONEDA} por litro<input inputmode="decimal" value="${cant(S.gastos.transporte.precio)}" data-in="transporte" data-campo="precio"></label>
        </div>
        <p class="sub" id="texto-transporte">${textoTransporte()}</p>
        <hr>
        <b>🏠 Gastos fijos por mes</b>
        <p class="sub">Monto aproximado de cada mes. Cuando llegue la factura real, anótala en Caja → “Anotar gasto” y reemplaza al estimado de ese mes.</p>
        <div class="tabla-gastos">
          ${S.gastos.fijos.map((f, k) => `
          <input value="${esc(f.nombre)}" placeholder="Nombre" data-in="gasto-fijo" data-k="${k}" data-campo="nombre">
          <input inputmode="decimal" value="${num(f.mensual) ? cant(f.mensual) : ""}" placeholder="${C.MONEDA} / mes" data-in="gasto-fijo" data-k="${k}" data-campo="mensual">
          <button class="quitar" data-a="gasto-quitar" data-k="${k}" aria-label="Quitar">✕</button>`).join("")}
        </div>
        <button class="link" data-a="gasto-agregar">➕ Agregar gasto fijo</button>
      </div>

      <h2>Precios sugeridos</h2>
      <div class="panel">
        <p class="sub">Al anotar una compra, la app sugiere el precio de venta: costo ÷ (1 − merma) ÷ (1 − margen), redondeado. El margen es lo que ganas sobre el precio de venta. Se comparten con todos los dispositivos de la tienda.</p>
        <div class="tabla-margenes">
          <span></span><b>Margen %</b><b>Merma %</b>
          ${listaCategorias(false).map((c) => { const m = margenDe(c); return `
          <span>${esc(c)}<br><small class="sub" id="ej-${esc(c)}">${esc(ejemploMargen(c))}</small></span>
          <input inputmode="decimal" value="${cant(m.margen)}" data-in="margen" data-cat="${esc(c)}" data-campo="margen">
          <input inputmode="decimal" value="${cant(m.merma)}" data-in="margen" data-cat="${esc(c)}" data-campo="merma">`; }).join("")}
        </div>
        <button class="link" data-a="margenes-reset">Restablecer valores iniciales</button>
      </div>

      <h2>Este dispositivo</h2>
      <div class="panel">
        <label>Nombre<input value="${esc(S.dispositivo)}" data-in="dispositivo" placeholder="iPad, celular de mamá…"></label>
      </div>

      <h2>Datos</h2>
      <div class="panel">
        <button class="btn sec ancho" data-a="exportar">💾 Descargar copia de seguridad</button>
        ${!S.productos.length ? `<button class="btn sec ancho" data-a="ejemplos">Cargar productos de ejemplo</button>` : ""}
      </div>

      <h2>Instalar la app</h2>
      <div class="panel ayuda">
        <p><b>iPad / iPhone:</b> abrir en Safari → botón Compartir ⬆️ → “Agregar a pantalla de inicio”.</p>
        <p><b>Android:</b> abrir en Chrome → menú ⋮ → “Instalar app” o “Agregar a pantalla principal”.</p>
        <p>Úsala siempre desde el ícono de la pantalla de inicio: así los datos no se borran.</p>
      </div>
      <p class="sub centro">${esc(C.NOMBRE_TIENDA)} · versión ${window.VERSION_APP || ""}</p>`;
  }

  async function exportar() {
    const datos = {
      exportado: ahora(), dispositivo: S.dispositivo,
      productos: S.productos.map(({ _pend, ...r }) => r),
      operaciones: S.operaciones.map(({ _pend, ...r }) => r),
      lineas: S.lineas.map(({ _pend, ...r }) => r),
    };
    const blob = new Blob([JSON.stringify(datos, null, 1)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `tienda-copia-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
  }

  // ================= EVENTOS =================
  const acciones = {
    "cerrar": () => { S.prep = null; S.edOp = null; S.editor = null; cerrarModal(); },
    "cerrar-fondo": () => { if (!S.editor && !S.prep && !S.edOp) cerrarModal(); },
    "ir": (el) => { S.vista = el.dataset.v; render(); },
    "categoria": (el) => { S.categoria = el.dataset.v; render(); },

    // Vender
    "agregar": (el) => {
      const p = prod(el.dataset.id);
      if (!num(p.precio_venta)) { toast("Este producto no tiene precio. Ponlo en Productos.", "error"); return; }
      if (ofertaActiva(p)) return modalElegirPrecio(p);
      venderProducto(p, false);
    },
    "elegir-precio": (el) => { const p = prod(el.dataset.id); cerrarModal(); venderProducto(p, el.dataset.o === "1"); },
    "mas": (el) => {
      const it = S.carrito[el.dataset.k], p = prod(it.producto_id), paso = esDivisible(p) ? 0.5 : 1;
      const desc = !!it.oferta_id;
      if (desc && !cabeDescuento(p, descuentoEnCarrito(p) + paso, descuentoEnCarrito(p))) return;
      conStock(p, enCarrito(p.id) + paso, () => agregarAlCarrito(p, paso, desc));
    },
    "vender-igual": () => { const f = accionPendiente; accionPendiente = null; cerrarModal(); if (f) f(); },
    "menos": (el) => {
      const k = +el.dataset.k, it = S.carrito[k], p = prod(it.producto_id);
      it.cantidad = redondear(it.cantidad - (esDivisible(p) ? 0.5 : 1), 3);
      if (it.cantidad <= 0) S.carrito.splice(k, 1); else it.subtotal = redondearBs(it.cantidad * it.precio_unitario);
      render();
    },
    "quitar-item": (el) => { S.carrito.splice(+el.dataset.k, 1); render(); },
    "editar-item": (el) => modalCantidad(prod(S.carrito[el.dataset.k].producto_id), +el.dataset.k),
    "vaciar": () => { S.carrito = []; render(); },
    "cant-rapida": (el) => { $("#m-cant").value = cant(el.dataset.v); entradas["m-cant"]($("#m-cant")); },
    "monto-rapido": (el) => {
      const b = document.querySelector('[data-a="cant-ok"]');
      $("#m-cant").value = cant(redondear(num(el.dataset.v) / num(b.dataset.precio), 3));
      entradas["m-cant"]($("#m-cant"));
    },
    "cant-ok": (el) => {
      const p = prod(el.dataset.id), q = num($("#m-cant").value), desc = el.dataset.o === "1";
      if (el.dataset.k !== undefined) {
        const k = +el.dataset.k;
        if (q <= 0) { S.carrito.splice(k, 1); cerrarModal(); render(); return; }
        if (desc && !cabeDescuento(p, descuentoEnCarrito(p, k) + q, descuentoEnCarrito(p, k))) return;
        const aplicar = () => { Object.assign(S.carrito[k], { cantidad: q, subtotal: redondearBs(q * S.carrito[k].precio_unitario) }); render(); };
        cerrarModal(); conStock(p, enCarrito(p.id) - S.carrito[k].cantidad + q, aplicar); return;
      }
      if (q <= 0) return toast("Escribe una cantidad", "error");
      if (desc && !cabeDescuento(p, descuentoEnCarrito(p) + q, descuentoEnCarrito(p))) return;
      cerrarModal(); conStock(p, enCarrito(p.id) + q, () => agregarAlCarrito(p, q, desc));
    },
    "cobrar": () => modalCobrar(),
    "pago-rapido": (el) => { $("#m-pago").value = cant(el.dataset.v); mostrarCambio(); },
    "confirmar-venta": async () => {
      if (!S.carrito.length) return;
      const pago = num($("#m-pago")?.value) || null;
      await guardarOperacion("venta", S.carrito, { pago });
      S.carrito = [];
      cerrarModal();
      toast("Venta guardada ✓");
      render();
    },

    // Compras
    "grabar": () => empezarGrabacion(),
    "terminar-grab": () => terminarGrabacion(),
    "cancelar-grab": () => { clearInterval(relojGrabacion); Grabadora.cancelar(); render(); },
    "compra-manual": () => abrirEditor(null),
    "compra-material": (el) => {
      // Registrar la compra de un material ya existente, con su precio y cantidad
      S.editor = { audioId: null, transcripcion: "", nota: "", lineas: [{ ...lineaVacia(), producto_id: el.dataset.id }], conBlob: false };
      pintarEditor();
    },
    "revisar": (el) => abrirEditor(S.audios.find((a) => a.id === el.dataset.id)),
    "manual-audio": (el) => {
      const a = S.audios.find((x) => x.id === el.dataset.id);
      abrirEditor({ ...a, borrador: null });
    },
    "ed-agregar": () => { S.editor.lineas.push(lineaVacia()); pintarEditor(); },
    "ed-quitar": (el) => { S.editor.lineas.splice(+el.dataset.k, 1); if (!S.editor.lineas.length) S.editor.lineas.push(lineaVacia()); pintarEditor(); },
    "ed-guardar": () => guardarCompra(),
    "ed-volver": () => pintarEditor(),
    "ed-guardar-final": () => {
      const si = new Set([...document.querySelectorAll("[data-anterior]")].filter((c) => c.checked && !c.disabled).map((c) => c.dataset.anterior));
      guardarCompra(si);
    },
    "ed-usar-precio": (el) => {
      const k = +el.dataset.k, v = cant(el.dataset.v);
      S.editor.lineas[k].precio = v;
      const i = $(`#ed-precio-${k}`); if (i) i.value = v;
      actualizarLineaEditor(k);
    },
    "margenes-reset": async () => { S.margenes = JSON.parse(JSON.stringify(MARGENES_INICIALES)); await guardarAjuste("margenes", S.margenes); programarSync(); render(); toast("Márgenes restablecidos"); },
    "ed-descartar": async () => {
      if (!confirm("¿Borrar este audio sin guardar la compra?")) return;
      await DB.borrar("audios", S.editor.audioId);
      S.editor = null; cerrarModal(); await recargar(); render();
    },

    // Productos
    "nuevo-prod": () => modalProducto(null),
    "nuevo-material": () => modalProducto(null, true),
    "nuevo-propio": () => abrirPreparacion(null),
    "preparar": (el) => abrirPreparacion(prod(el.dataset.id)),
    "pr-agregar": () => { S.prep.ingredientes.push({ producto_id: "", cantidad: "" }); pintarPrep(); },
    "pr-quitar": (el) => { S.prep.ingredientes.splice(+el.dataset.k, 1); if (!S.prep.ingredientes.length) S.prep.ingredientes.push({ producto_id: "", cantidad: "" }); pintarPrep(); },
    "pr-usar": (el) => { S.prep.precio = cant(el.dataset.v); const i = $("#pr-precio"); if (i) i.value = S.prep.precio; actualizarPrep(); },
    "pr-guardar": () => guardarPrep(),
    "ver-materiales": (el) => { S.verMateriales = el.dataset.v === "1"; S.filtro = ""; render(); },
    "falta": async (el) => {
      const p = prod(el.dataset.id);
      await guardarProducto({ ...p, falta: !p.falta });
      await recargar(); programarSync(); render();
      toast(p.falta ? `${p.nombre}: ya no falta` : `${p.nombre} anotado en “Falta comprar”`);
    },
    "editar-prod": (el) => modalProducto(prod(el.dataset.id)),
    "elegir-emoji": (el) => {
      document.querySelectorAll(".em").forEach((b) => b.classList.remove("activo"));
      el.classList.add("activo");
      $("#p-emoji").value = el.dataset.v;
    },
    "guardar-prod": (el) => guardarProdDesdeModal(el.dataset.id),
    "eliminar-prod": (el) => eliminarProducto(el.dataset.id),
    "usar-precio-prod": (el) => { $("#p-precio").value = cant(el.dataset.v); vistaPreviaDescuento(); },
    "quitar-oferta": () => { $("#o-cant").value = ""; $("#o-valor").value = ""; vistaPreviaDescuento(); },
    "contar": (el) => modalContar(prod(el.dataset.id)),
    "contar-ok": async (el) => {
      const p = prod(el.dataset.id);
      const texto = $("#c-real").value;
      if (texto.trim() === "") return toast("Escribe cuánto hay", "error");
      const dif = redondear(num(texto) - stockDe(p.id), 3);
      if (dif !== 0) await guardarOperacion("ajuste", [{ producto_id: p.id, cantidad: dif, precio_unitario: 0, subtotal: 0 }], { nota: $("#c-nota").value || "conteo" });
      cerrarModal(); toast("Stock corregido ✓"); render();
    },
    "ejemplos": () => cargarEjemplos(),

    // Caja
    "nuevo-gasto": () => modalGasto(),
    "editar-op": (el) => editarOperacion(S.operaciones.find((o) => o.id === el.dataset.id)),
    "eo-agregar": () => { S.edOp.lineas.push({ producto_id: "", cantidad: "", precio: "" }); pintarEdOp(); },
    "eo-quitar": (el) => { S.edOp.lineas.splice(+el.dataset.k, 1); pintarEdOp(); },
    "eo-guardar": () => guardarEdOp(),
    "guardar-gasto": async (el) => {
      const monto = num($("#g-monto").value);
      if (monto <= 0) return toast("Escribe el monto", "error");
      const sel = $("#g-fijo").value;
      const fijo = sel !== "otro";
      const datos = { total: monto, nota: $("#g-nota").value.trim() || null, gasto_id: fijo ? sel : null, gasto_mes: fijo ? $("#g-mes").value : null };
      if (el.dataset.id) await actualizarOperacion(S.operaciones.find((o) => o.id === el.dataset.id), [], datos);
      else await guardarOperacion("gasto", [], datos);
      cerrarModal(); toast(el.dataset.id ? "Gasto corregido ✓" : "Gasto anotado ✓"); render();
    },
    "gasto-agregar": () => { S.gastos.fijos.push({ id: DB.nuevoId(), nombre: "", mensual: 0 }); guardarGastosLuego(); render(); },
    "gasto-quitar": (el) => {
      const f = S.gastos.fijos[+el.dataset.k];
      if (f.nombre && !confirm(`¿Quitar el gasto fijo “${f.nombre}”?`)) return;
      S.gastos.fijos.splice(+el.dataset.k, 1); guardarGastosLuego(); render();
    },
    "periodo": (el) => { S.periodo = el.dataset.v; render(); },
    "anular": async (el) => {
      const o = S.operaciones.find((x) => x.id === el.dataset.id);
      if (!confirm(`¿Anular esta ${o.tipo} de ${bs(o.total)}?`)) return;
      await DB.guardar({ operaciones: [{ ...o, anulada: true, updated_at: ahora(), _pend: 1 }] });
      await recargar(); programarSync(); toast("Anulada"); render();
    },

    // Ajustes
    "entrar": async () => {
      if (!navigator.onLine) return toast("Necesitas internet para entrar la primera vez", "error");
      try {
        const u = await Sync.iniciarSesion($("#l-email").value.trim(), $("#l-clave").value);
        S.sesion = { email: u.email };
        toast("Sesión iniciada ✓");
        render();
        sincronizar();
      } catch (e) { toast(e.message, "error"); }
    },
    "salir": async () => {
      const pend = await contarPendientes();
      if (pend && !confirm(`Hay ${pend} datos sin subir. Si cierras sesión no se subirán hasta que vuelvas a entrar. ¿Seguir?`)) return;
      await Sync.cerrarSesion(); S.sesion = null; render();
    },
    "sincronizar": () => sincronizar(false),
    "exportar": () => exportar(),
  };

  const entradas = {
    "filtro": (el) => {
      S.filtro = el.value;
      const pos = el.selectionStart;
      render();
      const nuevo = document.querySelector('[data-in="filtro"]');
      nuevo.focus(); nuevo.setSelectionRange(pos, pos);
    },
    "m-cant": (el) => {
      const b = document.querySelector('[data-a="cant-ok"]');
      const q = num(el.value);
      $("#m-calc").textContent = q ? `= ${bs(q * num(b.dataset.precio))}` : "";
    },
    "m-pago": () => mostrarCambio(),
    "o-prev": () => vistaPreviaDescuento(),
    "ed-nombre": (el) => { S.editor.lineas[el.dataset.k].nombre_nuevo = el.value; },
    "ed-cant": (el) => { S.editor.lineas[el.dataset.k].cantidad = el.value; actualizarLineaEditor(+el.dataset.k); },
    "ed-costo": (el) => { S.editor.lineas[el.dataset.k].costo = el.value; actualizarLineaEditor(+el.dataset.k); },
    "transporte": (el) => { S.gastos.transporte[el.dataset.campo] = Math.max(0, num(el.value)); guardarGastosLuego(); actualizarTextoTransporte(); },
    "gasto-fijo": (el) => {
      const f = S.gastos.fijos[+el.dataset.k];
      f[el.dataset.campo] = el.dataset.campo === "mensual" ? Math.max(0, num(el.value)) : el.value;
      guardarGastosLuego();
    },
    "eo-cant": (el) => { S.edOp.lineas[+el.dataset.k].cantidad = el.value; actualizarTotalEdOp(+el.dataset.k); },
    "eo-precio": (el) => { S.edOp.lineas[+el.dataset.k].precio = el.value; actualizarTotalEdOp(+el.dataset.k); },
    "eo-nota": (el) => { S.edOp.nota = el.value; },
    "pr-nombre": (el) => { S.prep.nombre = el.value; },
    "pr-cant": (el) => { S.prep.ingredientes[+el.dataset.k].cantidad = el.value; actualizarPrep(+el.dataset.k); },
    "pr-rinde": (el) => { S.prep.rinde = el.value; actualizarPrep(); },
    "pr-precio": (el) => { S.prep.precio = el.value; actualizarPrep(); },
    "ed-precio": (el) => { S.editor.lineas[el.dataset.k].precio = el.value; actualizarLineaEditor(+el.dataset.k); },
    "margen": (el) => {
      const M = S.margenes, cat = el.dataset.cat;
      M[cat] = { ...(M[cat] || margenDe(cat)), [el.dataset.campo]: Math.min(90, Math.max(0, num(el.value))) };
      guardarMargenesLuego();
      const ej = $(`#ej-${CSS.escape(cat)}`); if (ej) ej.textContent = ejemploMargen(cat);
    },
    "ed-nota": (el) => { S.editor.nota = el.value; },
    "dispositivo": (el) => { S.dispositivo = el.value.trim(); DB.escribirMeta("dispositivo", S.dispositivo); },
  };

  const cambios = {
    "ed-prod": (el) => {
      const l = S.editor.lineas[el.dataset.k];
      l.producto_id = el.value;
      if (el.value && el.value !== "nuevo") {
        const p = prod(el.value);
        l.unidad = p.unidad; l.categoria = p.categoria || "Otros";
        l.precio = num(p.precio_venta) ? cant(p.precio_venta) : "";
      }
      pintarEditor();
    },
    "ed-unidad": (el) => { S.editor.lineas[el.dataset.k].unidad = el.value; actualizarLineaEditor(+el.dataset.k); },
    "ed-cat": (el) => { S.editor.lineas[el.dataset.k].categoria = el.value; pintarEditor(); },
    "poco-stock": (el) => { S.soloPocoStock = el.checked; render(); },
    "eo-prod": (el) => {
      const l = S.edOp.lineas[+el.dataset.k], p = prod(el.value);
      if (l.producto_id !== el.value) { l.oferta_id = null; if (S.edOp.tipo === "venta" && p) l.precio = cant(p.precio_venta); }
      l.producto_id = el.value; pintarEdOp();
    },
    "pr-ing": (el) => { S.prep.ingredientes[+el.dataset.k].producto_id = el.value; pintarPrep(); },
    "pr-unidad": (el) => { S.prep.unidad = el.value; pintarPrep(); },
    "p-mat": (el) => { document.querySelector(".caja-modal").classList.toggle("es-mat", el.checked); },
    "transporte-activo": (el) => { S.gastos.transporte.activo = el.checked; guardarGastosLuego(); actualizarTextoTransporte(); },
    "g-fijo": (el) => { S.gastos_sel = el.value; $("#g-mes-caja").hidden = el.value === "otro"; },
    "o-prev": () => { const u = $("#o-u"); if (u) u.textContent = $("#p-unidad").value; vistaPreviaDescuento(); },
  };

  function actualizarLineaEditor(k) {
    const l = S.editor.lineas[k];
    const d = $(`#ed-der-${k}`);
    if (d) d.innerHTML = derivadoLinea(l);
    const sg = $(`#ed-sug-${k}`);
    if (sg) sg.innerHTML = sugerenciaLinea(l, k);
    const u = $(`#ed-u-${k}`);
    if (u) u.textContent = unidadLinea(l);
    $("#ed-total").textContent = bs(totalEditor());
  }

  document.addEventListener("click", (e) => {
    const tab = e.target.closest(".tabs button");
    if (tab) { S.vista = tab.dataset.vista; S.filtro = ""; render(); window.scrollTo(0, 0); return; }
    if (e.target.closest("#sync")) { sincronizar(false); return; }
    const el = e.target.closest("[data-a]");
    if (el && acciones[el.dataset.a]) { e.preventDefault(); acciones[el.dataset.a](el, e); }
  });
  document.addEventListener("input", (e) => {
    const el = e.target.closest("[data-in]");
    if (el && entradas[el.dataset.in]) entradas[el.dataset.in](el);
  });
  document.addEventListener("change", (e) => {
    const el = e.target.closest("[data-ch]");
    if (el && cambios[el.dataset.ch]) cambios[el.dataset.ch](el);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.id === "m-cant") acciones["cant-ok"](document.querySelector('[data-a="cant-ok"]'));
  });

  // ================= INICIO =================
  async function iniciar() {
    $("#titulo").textContent = C.NOMBRE_TIENDA;
    document.title = C.NOMBRE_TIENDA;
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    await DB.abrir();
    // Antes (v1.3.0) los márgenes se guardaban solo en este dispositivo: pasarlos a la tabla compartida.
    const viejos = await DB.leerMeta("margenes", null);
    if (viejos && !(await DB.uno("ajustes", "margenes"))) await guardarAjuste("margenes", viejos);
    if (viejos) await DB.guardar({ meta: [{ clave: "margenes", valor: null }] });
    S.dispositivo = await DB.leerMeta("dispositivo", /iPad|Macintosh/.test(navigator.userAgent) && "ontouchend" in document ? "iPad" : "Celular");
    const sesion = await DB.leerMeta("sesion");
    S.sesion = sesion ? { email: sesion.email } : null;
    await recargar();
    render();

    const ult = async () => {
      const u = await DB.leerMeta("ultima_sync");
      const el = $("#ultima-sync");
      if (el) el.textContent = u ? `${fechaCorta(u)} ${hora(u)}` : "nunca";
    };
    new MutationObserver(ult).observe($("#vista"), { childList: true });

    window.addEventListener("online", () => { actualizarIndicador(); sincronizar(true); });
    window.addEventListener("offline", actualizarIndicador);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) sincronizar(true); });
    setInterval(() => sincronizar(true), (C.MINUTOS_SYNC || 2) * 60 * 1000);
    sincronizar(true);
  }

  window.App = { S, recargar, render }; // para pruebas
  iniciar();

  // Registro del service worker (antes estaba en index.html; se movió aquí por la Content-Security-Policy).
  if ("serviceWorker" in navigator) {
    let recargado = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (recargado) return;
      recargado = true;
      location.reload();
    });
    navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then((reg) => {
      // Buscar actualizaciones cada 15 minutos y al volver a la app.
      const revisar = () => { if (navigator.onLine) reg.update().catch(() => {}); };
      setInterval(revisar, 15 * 60 * 1000);
      document.addEventListener("visibilitychange", () => { if (!document.hidden) revisar(); });
    }).catch(() => {});
  }
})();
