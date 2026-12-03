// End-of-Day Despatch Summary
// A snapshot of today's despatch activity — how busy the warehouse was.
// Counts orders despatched today per client, and consignments (parcels) per
// courier for every courier used: Royal Mail, APC and FedEx services are
// grouped under their carrier, DTD pallets and InXpress likewise, and any other
// service (Collection in Person, Our Van, Clients Courier, …) is listed under
// its own name. Royal Mail is almost always 1 parcel/order; APC, FedEx and
// pallet services often split an order across several parcels.
//
// Data is fetched LIVE from Mintsoft (not the local DB) so the figures are
// accurate at the moment the report is run, regardless of last sync time.

const { mintsoftGet } = require('../../mintsoft');
const { startSSE }    = require('../base');
const { DEMO_CLIENTS } = require('../../demo/constants');

const meta = {
  title:       'End-of-Day Despatch',
  description: "Today's despatch activity — orders per client and consignments per courier.",
  icon:        '🚚',
  category:    'operations',
};

const PAGE_LIMIT = 100;

// Map a Mintsoft courier service name to the carrier it is grouped under.
// Every order gets a carrier: known carriers by name, otherwise the service
// name itself, so no courier is ever left out.
const CARRIERS = [
  [/^rm\b|^rm\d|royal mail/i, 'Royal Mail'],
  [/^apc\b/i, 'APC'],
  [/fedex/i, 'FedEx'],
  [/^dtd\b|door to door/i, 'DTD Pallet'],
  [/inxpress/i, 'InXpress'],
  [/\bdpd\b/i, 'DPD'],
  [/\bdhl\b/i, 'DHL'],
  [/\bups\b/i, 'UPS'],
  [/parcelforce/i, 'Parcelforce'],
  [/\bevri\b|hermes/i, 'Evri'],
  [/yodel/i, 'Yodel'],
];
function courierCategory(name) {
  const n = String(name || '').trim();
  if (!n) return 'No courier set';
  for (const [re, carrier] of CARRIERS) if (re.test(n)) return carrier;
  return n;
}

// Orders → [{ courier, orders, consignments, services: [{ name, orders, consignments }] }],
// busiest first.
function aggregateByCourier(orders) {
  const agg = {};
  for (const o of orders) {
    const service = String(o.CourierServiceName || '').trim() || 'No courier set';
    const carrier = courierCategory(o.CourierServiceName);
    const parcels = o.NumberOfParcels || 1;
    const c = (agg[carrier] = agg[carrier] || { courier: carrier, orders: 0, consignments: 0, services: {} });
    c.orders += 1;
    c.consignments += parcels;
    const sv = (c.services[service] = c.services[service] || { name: service, orders: 0, consignments: 0 });
    sv.orders += 1;
    sv.consignments += parcels;
  }
  const byBusiest = (a, b) => b.orders - a.orders || b.consignments - a.consignments || String(a.courier || a.name).localeCompare(String(b.courier || b.name));
  return Object.values(agg)
    .map(c => ({ ...c, services: Object.values(c.services).sort(byBusiest) }))
    .sort(byBusiest);
}

// Local YYYY-MM-DD for "today" (server timezone).
function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Deterministic 32-bit hash of a string (FNV-1a) — used to make demo numbers
// stable within a day but varied between clients/days.
function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

// Demo variant: synthesises a plausible end-of-day summary from the demo
// clients, with no Mintsoft call. Numbers are deterministic per day, so the
// report is stable through the day and shifts naturally from one day to the next.
function runDemo(req, res, session) {
  const send  = startSSE(res);
  const today = todayStr();
  const clients = (session.clients && session.clients.length) ? session.clients : DEMO_CLIENTS;

  const byClient = clients.map(c => {
    const h       = hashStr(`${today}:${c.ID || c.Id || c.id}`);
    const orders  = 6 + (h % 38);
    const parcels = orders + (h >> 5) % Math.max(1, Math.round(orders * 0.4));
    return { clientName: c.Name || c.name, orders, parcels };
  }).sort((a, b) => b.orders - a.orders);

  const totalOrders  = byClient.reduce((s, c) => s + c.orders, 0);
  const totalParcels = byClient.reduce((s, c) => s + c.parcels, 0);

  // Carrier split — Royal Mail dominates; APC/FedEx split orders into more parcels.
  const rm    = Math.round(totalOrders * 0.60);
  const apc   = Math.round(totalOrders * 0.25);
  const fedex = Math.round(totalOrders * 0.10);
  const other = Math.max(0, totalOrders - rm - apc - fedex);
  const demoOrders = [
    ...Array.from({ length: rm }, () => ({ CourierServiceName: 'RM Tracked 48', NumberOfParcels: 1 })),
    ...Array.from({ length: apc }, (_, i) => ({ CourierServiceName: 'APC Next Day', NumberOfParcels: i % 3 ? 1 : 2 })),
    ...Array.from({ length: fedex }, (_, i) => ({ CourierServiceName: 'Fedex Express', NumberOfParcels: i % 2 ? 1 : 2 })),
    ...Array.from({ length: other }, (_, i) => ({ CourierServiceName: i % 2 ? 'Collection in Person' : 'DTD Pallet - Next Day', NumberOfParcels: 1 })),
  ];
  const byCourier = aggregateByCourier(demoOrders);

  // A few ASNs booked in today.
  const asns = [];
  for (const c of clients) {
    const h = hashStr(`${today}:asn:${c.ID || c.Id || c.id}`);
    if (h % 3 === 0) continue;                       // not every client receives stock today
    asns.push({
      asnNumber:   900000 + (h % 9000),
      clientName:  c.Name || c.name,
      poReference: `PO-${1000 + (h % 9000)}`,
      quantity:    50 + (h % 600),
      status:      ['Booked In', 'Part Received'][h % 2],
    });
  }
  asns.sort((a, b) => a.clientName.localeCompare(b.clientName));

  send({
    type: 'done',
    date: today,
    byClient,
    byCourier,
    asns,
    meta: {
      totalOrders,
      totalParcels,
      activeClients: byClient.length,
      couriersUsed: byCourier.length,
      totalAsns: asns.length,
    },
  });
  res.end();
}

async function run(req, res, url, session) {
  if (session.demo) return runDemo(req, res, session);

  const send = startSSE(res);

  try {
    const warehouseId = url.searchParams.get('warehouseId');
    if (!warehouseId) throw new Error('warehouseId is required');

    const today = todayStr();

    // Client id → name map from the session
    const clientMap = {};
    for (const c of (session.clients || [])) {
      const id   = String(c.ID || c.Id || c.id || '');
      const name = c.Name || c.ClientName || c.ShortName || id;
      if (id) clientMap[id] = name;
    }

    // Fetch today's despatched orders live, paginated
    send({ type: 'progress', message: 'Fetching today’s despatched orders…' });
    const orders = [];
    let pageNo = 1;
    while (true) {
      const path = `/api/Order/List?WarehouseId=${encodeURIComponent(warehouseId)}`
        + `&SinceDespatchDate=${today}T00:00:00`
        + `&Limit=${PAGE_LIMIT}&PageNo=${pageNo}`;
      const r = await mintsoftGet(path, session.apiKey);
      if (r.status !== 200) throw new Error(`Mintsoft Order/List error: ${r.status}`);
      const batch = Array.isArray(r.body) ? r.body : [];
      orders.push(...batch);
      send({ type: 'progress', message: `Loaded ${orders.length} orders…` });
      if (batch.length < PAGE_LIMIT) break;
      pageNo++;
      if (pageNo > 200) break;
    }

    // Keep only orders actually despatched today (SinceDespatchDate is >=, so
    // guard against any edge rows whose despatch date isn't today).
    const despatchedToday = orders.filter(o => {
      const d = (o.DespatchDate || '').split('T')[0];
      return d === today;
    });

    // ── Aggregate by client ──────────────────────────────────────────────────
    const clientAgg = {};
    for (const o of despatchedToday) {
      const cid  = String(o.ClientId || o.ClientID || '');
      const name = clientMap[cid] || cid || 'Unknown';
      if (!clientAgg[cid]) clientAgg[cid] = { clientName: name, orders: 0, parcels: 0 };
      clientAgg[cid].orders  += 1;
      clientAgg[cid].parcels += (o.NumberOfParcels || 1);
    }
    const byClient = Object.values(clientAgg).sort((a, b) => b.orders - a.orders);

    // ── Aggregate by courier (every courier used today) ──────────────────────
    const byCourier = aggregateByCourier(despatchedToday);

    // ── ASNs booked in today ──────────────────────────────────────────────────
    send({ type: 'progress', message: 'Fetching ASNs booked in today…' });
    const asnRaw = [];
    let asnPage = 1;
    while (true) {
      const path = `/api/ASN/List?WarehouseId=${encodeURIComponent(warehouseId)}`
        + `&BookedInStartInterval=${today}T00:00:00`
        + `&BookedInEndInterval=${today}T23:59:59`
        + `&Limit=${PAGE_LIMIT}&PageNo=${asnPage}`;
      const r = await mintsoftGet(path, session.apiKey);
      if (r.status !== 200 || !Array.isArray(r.body)) break;
      asnRaw.push(...r.body);
      if (r.body.length < PAGE_LIMIT) break;
      asnPage++;
      if (asnPage > 100) break;
    }

    // Guard against any rows whose booked-in date isn't today.
    const bookedInToday = asnRaw.filter(a => (a.BookedInDate || '').split('T')[0] === today);
    const asns = bookedInToday.map(a => ({
      asnNumber:   a.ID,
      clientName:  clientMap[String(a.ClientId || '')] || a.CLIENTSHORTNAME || String(a.ClientId || ''),
      poReference: a.POReference || '',
      quantity:    a.Quantity || 0,
      status:      a.ASNStatus?.Name || '',
    })).sort((a, b) => a.clientName.localeCompare(b.clientName));

    // ── Totals ────────────────────────────────────────────────────────────────
    const totalOrders       = despatchedToday.length;
    const totalParcels       = despatchedToday.reduce((s, o) => s + (o.NumberOfParcels || 1), 0);

    send({
      type: 'done',
      date: today,
      byClient,
      byCourier,
      asns,
      meta: {
        totalOrders,
        totalParcels,
        activeClients: byClient.length,
        couriersUsed: byCourier.length,
        totalAsns: asns.length,
      },
    });
  } catch (err) {
    send({ type: 'error', message: err.message });
  }
  res.end();
}

module.exports = { meta, run, courierCategory, aggregateByCourier };
