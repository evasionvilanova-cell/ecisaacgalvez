// POST /api/soci-checkout — alta de soci amb pagament Redsys (targeta o Bizum).
// La quota surt de la base de dades (Admin → Socis), mai del navegador.
import { supaReady, rest } from "../lib/supa.js";
import { redsysConfig, buildPayment } from "../lib/redsys.js";
import { newRedsysOrder } from "../lib/botiga.js";
import { newCodi, socisConfig } from "../lib/socis.js";
import { normDni } from "../lib/perfil.js";

const str = (v, n = 200) => String(v ?? "").trim().slice(0, n);

function siteUrl(req) {
  if (process.env.SITE_URL) return process.env.SITE_URL.replace(/\/+$/, "");
  return `${req.headers["x-forwarded-proto"] || "https"}://${req.headers["x-forwarded-host"] || req.headers.host}`;
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Mètode no permès" });
  const cfg = redsysConfig();
  if (!cfg || !supaReady()) return res.status(503).json({ error: "El pagament online encara no està activat.", noPayment: true });

  const d = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
  const p = d.soci || {};
  const err = [];
  if (!str(p.nom)) err.push("Escriu el nom.");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(str(p.email))) err.push("Revisa el correu.");
  if (str(p.telefon).replace(/\D/g, "").length < 9) err.push("Escriu un telèfon de 9 xifres.");
  if (normDni(p.dni).length < 5) err.push("Escriu el DNI.");
  if (!["card", "bizum"].includes(d.method)) err.push("Tria com vols pagar.");
  if (d.method === "bizum" && !cfg.bizum) err.push("Bizum no està disponible.");
  if (err.length) return res.status(400).json({ error: err.join(" ") });

  const sc = await socisConfig();
  if (!sc.obert) return res.status(409).json({ error: "Ara mateix no s'accepten noves altes de socis." });

  const redsysOrder = newRedsysOrder(), codi = newCodi();
  try {
    // Primer es desa el soci; si falla, no s'envia ningú a Redsys
    await rest("socis", {
      method: "POST", prefer: "return=minimal",
      body: {
        temporada: sc.temporada, quota: sc.quota, estat: "Pendent de pagament", codi, redsys_order: redsysOrder,
        nom: str(p.nom, 80), cognoms: str(p.cognoms, 120), email: str(p.email).toLowerCase(), telefon: str(p.telefon, 40),
        dni: normDni(p.dni), poblacio: str(p.poblacio, 80), notes: str(p.notes, 500),
        data_naixement: /^\d{4}-\d{2}-\d{2}$/.test(str(p.data_naixement)) ? p.data_naixement : null,
        pagament: d.method === "bizum" ? "Bizum (Redsys)" : "Targeta (Redsys)",
      },
    });
  } catch (e) {
    console.error(e); return res.status(500).json({ error: "No s'ha pogut desar l'alta. No s'ha fet cap cobrament." });
  }

  const site = siteUrl(req);
  const pay = buildPayment(cfg, {
    amount: sc.quota, order: redsysOrder, method: d.method,
    notifyUrl: `${site}/api/redsys-notify`,
    okUrl: `${site}/carnet.html?c=${codi}&pagament=ok`,
    koUrl: `${site}/soci.html?pagament=ko`,
    description: `Quota soci ${sc.temporada} · EC Isaac Gálvez`, holder: str(p.nom, 60),
    merchantName: process.env.REDSYS_MERCHANT_NAME,
  });
  return res.status(200).json({ quota: sc.quota, temporada: sc.temporada, redsys: pay });
}
