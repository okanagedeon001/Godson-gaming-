// GODSON SHOP — serveur de test (paiement et livraison simulés)
import { SQL } from "bun";

const db = new SQL(Bun.env.DATABASE_URL!);
const PAY_MODE = Bun.env.PAYMENT_MODE || "simulation";
const DELIVERY_MODE = Bun.env.DELIVERY_MODE || "simulation";

const GAMES: Record<string, { n: string; cur: string; byId: boolean; p: number[][]; re?: RegExp; fmt?: string }> = {
  "free-fire": { n: "Free Fire", cur: "Diamants", byId: true, p: [[100,612,800],[210,1218,1550],[530,3047,3800],[1080,6083,7550],[2200,12159,15050]] },
  "pubg-mobile": { n: "PUBG Mobile", cur: "UC", byId: true, p: [[60,600,750],[325,3000,3750],[660,6050,7500],[1800,15150,18750],[3850,30300,37500],[8100,60600,75000]] },
  "call-of-duty-mobile": { n: "Call of Duty Mobile", cur: "CP", byId: true, p: [[80,600,750],[420,3000,3750],[880,6050,7500],[2400,15150,18750],[5000,30300,37500],[10800,60600,75000]] },
  "blood-strike": { n: "Blood Strike", cur: "Gold", byId: true, p: [[105,600,750],[320,1800,2250],[540,3000,3750],[1100,6050,7500],[2260,12100,15000],[5800,30300,37500]] },
  "efootball": { n: "eFootball", cur: "Coins", byId: true, p: [[130,700,900],[300,1650,2050],[550,2900,3600],[1040,5350,6650],[2130,10900,13500],[3250,16350,20250],[5700,26650,33000],[12800,56950,70500]] },
  "mobile-legends": { n: "Mobile Legends", cur: "Diamants", byId: true, re: /^\d{6,12}\s*\(?\d{3,5}\)?$/, fmt: "123456789 (2345)", p: [[86,800,1000],[172,1550,1950],[257,2300,2850],[706,6200,7700],[2195,18850,23350]] },
  "genshin-impact": { n: "Genshin Impact", cur: "Cristaux", byId: true, re: /^[6-9]\d{8}$/, fmt: "712345678", p: [[60,600,750],[330,3000,3750],[1090,9100,11300],[2240,18150,22500],[3880,30300,37500],[8080,60600,75000]] },
  "honor-of-kings": { n: "Honor of Kings", cur: "Tokens", byId: true, p: [[80,600,750],[240,1800,2250],[400,3000,3750],[830,6050,7500],[1245,9100,11300]] },
  "roblox": { n: "Roblox", cur: "Robux", byId: false, p: [[400,3000,3750],[800,6050,7500],[1700,12100,15000],[4500,30300,37500],[10000,60600,75000]] },
};

// Prix de vente = prix officiel + 20 %. Répartition : prix officiel → solde fournisseur, supplément → compte GODSON.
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
      if (path === "/" || path === "/api/health") return json({ ok: true, service: "GODSON SHOP API", payment: PAY_MODE, delivery: DELIVERY_MODE });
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
