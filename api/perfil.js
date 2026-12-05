// /api/perfil — àrea privada (una sola funció per no passar del límit de Vercel).
// Accions (POST, JSON {accio, ...}): entrar · codi · contrasenya · jo · sortir · admin-contrasenya
import { supaReady, rest } from "../lib/supa.js";
import { emailReady, sendMail } from "../lib/email.js";
import { normDni, validDni, hashPass, checkPass, emailsFor, maskEmail, newCode, codeRecent, useCode, newSession, sessionDni, endSession, profile, knownDni } from "../lib/perfil.js";

const SUPA = () => (process.env.SUPABASE_URL || "https://dofujojcmeuqokjfstjx.supabase.co").replace(/\/+$/, "");
const ANON = () => process.env.SUPABASE_ANON_KEY || "sb_publishable_uchtC1tX2giZKj4WtpC8gg_m1VzyjNo";
const bearer = (req) => String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
const NO = "DNI o contrasenya incorrectes.";

async function isAdmin(token) {
  const r = await fetch(`${SUPA()}/rest/v1/rpc/is_admin`, { method: "POST", headers: { apikey: ANON(), Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: "{}" });
  return r.ok && (await r.json()) === true;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "Mètode no permès" });
  if (!supaReady()) return res.status(503).json({ error: "L'àrea privada encara no està activada." });
  const d = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
  const dni = normDni(d.dni);
  try {
    switch (d.accio) {
      case "entrar": {
        if (!validDni(dni) || !d.contrasenya) return res.status(400).json({ error: NO });
        const p = (await rest(`perfils?select=*&dni=eq.${encodeURIComponent(dni)}`))[0];
        if (p && p.bloquejat_fins && new Date(p.bloquejat_fins) > new Date()) return res.status(429).json({ error: "Massa intents. Torna-ho a provar d'aquí a 15 minuts o recupera la contrasenya." });
        // Mateixa resposta tant si el DNI no existeix com si encara no té contrasenya (no es revela qui és del club)
        if (!p || !p.pass_hash) return res.status(401).json({ error: NO + " Si és el primer cop, crea la contrasenya." });
        if (!checkPass(d.contrasenya, p.pass_hash)) {
          const n = (p.intents || 0) + 1;
          await rest(`perfils?dni=eq.${encodeURIComponent(dni)}`, { method: "PATCH", body: { intents: n, bloquejat_fins: n >= 8 ? new Date(Date.now() + 15 * 60e3).toISOString() : null } });
          return res.status(401).json({ error: NO });
        }
        await rest(`perfils?dni=eq.${encodeURIComponent(dni)}`, { method: "PATCH", body: { intents: 0, bloquejat_fins: null } });
        return res.status(200).json({ token: await newSession(dni) });
      }
      case "codi": { // envia un codi per crear o recuperar la contrasenya
        const generic = { ok: true, msg: "Si aquest DNI està registrat al club, rebràs un codi al correu que tenim." };
        if (!validDni(dni)) return res.status(400).json({ error: "Escriu el DNI o número de llicència." });
        if (!emailReady()) return res.status(503).json({ error: "L'enviament de correus encara no està configurat. Demana la contrasenya al club." });
        const emails = await emailsFor(dni);
        // La resposta és sempre la mateixa: no es revela si el DNI existeix ni quin correu té
        if (!emails.length) return res.status(200).json(generic);
        if (await codeRecent(dni)) return res.status(200).json(generic);
        const code = await newCode(dni);
        await sendMail({
          to: emails[0], subject: `Codi d'accés: ${code} · Escola de Ciclisme Isaac Gálvez`,
          text: `El teu codi per crear o recuperar la contrasenya de «El meu perfil» és: ${code}\n\nCaduca en 15 minuts. Si no l'has demanat tu, ignora aquest correu.`,
          html: `<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;padding:24px;color:#1a0a12"><h2 style="margin:0 0 12px">El meu perfil · Escola de Ciclisme Isaac Gálvez</h2><p>El teu codi per crear o recuperar la contrasenya és:</p><p style="font-size:34px;font-weight:900;letter-spacing:8px;color:#c4207a;margin:18px 0">${code}</p><p style="color:#6b3a55;font-size:13px">Caduca en 15 minuts. Si no l'has demanat tu, pots ignorar aquest correu.</p></div>`,
        });
        return res.status(200).json(generic);
      }
      case "contrasenya": { // codi + contrasenya nova → entra
        const pass = String(d.contrasenya || "");
        if (!validDni(dni)) return res.status(400).json({ error: "Escriu el DNI o número de llicència." });
        if (pass.length < 6) return res.status(400).json({ error: "La contrasenya ha de tenir almenys 6 caràcters." });
        if (!(await useCode(dni, d.codi))) return res.status(401).json({ error: "El codi no és correcte o ha caducat. Demana'n un de nou." });
        const emails = await emailsFor(dni);
        await rest("perfils", { method: "POST", prefer: "resolution=merge-duplicates,return=minimal",
          body: { dni, email: emails[0] || null, pass_hash: hashPass(pass), intents: 0, bloquejat_fins: null, updated_at: new Date().toISOString() } });
        return res.status(200).json({ token: await newSession(dni) });
      }
      case "jo": {
        const who = await sessionDni(bearer(req));
        if (!who) return res.status(401).json({ error: "Sessió caducada" });
        return res.status(200).json(await profile(who));
      }
      case "sortir": { const t = bearer(req); if (t) await endSession(t).catch(() => {}); return res.status(200).json({ ok: true }); }
      case "admin-contrasenya": { // l'administrador posa una contrasenya a un DNI
        if (!(await isAdmin(bearer(req)).catch(() => false))) return res.status(401).json({ error: "Només l'administrador" });
        if (!validDni(dni) || String(d.contrasenya || "").length < 6) return res.status(400).json({ error: "DNI i contrasenya (mínim 6) obligatoris" });
        const emails = await emailsFor(dni);
        await rest("perfils", { method: "POST", prefer: "resolution=merge-duplicates,return=minimal",
          body: { dni, email: emails[0] || null, pass_hash: hashPass(d.contrasenya), intents: 0, bloquejat_fins: null, updated_at: new Date().toISOString() } });
        return res.status(200).json({ ok: true });
      }
      default: return res.status(400).json({ error: "Acció desconeguda" });
    }
  } catch (e) {
    console.error("perfil", e);
    return res.status(500).json({ error: String(e.message || "").includes("perfil") ? "Falta executar supabase-perfil.sql" : "Error del servidor" });
  }
}
