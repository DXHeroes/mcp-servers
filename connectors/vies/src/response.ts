import { parseProviderJson } from '@dxheroes/mcp-provider-json';
import { z } from 'zod';

function result(structuredContent: Record<string, unknown>) {
  return {
    structuredContent,
    content: [{ type: 'text', text: JSON.stringify(structuredContent) }],
  };
}
export function failure(code: string, message: string, retryable = false) {
  return {
    isError: true,
    ...result({ code, message, retryable, ...(retryable ? { retryAfterSeconds: 60 } : {}) }),
  };
}

const envelope = z.object({
  actionSucceed: z.boolean().optional(),
  errorWrappers: z.custom<unknown[]>(Array.isArray).optional(),
});
const wrapper = z.object({ error: z.string().trim().min(1) });
const decision = z.object({
  countryCode: z.string(),
  vatNumber: z.string(),
  requestDate: z.iso
    .datetime({ offset: true })
    .refine((value) => Number.isFinite(Date.parse(value))),
  valid: z.boolean(),
  name: z.string().optional(),
  address: z.string().optional(),
  requestIdentifier: z.string().optional(),
});
const temporary = new Set([
  'SERVICE_UNAVAILABLE',
  'MS_UNAVAILABLE',
  'TIMEOUT',
  'GLOBAL_MAX_CONCURRENT_REQ',
  'GLOBAL_MAX_CONCURRENT_REQ_TIME',
  'MS_MAX_CONCURRENT_REQ',
  'MS_MAX_CONCURRENT_REQ_TIME',
]);
function registryError(code: string) {
  switch (code) {
    case 'INVALID_INPUT':
    case 'INVALID_REQUESTER_INFO':
      return failure(code, 'VIES rejected the request. Check the VAT number and country code.');
    case 'VAT_BLOCKED':
    case 'IP_BLOCKED':
      return failure(code, 'VIES blocked this check. Review the restriction before retrying.');
    default:
      return temporary.has(code)
        ? failure(code, 'VIES could not complete the check. Try again later.', true)
        : failure('UNKNOWN_ERROR', 'VIES reported an unknown error. Review the request.');
  }
}

export function readDecision(text: string, query: { countryCode: string; vatNumber: string }) {
  const raw = parseProviderJson(text);
  const { actionSucceed, errorWrappers } = envelope.parse(raw);
  // Stop at the first malformed entry instead of collecting an issue for every item.
  let first: string | undefined;
  let blocking: string | undefined;
  for (const entry of errorWrappers ?? []) {
    const { error } = wrapper.parse(entry);
    first ??= error;
    if (!temporary.has(error)) blocking ??= error;
  }
  if (first) return registryError(blocking ?? first);
  const data = decision.parse(raw);
  if (
    actionSucceed === false ||
    data.countryCode !== query.countryCode ||
    data.vatNumber !== query.vatNumber
  )
    throw new Error('Inconsistent VIES response');
  for (const key of ['name', 'address', 'requestIdentifier'] as const) {
    const value = data[key]?.trim();
    if (!value || value === '---') delete data[key];
  }
  return result(data);
}
