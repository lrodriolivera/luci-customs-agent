/**
 * Nombre comercial -> partidas del arancel.
 *
 * El arancel no dice «zapato», «bolso» ni «ordenador»: la busqueda por texto de «zapatos de
 * cuero» solo reconocia «cuero» y enseñaba pieles curtidas antes que calzado. Orienta la
 * busqueda, no clasifica: el codigo lo decide quien declara.
 *
 * Solo cuentan las palabras con las que EMPIEZA la descripcion, que es donde va el producto
 * («suela de zapato» no es un zapato). Las palabras con varios significados corrientes
 * («bomba», «plancha», «crema») se dejan fuera a proposito.
 */
// Los nombres de dos palabras van unidos con «_».
const VOCABULARIO = [
  // Calzado, bolsos y prendas
  ['zapato zapatilla bota botin sandalia mocasin calzado zueco deportiva', '6401 6402 6403 6404 6405'],
  ['bolso mochila maleta maletin cartera monedero billetera', '4202'],
  ['camiseta', '6109'], ['camisa', '6105 6205'], ['blusa', '6106 6206'],
  ['pantalon vaquero chaqueta', '6103 6104 6203 6204'], ['falda vestido', '6104 6204'],
  ['abrigo anorak', '6101 6102 6201 6202'], ['jersey sudadera', '6110'], ['calcetin', '6115'],
  ['guante', '6116 6216 4203 4015 3926'], ['bufanda', '6117 6214'], ['sombrero gorra', '6504 6505'],
  ['cinturon', '4203'], ['corbata', '6117 6215'], ['sujetador', '6212'], ['calzoncillo', '6107 6207'],
  ['pijama', '6107 6108 6207 6208'], ['bañador', '6112 6211'],
  // Hogar
  ['sabana toalla mantel', '6302'], ['manta', '6301'], ['cortina', '6303'], ['alfombra', '5701 5702 5703 5704 5705'],
  ['mesa armario estanteria mueble escritorio', '9403'], ['silla sillon sofa taburete butaca', '9401'],
  ['colchon almohada edredon', '9404'], ['lampara', '9405'], ['bombilla', '8539'], ['paraguas', '6601'],
  ['plato vajilla', '6911 6912'], ['cuchillo', '8211'], ['cubierto cuchara tenedor', '8215'], ['tijera', '8213'],
  // Electronica y electrodomesticos
  ['ordenador portatil tableta teclado', '8471'], ['impresora', '8443'],
  ['telefono movil smartphone router', '8517'], ['televisor television monitor', '8528'],
  ['auricular altavoz microfono', '8518'], ['bateria acumulador', '8507'], ['cargador', '8504'], ['cable', '8544'],
  ['frigorifico nevera congelador', '8418'], ['lavadora', '8450'], ['lavavajillas', '8422'],
  ['microondas', '8516'], ['aspiradora', '8508'], ['ventilador', '8414'], ['aire_acondicionado', '8415'],
  ['batidora', '8509'], ['afeitadora', '8510'], ['panel_solar', '8541'],
  // Vehiculos y ferreteria
  ['coche automovil', '8703'], ['camion', '8704'], ['moto motocicleta patinete', '8711'],
  ['bicicleta', '8712 8711'], ['neumatico', '4011'], ['remolque', '8716'], ['dron', '8806'],
  ['grifo', '8481'], ['rodamiento', '8482'], ['taladro', '8467'], ['tornillo tuerca', '7318'], ['clavo', '7317'],
  ['candado cerradura', '8301'], ['baldosa azulejo', '6907'],
  // Ocio, papeleria y cuidado personal
  ['reloj', '9101 9102 9103 9105'], ['gafas', '9004'], ['juguete muñeca puzle peluche', '9503'],
  ['videoconsola', '9504'], ['balon pelota', '9506'], ['guitarra', '9202'], ['piano', '9201'],
  ['libro', '4901'], ['cuaderno', '4820'], ['boligrafo', '9608'], ['anillo pulsera collar joya', '7113 7117'],
  ['perfume colonia', '3303'], ['maquillaje pintalabios', '3304'], ['champu', '3305'], ['desodorante', '3307'],
  ['jabon', '3401'], ['detergente', '3402'], ['medicamento', '3004'], ['pañal', '9619'], ['mascarilla', '6307'],
  // Alimentacion
  ['vino', '2204'], ['cerveza', '2203'], ['whisky ron ginebra vodka', '2208'], ['zumo', '2009'], ['cafe', '0901'],
  ['chocolate', '1806'], ['galleta', '1905'], ['queso', '0406'], ['miel', '0409'], ['arroz', '1006'],
  ['naranja limon', '0805'], ['platano', '0803'], ['aguacate', '0804']
];

const normalizar = (texto) => String(texto || '')
  .toLowerCase()
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9]+/g, ' ')
  .trim();

const PARTIDAS = new Map(VOCABULARIO.flatMap(([nombres, partidas]) => nombres
  .split(' ')
  .map(nombre => [normalizar(nombre), Object.freeze(partidas.split(' '))])));

// Nombres completos que significan otra cosa que su primera palabra. Van antes que el vocabulario.
const EXCEPCIONES = [
  [/^\S+ de juguete\b/, '9503'], [/^sillas? de ruedas\b/, '8713'], [/^sillas? de montar\b/, '4201'],
  [/^(cochecitos?|coches?|carritos?|sillas?) de (bebe|paseo)\b/, '8715'], [/^baterias? de cocina\b/, '7323 7615'],
  [/^cables? de acero\b/, '7312'], [/^relojes inteligentes\b|^reloj inteligente\b/, '8517'],
  [/^libros? electronicos?\b/, '8543'], [/^impresoras? 3d\b/, '8485'], [/^(vinos?|cervezas?) sin alcohol\b/, '2202'],
  [/^collar(es)? (de|para) (perros?|gatos?|mascotas?)\b/, '4201'], [/^mesas? de billar\b/, '9504'],
  [/^(guitarras?|pianos?) (electric[oa]s?|digital(es)?)\b/, '9207'], [/^platos? de ducha\b/, '3922 6910'],
  [/^mascarillas? (facial(es)?|capilar(es)?)\b/, '3304 3305']
].map(([patron, partidas]) => [patron, Object.freeze(partidas.split(' '))]);

/** Formas en singular posibles: «zapatos», «relojes», «calcetines». */
const singulares = (palabra) => [palabra, palabra.replace(/s$/, ''), palabra.replace(/es$/, '')];

/**
 * @param {string} descripcion
 * @returns {readonly string[]} partidas (4 digitos) del producto con que empieza, o vacio
 */
function partidasDelProducto(descripcion) {
  const texto = normalizar(descripcion);
  const excepcion = EXCEPCIONES.find(([patron]) => patron.test(texto));
  if (excepcion) return excepcion[1];

  const [primera = '', segunda = ''] = texto.split(' ');
  const claves = [
    ...singulares(primera).flatMap(a => singulares(segunda).map(b => `${a} ${b}`)),
    ...singulares(primera)
  ];
  const clave = claves.find(c => PARTIDAS.has(c));
  return clave ? PARTIDAS.get(clave) : [];
}

module.exports = { partidasDelProducto };
