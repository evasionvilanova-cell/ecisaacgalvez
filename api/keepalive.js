// GET /api/keepalive — Vercel la crida cada dia (vercel.json → crons) per fer una consulta
// petita a Supabase. Així el projecte gratuït no es posa en pausa per inactivitat.
const URL_ = (process.env.SUPABASE_URL || "https://dofujojcmeuqokjfstjx.supabase.co").replace(/\/+$/, "");
const KEY = process.env.SUPABASE_ANON_KEY || "sb_publishable_uchtC1tX2giZKj4WtpC8gg_m1VzyjNo"; // clau pública

export default async function handler(req, res) {
  try {
    const r = await fetch(`${URL_}/rest/v1/config?select=key&limit=1`, { headers: { apikey: KEY } });
    res.setHeader("Cache-Control", "no-store");
    return res.status(r.ok ? 200 : 502).json({ ok: r.ok, status: r.status, at: new Date().toISOString() });
  } catch (e) {
    return res.status(502).json({ ok: false, error: String(e.message || e) });
  }
}
