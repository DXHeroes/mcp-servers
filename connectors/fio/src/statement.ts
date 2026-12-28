import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { Query } from './query.js';

const prague = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Prague',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const instant = z.iso.datetime({ offset: true });
const day = z
  .string()
  .transform((value) => {
    if (/^-?\d{1,15}$/.test(value)) return prague.format(Number(value));
    const iso = value.replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
    if (instant.safeParse(iso).success) return prague.format(Date.parse(iso));
    return value.replace(/[+-](?:[01]\d|2[0-3]):?[0-5]\d$/, '');
  })
  .pipe(z.iso.date());
const currency = z.string().regex(/^[A-Z]{3}$/);
const amount = z.string().regex(/^-?\d+(?:\.\d+)?$/);
const id = z.string().regex(/^\d+$/);
const symbol = z.object({ value: id.nullish() }).nullish();
const movement = z
  .object({
    column22: z.object({ value: id }),
    column0: z.object({ value: day }),
    column1: z.object({ value: amount }),
    column14: z.object({ value: currency }),
    column4: symbol,
    column5: symbol,
    column6: symbol,
  })
  .transform((r) => ({
    id: r.column22.value,
    date: r.column0.value,
    amount: r.column1.value,
    currency: r.column14.value,
    constantSymbol: r.column4?.value ?? undefined,
    variableSymbol: r.column5?.value ?? undefined,
    specificSymbol: r.column6?.value ?? undefined,
  }));
const statement = z.object({
  accountStatement: z.object({
    info: z.object({
      currency,
      dateStart: day,
      dateEnd: day,
      openingBalance: amount,
      closingBalance: amount,
      yearList: z
        .string()
        .regex(/^(?:\d{4})?$/)
        .nullish(),
      idList: id.or(z.literal('')).nullish(),
    }),
    transactionList: z.object({ transaction: z.custom<unknown[]>(Array.isArray) }),
  }),
});
export class StaleCursor extends Error {}

export function readStatement(raw: unknown, q: Query, token: string) {
  const { info, transactionList } = statement.parse(raw).accountStatement;
  const { dateStart: from, dateEnd: to, yearList: year, idList: id, ...balances } = info;
  if (Boolean(year) !== Boolean(id)) throw new Error('Incomplete statement identification');
  const selection = 'from' in q ? [q.from, q.to] : [String(q.year), String(q.id)];
  const actual = 'from' in q ? [from, to] : [year, id];
  if (from > to || selection.some((v, i) => actual[i] !== v)) throw new Error('Statement mismatch');
  // Stop on the first invalid movement instead of accumulating Zod issues.
  const seen = new Set<string>();
  const rows = transactionList.transaction.map((entry) => {
    const row = movement.parse(entry);
    if (row.date < from || row.date > to) throw new Error('Movement outside statement dates');
    // Fio IDs are numeric. Compare without padding, preserving the original digits in the result.
    const key = row.id.replace(/^0+(?=\d)/, '');
    if (seen.has(key)) throw new Error('Duplicate movement ID');
    seen.add(key);
    return row;
  });
  const summary = {
    ...balances,
    from,
    to,
    ...(year && id ? { year, id } : {}),
    totalCount: rows.length,
  };
  // Check the complete statement before projecting a summary or page, including escaped strings.
  const normalized = JSON.stringify([summary, rows]);
  if (normalized.includes(token)) throw new Error('Invalid statement');
  if (q.summaryOnly) return summary;
  const statementHash = createHash('sha256').update(JSON.stringify(selection)).update(normalized);
  const fingerprint = (position: number) =>
    statementHash.copy().update(String(position)).digest('hex');
  const [offset, digest] = q.cursor?.split('.') ?? [];
  const start = Number(offset ?? 0);
  if (q.cursor && (digest !== fingerprint(start) || start >= rows.length)) throw new StaleCursor();
  const end = start + (q.limit ?? 50);
  const hasMore = end < rows.length;
  return {
    ...summary,
    transactions: rows.slice(start, end),
    hasMore,
    ...(hasMore ? { nextCursor: `${end}.${fingerprint(end)}` } : {}),
  };
}
