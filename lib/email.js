// Enviament de correus amb Resend (https://resend.com), com a Evasion Print.
// Variables a Vercel: RESEND_API_KEY i MAIL_FROM (adreça d'un domini verificat a Resend).
// Opcional: MAIL_REPLY_TO (on arriben les respostes, p. ex. el Gmail del club). Sense clau no s'envia res.
export const emailReady = () => !!process.env.RESEND_API_KEY;
const FROM = () => process.env.MAIL_FROM || "Escola de Ciclisme Isaac Gálvez <onboarding@resend.dev>";
const REPLY_TO = () => process.env.MAIL_REPLY_TO || "ecisaacgalvez@gmail.com";

export async function sendMail({ to, subject, html, text }) {
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: FROM(), to: [to], subject, html, text, reply_to: REPLY_TO() }),
  });
  if (!r.ok) {
    const t = await r.text();
    console.error("Resend", r.status, t);
    let msg = t; try { msg = JSON.parse(t).message || t; } catch {}
    throw new Error(`Resend ${r.status}: ${msg}`);
  }
  return r.json();
}

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export function siteFrom(req) {
  if (process.env.SITE_URL) return process.env.SITE_URL.replace(/\/+$/, "");
  return `${(req && req.headers["x-forwarded-proto"]) || "https"}://${(req && (req.headers["x-forwarded-host"] || req.headers.host)) || "ecisaacgalvez.vercel.app"}`;
}

export async function sendCarnet(s, site) {
  if (!emailReady()) throw new Error("EMAIL_NO_CONFIG");
  if (!s || !s.codi || !/@/.test(s.email || "")) throw new Error("Soci sense correu o sense carnet");
  const url = `${site}/carnet.html?c=${encodeURIComponent(s.codi)}`;
  const num = String(s.num_soci || "").padStart(3, "0");
  const nom = `${s.nom} ${s.cognoms || ""}`.trim();
  const html = `<!doctype html><html><body style="margin:0;background:#fff5fb;font-family:Arial,Helvetica,sans-serif;color:#1a0a12">
  <div style="max-width:520px;margin:0 auto;padding:28px 18px">
    <div style="text-align:center;margin-bottom:18px"><img src="${site}/images/logo-club.png" width="84" height="84" alt="" style="border-radius:50%;background:#fff"></div>
    <div style="background:linear-gradient(135deg,#fc449d,#c4207a 50%,#3a0a25);background-color:#c4207a;border-radius:18px;padding:22px;color:#fff">
      <div style="font-size:11px;letter-spacing:2px;font-weight:bold;opacity:.85">CARNET DE SOCI · ESCOLA DE CICLISME ISAAC GÁLVEZ</div>
      <div style="font-size:24px;font-weight:900;margin:14px 0 8px">${esc(nom)}</div>
      <div><span style="background:rgba(0,0,0,.3);border-radius:20px;padding:5px 12px;font-weight:bold;font-size:13px">Nº ${esc(num)}</span>
      &nbsp;<span style="background:rgba(0,0,0,.3);border-radius:20px;padding:5px 12px;font-weight:bold;font-size:13px">Temporada ${esc(s.temporada)}</span></div>
    </div>
    <p style="font-size:15px;line-height:1.6;margin:22px 0 8px">Hola ${esc(s.nom)},</p>
    <p style="font-size:15px;line-height:1.6;margin:0 0 18px">Gràcies per fer-te soci/a de l'Escola de Ciclisme Isaac Gálvez! El teu número de soci és el <b>${esc(num)}</b>. Aquí tens el teu carnet digital, amb un codi QR per validar-lo:</p>
    <p style="text-align:center;margin:24px 0"><a href="${url}" style="background:#fc449d;color:#fff;text-decoration:none;font-weight:bold;padding:14px 26px;border-radius:30px;display:inline-block">Obrir el meu carnet</a></p>
    <p style="font-size:13px;line-height:1.6;color:#6b3a55">Consell: obre'l al mòbil i desa'l a la pantalla d'inici o com a imatge per tenir-lo sempre a mà.<br>Si el botó no funciona, copia aquest enllaç: <a href="${url}" style="color:#c4207a;word-break:break-all">${url}</a></p>
    <p style="font-size:12px;color:#9b6a85;margin-top:26px;text-align:center">Escola de Ciclisme Isaac Gálvez · Vilanova i la Geltrú</p>
  </div></body></html>`;
  const text = `Hola ${s.nom},\n\nGràcies per fer-te soci/a de l'Escola de Ciclisme Isaac Gálvez (temporada ${s.temporada}).\nEl teu número de soci és el ${num}.\n\nEl teu carnet digital: ${url}\n\nDesa'l al mòbil per tenir-lo sempre a mà.`;
  await sendMail({ to: s.email, subject: `El teu carnet de soci Nº ${num} · Escola de Ciclisme Isaac Gálvez`, text, html });
}
