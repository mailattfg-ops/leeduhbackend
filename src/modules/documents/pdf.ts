import { createRequire } from 'node:module';
import PDFDocument from 'pdfkit';
import { aed, dubaiDate } from '../../common/format.ts';
import type { Invoice, Prisma } from '../../generated/prisma/client.ts';

export type DocumentOrder = Prisma.OrderGetPayload<{ include: { items: true; shipment: true } }>;
export type DocumentKind = 'summary' | 'packing-slip' | 'invoice' | 'credit-note';
export type Language = 'en' | 'ar';
interface Credit { reason: string; amountFils: number; vatFils: number; items: DocumentOrder['items'] }
export interface Brand { nameEn: string; nameAr: string; logo: Buffer | null }

// Cairo covers Latin and Arabic, so names print correctly in either script.
const require = createRequire(import.meta.url);
const font = (weight: string) => require.resolve(`@expo-google-fonts/cairo/${weight}/Cairo_${weight}.ttf`);
const ARABIC_SCRIPT = /\p{Script=Arabic}/u;

/** The English label is the key. Not yet checked by a native speaker (PROGRESS.md). */
export const ARABIC: Record<string, string> = {
  'Credit note: DRAFT': 'إشعار دائن: مسودة', 'Not a valid tax document. No refund has been paid.': 'ليس مستندًا ضريبيًا صالحًا. لم يُدفع أي مبلغ مسترد.', 'For invoice': 'عن الفاتورة', Reason: 'السبب',
  'Tax Invoice': 'فاتورة ضريبية', Invoice: 'رقم الفاتورة', Issued: 'تاريخ الإصدار', TRN: 'رقم التسجيل الضريبي', 'Packing slip': 'قائمة التعبئة', 'Order request summary': 'ملخص طلب الشراء',
  'This is not a tax invoice or proof of payment.': 'هذا المستند ليس فاتورة ضريبية ولا إثباتًا للدفع.', Order: 'رقم الطلب', Date: 'تاريخ الطلب', 'Payment status': 'حالة الدفع',
  UNPAID: 'غير مدفوع', PENDING: 'قيد الانتظار', PAID: 'مدفوع', FAILED: 'فشل الدفع', PARTIALLY_REFUNDED: 'مسترد جزئيًا', REFUNDED: 'مسترد', DISPUTED: 'متنازع عليه',
  'Deliver to': 'التسليم إلى', Phone: 'الهاتف', Apartment: 'الشقة', Building: 'المبنى', Street: 'الشارع', Area: 'المنطقة', City: 'المدينة', Emirate: 'الإمارة', Landmark: 'علامة مميزة', Instructions: 'التعليمات', Courier: 'شركة التوصيل',
  DUBAI: 'دبي', ABU_DHABI: 'أبوظبي', SHARJAH: 'الشارقة', AJMAN: 'عجمان', UMM_AL_QUWAIN: 'أم القيوين', RAS_AL_KHAIMAH: 'رأس الخيمة', FUJAIRAH: 'الفجيرة',
  Item: 'المنتج', Qty: 'الكمية', Price: 'السعر', Amount: 'المبلغ', Subtotal: 'المجموع الفرعي', Discount: 'الخصم', Delivery: 'التوصيل', 'Delivery outside VAT': 'توصيل غير خاضع للضريبة',
  'Zero-rated goods': 'سلع خاضعة لنسبة الصفر', 'VAT-exempt goods': 'سلع معفاة من الضريبة', 'Taxable amount': 'المبلغ الخاضع للضريبة', VAT: 'ضريبة القيمة المضافة', included: 'مشمولة في السعر',
  Total: 'الإجمالي', 'Amount to credit': 'المبلغ المستحق للعميل', 'zero-rated': 'نسبة الصفر', 'VAT-exempt': 'معفى من الضريبة',
};

/**
 * PDFKit draws words left to right. Each run of Arabic words is glued with no-break spaces so the font
 * engine lays it out right to left as a whole. Text that starts in Arabic, and every line of an Arabic
 * document, has its runs reversed.
 */
export function visualOrder(text: string, rightToLeft = false) {
  const runs: { arabic: boolean; words: string[] }[] = [];
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const arabic = ARABIC_SCRIPT.test(word);
    const last = runs.at(-1);
    if (last?.arabic === arabic) last.words.push(word);
    else runs.push({ arabic, words: [word] });
  }
  if (rightToLeft || runs[0]?.arabic) runs.reverse();
  // A space ending an Arabic run is drawn on its left, so a second one separates it from what follows.
  return runs.map((r) => (r.arabic ? r.words.join('\u00A0') : r.words.join(' '))).join('  ');
}

const MARGIN = 48;

export function orderPdf(kind: DocumentKind, order: DocumentOrder, brand: Brand, language: Language, invoice?: Invoice, credit?: Credit): Promise<Buffer> {
  const ar = language === 'ar';
  const t = (label: string) => (ar ? (ARABIC[label] ?? label) : label);
  const pick = (en: string, arabic: string | null | undefined) => (ar && arabic ? arabic : en);
  const date = (d: Date) => dubaiDate(d, ar);
  const doc = new PDFDocument({ size: 'A4', margin: MARGIN, info: { Title: `${order.reference} ${kind}` }, lang: language });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (c: Buffer) => chunks.push(c)).on('end', () => resolve(Buffer.concat(chunks))).on('error', reject);
  });
  doc.registerFont('regular', font('400Regular')).registerFont('bold', font('700Bold'));
  const wide = doc.page.width - 2 * MARGIN;

  /** Lines that fit, broken in reading order. PDFKit would break the text after its words were rearranged. */
  function wrap(text: string, width: number) {
    const lines: string[] = [];
    let line = '';
    for (const word of text.split(/\s+/).filter(Boolean)) {
      const longer = line ? `${line} ${word}` : word;
      if (line && doc.widthOfString(visualOrder(longer, ar)) > width) {
        lines.push(line);
        line = word;
      } else line = longer;
      while (doc.widthOfString(visualOrder(line, ar)) > width && line.length > 1) {
        let fits = line.length - 1;
        while (fits > 1 && doc.widthOfString(visualOrder(line.slice(0, fits), ar)) > width) fits--;
        lines.push(line.slice(0, fits));
        line = line.slice(fits);
      }
    }
    return line ? [...lines, line] : lines;
  }
  /** Draws text in a column measured from the reading side: the left in English, the right in Arabic. Returns where it ends. */
  function column(text: string, from: number, width: number, y: number, atEnd = false) {
    const x = ar ? doc.page.width - MARGIN - from - width : MARGIN + from;
    for (const line of wrap(text, width)) {
      const shown = visualOrder(line, ar);
      const space = width - doc.widthOfString(shown);
      doc.text(shown, x + (atEnd !== ar ? Math.max(space, 0) : 0), y, { lineBreak: false });
      // The font reserves far more height than these letters need.
      y += doc.currentLineHeight(true) * 0.82;
    }
    return y;
  }
  const newPageIfFull = (needed = 30) => { if (doc.y > doc.page.height - MARGIN - needed) doc.addPage(); };
  const line = (text: string, weight = 'regular', size = 10) => {
    newPageIfFull();
    doc.font(weight).fontSize(size);
    doc.y = column(text, 0, wide, doc.y);
  };
  /** The value has its own column, so its direction never disturbs the label. */
  const field = (label: string, value: string | null | undefined) => {
    if (!value) return;
    newPageIfFull();
    doc.font('regular').fontSize(10);
    const y = doc.y;
    column(`${t(label)}:`, 0, 130, y);
    doc.y = column(value, 134, wide - 134, y);
  };

  if (brand.logo) {
    doc.image(brand.logo, ar ? doc.page.width - MARGIN - 140 : MARGIN, MARGIN, { fit: [140, 48], align: ar ? 'right' : undefined });
    doc.y = MARGIN + 56;
  }
  line(pick(brand.nameEn, brand.nameAr), 'bold', 18);
  if (invoice) {
    line(t(credit ? 'Credit note: DRAFT' : 'Tax Invoice'), 'bold', 14);
    if (credit) line(t('Not a valid tax document. No refund has been paid.'), 'bold');
    field(credit ? 'For invoice' : 'Invoice', invoice.number);
    field('Issued', date(invoice.issuedAt));
    line(pick(invoice.legalName, invoice.legalNameAr));
    line(pick(invoice.addressEn, invoice.addressAr));
    field('TRN', invoice.trn);
    field('Reason', credit?.reason);
  } else {
    line(t(kind === 'packing-slip' ? 'Packing slip' : 'Order request summary'), 'bold', 14);
    if (kind === 'summary') line(t('This is not a tax invoice or proof of payment.'));
  }
  doc.moveDown(0.5);
  field('Order', order.reference);
  field('Date', date(order.createdAt));
  if (kind !== 'packing-slip') field('Payment status', t(order.financialStatus));
  doc.moveDown();
  line(t('Deliver to'), 'bold');
  line(order.recipientName);
  field('Phone', order.recipientPhone);
  field('Apartment', order.apartment);
  field('Building', order.building);
  field('Street', order.street);
  field('Area', order.area);
  field('City', order.city);
  field('Emirate', ar ? t(order.emirate) : order.emirate.replaceAll('_', ' '));
  field('Landmark', order.landmark);
  field('Instructions', order.instructions);
  if (order.shipment) field('Courier', [order.shipment.courier, order.shipment.trackingNumber].filter(Boolean).join(' · '));
  doc.moveDown();

  const priced = kind !== 'packing-slip';
  const taxed = priced && order.vatFils !== null && Boolean(order.vatRateBps);
  const columns = [[0, 274], [282, 42], [332, 77], [417, wide - 417]] as const;
  const row = (cells: string[], weight = 'regular') => {
    newPageIfFull();
    const y = doc.y;
    doc.font(weight).fontSize(10);
    const bottom = Math.max(...cells.map((text, i) => column(text, columns[i]?.[0] ?? 0, columns[i]?.[1] ?? wide, y, i > 1)), y);
    doc.moveTo(MARGIN, bottom + 4).lineTo(doc.page.width - MARGIN, bottom + 4).strokeColor('#ddd6c8').stroke();
    doc.y = bottom + 8;
  };
  row([t('Item'), t('Qty'), ...(priced ? [t('Price'), t('Amount')] : [])], 'bold');
  for (const i of credit?.items ?? order.items) {
    const treatment = taxed && i.taxCategory !== 'STANDARD' ? ` · ${t(i.taxCategory === 'EXEMPT' ? 'VAT-exempt' : 'zero-rated')}` : '';
    row([`${pick(i.nameEn, i.nameAr)}${ar ? '،' : ','} ${i.variantLabel} (${i.sku})${treatment}`, String(i.quantity), ...(priced ? [aed(i.unitPriceFils, ar), aed(i.lineTotalFils, ar)] : [])]);
  }
  // Totals stay together on one page.
  if (priced) newPageIfFull(credit ? 80 : 210);
  const total = (label: string, value: number, weight?: string) => row([label, '', '', aed(value, ar)], weight);
  if (credit) {
    total(t('Taxable amount'), credit.amountFils - credit.vatFils);
    total(t('VAT'), credit.vatFils);
    total(t('Amount to credit'), credit.amountFils, 'bold');
  } else if (priced) {
    total(t('Subtotal'), order.subtotalFils);
    if (order.discountFils) total(`${t('Discount')}${order.couponCode ? ` (${order.couponCode})` : ''}`, -order.discountFils);
    total(t('Delivery'), order.shippingFils);
    if (taxed && order.vatFils !== null) {
      const [zero, exempt] = (['ZERO_RATED', 'EXEMPT'] as const).map((c) => netOf(order.items.filter((i) => i.taxCategory === c))) as [number, number];
      const goods = order.subtotalFils - order.discountFils + (order.deliveryTaxed ? order.shippingFils : 0) - zero - exempt;
      if (!order.deliveryTaxed && order.shippingFils) total(t('Delivery outside VAT'), order.shippingFils);
      if (zero) total(t('Zero-rated goods'), zero);
      if (exempt) total(t('VAT-exempt goods'), exempt);
      total(t('Taxable amount'), order.pricesIncludeVat ? goods - order.vatFils : goods);
      total(`${t('VAT')} ${(order.vatRateBps ?? 0) / 100}%${order.pricesIncludeVat ? (ar ? ` ${t('included')}` : ' (included)') : ''}`, order.vatFils);
    }
    total(t('Total'), order.totalFils, 'bold');
  }
  doc.end();
  return done;
}

/** What lines cost after their share of the discounts. */
export const netOf = (items: Pick<DocumentOrder['items'][number], 'lineTotalFils' | 'discountFils'>[]) => items.reduce((sum, i) => sum + i.lineTotalFils - i.discountFils, 0);
