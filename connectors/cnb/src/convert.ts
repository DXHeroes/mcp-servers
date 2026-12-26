function decimal(value: string) {
  const [whole, fraction = ''] = value.split('.');
  return { digits: BigInt(`${whole}${fraction}`), scale: 10n ** BigInt(fraction.length) };
}

/** Work in absolute haléře and apply the sign only after rounding. */
export function convert(amount: string, rate: string, units: number) {
  const source = decimal(amount.replace(/^-/, ''));
  const quote = decimal(rate);
  const numerator = source.digits * quote.digits * 100n;
  const denominator = source.scale * quote.scale * BigInt(units);
  const cents = (numerator + denominator / 2n) / denominator;
  const sign = amount.startsWith('-') && cents !== 0n ? '-' : '';
  return `${sign}${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`;
}
