import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import test from 'node:test';

import express from 'express';

import {registerBrowserAccess} from '../server/browser-access.mjs';

async function fixture(t) {
  const app = express();
  const opened = [];
  const codes = [];
  registerBrowserAccess(app, {
    port: 8080,
    openBrowser: async (url) => { opened.push(new URL(url)); },
    showCode: async (message) => { codes.push(message); },
  });
  app.get('/api/example', (_req, res) => res.json({text: 'sample'}));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const alternate = base.replace('127.0.0.1', 'localhost');
  const pair = (action, body, origin = base) => fetch(origin + '/api/pair/' + action, {
    method: 'POST', headers: {'Content-Type': 'application/json', 'X-Orbita-Pairing': '1'}, body: JSON.stringify(body),
  });
  const read = (headers, origin = base) => fetch(origin + '/api/example', {headers});
  return {opened, codes, pair, read, alternate};
}

test('automatic launch hands a single-use ticket to the browser only', async (t) => {
  const {opened, pair, read, alternate} = await fixture(t);
  const launch = await pair('open', {});
  assert.deepEqual(await launch.json(), {ok: true});
  assert.equal(launch.headers.has('set-cookie'), false);
  assert.equal((await read({})).status, 401);
  assert.equal(opened.length, 1);
  const ticket = new URLSearchParams(opened[0].hash.slice(1)).get('orbita-ticket');
  assert.equal((await pair('redeem', {ticket}, alternate)).status, 403);
  const session = await pair('redeem', {ticket});
  const setCookie = session.headers.get('set-cookie');
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Strict/);
  const cookie = setCookie.split(';')[0];
  const {proof} = await session.json();
  assert.equal((await pair('redeem', {ticket})).status, 403);
  assert.equal((await read({cookie})).status, 401);
  assert.equal((await read({'X-Orbita-Browser': proof})).status, 401);
  assert.equal((await read({cookie, 'X-Orbita-Browser': proof}, alternate)).status, 401);
  assert.deepEqual(await (await read({cookie, 'X-Orbita-Browser': proof})).json(), {text: 'sample'});
  assert.equal((await pair('open', {})).status, 429);
});

test('a manual code is tied to its requesting browser and is consumed atomically', async (t) => {
  const {codes, pair} = await fixture(t);
  const id = randomBytes(32).toString('hex');
  assert.deepEqual(await (await pair('start', {id})).json(), {ok: true});
  await pair('start', {id});
  assert.equal(codes.length, 1);
  const {code} = codes[0];
  assert.equal((await pair('finish', {id: randomBytes(32).toString('hex'), code})).status, 403);
  const results = await Promise.all([pair('finish', {id, code}), pair('finish', {id, code})]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 403]);
});

test('tickets expire, and manual attempts have a global limit across repeated starts', async (t) => {
  const {opened, codes, pair} = await fixture(t);
  t.mock.timers.enable({apis: ['Date'], now: Date.now()});
  await pair('open', {});
  const ticket = new URLSearchParams(opened[0].hash.slice(1)).get('orbita-ticket');
  t.mock.timers.tick(60001);
  assert.equal((await pair('redeem', {ticket})).status, 403);
  const id = randomBytes(32).toString('hex');
  await pair('start', {id});
  const code = codes[0].code;
  const incorrect = code === '00000000' ? '00000001' : '00000000';
  for (let i = 0; i < 5; i++) assert.equal((await pair('finish', {id, code: incorrect})).status, 403);
  await pair('start', {id});
  assert.equal((await pair('finish', {id, code})).status, 403);
  assert.equal((await pair('start', {id: randomBytes(32).toString('hex')})).status, 429);
  t.mock.timers.tick(120001);
  assert.equal((await pair('finish', {id, code})).status, 403);
});
