import { conflict, notFound } from '../../common/errors.ts';
import { db } from '../../config/database.ts';
import { roundedShare } from '../../common/money.ts';
import { logoPng } from '../media/media.service.ts';
import { getSetting } from '../settings/settings.service.ts';
import { netOf, orderPdf, type Brand, type DocumentKind, type Language } from './pdf.ts';

/** Numbers are assigned once, only to paid orders of a VAT-registered merchant, and never reused. */
async function issueInvoice(orderId: string) {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM "Order" WHERE id = ${orderId}::uuid FOR UPDATE`;
    const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, include: { invoice: true } });
    if (order.invoice) return order.invoice;
    if (order.financialStatus !== 'PAID') throw conflict('PAYMENT_REQUIRED', 'A tax invoice needs a paid order');
    const tax = await getSetting('tax', tx);
    if (tax.status !== 'REGISTERED' || !order.vatRateBps) throw conflict('VAT_NOT_CONFIGURED', 'Tax invoices need VAT registration details at the time of the order');
    const store = await getSetting('store', tx);
    const [{ n } = { n: 0n }] = await tx.$queryRaw<{ n: bigint }[]>`SELECT nextval('invoice_number_seq') AS n`;
    return tx.invoice.create({ data: { orderId, number: `${tax.invoicePrefix}${String(n).padStart(6, '0')}`, legalName: tax.legalName, legalNameAr: tax.legalNameAr || null, trn: tax.trn, addressEn: store.addressEn, addressAr: store.addressAr || null } });
  });
}

export async function orderDocument(orderId: string, kind: DocumentKind, chosen?: Language) {
  const order = await db.order.findUnique({ where: { id: orderId }, include: { items: true, shipment: true } });
  if (!order) throw notFound('Order');
  const invoice = kind === 'invoice' ? await issueInvoice(orderId) : undefined;
  const language = chosen ?? languageOf(order.locale);
  return { filename: `${invoice?.number ?? `${order.reference}-${kind}`}-${language}.pdf`, pdf: await orderPdf(kind, order, await branding(), language, invoice) };
}

const languageOf = (locale: string): Language => (locale === 'ar' ? 'ar' : 'en');
const branding = async (): Promise<Brand> => {
  const { nameEn, nameAr, logoUrl } = await getSetting('store');
  return { nameEn: nameEn || 'LEEDUH', nameAr, logo: await logoPng(logoUrl) };
};

/** A draft for the accountant: it has no number and records nothing, because no refund can be paid yet. */
export async function creditNoteDraft(requestId: string, chosen?: Language) {
  const request = await db.customerRequest.findUnique({ where: { id: requestId }, include: { items: { include: { orderItem: true } }, order: { include: { items: true, shipment: true, invoice: true } } } });
  if (!request) throw notFound('Request');
  const { order, eligibleFils } = request;
  if (request.type !== 'REFUND' || request.status !== 'APPROVED' || eligibleFils === null) throw conflict('NOT_APPROVED', 'Approve the refund request first');
  if (!order.invoice) throw conflict('INVOICE_REQUIRED', 'A credit note needs a tax invoice for this order');
  // Only the standard-rated part of the credit carries VAT.
  const goods = request.items.map(({ orderItem: i, quantity }) => ({ ...i, net: Math.round((netOf([i]) * quantity) / i.quantity) }));
  const sum = (of: typeof goods) => of.reduce((n, i) => n + i.net, 0);
  const all = sum(goods);
  const taxedCredit = all ? roundedShare(eligibleFils, sum(goods.filter((i) => i.taxCategory === 'STANDARD')), all) : eligibleFils;
  const vatFils = order.vatFils ? roundedShare(taxedCredit, order.vatFils, order.totalFils - netOf(order.items.filter((i) => i.taxCategory !== 'STANDARD'))) : 0;
  const language = chosen ?? languageOf(order.locale);
  return { filename: `${order.reference}-credit-note-draft-${language}.pdf`, pdf: await orderPdf('credit-note', order, await branding(), language, order.invoice, { reason: request.reason, amountFils: eligibleFils, vatFils, items: request.items.map((i) => ({ ...i.orderItem, quantity: i.quantity })) }) };
}
