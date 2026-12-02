const DAY_MS = 24 * 60 * 60 * 1000;

export function billableDays(start: Date, end: Date): number {
  const duration = end.getTime() - start.getTime();
  return Math.max(1, Math.ceil(duration / DAY_MS));
}

export function estimatedRentalTotal(dailyPrice: string, days: number): string {
  const cents = toCents(dailyPrice);
  return ((cents * days) / 100).toFixed(2);
}

export function sumMoney(amounts: string[]): string {
  const cents = amounts.reduce((total, amount) => total + toCents(amount), 0);
  return (cents / 100).toFixed(2);
}

export function splitRentalCommission(rentalTotal: string): { platformCommission: string; ownerAmount: string } {
  const rentalCents = BigInt(toCents(rentalTotal));
  const scaled = rentalCents * 15n + 50n;
  // BigInt truncates toward zero. Floor the adjusted numerator to preserve half-up rounding.
  const platformCents = (scaled < 0n ? scaled - 99n : scaled) / 100n;
  const ownerCents = rentalCents - platformCents;
  return {
    platformCommission: formatCents(platformCents),
    ownerAmount: formatCents(ownerCents),
  };
}

function formatCents(cents: bigint): string {
  const amount = cents < 0n ? -cents : cents;
  return `${cents < 0n ? '-' : ''}${amount / 100n}.${String(amount % 100n).padStart(2, '0')}`;
}

function toCents(amount: string): number {
  const trimmed = amount.trim();
  const negative = trimmed.startsWith('-');
  const unsigned = negative ? trimmed.slice(1) : trimmed;
  const [whole, fraction = ''] = unsigned.split('.');
  const cents = Number(whole || '0') * 100 + Number(fraction.padEnd(2, '0').slice(0, 2));
  return negative ? -cents : cents;
}
