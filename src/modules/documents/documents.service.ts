import { conflict, notFound } from '../../common/errors.ts';
import { db } from '../../config/database.ts';
import { roundedShare } from '../../common/money.ts';
import { logoPng } from '../media/media.service.ts';
import { getSetting } from '../settings/settings.service.ts';
import { orderPdf, type DocumentKind } from './pdf.ts';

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
    return tx.invoice.create({ data: { orderId, number: `${tax.invoicePrefix}${String(n).padStart(6, '0')}`, legalName: tax.legalName, trn: tax.trn, addressEn: store.addressEn } });
  });
}

export async function orderDocument(orderId: string, kind: DocumentKind) {
  const order = await db.order.findUnique({ where: { id: orderId }, include: { items: true, shipment: true } });
  if (!order) throw notFound('Order');
  const invoice = kind === 'invoice' ? await issueInvoice(orderId) : undefined;
  return { filename: `${invoice?.number ?? `${order.reference}-${kind}`}.pdf`, pdf: await orderPdf(kind, order, await branding(), invoice) };
}

const branding = async () => {
  const { nameEn, logoUrl } = await getSetting('store');
  return { name: nameEn || 'LEEDUH', logo: await logoPng(logoUrl) };
};

/** A draft for the accountant: it has no number and records nothing, because no refund can be paid yet. */
export async function creditNoteDraft(requestId: string) {
  const request = await db.customerRequest.findUnique({ where: { id: requestId }, include: { items: { include: { orderItem: true } }, order: { include: { items: true, shipment: true, invoice: true } } } });
  if (!request) throw notFound('Request');
  const { order, eligibleFils } = request;
  if (request.type !== 'REFUND' || request.status !== 'APPROVED' || eligibleFils === null) throw conflict('NOT_APPROVED', 'Approve the refund request first');
  if (!order.invoice) throw conflict('INVOICE_REQUIRED', 'A credit note needs a tax invoice for this order');
  const vatFils = order.vatFils ? roundedShare(eligibleFils, order.vatFils, order.totalFils) : 0;
  return { filename: `${order.reference}-credit-note-draft.pdf`, pdf: await orderPdf('credit-note', order, await branding(), order.invoice, { reason: request.reason, amountFils: eligibleFils, vatFils, items: request.items.map((i) => ({ ...i.orderItem, quantity: i.quantity })) }) };
}
