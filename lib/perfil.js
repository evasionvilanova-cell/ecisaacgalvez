// Àrea privada «El meu perfil»: accés amb DNI (= número de llicència) + contrasenya.
// La contrasenya es crea/recupera amb un codi que s'envia al correu que el club té registrat.
import crypto from "node:crypto";
import { rest } from "./supa.js";

export const normDni = (v) => String(v || "").toUpperCase().replace(/[^0-9A-Z]/g, "").slice(0, 20);
export const validDni = (d) => /^[0-9A-Z]{5,20}$/.test(d);
const sha = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");
const enc = encodeURIComponent;

export function hashPass(p) {
  const salt = crypto.randomBytes(16);
  const h = crypto.scryptSync(String(p), salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString("base64")}$${h.toString("base64")}`;
}
export function checkPass(p, stored) {
  const [alg, s, h] = String(stored || "").split("$");
  if (alg !== "scrypt" || !s || !h) return false;
  const got = crypto.scryptSync(String(p), Buffer.from(s, "base64"), 32, { N: 16384, r: 8, p: 1 });
  const want = Buffer.from(h, "base64");
  return want.length === got.length && crypto.timingSafeEqual(got, want);
}

// Correu de confiança per enviar el codi d'accés d'aquest DNI. Ordre de prioritat:
//  1) el correu de la família que l'admin ha posat a la fitxa del corredor
//  2) el correu del compte ja creat
//  3) el correu del soci ACTIU més antic (mai una sol·licitud pública sense verificar)
// Així ningú pot fer-se soci amb el DNI d'un altre i rebre els codis al seu correu.
const okEmail = (e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(e || "").trim());
export async function emailsFor(dni) {
  const q = `dni=eq.${enc(dni)}`;
  const c = await rest(`corredors?select=email&${q}&email=not.is.null&order=created_at.asc`).catch(() => []);
  const ce = c.map((r) => String(r.email).trim().toLowerCase()).filter(okEmail);
  if (ce.length) return [ce[0]];
  const p = (await rest(`perfils?select=email&${q}`).catch(() => []))[0];
  if (p && okEmail(p.email)) return [String(p.email).trim().toLowerCase()];
  const s = await rest(`socis?select=email&${q}&estat=eq.Actiu&order=created_at.asc`).catch(() => []);
  const se = s.map((r) => String(r.email).trim().toLowerCase()).filter(okEmail);
  return se.length ? [se[0]] : [];
}

export const maskEmail = (e) => e.replace(/^(.)(.*)(.@)/, (m, a, b, c) => a + "*".repeat(Math.min(6, b.length)) + c);

// Evita enviar codis en ràfega al mateix correu: màxim 1 per minut i DNI
export async function codeRecent(dni) {
  const r = (await rest(`perfil_codis?select=expira&dni=eq.${enc(dni)}`).catch(() => []))[0];
  return !!r && new Date(r.expira).getTime() - Date.now() > 14 * 60e3;
}
export async function newCode(dni) {
  const code = String(crypto.randomInt(0, 1e6)).padStart(6, "0");
  await rest("perfil_codis", { method: "POST", prefer: "resolution=merge-duplicates,return=minimal",
    body: { dni, codi_hash: sha(dni + ":" + code), expira: new Date(Date.now() + 15 * 60e3).toISOString(), intents: 0 } });
  return code;
}

export async function useCode(dni, code) {
  const r = (await rest(`perfil_codis?select=*&dni=eq.${enc(dni)}`))[0];
  if (!r || new Date(r.expira) < new Date() || r.intents >= 5) return false;
  if (r.codi_hash !== sha(dni + ":" + String(code).trim())) {
    await rest(`perfil_codis?dni=eq.${enc(dni)}`, { method: "PATCH", body: { intents: r.intents + 1 } });
    return false;
  }
  await rest(`perfil_codis?dni=eq.${enc(dni)}`, { method: "DELETE" });
  return true;
}

export async function newSession(dni) {
  const token = crypto.randomBytes(32).toString("base64url");
  await rest("perfil_sessions", { method: "POST", prefer: "return=minimal",
    body: { token_hash: sha(token), dni, expira: new Date(Date.now() + 60 * 864e5).toISOString() } });
  return token;
}
export async function sessionDni(token) {
  if (!token || token.length < 30) return null;
  const r = (await rest(`perfil_sessions?select=dni,expira&token_hash=eq.${sha(token)}`))[0];
  return r && new Date(r.expira) > new Date() ? r.dni : null;
}
export const endSession = (token) => rest(`perfil_sessions?token_hash=eq.${sha(token)}`, { method: "DELETE" });

// Enllaç temporal (10 min) per veure una foto privada
async function signed(path) {
  if (!path) return "";
  if (/^https?:\/\//.test(path)) return path;
  const base = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || "";
  const h = { apikey: key, "Content-Type": "application/json" };
  if (key.startsWith("eyJ")) h.Authorization = `Bearer ${key}`;
  const r = await fetch(`${base}/storage/v1/object/sign/privat/${path.split("/").map(enc).join("/")}`, { method: "POST", headers: h, body: JSON.stringify({ expiresIn: 600 }) });
  if (!r.ok) return "";
  const j = await r.json();
  return j.signedURL ? `${base}/storage/v1${j.signedURL}` : "";
}

// Tot el que pot veure aquest DNI
export async function profile(dni) {
  const q = `dni=eq.${enc(dni)}`;
  const [cs, ss] = await Promise.all([
    rest(`corredors?select=id,name,cat,img,num,temporada,llicencia_img,soci_id&${q}`),
    rest(`socis?select=id,nom,cognoms,num_soci,temporada,estat,codi&${q}&estat=eq.Actiu`),
  ]);
  // També els carnets assignats a la fitxa del corredor
  const ids = [...new Set(cs.map((c) => c.soci_id).filter(Boolean))].filter((id) => !ss.some((s) => s.id === id));
  const extra = ids.length ? await rest(`socis?select=id,nom,cognoms,num_soci,temporada,estat,codi&id=in.(${ids.join(",")})&estat=eq.Actiu`) : [];
  const corredors = await Promise.all(cs.sort((a, b) => String(b.temporada || "").localeCompare(String(a.temporada || ""))).map(async (c) => ({
    nom: c.name, cat: c.cat, img: c.img, num: c.num, temporada: c.temporada, llicencia: await signed(c.llicencia_img),
  })));
  const socis = [...ss, ...extra].sort((a, b) => String(b.temporada).localeCompare(String(a.temporada)))
    .map((s) => ({ nom: `${s.nom} ${s.cognoms || ""}`.trim(), num: s.num_soci, temporada: s.temporada, codi: s.codi }));
  const nom = (corredors[0] && corredors[0].nom) || (socis[0] && socis[0].nom) || "";
  return { dni: dni.slice(0, 2) + "*".repeat(Math.max(0, dni.length - 4)) + dni.slice(-2), nom, corredors, socis };
}

export async function knownDni(dni) {
  const q = `dni=eq.${enc(dni)}&limit=1`;
  const [c, s] = await Promise.all([rest(`corredors?select=id&${q}`), rest(`socis?select=id&${q}`)]);
  return c.length + s.length > 0;
}
