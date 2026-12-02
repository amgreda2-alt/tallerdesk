import { availableAction, statusLabels } from './database.js';

const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const timestamp = new Intl.DateTimeFormat('es-ES', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Madrid' });
const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => entities[char]);
const roleName = (role) => role === 'reception' ? 'Recepción' : 'Técnico';
const reference = (id) => `TD-${String(id).padStart(4, '0')}`;
const badge = (status) => `<span class="badge ${status}">${statusLabels[status]}</span>`;

function layout(title, user, content) {
  const account = user ? `
    <div class="account">
      <div><strong>${escape(user.name)}</strong><small>${roleName(user.role)}</small></div>
      <form method="post" action="/logout"><button class="secondary" type="submit">Salir</button></form>
    </div>` : '';
  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#172623">
  <title>${escape(title)} · TallerDesk</title>
  <link rel="stylesheet" href="/styles.css">
</head>
<body>
  <a class="skip" href="#main">Ir al contenido</a>
  <header class="topbar"><div class="shell top-inner">
    <a class="brand" href="/" aria-label="TallerDesk, inicio"><span aria-hidden="true">TD</span>TallerDesk</a>
    ${account}
  </div></header>
  <main class="shell" id="main">${content}</main>
</body>
</html>`;
}

function alert(message) {
  return message ? `<p class="alert" role="alert">${escape(message)}</p>` : '';
}

export function loginView(message, demo) {
  return layout('Acceso', null, `
    <section class="panel login">
      <h1>Acceso al taller</h1>
      <p class="muted">Consulta tus reparaciones y registra su progreso.</p>
      ${alert(message)}
      <form method="post" action="/login" class="fields">
        <label>Correo electrónico<input name="email" type="email" autocomplete="username" maxlength="254" required></label>
        <label>Contraseña<input name="password" type="password" autocomplete="current-password" maxlength="256" required></label>
        <button type="submit">Entrar</button>
      </form>
      ${demo ? `<aside class="demo"><strong>Cuentas de demostración</strong>
        <p>Recepción: <code>recepcion@tallerdesk.test</code><br>
        Taller: <code>tecnico@tallerdesk.test</code><br>
        Contraseña: <code>DemoTaller24!</code></p></aside>` : ''}
    </section>`);
}

export function dashboardView(user, repairs, filter) {
  const selected = filter === 'all' ? repairs : repairs.filter(({ status }) => status === filter);
  const filters = [['all', 'Todas'], ...Object.entries(statusLabels)].map(([key, label]) => {
    const count = key === 'all' ? repairs.length : repairs.filter(({ status }) => status === key).length;
    return `<a href="/?estado=${key}" ${key === filter ? 'aria-current="page"' : ''}>
      ${label} <span>${count}</span></a>`;
  }).join('');
  const rows = selected.map((repair) => `<tr>
    <td><a class="repair-link" href="/reparaciones/${repair.id}">${escape(repair.device)}</a><small>${reference(repair.id)}</small></td>
    <td>${escape(repair.customer)}</td>
    <td>${escape(repair.technician)}</td>
    <td>${badge(repair.status)}</td>
  </tr>`).join('');
  return layout('Reparaciones', user, `
    <div class="page-heading">
      <div><p class="eyebrow">Mesa de trabajo</p><h1>${user.role === 'technician' ? 'Mis reparaciones' : 'Reparaciones'}</h1></div>
      ${user.role === 'reception' ? '<a class="button" href="/reparaciones/nueva">+ Nueva reparación</a>' : ''}
    </div>
    <nav class="filters" aria-label="Filtrar por estado">${filters}</nav>
    <section class="panel table-panel" aria-label="Listado de reparaciones">
      ${rows ? `<div class="table-scroll" tabindex="0" role="region" aria-label="Tabla de reparaciones">
        <table><thead><tr><th scope="col">Dispositivo</th><th scope="col">Cliente</th><th scope="col">Técnico</th>
        <th scope="col">Estado</th></tr></thead><tbody>${rows}</tbody></table>
      </div>` : '<p class="empty">No hay reparaciones en este estado.</p>'}
    </section>`);
}

export function newRepairView(user, technicians, fields = new URLSearchParams(), message) {
  const choices = technicians.map(({ id, name }) =>
    `<option value="${id}" ${String(id) === fields.get('technician_id') ? 'selected' : ''}>${escape(name)}</option>`).join('');
  return layout('Nueva reparación', user, `
    <a class="back" href="/">← Reparaciones</a>
    <div class="page-heading"><h1>Nueva reparación</h1></div>
    <section class="panel form-panel">
      ${alert(message)}
      <form class="fields" method="post" action="/reparaciones/nueva">
        <div class="field-pair">
          <label>Cliente<input name="customer" maxlength="80" required value="${escape(fields.get('customer'))}"></label>
          <label>Dispositivo<input name="device" maxlength="100" required value="${escape(fields.get('device'))}"></label>
        </div>
        <label>Avería<textarea name="issue" rows="5" maxlength="1000" required>${escape(fields.get('issue'))}</textarea></label>
        <label>Técnico asignado<select name="technician_id" required><option value="">Selecciona un técnico</option>${choices}</select></label>
        <div class="form-actions"><button type="submit">Registrar reparación</button><a href="/">Cancelar</a></div>
      </form>
    </section>`);
}

export function repairView(user, repair, events) {
  const action = availableAction(user, repair);
  const history = events.map((event) => `<li>
    <strong>${statusLabels[event.status]}</strong>
    <span>${escape(event.actor)} · <time datetime="${event.created_at}">${timestamp.format(new Date(event.created_at))}</time></span>
  </li>`).join('');
  return layout(repair.device, user, `
    <a class="back" href="/">← Reparaciones</a>
    <div class="page-heading">
      <div><p class="eyebrow">${reference(repair.id)}</p><h1>${escape(repair.device)}</h1></div>
      ${badge(repair.status)}
    </div>
    <div class="detail-grid">
      <section class="panel detail">
        <h2>Datos de la reparación</h2>
        <dl><div><dt>Cliente</dt><dd>${escape(repair.customer)}</dd></div>
        <div><dt>Técnico asignado</dt><dd>${escape(repair.technician)}</dd></div>
        <div><dt>Avería</dt><dd class="issue">${escape(repair.issue)}</dd></div></dl>
        ${action ? `<form method="post" action="/reparaciones/${repair.id}/estado">
          <input type="hidden" name="expected_status" value="${repair.status}">
          <button type="submit">${action.label}</button>
        </form>` : ''}
      </section>
      <section class="panel detail"><h2>Historial de estados</h2><ol class="timeline">${history}</ol></section>
    </div>`);
}

export function errorView(user, title, description, back = '/') {
  return layout(title, user, `
    <section class="panel login"><h1>${escape(title)}</h1>
      <p>${escape(description)}</p><a class="button" href="${escape(back)}">Volver</a>
    </section>`);
}
