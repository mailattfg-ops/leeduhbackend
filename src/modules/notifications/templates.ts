import { aed } from '../../common/format.ts';
import { env } from '../../config/env.ts';

export interface OrderMail {
  reference: string;
  customerName: string;
  totalFils: number;
  items: { nameEn: string; nameAr: string | null; variantLabel: string; quantity: number }[];
  shipment?: { courier: string; trackingNumber: string | null; trackingUrl: string | null } | null;
}
interface Copy { subject: string; lines: string[]; action?: { label: string; path: string } | undefined }

const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

function render(ar: boolean, copy: Copy, footer?: { label: string; url: string }) {
  const url = copy.action && `${env.FRONTEND_URL}${copy.action.path}`;
  const html = `<!doctype html><html lang="${ar ? 'ar' : 'en'}" dir="${ar ? 'rtl' : 'ltr'}"><body style="margin:0;background:#f6f1e8;font-family:Georgia,'Times New Roman',serif;color:#2a2119">
<div style="max-width:560px;margin:0 auto;padding:32px 24px"><p style="letter-spacing:4px;font-size:18px">LEEDUH</p><div style="background:#fff;padding:28px">
${copy.lines.map((l) => `<p style="line-height:1.6;margin:0 0 14px">${escape(l)}</p>`).join('\n')}
${url && copy.action ? `<p style="margin:24px 0 0"><a href="${escape(url)}" style="background:#2a2119;color:#fff;padding:12px 22px;text-decoration:none">${escape(copy.action.label)}</a></p>` : ''}
</div>${footer ? `<p style="font-size:12px"><a href="${escape(footer.url)}" style="color:#6b5d4d">${escape(footer.label)}</a></p>` : ''}</div></body></html>`;
  return { subject: copy.subject, html, text: [...copy.lines, url ?? '', footer ? `${footer.label}: ${footer.url}` : ''].filter(Boolean).join('\n\n') };
}

const itemLines = (o: OrderMail, ar: boolean) => o.items.map((i) => `${i.quantity} × ${(ar && i.nameAr) || i.nameEn}, ${i.variantLabel}`);

export function orderEmail(type: string, o: OrderMail, locale: string) {
  const ar = locale === 'ar';
  const view = { label: ar ? 'عرض الطلب' : 'View your order', path: `/orders/${o.reference}` };
  const hello = ar ? `مرحباً ${o.customerName}،` : `Dear ${o.customerName},`;
  const total = ar ? `الإجمالي: ${aed(o.totalFils)}` : `Total: ${aed(o.totalFils)}`;
  const tracking = o.shipment ? [o.shipment.courier, o.shipment.trackingNumber, o.shipment.trackingUrl].filter((v): v is string => Boolean(v)).join(' · ') : '';
  const copies: Record<string, Copy> = {
    ORDER_REQUESTED: {
      subject: ar ? `استلمنا طلبك ${o.reference}` : `We received your order request ${o.reference}`,
      lines: [hello, ar ? 'استلمنا طلبك. لم يتم تحصيل أي مبلغ.' : 'Your order request has been received. No payment has been taken.', ...itemLines(o, ar), total, ar ? 'سنراجع طلبك ونتواصل معك بالخطوات التالية.' : 'We will review it and contact you with the next steps.'],
      action: view,
    },
    ORDER_CONFIRMED: { subject: ar ? `تم تأكيد طلبك ${o.reference}` : `Order ${o.reference} is confirmed`, lines: [hello, ar ? 'تم تأكيد طلبك وحجز منتجاتك.' : 'Your order request is confirmed and your items are set aside for you.', ...itemLines(o, ar), total], action: view },
    ORDER_CANCELLED: { subject: ar ? `تم إلغاء الطلب ${o.reference}` : `Order ${o.reference} was cancelled`, lines: [hello, ar ? 'تم إلغاء طلبك. تواصل معنا إذا كان لديك أي سؤال.' : 'Your order has been cancelled. Please contact us with any questions.'], action: view },
    ORDER_SHIPPED: { subject: ar ? `طلبك ${o.reference} في الطريق` : `Order ${o.reference} is on its way`, lines: [hello, ar ? 'تم شحن طلبك.' : 'Your order has been shipped.', tracking].filter(Boolean), action: view },
    ORDER_RECEIVED_STAFF: { subject: `New order request ${o.reference}`, lines: [`${o.customerName} sent an order request.`, ...itemLines(o, false), `Total: ${aed(o.totalFils)}`], action: { label: 'Open orders', path: '/admin/orders' } },
  };
  const copy = copies[type];
  if (!copy) throw new Error(`No email template for ${type}`);
  return render(ar && type !== 'ORDER_RECEIVED_STAFF', copy);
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
