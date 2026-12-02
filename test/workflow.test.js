import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { openDatabase } from '../src/database.js';
import { demoPassword, seedDemo } from '../src/seed.js';
import { createApp } from '../src/server.js';

async function setup(t) {
  const db = openDatabase(':memory:');
  seedDemo(db);
  const server = createApp({ db, origin: '' }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  });
  const origin = `http://127.0.0.1:${server.address().port}`;

  function get(path, cookie = '') {
    return fetch(origin + path, { redirect: 'manual', headers: { cookie } });
  }

  function post(path, fields, cookie = '', requestOrigin = origin) {
    return fetch(origin + path, {
      method: 'POST',
      redirect: 'manual',
      headers: { origin: requestOrigin, cookie },
      body: new URLSearchParams(fields),
    });
  }

  async function login(email) {
    const response = await post('/login', { email, password: demoPassword });
    assert.equal(response.status, 303);
    assert.match(response.headers.get('set-cookie'), /HttpOnly; SameSite=Lax/);
    return response.headers.get('set-cookie').split(';')[0];
  }

  return { db, get, login, post };
}

test('recepción y taller completan una reparación con historial', async (t) => {
  const { get, login, post } = await setup(t);
  const reception = await login('recepcion@tallerdesk.test');
  const technician = await login('tecnico@tallerdesk.test');
  const created = await post('/reparaciones/nueva', {
    customer: 'Eva Pérez', device: 'Monitor Dell', issue: 'Parpadea al encender.', technician_id: '2',
  }, reception);
  assert.equal(created.status, 303);
  const detail = created.headers.get('location');
  const update = detail + '/estado';
  assert.match(await (await get(detail, technician)).text(), /Iniciar reparación/);
  assert.equal((await post(update, { expected_status: 'received' }, reception)).status, 403);
  assert.equal((await post(update, { expected_status: 'received' }, technician)).status, 303);
  assert.equal((await post(update, { expected_status: 'in_progress' }, technician)).status, 303);
  assert.equal((await post(update, { expected_status: 'ready' }, technician)).status, 403);
  assert.equal((await post(update, { expected_status: 'ready' }, reception)).status, 303);
  const page = await (await get(detail, reception)).text();
  assert.match(page, /Historial de estados/);
  assert.match(page, /<strong>Entregado<\/strong>[\s\S]*<strong>Listo<\/strong>[\s\S]*<strong>En reparación<\/strong>[\s\S]*<strong>Recibido<\/strong>/);
  assert.doesNotMatch(page, /Registrar entrega/);
  const filtered = await (await get('/?estado=received', reception)).text();
  assert.doesNotMatch(filtered, /Monitor Dell/);
});

test('un técnico solo ve y modifica sus reparaciones', async (t) => {
  const { get, login, post } = await setup(t);
  const technician = await login('tecnico@tallerdesk.test');
  const dashboard = await (await get('/', technician)).text();
  assert.match(dashboard, /Samsung Galaxy A54/);
  assert.doesNotMatch(dashboard, /Nintendo Switch|Nueva reparación/);
  assert.equal((await get('/reparaciones/3', technician)).status, 404);
  assert.equal((await post('/reparaciones/3/estado', { expected_status: 'in_progress' }, technician)).status, 404);
  assert.equal((await post('/reparaciones/nueva', {}, technician)).status, 403);
});

test('dos formularios del mismo estado solo producen un cambio', async (t) => {
  const { db, login, post } = await setup(t);
  const technician = await login('tecnico@tallerdesk.test');
  const update = () => post('/reparaciones/4/estado', { expected_status: 'received' }, technician);
  const responses = await Promise.all([update(), update()]);
  assert.deepEqual(responses.map(({ status }) => status).sort(), [303, 409]);
  assert.deepEqual(db.prepare('SELECT status FROM repair_events WHERE repair_id = 4 ORDER BY id')
    .all().map(({ status }) => status), ['received', 'in_progress']);
});

test('la sesión bloquea peticiones externas y se invalida al salir', async (t) => {
  const { get, login, post } = await setup(t);
  const anonymous = await get('/');
  assert.equal(anonymous.headers.get('location'), '/login');
  assert.equal((await post('/login', { email: 'recepcion@tallerdesk.test', password: 'incorrecta' })).status, 401);
  const cookie = await login('recepcion@tallerdesk.test');
  assert.equal((await post('/logout', {}, cookie, 'https://otro.example')).status, 403);
  assert.equal((await get('/', cookie)).status, 200);
  assert.equal((await post('/logout', {}, cookie)).status, 303);
  assert.equal((await get('/', cookie)).headers.get('location'), '/login');
});

test('el formulario rechaza un técnico inválido y conserva los datos escritos', async (t) => {
  const { login, post } = await setup(t);
  const cookie = await login('recepcion@tallerdesk.test');
  const response = await post('/reparaciones/nueva', {
    customer: 'Eva Pérez', device: 'Monitor Dell', issue: 'Parpadea.', technician_id: '999',
  }, cookie);
  assert.equal(response.status, 422);
  const page = await response.text();
  assert.match(page, /Selecciona un técnico válido/);
  assert.match(page, /value="Monitor Dell"/);
});

test('SQLite conserva la demostración entre reinicios y no duplica el seed', () => {
  const directory = mkdtempSync(join(tmpdir(), 'tallerdesk-'));
  const path = join(directory, 'demo.sqlite');
  try {
    let db = openDatabase(path);
    try {
      assert.equal(seedDemo(db), true);
    } finally {
      db.close();
    }
    db = openDatabase(path);
    try {
      assert.equal(seedDemo(db), false);
      assert.equal(db.prepare('SELECT count(*) AS total FROM repairs').get().total, 4);
    } finally {
      db.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
