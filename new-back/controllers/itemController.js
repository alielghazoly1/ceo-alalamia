// ─── controllers/itemController.js ───────────────────────────────────────────
const prisma = require('../config/db');

const PAGE_SIZE = 100;

// ── GET /api/items?page=1&search=...&isRawMaterial=... ────────────────────────
const getItems = async (req, res) => {
  try {
    const { search, isRawMaterial, page = 1 } = req.query;
    const pageNum = Math.max(1, parseInt(page, 10));
    const skip    = (pageNum - 1) * PAGE_SIZE;
    const s       = search?.trim() || '';
    const isNum   = /^\d+$/.test(s); // بحث رقمي بحت

    // ── شروط الـ WHERE ─────────────────────────────────────────────────
    // بنبني الشروط كـ array ثم بنضمهم بـ AND
    const conditions   = ['"isActive" = true'];
    const params       = [];           // قيم الـ parameters بالترتيب
    let   paramIndex   = 1;            // $1, $2, ...

    if (s) {
      if (isNum) {
        // بحث رقمي: الكود يبدأ بالرقم ده أو الاسم يحتويه
        conditions.push(`("code" LIKE $${paramIndex} OR "name" ILIKE $${paramIndex + 1})`);
        params.push(s + '%', '%' + s + '%');
        paramIndex += 2;
      } else {
        // بحث نصي: contains في الاثنين
        conditions.push(`("code" ILIKE $${paramIndex} OR "name" ILIKE $${paramIndex + 1})`);
        params.push('%' + s + '%', '%' + s + '%');
        paramIndex += 2;
      }
    }

    if (isRawMaterial === 'true' || isRawMaterial === 'false') {
      conditions.push(`"isRawMaterial" = $${paramIndex}`);
      params.push(isRawMaterial === 'true');
      paramIndex += 1;
    }

    const whereClause = conditions.join(' AND ');

    // ── الترتيب الرقمي الصح في PostgreSQL ────────────────────────────
    // - الأكواد الرقمية أولاً مرتبة عددياً:  1, 2, 9, 10, 11, 100
    // - ثم الأكواد النصية أبجدياً:            A01, B02, ...
    const orderBy = `
      CASE WHEN "code" ~ '^[0-9]+$' THEN 0 ELSE 1 END ASC,
      CASE WHEN "code" ~ '^[0-9]+$' THEN CAST("code" AS BIGINT) END ASC NULLS LAST,
      "code" ASC
    `;

    // ── الـ queries ────────────────────────────────────────────────────
    const countSql = `SELECT COUNT(*) FROM "items" WHERE ${whereClause}`;
    const dataSql  = `
      SELECT * FROM "items"
      WHERE ${whereClause}
      ORDER BY ${orderBy}
      LIMIT $${paramIndex} OFFSET $${paramIndex + 1}
    `;

    const [countResult, items] = await Promise.all([
      prisma.$queryRawUnsafe(countSql, ...params),
      prisma.$queryRawUnsafe(dataSql,  ...params, PAGE_SIZE, skip),
    ]);

    const total = parseInt(countResult[0].count, 10);

    res.json({
      items:    items.map(n),
      total,
      page:     pageNum,
      pageSize: PAGE_SIZE,
      hasMore:  skip + items.length < total,
    });
  } catch (err) {
    console.error('[getItems]', err);
    res.status(500).json({ message: err.message });
  }
};

// ── GET /api/items/:id ────────────────────────────────────────────────────────
const getItemById = async (req, res) => {
  try {
    const item = await prisma.item.findUnique({ where: { id: req.params.id } });
    if (!item || !item.isActive) return res.status(404).json({ message: 'الصنف مش موجود' });
    res.json(n(item));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// ── GET /api/items/code/:code ─────────────────────────────────────────────────
const getItemByCode = async (req, res) => {
  try {
    const item = await prisma.item.findFirst({
      where: { code: req.params.code, isActive: true },
    });
    if (!item) return res.status(404).json({ message: 'الصنف مش موجود' });
    res.json(n(item));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// ── POST /api/items ───────────────────────────────────────────────────────────
const createItem = async (req, res) => {
  try {
    const exists = await prisma.item.findUnique({ where: { code: req.body.code } });
    if (exists) return res.status(400).json({ message: 'كود الصنف موجود بالفعل' });

    const item = await prisma.item.create({
      data: {
        code:              req.body.code,
        name:              req.body.name,
        category:          req.body.category,
        unit:              req.body.unit              || 'كرتون',
        stock:             req.body.stock             || { ramses: { quantity: 0, weight: 0 }, october: { quantity: 0, weight: 0 } },
        defaultWeight:     req.body.defaultWeight     || 0,
        lastPurchasePrice: req.body.lastPurchasePrice || 0,
        lastSalePrice:     req.body.lastSalePrice     || 0,
        isRawMaterial:     req.body.isRawMaterial     || false,
        notes:             req.body.notes,
      },
    });
    res.status(201).json(n(item));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// ── PUT /api/items/:id ────────────────────────────────────────────────────────
const updateItem = async (req, res) => {
  try {
    const allowed = ['code','name','category','unit','stock','defaultWeight',
                     'lastPurchasePrice','lastSalePrice','isRawMaterial','isActive','notes'];
    const data = {};
    allowed.forEach((k) => { if (req.body[k] !== undefined) data[k] = req.body[k]; });

    const item = await prisma.item.update({ where: { id: req.params.id }, data });
    res.json(n(item));
  } catch (err) {
    if (err.code === 'P2025') return res.status(404).json({ message: 'الصنف مش موجود' });
    res.status(500).json({ message: err.message });
  }
};

// ── DELETE /api/items/:id (soft delete) ───────────────────────────────────────
const deleteItem = async (req, res) => {
  try {
    await prisma.item.update({ where: { id: req.params.id }, data: { isActive: false } });
    res.json({ message: 'تم الحذف' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// ── GET /api/items/:id/stock ──────────────────────────────────────────────────
const getItemStock = async (req, res) => {
  try {
    const item = await prisma.item.findUnique({ where: { id: req.params.id } });
    if (!item) return res.status(404).json({ message: 'الصنف مش موجود' });
    res.json({
      _id:               item.id,
      code:              item.code,
      name:              item.name,
      unit:              item.unit,
      stock:             item.stock,
      defaultWeight:     item.defaultWeight,
      lastPurchasePrice: item.lastPurchasePrice,
      lastSalePrice:     item.lastSalePrice,
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// ── helper ────────────────────────────────────────────────────────────────────
const n = (item) => ({ ...item, _id: item.id });

module.exports = { getItems, getItemById, getItemByCode, createItem, updateItem, deleteItem, getItemStock };
