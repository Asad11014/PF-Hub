// Unit tests for the End-of-Day Despatch courier grouping. Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { courierCategory, aggregateByCourier } = require('./eod-despatch');

test('every courier service maps to a carrier; unknown services keep their own name', () => {
  assert.equal(courierCategory('RM Tracked 48'), 'Royal Mail');
  assert.equal(courierCategory('RM48 Letter'), 'Royal Mail');           // missed by the old "rm " prefix
  assert.equal(courierCategory('RM24 Letter'), 'Royal Mail');
  assert.equal(courierCategory('Royal Mail International Tracked - Parcel (MP7)'), 'Royal Mail');
  assert.equal(courierCategory('APC Next Day'), 'APC');
  assert.equal(courierCategory('APC Northern Ireland'), 'APC');
  assert.equal(courierCategory('Fedex Express'), 'FedEx');
  assert.equal(courierCategory('DTD Pallet - Next Day'), 'DTD Pallet');
  assert.equal(courierCategory('DTD Pallet - Economy'), 'DTD Pallet');
  assert.equal(courierCategory('InXpress International'), 'InXpress');
  assert.equal(courierCategory('Collection in Person'), 'Collection in Person');
  assert.equal(courierCategory('Our Van'), 'Our Van');
  assert.equal(courierCategory('Clients Courier'), 'Clients Courier');
  assert.equal(courierCategory(''), 'No courier set');
  assert.equal(courierCategory(null), 'No courier set');
  assert.equal(courierCategory('Armadillo Freight'), 'Armadillo Freight'); // "rm" inside a word is not Royal Mail
});

test('no order is left out; services are listed under their carrier, busiest first', () => {
  const orders = [
    { CourierServiceName: 'RM Tracked 48', NumberOfParcels: 1 }, { CourierServiceName: 'RM Tracked 48', NumberOfParcels: 1 },
    { CourierServiceName: 'RM Tracked 24', NumberOfParcels: 1 }, { CourierServiceName: 'APC Next Day', NumberOfParcels: 3 },
    { CourierServiceName: 'DTD Pallet - Next Day', NumberOfParcels: 2 }, { CourierServiceName: 'Collection in Person' },
    { CourierServiceName: null, NumberOfParcels: 1 },
  ];
  const r = aggregateByCourier(orders);
  assert.equal(r.reduce((s, c) => s + c.orders, 0), orders.length);
  assert.deepEqual(r.map(c => c.courier), ['Royal Mail', 'APC', 'DTD Pallet', 'Collection in Person', 'No courier set']);
  assert.deepEqual(r[0].services.map(s => [s.name, s.orders]), [['RM Tracked 48', 2], ['RM Tracked 24', 1]]);
  assert.equal(r[1].consignments, 3);
  assert.equal(r[3].consignments, 1);   // parcels default to 1
});
