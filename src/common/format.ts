export const escapeHtml = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
/** Money for documents and emails. Digits stay Western in Arabic, as in the store. */
export const aed = (fils: number, ar = false) => {
  const amount = `${fils < 0 ? '-' : ''}${ar ? '' : 'AED '}${(Math.abs(fils) / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}`;
  return ar ? `${amount} د.إ` : amount;
};
export const dubaiDate = (d: Date, ar = false) => d.toLocaleDateString(ar ? 'ar-AE-u-nu-latn' : 'en-GB', { dateStyle: 'long', timeZone: 'Asia/Dubai' });
