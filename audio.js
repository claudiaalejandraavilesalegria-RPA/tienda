// =====================================================================
//  Grabación de audio en WAV (16 kHz, mono). Funciona sin internet
//  en iPad (Safari) y Android (Chrome), y Gemini lo entiende directo.
// =====================================================================
(function () {
  const FRECUENCIA = 16000;
  let estado = null;

  async function empezar() {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
    });
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const ctx = new Ctx();
    await ctx.resume();
    const fuente = ctx.createMediaStreamSource(stream);
    const proc = ctx.createScriptProcessor(4096, 1, 1);
    const trozos = [];
    proc.onaudioprocess = (e) => trozos.push(new Float32Array(e.inputBuffer.getChannelData(0)));
    fuente.connect(proc);
    proc.connect(ctx.destination);
    estado = { stream, ctx, fuente, proc, trozos, inicio: Date.now() };
  }

  function segundos() {
    return estado ? Math.floor((Date.now() - estado.inicio) / 1000) : 0;
  }

  async function terminar() {
    if (!estado) return null;
    const { stream, ctx, fuente, proc, trozos, inicio } = estado;
    estado = null;
    fuente.disconnect(); proc.disconnect();
    stream.getTracks().forEach((t) => t.stop());
    const frecuenciaOriginal = ctx.sampleRate;
    await ctx.close();

    let largo = 0;
    for (const t of trozos) largo += t.length;
    const todo = new Float32Array(largo);
    let pos = 0;
    for (const t of trozos) { todo.set(t, pos); pos += t.length; }

    const muestras = reducir(todo, frecuenciaOriginal, FRECUENCIA);
    return { blob: aWav(muestras, FRECUENCIA), segundos: Math.round((Date.now() - inicio) / 1000) };
  }

  function cancelar() {
    if (!estado) return;
    estado.fuente.disconnect(); estado.proc.disconnect();
    estado.stream.getTracks().forEach((t) => t.stop());
    estado.ctx.close();
    estado = null;
  }

  function reducir(datos, desde, hasta) {
    if (hasta >= desde) return datos;
    const razon = desde / hasta;
    const salida = new Float32Array(Math.floor(datos.length / razon));
    for (let i = 0; i < salida.length; i++) {
      const a = Math.floor(i * razon), b = Math.min(Math.floor((i + 1) * razon), datos.length);
      let suma = 0;
      for (let j = a; j < b; j++) suma += datos[j];
      salida[i] = suma / Math.max(1, b - a);
    }
    return salida;
  }

  function aWav(muestras, frecuencia) {
    const buffer = new ArrayBuffer(44 + muestras.length * 2);
    const v = new DataView(buffer);
    const txt = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    txt(0, "RIFF"); v.setUint32(4, 36 + muestras.length * 2, true); txt(8, "WAVE");
    txt(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, frecuencia, true); v.setUint32(28, frecuencia * 2, true);
    v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    txt(36, "data"); v.setUint32(40, muestras.length * 2, true);
    let o = 44;
    for (let i = 0; i < muestras.length; i++, o += 2) {
      const s = Math.max(-1, Math.min(1, muestras[i]));
      v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
    return new Blob([buffer], { type: "audio/wav" });
  }

  function aBase64(blob) {
    return new Promise((ok, mal) => {
      const r = new FileReader();
      r.onload = () => ok(String(r.result).split(",")[1]);
      r.onerror = () => mal(r.error);
      r.readAsDataURL(blob);
    });
  }

  window.Grabadora = { empezar, terminar, cancelar, segundos, aBase64, grabando: () => !!estado };
})();
