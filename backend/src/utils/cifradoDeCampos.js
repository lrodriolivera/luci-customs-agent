/**
 * Plugin de Mongoose: guarda cifrados (AES-256-GCM, utils/piiCrypto) los campos
 * de texto indicados y los entrega en claro a la aplicacion.
 *
 *   esquema.plugin(cifradoDeCampos, { campos: ['content'] });
 *   esquema.plugin(cifradoDeCampos, { lista: 'messages', campos: ['content'] });
 *
 * - Se cifra al guardar, despues de validar: los limites de longitud se aplican
 *   al texto en claro.
 * - Se descifra en `init` (antes de crear el documento, para no marcarlo como
 *   modificado) y en las lecturas con lean.
 * - Lo guardado sin cifrar se sigue leyendo; scripts/cifrarMensajes.js lo cifra.
 * - Los campos cifrados no se pueden buscar, y updateOne/insertMany no pasan por
 *   aqui: estos textos se escriben siempre con save() o create().
 */
const { encrypt, decrypt } = require('./piiCrypto');

const CONSULTAS = ['find', 'findOne', 'findOneAndUpdate', 'findOneAndDelete'];

function cifradoDeCampos(esquema, { campos, lista = null }) {
  const textosEnClaro = new WeakMap();
  const objetivos = (doc) => (lista ? (doc[lista] || []) : [doc]).filter(Boolean);

  const descifrar = (crudo) => {
    objetivos(crudo).forEach((objetivo) => campos.forEach((campo) => {
      if (typeof objetivo[campo] === 'string') objetivo[campo] = decrypt(objetivo[campo]);
    }));
  };

  const restaurar = (doc) => {
    (textosEnClaro.get(doc) || []).forEach(({ objetivo, campo, texto }) => { objetivo[campo] = texto; });
  };

  esquema.pre('init', descifrar);

  CONSULTAS.forEach((consulta) => esquema.post(consulta, (resultado) => {
    [].concat(resultado || []).forEach((doc) => { if (!doc.$__) descifrar(doc); });
  }));

  esquema.pre('save', function cifrar() {
    const cambios = objetivos(this).flatMap((objetivo) => campos
      .filter((campo) => typeof objetivo[campo] === 'string' && objetivo.isModified(campo))
      .map((campo) => ({ objetivo, campo, texto: objetivo[campo] })));
    textosEnClaro.set(this, cambios);
    cambios.forEach(({ objetivo, campo, texto }) => { objetivo[campo] = encrypt(texto); });
  });

  esquema.post('save', (doc) => {
    restaurar(doc);
    (textosEnClaro.get(doc) || []).forEach(({ objetivo, campo }) => objetivo.unmarkModified(campo));
    textosEnClaro.delete(doc);
  });

  // Si falla el guardado, quien llama recupera su texto y sigue como modificado.
  esquema.post('save', function alFallar(error, doc, next) {
    restaurar(this);
    textosEnClaro.delete(this);
    next(error);
  });
}

module.exports = { cifradoDeCampos };
