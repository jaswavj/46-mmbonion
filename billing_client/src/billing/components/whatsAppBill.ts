import { toast } from 'react-toastify';
import { adminApi, adminData } from '../../api/admin/admin-api-service';
import { billingApi } from '../../api/billing/billing-api-service';

type Card = {
  billDisplay: string;
  customerName?: string;
  customerPhone?: string;
  payable?: number;
  paid?: number;
  balance?: number;
  exchPoint?: number;
  date?: string;
  time?: string;
};

type PrintItem = { name?: string; qty?: number; price?: number; total?: number; discount?: number };
type PrintBill = {
  billDisplay?: string;
  customerName?: string;
  customerPhone?: string;
  customerAddress?: string;
  customerGstin?: string;
  date?: string;
  time?: string;
  priceTotal?: number;
  productDiscount?: number;
  extraDiscount?: number;
  exchangePointUsed?: number;
  payable?: number;
  paid?: number;
  balance?: number;
  oldBalance?: number;
  finalBalance?: number;
  cashPaid?: number;
  bankPaid?: number;
  companyName?: string;
  companyAddress?: string;
  companyGstin?: string;
  items?: PrintItem[];
};

type Company = { shopName?: string; address?: string; gstin?: string };

const money = (v?: number) =>
  Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const block = (...lines: Array<string | false | undefined | null>) =>
  lines.filter((line): line is string => Boolean(line && String(line).trim())).join('\n');

let companyCache: Company | null = null;

const loadCompany = async (): Promise<Company> => {
  if (companyCache) return companyCache;
  try {
    companyCache = adminData<Company>(await adminApi.company()) || {};
  } catch {
    companyCache = {};
  }
  return companyCache;
};

const wrapText = (ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] => {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  if (!value) return [];
  const words = value.split(' ');
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (ctx.measureText(next).width <= maxWidth) {
      current = next;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
};

const roundRect = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) => {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
};

const fillRound = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  fill: string,
) => {
  roundRect(ctx, x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
};

const downloadPng = (canvas: HTMLCanvasElement, filename: string) =>
  new Promise<void>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('Could not build card image'));
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      resolve();
    }, 'image/png');
  });

export async function downloadBillCard(source: PrintBill | Card, company?: Company) {
  const bill = source as PrintBill;
  const shop = String(bill.companyName || company?.shopName || 'Shop').trim();
  const address = String(bill.companyAddress || company?.address || '').trim();
  const gstin = String(bill.companyGstin || company?.gstin || '').trim();
  const billNo = String(bill.billDisplay || '').trim() || 'Bill';
  const customer = String(bill.customerName || 'Walk-in').trim() || 'Walk-in';
  const phone = String(bill.customerPhone || '').trim();
  const when = `${bill.date || ''} ${bill.time || ''}`.trim();
  const items = (bill.items || []) as PrintItem[];

  const W = 720;
  const pad = 36;
  const inner = W - pad * 2;
  const dpr = 2;
  const measure = document.createElement('canvas').getContext('2d');
  if (!measure) throw new Error('Canvas is not available');

  measure.font = '700 28px Segoe UI, Arial, sans-serif';
  const shopLines = wrapText(measure, shop, inner - 8);
  measure.font = '400 16px Segoe UI, Arial, sans-serif';
  const addrLines = address
    .split(/\r?\n/)
    .flatMap((line) => wrapText(measure, line, inner - 8));
  const itemRows = items.length ? items : [{ name: 'No items', qty: 0, total: 0 }];
  const extra = Number(bill.extraDiscount || 0);
  const itemDisc = Number(bill.productDiscount || 0);
  const exch = Number(bill.exchangePointUsed ?? (source as Card).exchPoint ?? 0);
  const payable = Number(bill.payable ?? (source as Card).payable ?? 0);
  const total = Number(bill.priceTotal || 0);
  const paid = Number(bill.paid ?? (source as Card).paid ?? 0);
  const balance = Number(bill.balance ?? (source as Card).balance ?? 0);
  const oldBalance = Number(bill.oldBalance ?? 0);
  const finalBalance = Number(bill.finalBalance ?? 0);

  const headerH = 28 + shopLines.length * 34 + addrLines.length * 22 + (gstin ? 22 : 0) + 28;
  const metaH = 118;
  const rowH = 34;
  const itemsH = 40 + itemRows.length * rowH;
  const totalsH = 28 + (total > 0 ? 28 : 0) + (itemDisc > 0 ? 28 : 0) + (extra > 0 ? 28 : 0)
    + (exch > 0 ? 28 : 0) + 36 + (paid > 0 ? 28 : 0) + (balance > 0 ? 28 : 0) + 28 + 36 + 12;
  const footerH = 64;
  const H = pad + headerH + 16 + metaH + 16 + itemsH + 16 + totalsH + footerH + pad;

  const canvas = document.createElement('canvas');
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is not available');
  ctx.scale(dpr, dpr);

  ctx.fillStyle = '#ece5dd';
  ctx.fillRect(0, 0, W, H);
  fillRound(ctx, 18, 18, W - 36, H - 36, 22, '#ffffff');

  fillRound(ctx, 18, 18, W - 36, headerH, 22, '#075E54');
  ctx.fillStyle = '#075E54';
  ctx.fillRect(18, 18 + headerH - 22, W - 36, 22);

  let y = 42;
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 28px Segoe UI, Arial, sans-serif';
  ctx.textAlign = 'left';
  shopLines.forEach((line) => {
    ctx.fillText(line, pad, y);
    y += 34;
  });
  ctx.font = '400 16px Segoe UI, Arial, sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  addrLines.forEach((line) => {
    ctx.fillText(line, pad, y);
    y += 22;
  });
  if (gstin) {
    ctx.fillText(`GSTIN: ${gstin}`, pad, y);
    y += 22;
  }

  y = 18 + headerH + 28;
  ctx.fillStyle = '#128C7E';
  ctx.font = '700 12px Segoe UI, Arial, sans-serif';
  ctx.fillText('SALES INVOICE', pad, y);
  y += 28;
  ctx.fillStyle = '#111B21';
  ctx.font = '800 26px Segoe UI, Arial, sans-serif';
  ctx.fillText(`#${billNo}`, pad, y);
  ctx.textAlign = 'right';
  ctx.font = '600 16px Segoe UI, Arial, sans-serif';
  ctx.fillStyle = '#667781';
  ctx.fillText(when || '', W - pad, y);
  ctx.textAlign = 'left';
  y += 32;
  ctx.fillStyle = '#111B21';
  ctx.font = '700 18px Segoe UI, Arial, sans-serif';
  ctx.fillText(customer, pad, y);
  y += 24;
  ctx.fillStyle = '#667781';
  ctx.font = '500 15px Segoe UI, Arial, sans-serif';
  ctx.fillText(phone ? `Phone: ${phone}` : 'Walk-in customer', pad, y);

  y += 28;
  fillRound(ctx, pad - 8, y, inner + 16, itemsH, 12, '#f7f8fa');
  y += 26;
  ctx.fillStyle = '#667781';
  ctx.font = '700 12px Segoe UI, Arial, sans-serif';
  ctx.fillText('ITEM', pad + 8, y);
  ctx.textAlign = 'right';
  ctx.fillText('QTY', W - pad - 150, y);
  ctx.fillText('AMOUNT', W - pad - 8, y);
  ctx.textAlign = 'left';
  y += 10;
  ctx.strokeStyle = '#e9edef';
  ctx.beginPath();
  ctx.moveTo(pad, y);
  ctx.lineTo(W - pad, y);
  ctx.stroke();
  y += 22;

  itemRows.forEach((item, i) => {
    ctx.fillStyle = '#111B21';
    ctx.font = '600 15px Segoe UI, Arial, sans-serif';
    const name = String(item.name || 'Item');
    const clipped = wrapText(ctx, name, inner - 180)[0] || name;
    ctx.fillText(clipped, pad + 8, y);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#667781';
    ctx.fillText(String(Number(item.qty || 0)), W - pad - 150, y);
    ctx.fillStyle = '#111B21';
    ctx.font = '700 15px Segoe UI, Arial, sans-serif';
    ctx.fillText(`₹${money(item.total)}`, W - pad - 8, y);
    ctx.textAlign = 'left';
    if (i < itemRows.length - 1) y += rowH;
  });

  y += 36;
  const line = (label: string, value: string, bold = false, color = '#111B21') => {
    ctx.font = bold ? '800 18px Segoe UI, Arial, sans-serif' : '600 15px Segoe UI, Arial, sans-serif';
    ctx.fillStyle = bold ? color : '#667781';
    ctx.textAlign = 'left';
    ctx.fillText(label, pad, y);
    ctx.textAlign = 'right';
    ctx.fillStyle = color;
    ctx.fillText(value, W - pad, y);
    ctx.textAlign = 'left';
    y += bold ? 34 : 28;
  };
  if (total > 0) line('Total', `₹${money(total)}`);
  if (itemDisc > 0) line('Item discount', `₹${money(itemDisc)}`);
  if (extra > 0) line('Extra discount', `₹${money(extra)}`);
  if (exch > 0) line('Exchange point', `₹${money(exch)}`);
  line('Payable', `₹${money(payable)}`, true, '#075E54');
  if (paid > 0) line('Paid', `₹${money(paid)}`);
  if (balance > 0) line('Bill balance', `₹${money(balance)}`);
  line('Old balance', `₹${money(oldBalance)}`);
  line('Final balance', `₹${money(finalBalance)}`, true, '#dc2626');

  y = H - 58;
  ctx.fillStyle = '#128C7E';
  ctx.font = '700 15px Segoe UI, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('Thank you. Visit again.', W / 2, y);

  await downloadPng(canvas, `Bill_${billNo.replace(/[^\w.-]+/g, '_')}.png`);
}

export async function openBillWhatsApp(card: Card, opts?: { downloadCard?: boolean }) {
  const digits = (card.customerPhone || '').replace(/\D/g, '');
  const [company, printRes] = await Promise.all([
    loadCompany(),
    billingApi.printBill(card.billDisplay).catch(() => null),
  ]);
  const bill = (printRes?.success ? printRes.data : null) as PrintBill | null;
  const merged: PrintBill = {
    ...(bill || {}),
    billDisplay: bill?.billDisplay || card.billDisplay,
    customerName: bill?.customerName || card.customerName,
    customerPhone: bill?.customerPhone || card.customerPhone,
    payable: bill?.payable ?? card.payable,
    paid: bill?.paid ?? card.paid,
    balance: bill?.balance ?? card.balance,
    oldBalance: bill?.oldBalance,
    finalBalance: bill?.finalBalance,
    exchangePointUsed: bill?.exchangePointUsed ?? card.exchPoint,
    date: bill?.date || card.date,
    time: bill?.time || card.time,
    companyName: bill?.companyName || company.shopName,
    companyAddress: bill?.companyAddress || company.address,
    companyGstin: bill?.companyGstin || company.gstin,
  };

  if (opts?.downloadCard) {
    try {
      await downloadBillCard(merged, company);
      toast.success('Bill card downloaded — attach it in WhatsApp');
    } catch {
      toast.error('Could not download bill card');
    }
  }

  if (digits.length < 10) {
    toast.error('Customer phone is missing');
    return;
  }
  const phone = digits.length === 10 ? `91${digits}` : digits;

  const shop = String(merged.companyName || 'Shop').trim();
  const customer = String(merged.customerName || 'Customer').trim();
  const when = `${merged.date || ''} ${merged.time || ''}`.trim();
  const items = (merged.items || []) as PrintItem[];
  const itemLines = items.map((item, i) =>
    `${i + 1}. ${item.name || 'Item'}  x${Number(item.qty || 0)}  ₹${money(item.total)}`
  );

  const extra = Number(merged.extraDiscount || 0);
  const itemDisc = Number(merged.productDiscount || 0);
  const exch = Number(merged.exchangePointUsed ?? card.exchPoint ?? 0);
  const payable = Number(merged.payable ?? card.payable ?? 0);
  const total = Number(merged.priceTotal || 0);
  const paid = Number(merged.paid || 0);
  const balance = Number(merged.balance || 0);
  const oldBalance = Number(merged.oldBalance || 0);
  const finalBalance = Number(merged.finalBalance || 0);

  const text = [
    `*${shop}*`,
    `Dear ${customer},`,
    'Thank you for shopping with us.',
    block(`*Sales Invoice #${card.billDisplay}*`, when && `Date: ${when}`),
    itemLines.length ? `*Items*\n${itemLines.join('\n')}` : '',
    block(
      total > 0 && `Total: ₹${money(total)}`,
      itemDisc > 0 && `Item Disc: ₹${money(itemDisc)}`,
      extra > 0 && `Extra Disc: ₹${money(extra)}`,
      exch > 0 && `Exchange Point: ₹${money(exch)}`,
      `*Payable: ₹${money(payable)}*`,
      paid > 0 && `Paid: ₹${money(paid)}`,
      balance > 0 && `Bill Balance: ₹${money(balance)}`,
      `Old Balance: ₹${money(oldBalance)}`,
      `*Final Balance: ₹${money(finalBalance)}*`,
    ),
    'Thank you. Visit again.',
  ].filter(Boolean).join('\n\n');

  window.open(`https://wa.me/${phone}?text=${encodeURIComponent(text)}`, '_blank');
}

export type CollectionCard = {
  kind: 'COLLECTION' | 'ADVANCE';
  customerName: string;
  customerPhone?: string;
  amount: number;
  cashPaid?: number;
  bankPaid?: number;
  oldBalance?: number;
  newBalance?: number;
  oldAdvance?: number;
  newAdvance?: number;
  date?: string;
  time?: string;
};

const nowStamp = () => {
  const d = new Date();
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
  return { date, time };
};

export async function downloadCollectionCard(card: CollectionCard, company?: Company) {
  const shopInfo = company || await loadCompany();
  const shop = String(shopInfo.shopName || 'Shop').trim();
  const address = String(shopInfo.address || '').trim();
  const gstin = String(shopInfo.gstin || '').trim();
  const stamp = nowStamp();
  const when = `${card.date || stamp.date} ${card.time || stamp.time}`.trim();
  const collect = card.kind === 'COLLECTION';
  const title = collect ? 'PAYMENT RECEIPT' : 'ADVANCE RECEIPT';
  const customer = String(card.customerName || 'Customer').trim();
  const phone = String(card.customerPhone || '').trim();
  const amount = Number(card.amount || 0);
  const cash = Number(card.cashPaid || 0);
  const bank = Number(card.bankPaid || 0);

  const W = 720;
  const pad = 36;
  const inner = W - pad * 2;
  const dpr = 2;
  const measure = document.createElement('canvas').getContext('2d');
  if (!measure) throw new Error('Canvas is not available');
  measure.font = '700 28px Segoe UI, Arial, sans-serif';
  const shopLines = wrapText(measure, shop, inner - 8);
  measure.font = '400 16px Segoe UI, Arial, sans-serif';
  const addrLines = address.split(/\r?\n/).flatMap((line) => wrapText(measure, line, inner - 8));
  const headerH = 28 + shopLines.length * 34 + addrLines.length * 22 + (gstin ? 22 : 0) + 28;
  const H = pad + headerH + 400 + pad;

  const canvas = document.createElement('canvas');
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is not available');
  ctx.scale(dpr, dpr);

  ctx.fillStyle = '#ece5dd';
  ctx.fillRect(0, 0, W, H);
  fillRound(ctx, 18, 18, W - 36, H - 36, 22, '#ffffff');
  fillRound(ctx, 18, 18, W - 36, headerH, 22, '#075E54');
  ctx.fillStyle = '#075E54';
  ctx.fillRect(18, 18 + headerH - 22, W - 36, 22);

  let y = 42;
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 28px Segoe UI, Arial, sans-serif';
  shopLines.forEach((line) => { ctx.fillText(line, pad, y); y += 34; });
  ctx.font = '400 16px Segoe UI, Arial, sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  addrLines.forEach((line) => { ctx.fillText(line, pad, y); y += 22; });
  if (gstin) ctx.fillText(`GSTIN: ${gstin}`, pad, y);

  y = 18 + headerH + 32;
  ctx.fillStyle = '#128C7E';
  ctx.font = '700 12px Segoe UI, Arial, sans-serif';
  ctx.fillText(title, pad, y);
  y += 28;
  ctx.fillStyle = '#111B21';
  ctx.font = '800 24px Segoe UI, Arial, sans-serif';
  ctx.fillText(customer, pad, y);
  ctx.textAlign = 'right';
  ctx.font = '600 15px Segoe UI, Arial, sans-serif';
  ctx.fillStyle = '#667781';
  ctx.fillText(when, W - pad, y);
  ctx.textAlign = 'left';
  y += 24;
  ctx.fillStyle = '#667781';
  ctx.font = '500 15px Segoe UI, Arial, sans-serif';
  ctx.fillText(phone && phone !== '-' ? `Phone: ${phone}` : '', pad, y);

  y += 36;
  const line = (label: string, value: string, bold = false, color = '#111B21') => {
    ctx.font = bold ? '800 20px Segoe UI, Arial, sans-serif' : '600 16px Segoe UI, Arial, sans-serif';
    ctx.fillStyle = bold ? color : '#667781';
    ctx.textAlign = 'left';
    ctx.fillText(label, pad, y);
    ctx.textAlign = 'right';
    ctx.fillStyle = color;
    ctx.fillText(value, W - pad, y);
    ctx.textAlign = 'left';
    y += bold ? 36 : 30;
  };
  line(collect ? 'Amount collected' : 'Advance received', `₹${money(amount)}`, true, '#075E54');
  if (cash > 0) line('Cash', `₹${money(cash)}`);
  if (bank > 0) line('Bank', `₹${money(bank)}`);
  if (collect) {
    line('Previous due', `₹${money(card.oldBalance)}`);
    line('Remaining due', `₹${money(card.newBalance)}`, true, '#dc2626');
  } else {
    line('Account due', `₹${money(card.newBalance ?? card.oldBalance)}`);
    line('Total advance', `₹${money(card.newAdvance)}`, true, '#1d4ed8');
  }

  y = H - 58;
  ctx.fillStyle = '#128C7E';
  ctx.font = '700 15px Segoe UI, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('Thank you.', W / 2, y);

  const file = `${collect ? 'Collection' : 'Advance'}_${customer.replace(/[^\w.-]+/g, '_')}.png`;
  await downloadPng(canvas, file);
}

export async function openCollectionWhatsApp(card: CollectionCard, opts?: { downloadCard?: boolean }) {
  const company = await loadCompany();
  if (opts?.downloadCard) {
    try {
      await downloadCollectionCard(card, company);
      toast.success('Receipt downloaded — attach it in WhatsApp');
    } catch {
      toast.error('Could not download receipt');
    }
  }
  const digits = (card.customerPhone || '').replace(/\D/g, '');
  if (digits.length < 10) {
    toast.error('Customer phone is missing');
    return;
  }
  const phone = digits.length === 10 ? `91${digits}` : digits;
  const shop = String(company.shopName || 'Shop').trim();
  const customer = String(card.customerName || 'Customer').trim();
  const stamp = nowStamp();
  const when = `${card.date || stamp.date} ${card.time || stamp.time}`.trim();
  const collect = card.kind === 'COLLECTION';
  const amount = Number(card.amount || 0);
  const cash = Number(card.cashPaid || 0);
  const bank = Number(card.bankPaid || 0);
  const text = [
    `*${shop}*`,
    `Dear ${customer},`,
    collect ? 'Payment received. Thank you.' : 'Advance received. Thank you.',
    block(
      collect ? '*Payment Receipt*' : '*Advance Receipt*',
      when && `Date: ${when}`,
    ),
    block(
      `${collect ? 'Collected' : 'Advance'}: ₹${money(amount)}`,
      cash > 0 && `Cash: ₹${money(cash)}`,
      bank > 0 && `Bank: ₹${money(bank)}`,
      collect && `Previous due: ₹${money(card.oldBalance)}`,
      collect && `*Remaining due: ₹${money(card.newBalance)}*`,
      !collect && `Account due: ₹${money(card.newBalance ?? card.oldBalance)}`,
      !collect && `*Total advance: ₹${money(card.newAdvance)}*`,
    ),
    'Thank you. Visit again.',
  ].filter(Boolean).join('\n\n');
  window.open(`https://wa.me/${phone}?text=${encodeURIComponent(text)}`, '_blank');
}
