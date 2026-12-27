import assert from 'node:assert/strict';

globalThis.fetch = async (input, init) => {
  assert.equal(input, 'https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number');
  assert.equal(init.method, 'POST');
  assert.equal(init.redirect, 'error');
  assert.deepEqual(init.headers, { 'Content-Type': 'application/json' });
  const { vatNumber } = JSON.parse(init.body);
  assert.deepEqual(JSON.parse(init.body), { countryCode: 'CZ', vatNumber });
  assert.ok(['100', '200', '301'].includes(vatNumber));
  if (vatNumber === '301')
    return Response.json({
      actionSucceed: false,
      errorWrappers: [{ error: 'MS_UNAVAILABLE', message: 'private' }],
    });
  return Response.json({
    countryCode: 'CZ',
    vatNumber,
    requestDate: '2025-01-01T10:00:00Z',
    valid: vatNumber === '100',
  });
};
