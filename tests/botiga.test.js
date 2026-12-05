// Proves del pagament Redsys de la botiga (sense xarxa: Supabase simulat).
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.SUPABASE_URL = "https://demo.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "sb_secret_demo";
process.env.REDSYS_MERCHANT_CODE = "999008881";
process.env.REDSYS_SECRET_KEY = "sq7HjrUOBfKmC576ILgskD5srU870gJ7"; // clau pública de proves de Redsys
process.env.REDSYS_ENV = "test";

const P1 = "11111111-1111-1111-1111-111111111111";
let DB;
function reset() {
  DB = { productes: [{ id: P1, nom: "Maillot", preu: 45, talles: "S, M, L", actiu: true, esgotat: false }], comandes: [], socis: [],
    config: [{ key: "soci_quota", value: "50" }, { key: "soci_temporada", value: "2027" }] };
}
globalThis.fetch = async (url, opt = {}) => {
  const u = new URL(url), table = u.pathname.split("/").pop();
  const q = Object.fromEntries(u.searchParams);
  const match = (r) => Object.entries(q).every(([k, v]) => ["select", "order", "limit"].includes(k) || (v.startsWith("eq.") ? String(r[k]) === decodeURIComponent(v.slice(3)) : v.startsWith("neq.") ? String(r[k]) !== decodeURIComponent(v.slice(4)) : v === "not.is.null" ? r[k] != null : v.startsWith("in.(") ? v.slice(4, -1).split(",").includes(r[k]) : true));
  let out = null;
  if ((opt.method || "GET") === "GET") {
    out = DB[table].filter(match);
    if (q.order) { const [f, dir] = q.order.split("."); out.sort((a, b) => (dir === "desc" ? -1 : 1) * ((a[f] ?? 0) - (b[f] ?? 0))); }
    if (q.limit) out = out.slice(0, +q.limit);
  }
  if (opt.method === "POST") { DB[table].push({ id: "c" + DB[table].length, ...JSON.parse(opt.body) }); }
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
  await sociCheckout(req({ method: "card", soci: { nom: "Pere", cognoms: "Mas", email: "pere@x.cat", telefon: "600111222" } }), res);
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
  await sociCheckout(req({ method: "bizum", soci: { nom: "Laia", email: "l@x.cat", telefon: "600111222" } }), fakeRes());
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
