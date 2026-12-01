// =====================================================================
//  CONFIGURACIÓN: rellena estos dos valores con los de tu proyecto.
//  Supabase > Project Settings > API
//    - Project URL      -> SUPABASE_URL
//    - anon public key  -> SUPABASE_ANON_KEY  (es pública, no es secreta)
//  La clave de Gemini NUNCA va aquí: va como secreto en la Edge Function.
// =====================================================================
window.CONFIG = {
  SUPABASE_URL: "https://ngngobeqrzexzfiqefva.supabase.co",
  SUPABASE_ANON_KEY: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im5nbmdvYmVxcnpleHpmaXFlZnZhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU5NTk1MTMsImV4cCI6MjExMTUzNTUxM30.26LDIL40P7qxJ562GsLVx2Mt5bnrSW_wZ2XFrOPVIC0",
  NOMBRE_TIENDA: "El Toro Español",
  MONEDA: "Bs",
  // Cada cuántos minutos intenta sincronizar si hay internet
  MINUTOS_SYNC: 2,
};
// Versión de la app (se muestra en Ajustes). Sube este número con cada publicación.
window.VERSION_APP = "1.5.4";
