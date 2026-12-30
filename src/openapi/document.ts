import { z } from 'zod';
import * as adminBodies from '../modules/admin/admin.routes.ts';
import * as catalogBodies from '../modules/admin/catalog.admin.ts';
import * as customerBodies from '../modules/admin/customers.admin.ts';
import * as marketingBodies from '../modules/admin/marketing.admin.ts';
import * as accountBodies from '../modules/auth/account.routes.ts';
import * as authBodies from '../modules/auth/auth.routes.ts';
import * as publicBodies from '../modules/marketing/public.routes.ts';
import { orderRequestSchema } from '../modules/orders/order.service.ts';
import * as reviewBodies from '../modules/reviews/reviews.routes.ts';
import { settingSchemas } from '../modules/settings/settings.service.ts';
import * as shopperBodies from '../modules/shopper/shopper.routes.ts';
import { models, type ModelName } from './schemas.ts';

type Access = 'public' | 'customer' | (string & {});
interface Operation { access: Access; summary: string; body?: z.ZodType | 'image'; result?: ModelName | `${ModelName}[]`; paged?: true; file?: string }
const op = (access: Access, summary: string, extra: Omit<Operation, 'access' | 'summary'> = {}): Operation => ({ access, summary, ...extra });

/** `access` is public, customer (signed in) or the staff permission the route requires. */
export const operations: Record<string, Operation> = {
  'POST /auth/register': op('public', 'Create an account', { body: authBodies.registerBody }),
  'POST /auth/login': op('public', 'Sign in and start a cookie session', { body: authBodies.loginBody }),
  'GET /auth/google': op('public', 'Redirect to Google sign-in'),
  'GET /auth/google/callback': op('public', 'Finish Google sign-in'),
  'POST /auth/logout': op('public', 'End the session'),
  'GET /auth/me': op('public', 'The signed-in user, or null', { result: 'User' }),
  'POST /auth/confirm': op('public', 'Confirm an email address', { body: authBodies.confirmBody }),
  'POST /auth/forgot-password': op('public', 'Send a reset link', { body: authBodies.forgotBody }),
  'POST /auth/reset-password': op('public', 'Set a new password from a reset link', { body: authBodies.resetBody }),
  'POST /auth/change-password': op('customer', 'Change password and end other sessions', { body: authBodies.changePasswordBody }),
  'POST /auth/mfa/enrol': op('any staff', 'Start two-step sign-in', { body: authBodies.mfaEnrolBody }),
  'POST /auth/mfa/activate': op('any staff', 'Finish two-step sign-in with a first code', { body: authBodies.mfaActivateBody }),
  'PATCH /account': op('customer', 'Update the profile', { body: accountBodies.profileSchema }),
  'POST /account/deactivate': op('customer', 'Close the account', { body: accountBodies.deactivateBody }),
  'GET /account/addresses': op('customer', 'Saved addresses', { result: 'Address[]' }),
  'POST /account/addresses': op('customer', 'Add an address', { body: accountBodies.addressBody, result: 'Address[]' }),
  'PUT /account/addresses/:id': op('customer', 'Replace an address', { body: accountBodies.addressBody, result: 'Address[]' }),
  'DELETE /account/addresses/:id': op('customer', 'Remove an address', { result: 'Address[]' }),
  'GET /account/orders': op('customer', 'Order history', { result: 'Order[]', paged: true }),
  'GET /account/reminders': op('customer', 'Refill reminders', { result: 'Reminder[]' }),
  'PUT /account/reminders/:variantId': op('customer', 'Set a refill reminder', { body: reviewBodies.reminderBody }),
  'PATCH /account/reminders/:id': op('customer', 'Pause or resume a reminder', { body: reviewBodies.reminderPauseBody }),
  'DELETE /account/reminders/:id': op('customer', 'Remove a refill reminder'),
  'GET /products': op('public', 'Search and list products', { result: 'Product[]', paged: true }),
  'GET /products/:slug': op('public', 'One product', { result: 'Product' }),
  'GET /products/:id/reviews': op('public', 'Approved reviews', { result: 'Reviews' }),
  'GET /products/:id/reviews/mine': op('public', 'My review and whether I may write one', { result: 'MyReview' }),
  'PUT /products/:id/reviews/mine': op('customer', 'Write or edit my review', { body: reviewBodies.reviewBody }),
  'POST /products/:id/reviews/mine/photos': op('customer', 'Add a photo to my review', { body: 'image' }),
  'DELETE /products/:id/reviews/mine/photos': op('customer', 'Remove the photos of my review'),
  'GET /photos/:id': op('public', 'A customer photo; 404 unless it is approved, yours, or you handle it', { file: 'image/webp' }),
  'GET /categories': op('public', 'Categories', { result: 'Group[]' }),
  'GET /collections': op('public', 'Collections', { result: 'Group[]' }),
  'GET /settings': op('public', 'Public store settings', { result: 'Settings' }),
  'GET /pages': op('public', 'Published content pages', { result: 'PageLink[]' }),
  'GET /pages/:slug': op('public', 'One content page', { result: 'Page' }),
  'GET /bundles': op('public', 'Sets on sale', { result: 'Bundle[]' }),
  'POST /bundles/:id/add': op('public', 'Add a set to the bag; for a set with a choice, name the picked items', { body: shopperBodies.bundleAddBody, result: 'Cart' }),
  'GET /sitemap.xml': op('public', 'Sitemap', { file: 'application/xml' }),
  'GET /robots.txt': op('public', 'Robots file', { file: 'text/plain' }),
  'GET /cart': op('public', 'The bag, priced for an emirate and method', { result: 'Cart' }),
  'POST /cart/items': op('public', 'Add to the bag', { body: shopperBodies.cartAddBody, result: 'Cart' }),
  'PUT /cart/items/:variantId': op('public', 'Set a quantity', { body: shopperBodies.cartQuantityBody, result: 'Cart' }),
  'POST /cart/items/:variantId/swap': op('public', 'Change the size and keep the quantity', { body: shopperBodies.cartSwapBody, result: 'Cart' }),
  'DELETE /cart/items/:variantId': op('public', 'Remove from the bag', { result: 'Cart' }),
  'PUT /cart/coupon': op('public', 'Apply a coupon', { body: shopperBodies.couponCodeBody, result: 'Cart' }),
  'DELETE /cart/coupon': op('public', 'Remove the coupon', { result: 'Cart' }),
  'GET /wishlist': op('public', 'Saved products', { result: 'Product[]' }),
  'PUT /wishlist/:productId': op('public', 'Save a product', { result: 'Product[]' }),
  'DELETE /wishlist/:productId': op('public', 'Unsave a product', { result: 'Product[]' }),
  'POST /orders': op('public', 'Submit an unpaid order request. Needs an Idempotency-Key header (UUID).', { body: orderRequestSchema }),
  'GET /orders/:reference': op('public', 'My order; 404 for anyone else', { result: 'Order' }),
  'POST /orders/:reference/requests': op('public', 'Ask for a cancellation, return or refund', { body: shopperBodies.customerRequestBody, result: 'Order' }),
  'PUT /orders/:reference/requests/:id/tracking': op('public', 'Tracking number of an approved return', { body: shopperBodies.returnTrackingBody, result: 'Order' }),
  'POST /orders/:reference/requests/:id/photos': op('public', 'Add a photo to an open return request', { body: 'image', result: 'Order' }),
  'POST /orders/:reference/reorder': op('public', 'Put the same items back in the bag'),
  'POST /subscribers': op('public', 'Join the newsletter', { body: publicBodies.subscribeBody }),
  'POST /subscribers/unsubscribe': op('public', 'Leave the newsletter', { body: publicBodies.unsubscribeBody }),
  'POST /contact': op('public', 'Send a message', { body: publicBodies.contactBody }),

  'GET /admin/dashboard': op('any staff', 'Counts the person may see'),
  'GET /admin/products': op('products:read', 'All products', { paged: true }),
  'POST /admin/products': op('products:write', 'Create a draft', { body: catalogBodies.productCreate }),
  'POST /admin/products/bulk': op('products:write', 'Change status or labels of many products', { body: adminBodies.productBulk }),
  'PATCH /admin/products/:id': op('products:write', 'Edit a product', { body: adminBodies.productPatch }),
  'POST /admin/products/:id/variants': op('products:write', 'Add a size', { body: catalogBodies.variantCreate }),
  'PUT /admin/products/:id/placement': op('products:write', 'Set category, collections and photos', { body: catalogBodies.productPlacement }),
  'PATCH /admin/variants/:id': op('products:write', 'Edit a size', { body: adminBodies.variantPatch }),
  'POST /admin/variants/:id/stock-adjustments': op('inventory:write', 'Add or remove stock', { body: adminBodies.stockAdjustmentBody }),
  'PUT /admin/variants/:id/threshold': op('inventory:write', 'Set the low-stock warning level', { body: adminBodies.thresholdBody }),
  'GET /admin/variants/:id/stock-movements': op('inventory:read', 'Stock history'),
  'GET /admin/categories': op('products:read', 'All categories'),
  'POST /admin/categories': op('products:write', 'Create a category', { body: catalogBodies.groupBody }),
  'PUT /admin/categories/:id': op('products:write', 'Edit a category', { body: catalogBodies.groupBody }),
  'DELETE /admin/categories/:id': op('products:write', 'Delete an empty category'),
  'GET /admin/collections': op('products:read', 'All collections'),
  'POST /admin/collections': op('products:write', 'Create a collection', { body: catalogBodies.groupBody }),
  'PUT /admin/collections/:id': op('products:write', 'Edit a collection', { body: catalogBodies.groupBody }),
  'DELETE /admin/collections/:id': op('products:write', 'Delete a collection'),
  'GET /admin/media': op('products:read', 'Media library', { paged: true }),
  'POST /admin/media': op('products:write', 'Upload an image', { body: 'image' }),
  'PATCH /admin/media/:id': op('products:write', 'Edit alt text'),
  'DELETE /admin/media/:id': op('products:write', 'Delete an unused image'),
  'GET /admin/orders': op('orders:read', 'All orders', { paged: true }),
  'GET /admin/orders/:id': op('orders:read', 'One order with history'),
  'PATCH /admin/orders/:id': op('orders:write', 'Internal note', { body: adminBodies.orderNoteBody }),
  'POST /admin/orders/:id/status': op('orders:write', 'Change order status', { body: adminBodies.orderStatusBody }),
  'POST /admin/orders/:id/fulfilment': op('orders:write', 'Pick, pack, ship, deliver or return a paid order', { body: adminBodies.fulfilmentBody }),
  'PUT /admin/orders/:id/shipment': op('orders:write', 'Correct courier and tracking details', { body: adminBodies.shipmentBody }),
  'GET /admin/orders/:id/documents/:kind': op('orders:read', 'Summary, packing slip or tax invoice', { file: 'application/pdf' }),
  'GET /admin/requests': op('orders:read', 'Cancellation, return and refund requests', { paged: true }),
  'GET /admin/requests/:id/credit-note': op('orders:read', 'Draft credit note for an approved refund', { file: 'application/pdf' }),
  'POST /admin/requests/:id/resolve': op('orders:write', 'Move a request to its next step', { body: customerBodies.resolveBody }),
  'GET /admin/customers': op('customers:read', 'Customers', { paged: true }),
  'GET /admin/customers/export': op('customers:export', 'Customers as CSV', { file: 'text/csv' }),
  'GET /admin/customers/:id': op('customers:read', 'One customer'),
  'POST /admin/customers/:id/access': op('customers:write', 'Close or reopen an account', { body: customerBodies.accessBody }),
  'GET /admin/messages': op('support:read', 'Contact messages', { paged: true }),
  'PATCH /admin/messages/:id': op('support:write', 'Mark a message read or answered', { body: customerBodies.messageBody }),
  'GET /admin/staff': op('staff:write', 'Staff and roles'),
  'PUT /admin/staff': op('staff:write', 'Set roles for a registered person', { body: customerBodies.staffBody }),
  'DELETE /admin/staff/:id/mfa': op('staff:write', 'Remove two-step sign-in for someone who lost their phone'),
  'GET /admin/coupons': op('marketing:read', 'Coupons'),
  'POST /admin/coupons': op('marketing:write', 'Create a coupon', { body: marketingBodies.couponBody }),
  'PUT /admin/coupons/:id': op('marketing:write', 'Edit a coupon', { body: marketingBodies.couponBody }),
  'DELETE /admin/coupons/:id': op('marketing:write', 'Delete an unused coupon'),
  'GET /admin/offers': op('marketing:read', 'Offers'),
  'POST /admin/offers': op('marketing:write', 'Create an offer', { body: marketingBodies.offerBody }),
  'PUT /admin/offers/:id': op('marketing:write', 'Edit an offer', { body: marketingBodies.offerBody }),
  'DELETE /admin/offers/:id': op('marketing:write', 'Delete an offer'),
  'GET /admin/bundles': op('marketing:read', 'Sets'),
  'POST /admin/bundles': op('marketing:write', 'Create a set', { body: marketingBodies.bundleBody }),
  'PUT /admin/bundles/:id': op('marketing:write', 'Edit a set', { body: marketingBodies.bundleBody }),
  'DELETE /admin/bundles/:id': op('marketing:write', 'Delete a set'),
  'GET /admin/reviews': op('marketing:read', 'Reviews', { paged: true }),
  'PATCH /admin/reviews/:id': op('marketing:write', 'Moderate or answer a review', { body: marketingBodies.reviewPatch }),
  'GET /admin/subscribers': op('marketing:read', 'Newsletter subscribers', { paged: true }),
  'GET /admin/subscribers/export': op('customers:export', 'Subscribers as CSV', { file: 'text/csv' }),
  'GET /admin/pages': op('marketing:read', 'Content pages, drafts included'),
  'PUT /admin/pages/:slug': op('marketing:write', 'Create or edit a page', { body: marketingBodies.pageBody }),
  'GET /admin/settings/:key': op('settings:read', 'One settings group'),
  'PUT /admin/settings/:key': op('settings:write', 'Save a settings group', { body: z.union(Object.values(settingSchemas) as unknown as [z.ZodType, ...z.ZodType[]]) }),
  'GET /admin/shipping-zones': op('settings:read', 'Delivery by emirate'),
  'PUT /admin/shipping-zones/:emirate': op('settings:write', 'Save delivery for an emirate', { body: adminBodies.zoneSchema }),
  'GET /admin/reports/sales': op('reports:read', 'Orders and paid sales by Dubai day'),
  'GET /admin/audit-logs': op('audit:read', 'Who changed what', { paged: true }),
  'GET /admin/emails': op('settings:read', 'Email queue', { paged: true }),
  'POST /admin/emails/:id/retry': op('settings:write', 'Send a failed email again'),
  'GET /admin/system': op('settings:read', 'Which services are switched on'),
  'GET /admin/backup/catalogue': op('settings:write', 'Catalogue and settings as JSON', { file: 'application/json' }),
  'POST /admin/backup/catalogue': op('settings:write', 'Compare a catalogue copy with the store; with ?confirm=RESTORE also put it back'),
};

const json = (schema: object) => ({ content: { 'application/json': { schema } } });
const toSchema = (schema: z.ZodType, io: 'input' | 'output') => {
  const schemaObject: Record<string, unknown> = z.toJSONSchema(schema, {
    io, unrepresentable: 'any',
    override: ({ zodSchema, jsonSchema }) => { if (zodSchema._zod.def.type === 'date') Object.assign(jsonSchema, { type: 'string', format: 'date-time' }); },
  });
  delete schemaObject['$schema'];
  return schemaObject;
};
const PageMeta = { type: 'object', required: ['page', 'limit', 'total', 'totalPages'], properties: Object.fromEntries(['page', 'limit', 'total', 'totalPages'].map((k) => [k, { type: 'integer' }])) };

export function openApiDocument() {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const [key, o] of Object.entries(operations)) {
    const [method = '', path = ''] = key.split(' ');
    const params = [...path.matchAll(/:(\w+)/g)].map(([, name]) => ({ name, in: 'path', required: true, schema: { type: 'string' } }));
    const model = o.result && { $ref: `#/components/schemas/${o.result.replace('[]', '')}` };
    const data = !model ? {} : o.result?.endsWith('[]') ? { type: 'array', items: model } : model;
    const envelope = { type: 'object', required: ['success', 'data', ...(o.paged ? ['meta'] : [])], properties: { success: { const: true }, data, message: { type: 'string' }, ...(o.paged && { meta: PageMeta }) } };
    (paths[path.replaceAll(/:(\w+)/g, '{$1}')] ??= {})[method.toLowerCase()] = {
      summary: o.summary, tags: [path.split('/')[1]], 'x-access': o.access, ...(o.access !== 'public' && { security: [{ session: [] }] }),
      ...(params.length && { parameters: params }),
      ...(o.body && { requestBody: { required: true, ...(o.body === 'image' ? { content: { 'image/*': { schema: { type: 'string', format: 'binary' } } } } : json(toSchema(o.body, 'input'))) } }),
      responses: { '2XX': { description: 'Success', ...(o.file ? { content: { [o.file]: { schema: { type: 'string' } } } } : json(envelope)) }, default: { description: 'Error', ...json({ $ref: '#/components/schemas/Error' }) } },
    };
  }
  return {
    openapi: '3.1.0', info: { title: 'LEEDUH API', version: '1.0.0' }, servers: [{ url: '/api/v1' }], paths,
    components: {
      securitySchemes: { session: { type: 'apiKey', in: 'cookie', name: 'ld_session' } },
      schemas: {
        ...Object.fromEntries(Object.entries(models).map(([name, schema]) => [name, toSchema(schema, 'output')])),
        Error: { type: 'object', required: ['success', 'error'], properties: { success: { const: false }, error: { type: 'object', required: ['code', 'message', 'requestId'], properties: { code: { type: 'string' }, message: { type: 'string' }, requestId: { type: 'string' }, details: {} } } } },
      },
    },
  };
}
