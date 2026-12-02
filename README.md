# TallerDesk

TallerDesk es una aplicación web en español para un taller de reparación de dispositivos. Recepción registra qué ha dejado el cliente, se lo asigna a un técnico y comprueba cuándo puede entregarlo. El técnico abre su lista de trabajos y actualiza cada reparación a medida que avanza.

## Probarlo en local

Abre una terminal en la raíz del proyecto. Necesitas Node.js 24 LTS con npm. El proyecto usa módulos de Node y SQLite integrado, así que puedes arrancar sin instalar paquetes ni configurar un servidor de bases de datos.

```bash
npm run demo:seed
npm start
```

Abre [http://127.0.0.1:3000](http://127.0.0.1:3000). Se crea una base de datos en `data/tallerdesk.sqlite`. Puedes repetir la carga de datos sin duplicar las reparaciones.

| Rol | Correo | Contraseña de ejemplo |
|---|---|---|
| Recepción | `recepcion@tallerdesk.test` | `DemoTaller24!` |
| Técnico, Dani | `tecnico@tallerdesk.test` | `DemoTaller24!` |
| Técnica, Lucía | `lucia@tallerdesk.test` | `DemoTaller24!` |

Las cuentas y los clientes son ficticios. La demostración está pensada para ejecutarse en local.

## Una reparación de principio a fin

1. Entra como recepción, registra un dispositivo y asígnaselo a Dani.
2. Sal de la sesión, entra como Dani y abre la ficha en **Mis reparaciones**. Marca **Iniciar reparación** y después **Marcar como listo**.
3. Vuelve a recepción y pulsa **Registrar entrega**. La ficha conserva quién hizo cada cambio y cuándo.

Si entras como Lucía, verás solo sus trabajos. En el listado puedes filtrar por estado con cualquiera de las cuentas.

## Cómo está hecho

- `src/server.js` recibe los formularios, gestiona la sesión y decide qué vista servir.
- `src/database.js` reúne las consultas, los permisos sobre cada reparación y las transiciones de estado. `src/schema.sql` define las tablas y sus relaciones.
- `src/views.js` genera HTML en el servidor. `public/styles.css` adapta el listado y los formularios a pantallas pequeñas.
- `src/seed.js` prepara las cuentas y reparaciones de ejemplo. `test/workflow.test.js` prueba la aplicación a través de HTTP.

El estado actual y el historial se guardan en la misma transacción de SQLite. Así, si alguien pulsa un botón desde una ficha que se quedó abierta, el servidor comprueba si el estado sigue siendo el que vio y le indica cuándo debe volver a abrirla. Esto también evita registrar dos veces el mismo cambio si se envían dos formularios a la vez.

## Pruebas

```bash
npm test
```

Las pruebas cubren el flujo desde recepción hasta la entrega, la visibilidad de los trabajos asignados, los envíos simultáneos, el inicio y cierre de sesión, la validación del formulario y la persistencia en SQLite. El workflow de GitHub Actions las ejecuta en cada push y pull request.

## Configuración y alcance

Para cambiar el puerto o la ruta de SQLite, copia `.env.example` a `.env` y ajusta también `APP_ORIGIN` al puerto que uses. En ese caso, arranca con `node --env-file=.env src/server.js`. Si quieres cargar los datos de ejemplo en la ruta personalizada, ejecuta primero `node --env-file=.env src/seed.js`.

El proyecto cubre el seguimiento interno. El aviso al cliente se sigue haciendo por teléfono y las cuentas de prueba se cargan desde el script de demostración.
