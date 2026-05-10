// ─── controllers/authController.js ───────────────────────────────────────────
const jwt    = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const prisma = require('../config/db');

const TOKEN_EXPIRES_IN = '30d';
const COOKIE_MAX_AGE   = 30 * 24 * 60 * 60 * 1000;

const defaultPermissions = { allowNegativeSale: false, canEditInvoice: false };

const generateToken = (id) =>
  jwt.sign({ id }, process.env.JWT_SECRET, { expiresIn: TOKEN_EXPIRES_IN });

const setAuthCookie = (res, token) => {
  res.cookie('authToken', token, {
    httpOnly: true,
    secure:   process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge:   COOKIE_MAX_AGE,
    path:     '/',
  });
};

const clearAuthCookie = (res) => {
  res.clearCookie('authToken', { httpOnly: true, sameSite: 'lax', path: '/' });
};

// الأدمن عنده كل الصلاحيات ما عدا allowNegativeSale بتيجي من الـ DB
const ADMIN_DB_PERMISSIONS = new Set(['allowNegativeSale']);

const serializeUser = (user) => {
  const perms = typeof user.permissions === 'string'
    ? JSON.parse(user.permissions)
    : (user.permissions || {});

  return {
    _id:       user.id,
    name:      user.name,
    username:  user.username,
    role:      user.role,
    warehouse: user.warehouse,
    isActive:  user.isActive,
    permissions: Object.fromEntries(
      Object.keys(defaultPermissions).map(k => {
        if (user.role === 'admin' && !ADMIN_DB_PERMISSIONS.has(k)) return [k, true];
        return [k, perms[k] === true];
      })
    ),
  };
};

// ── Login ─────────────────────────────────────────────────────────────────────
const login = async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password)
      return res.status(400).json({ message: 'أدخل اسم المستخدم وكلمة المرور' });

    const user = await prisma.user.findUnique({
      where: { username: username.toLowerCase() },
    });

    if (!user || !user.isActive)
      return res.status(401).json({ message: 'اسم المستخدم أو كلمة المرور غلط' });

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch)
      return res.status(401).json({ message: 'اسم المستخدم أو كلمة المرور غلط' });

    const token = generateToken(user.id);
    setAuthCookie(res, token);
    res.json(serializeUser(user));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// ── Logout ────────────────────────────────────────────────────────────────────
const logout = (req, res) => {
  clearAuthCookie(res);
  res.json({ message: 'تم تسجيل الخروج' });
};

// ── Get Me ────────────────────────────────────────────────────────────────────
const getMe = async (req, res) => {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!user) return res.status(404).json({ message: 'المستخدم مش موجود' });
    res.json(serializeUser(user));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// ── Create User ───────────────────────────────────────────────────────────────
const createUser = async (req, res) => {
  try {
    const { name, username, password, role, warehouse, permissions } = req.body;
    if (!name || !username || !password)
      return res.status(400).json({ message: 'الاسم واسم المستخدم وكلمة المرور مطلوبين' });

    const exists = await prisma.user.findUnique({ where: { username: username.toLowerCase() } });
    if (exists) return res.status(400).json({ message: 'اسم المستخدم موجود بالفعل' });

    const hashed = await bcrypt.hash(password, 10);
    const perms  = { ...defaultPermissions, ...(permissions || {}) };

    const user = await prisma.user.create({
      data: { name, username: username.toLowerCase(), password: hashed, role, warehouse, permissions: perms },
    });

    res.status(201).json(serializeUser(user));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// ── Get All Users ─────────────────────────────────────────────────────────────
const getUsers = async (req, res) => {
  try {
    const users = await prisma.user.findMany({ orderBy: { createdAt: 'desc' } });
    res.json(users.map(serializeUser));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// ── Update User ───────────────────────────────────────────────────────────────
const updateUser = async (req, res) => {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!user) return res.status(404).json({ message: 'المستخدم مش موجود' });

    const data = {};
    if (req.body.name      !== undefined) data.name      = req.body.name;
    if (req.body.warehouse !== undefined) data.warehouse = req.body.warehouse;
    if (req.body.isActive  !== undefined) data.isActive  = req.body.isActive;
    if (req.body.role      !== undefined) data.role      = req.body.role;
    if (req.body.password)               data.password   = await bcrypt.hash(req.body.password, 10);

    if (req.body.permissions && typeof req.body.permissions === 'object') {
      const currentPerms = typeof user.permissions === 'string'
        ? JSON.parse(user.permissions)
        : (user.permissions || {});
      const newPerms = { ...currentPerms };
      for (const [key, val] of Object.entries(req.body.permissions)) {
        if (key in defaultPermissions) newPerms[key] = Boolean(val);
      }
      data.permissions = newPerms;
    }

    const updated = await prisma.user.update({ where: { id: req.params.id }, data });
    res.json(serializeUser(updated));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// ── Delete (soft) User ────────────────────────────────────────────────────────
const deleteUser = async (req, res) => {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!user) return res.status(404).json({ message: 'المستخدم مش موجود' });
    if (user.role === 'admin') return res.status(400).json({ message: 'مينفعش تحذف أدمن' });
    await prisma.user.update({ where: { id: req.params.id }, data: { isActive: false } });
    res.json({ message: 'تم الحذف' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

module.exports = { login, logout, getMe, createUser, getUsers, updateUser, deleteUser };
module.exports.defaultPermissions = defaultPermissions;
