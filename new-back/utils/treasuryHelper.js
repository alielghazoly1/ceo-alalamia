// ─── utils/treasuryHelper.js ─────────────────────────────────────────────────
// نفس منطق الـ treasuryHelper القديم بالضبط — بس بـ Prisma بدل Mongoose
// ─────────────────────────────────────────────────────────────────────────────

const prisma = require('../config/db');

/**
 * recordSaleInvoice — تسجيل حركات فاتورة مبيعات نقدي/بنكي في الخزنة
 * بيُستدعى في approveSaleInvoice
 */
const recordSaleInvoice = async (invoice, admin) => {
  const entries = [];

  const base = {
    referenceId:     invoice.id,
    referenceModel:  'SaleInvoice',
    referenceNumber: invoice.invoiceNumber,
    customerName:    invoice.customerName,
    customerCode:    invoice.customerCode,
    seasonId:        invoice.seasonId ?? null,
    date:            invoice.date,
  };

  const method = invoice.paymentMethod;

  if (method === 'cash' && invoice.cashAmount > 0) {
    entries.push({ ...base, treasury: 'admin', adminId: admin.id, adminName: admin.name, type: 'sale_cash', amount: invoice.cashAmount, paymentMethod: 'cash' });
  } else if (method === 'instapay' && invoice.instapayAmount > 0) {
    entries.push({ ...base, treasury: 'bank', type: 'sale_bank', amount: invoice.instapayAmount, paymentMethod: 'instapay' });
  } else if (method === 'transfer' && invoice.paidAmount > 0) {
    entries.push({ ...base, treasury: 'bank', type: 'sale_bank', amount: invoice.paidAmount, paymentMethod: 'transfer' });
  } else if (method === 'check' && invoice.paidAmount > 0) {
    entries.push({ ...base, treasury: 'bank', type: 'sale_bank', amount: invoice.paidAmount, paymentMethod: 'check' });
  } else if (method === 'mixed') {
    if (invoice.cashAmount > 0)
      entries.push({ ...base, treasury: 'admin', adminId: admin.id, adminName: admin.name, type: 'sale_cash', amount: invoice.cashAmount, paymentMethod: 'cash' });
    if (invoice.instapayAmount > 0)
      entries.push({ ...base, treasury: 'bank', type: 'sale_bank', amount: invoice.instapayAmount, paymentMethod: 'instapay' });
  }

  if (entries.length > 0) {
    await prisma.treasury.createMany({ data: entries });
  }
};

/**
 * recordPayment — تسجيل دفعة عميل في الخزنة
 */
const recordPayment = async (payment, admin) => {
  if (payment.type !== 'customer_payment') return;

  const base = {
    referenceId:     payment.id,
    referenceModel:  'Payment',
    referenceNumber: payment.receiptNumber || payment.id.slice(-6),
    customerName:    payment.customerName,
    customerCode:    payment.customerCode,
    seasonId:        payment.seasonId,
    date:            payment.date,
  };

  const method  = payment.paymentMethod;
  const entries = [];

  if (method === 'cash') {
    entries.push({ ...base, treasury: 'admin', adminId: admin.id, adminName: admin.name, type: 'payment_cash', amount: payment.amount, paymentMethod: 'cash' });
  } else if (['instapay', 'transfer', 'check'].includes(method)) {
    entries.push({ ...base, treasury: 'bank', type: 'payment_bank', amount: payment.amount, paymentMethod: method });
  } else if (method === 'mixed') {
    if (payment.cashAmount > 0)
      entries.push({ ...base, treasury: 'admin', adminId: admin.id, adminName: admin.name, type: 'payment_cash', amount: payment.cashAmount, paymentMethod: 'cash' });
    if (payment.instapayAmount > 0)
      entries.push({ ...base, treasury: 'bank', type: 'payment_bank', amount: payment.instapayAmount, paymentMethod: 'instapay' });
  }

  if (entries.length > 0) {
    await prisma.treasury.createMany({ data: entries });
  }
};

/**
 * recordReturn — تسجيل مرتجع في الخزنة (خصم)
 */
const recordReturn = async (returnInv, admin) => {
  if (returnInv.type !== 'customer_return') return;
  if (returnInv.refundMethod === 'none') return;

  const base = {
    referenceId:     returnInv.id,
    referenceModel:  'ReturnInvoice',
    referenceNumber: returnInv.invoiceNumber,
    customerName:    returnInv.customerName,
    customerCode:    returnInv.customerCode,
    seasonId:        returnInv.seasonId ?? null,
    date:            returnInv.date,
  };

  const entries = [];

  if (['cash', 'mixed'].includes(returnInv.refundMethod) && returnInv.refundCashAmount > 0) {
    entries.push({ ...base, treasury: 'admin', adminId: admin.id, adminName: admin.name, type: 'return_cash', amount: -returnInv.refundCashAmount, paymentMethod: 'cash' });
  }

  if (['bank', 'mixed'].includes(returnInv.refundMethod) && returnInv.refundBankAmount > 0) {
    entries.push({ ...base, treasury: 'bank', type: 'return_bank', amount: -returnInv.refundBankAmount, paymentMethod: 'transfer' });
  }

  if (entries.length > 0) {
    await prisma.treasury.createMany({ data: entries });
  }
};

module.exports = { recordSaleInvoice, recordPayment, recordReturn };
