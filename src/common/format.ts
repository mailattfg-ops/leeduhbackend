export const escapeHtml = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
/** Money for documents and emails. */
export const aed = (fils: number) => `${fils < 0 ? '-' : ''}AED ${(Math.abs(fils) / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}`;
export const dubaiDate = (d: Date) => d.toLocaleDateString('en-GB', { dateStyle: 'long', timeZone: 'Asia/Dubai' });
