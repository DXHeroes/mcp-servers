import { expect, it } from 'vitest';
import { TogglMcpServer } from '../src/server.js';
import {
  API_TOKEN,
  expectedAuth,
  mockFetch,
  mockResponse,
  newClient,
  setupTogglClientTest,
} from './client.helpers.js';

setupTogglClientTest();

function weekly(start_date: string, end_date: string, rows: unknown) {
  mockFetch.mockResolvedValueOnce(mockResponse(rows));
  return newClient().reportWeekly({ workspace_id: 7, start_date, end_date });
}

it.each([
  ['2024-03-30', '2024-03-31', '2024-04-01'],
  ['2024-10-26', '2024-10-27', '2024-10-28'],
  ['2024-02-28', '2024-02-29', '2024-03-01'],
  ['2024-12-31', '2025-01-01', '2025-01-02'],
])('labels inclusive calendar days from %s', async (first, middle, last) => {
  expect(await weekly(first, last, [{ seconds: [0, 31, 9] }])).toEqual([
    {
      seconds: [0, 31, 9],
      days: [
        { date: first, seconds: 0 },
        { date: middle, seconds: 31 },
        { date: last, seconds: 9 },
      ],
    },
  ]);
});

it.each([
  ['2023-02-29', '2023-03-01'],
  ['2024-05-01', '2024-04-31'],
  ['2024-03-02', '2024-03-01'],
  ['2024-01-01T00:00:00Z', '2024-01-01'],
  ['2024-01-01', '2024-01-01T00:00:00Z'],
  ['2024-1-1', '2024-01-01'],
  ['', ''],
])('leaves invalid ranges unchanged: %s to %s', async (start, end) => {
  const rows = [{ seconds: [11] }, { seconds: [] }];
  expect(await weekly(start, end, rows)).toEqual(rows);
});

it.each([{}, [], null])('preserves empty or unexpected responses: %j', async (payload) => {
  expect(await weekly('2024-01-01', '2024-01-01', payload)).toEqual(payload);
});

it('labels only matching rows through the weekly tool after credential and alias cleanup', async () => {
  const server = new TogglMcpServer({
    apiKey: API_TOKEN,
    headerName: 'Authorization',
    headerValue: expectedAuth,
  });
  await server.initialize();
  const other = [{ seconds: [1, 2] }, { seconds: [] }, { seconds: 2 }, {}, null, 'x'];
  mockFetch.mockResolvedValueOnce(
    mockResponse([
      { seconds: [0], project_id: 8, pid: 8, api_token: API_TOKEN },
      ...other,
      { seconds: [9] },
    ]),
  );
  const result = (await server.callTool('toggl_report_weekly', {
    workspace_id: 7,
    start_date: '2024-02-29',
    end_date: '2024-02-29',
  })) as { content: [{ text: string }] };
  expect(JSON.parse(result.content[0].text)).toEqual([
    {
      seconds: [0],
      project_id: 8,
      api_token: '[REDACTED]',
      days: [{ date: '2024-02-29', seconds: 0 }],
    },
    ...other,
    { seconds: [9], days: [{ date: '2024-02-29', seconds: 9 }] },
  ]);
});
