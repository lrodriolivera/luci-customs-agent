/**
 * Respuestas del asistente que las pruebas por IA (26/Dic/2026) encontraron
 * equivocadas o sin cita. Se comprueba el dato que recibe el modelo, no lo que
 * contesta. Los articulos se leyeron en EUR-Lex, BOE y AEAT.
 */
const { NORMATIVA_VIGENTE, bloqueNormativaVigente } = require('../../../src/services/ayuda/normativaVigente');
const { GUIA_LUCI } = require('../../../src/services/ayuda/guiaLuci');

const entrada = (tema) => NORMATIVA_VIGENTE.find((n) => n.tema.includes(tema));

describe('normativa que recibe el asistente', () => {
  test.each([
    ['rectificación', ['artículo 173', 'artículo 174', '172 es la admisión']],
    ['OEA', ['deben seguir siéndolo']],
    ['EIDR', ['no se aplica al tránsito', '150.2']],
    ['Japón', ['12 meses', 'no hay EUR.1', 'antes, durante o después']],
    ['Operaciones mínimas', ['Artículo 34']],
    ['Elementos neutros', ['artículo 36', 'preferencial']],
    ['Exportación sin confirmación', ['90 días', 'artículo 335', '150 días', 'artículo 248.2']],
    ['valoración', ['74.1']],
    ['CITES', ['C400', 'Y900']],
    ['Destino final', ['N990', '1503', 'C601']],
    ['Mercosur', ['01/05/2026', 'no es un EUR.1', 'anexo 3-D']],
    ['los cuatro tipos', ['CHED-A', 'CHED-P)', 'CHED-PP', 'CHED-D', 'NO animal', 'C678']],
    ['sulfúrico', ['649/2012', 'categoría 3', '2019/1148']],
    ['UN3480', ['prohibidas como carga en aviones de pasajeros', '30 %']],
    ['suspensivo', ['Régimen 07', '45', 'F06', '5004', '5016']]
  ])('%s', (tema, datos) => {
    const { texto, fuente } = entrada(tema);
    datos.forEach((d) => expect(texto).toContain(d));
    expect(fuente).toBeTruthy();
    expect(bloqueNormativaVigente()).toContain(texto);
  });

  test('la guia nombra a Interior y a la AEAT entre los organismos, y los regimenes del H1', () => {
    expect(GUIA_LUCI).toMatch(/Organismos que contempla:.*Interior.*AEAT/);
    ['07.00', '44.00', '45.00'].forEach((r) => expect(GUIA_LUCI).toContain(r));
  });
});
