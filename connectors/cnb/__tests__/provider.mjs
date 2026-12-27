globalThis.fetch = async (input, init) => {
  const url = new URL(input);
  if (
    url.origin + url.pathname !== 'https://api.cnb.cz/cnbapi/exrates/daily' ||
    url.searchParams.get('lang') !== 'EN' ||
    init.method !== 'GET' ||
    init.redirect !== 'error' ||
    init.headers
  )
    throw new Error('Unexpected request');
  if (url.searchParams.get('date') === '2025-01-06')
    return new Response('private', { status: 503 });
  return Response.json({
    rates: [{ validFor: '2025-01-03', currencyCode: 'PHP', amount: 100, rate: 42.045 }],
  });
};
