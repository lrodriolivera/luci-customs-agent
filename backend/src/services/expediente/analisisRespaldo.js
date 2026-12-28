/**
 * Analisis de IA del expediente con el modelo de respaldo (Qwen 4 en local).
 * De memoria inventa normas y no tiene datos para predecir el canal: ninguna
 * de las dos cosas se le pide ni se enseña.
 */
const { preguntar } = require('../modeloLocal');

const MODELO = 'Qwen 4 (respaldo)';
const OPCIONES = { razonamiento: 1500, maxTokens: 6000, json: true };
const REGLAS = `Eres revisor de expedientes aduaneros en España. Respondes en español y solo con el JSON pedido.
- Usa solo los datos del expediente. Un dato que ya consta no falta: compruebalo antes de decirlo.
- No cites normas, articulos ni plazos.
- En una exportacion no se piden datos de la aduana de entrada del pais de destino ni documentos de importacion.
- Los documentos ya subidos no faltan. Los certificados que dependan del producto o del destino son recomendados, no obligatorios.
- Un dato opcional sin rellenar no es un problema grave: como mucho, INFO.
- No hables del IVA ni de garantias o avales: no son documentos, los calcula LUCI y aqui no tienes el dato.
- La declaracion de exportacion o importacion la genera LUCI: no la pidas como documento.
- Señala solo problemas reales, de mas a menos grave. Si no hay, deja las listas vacias.`;

/** @returns {Promise<{ content: string, tokensUsed: number }>} con la forma de callClaude */
async function analizarConRespaldo(modelo, prompt) {
  return { content: await preguntar(modelo, REGLAS, prompt, OPCIONES), tokensUsed: 0 };
}

// Sin el tipo delante, decia que «la importacion desde China esta exenta de IVA» (H1-57).
const sinFrasesDeIva = (t) => t.split(/(?<=[.;])\s+(?=[A-ZÁÉÍÓÚÑ¿(])/).filter((frase) => !/\bIVA\b/.test(frase)).join(' ');

const NIVELES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
const texto = (valor) => (['string', 'number'].includes(typeof valor) ? String(valor).trim() : '');

/** Lista de objetos con el campo `clave` escrito. Lanza si la forma no es la pedida. */
function elementos(valor, clave, normalizar) {
  if (!Array.isArray(valor)) throw new Error(`el modelo de respaldo no devolvio la lista de ${clave}`);
  return valor.map((bruto) => {
    const elemento = normalizar(typeof bruto === 'string' ? { [clave]: bruto } : bruto || {});
    if (!elemento[clave]) throw new Error(`el modelo de respaldo devolvio un elemento sin ${clave}`);
    return elemento;
  });
}

const documentos = (valor, subidos) => elementos(valor, 'name', (d) => ({
  documentType: texto(d.documentType),
  name: texto(d.name) || texto(d.documentType),
  reason: texto(d.reason),
  benefit: texto(d.benefit) || texto(d.reason),
  priority: texto(d.priority)
})).filter((d) => !subidos.has(d.documentType));

const DEPURAR = {
  suggestMissingDocuments: (r, expedition) => {
    const subidos = new Set((expedition.documents || []).map((d) => d.type));
    return {
      missingRequired: documentos(r.missingRequired, subidos),
      recommended: documentos(r.recommended || [], subidos)
    };
  },

  analyzeExpeditionRisk: (r) => {
    const overallRiskLevel = texto(r.overallRiskLevel).toUpperCase();
    if (!NIVELES.includes(overallRiskLevel)) throw new Error('el modelo de respaldo no devolvio un nivel de riesgo valido');
    const puntos = r.overallRiskScore;
    return {
      overallRiskLevel,
      overallRiskScore: typeof puntos === 'number' && puntos >= 0 && puntos <= 100 ? puntos : null,
      criticalIssues: elementos(r.criticalIssues || [], 'description', (p) => ({
        type: texto(p.type),
        description: texto(p.description),
        recommendation: texto(p.recommendation),
        priority: texto(p.priority).toUpperCase()
      })),
      recommendations: (Array.isArray(r.recommendations) ? r.recommendations : [])
        .map((x) => texto(x) || texto(x?.recommendation) || texto(x?.description)).filter(Boolean)
    };
  },

  detectInconsistencies: (r) => {
    const inconsistencies = elementos(r.inconsistencies, 'description', (i) => ({
      type: texto(i.type),
      severity: texto(i.severity).toUpperCase(),
      description: texto(i.description) || texto(i.message),
      recommendation: texto(i.recommendation) || texto(i.suggestion)
    }));
    return {
      inconsistencies,
      hasInconsistencies: inconsistencies.length > 0,
      totalIssues: inconsistencies.length,
      criticalIssues: inconsistencies.filter((i) => i.severity === 'CRITICAL').length
    };
  }
};

/**
 * Deja solo los campos conocidos y comprobados. Una respuesta con otra forma
 * lanza: nunca puede acabar en pantalla como «sin problemas» o «riesgo bajo».
 */
function depurarAnalisis(metodo, analisis, expedition) {
  if (!analisis || analisis.analysisFailed) throw new Error('el modelo de respaldo no devolvio un analisis legible');
  return {
    ...DEPURAR[metodo](analisis, expedition),
    summary: metodo === 'suggestMissingDocuments' ? sinFrasesDeIva(texto(analisis.summary)) : texto(analisis.summary),
    model: MODELO,
    respaldoLocal: true
  };
}

module.exports = { analizarConRespaldo, depurarAnalisis };
