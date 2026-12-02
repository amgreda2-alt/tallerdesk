import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
const sessionDuration = 8 * 60 * 60 * 1000;

export const statusLabels = {
  received: 'Recibido',
  in_progress: 'En reparación',
  ready: 'Listo',
  collected: 'Entregado',
};

const nextStatus = {
  received: { role: 'technician', status: 'in_progress', label: 'Iniciar reparación' },
  in_progress: { role: 'technician', status: 'ready', label: 'Marcar como listo' },
  ready: { role: 'reception', status: 'collected', label: 'Registrar entrega' },
};

const selectRepairs = `
  SELECT repairs.*, users.name AS technician
  FROM repairs JOIN users ON users.id = repairs.technician_id
`;

export class InputError extends Error {}

export function openDatabase(path = process.env.DATABASE_PATH ?? './data/tallerdesk.sqlite') {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  try {
    transaction(db, () => {
      if (db.prepare('PRAGMA user_version').get().user_version === 0) {
        db.exec(schema);
        db.exec('PRAGMA user_version = 1');
      }
    });
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export function transaction(db, callback) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = callback();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
}

const dummyHash = hashPassword('placeholder');

export function authenticate(db, email, password) {
  if (email.length > 254 || !password || password.length > 256) return null;
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email.trim().toLowerCase());
  const [salt, hash] = (user?.password_hash ?? dummyHash).split(':');
  const matches = timingSafeEqual(Buffer.from(hash, 'hex'), scryptSync(password, salt, 64));
  return matches && user ? user : null;
}

function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

export function newSession(db, userId) {
  const token = randomBytes(32).toString('hex');
  const now = Date.now();
  transaction(db, () => {
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now);
    db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(hashToken(token), userId, now + sessionDuration);
  });
  return token;
}

export function endSession(db, token) {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
}

export function sessionUser(db, token) {
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  return db.prepare(`
    SELECT users.id, users.name, users.role FROM sessions
    JOIN users ON users.id = sessions.user_id
    WHERE token_hash = ? AND expires_at > ?
  `).get(hashToken(token), Date.now());
}

export function listTechnicians(db) {
  return db.prepare("SELECT id, name FROM users WHERE role = 'technician' ORDER BY name").all();
}

export function listRepairs(db, user) {
  if (user.role === 'technician') {
    return db.prepare(`${selectRepairs} WHERE technician_id = ? ORDER BY repairs.id DESC`).all(user.id);
  }
  return db.prepare(`${selectRepairs} ORDER BY repairs.id DESC`).all();
}

export function findRepair(db, user, id) {
  const repair = db.prepare(`${selectRepairs} WHERE repairs.id = ?`).get(id);
  return repair && (user.role === 'reception' || repair.technician_id === user.id) ? repair : null;
}

export function listEvents(db, repairId) {
  return db.prepare(`
    SELECT repair_events.*, users.name AS actor FROM repair_events
    JOIN users ON users.id = repair_events.actor_id
    WHERE repair_id = ? ORDER BY repair_events.id DESC
  `).all(repairId);
}

function recordEvent(db, repairId, actorId, status) {
  db.prepare('INSERT INTO repair_events (repair_id, actor_id, status) VALUES (?, ?, ?)')
    .run(repairId, actorId, status);
}

export function createRepair(db, user, fields) {
  if (user.role !== 'reception') throw new InputError('Solo recepción puede registrar reparaciones.');
  const customer = (fields.get('customer') ?? '').trim();
  const device = (fields.get('device') ?? '').trim();
  const issue = (fields.get('issue') ?? '').trim();
  const technicianId = Number(fields.get('technician_id'));
  if (!customer || customer.length > 80 || !device || device.length > 100 || !issue || issue.length > 1000) {
    throw new InputError('Revisa el cliente, el dispositivo y la descripción de la avería.');
  }
  if (!Number.isSafeInteger(technicianId) || !listTechnicians(db).some(({ id }) => id === technicianId)) {
    throw new InputError('Selecciona un técnico válido.');
  }
  return transaction(db, () => {
    const { lastInsertRowid: id } = db.prepare(`
      INSERT INTO repairs (customer, device, issue, technician_id, status)
      VALUES (?, ?, ?, ?, 'received')
    `).run(customer, device, issue, technicianId);
    recordEvent(db, id, user.id, 'received');
    return id;
  });
}

export function availableAction(user, repair) {
  const action = nextStatus[repair.status];
  if (action?.role !== user.role) return null;
  if (user.role === 'technician' && user.id !== repair.technician_id) return null;
  return action;
}

export function advanceRepair(db, user, id, expectedStatus) {
  return transaction(db, () => {
    const repair = findRepair(db, user, id);
    if (!repair) return 404;
    if (repair.status !== expectedStatus) return 409;
    const action = availableAction(user, repair);
    if (!action) return 403;
    db.prepare('UPDATE repairs SET status = ? WHERE id = ?').run(action.status, id);
    recordEvent(db, id, user.id, action.status);
    return 303;
  });
}
