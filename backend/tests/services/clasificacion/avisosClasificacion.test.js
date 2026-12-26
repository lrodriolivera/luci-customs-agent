/** Textos reales de la segunda pasada de pruebas (26/Dic/2026), abreviados. */
const { limpiarAvisos, limpiarRazonamiento } = require('../../../src/services/clasificacion/avisosClasificacion');

describe('avisos de la clasificacion para la agente', () => {
  test.each([
    'Ninguno de los códigos de la lista de candidatos corresponde al producto.',
    'Ninguno de los códigos de la lista orientativa encaja con el producto completo.',
    'El código 7116208000 no figura en la lista de candidatos facilitada. Conviene verificarla en la consulta TARIC antes de declarar.',
    'Los códigos propuestos 8528529100 y 8471300000 no proceden de la lista facilitada. No puedo garantizar los dígitos 9-10.',
    'El candidato 8301401100 (cerraduras de cilindro) no es aplicable.',
    'El código 8443310000 de la lista no procede. Las impresoras 3D van en la 8485.',
    'Los códigos propuestos no proceden del catálogo facilitado.'
  ])('quita el aviso que solo comenta la lista interna: %s', (aviso) => {
    expect(limpiarAvisos([aviso])).toEqual([]);
  });

  test('si la lista se cita de pasada conserva el resto del aviso', () => {
    expect(limpiarAvisos(['Son larvas de insecto, no huevos de ave. Por eso quedan descartados todos los códigos 0408 de la lista de candidatos.']))
      .toEqual(['Son larvas de insecto, no huevos de ave.']);
  });

  test.each([
    'Requieren que el país tercero figure en la lista correspondiente (Reglamento (UE) 2021/405).',
    'Uso predominante, con catálogo o ficha técnica con fotografías.',
    'La sustancia está en la lista de sustancias candidatas SVHC de REACH: informe al cliente.',
    'El ftalato figura en la lista de candidatas de REACH (SVHC).',
    'El producto figura en la lista de doble uso (Reglamento (UE) 2021/821): requiere autorización de exportación.',
    'Si la especie está en la lista CITES necesita permiso.',
    'Los productores que no aparecen en la lista del reglamento pagan el derecho residual.',
    'El CBD figura en el Catálogo de Nuevos Alimentos como nuevo alimento.',
    'Clasificación 9405.41 frente a 3926.40: pida una IAV.'
  ])('no toca avisos que hablan de otras listas o catalogos: %s', (aviso) => {
    expect(limpiarAvisos([aviso])).toEqual([aviso]);
  });

  test('el razonamiento pierde solo la frase de la lista', () => {
    expect(limpiarRazonamiento('Capítulo 85. Partida 8517. ATENCIÓN: este código no figura en la lista de candidatos; debe confirmarse.'))
      .toBe('Capítulo 85. Partida 8517.');
    expect(limpiarRazonamiento(undefined)).toBeUndefined();
  });

  test('no pide certificado fitosanitario para la piña, exenta al importar', () => {
    const avisos = ['Requiere certificado fitosanitario. Compruebe la calibración.', 'Producto fresco: certificado fitosanitario del país de origen.'];
    expect(limpiarAvisos(avisos, { codigo: '0804300090' })).toEqual(['Compruebe la calibración.']);
  });

  test('lo conserva para un fruto no exento y en una exportacion, donde manda el pais de destino', () => {
    const avisos = ['Requiere certificado fitosanitario.'];
    expect(limpiarAvisos(avisos, { codigo: '0805102200' })).toEqual(avisos);
    expect(limpiarAvisos(avisos, { codigo: '0804300090', exportacion: true })).toEqual(avisos);
  });
});
