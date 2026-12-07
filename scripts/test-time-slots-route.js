const assert = require('node:assert/strict');
const fs = require('node:fs');
const { stripTypeScriptTypes } = require('node:module');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

async function loadRoute(matrixResponse, eventResponse, now, calendarResponse) {
  const methods = [];
  const requests = [];
  const Clock = class extends Date {
    constructor(...args) {
      super(...(args.length ? args : [now]));
    }
  };
  const context = vm.createContext({
    process: { env: { SIMPLYBOOK_API_KEY: 'test-key', SIMPLYBOOK_COMPANY_LOGIN: 'test-company' } },
    console: { log() {}, error() {} },
    URL,
    ...(now ? { Date: Clock } : {}),
    fetch: async (_url, options) => {
      const request = JSON.parse(options.body);
      methods.push(request.method);
      requests.push(request);
      if (request.method === 'getStartTimeMatrix') return matrixResponse();
      if (request.method === 'getEvent' && eventResponse) return eventResponse();
      if (request.method === 'getWorkCalendar' && calendarResponse) return calendarResponse();
      const results = {
        getToken: 'test-token',
        getEventList: {},
        getUnitList: { 3: { name: 'Instructor' } },
        getEvent: { unit_map: [3] },
        getWorkCalendar: {},
      };
      if (!(request.method in results)) throw new Error(`Unexpected method: ${request.method}`);
      return Response.json({ result: results[request.method] });
    },
  });
  const next = new vm.SyntheticModule(['NextResponse'], function () {
    this.setExport('NextResponse', { json: (body, options) => Response.json(body, options) });
  }, { context });
  const source = fs.readFileSync(path.join(__dirname, '../app/api/simplybook-time-slots/route.ts'), 'utf8');
  const route = new vm.SourceTextModule(stripTypeScriptTypes(source), { context });
  await route.link(() => next);
  await route.evaluate();
  return {
    get: (date = '2026-11-20') => route.namespace.GET(new Request(
      `http://localhost/api/simplybook-time-slots?eventId=2${date === null ? '' : `&date=${date}`}`)),
    getQuery: (query) => route.namespace.GET(new Request(
      `http://localhost/api/simplybook-time-slots?${query}`)),
    methods,
    requests,
  };
}

test('invalid event and instructor IDs are rejected before requesting availability', async (t) => {
  for (const parameter of ['eventId', 'unitId']) {
    for (const value of ['', 'abc', '3abc', '0', '-1', '1.5', '9007199254740992']) {
      await t.test(`${parameter}=${value}`, async () => {
        const route = await loadRoute(() => Response.json({ result: {} }));
        const response = await route.getQuery(`${parameter}=${encodeURIComponent(value)}&date=2026-11-20`);
        assert.equal(response.status, 400);
        assert.match((await response.json()).error, /invalid/i);
        assert.deepEqual(route.methods, []);
      });
    }
  }
});

test('invalid dates are rejected before requesting availability', async (t) => {
  for (const date of ['', 'invalid', '2026-2-01', '2026-13-01', '2026-02-30', '2025-02-29', '0000-01-01']) {
    await t.test(`date=${date}`, async () => {
      const route = await loadRoute(() => Response.json({ result: {} }));
      const response = await route.getQuery(`date=${encodeURIComponent(date)}`);
      assert.equal(response.status, 400);
      assert.match((await response.json()).error, /invalid date/i);
      assert.deepEqual(route.methods, []);
    });
  }
});

test('valid leap day is used for availability and calendar requests', async () => {
  const date = '2028-02-29';
  const route = await loadRoute(() => Response.json({ result: { [date]: ['14:00:00'] } }));
  const response = await route.get(date);
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).availableTimeSlots, ['14:00:00']);
  assert.deepEqual(route.requests.find((request) => request.method === 'getStartTimeMatrix').params,
    [date, date, 2, 3, 1]);
  assert.deepEqual(route.requests.find((request) => request.method === 'getWorkCalendar').params, [2028, 2, 3]);
});

test('valid event and instructor IDs are used for availability and calendar requests', async () => {
  const route = await loadRoute(() => Response.json({ result: { '2026-11-20': ['14:00:00'] } }));
  const response = await route.getQuery('eventId=4&unitId=7&date=2026-11-20');
  assert.equal(response.status, 200);
  assert.equal((await response.json()).unitId, 7);
  assert.deepEqual(route.requests.find((request) => request.method === 'getEvent').params, [4]);
  assert.deepEqual(route.requests.find((request) => request.method === 'getStartTimeMatrix').params,
    ['2026-11-20', '2026-11-20', 4, 7, 1]);
  assert.deepEqual(route.requests.find((request) => request.method === 'getWorkCalendar').params, [2026, 11, 7]);
});

test('omitted IDs use the default event and its first instructor', async () => {
  const route = await loadRoute(() => Response.json({ result: {} }));
  const response = await route.getQuery('date=2026-11-20');
  assert.equal(response.status, 200);
  assert.deepEqual(route.requests.find((request) => request.method === 'getStartTimeMatrix').params,
    ['2026-11-20', '2026-11-20', 2, 3, 1]);
});

test('calendar uses the requested date and instructor rather than the current month', async (t) => {
  const year = new Date().getFullYear() + 10;
  for (const [date, expectedYear, expectedMonth] of [
    [`${year}-01-15`, year, 1],
    [`${year + 1}-12-15`, year + 1, 12],
  ]) {
    await t.test(date, async () => {
      const route = await loadRoute(() => Response.json({ result: { [date]: ['14:00:00'] } }));
      const response = await route.get(date);
      assert.equal(response.status, 200);
      assert.deepEqual((await response.json()).availableTimeSlots, ['14:00:00']);
      assert.deepEqual(route.requests.find((request) => request.method === 'getWorkCalendar').params,
        [expectedYear, expectedMonth, 3]);
    });
  }
});

test('calendar uses the default date when none is requested', async () => {
  const route = await loadRoute(() => Response.json({ result: {} }));
  const response = await route.get(null);
  assert.equal(response.status, 200);
  const { date } = await response.json();
  const [year, month] = date.split('-').map(Number);
  const matrix = route.requests.find((request) => request.method === 'getStartTimeMatrix');
  const calendar = route.requests.find((request) => request.method === 'getWorkCalendar');
  assert.equal(matrix.params[0], date);
  assert.deepEqual(calendar.params, [year, month, 3]);
});

test('default date is tomorrow in the server timezone across UTC boundaries', async (t) => {
  const originalTimezone = process.env.TZ;
  try {
    for (const [timezone, now, expectedDate] of [
      ['America/Los_Angeles', '2026-01-01T01:00:00Z', '2026-01-01'],
      ['Asia/Tokyo', '2025-12-31T16:00:00Z', '2026-01-02'],
      ['UTC', '2028-02-28T12:00:00Z', '2028-02-29'],
      ['America/Los_Angeles', '2026-03-08T09:30:00Z', '2026-03-09'],
      ['America/Los_Angeles', '2026-11-01T08:30:00Z', '2026-11-02'],
    ]) {
      await t.test(timezone, async () => {
        process.env.TZ = timezone;
        const route = await loadRoute(() => Response.json({ result: {} }), undefined, now);
        const response = await route.get(null);
        assert.equal(response.status, 200);
        assert.equal((await response.json()).date, expectedDate);
        const matrix = route.requests.find((request) => request.method === 'getStartTimeMatrix');
        assert.equal(matrix.params[0], expectedDate);
        assert.equal(matrix.params[1], expectedDate);
        const calendar = route.requests.find((request) => request.method === 'getWorkCalendar');
        assert.deepEqual(calendar.params.slice(0, 2), expectedDate.split('-').slice(0, 2).map(Number));
      });
    }
  } finally {
    if (originalTimezone === undefined) delete process.env.TZ;
    else process.env.TZ = originalTimezone;
  }
});

test('event lookup failures do not return availability for an unknown instructor', async (t) => {
  const failures = [
    ['network error', () => { throw new Error('Unavailable'); }],
    ['HTTP error with result', () => Response.json({ result: { unit_map: [3] } }, { status: 503 })],
    ['JSON-RPC error', () => Response.json({ error: { message: 'Unavailable' } })],
    ['invalid JSON', () => new Response('Unavailable')],
    ['missing result', () => Response.json({})],
    ['null result', () => Response.json({ result: null })],
    ['invalid unit map', () => Response.json({ result: { unit_map: '3' } })],
  ];
  for (const [name, eventResponse] of failures) {
    await t.test(name, async () => {
      const route = await loadRoute(() => Response.json({ result: { '2026-11-20': ['14:00:00'] } }), eventResponse);
      const response = await route.get();
      assert.equal(response.status, 502);
      assert.match((await response.json()).error, /failed to check time slots/i);
      assert.ok(!route.methods.includes('getStartTimeMatrix'));
      assert.ok(!route.methods.includes('getWorkCalendar'));
    });
  }
});

test('events without assigned instructors retain the unfiltered availability behavior', async () => {
  const route = await loadRoute(
    () => Response.json({ result: { '2026-11-20': ['14:00:00'] } }),
    () => Response.json({ result: { unit_map: [] } }),
  );
  const response = await route.get();
  assert.equal(response.status, 200);
  assert.equal((await response.json()).unitId, null);
  assert.equal(route.requests.find((request) => request.method === 'getStartTimeMatrix').params[3], null);
});

test('time slots preserve successful availability, including an empty schedule', async (t) => {
  for (const slots of [['14:00:00'], []]) {
    await t.test(`${slots.length} available slots`, async () => {
      const route = await loadRoute(() => Response.json({ result: { '2026-11-20': slots } }));
      const response = await route.get();
      assert.equal(response.status, 200);
      assert.deepEqual((await response.json()).availableTimeSlots, slots);
      assert.ok(route.methods.includes('getWorkCalendar'));
    });
  }
});

test('time slots allow an empty matrix with no entry for the requested date', async (t) => {
  for (const matrix of [{}, []]) {
    await t.test(Array.isArray(matrix) ? 'empty array' : 'empty object', async () => {
      const route = await loadRoute(() => Response.json({ result: matrix }));
      const response = await route.get();
      assert.equal(response.status, 200);
      assert.deepEqual((await response.json()).availableTimeSlots, []);
    });
  }
});

test('time slots report upstream failures instead of an empty schedule', async (t) => {
  const failures = [
    ['JSON-RPC error', () => Response.json({ error: { message: 'Unavailable' } })],
    ['HTTP error with result', () => Response.json({ result: { '2026-11-20': [] } }, { status: 503 })],
    ['HTTP error with non-JSON body', () => new Response('Unavailable', { status: 503 })],
    ['invalid JSON', () => new Response('Unavailable')],
    ['null response', () => Response.json(null)],
    ['missing matrix', () => Response.json({})],
    ['null matrix', () => Response.json({ result: null })],
    ['non-empty array matrix', () => Response.json({ result: ['14:00:00'] })],
    ['null date entry', () => Response.json({ result: { '2026-11-20': null } })],
    ['non-array date entry', () => Response.json({ result: { '2026-11-20': '14:00:00' } })],
    ['non-string slot', () => Response.json({ result: { '2026-11-20': [null] } })],
  ];
  for (const [name, responseFactory] of failures) {
    await t.test(name, async () => {
      const route = await loadRoute(responseFactory);
      const response = await route.get();
      assert.equal(response.status, 502);
      assert.match((await response.json()).error, /failed to check time slots/i);
      assert.ok(!route.methods.includes('getWorkCalendar'));
    });
  }
});

test('calendar lookup failures are not reported as a successful empty calendar', async (t) => {
  const failures = [
    ['network error', () => { throw new Error('Unavailable'); }],
    ['HTTP error with result', () => Response.json({ result: {} }, { status: 503 })],
    ['JSON-RPC error', () => Response.json({ error: { message: 'Unavailable' } })],
    ['invalid JSON', () => new Response('Unavailable')],
    ['missing result', () => Response.json({})],
    ['null result', () => Response.json({ result: null })],
    ['invalid result', () => Response.json({ result: 'Unavailable' })],
  ];
  for (const [name, calendarResponse] of failures) {
    await t.test(name, async () => {
      const route = await loadRoute(() => Response.json({ result: {} }), undefined, undefined, calendarResponse);
      const response = await route.get();
      assert.equal(response.status, 502);
      assert.match((await response.json()).error, /failed to check time slots/i);
    });
  }
});

test('successful calendar results are returned unchanged', async (t) => {
  for (const calendar of [{}, [], { '2026-11-20': true }]) {
    await t.test(JSON.stringify(calendar), async () => {
      const route = await loadRoute(() => Response.json({ result: {} }), undefined, undefined,
        () => Response.json({ result: calendar }));
      const response = await route.get();
      assert.equal(response.status, 200);
      assert.deepEqual((await response.json()).calendar, calendar);
    });
  }
});
