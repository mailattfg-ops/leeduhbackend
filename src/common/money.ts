/** All amounts are integer fils. Percentages are basis points (5% = 500). */
export const roundedShare = (amountFils: number, bps: number, divisor = 10_000) => Math.round((amountFils * bps) / divisor);

export const formatAed = (fils: number) =>
  `AED ${(fils / 100).toLocaleString('en-US', { minimumFractionDigits: fils % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
