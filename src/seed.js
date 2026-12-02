import { pathToFileURL } from 'node:url';
import { hashPassword, openDatabase, transaction } from './database.js';

export const demoPassword = 'DemoTaller24!';

export function seedDemo(db) {
  return transaction(db, () => {
    if (db.prepare("SELECT 1 FROM users WHERE email = 'recepcion@tallerdesk.test'").get()) return false;
    const add = db.prepare('INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)');
    add.run('Marina Vidal', 'recepcion@tallerdesk.test', hashPassword(demoPassword), 'reception');
    add.run('Dani Ruiz', 'tecnico@tallerdesk.test', hashPassword(demoPassword), 'technician');
    add.run('Lucía Mora', 'lucia@tallerdesk.test', hashPassword(demoPassword), 'technician');

    const insertRepair = db.prepare('INSERT INTO repairs (customer, device, issue, technician_id, status) VALUES (?, ?, ?, ?, ?)');
    const insertEvent = db.prepare('INSERT INTO repair_events (repair_id, actor_id, status) VALUES (?, ?, ?)');
    const reception = db.prepare("SELECT id FROM users WHERE email = 'recepcion@tallerdesk.test'").get().id;
    const dani = db.prepare("SELECT id FROM users WHERE email = 'tecnico@tallerdesk.test'").get().id;
    const lucia = db.prepare("SELECT id FROM users WHERE email = 'lucia@tallerdesk.test'").get().id;
    const examples = [
      ['Álex Romero', 'iPad Air', 'Sustituir el cristal de la pantalla.', lucia, ['received', 'in_progress', 'ready', 'collected']],
      ['Inés Gil', 'Lenovo ThinkPad', 'El ventilador hace ruido al arrancar.', dani, ['received', 'in_progress', 'ready']],
      ['Mario Cano', 'Nintendo Switch', 'El puerto de carga pierde la conexión.', lucia, ['received', 'in_progress']],
      ['Nora Sáez', 'Samsung Galaxy A54', 'El micrófono falla durante las llamadas.', dani, ['received']],
    ];
    for (const [customer, device, issue, technician, history] of examples) {
      const { lastInsertRowid: id } = insertRepair.run(customer, device, issue, technician, history.at(-1));
      for (const status of history) {
        const actor = status === 'received' || status === 'collected' ? reception : technician;
        insertEvent.run(id, actor, status);
      }
    }
    return true;
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const db = openDatabase();
  try {
    console.log(seedDemo(db) ? 'Datos de demostración añadidos.' : 'La base de datos ya contiene la demostración.');
  } finally {
    db.close();
  }
}
