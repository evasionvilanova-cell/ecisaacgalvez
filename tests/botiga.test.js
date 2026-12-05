// Proves del pagament Redsys de la botiga (sense xarxa: Supabase simulat).
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.SUPABASE_URL = "https://demo.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "sb_secret_demo";
process.env.REDSYS_MERCHANT_CODE = "999008881";
process.env.REDSYS_SECRET_KEY = "sq7HjrUOBfKmC576ILgskD5srU870gJ7"; // clau pública de proves de Redsys
process.env.REDSYS_ENV = "test";

const P1 = "11111111-1111-1111-1111-111111111111";
let DB; const MAILS = [];
function reset() {
  DB = { productes: [{ id: P1, nom: "Maillot", preu: 45, talles: "S, M, L", actiu: true, esgotat: false }], comandes: [], socis: [],
    config: [{ key: "soci_quota", value: "50" }, { key: "soci_temporada", value: "2027" }],
    corredors: [], perfils: [], perfil_codis: [], perfil_sessions: [] };
}
globalThis.fetch = async (url, opt = {}) => {
  if (url.includes("api.resend.com")) { MAILS.push(JSON.parse(opt.body)); return new Response("{}", { status: 200 }); }
  const u = new URL(url), table = u.pathname.split("/").pop();
  const q = Object.fromEntries(u.searchParams);
  const match = (r) => Object.entries(q).every(([k, v]) => ["select", "order", "limit"].includes(k) || (v.startsWith("eq.") ? String(r[k]) === decodeURIComponent(v.slice(3)) : v.startsWith("neq.") ? String(r[k]) !== decodeURIComponent(v.slice(4)) : v === "not.is.null" ? r[k] != null : v.startsWith("in.(") ? v.slice(4, -1).split(",").includes(r[k]) : true));
  let out = null;
  if ((opt.method || "GET") === "GET") {
    out = DB[table].filter(match);
    if (q.order) { const [f, dir] = q.order.split("."); out.sort((a, b) => (dir === "desc" ? -1 : 1) * ((a[f] ?? 0) - (b[f] ?? 0))); }
    if (q.limit) out = out.slice(0, +q.limit);
  }
  if (opt.method === "POST") {
    if (url.includes("api.resend.com")) { MAILS.push(JSON.parse(opt.body)); return new Response("{}", { status: 200 }); }
    if (url.includes("/storage/v1/object/sign/")) return new Response(JSON.stringify({ signedURL: "/object/sign/privat/x?token=t" }), { status: 200 });
    const row = JSON.parse(opt.body), pk = { perfils: "dni", perfil_codis: "dni", perfil_sessions: "token_hash" }[table];
    DB[table] = DB[table] || [];
    const ex = pk && String(opt.headers.Prefer || "").includes("merge-duplicates") && DB[table].find((r) => r[pk] === row[pk]);
    if (ex) Object.assign(ex, row); else DB[table].push({ id: "c" + DB[table].length, ...row });
  }
  if (opt.method === "DELETE") { DB[table] = DB[table].filter((r) => !match(r)); }
  if (opt.method === "PATCH") { out = DB[table].filter(match); out.forEach((r) => Object.assign(r, JSON.parse(opt.body))); }
  return new Response(out ? JSON.stringify(out) : "", { status: 200 });
};

const { default: checkout } = await import("../api/botiga-checkout.js");
const { default: notify } = await import("../api/redsys-notify.js");
const { redsysConfig, signNotification } = await import("../lib/redsys.js");

function fakeRes() {
  const r = { code: 200, body: null, headers: {} };
  r.status = (c) => { r.code = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  r.send = (b) => { r.body = b; return r; };
  r.setHeader = (k, v) => { r.headers[k] = v; };
  return r;
}
const req = (body) => ({ method: "POST", body, headers: { host: "web.test", "x-forwarded-proto": "https" }, query: {} });
const cust = { nom: "Anna", email: "anna@x.cat", telefon: "600111222" };

test("el preu surt de la base de dades, no del navegador", async () => {
  reset();
  const res = fakeRes();
  await checkout(req({ method: "card", customer: cust, items: [{ id: P1, talla: "M", q: 2, preu: 0.01 }] }), res);
  assert.equal(res.code, 200);
  assert.equal(res.body.total, 90);
  assert.equal(DB.comandes[0].total, 90);
  assert.equal(DB.comandes[0].estat, "Pendent de pagament");
  assert.match(res.body.redsys.url, /sis-t\.redsys\.es/);
  const mp = JSON.parse(Buffer.from(res.body.redsys.fields.Ds_MerchantParameters, "base64"));
  assert.equal(mp.DS_MERCHANT_AMOUNT, "9000");
  assert.equal(mp.DS_MERCHANT_MERCHANTURL, "https://web.test/api/redsys-notify");
  assert.match(mp.DS_MERCHANT_ORDER, /^\d{12}$/);
});

test("rebutja talla incorrecta i producte esgotat", async () => {
  reset();
  let res = fakeRes();
  await checkout(req({ method: "card", customer: cust, items: [{ id: P1, talla: "XXL", q: 1 }] }), res);
  assert.equal(res.code, 422);
  DB.productes[0].esgotat = true;
  res = fakeRes();
  await checkout(req({ method: "card", customer: cust, items: [{ id: P1, talla: "M", q: 1 }] }), res);
  assert.equal(res.code, 422);
  assert.equal(DB.comandes.length, 0);
});

test("notificació correcta → comanda pagada; signatura falsa → res", async () => {
  reset();
  const res = fakeRes();
  await checkout(req({ method: "bizum", customer: cust, items: [{ id: P1, talla: "S", q: 1 }] }), res);
  const order = DB.comandes[0].redsys_order;
  const cfg = redsysConfig();
  const bad = signNotification(cfg, { Ds_Order: order, Ds_Amount: "4500", Ds_Response: "0000" });
  await notify(req({ ...bad, Ds_Signature: bad.Ds_Signature.slice(0, -4) + "AAAA" }), fakeRes());
  assert.equal(DB.comandes[0].pagada, false);
  const good = signNotification(cfg, { Ds_Order: order, Ds_Amount: "4500", Ds_Response: "0000" });
  await notify(req(good), fakeRes());
  assert.equal(DB.comandes[0].pagada, true);
  assert.equal(DB.comandes[0].estat, "Pagada");
});

test("import diferent o pagament denegat no marca pagada", async () => {
  reset();
  await checkout(req({ method: "card", customer: cust, items: [{ id: P1, talla: "L", q: 1 }] }), fakeRes());
  const cfg = redsysConfig(), order = DB.comandes[0].redsys_order;
  await notify(req(signNotification(cfg, { Ds_Order: order, Ds_Amount: "100", Ds_Response: "0000" })), fakeRes());
  assert.equal(DB.comandes[0].pagada, false);
  assert.equal(DB.comandes[0].estat, "Revisar pagament");
  await notify(req(signNotification(cfg, { Ds_Order: order, Ds_Amount: "4500", Ds_Response: "0190" })), fakeRes());
  assert.equal(DB.comandes[0].pagada, false);
});

const { default: sociCheckout } = await import("../api/soci-checkout.js");

test("alta de soci: quota del servidor, pagament → actiu amb número", async () => {
  reset();
  DB.socis.push({ id: "old", temporada: "2027", num_soci: 4, estat: "Actiu", quota: 50 });
  const res = fakeRes();
  await sociCheckout(req({ method: "card", soci: { nom: "Pere", cognoms: "Mas", email: "pere@x.cat", telefon: "600111222", dni: "11111111-h" } }), res);
  assert.equal(res.code, 200);
  const s = DB.socis.find((x) => x.nom === "Pere");
  assert.equal(s.estat, "Pendent de pagament");
  assert.equal(s.quota, 50);
  assert.ok(s.codi.length >= 20);
  const mp = JSON.parse(Buffer.from(res.body.redsys.fields.Ds_MerchantParameters, "base64"));
  assert.equal(mp.DS_MERCHANT_AMOUNT, "5000");
  assert.match(mp.DS_MERCHANT_URLOK, /carnet\.html\?c=/);
  await notify(req(signNotification(redsysConfig(), { Ds_Order: s.redsys_order, Ds_Amount: "5000", Ds_Response: "0000" })), fakeRes());
  assert.equal(s.estat, "Actiu");
  assert.equal(s.num_soci, 5);
  // segona notificació: no canvia res
  await notify(req(signNotification(redsysConfig(), { Ds_Order: s.redsys_order, Ds_Amount: "5000", Ds_Response: "0000" })), fakeRes());
  assert.equal(s.num_soci, 5);
});

test("soci: pagament denegat no s'activa", async () => {
  reset();
  await sociCheckout(req({ method: "bizum", soci: { nom: "Laia", email: "l@x.cat", telefon: "600111222", dni: "22222222J" } }), fakeRes());
  const s = DB.socis[0];
  await notify(req(signNotification(redsysConfig(), { Ds_Order: s.redsys_order, Ds_Amount: "5000", Ds_Response: "9915" })), fakeRes());
  assert.equal(s.estat, "Pagament fallit");
  assert.equal(s.num_soci, undefined);
});

test("correu del carnet amb Resend: missatge amb l'enllaç", async () => {
  process.env.RESEND_API_KEY = "re_test"; process.env.MAIL_FROM = "Club <socis@club.test>";
  const prev = globalThis.fetch, sent = [];
  globalThis.fetch = async (url, opt) => { sent.push({ url, opt }); return new Response(JSON.stringify({ id: "1" }), { status: 200 }); };
  const { sendCarnet } = await import("../lib/email.js");
  await sendCarnet({ nom: "Pere", cognoms: "Mas", email: "pere@x.cat", codi: "ABCDEFGHIJKLMNOPQRSTUVWX", num_soci: 7, temporada: "2027" }, "https://web.test");
  globalThis.fetch = prev;
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, "https://api.resend.com/emails");
  assert.equal(sent[0].opt.headers.Authorization, "Bearer re_test");
  const b = JSON.parse(sent[0].opt.body);
  assert.deepEqual(b.to, ["pere@x.cat"]);
  assert.equal(b.from, "Club <socis@club.test>");
  assert.match(b.subject, /Nº 007/);
  assert.match(b.html, /https:\/\/web\.test\/carnet\.html\?c=ABCDEFGHIJKLMNOPQRSTUVWX/);
  delete process.env.RESEND_API_KEY; delete process.env.MAIL_FROM;
});

const { default: perfil } = await import("../api/perfil.js");
const call = async (body, token) => { const r = fakeRes(); const q = req(body); if (token) q.headers.authorization = "Bearer " + token; await perfil(q, r); return r; };

test("perfil: crear contrasenya amb codi per correu, entrar i veure fitxa i carnet", async () => {
  reset(); MAILS.length = 0; process.env.RESEND_API_KEY = "re_x";
  DB.corredors.push({ id: "k1", name: "Marc Garcia", cat: "cadet", dni: "12345678Z", email: "familia@x.cat", temporada: "2027", llicencia_img: "llicencies/a.jpg", soci_id: "s1" });
  DB.socis.push({ id: "s1", nom: "Marc", cognoms: "Garcia", num_soci: 3, temporada: "2027", estat: "Actiu", codi: "CODICODICODICODICODI", dni: "12345678Z" });
  let r = await call({ accio: "entrar", dni: "12345678-z", contrasenya: "x" });
  assert.equal(r.code, 401); assert.equal(r.body.sensePass, undefined);
  r = await call({ accio: "codi", dni: "12345678z" });
  assert.equal(r.code, 200); assert.equal(r.body.a, undefined);
  const code = MAILS[0].subject.match(/(\d{6})/)[1];
  assert.deepEqual(MAILS[0].to, ["familia@x.cat"]);
  r = await call({ accio: "contrasenya", dni: "12345678Z", codi: "000000" === code ? "111111" : "000000", contrasenya: "secret1" });
  assert.equal(r.code, 401);
  r = await call({ accio: "contrasenya", dni: "12345678Z", codi: code, contrasenya: "secret1" });
  assert.ok(r.body.token);
  r = await call({ accio: "entrar", dni: "12345678 Z", contrasenya: "dolenta" });
  assert.equal(r.code, 401);
  r = await call({ accio: "entrar", dni: "12345678Z", contrasenya: "secret1" });
  const tok = r.body.token; assert.ok(tok);
  r = await call({ accio: "jo" }, tok);
  assert.equal(r.body.corredors[0].nom, "Marc Garcia");
  assert.match(r.body.corredors[0].llicencia, /sign\/privat/);
  assert.equal(r.body.socis[0].codi, "CODICODICODICODICODI");
  assert.ok(!JSON.stringify(r.body).includes("familia@x.cat"));
  await call({ accio: "sortir" }, tok);
  r = await call({ accio: "jo" }, tok); assert.equal(r.code, 401);
  delete process.env.RESEND_API_KEY;
});

test("perfil: un DNI d'un altre no veu res i la sessió falsa no entra", async () => {
  reset();
  const r = await call({ accio: "jo" }, "x".repeat(40));
  assert.equal(r.code, 401);
  const r2 = await call({ accio: "admin-contrasenya", dni: "12345678Z", contrasenya: "abcdef" }, "fals");
  assert.equal(r2.code, 401);
});

test("seguretat: ningú pot fer-se soci amb el DNI d'un corredor i rebre el codi al seu correu", async () => {
  reset(); MAILS.length = 0; process.env.RESEND_API_KEY = "re_x";
  DB.corredors.push({ id: "k1", name: "Nen", cat: "cadet", dni: "11111111H", email: "familia@x.cat", created_at: "2026-01-01" });
  // atacant: sol·licitud pública i fins i tot un soci actiu (pagat) amb el DNI del nen i el seu correu
  DB.socis.push({ id: "a1", dni: "11111111H", email: "atacant@evil.com", estat: "Sol·licitud", created_at: "2026-02-01" });
  DB.socis.push({ id: "a2", dni: "11111111H", email: "atacant@evil.com", estat: "Actiu", created_at: "2026-02-02" });
  await call({ accio: "codi", dni: "11111111H" });
  assert.equal(MAILS.length, 1);
  assert.deepEqual(MAILS[0].to, ["familia@x.cat"]);
  // segona petició al moment: no s'envia (màxim 1 per minut)
  await call({ accio: "codi", dni: "11111111H" });
  assert.equal(MAILS.length, 1);
  // DNI només amb una sol·licitud pública (no activa): no s'envia res
  MAILS.length = 0;
  DB.socis.push({ id: "a3", dni: "22222222J", email: "atacant@evil.com", estat: "Sol·licitud" });
  const r = await call({ accio: "codi", dni: "22222222J" });
  assert.equal(r.code, 200); assert.equal(MAILS.length, 0);
  delete process.env.RESEND_API_KEY;
});
