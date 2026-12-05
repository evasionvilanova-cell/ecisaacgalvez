// POST /api/soci-email {id} — envia el carnet per correu. Només per a l'administrador (amb la seva sessió).
import { supaReady, rest } from "../lib/supa.js";
import { emailReady, sendCarnet, siteFrom } from "../lib/email.js";

const SUPA = () => (process.env.SUPABASE_URL || "https://dofujojcmeuqokjfstjx.supabase.co").replace(/\/+$/, "");
const ANON = () => process.env.SUPABASE_ANON_KEY || "sb_publishable_uchtC1tX2giZKj4WtpC8gg_m1VzyjNo";

async function isAdmin(token) {
  if (!token) return false;
  const r = await fetch(`${SUPA()}/rest/v1/rpc/is_admin`, {
    method: "POST", headers: { apikey: ANON(), Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: "{}",
  });
  return r.ok && (await r.json()) === true;
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Mètode no permès" });
  if (!emailReady() || !supaReady()) return res.status(503).json({ error: "El correu automàtic no està configurat", noEmail: true });
  const token = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!(await isAdmin(token).catch(() => false))) return res.status(401).json({ error: "Només l'administrador" });
  const d = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
  if (!/^[0-9a-f-]{36}$/i.test(String(d.id || ""))) return res.status(400).json({ error: "Soci no vàlid" });
  const s = (await rest(`socis?select=*&id=eq.${d.id}`))[0];
  if (!s || s.estat !== "Actiu") return res.status(409).json({ error: "El soci no està actiu" });
  try { await sendCarnet(s, siteFrom(req)); return res.status(200).json({ ok: true, to: s.email }); }
  catch (e) { console.error(e); return res.status(500).json({ error: "No s'ha pogut enviar el correu: " + e.message }); }
}
