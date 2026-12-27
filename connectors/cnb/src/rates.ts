import { parseExactJson } from '@dxheroes/mcp-provider-json';
import { z } from 'zod';
import { convert } from './convert.js';

const date = z.iso.date().optional();
const currency = z.string().regex(/^[A-Za-z]{3}$/);
const rates = z.strictObject({ date, currency: currency.optional() });
const conversion = z.strictObject({
  date,
  currency,
  amount: z.string().regex(/^-?\d{1,24}(?:\.\d{1,12})?$/),
});
export type Query = z.infer<typeof rates> | z.infer<typeof conversion>;
export const tools = [
  {
    name: 'cnb_get_rates',
    description:
      'Read daily CNB rates for one currency or all currencies. Defaults to today in Prague. Each rate gives the price in CZK for the number of units in amount. Use rate / amount for one unit. Check validFor for the date the rate applies to.',
    inputSchema: rates,
  },
  {
    name: 'cnb_convert_to_czk',
    description:
      'Convert a decimal amount to CZK using the CNB rate (default: today in Prague). Check validFor for the date the rate applies to. The calculation is amount * rate / rateAmount. Only the result is rounded to two decimal places, with ties away from zero.',
    inputSchema: conversion,
  },
];

const row = z.object({
  validFor: z.iso.date(),
  currencyCode: z.string().regex(/^[A-Z]{3}$/),
  amount: z.string().regex(/^[1-9]\d{0,14}$/),
  rate: z
    .string()
    .regex(/^(?:0|[1-9]\d{0,23})(?:\.\d{1,24})?$/)
    .refine((value) => /[1-9]/.test(value)),
});
const sheet = z.object({ rates: z.custom<unknown[]>(Array.isArray) });
const numericFields = z.object({ rate: z.number(), amount: z.number() });

export function failure(code: string, message: string, retryAfterSeconds?: number) {
  const structuredContent = {
    code,
    message,
    retryable: retryAfterSeconds !== undefined,
    ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
  };
  return {
    isError: true,
    structuredContent,
    content: [{ type: 'text', text: JSON.stringify(structuredContent) }],
  };
}

export function limitResult<T extends object>(result: T) {
  return Buffer.byteLength(JSON.stringify(result)) > 128 * 1024
    ? failure('RESULT_TOO_LARGE', 'Request a single currency to reduce the result size.')
    : result;
}

export function readRates(text: string, requestedDate: string, query: Query) {
  // parseExactJson turns numeric tokens into strings. Check wire types separately;
  // only the original tokens below are used for arithmetic and output.
  // At most 26³ distinct three-letter codes. Fail on the first invalid wire row.
  const wire = sheet.parse(JSON.parse(text)).rates;
  if (wire.length > 26 ** 3) throw new Error('Too many rates');
  for (const entry of wire) numericFields.parse(entry);
  const rates = sheet.parse(parseExactJson(text)).rates.map((entry) => row.parse(entry));
  const validFor = rates[0]?.validFor;
  if (!validFor)
    return failure('NO_RATES', 'CNB published no rates for this date. Check the date.');
  const seen = new Set<string>();
  const quotes = rates.map((entry) => {
    const { currencyCode, amount, rate } = entry;
    if (entry.validFor !== validFor || validFor > requestedDate || seen.has(currencyCode))
      throw new Error('Inconsistent CNB rates');
    seen.add(currencyCode);
    return { currencyCode, amount: Number(amount), rate };
  });
  const currency = query.currency?.toUpperCase();
  const selected = currency ? quotes.filter((q) => q.currencyCode === currency) : quotes;
  const quote = selected[0];
  if (!quote)
    return failure(
      'UNKNOWN_CURRENCY',
      'Currency missing from the CNB list. Check the code or date.',
    );
  const structuredContent =
    'amount' in query
      ? {
          requestedDate,
          validFor,
          currency: quote.currencyCode,
          amount: query.amount,
          rate: quote.rate,
          rateAmount: quote.amount,
          amountCzk: convert(query.amount, quote.rate, quote.amount),
        }
      : { requestedDate, validFor, rates: selected };
  return {
    structuredContent,
    content: [{ type: 'text', text: JSON.stringify(structuredContent) }],
  };
}
