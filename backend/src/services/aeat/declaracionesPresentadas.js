/**
 * Declaraciones con MRN guardadas en la base de datos (expedientes, H7 y
 * transitos). El monitor solo enseñaba las que pasaban por /api/aeat-real, y
 * las presentadas desde el expediente o el H7 no salian nunca.
 */

const LIMITE = 100;
const LEVANTADO = ['levante', 'green_channel', 'completed'];
const ESTADO_H7 = { held: 'accepted', delivered: 'released', returned: 'released' };
const ESTADO_NCTS = {
  submitted: 'submitted', prelodged: 'submitted', cancelled: 'cancelled',
  released: 'released', in_transit: 'released', arrived: 'released', unloaded: 'released',
  goods_released: 'released', completed: 'released', written_off: 'released'
};

const estadoDeExpediente = (exp) => {
  if (exp.status === 'cancelled') return 'cancelled';
  if (LEVANTADO.includes(exp.status)) return 'released';
  return exp.declaration?.channel ? 'accepted' : 'submitted';
};

const deExpediente = (exp) => ({
  mrn: exp.declaration.mrn,
  declarationType: exp.declaration.type || 'H1',
  status: estadoDeExpediente(exp),
  channel: exp.declaration.channel || null,
  lastChecked: null,
  addedAt: exp.declaration.submittedAt || exp.createdAt
});

const deH7 = (h7) => ({
  mrn: h7.mrn,
  declarationType: 'H7',
  status: ESTADO_H7[h7.status] || h7.status,
  channel: h7.channel || null,
  lastChecked: null,
  addedAt: h7.submittedAt || h7.createdAt
});

const deTransito = (t) => ({
  mrn: t.mrn,
  declarationType: 'NCTS',
  status: ESTADO_NCTS[t.status] || 'accepted',
  channel: null,
  lastChecked: null,
  addedAt: t.createdAt
});

/** @param {object} filtro el del tenant del usuario ({} = super admin de plataforma) */
async function declaracionesPresentadas(filtro, mrn = null) {
  const { Expedition, H7Declaration, Transit } = require('../../models');
  const conMrn = mrn || { $nin: [null, ''] };
  const buscar = (Modelo, consulta, campos) => Modelo.find(consulta)
    .select(campos).sort({ createdAt: -1, _id: -1 }).limit(LIMITE).lean();

  const [expedientes, h7s, transitos] = await Promise.all([
    buscar(Expedition, { ...filtro, 'declaration.mrn': conMrn, deletedAt: null },
      'status createdAt declaration.mrn declaration.type declaration.channel declaration.submittedAt'),
    buscar(H7Declaration, { ...filtro, mrn: conMrn, deletedAt: null }, 'status mrn channel submittedAt createdAt'),
    buscar(Transit, { ...filtro, mrn: conMrn }, 'status mrn createdAt')
  ]);
  return [...expedientes.map(deExpediente), ...h7s.map(deH7), ...transitos.map(deTransito)]
    .sort((a, b) => new Date(b.addedAt || 0) - new Date(a.addedAt || 0))
    .slice(0, LIMITE);
}

/** Una entrada del seguimiento con los nombres que lee la pantalla. */
const delSeguimiento = (d) => ({
  ...d,
  declarationType: d.declarationType || d.type,
  status: d.status || String(d.currentStatus || 'pending').toLowerCase()
});

/** Seguimiento + presentadas, sin repetir MRN: el seguimiento manda (es mas reciente). */
async function unirConPresentadas(seguimiento, filtro) {
  const seguidas = (seguimiento?.declarations || []).map(delSeguimiento);
  const conocidos = new Set(seguidas.map((d) => d.mrn));
  const resto = (await declaracionesPresentadas(filtro)).filter((d) => !conocidos.has(d.mrn));
  const declarations = [...seguidas, ...resto];
  return { ...seguimiento, total: declarations.length, declarations };
}

module.exports = { declaracionesPresentadas, unirConPresentadas };
