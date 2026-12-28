/**
 * Precio de entrada de frutas y hortalizas, para el asistente de respaldo
 * (H1-47): resumen de LUCI hecho con la misma tabla que usa la calculadora
 * (data/seasonalTariffs.js), asi que las dos dicen siempre lo mismo.
 */
const { SEASONAL_TARIFFS } = require('../../data/seasonalTariffs');

const NOMBRE = 'Precio de entrada de frutas y hortalizas, arancel aduanero común de 2026 y 2027 (resumen de LUCI, no texto oficial)';
const ENLACE = 'https://eur-lex.europa.eu/legal-content/ES/TXT/?uri=CELEX:32025R1926';

const REGLA = `Precio de entrada: qué derecho se paga si el valor por 100 kg queda por encima o por debajo
Resumen de LUCI, no es el texto del Reglamento.
- El precio de entrada del lote es su valor en aduana (artículo 181 del Reglamento (UE) 1308/2013), y se compara en EUR por 100 kg de peso neto.
- Si es igual o superior al precio de entrada de la temporada, se paga solo el derecho ad valorem (el porcentaje).
- Si es inferior, al derecho ad valorem se suma un derecho específico en EUR/100 kg, que crece por tramos cuanto más bajo es el precio. En el tramo más bajo se paga el máximo, llamado equivalente arancelario. En algunos productos (cerezas, manzanas, peras o uvas) el porcentaje también puede subir por debajo del precio de entrada. Los tramos intermedios están en el TARIC.
- La fecha de la declaración decide la temporada: el porcentaje y el precio de entrada cambian durante el año.
- Un acuerdo preferencial, como el de Marruecos, puede rebajar o quitar el porcentaje, y dentro de un contingente fijar un precio de entrada más bajo. No quita por sí solo el derecho específico: hay que comprobarlo en el TARIC para ese origen y esa fecha.
- La aduana puede comprobar el precio declarado con el valor de importación a tanto alzado que publica la Comisión (artículo 75 del Reglamento Delegado (UE) 2017/891).`;

const numero = (n) => String(n).replace('.', ',');
const lineaDe = ({ label, rate, entryPrice, belowEntryPrice }) => (entryPrice
  ? `- ${label}: ${numero(rate)} % si el precio es de ${numero(entryPrice)} EUR/100 kg o más; por debajo se suma un derecho específico, hasta ${belowEntryPrice} en el tramo más bajo.`
  : `- ${label}: ${numero(rate)} %, sin precio de entrada.`);

function tablasPorPartida() {
  const partidas = new Map();
  for (const [codigo, { description, seasons, hasEntryPrice, note }] of Object.entries(SEASONAL_TARIFFS)) {
    if (!hasEntryPrice) continue;
    const partida = codigo.slice(0, 4);
    const lineas = [...seasons.map(lineaDe), ...(note ? [note] : [])].join('\n');
    const productos = partidas.get(partida) || new Map();
    partidas.set(partida, productos.set(lineas, [...(productos.get(lineas) || []), `${description} (${codigo})`]));
  }
  return [...partidas].map(([partida, productos]) => {
    const nombres = [...new Set([...productos.values()].flat().map((n) => n.replace(/ \(.*/, '').toLowerCase()))];
    return {
      articulo: `partida ${partida}`,
      texto: [`Precio de entrada y derecho por temporada: ${nombres.join(', ')} (partida ${partida})`,
        ...[...productos].map(([lineas, quienes]) => `${quienes.join('; ')}:\n${lineas}`)].join('\n')
    };
  });
}

const preciosDeEntrada = () => ({ nombre: NOMBRE, enlace: ENLACE, articulos: [{ articulo: 'regla', texto: REGLA }, ...tablasPorPartida()] });

module.exports = { preciosDeEntrada };
