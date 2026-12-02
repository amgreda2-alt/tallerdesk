import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import {
  InputError, advanceRepair, authenticate, createRepair, endSession, findRepair,
  listEvents, listRepairs, listTechnicians, newSession, openDatabase, sessionUser, statusLabels,
} from './database.js';
import { dashboardView, errorView, loginView, newRepairView, repairView } from './views.js';

const stylesheet = readFileSync(new URL('../public/styles.css', import.meta.url));
const maxFormBytes = 16_384;
const errors = {
  400: ['Solicitud incorrecta', 'El formulario no tiene un formato válido.'],
  403: ['Acceso denegado', 'Tu cuenta no tiene permiso para esta acción o la solicitud no procede de TallerDesk.'],
  404: ['Página no encontrada', 'La página no existe o no está disponible para tu cuenta.'],
  409: ['La reparación ha cambiado', 'Abre la ficha para consultar el estado actualizado.'],
  413: ['Formulario demasiado grande', 'Reduce el tamaño del texto y vuelve a enviarlo.'],
  415: ['Formato no admitido', 'Envía los datos desde un formulario de TallerDesk.'],
  500: ['Error del servidor', 'No se pudo completar la solicitud. Inténtalo de nuevo.'],
};

class RequestError extends Error {
  constructor(status) {
    super(errors[status][0]);
    this.status = status;
  }
}

function html(response, status, content) {
  response.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' }).end(content);
}

function errorPage(response, status, user, back) {
  html(response, status, errorView(user, ...errors[status], back));
}

function redirect(response, location, cookie) {
  if (cookie) response.setHeader('Set-Cookie', cookie);
  response.writeHead(303, { Location: location }).end();
}

function sessionCookie(value, maxAge, secure) {
  return `tallerdesk=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}

async function readForm(request) {
  const contentType = request.headers['content-type']?.split(';')[0];
  if (contentType !== 'application/x-www-form-urlencoded') throw new RequestError(415);
  const chunks = [];
  let length = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > maxFormBytes) {
      request.resume();
      throw new RequestError(413);
    }
    chunks.push(chunk);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}

export function createApp({ db, origin = process.env.APP_ORIGIN } = {}) {
  const database = db ?? openDatabase();
  const appOrigin = origin ? new URL(origin).origin : null;
  const secure = appOrigin?.startsWith('https:');
  const demo = Boolean(database.prepare("SELECT 1 FROM users WHERE email = 'recepcion@tallerdesk.test'").get());

  const server = createServer(async (request, response) => {
    response.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'same-origin');
    response.setHeader('Cache-Control', 'no-store');

    let user;
    try {
      if (!request.url?.startsWith('/') || request.url.startsWith('//')) throw new RequestError(400);
      const { pathname, searchParams } = new URL(request.url, 'http://localhost');
      const method = request.method;
      if (method === 'GET' && pathname === '/styles.css') {
        return response.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8' }).end(stylesheet);
      }

      const token = request.headers.cookie?.match(/(?:^|;\s*)tallerdesk=([a-f0-9]{64})(?:;|$)/)?.[1] ?? '';
      user = sessionUser(database, token);
      if (method === 'POST') {
        const port = server.address().port;
        const localOrigins = [`http://127.0.0.1:${port}`, `http://localhost:${port}`];
        const originAllowed = appOrigin ? request.headers.origin === appOrigin : localOrigins.includes(request.headers.origin);
        if (!originAllowed) return errorPage(response, 403, user);
      }

      if (method === 'GET' && pathname === '/login') {
        if (user) return redirect(response, '/');
        return html(response, 200, loginView(null, demo));
      }
      if (method === 'POST' && pathname === '/login') {
        const fields = await readForm(request);
        const account = authenticate(database, fields.get('email') ?? '', fields.get('password') ?? '');
        if (!account) return html(response, 401, loginView('El correo o la contraseña no coinciden.', demo));
        if (token) endSession(database, token);
        const newToken = newSession(database, account.id);
        return redirect(response, '/', sessionCookie(newToken, 28_800, secure));
      }
      if (method === 'POST' && pathname === '/logout') {
        if (token) endSession(database, token);
        return redirect(response, '/login', sessionCookie('', 0, secure));
      }
      if (!user) return redirect(response, '/login');

      if (method === 'GET' && pathname === '/') {
        const state = searchParams.get('estado');
        const filter = Object.hasOwn(statusLabels, state) ? state : 'all';
        return html(response, 200, dashboardView(user, listRepairs(database, user), filter));
      }
      if (pathname === '/reparaciones/nueva' && (method === 'GET' || method === 'POST')) {
        if (user.role !== 'reception') return errorPage(response, 403, user);
        const technicians = listTechnicians(database);
        if (method === 'GET') return html(response, 200, newRepairView(user, technicians));
        const fields = await readForm(request);
        try {
          const id = createRepair(database, user, fields);
          return redirect(response, `/reparaciones/${id}`);
        } catch (error) {
          if (!(error instanceof InputError)) throw error;
          return html(response, 422, newRepairView(user, technicians, fields, error.message));
        }
      }

      const detail = pathname.match(/^\/reparaciones\/(\d{1,15})$/);
      if (method === 'GET' && detail) {
        const repair = findRepair(database, user, Number(detail[1]));
        if (!repair) return errorPage(response, 404, user);
        return html(response, 200, repairView(user, repair, listEvents(database, repair.id)));
      }
      const update = pathname.match(/^\/reparaciones\/(\d{1,15})\/estado$/);
      if (method === 'POST' && update) {
        const fields = await readForm(request);
        const expectedStatus = fields.get('expected_status');
        if (!Object.hasOwn(statusLabels, expectedStatus)) throw new RequestError(400);
        const result = advanceRepair(database, user, Number(update[1]), expectedStatus);
        const back = `/reparaciones/${update[1]}`;
        return result === 303 ? redirect(response, back) : errorPage(response, result, user, result === 409 ? back : '/');
      }
      return errorPage(response, 404, user);
    } catch (error) {
      if (error instanceof RequestError) return errorPage(response, error.status, user);
      console.error(error);
      return errorPage(response, 500, user);
    }
  });
  if (!db) server.once('close', () => database.close());
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const host = process.env.HOST ?? '127.0.0.1';
  const port = Number(process.env.PORT ?? 3000);
  createApp().listen(port, host, () => console.log(`TallerDesk está en http://${host}:${port}`));
}
