import { aed, dubaiDate, escapeHtml } from '../../common/format.ts';
import { env } from '../../config/env.ts';
import type { RequestStatus, RequestType } from '../../generated/prisma/enums.ts';

export interface OrderMail {
  reference: string;
  customerName: string;
  totalFils: number;
  items: { nameEn: string; nameAr: string | null; variantLabel: string; quantity: number }[];
  shipment?: { courier: string; trackingNumber: string | null; trackingUrl: string | null; estimatedDelivery: Date | null } | null;
}
export interface RequestMail { type: RequestType; status: RequestStatus; reason: string; eligibleFils: number | null }
interface Copy { subject: string; lines: string[]; action?: { label: string; path: string } | undefined }


function render(ar: boolean, copy: Copy, footer?: { label: string; url: string }) {
  const url = copy.action && `${env.FRONTEND_URL}${copy.action.path}`;
  const html = `<!doctype html><html lang="${ar ? 'ar' : 'en'}" dir="${ar ? 'rtl' : 'ltr'}"><body style="margin:0;background:#f6f1e8;font-family:Georgia,'Times New Roman',serif;color:#2a2119">
<div style="max-width:560px;margin:0 auto;padding:32px 24px"><p style="letter-spacing:4px;font-size:18px">LEEDUH</p><div style="background:#fff;padding:28px">
${copy.lines.map((l) => `<p style="line-height:1.6;margin:0 0 14px">${escapeHtml(l)}</p>`).join('\n')}
${url && copy.action ? `<p style="margin:24px 0 0"><a href="${escapeHtml(url)}" style="background:#2a2119;color:#fff;padding:12px 22px;text-decoration:none">${escapeHtml(copy.action.label)}</a></p>` : ''}
</div>${footer ? `<p style="font-size:12px"><a href="${escapeHtml(footer.url)}" style="color:#6b5d4d">${escapeHtml(footer.label)}</a></p>` : ''}</div></body></html>`;
  return { subject: copy.subject, html, text: [...copy.lines, url ?? '', footer ? `${footer.label}: ${footer.url}` : ''].filter(Boolean).join('\n\n') };
}

const itemLines = (o: OrderMail, ar: boolean) => o.items.map((i) => `${i.quantity} × ${(ar && i.nameAr) || i.nameEn}, ${i.variantLabel}`);

const kinds: Record<RequestType, [string, string]> = { CANCELLATION: ['cancellation request', 'طلب الإلغاء'], RETURN: ['return request', 'طلب الإرجاع'], REFUND: ['refund request', 'طلب الاسترداد'] };
/** What each answer means for the customer. A refund is never described as paid. */
const outcome = (r: RequestMail): [string, string] => {
  if (r.status === 'REJECTED') return ['We could not accept your request this time. Please contact us with any questions.', 'تعذر علينا قبول طلبك هذه المرة. تواصل معنا إذا كان لديك أي سؤال.'];
  if (r.status === 'RECEIVED') return ['Your returned items have arrived and we are checking them.', 'وصلت المنتجات المرتجعة ونقوم بفحصها.'];
  if (r.status === 'COMPLETED') return ['Your return is complete.', 'اكتملت عملية الإرجاع.'];
  if (r.type === 'REFUND') return ['Your refund request was approved. The money has not been sent yet; we will contact you about the next step.', 'تمت الموافقة على طلب الاسترداد. لم يتم إرسال المبلغ بعد، وسنتواصل معك بشأن الخطوة التالية.'];
  return ['Your request was approved. We will contact you about sending the items back.', 'تمت الموافقة على طلبك. سنتواصل معك بشأن إعادة المنتجات.'];
};

export function orderEmail(type: string, o: OrderMail, locale: string, r?: RequestMail) {
  const ar = locale === 'ar';
  const view = { label: ar ? 'عرض الطلب' : 'View your order', path: `/orders/${o.reference}` };
  const hello = ar ? `مرحباً ${o.customerName}،` : `Dear ${o.customerName},`;
  const total = ar ? `الإجمالي: ${aed(o.totalFils)}` : `Total: ${aed(o.totalFils)}`;
  const n = ar ? 1 : 0;
  const kind = r ? kinds[r.type][n] : '';
  const tracking = o.shipment ? [o.shipment.courier, o.shipment.trackingNumber, o.shipment.trackingUrl, o.shipment.estimatedDelivery && `${ar ? 'التسليم المتوقع' : 'Expected'}: ${dubaiDate(o.shipment.estimatedDelivery)}`].filter((v): v is string => Boolean(v)).join(' · ') : '';
  const copies: Record<string, Copy> = {
    ORDER_REQUESTED: {
      subject: ar ? `استلمنا طلبك ${o.reference}` : `We received your order request ${o.reference}`,
      lines: [hello, ar ? 'استلمنا طلبك. لم يتم تحصيل أي مبلغ.' : 'Your order request has been received. No payment has been taken.', ...itemLines(o, ar), total, ar ? 'سنراجع طلبك ونتواصل معك بالخطوات التالية.' : 'We will review it and contact you with the next steps.'],
      action: view,
    },
    ORDER_CONFIRMED: { subject: ar ? `تم تأكيد طلبك ${o.reference}` : `Order ${o.reference} is confirmed`, lines: [hello, ar ? 'تم تأكيد طلبك وحجز منتجاتك.' : 'Your order request is confirmed and your items are set aside for you.', ...itemLines(o, ar), total], action: view },
    ORDER_CANCELLED: { subject: ar ? `تم إلغاء الطلب ${o.reference}` : `Order ${o.reference} was cancelled`, lines: [hello, ar ? 'تم إلغاء طلبك. تواصل معنا إذا كان لديك أي سؤال.' : 'Your order has been cancelled. Please contact us with any questions.'], action: view },
    ORDER_SHIPPED: { subject: ar ? `طلبك ${o.reference} في الطريق` : `Order ${o.reference} is on its way`, lines: [hello, ar ? 'تم شحن طلبك.' : 'Your order has been shipped.', tracking].filter(Boolean), action: view },
    ORDER_DELIVERED: { subject: ar ? `تم تسليم طلبك ${o.reference}` : `Order ${o.reference} was delivered`, lines: [hello, ar ? 'تم تسليم طلبك. نتمنى أن ينال إعجابك.' : 'Your order has been delivered. We hope you enjoy it.'], action: view },
    ORDER_EXPIRED: { subject: ar ? `انتهت صلاحية الطلب ${o.reference}` : `Order request ${o.reference} has expired`, lines: [hello, ar ? 'لم نتمكن من تأكيد طلبك في الوقت المحدد، ولم تعد المنتجات محجوزة. لم يتم تحصيل أي مبلغ.' : 'We could not confirm your order request in time, so the items are no longer set aside. No payment was taken.'], action: view },
    REQUEST_RECEIVED: { subject: ar ? `استلمنا ${kind} للطلب ${o.reference}` : `We received your ${kind} for order ${o.reference}`, lines: [hello, ar ? 'استلمنا طلبك وسنرد عليك قريباً.' : 'We have received your request and will reply soon.'], action: view },
    REQUEST_UPDATED: { subject: ar ? `تحديث على ${kind} للطلب ${o.reference}` : `An update on your ${kind} for order ${o.reference}`, lines: [hello, r ? outcome(r)[n] : ''], action: view },
    REQUEST_RECEIVED_STAFF: { subject: `New ${r ? kinds[r.type][0] : 'request'} for ${o.reference}`, lines: [`${o.customerName} sent a ${r ? kinds[r.type][0] : 'request'}.`, r?.reason ?? ''], action: { label: 'Open requests', path: r?.type === 'REFUND' ? '/admin/refunds' : '/admin/returns' } },
    ORDER_RECEIVED_STAFF: { subject: `New order request ${o.reference}`, lines: [`${o.customerName} sent an order request.`, ...itemLines(o, false), `Total: ${aed(o.totalFils)}`], action: { label: 'Open orders', path: '/admin/orders' } },
  };
  const copy = copies[type];
  if (!copy) throw new Error(`No email template for ${type}`);
  return render(ar && !type.endsWith('_STAFF'), copy);
}

export function abandonedBagEmail(name: string, locale: string) {
  const ar = locale === 'ar';
  return render(ar, {
    subject: ar ? 'حقيبتك بانتظارك' : 'Your bag is waiting',
    lines: [ar ? `مرحباً ${name}،` : `Dear ${name},`, ar ? 'ما زالت اختياراتك محفوظة في حقيبتك. المنتجات غير محجوزة حتى ترسل طلبك.' : 'Your selection is still saved in your bag. Items are not reserved until you submit an order.'],
    action: { label: ar ? 'العودة إلى المتجر' : 'Return to the store', path: '/checkout' },
  }, { label: ar ? 'إيقاف الرسائل التسويقية' : 'Stop marketing emails', url: `${env.FRONTEND_URL}/account` });
}

export function refillEmail(name: string, product: { nameEn: string; nameAr: string | null; slug: string }, locale: string) {
  const ar = locale === 'ar';
  const title = (ar && product.nameAr) || product.nameEn;
  return render(ar, {
    subject: ar ? `حان وقت تجديد ${title}` : `Time to refill ${title}`,
    lines: [ar ? `مرحباً ${name}،` : `Dear ${name},`, ar ? `طلبت منا تذكيرك بتجديد ${title}.` : `You asked us to remind you about refilling ${title}.`],
    action: { label: ar ? 'عرض المنتج' : 'View product', path: `/products/${product.slug}` },
  });
}

/** Staff emails are in English, like the admin area. */
export const contactEmail = (m: { fullName: string; subject: string; message: string }) =>
  render(false, { subject: `New message: ${m.subject}`, lines: [`${m.fullName} wrote:`, m.message], action: { label: 'Open messages', path: '/admin/messages' } });
export const lowStockEmail = (rows: { nameEn: string; labelEn: string; available: number }[]) =>
  render(false, { subject: 'Products running low', lines: ['These sizes are low or sold out:', ...rows.map((r) => `${r.nameEn}, ${r.labelEn}: ${r.available} left`)], action: { label: 'Open inventory', path: '/admin/inventory' } });
