#!/usr/bin/env node
/**
 * Rellena la empresa (tenantId) de los tránsitos, requerimientos, plazos e
 * inspecciones que se guardaron sin ella.
 *
 * Sin empresa no salen en los listados, y ensureSameTenant los deja abrir por
 * identificador a usuarios de cualquier empresa.
 *
 * - Por defecto SOLO SIMULA: cuenta lo que haría. Para escribir, --aplicar.
 * - La empresa sale del propietario o del expediente. Si ambos la tienen y no
 *   coinciden, no se toca: se informa como conflicto para decidirlo a mano.
 * - Se puede repetir: solo mira documentos sin empresa, y la escritura vuelve a
 *   exigir que siga vacía.
 *
 * Uso (desde backend/):
 *   node scripts/rellenarTenantId.js             # simula y cuenta
 *   node scripts/rellenarTenantId.js --aplicar   # escribe
 */
const mongoose = require('mongoose');
const { Transit, Requirement, Deadline, Inspection, Expedition } = require('../src/models');
const User = require('../src/models/User');

const SIN_EMPRESA = { $or: [{ tenantId: { $exists: false } }, { tenantId: null }] };

const leerRuta = (doc, ruta) => ruta.split('.').reduce((v, k) => (v == null ? v : v[k]), doc);

/** Lector de un documento por _id con memoria, para no repetir consultas. */
function lector(Modelo, campos) {
  const leidos = new Map();
  const projection = Object.fromEntries(campos.map((c) => [c, 1]));
  return async (id) => {
    const clave = String(id);
    if (!leidos.has(clave)) leidos.set(clave, await Modelo.collection.findOne({ _id: id }, { projection }));
    return leidos.get(clave);
  };
}

function crearFuentes() {
  const usuario = lector(User, ['tenantId']);
  const expediente = lector(Expedition, ['tenantId']);
  const requerimiento = lector(Requirement, ['tenantId', 'expeditionId']);
  return {
    usuario: async (id) => (await usuario(id))?.tenantId,
    expediente: async (id) => (await expediente(id))?.tenantId,
    // El requerimiento puede no tenerla todavía (en la simulación, nunca).
    requerimiento: async (id) => {
      const r = await requerimiento(id);
      return r?.tenantId || (r?.expeditionId ? (await expediente(r.expeditionId))?.tenantId : undefined);
    }
  };
}

const OBJETIVOS = [
  { nombre: 'Tránsitos', Modelo: Transit, origenes: [['owner', 'usuario'], ['expeditionId', 'expediente']] },
  { nombre: 'Requerimientos', Modelo: Requirement, origenes: [['expeditionId', 'expediente'], ['createdBy', 'usuario']] },
  {
    nombre: 'Plazos',
    Modelo: Deadline,
    origenes: [['references.expeditionId', 'expediente'], ['references.requirementId', 'requerimiento'], ['createdBy', 'usuario']]
  },
  { nombre: 'Inspecciones', Modelo: Inspection, origenes: [['expeditionId', 'expediente'], ['createdBy', 'usuario']] }
];

/** Empresa del documento, o el motivo por el que no se puede saber. */
async function resolver(doc, origenes, fuentes) {
  const candidatas = new Map();
  for (const [campo, fuente] of origenes) {
    const id = leerRuta(doc, campo);
    const tenantId = id ? await fuentes[fuente](id) : null;
    if (tenantId) candidatas.set(String(tenantId), tenantId);
  }
  if (candidatas.size === 1) return { tenantId: [...candidatas.values()][0] };
  return { motivo: candidatas.size ? 'conflicto: propietario y expediente de empresas distintas' : 'ni el propietario ni el expediente tienen empresa' };
}

async function procesar({ nombre, Modelo, origenes }, fuentes, { aplicar, logger }) {
  // Con el driver: estos documentos no pasarían el guard de listados por empresa.
  const projection = Object.fromEntries(origenes.map(([campo]) => [campo, 1]));
  const pendientes = await Modelo.collection.find(SIN_EMPRESA, { projection }).toArray();
  const informe = { sinEmpresa: pendientes.length, resolubles: 0, actualizados: 0, sinResolver: [] };

  for (const doc of pendientes) {
    const { tenantId, motivo } = await resolver(doc, origenes, fuentes);
    if (!tenantId) {
      informe.sinResolver.push({ id: doc._id, motivo });
      continue;
    }
    informe.resolubles += 1;
    if (!aplicar) continue;
    const r = await Modelo.collection.updateOne({ _id: doc._id, ...SIN_EMPRESA }, { $set: { tenantId } });
    informe.actualizados += r.modifiedCount;
  }

  logger.info(`${nombre}: ${informe.sinEmpresa} sin empresa | ${aplicar ? `${informe.actualizados} actualizados` : `se rellenarían ${informe.resolubles}`} | ${informe.sinResolver.length} sin resolver`);
  informe.sinResolver.forEach((x) => logger.warn(`  ${nombre} ${x.id}: ${x.motivo}`));
  return informe;
}

async function rellenarTenantId({ aplicar = false, logger = console } = {}) {
  const fuentes = crearFuentes();
  const informe = { simulacion: !aplicar };
  for (const objetivo of OBJETIVOS) {
    informe[objetivo.nombre] = await procesar(objetivo, fuentes, { aplicar, logger });
  }
  return informe;
}

async function main() {
  require('dotenv').config();
  const desconocidos = process.argv.slice(2).filter((a) => a !== '--aplicar');
  if (desconocidos.length) throw new Error(`Opción no reconocida: ${desconocidos.join(' ')}. La única es --aplicar`);
  const aplicar = process.argv.includes('--aplicar');
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) throw new Error('Falta MONGODB_URI en el entorno');

  // Sin crear índices ni colecciones: la simulación no debe tocar nada.
  await mongoose.connect(uri, { autoIndex: false, autoCreate: false });
  console.log(`Base de datos «${mongoose.connection.name}». ${aplicar ? 'SE VA A ESCRIBIR' : 'Simulación: no se escribe nada (--aplicar para escribir)'}`);
  try {
    await rellenarTenantId({ aplicar });
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  });
}

module.exports = { rellenarTenantId };
