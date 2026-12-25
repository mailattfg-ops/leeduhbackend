import { createRequire } from 'node:module';
import PDFDocument from 'pdfkit';
import { aed, dubaiDate } from '../../common/format.ts';
import type { Invoice, Prisma } from '../../generated/prisma/client.ts';

export type DocumentOrder = Prisma.OrderGetPayload<{ include: { items: true; shipment: true } }>;
export type DocumentKind = 'summary' | 'packing-slip' | 'invoice' | 'credit-note';
interface Credit { reason: string; amountFils: number; vatFils: number; items: DocumentOrder['items'] }

// Cairo covers Latin and Arabic, so names print correctly in either script.
const require = createRequire(import.meta.url);
const font = (weight: string) => require.resolve(`@expo-google-fonts/cairo/${weight}/Cairo_${weight}.ttf`);
const ARABIC = /\p{Script=Arabic}/u;

/**
 * PDFKit draws words left to right. Each run of Arabic words is glued with no-break spaces so the font
 * engine lays it out right to left as a whole, and text that starts in Arabic has its runs reversed.
 */
export function visualOrder(text: string) {
  const runs: { arabic: boolean; words: string[] }[] = [];
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const arabic = ARABIC.test(word);
    const last = runs.at(-1);
    if (last?.arabic === arabic) last.words.push(word);
    else runs.push({ arabic, words: [word] });
  }
  if (runs[0]?.arabic) runs.reverse();
  // A space ending an Arabic run is drawn on its left, so a second one separates it from what follows.
  return runs.map((r) => (r.arabic ? r.words.join('\u00A0') : r.words.join(' '))).join('  ');
}

export function orderPdf(kind: DocumentKind, order: DocumentOrder, brand: { name: string; logo: Buffer | null }, invoice?: Invoice, credit?: Credit): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Title: `${order.reference} ${kind}` } });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (c: Buffer) => chunks.push(c)).on('end', () => resolve(Buffer.concat(chunks))).on('error', reject);
  });
  doc.registerFont('regular', font('400Regular')).registerFont('bold', font('700Bold'));
  const line = (text: string, weight = 'regular', size = 10) => doc.font(weight).fontSize(size).text(visualOrder(text));
  const right = doc.page.width - 48;

  if (brand.logo) doc.image(brand.logo, { fit: [140, 48] }).moveDown(0.5);
  line(brand.name, 'bold', 18);
  if (invoice && credit) {
    line('Credit note: DRAFT', 'bold', 14);
    line('Not a valid tax document. No refund has been paid.', 'bold');
    for (const text of [`For invoice ${invoice.number} of ${dubaiDate(invoice.issuedAt)}`, invoice.legalName, invoice.addressEn, `TRN ${invoice.trn}`, `Reason: ${credit.reason}`]) if (text) line(text);
  } else if (invoice) {
    line('Tax Invoice', 'bold', 14);
    for (const text of [`Invoice ${invoice.number}`, `Issued ${dubaiDate(invoice.issuedAt)}`, invoice.legalName, invoice.addressEn, `TRN ${invoice.trn}`]) if (text) line(text);
  } else {
    line(kind === 'packing-slip' ? 'Packing slip' : 'Order request summary', 'bold', 14);
    if (kind === 'summary') line('This is not a tax invoice or proof of payment.');
  }
  doc.moveDown(0.5);
  line(`Order ${order.reference} · ${dubaiDate(order.createdAt)}`);
  if (kind !== 'packing-slip') line(`Payment status: ${order.financialStatus}`);
  doc.moveDown();
  line('Deliver to', 'bold');
  line(`${order.recipientName}`);
  line(order.recipientPhone);
  const field = (label: string, value: string | null) => {
    if (value) doc.font('regular').fontSize(10).text(`${label}:  ${visualOrder(value)}`);
  };
  field('Apartment', order.apartment);
  field('Building', order.building);
  field('Street', order.street);
  field('Area', order.area);
  field('City', order.city);
  field('Emirate', order.emirate.replaceAll('_', ' '));
  field('Landmark', order.landmark);
  field('Instructions', order.instructions);
  if (order.shipment) line(`Courier: ${[order.shipment.courier, order.shipment.trackingNumber].filter(Boolean).join(' · ')}`);
  doc.moveDown();

  const priced = kind !== 'packing-slip';
  const cols = [48, 330, 380, 465] as const;
  const row = (cells: string[], weight = 'regular') => {
    if (doc.y > doc.page.height - 110) doc.addPage();
    const y = doc.y;
    doc.font(weight).fontSize(10);
    let bottom = y;
    cells.forEach((text, i) => {
      const x = cols[i] ?? 48;
      doc.text(visualOrder(text), x, y, { width: (cols[i + 1] ?? right) - x - 8, align: i > 1 ? 'right' : 'left' });
      bottom = Math.max(bottom, doc.y);
    });
    doc.moveTo(48, bottom + 3).lineTo(right, bottom + 3).strokeColor('#ddd6c8').stroke();
    doc.x = 48;
    doc.y = bottom + 8;
  };
  row(['Item', 'Qty', ...(priced ? ['Price', 'Amount'] : [])], 'bold');
  for (const i of credit?.items ?? order.items) row([`${i.nameEn}, ${i.variantLabel} (${i.sku})`, String(i.quantity), ...(priced ? [aed(i.unitPriceFils), aed(i.lineTotalFils)] : [])]);
  const total = (label: string, value: number, weight?: string) => row([label, '', '', aed(value)], weight);
  if (credit) {
    total('Taxable amount', credit.amountFils - credit.vatFils);
    total('VAT', credit.vatFils);
    total('Amount to credit', credit.amountFils, 'bold');
  } else if (priced) {
    total('Subtotal', order.subtotalFils);
    if (order.discountFils) total(`Discount${order.couponCode ? ` (${order.couponCode})` : ''}`, -order.discountFils);
    total('Delivery', order.shippingFils);
    if (order.vatFils !== null && order.vatRateBps) {
      const goods = order.subtotalFils - order.discountFils + (order.deliveryTaxed ? order.shippingFils : 0);
      if (!order.deliveryTaxed && order.shippingFils) total('Delivery outside VAT', order.shippingFils);
      total('Taxable amount', order.pricesIncludeVat ? goods - order.vatFils : goods);
      total(`VAT ${order.vatRateBps / 100}%${order.pricesIncludeVat ? ' (included)' : ''}`, order.vatFils);
    }
    total('Total', order.totalFils, 'bold');
  }
  doc.end();
  return done;
}
