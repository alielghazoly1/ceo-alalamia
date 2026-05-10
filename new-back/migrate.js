// ══════════════════════════════════════════════════════════════════
//  migrate.js — تحويل بيانات MongoDB → PostgreSQL
//  ضع الملف في مجلد المشروع (جنب package.json) وشغله بـ:
//  node migrate.js
// ══════════════════════════════════════════════════════════════════

const { PrismaClient } = require('@prisma/client');
const fs   = require('fs');
const path = require('path');

const prisma = new PrismaClient();

// ── مسار ملفات الـ JSON (غيّره لو الملفات في مكان تاني) ──────────
const DATA_DIR = path.join(__dirname, 'mongo_data');

function loadJSON(filename) {
  const p = path.join(DATA_DIR, filename);
  if (!fs.existsSync(p)) { console.warn(`⚠️  مش لاقي: ${filename}`); return []; }
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

// MongoDB ObjectId → string
const oid = (v) => {
  if (!v) return null;
  if (typeof v === 'string') return v;
  if (v.$oid) return v.$oid;
  return String(v);
};

// MongoDB date → JS Date
const toDate = (v) => {
  if (!v) return new Date();
  if (v.$date) return new Date(v.$date);
  return new Date(v);
};

// ── خريطة IDs القديمة (MongoDB) → الجديدة (UUID في Postgres) ─────
const idMap = {
  users:     new Map(),
  seasons:   new Map(),
  customers: new Map(),
  suppliers: new Map(),
  items:     new Map(),
  sales:     new Map(),
  purchases: new Map(),
  returns:   new Map(),
  pricelists: new Map(),
};

// ── Helper: log ───────────────────────────────────────────────────
let step = 0;
function log(msg) { step++; console.log(`[${step}] ${msg}`); }

// ══════════════════════════════════════════════════════════════════
async function main() {
  console.log('🚀 بدء الـ Migration من MongoDB → PostgreSQL\n');

  // ─── 1. Users ─────────────────────────────────────────────────
  log('Users...');
  const mongoUsers = loadJSON('ceo.users.json');
  for (const u of mongoUsers) {
    const oldId = oid(u._id);
    // تجاهل لو موجود بالفعل
    const exists = await prisma.user.findUnique({ where: { username: u.username } });
    if (exists) { idMap.users.set(oldId, exists.id); continue; }

    const created = await prisma.user.create({
      data: {
        name:      u.name,
        username:  u.username,
        password:  u.password,
        role:      u.role === 'admin' ? 'admin' : 'user',
        warehouse: ['ramses','october','both'].includes(u.warehouse) ? u.warehouse : 'ramses',
        isActive:  u.isActive !== false,
        permissions: u.permissions
          ? (typeof u.permissions === 'string' ? JSON.parse(u.permissions) : u.permissions)
          : { allowNegativeSale: false, canEditInvoice: false },
        createdAt: toDate(u.createdAt),
        updatedAt: toDate(u.updatedAt),
      },
    });
    idMap.users.set(oldId, created.id);
  }
  console.log(`   ✅ ${mongoUsers.length} users`);

  // ─── 2. Seasons ───────────────────────────────────────────────
  log('Seasons...');
  const mongoSeasons = loadJSON('ceo.seasons.json');
  for (const s of mongoSeasons) {
    const oldId = oid(s._id);
    const created = await prisma.season.create({
      data: {
        name:            s.name,
        startDate:       toDate(s.startDate),
        endDate:         toDate(s.endDate),
        isActive:        s.isActive !== false,
        isManufacturing: s.isManufacturing === true,
        stockSnapshot:   s.stockSnapshot || undefined,
        createdAt:       toDate(s.createdAt),
        updatedAt:       toDate(s.updatedAt),
      },
    });
    idMap.seasons.set(oldId, created.id);
  }
  console.log(`   ✅ ${mongoSeasons.length} seasons`);

  // ─── 3. Customers ─────────────────────────────────────────────
  log('Customers...');
  const mongoCustomers = loadJSON('ceo.customers.json');
  for (const c of mongoCustomers) {
    const oldId = oid(c._id);
    const exists = await prisma.customer.findUnique({ where: { code: c.code } });
    if (exists) { idMap.customers.set(oldId, exists.id); continue; }

    const created = await prisma.customer.create({
      data: {
        code:           c.code,
        name:           c.name,
        phone:          c.phone   || null,
        address:        c.address || null,
        type:           c.type === 'cash' ? 'cash' : 'credit',
        isSupplier:     c.isSupplier === true,
        isActive:       c.isActive !== false,
        initialBalance: c.initialBalance || 0,
        notes:          c.notes || null,
        createdAt:      toDate(c.createdAt),
        updatedAt:      toDate(c.updatedAt),
      },
    });
    idMap.customers.set(oldId, created.id);
  }
  console.log(`   ✅ ${mongoCustomers.length} customers`);

  // ─── 4. Suppliers ─────────────────────────────────────────────
  log('Suppliers...');
  const mongoSuppliers = loadJSON('ceo.suppliers.json');
  for (const s of mongoSuppliers) {
    const oldId = oid(s._id);
    const exists = await prisma.supplier.findUnique({ where: { code: s.code } });
    if (exists) { idMap.suppliers.set(oldId, exists.id); continue; }

    const created = await prisma.supplier.create({
      data: {
        code:           s.code,
        name:           s.name,
        phone:          s.phone   || null,
        address:        s.address || null,
        notes:          s.notes   || null,
        isActive:       s.isActive !== false,
        isCustomer:     s.isCustomer === true,
        initialBalance: s.initialBalance || 0,
        createdAt:      toDate(s.createdAt),
        updatedAt:      toDate(s.updatedAt),
      },
    });
    idMap.suppliers.set(oldId, created.id);
  }
  console.log(`   ✅ ${mongoSuppliers.length} suppliers`);

  // ─── 5. Items ─────────────────────────────────────────────────
  log('Items...');
  const mongoItems = loadJSON('ceo.items.json');
  for (const item of mongoItems) {
    const oldId = oid(item._id);
    const exists = await prisma.item.findUnique({ where: { code: item.code } });
    if (exists) { idMap.items.set(oldId, exists.id); continue; }

    // تحويل الـ stock من MongoDB format
    let stock = { ramses: { quantity: 0, weight: 0 }, october: { quantity: 0, weight: 0 } };
    if (item.stock) {
      if (item.stock.ramses)  stock.ramses  = { quantity: item.stock.ramses.quantity  || 0, weight: item.stock.ramses.weight  || 0 };
      if (item.stock.october) stock.october = { quantity: item.stock.october.quantity || 0, weight: item.stock.october.weight || 0 };
    }

    const created = await prisma.item.create({
      data: {
        code:              item.code,
        name:              item.name,
        category:          item.category || null,
        unit:              item.unit || 'كرتون',
        stock:             stock,
        defaultWeight:     item.defaultWeight || 0,
        lastPurchasePrice: item.lastPurchasePrice || 0,
        lastSalePrice:     item.lastSalePrice || 0,
        isRawMaterial:     item.isRawMaterial === true,
        isActive:          item.isActive !== false,
        notes:             item.notes || null,
        createdAt:         toDate(item.createdAt),
        updatedAt:         toDate(item.updatedAt),
      },
    });
    idMap.items.set(oldId, created.id);
  }
  console.log(`   ✅ ${mongoItems.length} items`);

  // ─── 6. Sale Invoices ─────────────────────────────────────────
  log('Sale Invoices...');
  const mongoSales = loadJSON('ceo.saleinvoices.json');
  let salesOk = 0, salesSkip = 0;
  for (const inv of mongoSales) {
    const oldId = oid(inv._id);
    const exists = await prisma.saleInvoice.findUnique({ where: { invoiceNumber: inv.invoiceNumber } });
    if (exists) { idMap.sales.set(oldId, exists.id); salesSkip++; continue; }

    const customerId = idMap.customers.get(oid(inv.customer));
    const seasonId   = idMap.seasons.get(oid(inv.season));
    const createdById = idMap.users.get(oid(inv.createdBy));
    const approvedById = inv.approvedBy ? idMap.users.get(oid(inv.approvedBy)) : null;

    if (!customerId) { console.warn(`   ⚠️  Sale ${inv.invoiceNumber}: customer مش موجود`); salesSkip++; continue; }
    if (!createdById) { console.warn(`   ⚠️  Sale ${inv.invoiceNumber}: createdBy مش موجود`); salesSkip++; continue; }

    const validPaymentMethods = ['cash','credit','instapay','transfer','check','mixed'];
    const paymentMethod = validPaymentMethods.includes(inv.paymentMethod) ? inv.paymentMethod : 'credit';
    const validStatuses = ['pending','approved','suspended','cancelled','returned'];
    const status = validStatuses.includes(inv.status) ? inv.status : 'pending';
    const validWarehouses = ['ramses','october'];
    const warehouse = validWarehouses.includes(inv.warehouse) ? inv.warehouse : 'ramses';

    const created = await prisma.saleInvoice.create({
      data: {
        invoiceNumber:    inv.invoiceNumber,
        docNumber:        String(inv.docNumber || ''),
        date:             toDate(inv.date),
        customerId,
        customerCode:     inv.customerCode || '',
        customerName:     inv.customerName || '',
        warehouse,
        totalAmount:      inv.totalAmount || 0,
        totalWeight:      inv.totalWeight || 0,
        paidAmount:       inv.paidAmount  || 0,
        cashAmount:       inv.cashAmount  || 0,
        instapayAmount:   inv.instapayAmount || 0,
        paymentMethod,
        status,
        allowNegativeSale: inv.allowNegativeSale === true,
        seasonId:         seasonId || null,
        notes:            inv.notes || null,
        createdById,
        approvedById:     approvedById || null,
        approvedAt:       inv.approvedAt ? toDate(inv.approvedAt) : null,
        createdAt:        toDate(inv.createdAt),
        updatedAt:        toDate(inv.updatedAt),
        items: {
          create: (inv.items || []).map(it => {
            const itemId = idMap.items.get(oid(it.item));
            return {
              itemId:   itemId || idMap.items.values().next().value, // fallback
              itemCode: it.itemCode || '',
              itemName: it.itemName || '',
              quantity: it.quantity || 0,
              weight:   it.weight   || 0,
              price:    it.price    || 0,
              total:    it.total    || 0,
            };
          }).filter(it => it.itemId),
        },
      },
    });
    idMap.sales.set(oldId, created.id);
    salesOk++;
  }
  console.log(`   ✅ ${salesOk} sale invoices (تخطي: ${salesSkip})`);

  // ─── 7. Purchase Invoices ─────────────────────────────────────
  log('Purchase Invoices...');
  const mongoPurchases = loadJSON('ceo.purchaseinvoices.json');
  let purchOk = 0, purchSkip = 0;
  for (const inv of mongoPurchases) {
    const oldId = oid(inv._id);
    const exists = await prisma.purchaseInvoice.findUnique({ where: { invoiceNumber: inv.invoiceNumber } });
    if (exists) { idMap.purchases.set(oldId, exists.id); purchSkip++; continue; }

    const supplierId  = idMap.suppliers.get(oid(inv.supplier));
    const seasonId    = idMap.seasons.get(oid(inv.season));
    const createdById  = idMap.users.get(oid(inv.createdBy));
    const approvedById = inv.approvedBy ? idMap.users.get(oid(inv.approvedBy)) : null;

    if (!supplierId)  { console.warn(`   ⚠️  Purchase ${inv.invoiceNumber}: supplier مش موجود`); purchSkip++; continue; }
    if (!createdById) { console.warn(`   ⚠️  Purchase ${inv.invoiceNumber}: createdBy مش موجود`); purchSkip++; continue; }

    const validStatuses   = ['pending','approved','suspended','cancelled','returned'];
    const validWarehouses = ['ramses','october'];
    const status    = validStatuses.includes(inv.status)     ? inv.status    : 'pending';
    const warehouse = validWarehouses.includes(inv.warehouse) ? inv.warehouse : 'ramses';

    const created = await prisma.purchaseInvoice.create({
      data: {
        invoiceNumber: inv.invoiceNumber,
        docNumber:     String(inv.docNumber || ''),
        date:          toDate(inv.date),
        supplierId,
        supplierCode:  inv.supplierCode || '',
        supplierName:  inv.supplierName || '',
        warehouse,
        totalAmount:   inv.totalAmount || 0,
        totalWeight:   inv.totalWeight || 0,
        status,
        seasonId:      seasonId || null,
        notes:         inv.notes || null,
        createdById,
        approvedById:  approvedById || null,
        approvedAt:    inv.approvedAt ? toDate(inv.approvedAt) : null,
        createdAt:     toDate(inv.createdAt),
        updatedAt:     toDate(inv.updatedAt),
        items: {
          create: (inv.items || []).map(it => {
            const itemId = idMap.items.get(oid(it.item));
            return {
              itemId:   itemId,
              itemCode: it.itemCode || '',
              itemName: it.itemName || '',
              quantity: it.quantity || 0,
              weight:   it.weight   || 0,
              price:    it.price    || 0,
              total:    it.total    || 0,
            };
          }).filter(it => it.itemId),
        },
      },
    });
    idMap.purchases.set(oldId, created.id);
    purchOk++;
  }
  console.log(`   ✅ ${purchOk} purchase invoices (تخطي: ${purchSkip})`);

  // ─── 8. Price Lists ───────────────────────────────────────────
  log('Price Lists...');
  const mongoPriceLists = loadJSON('ceo.pricelists.json');
  let plOk = 0;
  for (const pl of mongoPriceLists) {
    const oldId = oid(pl._id);

    // تحويل الـ prices - إزالة _id من كل عنصر
    const prices = (pl.prices || []).map(p => ({ label: p.label, price: p.price || 0 }));

    // تحويل الـ linkedItems
    const linkedItemsData = (pl.linkedItems || [])
      .map(li => {
        const itemId = idMap.items.get(oid(li.item));
        if (!itemId) return null;
        return { itemId, itemCode: li.itemCode || null, itemName: li.itemName || null };
      })
      .filter(Boolean);

    const created = await prisma.priceList.create({
      data: {
        priceListName:        pl.priceListName || '',
        priceListDescription: pl.priceListDescription || '',
        displayOrder:         pl.displayOrder || 0,
        displayName:          pl.displayName  || '',
        origin:               pl.origin  || '',
        unit:                 pl.unit    || '',
        notes:                pl.notes   || '',
        prices,
        defaultPrice:         pl.defaultPrice    || 0,
        itemDisplayOrder:     pl.itemDisplayOrder || 0,
        isActive:             pl.isActive !== false,
        createdAt:            toDate(pl.createdAt),
        updatedAt:            toDate(pl.updatedAt),
        linkedItems: {
          create: linkedItemsData,
        },
      },
    });
    idMap.pricelists.set(oldId, created.id);
    plOk++;
  }
  console.log(`   ✅ ${plOk} price lists`);

  // ─── 9. Counters ──────────────────────────────────────────────
  log('Counters...');
  const mongoCounters = loadJSON('ceo.counters.json');
  for (const c of mongoCounters) {
    const name = c.name || c._id;
    await prisma.counter.upsert({
      where:  { name },
      update: { value: c.seq || c.value || 0 },
      create: { name,  value: c.seq || c.value || 0 },
    });
  }
  console.log(`   ✅ ${mongoCounters.length} counters`);

  // ─── Done ─────────────────────────────────────────────────────
  console.log('\n══════════════════════════════════════════');
  console.log('✅ Migration خلصت بنجاح!');
  console.log('══════════════════════════════════════════');
  console.log(`   Users:      ${idMap.users.size}`);
  console.log(`   Seasons:    ${idMap.seasons.size}`);
  console.log(`   Customers:  ${idMap.customers.size}`);
  console.log(`   Suppliers:  ${idMap.suppliers.size}`);
  console.log(`   Items:      ${idMap.items.size}`);
  console.log(`   Sales:      ${idMap.sales.size}`);
  console.log(`   Purchases:  ${idMap.purchases.size}`);
  console.log(`   PriceLists: ${idMap.pricelists.size}`);
}

main()
  .catch(e => { console.error('❌ Error:', e.message); process.exit(1); })
  .finally(() => prisma.$disconnect());