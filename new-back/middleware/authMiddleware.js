// ─── middleware/authMiddleware.js ──────────────────────────────────────────────
const jwt    = require('jsonwebtoken');
const prisma = require('../config/db');

const protect = async (req, res, next) => {
  const token = req.cookies?.authToken;

  if (!token) {
    return res.status(401).json({ message: 'غير مصرح — يرجى تسجيل الدخول' });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user    = await prisma.user.findUnique({
      where: { id: decoded.id },
      select: {
        id: true, name: true, username: true,
        role: true, warehouse: true, isActive: true, permissions: true,
      },
    });

    if (!user || !user.isActive) {
      return res.status(401).json({ message: 'المستخدم غير موجود أو معطل' });
    }

    req.user = user;
    next();
  } catch {
    return res.status(401).json({ message: 'التوكن غير صالح أو منتهي — سجل دخولك مجدداً' });
  }
};

const adminOnly = (req, res, next) => {
  if (req.user?.role === 'admin') return next();
  res.status(403).json({ message: 'ممنوع — للأدمن فقط' });
};

/**
 * middleware للتحقق من صلاحية محددة
 * الأدمن يعدي تلقائياً — اليوزر العادي لازم الصلاحية مفعّلة
 */
const requirePermission = (permKey) => (req, res, next) => {
  if (req.user?.role === 'admin') return next();
  const perms = req.user?.permissions;
  if (perms && perms[permKey] === true) return next();
  return res.status(403).json({ message: 'ليس لديك صلاحية لهذا الإجراء' });
};

module.exports = { protect, adminOnly, requirePermission };
