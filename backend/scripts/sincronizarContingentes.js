#!/usr/bin/env node
/**
 * Sincroniza el catalogo de contingentes arancelarios desde el sistema QUOTA de
 * la Comision Europea a la coleccion `TariffQuota`.
 *
 * POR QUE
 * -------
 * `quotaService.js` llevaba 11 contingentes escritos a mano. De esos 11 numeros
 * de orden, 10 NO EXISTEN en la base oficial en ningun ano, y el unico que
 * existe (090101) describe otro producto y otra unidad. La fuente publica ~1.960
 * filas para 2026 (un contingente ocupa una fila por periodo de validez).
 *
 * USO
 * ---
 *   node scripts/sincronizarContingentes.js --ano 2026            # nuevos y con cambios
 *   node scripts/sincronizarContingentes.js --ano 2026 --completo # detalle de todos
 *   node scripts/sincronizarContingentes.js --ano 2026 --limite 50
 *   node scripts/sincronizarContingentes.js --orden 090006,090101
 *   node scripts/sincronizarContingentes.js --ano 2026 --seco     # sin escribir
 *
 * AVISOS
 * ------
 *  - `taricSyncWorker` hace lo mismo a diario en produccion; esto es para lanzarlo
 *    a mano.
 *  - Son dos peticiones por contingente (listado + detalle), mas ~98 paginas de
 *    listado: con --completo es una tirada de horas. Hay pausa entre peticiones para no
 *    castigar la fuente y se puede cortar con `--limite`.
 *  - Los contingentes que fallan se reintentan y, si siguen fallando, se anotan
 *    y NO se escriben a medias: un contingente con volumen y sin saldo se leeria
 *    como saldo cero.
 *  - El homelab no tiene salida directa a internet en los contenedores: este
 *    script se ejecuta donde haya salida (ver DEPLOY.md) o con la VPN levantada.
 */
const mongoose = require('mongoose');
require('dotenv').config();

const { sincronizarContingentes } = require('../src/services/quotaSincronizacion');

function argumentos() {
  const a = process.argv.slice(2);
  const valor = (nombre) => {
    const i = a.indexOf(nombre);
    return i >= 0 ? a[i + 1] : null;
  };
  return {
    ano: parseInt(valor('--ano'), 10) || new Date().getFullYear(),
    limite: parseInt(valor('--limite'), 10) || 0,
    ordenes: (valor('--orden') || '').split(',').filter(Boolean),
    completo: a.includes('--completo'),
    seco: a.includes('--seco')
  };
}

function alAvanzar({ hechos, total, escritos, inexistentes, fallidos }) {
  if (hechos % 25 !== 0 && hechos !== total) return;
  console.log(`  ${hechos}/${total} — ${escritos.length} ok, ` +
    `${inexistentes.length} inexistentes, ${fallidos.length} fallidos`);
}

async function main() {
  const opciones = argumentos();

  await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/luci');
  console.log(`Sincronizando contingentes de ${opciones.ano}${opciones.seco ? ' (SIMULACION, no escribe)' : ''}`);

  const { sinCambios, escritos, inexistentes, fallidos, cortado, pendientes } = await sincronizarContingentes({ ...opciones, alAvanzar });

  console.log('\nResumen');
  console.log(`  sin cambios   : ${sinCambios}`);
  console.log(`  sincronizados : ${escritos.length}`);
  console.log(`  inexistentes  : ${inexistentes.length}${inexistentes.length ? ` (${inexistentes.slice(0, 10).join(', ')}...)` : ''}`);
  console.log(`  fallidos      : ${fallidos.length}`);
  if (cortado) console.log(`  CORTADA (${cortado}): quedan ${pendientes} sin pedir`);
  // Los fallidos se listan siempre: un contingente que no se pudo traer no debe
  // quedarse en silencio con el dato viejo en la base.
  fallidos.forEach((f) => console.log(`    ${f.orden}: ${f.error}`));

  await mongoose.disconnect();
  process.exit(fallidos.length || cortado ? 1 : 0);
}

main().catch(async (err) => {
  console.error('Error:', err.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
