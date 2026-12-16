// GODSON SHOP — serveur de test (paiement et livraison simulés)
import { SQL } from "bun";

const db = new SQL(Bun.env.DATABASE_URL!);
const PAY_MODE = Bun.env.PAYMENT_MODE || "simulation";
const DELIVERY_MODE = Bun.env.DELIVERY_MODE || "simulation";
const GD_RAW = Bun.env.GAMESDROP_TOKEN || "";
const GD_TOKEN = GD_RAW.trim().replace(/^["'`]+|["'`]+$/g, "").replace(/^Bearer\s+/i, "").replace(/^Authorization:\s*/i, "").trim();
// Forme de la clé, sans jamais l'afficher
console.log("[gamesdrop] forme de la clé", JSON.stringify({ longueur: GD_TOKEN.length, longueurBrute: GD_RAW.length, nettoyée: GD_RAW.trim() !== GD_TOKEN, ressembleJWT: GD_TOKEN.startsWith("eyJ"), espacesInternes: /\s/.test(GD_TOKEN), caractères: GD_TOKEN.replace(/[A-Za-z0-9]/g, "").split("").filter((c, i, a) => a.indexOf(c) === i).join("") }));
const GD_BASE = "https://partner.gamesdrop.io";

// GamesDrop Partner API : jeton de boutique dans l'en-tête Authorization (sans "Bearer"), appelé uniquement depuis ce serveur.
async function gd(path: string, body?: unknown) {
  const r = await fetch(GD_BASE + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { Authorization: GD_TOKEN, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  const text = await r.text();
  let data: any; try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 300) }; }
  return { http: r.status, data };
}

// Diagnostic au démarrage : visible seulement dans les journaux Railway du propriétaire.
async function gdDiagnostic() {
  try { const ip = await (await fetch("https://api.ipify.org?format=json", { signal: AbortSignal.timeout(8000) })).json(); console.log("[gamesdrop] IP sortante du serveur", ip.ip); } catch (e) { console.log("[gamesdrop] IP sortante inconnue", String(e)); }
  if (!GD_TOKEN) { console.log("[gamesdrop] aucun jeton GAMESDROP_TOKEN"); return; }
  try {
    const b = await gd("/api/v1/offers/balance");
    const d = b.data || {};
    console.log("[gamesdrop] solde", JSON.stringify({ http: b.http, balance: d.balance, draftBalance: d.draftBalance, isPostpaid: d.isPostpaid, balanceProfile: d.balanceProfile, currency: d.currency?.code, shopName: d.shopName, error: d.error || d.message }));
    if (b.http === 401) return;
    const t = await gd("/api/v1/offers/find-one", { offerId: 999, quantity: 1 });
    console.log("[gamesdrop] test 999 find-one", JSON.stringify({ http: t.http, price: t.data?.price, unitPrice: t.data?.unitPrice, currency: t.data?.currency, error: t.data?.error || t.data?.message }));
    const c = await gd("/api/v1/offers/check-game-data", { offerId: 999, gameUserId: "12345678" });
    console.log("[gamesdrop] test 999 check-game-data", JSON.stringify({ http: c.http, ...c.data }));
    for (const q of ["Free Fire", "PUBG", "Call of Duty", "Blood Strike", "eFootball", "Mobile Legends", "Genshin", "Honor of Kings", "Roblox"]) {
      const r = await gd("/api/v1/offers/sync", { search: q, limit: 200, page: 1 });
      const rows: any[] = r.data?.rows || [];
      console.log(`[gamesdrop] catalogue "${q}" : ${rows.length} offres (http ${r.http})${rows.length ? "" : " " + JSON.stringify(r.data).slice(0, 200)}`);
      if (r.http === 403) break;
      for (const o of rows.slice(0, 60))
        console.log(`[gamesdrop]   #${o.offerGroupId} | ${o.productName} | ${o.offerGroupName} | ${o.price} ${o.currency?.code ?? o.currency ?? ""} | ${o.regionCode ?? ""} | id:${o.isRequiredGameUserId ? "oui" : "non"} serveur:${o.isRequiredGameServerId ? "oui" : "non"} | stock:${o.inStock}`);
    }
  } catch (e) { console.log("[gamesdrop] erreur diagnostic", String(e)); }
}
setTimeout(() => gdDiagnostic(), 1000);

const GAMES: Record<string, { n: string; cur: string; byId: boolean; p: number[][]; re?: RegExp; fmt?: string }> = {
  "free-fire": { n: "Free Fire", cur: "Diamants", byId: true, p: [[100,612,850],[210,1218,1650],[530,3047,4050],[1080,6083,8100],[2200,12159,16150]] },
  "pubg-mobile": { n: "PUBG Mobile", cur: "UC", byId: true, p: [[60,600,800],[325,3000,4000],[660,6050,8050],[1800,15150,20150],[3850,30300,40250],[8100,60600,80450]] },
  "call-of-duty-mobile": { n: "Call of Duty Mobile", cur: "CP", byId: true, p: [[80,600,800],[420,3000,4000],[880,6050,8050],[2400,15150,20150],[5000,30300,40250],[10800,60600,80450]] },
  "blood-strike": { n: "Blood Strike", cur: "Gold", byId: true, p: [[105,600,800],[320,1800,2400],[540,3000,4000],[1100,6050,8050],[2260,12100,16100],[5800,30300,40250]] },
  "efootball": { n: "eFootball", cur: "Coins", byId: true, p: [[130,700,950],[300,1650,2200],[550,2900,3850],[1040,5350,7150],[2130,10900,14500],[3250,16350,21750],[5700,26650,35400],[12800,56950,75600]] },
  "mobile-legends": { n: "Mobile Legends", cur: "Diamants", byId: true, re: /^\d{6,12}\s*\(?\d{3,5}\)?$/, fmt: "123456789 (2345)", p: [[86,800,1100],[172,1550,2100],[257,2300,3100],[706,6200,8250],[2195,18850,25050]] },
  "genshin-impact": { n: "Genshin Impact", cur: "Cristaux", byId: true, re: /^[6-9]\d{8}$/, fmt: "712345678", p: [[60,600,800],[330,3000,4000],[1090,9100,12100],[2240,18150,24100],[3880,30300,40250],[8080,60600,80450]] },
  "honor-of-kings": { n: "Honor of Kings", cur: "Tokens", byId: true, p: [[80,600,800],[240,1800,2400],[400,3000,4000],[830,6050,8050],[1245,9100,12100]] },
  "roblox": { n: "Roblox", cur: "Robux", byId: false, p: [[400,3000,4000],[800,6050,8050],[1700,12100,16100],[4500,30300,40250],[10000,60600,80450]] },
};

// Prix de vente = coût fournisseur × 1,03 (frais GamesDrop) × 1,25 / 0,97 (frais Mobile Money) : 25 % net, arrondi aux 50 FCFA supérieurs.
// Préfixes Gabon : Airtel 074/076/077, Moov 060/062/063/065/066
const OPS: Record<string, string[]> = { airtel: ["074", "076", "077"], moov: ["060", "062", "063", "065", "066"] };

await db`CREATE TABLE IF NOT EXISTS users (id SERIAL PRIMARY KEY, username TEXT UNIQUE NOT NULL, pass_hash TEXT NOT NULL, created_at TIMESTAMPTZ DEFAULT now())`;
await db`CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id INT REFERENCES users(id) ON DELETE CASCADE, created_at TIMESTAMPTZ DEFAULT now())`;
await db`CREATE TABLE IF NOT EXISTS orders (
  ref TEXT PRIMARY KEY, user_id INT REFERENCES users(id), game TEXT NOT NULL, qty INT NOT NULL, price INT NOT NULL,
  player_id TEXT NOT NULL, nickname TEXT, operator TEXT NOT NULL, phone TEXT NOT NULL,
  status TEXT NOT NULL, reason TEXT, gift_code TEXT, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now())`;
await db`ALTER TABLE orders ADD COLUMN IF NOT EXISTS supplier_amount INT, ADD COLUMN IF NOT EXISTS margin INT`;
await db`CREATE TABLE IF NOT EXISTS events (id SERIAL PRIMARY KEY, ref TEXT, kind TEXT, detail JSONB, at TIMESTAMPTZ DEFAULT now())`;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", ...cors } });
const fail = (msg: string, status = 400) => json({ ok: false, error: msg }, status);
const log = (ref: string, kind: string, detail: unknown = {}) => db`INSERT INTO events (ref, kind, detail) VALUES (${ref}, ${kind}, ${JSON.stringify(detail)}::jsonb)`;
const newToken = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
const newRef = () => "GG-" + Date.now().toString(36).toUpperCase().slice(-5) + Math.random().toString(36).slice(2, 5).toUpperCase();

async function currentUser(req: Request) {
  const t = (req.headers.get("Authorization") || "").replace(/^Bearer /, "");
  if (!t) return null;
  const r = await db`SELECT u.id, u.username FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ${t}`;
  return r[0] || null;
}
async function body(req: Request) { try { return await req.json(); } catch { return {}; } }

// Vérification du joueur : simulée tant qu'aucun fournisseur n'est branché
async function checkPlayer(game: string, playerId: string) {
  if (DELIVERY_MODE === "simulation") {
    if (playerId.replace(/\D/g, "").endsWith("000")) return { found: false };
    return { found: true, nickname: "Joueur_" + playerId.replace(/\D/g, "").slice(-4) };
  }
  throw new Error("Fournisseur réel non configuré");
}

// Paiement simulé : reproduit le parcours USSD push (demande → PIN → rappel serveur)
// Numéros de test : 074131313 = solde insuffisant, 074141414 = client annule, se termine par 99 = pas de réponse
function simulatePayment(ref: string, phone: string) {
  const outcome = phone === "074131313" ? "insufficient_funds" : phone === "074141414" ? "cancelled" : phone.endsWith("99") ? "timeout" : "success";
  setTimeout(() => paymentCallback(ref, outcome).catch(e => console.error(e)), outcome === "timeout" ? 20000 : 6000);
}

async function paymentCallback(ref: string, outcome: string) {
  const r = await db`SELECT * FROM orders WHERE ref = ${ref}`;
  const o = r[0];
  if (!o || o.status !== "awaiting_payment") return;
  await log(ref, "payment_callback", { outcome });
  if (outcome !== "success") {
    const reason = { insufficient_funds: "Solde Mobile Money insuffisant", cancelled: "Paiement refusé sur le téléphone", timeout: "Pas de validation dans le délai" }[outcome] || outcome;
    await db`UPDATE orders SET status = 'payment_failed', reason = ${reason}, updated_at = now() WHERE ref = ${ref}`;
    return;
  }
  await db`UPDATE orders SET status = 'paid', updated_at = now() WHERE ref = ${ref}`;
  await deliver(ref);
}

async function deliver(ref: string) {
  const o = (await db`SELECT * FROM orders WHERE ref = ${ref}`)[0];
  await db`UPDATE orders SET status = 'delivering', updated_at = now() WHERE ref = ${ref}`;
  await log(ref, "delivery_started", { mode: DELIVERY_MODE });
  await Bun.sleep(3000);
  if (o.player_id.endsWith("111")) { // ID de test : échec de livraison → remboursement
    await db`UPDATE orders SET status = 'refunded', reason = 'Livraison refusée par le fournisseur, remboursement lancé', updated_at = now() WHERE ref = ${ref}`;
    await log(ref, "delivery_failed_refund");
    return;
  }
  const code = GAMES[o.game].byId ? null : "RBX-" + Math.random().toString(36).slice(2, 6).toUpperCase() + "-" + Math.random().toString(36).slice(2, 6).toUpperCase();
  await db`UPDATE orders SET status = 'delivered', gift_code = ${code}, updated_at = now() WHERE ref = ${ref}`;
  await log(ref, "delivered");
}

const pub = (o: any) => ({ ref: o.ref, game: o.game, gameName: GAMES[o.game]?.n, qty: o.qty, currency: GAMES[o.game]?.cur, price: o.price, supplierAmount: o.supplier_amount, margin: o.margin,
  playerId: o.player_id, nickname: o.nickname, operator: o.operator, phone: o.phone, status: o.status, reason: o.reason,
  giftCode: o.gift_code, createdAt: o.created_at, updatedAt: o.updated_at });

Bun.serve({
  port: Number(Bun.env.PORT || 3000),
  async fetch(req) {
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    try {
      if (path === "/" || path === "/api/health") return json({ ok: true, service: "GODSON SHOP API", payment: PAY_MODE, delivery: DELIVERY_MODE, gamesdrop: GD_TOKEN ? "configuré" : "absent" });
      if (path === "/api/games" && req.method === "GET")
        return json({ ok: true, games: Object.entries(GAMES).map(([id, g]) => ({ id, name: g.n, currency: g.cur, byId: g.byId, packs: g.p.map(([qty, official, price], i) => ({ index: i, qty, official, price })) })) });

      if (path === "/api/register" && req.method === "POST") {
        const { username = "", password = "" } = await body(req);
        const u = String(username).trim();
        if (!/^[A-Za-z0-9_.]{3,20}$/.test(u)) return fail("Nom d'utilisateur : 3 à 20 lettres, chiffres, point ou tiret bas.");
        if (String(password).length < 8) return fail("Le mot de passe doit faire au moins 8 caractères.");
        const exists = await db`SELECT 1 FROM users WHERE lower(username) = lower(${u})`;
        if (exists.length) return fail("Ce nom d'utilisateur est déjà pris.", 409);
        const hash = await Bun.password.hash(String(password));
        const row = (await db`INSERT INTO users (username, pass_hash) VALUES (${u}, ${hash}) RETURNING id, username`)[0];
        const token = newToken();
        await db`INSERT INTO sessions (token, user_id) VALUES (${token}, ${row.id})`;
        return json({ ok: true, token, username: row.username }, 201);
      }
      if (path === "/api/login" && req.method === "POST") {
        const { username = "", password = "" } = await body(req);
        const row = (await db`SELECT * FROM users WHERE lower(username) = lower(${String(username).trim()})`)[0];
        if (!row || !(await Bun.password.verify(String(password), row.pass_hash))) return fail("Nom d'utilisateur ou mot de passe incorrect.", 401);
        const token = newToken();
        await db`INSERT INTO sessions (token, user_id) VALUES (${token}, ${row.id})`;
        return json({ ok: true, token, username: row.username });
      }
      if (path === "/api/logout" && req.method === "POST") {
        const t = (req.headers.get("Authorization") || "").replace(/^Bearer /, "");
        if (t) await db`DELETE FROM sessions WHERE token = ${t}`;
        return json({ ok: true });
      }
      if (path === "/api/me") {
        const u = await currentUser(req);
        return u ? json({ ok: true, username: u.username }) : fail("Non connecté", 401);
      }

      if (path === "/api/player/check" && req.method === "POST") {
        const { game = "", playerId = "" } = await body(req);
        const g = GAMES[game];
        if (!g) return fail("Jeu inconnu");
        const id = String(playerId).trim();
        if (!g.byId) return id.length >= 3 ? json({ ok: true, nickname: id }) : fail("Entre ton nom d'utilisateur.");
        if (!(g.re || /^\d{5,14}$/).test(id)) return fail(g.fmt ? `Format attendu : ${g.fmt}` : "Un ID contient seulement des chiffres (5 à 14).");
        const r = await checkPlayer(game, id);
        return r.found ? json({ ok: true, nickname: r.nickname }) : fail("Aucun compte trouvé avec cet ID.", 404);
      }

      if (path === "/api/orders" && req.method === "POST") {
        const user = await currentUser(req);
        const { game = "", pack = -1, playerId = "", operator = "", phone = "" } = await body(req);
        const g = GAMES[game];
        if (!g) return fail("Jeu inconnu");
        const p = g.p[Number(pack)];
        if (!p) return fail("Montant inconnu");
        const id = String(playerId).trim();
        let nickname = id;
        if (g.byId) {
          if (!(g.re || /^\d{5,14}$/).test(id)) return fail("ID joueur invalide.");
          const c = await checkPlayer(game, id);
          if (!c.found) return fail("Aucun compte trouvé avec cet ID.", 404);
          nickname = c.nickname!;
        }
        const tel = String(phone).replace(/\D/g, "").replace(/^241/, "");
        if (!/^0\d{8}$/.test(tel)) return fail("Numéro invalide : 9 chiffres, par exemple 077 12 34 56.");
        if (!OPS[operator]) return fail("Choisis Airtel Money ou Moov Money.");
        if (!OPS[operator].includes(tel.slice(0, 3))) return fail(`Ce numéro n'est pas un numéro ${operator === "airtel" ? "Airtel" : "Moov"}.`);
        const ref = newRef();
        await db`INSERT INTO orders (ref, user_id, game, qty, price, supplier_amount, margin, player_id, nickname, operator, phone, status)
                 VALUES (${ref}, ${user?.id ?? null}, ${game}, ${p[0]}, ${p[2]}, ${p[1]}, ${p[2] - p[1]}, ${id}, ${nickname}, ${operator}, ${tel}, 'awaiting_payment')`;
        await log(ref, "payment_requested", { mode: PAY_MODE, amount: p[2], operator });
        if (PAY_MODE === "simulation") simulatePayment(ref, tel);
        return json({ ok: true, order: pub((await db`SELECT * FROM orders WHERE ref = ${ref}`)[0]) }, 201);
      }
      if (path === "/api/orders" && req.method === "GET") {
        const user = await currentUser(req);
        if (!user) return fail("Non connecté", 401);
        const rows = await db`SELECT * FROM orders WHERE user_id = ${user.id} ORDER BY created_at DESC LIMIT 50`;
        return json({ ok: true, orders: rows.map(pub) });
      }
      const m = path.match(/^\/api\/orders\/(GG-[A-Z0-9]+)$/);
      if (m && req.method === "GET") {
        const o = (await db`SELECT * FROM orders WHERE ref = ${m[1]}`)[0];
        return o ? json({ ok: true, order: pub(o) }) : fail("Commande introuvable", 404);
      }
      // Rappel de l'agrégateur (sera protégé par signature avec le vrai fournisseur)
      if (path === "/api/payments/callback" && req.method === "POST") {
        if (PAY_MODE === "simulation") return fail("Rappel externe désactivé en simulation", 403);
        return fail("Fournisseur non configuré", 501);
      }
      return fail("Introuvable", 404);
    } catch (e) {
      console.error(e);
      return fail("Erreur serveur", 500);
    }
  },
});
console.log("GODSON SHOP API prête");
