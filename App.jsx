import React, { useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  CreditCard,
  CheckCircle2,
  Timer as TimerIcon,
  ShieldCheck,
  MapPin,
  Settings,
  PackageCheck,
  QrCode,
  Lock,
  Unlock,
  Wallet,
  Bike,
  History,
  FileText,
  Plus,
  X,
  Home,
} from "lucide-react";

/**
 * PADDLE RENTAL – MVP (Front‑Only)
 * ------------------------------------------------------------
 * • Location de paddle en libre‑service (stations + casiers)
 * • Réservation et départ autonome (code/QR pour ouvrir un casier)
 * • Paiement + caution (mode Simulation sans serveur). 
 *   → Pour un vrai paiement : connecter Stripe depuis Paramètres (contrat API inclus).
 * • Retour / clôture avec calcul de dépassement et capture de caution si besoin.
 * • Espace Admin (tarifs, dépôt, inventaire, stations, rapports mini)
 *
 * Technique: React + Tailwind + Framer Motion + Lucide icons. Données en localStorage.
 * NB: La partie paiement réelle requiert un backend (Stripe). Tout est prêt côté front.
 */

// ---------- Helpers ----------
const cls = (...arr) => arr.filter(Boolean).join(" ");
const load = (k, fallback) => {
  try { const raw = localStorage.getItem(k); return raw ? JSON.parse(raw) : fallback; } catch { return fallback; }
};
const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));
const nowIso = () => new Date().toISOString();
const uid = () => Math.random().toString(36).slice(2, 10);
const fourDigits = () => String(Math.floor(1000 + Math.random() * 9000));
const minutesBetween = (a, b) => Math.max(0, Math.round((new Date(b) - new Date(a)) / 60000));

// ---------- Domain ----------
const DEFAULT_STATIONS = [
  {
    id: "st-annecy",
    name: "Annecy – Plage d'Albigny",
    coords: { lat: 45.911, lng: 6.156 },
    lockers: 8,
    address: "Avenue du Petit Port, 74000 Annecy",
  },
  {
    id: "st-leman",
    name: "Lac Léman – Genève Eaux-Vives",
    coords: { lat: 46.207, lng: 6.165 },
    lockers: 10,
    address: "Plage des Eaux-Vives, 1207 Genève",
  },
];

const DEFAULT_PRICING = {
  currency: "EUR",
  pricePerHour: 18, // € / heure
  minMinutes: 60, // durée minimale facturée
  deposit: 150, // caution
  lateFeePer30: 8, // pénalité par tranche de 30 min entamée
};

// Board inventory (1 board per locker slot in MVP)
const DEFAULT_INVENTORY = (
  stations => stations.flatMap(st => Array.from({ length: st.lockers }, (_, i) => ({
    id: `${st.id}-lk-${i + 1}`,
    stationId: st.id,
    lockerNumber: i + 1,
    size: i % 3 === 0 ? "Compact 9'6" : i % 3 === 1 ? "Allround 10'6" : "XL 11'6",
    status: "available", // available | reserved | out | maintenance
  })))
)(DEFAULT_STATIONS);

// ---------- Payment Simulation (no server) ----------
/**
 * This simulates a payment gateway to validate flows.
 * Records operations and mimics: price charge + deposit authorization/capture/refund.
 */
const PaySim = {
  authorizeDeposit: async ({ amount, cardLast4 }) => {
    await wait(600);
    return { id: `auth_${uid()}`, status: "authorized", amount, cardLast4 };
  },
  chargeRental: async ({ amount }) => {
    await wait(600);
    return { id: `ch_${uid()}`, status: "succeeded", amount };
  },
  captureDeposit: async ({ authId, reason }) => {
    await wait(400);
    return { id: `cap_${uid()}`, status: "captured", authId, reason };
  },
  refundDeposit: async ({ authId }) => {
    await wait(400);
    return { id: `rf_${uid()}`, status: "refunded", authId };
  },
};

const wait = (ms) => new Promise(res => setTimeout(res, ms));

// ---------- App ----------
export default function App() {
  // theme
  const [dark, setDark] = useState(() => load("paddle_dark", true));
  useEffect(() => save("paddle_dark", dark), [dark]);

  // data stores
  const [stations, setStations] = useState(() => load("paddle_stations", DEFAULT_STATIONS));
  useEffect(() => save("paddle_stations", stations), [stations]);

  const [inventory, setInventory] = useState(() => load("paddle_inventory", DEFAULT_INVENTORY));
  useEffect(() => save("paddle_inventory", inventory), [inventory]);

  const [pricing, setPricing] = useState(() => load("paddle_pricing", DEFAULT_PRICING));
  useEffect(() => save("paddle_pricing", pricing), [pricing]);

  const [bookings, setBookings] = useState(() => load("paddle_bookings", []));
  useEffect(() => save("paddle_bookings", bookings), [bookings]);

  // tabs
  const TABS = [
    { key: "home", label: "Accueil", icon: Home },
    { key: "reserve", label: "Réserver", icon: CreditCard },
    { key: "depart", label: "Départ", icon: Unlock },
    { key: "retour", label: "Retour", icon: Lock },
    { key: "historique", label: "Historique", icon: History },
    { key: "admin", label: "Admin", icon: Settings },
  ];
  const [tab, setTab] = useState("home");

  // selection state for reservation
  const [selStation, setSelStation] = useState(stations[0]?.id || "");
  const availableBoards = useMemo(
    () => inventory.filter(b => b.stationId === selStation && b.status === "available"),
    [inventory, selStation]
  );
  const [selBoardId, setSelBoardId] = useState(availableBoards[0]?.id || "");
  useEffect(() => {
    // keep selected board valid when station changes
    if (!availableBoards.find(b => b.id === selBoardId)) {
      setSelBoardId(availableBoards[0]?.id || "");
    }
  }, [selStation, availableBoards]);

  const [durationMin, setDurationMin] = useState(120);
  const [user, setUser] = useState(() => load("paddle_user", { firstName: "", lastName: "", phone: "", email: "" }));
  useEffect(() => save("paddle_user", user), [user]);

  // computed price
  const price = useMemo(() => computePrice(durationMin, pricing), [durationMin, pricing]);

  // payment mode: simulation vs stripe
  const [useRealStripe, setUseRealStripe] = useState(() => load("paddle_use_stripe", false));
  useEffect(() => save("paddle_use_stripe", useRealStripe), [useRealStripe]);

  // stripe config (for integration later)
  const [stripeCfg, setStripeCfg] = useState(() => load("paddle_stripe", { publishableKey: "", backendUrl: "" }));
  useEffect(() => save("paddle_stripe", stripeCfg), [stripeCfg]);

  // UI helpers
  const scrollRef = useRef(null);
  const scrollTop = () => scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });

  // actions
  const createBooking = async () => {
    if (!selBoardId) return alert("Aucun paddle disponible sur cette station.");
    if (!user.firstName || !user.lastName || !user.phone || !user.email) return alert("Renseigne tes infos.");

    // Payment flow
    if (useRealStripe && stripeCfg.publishableKey && stripeCfg.backendUrl) {
      alert("\nMode Stripe réel activé.\n\n→ Ce front va appeler votre backend pour créer un PaymentIntent (location) + une autorisation de caution.\n→ Configurez les champs dans Admin > Paiement.\n\nPour la démo, on passe en simulation.");
    }

    // Simulate: charge rental + authorize deposit
    const auth = await PaySim.authorizeDeposit({ amount: pricing.deposit, cardLast4: "4242" });
    const charge = await PaySim.chargeRental({ amount: price.total });
    const code = [fourDigits(), fourDigits()].join("-"); // ex: 4721-8390

    const booking = {
      id: `bk_${uid()}`,
      createdAt: nowIso(),
      user,
      stationId: selStation,
      boardId: selBoardId,
      plannedMinutes: durationMin,
      priceSnapshot: price,
      deposit: { amount: pricing.deposit, auth },
      payment: { charge },
      status: "booked", // booked -> out -> returned -> closed
      pickupCode: code,
    };

    setBookings(b => [booking, ...b]);
    setInventory(inv => inv.map(x => x.id === selBoardId ? { ...x, status: "reserved" } : x));
    setTab("depart");
    scrollTop();
  };

  const startRide = (codeInput) => {
    const booking = bookings.find(b => b.pickupCode === (codeInput || "").trim() && b.status === "booked");
    if (!booking) return alert("Code invalide ou déjà utilisé.");
    const startAt = nowIso();
    setBookings(list => list.map(b => b.id === booking.id ? { ...b, status: "out", startAt } : b));
    setInventory(inv => inv.map(x => x.id === booking.boardId ? { ...x, status: "out" } : x));
    alert("Casier déverrouillé ✨ Bon ride !");
  };

  const finishRide = async (codeInput) => {
    const booking = bookings.find(b => b.pickupCode === (codeInput || "").trim() && b.status === "out");
    if (!booking) return alert("Code invalide ou déjà clôturé.");
    const endAt = nowIso();
    const usedMin = minutesBetween(booking.startAt, endAt);

    // Overrun fees
    let extra = 0; let extraReason = "";
    const over = Math.max(0, usedMin - booking.plannedMinutes);
    if (over > 0) {
      const blocks = Math.ceil(over / 30);
      extra = blocks * pricing.lateFeePer30;
      extraReason = `Retard ${over} min (x${blocks}×30min)`;
    }

    // For damages/manual capture, admin can later capture.
    let depositOp = null;
    if (extra > 0) {
      depositOp = await PaySim.captureDeposit({ authId: booking.deposit.auth.id, reason: extraReason });
    } else {
      depositOp = await PaySim.refundDeposit({ authId: booking.deposit.auth.id });
    }

    const updated = {
      ...booking,
      status: "returned",
      endAt,
      usage: { usedMin, overMin: over },
      extraFee: { amount: extra, reason: extraReason },
      deposit: { ...booking.deposit, post: depositOp },
    };

    setBookings(list => list.map(b => b.id === booking.id ? updated : b));
    setInventory(inv => inv.map(x => x.id === booking.boardId ? { ...x, status: "available" } : x));
    alert(extra > 0 ? `Retour OK. Pénalité ${fmtMoney(extra, pricing.currency)} déduite de la caution.` : "Retour OK. Caution libérée.");
    setTab("historique");
    scrollTop();
  };

  // UI
  return (
    <div className={cls("min-h-screen", dark ? "bg-zinc-950 text-zinc-100" : "bg-zinc-50 text-zinc-900")}> 
      <Header dark={dark} setDark={setDark} />

      <main ref={scrollRef} className="max-w-6xl mx-auto px-4 py-6 grid md:grid-cols-[260px_1fr] gap-6">
        <Sidebar TABS={TABS} tab={tab} setTab={setTab} stations={stations} inventory={inventory} bookings={bookings} />

        <section>
          <AnimatePresence mode="popLayout">
            {tab === "home" && (
              <motion.div key="home" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }}>
                <Grid cols={2}>
                  <Card title="Location Paddle – Libre Service">
                    <p className="text-sm leading-relaxed">
                      Réserve, paie, récupère un paddle en autonomie via un <strong>code de casier</strong>. 
                      Une <strong>caution</strong> est bloquée à la prise en charge. Au retour, elle est libérée ou partiellement capturée en cas de dépassement/dégâts.
                    </p>
                  </Card>
                  <Card title="Comment ça marche ?">
                    <ol className="text-sm list-decimal pl-5 space-y-2">
                      <li>Choisis ta <strong>station</strong>, la <strong>durée</strong> et confirme le paiement.</li>
                      <li>Reçois un <strong>code</strong> pour ouvrir le casier et récupérer le paddle + leash + pagaie + gilet.</li>
                      <li>Au retour, saisis le code pour <strong>verrouiller</strong> et clôturer. Les frais éventuels sont déduits de la caution.</li>
                    </ol>
                  </Card>
                </Grid>
              </motion.div>
            )}

            {tab === "reserve" && (
              <motion.div key="reserve" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }}>
                <Card title="Réserver">
                  <div className="grid md:grid-cols-2 gap-6">
                    <div className="space-y-4">
                      <Field label="Station">
                        <select value={selStation} onChange={e => setSelStation(e.target.value)} className="w-full rounded-xl border border-zinc-300 dark:border-zinc-700 bg-transparent px-3 py-2">
                          {stations.map(s => (<option key={s.id} value={s.id}>{s.name}</option>))}
                        </select>
                      </Field>
                      <Field label="Paddle disponible">
                        <select value={selBoardId} onChange={e => setSelBoardId(e.target.value)} className="w-full rounded-xl border border-zinc-300 dark:border-zinc-700 bg-transparent px-3 py-2">
                          {availableBoards.map(b => (
                            <option key={b.id} value={b.id}>Casier {b.lockerNumber} • {b.size}</option>
                          ))}
                        </select>
                        {availableBoards.length === 0 && (
                          <p className="text-xs text-amber-500 mt-2">Aucun paddle dispo à cette station pour le moment.</p>
                        )}
                      </Field>
                      <Field label={`Durée (min) – min {${'${'}pricing.minMinutes{'}'}}`}>
                        <input type="number" min={pricing.minMinutes} step={15} value={durationMin} onChange={e => setDurationMin(Number(e.target.value))} className="w-full rounded-xl border border-zinc-300 dark:border-zinc-700 bg-transparent px-3 py-2" />
                      </Field>
                      <Field label="Tes infos">
                        <div className="grid grid-cols-2 gap-2">
                          <input placeholder="Prénom" value={user.firstName} onChange={e => setUser({ ...user, firstName: e.target.value })} className="rounded-xl border border-zinc-300 dark:border-zinc-700 bg-transparent px-3 py-2" />
                          <input placeholder="Nom" value={user.lastName} onChange={e => setUser({ ...user, lastName: e.target.value })} className="rounded-xl border border-zinc-300 dark:border-zinc-700 bg-transparent px-3 py-2" />
                          <input placeholder="Téléphone" value={user.phone} onChange={e => setUser({ ...user, phone: e.target.value })} className="rounded-xl border border-zinc-300 dark:border-zinc-700 bg-transparent px-3 py-2" />
                          <input placeholder="Email" value={user.email} onChange={e => setUser({ ...user, email: e.target.value })} className="rounded-xl border border-zinc-300 dark:border-zinc-700 bg-transparent px-3 py-2" />
                        </div>
                      </Field>
                    </div>

                    <div className="space-y-4">
                      <Summary pricing={pricing} price={price} />
                      <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 p-4">
                        <div className="flex items-center gap-2 text-sm"><ShieldCheck size={16}/> Caution bloquée: <strong className="ml-1">{fmtMoney(pricing.deposit, pricing.currency)}</strong></div>
                        <p className="text-xs text-zinc-500 mt-1">Libération automatique au retour si tout est OK. En cas de retard, déduction d'une pénalité par 30 min.</p>
                      </div>
                      <button onClick={createBooking} className="w-full rounded-xl px-4 py-3 bg-indigo-600 text-white hover:bg-indigo-700 inline-flex items-center justify-center gap-2">
                        <CreditCard size={18}/> Payer & réserver maintenant
                      </button>
                      <p className="text-xs text-zinc-500">Mode actuel: {useRealStripe ? "Stripe (réel)" : "Simulation"}. Change dans l'onglet Admin.</p>
                    </div>
                  </div>
                </Card>
              </motion.div>
            )}

            {tab === "depart" && (
              <motion.div key="depart" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }}>
                <Card title="Départ – Ouvrir le casier">
                  <DepartPanel bookings={bookings} startRide={startRide} stations={stations} inventory={inventory} />
                </Card>
              </motion.div>
            )}

            {tab === "retour" && (
              <motion.div key="retour" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }}>
                <Card title="Retour – Clôturer la location">
                  <ReturnPanel bookings={bookings} finishRide={finishRide} />
                </Card>
              </motion.div>
            )}

            {tab === "historique" && (
              <motion.div key="historique" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }}>
                <Card title="Historique">
                  <HistoryTable bookings={bookings} stations={stations} pricing={pricing} />
                </Card>
              </motion.div>
            )}

            {tab === "admin" && (
              <motion.div key="admin" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }}>
                <AdminPanel stations={stations} setStations={setStations} inventory={inventory} setInventory={setInventory} pricing={pricing} setPricing={setPricing} useRealStripe={useRealStripe} setUseRealStripe={setUseRealStripe} stripeCfg={stripeCfg} setStripeCfg={setStripeCfg} />
              </motion.div>
            )}
          </AnimatePresence>
        </section>
      </main>

      <footer className="max-w-6xl mx-auto px-4 pb-10 text-xs text-zinc-500">
        <p>Prototype – Front prêt pour connecter un backend Paiement & Casier. Dis-moi si tu veux que je génère l'API Node/Stripe.</p>
      </footer>
    </div>
  );
}

// ---------- UI Components ----------
function Header({ dark, setDark }) {
  return (
    <header className="sticky top-0 z-40 backdrop-blur supports-[backdrop-filter]:bg-white/50 dark:supports-[backdrop-filter]:bg-black/20 border-b border-zinc-200/50 dark:border-zinc-800/60">
      <div className="max-w-6xl mx-auto px-4 py-3 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-2xl bg-gradient-to-br from-cyan-500 to-blue-600" />
          <h1 className="text-lg font-semibold tracking-tight">Paddle en Libre Service</h1>
          <span className="px-2 py-0.5 text-xs rounded-full bg-zinc-200 dark:bg-zinc-800">MVP</span>
        </div>
        <button onClick={() => setDark(d => !d)} className="inline-flex items-center gap-2 rounded-xl px-3 py-2 border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition">
          {dark ? "Thème clair" : "Thème sombre"}
        </button>
      </div>
    </header>
  );
}

function Sidebar({ TABS, tab, setTab, stations, inventory, bookings }) {
  const outCount = inventory.filter(i => i.status === "out").length;
  const reservedCount = inventory.filter(i => i.status === "reserved").length;
  const bookedToday = bookings.filter(b => new Date(b.createdAt).toDateString() === new Date().toDateString()).length;
  return (
    <nav className="md:sticky md:top-16 space-y-3">
      <ul className="space-y-2">
        {TABS.map(({ key, label, icon: Icon }) => (
          <li key={key}>
            <button onClick={() => setTab(key)} className={cls("w-full flex items中心 gap-3 px-3 py-2 rounded-xl border transition", tab === key ? "border-cyan-500 bg-cyan-50 text-cyan-700 dark:bg-cyan-950/40 dark:text-cyan-300" : "border-zinc-200 hover:bg-zinc-100 dark:border-zinc-800 dark:hover:bg-zinc-800")}> <Icon size={18} /> <span className="text-sm font-medium">{label}</span></button>
          </li>
        ))}
      </ul>
      <div className="p-4 rounded-2xl border border-zinc-200 dark:border-zinc-800 space-y-2 text-sm">
        <div className="flex items-center gap-2"><PackageCheck size={16}/> Dispos: <strong>{inventory.filter(i=>i.status==='available').length}</strong></div>
        <div className="flex items-center gap-2"><Unlock size={16}/> En sortie: <strong>{outCount}</strong></div>
        <div className="flex items-center gap-2"><CreditCard size={16}/> Réservations du jour: <strong>{bookedToday}</strong></div>
      </div>
      <div className="p-4 rounded-2xl border border-zinc-200 dark:border-zinc-800 text-xs text-zinc-500">
        <p>Stations actives:</p>
        <ul className="mt-1 space-y-1">
          {stations.map(s => (<li key={s.id} className="flex items-center gap-2"><MapPin size={14}/> {s.name}</li>))}
        </ul>
      </div>
    </nav>
  );
}

function Card({ title, children }) {
  return (
    <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white/70 dark:bg-zinc-900/40 shadow-sm">
      <div className="px-5 py-4 border-b border-zinc-200/60 dark:border-zinc-800/60 flex items-center gap-2">
        <h2 className="font-semibold">{title}</h2>
      </div>
      <div className="p-5">{children}</div>
    </div>
  );
}

function Grid({ cols = 2, children }) {
  return <div className={`grid md:grid-cols-${cols} gap-6`}>{children}</div>;
}

function Field({ label, children }) {
  return (
    <label className="block text-sm">
      <span className="text-zinc-500">{label}</span>
      <div className="mt-1">{children}</div>
    </label>
  );
}

function Summary({ pricing, price }) {
  return (
    <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 p-4">
      <div className="flex items-center gap-2 text-sm mb-3"><Wallet size={16}/> Récapitulatif</div>
      <div className="text-sm space-y-1">
        <div className="flex justify-between"><span>Tarif horaire</span><span>{fmtMoney(pricing.pricePerHour, pricing.currency)}/h</span></div>
        <div className="flex justify-between"><span>Durée facturée</span><span>{price.billableMin} min</span></div>
        <div className="flex justify-between"><span>Location</span><span>{fmtMoney(price.base, pricing.currency)}</span></div>
        <div className="flex justify-between"><span>Frais</span><span>{fmtMoney(price.fees, pricing.currency)}</span></div>
        <div className="border-t border-dashed my-2"></div>
        <div className="flex justify-between font-semibold"><span>Total</span><span>{fmtMoney(price.total, pricing.currency)}</span></div>
      </div>
    </div>
  );
}

function DepartPanel({ bookings, startRide, stations, inventory }) {
  const [code, setCode] = useState("");
  const next = bookings.find(b => b.status === "booked");
  return (
    <div className="grid md:grid-cols-2 gap-6">
      <div>
        <Field label="Code de casier (ex: 4721-8390)">
          <input value={code} onChange={e => setCode(e.target.value)} placeholder="XXXX-XXXX" className="w-full rounded-xl border border-zinc-300 dark:border-zinc-700 bg-transparent px-3 py-2 tracking-widest"/>
        </Field>
        <div className="mt-3 flex gap-2">
          <button onClick={() => startRide(code)} className="rounded-xl px-4 py-2 bg-emerald-600 text-white hover:bg-emerald-700 inline-flex items-center gap-2"><Unlock size={16}/> Ouvrir</button>
          <button onClick={() => setCode("")} className="rounded-xl px-4 py-2 border border-zinc-300 dark:border-zinc-700">Effacer</button>
        </div>
        <p className="text-xs text-zinc-500 mt-2">Astuce: tu peux copier-coller le code depuis l'email/SMS de confirmation.</p>
      </div>
      <div>
        <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 p-4">
          <div className="text-sm font-medium mb-2">Prochaine réservation</div>
          {next ? (
            <div className="text-sm space-y-1">
              <Row k="Nom" v={`${next.user.firstName} ${next.user.lastName}`} />
              <Row k="Station" v={stations.find(s=>s.id===next.stationId)?.name || next.stationId} />
              <Row k="Casier" v={`#${inventory.find(i=>i.id===next.boardId)?.lockerNumber}`} />
              <Row k="Durée prévue" v={`${next.plannedMinutes} min`} />
              <Row k="Code" v={<code className="font-mono text-base">{next.pickupCode}</code>} />
              <Row k="Paiement" v={<span className="inline-flex items-center gap-1"><CheckCircle2 size={14}/> OK</span>} />
            </div>
          ) : (
            <p className="text-sm text-zinc-500">Aucune réservation en attente.</p>
          )}
        </div>
      </div>
    </div>
  );
}

function ReturnPanel({ bookings, finishRide }) {
  const [code, setCode] = useState("");
  const active = bookings.find(b => b.status === "out");
  return (
    <div className="grid md:grid-cols-2 gap-6">
      <div>
        <Field label="Code de casier (retour)">
          <input value={code} onChange={e => setCode(e.target.value)} placeholder="XXXX-XXXX" className="w-full rounded-xl border border-zinc-300 dark:border-zinc-700 bg-transparent px-3 py-2 tracking-widest"/>
        </Field>
        <div className="mt-3 flex gap-2">
          <button onClick={() => finishRide(code)} className="rounded-xl px-4 py-2 bg-indigo-600 text-white hover:bg-indigo-700 inline-flex items-center gap-2"><Lock size={16}/> Clôturer</button>
          <button onClick={() => setCode("")} className="rounded-xl px-4 py-2 border border-zinc-300 dark:border-zinc-700">Effacer</button>
        </div>
        <p className="text-xs text-zinc-500 mt-2">Le casier se reverrouille. La caution est libérée si tout est OK, sinon pénalité.</p>
      </div>
      <div>
        <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 p-4">
          <div className="text-sm font-medium mb-2">Sortie en cours</div>
          {active ? (
            <div className="text-sm space-y-1">
              <Row k="Client" v={`${active.user.firstName} ${active.user.lastName}`} />
              <Row k="Départ" v={fmtDT(active.startAt)} />
              <Row k="Durée prévue" v={`${active.plannedMinutes} min`} />
              <Row k="Caution" v={fmtMoney(active.deposit.amount, "EUR")} />
            </div>
          ) : (
            <p className="text-sm text-zinc-500">Aucune sortie trouvée.</p>
          )}
        </div>
      </div>
    </div>
  );
}

function HistoryTable({ bookings, stations, pricing }) {
  if (bookings.length === 0) return <p className="text-sm text-zinc-500">Pas encore d'historique.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-zinc-500">
          <tr className="text-left">
            <th className="py-2 pr-4">Date</th>
            <th className="py-2 pr-4">Client</th>
            <th className="py-2 pr-4">Station</th>
            <th className="py-2 pr-4">Casier</th>
            <th className="py-2 pr-4">Statut</th>
            <th className="py-2 pr-4 text-right">Total</th>
            <th className="py-2 pr-4 text-right">Pénalité</th>
          </tr>
        </thead>
        <tbody>
          {bookings.map(b => (
            <tr key={b.id} className="border-t border-zinc-200 dark:border-zinc-800 align-top">
              <td className="py-2 pr-4 whitespace-nowrap">{fmtDT(b.createdAt)}</td>
              <td className="py-2 pr-4">{b.user.firstName} {b.user.lastName}<div className="text-xs text-zinc-500">{b.user.phone}</div></td>
              <td className="py-2 pr-4">{stations.find(s=>s.id===b.stationId)?.name || b.stationId}</td>
              <td className="py-2 pr-4">#{b.boardId.split("-").pop()}</td>
              <td className="py-2 pr-4">{statusBadge(b.status)}</td>
              <td className="py-2 pr-4 text-right">{fmtMoney(b.priceSnapshot.total, pricing.currency)}</td>
              <td className="py-2 pr-4 text-right">{b.extraFee?.amount ? fmtMoney(b.extraFee.amount, pricing.currency) : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AdminPanel({ stations, setStations, inventory, setInventory, pricing, setPricing, useRealStripe, setUseRealStripe, stripeCfg, setStripeCfg }) {
  // add station
  const [newStation, setNewStation] = useState({ name: "", address: "", lockers: 6 });

  const addStation = () => {
    if (!newStation.name || !newStation.lockers) return;
    const id = `st_${uid()}`;
    const st = { id, name: newStation.name, address: newStation.address, coords: null, lockers: Number(newStation.lockers) };
    setStations(s => [...s, st]);
    const more = Array.from({ length: st.lockers }, (_, i) => ({ id: `${st.id}-lk-${i + 1}`, stationId: st.id, lockerNumber: i + 1, size: "Allround 10'6", status: "available" }));
    setInventory(inv => [...inv, ...more]);
    setNewStation({ name: "", address: "", lockers: 6 });
  };

  const updatePricing = (patch) => setPricing(p => ({ ...p, ...patch }));

  return (
    <div className="grid xl:grid-cols-2 gap-6">
      <Card title="Tarifs & Règles">
        <div className="grid md:grid-cols-2 gap-3 text-sm">
          <Field label="Devise">
            <select value={pricing.currency} onChange={e=>updatePricing({ currency: e.target.value })} className="w-full rounded-xl border border-zinc-300 dark:border-zinc-700 bg-transparent px-3 py-2">
              <option>EUR</option>
              <option>CHF</option>
            </select>
          </Field>
          <Field label="Prix / heure">
            <input type="number" value={pricing.pricePerHour} onChange={e=>updatePricing({ pricePerHour: Number(e.target.value) })} className="w-full rounded-xl border border-zinc-300 dark:border-zinc-700 bg-transparent px-3 py-2"/>
          </Field>
          <Field label="Durée minimale (min)">
            <input type="number" value={pricing.minMinutes} onChange={e=>updatePricing({ minMinutes: Number(e.target.value) })} className="w-full rounded-xl border border-zinc-300 dark:border-zinc-700 bg-transparent px-3 py-2"/>
          </Field>
          <Field label="Caution (déposit)">
            <input type="number" value={pricing.deposit} onChange={e=>updatePricing({ deposit: Number(e.target.value) })} className="w-full rounded-xl border border-zinc-300 dark:border-zinc-700 bg-transparent px-3 py-2"/>
          </Field>
          <Field label="Pénalité / 30 min">
            <input type="number" value={pricing.lateFeePer30} onChange={e=>updatePricing({ lateFeePer30: Number(e.target.value) })} className="w-full rounded-xl border border-zinc-300 dark:border-zinc-700 bg-transparent px-3 py-2"/>
          </Field>
        </div>
      </Card>

      <Card title="Stations & Inventaire">
        <div className="grid md:grid-cols-3 gap-2">
          <input placeholder="Nom" value={newStation.name} onChange={e=>setNewStation(s=>({ ...s, name: e.target.value }))} className="rounded-xl border border-zinc-300 dark:border-zinc-700 bg-transparent px-3 py-2"/>
          <input placeholder="Adresse" value={newStation.address} onChange={e=>setNewStation(s=>({ ...s, address: e.target.value }))} className="rounded-xl border border-zinc-300 dark:border-zinc-700 bg-transparent px-3 py-2"/>
          <input type="number" min={1} placeholder="# casiers" value={newStation.lockers} onChange={e=>setNewStation(s=>({ ...s, lockers: Number(e.target.value) }))} className="rounded-xl border border-zinc-300 dark:border-zinc-700 bg-transparent px-3 py-2"/>
        </div>
        <div className="mt-2 flex justify-end">
          <button onClick={addStation} className="rounded-xl px-3 py-2 bg-emerald-600 text-white hover:bg-emerald-700 inline-flex items-center gap-2"><Plus size={16}/> Ajouter la station</button>
        </div>
        <div className="mt-4 text-sm">
          <div className="text-zinc-500 mb-1">Inventaire</div>
          <ul className="max-h-52 overflow-auto space-y-1">
            {inventory.map(it => (
              <li key={it.id} className="flex items-center justify-between gap-2 p-2 rounded-lg border border-zinc-200 dark:border-zinc-800">
                <span className="text-xs">{stations.find(s=>s.id===it.stationId)?.name || it.stationId} • Casier {it.lockerNumber} • {it.size}</span>
                <span className={cls("text-xs px-2 py-0.5 rounded-full", it.status === 'available' ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300' : it.status === 'reserved' ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300' : it.status === 'out' ? 'bg-sky-100 text-sky-700 dark:bg-sky-900/30 dark:text-sky-300' : 'bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300')}>{it.status}</span>
              </li>
            ))}
          </ul>
        </div>
      </Card>

      <Card title="Paiement & Caution">
        <div className="space-y-3 text-sm">
          <div className="flex items-center justify-between">
            <span>Mode paiement</span>
            <div className="flex items-center gap-2">
              <button onClick={()=>setUseRealStripe(false)} className={cls("rounded-xl px-3 py-1.5 border", !useRealStripe ? "border-cyan-500 bg-cyan-50 text-cyan-700" : "border-zinc-300 dark:border-zinc-700")}>Simulation</button>
              <button onClick={()=>setUseRealStripe(true)} className={cls("rounded-xl px-3 py-1.5 border", useRealStripe ? "border-cyan-500 bg-cyan-50 text-cyan-700" : "border-zinc-300 dark:border-zinc-700")}>Stripe (réel)</button>
            </div>
          </div>
          <div className="grid md:grid-cols-2 gap-2">
            <input placeholder="Clé publique Stripe" value={stripeCfg.publishableKey} onChange={e=>setStripeCfg({ ...stripeCfg, publishableKey: e.target.value })} className="rounded-xl border border-zinc-300 dark:border-zinc-700 bg-transparent px-3 py-2"/>
            <input placeholder="Backend URL (ex: https://api.exemple.com)" value={stripeCfg.backendUrl} onChange={e=>setStripeCfg({ ...stripeCfg, backendUrl: e.target.value })} className="rounded-xl border border-zinc-300 dark:border-zinc-700 bg-transparent px-3 py-2"/>
          </div>
          <details className="p-3 rounded-xl border border-dashed border-zinc-300 dark:border-zinc-700">
            <summary className="cursor-pointer">Contrat d'API attendu (Node/Stripe)</summary>
            <div className="text-xs mt-2 space-y-2">
{`POST /payments/create-intents
Body: { amountRental: number, currency: 'EUR'|'CHF', deposit: number, customer: {firstName,lastName,phone,email}, meta: {stationId, boardId, plannedMinutes} }
Resp: { rentalIntentClientSecret: string, depositIntentId: string, pickupCode: string }

POST /payments/capture-deposit
Body: { depositIntentId: string, amount: number, reason?: string }
Resp: { status: 'captured' }

POST /payments/refund-deposit
Body: { depositIntentId: string }
Resp: { status: 'refunded' }
`}
              <p>Stripe: PaymentIntent (location) + PaymentIntent/SetupIntent pour <em>authorization hold</em> de la caution, capture au retour si besoin.</p>
            </div>
          </details>
        </div>
      </Card>

      <Card title="Documents (à afficher avant paiement)">
        <ul className="list-disc pl-5 text-sm space-y-1">
          <li>CGV & Contrat de location</li>
          <li>Décharge de responsabilité / sécurité (gilet, météo, alcool, zones autorisées)</li>
          <li>Politique de caution et pénalités</li>
          <li>Traitement des données (RGPD)</li>
        </ul>
      </Card>
    </div>
  );
}

function Row({ k, v }) {
  return (
    <div className="flex justify-between gap-4">
      <span className="text-zinc-500">{k}</span>
      <span className="text-right">{v}</span>
    </div>
  );
}

function statusBadge(s) {
  const styles = {
    booked: "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300",
    out: "bg-sky-100 text-sky-700 dark:bg-sky-900/30 dark:text-sky-300",
    returned: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300",
    closed: "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
  };
  return <span className={cls("px-2 py-0.5 rounded-full text-xs", styles[s])}>{s}</span>;
}

// ---------- Business logic ----------
function computePrice(minutes, pricing) {
  const billableMin = Math.max(pricing.minMinutes, Math.ceil(minutes / 15) * 15);
  const hours = billableMin / 60;
  const base = round2(hours * pricing.pricePerHour);
  const fees = round2(base * 0.03); // ex: frais plateforme 3% (ajuste ici)
  const total = round2(base + fees);
  return { billableMin, base, fees, total };
}

const round2 = (n) => Math.round(n * 100) / 100;

function fmtMoney(n, ccy) {
  try { return new Intl.NumberFormat('fr-FR', { style:'currency', currency: ccy }).format(n); } catch { return `${n.toFixed(2)} ${ccy}`; }
}
function fmtDT(iso) { return new Date(iso).toLocaleString(); }
