/**
 * Cifra el texto de los mensajes guardados antes de que existiera
 * utils/cifradoDeCampos. Se puede repetir: lo ya cifrado no se toca.
 *
 * Simulacro: node src/scripts/cifrarMensajes.js
 * Aplicar:   node src/scripts/cifrarMensajes.js --apply
 */
require('dotenv').config();
const mongoose = require('mongoose');
const { encrypt, isEncrypted, enabled } = require('../utils/piiCrypto');

const pendiente = (texto) => typeof texto === 'string' && texto !== '' && !isEncrypted(texto);

async function cifrarChat(col, aplicar) {
  let total = 0;
  for await (const doc of col.find({}, { projection: { content: 1 } })) {
    if (!pendiente(doc.content)) continue;
    total++;
    // El filtro incluye el texto leido: si alguien lo cambio entre medias, no se pisa.
    if (aplicar) await col.updateOne({ _id: doc._id, content: doc.content }, { $set: { content: encrypt(doc.content) } });
  }
  return total;
}

async function cifrarComunicaciones(col, aplicar) {
  let total = 0;
  for await (const doc of col.find({}, { projection: { messages: 1 } })) {
    for (const [i, m] of (doc.messages || []).entries()) {
      if (!pendiente(m.content)) continue;
      total++;
      const ruta = `messages.${i}.content`;
      if (aplicar) await col.updateOne({ _id: doc._id, [ruta]: m.content }, { $set: { [ruta]: encrypt(m.content) } });
    }
  }
  return total;
}

/** Devuelve cuantos mensajes habia sin cifrar en cada coleccion. */
async function cifrarMensajes(db, { aplicar = false } = {}) {
  if (!enabled()) throw new Error('Falta PII_ENCRYPTION_KEY (minimo 32 caracteres)');
  return {
    chatmessages: await cifrarChat(db.collection('chatmessages'), aplicar),
    inspectorcommunications: await cifrarComunicaciones(db.collection('inspectorcommunications'), aplicar)
  };
}

async function principal() {
  const aplicar = process.argv.includes('--apply');
  await mongoose.connect(process.env.MONGODB_URI);
  const totales = await cifrarMensajes(mongoose.connection.db, { aplicar });
  process.stdout.write(`${aplicar ? 'Cifrados' : 'Sin cifrar (simulacro)'}: ${JSON.stringify(totales)}\n`);
  await mongoose.connection.close();
}

if (require.main === module) {
  principal().catch((err) => { process.stderr.write(`${err.message}\n`); process.exit(1); });
}

module.exports = { cifrarMensajes };
