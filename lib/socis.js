// Socis del club: alta amb pagament Redsys i activació quan el banc confirma.
import crypto from "node:crypto";
import { rest } from "./supa.js";
import { emailReady, sendCarnet, siteFrom } from "./email.js";

export const newCodi = () => crypto.randomBytes(18).toString("base64url"); // 24 caràcters, impossible d'endevinar

export async function socisConfig() {
  const rows = await rest(`config?select=key,value&key=in.(soci_quota,soci_temporada,soci_obert)`).catch(() => []);
  const c = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  const quota = Math.round(parseFloat(String(c.soci_quota || "40").replace(",", ".")) * 100) / 100;
  return {
    quota: quota > 0 ? quota : 40,
    temporada: String(c.soci_temporada || new Date().getFullYear()).trim(),
    obert: c.soci_obert !== "false",
  };
}

// Activa un soci: número correlatiu dins la temporada. Idempotent (només si encara no és actiu).
export async function activarSoci(s, extra = {}) {
  for (let intent = 0; intent < 5; intent++) {
    const last = await rest(`socis?select=num_soci&temporada=eq.${encodeURIComponent(s.temporada)}&num_soci=not.is.null&order=num_soci.desc&limit=1`);
    const num = ((last[0] && last[0].num_soci) || 0) + 1;
    try {
      const upd = await rest(`socis?id=eq.${s.id}&estat=neq.Actiu`, {
        method: "PATCH", prefer: "return=representation",
        body: { estat: "Actiu", num_soci: num, pagat_at: new Date().toISOString(), ...extra },
      });
      return { ok: true, num: upd[0] ? upd[0].num_soci : null };
    } catch (e) {
      if (!/23505|duplicate/i.test(String(e.message))) throw e; // un altre soci ha agafat el mateix número: es torna a provar
    }
  }
  throw new Error("No s'ha pogut assignar número de soci");
}

// Notificació de Redsys per a una quota de soci
export async function applySociNotification(n) {
  const rows = await rest(`socis?select=id,temporada,quota,estat&redsys_order=eq.${encodeURIComponent(n.order)}`);
  const s = rows[0];
  if (!s) return null; // no és un soci
  if (s.estat === "Actiu") return { ok: true, already: true };
  if (n.authorized && Math.round(Number(s.quota) * 100) === Math.round(n.amount * 100)) {
    await activarSoci(s, { redsys_code: n.code });
    // Envia el carnet per correu automàticament (si el correu està configurat)
    if (emailReady()) {
      const full = (await rest(`socis?select=*&id=eq.${s.id}`))[0];
      await sendCarnet(full, siteFrom(null)).catch((e) => console.error("Correu carnet", e));
    }
    return { ok: true, paid: true };
  }
  const why = n.authorized ? `import diferent (${n.amount} € vs ${s.quota} €)` : `denegat (codi ${n.code})`;
  await rest(`socis?id=eq.${s.id}&estat=neq.Actiu`, { method: "PATCH", body: { estat: "Pagament fallit", redsys_code: n.code, notes_admin: `Redsys: ${why}` } });
  return { ok: true, paid: false, why };
}
