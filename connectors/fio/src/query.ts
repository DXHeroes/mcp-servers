import { z } from 'zod';

const paging = {
  summaryOnly: z.boolean().optional(),
  limit: z.int().min(1).max(100).optional(),
  cursor: z
    .string()
    .regex(/^[1-9]\d{0,6}\.[a-f0-9]{64}$/)
    .optional(),
};
function validPaging(q: { summaryOnly?: boolean; cursor?: string; limit?: number }) {
  return !q.summaryOnly || (q.cursor === undefined && q.limit === undefined);
}

const period = z
  .strictObject({ from: z.iso.date(), to: z.iso.date(), ...paging })
  .refine((q) => q.from <= q.to)
  .refine(validPaging);
const statement = z
  .strictObject({
    year: z.int().min(1000).max(9999),
    id: z.int().positive(),
    ...paging,
  })
  .refine(validPaging);
export type Query = z.infer<typeof period> | z.infer<typeof statement>;
export const tools = [
  {
    name: 'fio_get_period',
    description:
      'Read an inclusive date range. With summaryOnly: true, omit limit and cursor. Pages contain up to 100 transactions (default 50). Wait 30 seconds before resuming with nextCursor as cursor.',
    inputSchema: period,
  },
  {
    name: 'fio_get_statement',
    description:
      'Read a numbered statement by year and ID. With summaryOnly: true, omit limit and cursor. Pages contain up to 100 transactions (default 50). Wait 30 seconds between reads.',
    inputSchema: statement,
  },
];
export function pathFor(q: Query, token: string) {
  const key = encodeURIComponent(token);
  const path = 'from' in q ? `periods/${key}/${q.from}/${q.to}` : `by-id/${key}/${q.year}/${q.id}`;
  return `https://fioapi.fio.cz/v1/rest/${path}/transactions.json`;
}
