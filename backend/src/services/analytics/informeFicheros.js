/**
 * Ficheros reales (PDF y Excel) de los informes de analitica. Antes la descarga
 * entregaba un JSON con extension .pdf o .xlsx que ningun programa abria.
 */

const PDFDocument = require('pdfkit');
const { zipSync, strToU8 } = require('fflate');

const ETIQUETAS = {
  totalDeclarations: 'Total de declaraciones', declarationsByType: 'Declaraciones por tipo',
  averageProcessingTime: 'Tiempo medio de despacho (h)', activeExpeditions: 'Expedientes activos',
  totalValue: 'Valor de la mercancía declarada (EUR)', declarationsWithoutValue: 'Declaraciones sin valor (no sumadas)', complianceScore: 'Puntuación de cumplimiento', channelDistribution: 'Distribución por canal',
  declarationsPerDay: 'Declaraciones por día', errorRate: 'Tasa de error', onTimeRate: 'Dentro de plazo',
  rejectionRate: 'Tasa de rechazo (%)', inspectionRate: 'Tasa de inspección (%)',
  operations: 'Operaciones', financial: 'Financiero', compliance: 'Cumplimiento', value: 'Valor', duties: 'Derechos',
  critical: 'Críticas', warnings: 'Avisos', info: 'Informativas', estado: 'Estado', activos: 'Activos',
  porTipo: 'Por tipo', declaraciones: 'Declaraciones', derechosCalculados: 'Derechos calculados',
  totalCalculado: 'Total calculado', arancel: 'Arancel', cobrado: 'Cobrado', total: 'Total',
  green: 'Verde', yellow: 'Amarillo', orange: 'Naranja', red: 'Rojo',
  period: 'Período', highlights: 'Destacado', keyMetrics: 'Métricas clave', summary: 'Resumen',
  direction: 'Tendencia', percentage: 'Variación (%)', up: 'Al alza', down: 'A la baja', stable: 'Estable',
  executiveSummary: 'Resumen ejecutivo', keyInsights: 'Hallazgos', insights: 'Hallazgos', recommendations: 'Recomendaciones',
  risks: 'Riesgos', opportunities: 'Oportunidades', trends: 'Tendencias', nextSteps: 'Próximos pasos',
  title: 'Título', description: 'Descripción', priority: 'Prioridad', impact: 'Impacto',
  action: 'Acción', user: 'Usuario', date: 'Fecha', resource: 'Recurso', count: 'Número'
};

/** 'averageTime' o 'by_office' → 'Average time' / 'By office' si no hay etiqueta. */
const etiqueta = (clave) => ETIQUETAS[clave]
  || String(clave).replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());

const texto = (valor) => {
  if (valor === null || valor === undefined || valor === '') return 'Sin datos';
  if (valor instanceof Date) return valor.toLocaleString('es-ES', { timeZone: 'Europe/Madrid' });
  if (typeof valor === 'number') return valor.toLocaleString('es-ES');
  if (typeof valor === 'boolean') return valor ? 'Sí' : 'No';
  return ETIQUETAS[valor] || String(valor);
};

const esObjeto = (v) => v !== null && typeof v === 'object' && !(v instanceof Date);

const SANGRIA = 14;
const PROFUNDIDAD_MAXIMA = 6;

function escribir(doc, contenido, nivel = 0) {
  const x = doc.page.margins.left + nivel * SANGRIA;
  const linea = (t) => doc.font('Helvetica').fontSize(10).fillColor('#1e293b')
    // Las fuentes base del PDF solo cubren Latin-1: fuera emojis y similares
    .text(t.replace(/[^\u0020-\u00ff\u20ac\u2013\u2014\u2018-\u201d\u2022\n]/g, '').trim(), x);

  if (!esObjeto(contenido) || nivel >= PROFUNDIDAD_MAXIMA) {
    linea(esObjeto(contenido) ? JSON.stringify(contenido) : texto(contenido));
    return;
  }
  if (Array.isArray(contenido)) {
    if (contenido.length === 0) linea('Ninguna');
    contenido.forEach((item) => {
      if (esObjeto(item)) {
        escribir(doc, item, nivel + 1);
        doc.moveDown(0.4);
      } else linea(`• ${texto(item)}`);
    });
    return;
  }
  Object.entries(contenido).forEach(([clave, valor]) => {
    if (esObjeto(valor)) {
      linea(`${etiqueta(clave)}:`);
      escribir(doc, valor, nivel + 1);
    } else linea(`${etiqueta(clave)}: ${texto(valor)}`);
  });
}

/** @param {{metadata: object, pages: Array}} contenido @returns {Promise<Buffer>} */
function generarPdf({ metadata, pages }) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50, info: { Title: metadata.title, Author: metadata.author } });
    const trozos = [];
    doc.on('data', (t) => trozos.push(t));
    doc.on('end', () => resolve(Buffer.concat(trozos)));
    doc.on('error', reject);

    const titulos = { summary: 'Resumen', insights: 'Análisis de LUCI' };
    pages.forEach(({ type, name, content }) => {
      if (type === 'title') {
        doc.font('Helvetica-Bold').fontSize(20).fillColor('#0f172a').text(content.title);
        doc.font('Helvetica').fontSize(11).fillColor('#64748b')
          .text([content.subtitle, content.organization, `Generado: ${texto(content.date)}`].filter(Boolean).join('\n'));
        return;
      }
      doc.moveDown(1.2);
      doc.font('Helvetica-Bold').fontSize(14).fillColor('#0284c7').text(name || titulos[type] || type, doc.page.margins.left);
      doc.moveDown(0.3);
      escribir(doc, content);
    });
    doc.end();
  });
}

const escaparXml = (v) => String(v)
  // eslint-disable-next-line no-control-regex
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const celda = (valor) => {
  if (typeof valor === 'number' && Number.isFinite(valor)) return `<c><v>${valor}</v></c>`;
  const contenido = esObjeto(valor) ? JSON.stringify(valor) : (valor ?? '');
  return `<c t="inlineStr"><is><t xml:space="preserve">${escaparXml(contenido)}</t></is></c>`;
};

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'http://schemas.openxmlformats.org';

/** Nombres de hoja validos en Excel: sin []:*?/\ , 31 caracteres y sin repetir. */
const nombresDeHoja = (sheets) => sheets.reduce((nombres, { name }, i) => {
  const base = String(name).replace(/[[\]:*?/\\]/g, ' ').slice(0, 31) || `Hoja ${i + 1}`;
  const repetido = nombres.some((n) => n.toLowerCase() === base.toLowerCase());
  return [...nombres, repetido ? `${base.slice(0, 27)} (${i + 1})`.slice(0, 31) : base];
}, []);

/** @param {{sheets: Array<{name: string, data: Array<Array>}>}} libro @returns {Buffer} */
function generarXlsx({ sheets }) {
  const nombres = nombresDeHoja(sheets);
  const hojas = Object.fromEntries(sheets.map(({ data }, i) => [
    `xl/worksheets/sheet${i + 1}.xml`,
    `${XML}<worksheet xmlns="${NS}/spreadsheetml/2006/main"><sheetData>${
      (data || []).map((fila) => `<row>${(fila || []).map(celda).join('')}</row>`).join('')
    }</sheetData></worksheet>`
  ]));
  const ficheros = {
    '[Content_Types].xml': `${XML}<Types xmlns="${NS}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${
      sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')
    }</Types>`,
    '_rels/.rels': `${XML}<Relationships xmlns="${NS}/package/2006/relationships"><Relationship Id="rId1" Type="${NS}/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `${XML}<workbook xmlns="${NS}/spreadsheetml/2006/main" xmlns:r="${NS}/officeDocument/2006/relationships"><sheets>${
      nombres.map((n, i) => `<sheet name="${escaparXml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')
    }</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `${XML}<Relationships xmlns="${NS}/package/2006/relationships">${
      sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${NS}/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')
    }</Relationships>`,
    ...hojas
  };
  return Buffer.from(zipSync(Object.fromEntries(Object.entries(ficheros).map(([k, v]) => [k, strToU8(v)]))));
}

module.exports = { generarPdf, generarXlsx };
