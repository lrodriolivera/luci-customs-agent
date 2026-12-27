/**
 * Criterios oficiales de clasificacion que la IA contradecia de memoria
 * (UAT por IA, 26/Dic/2026). Van en todos los prompts de clasificacion.
 *
 * Cada uno se comprobo en EUR-Lex el 26/12/2026. No anadir nada sin fuente: no
 * son excepciones para un producto, sino el criterio publicado para su clase.
 */
const CRITERIOS_OFICIALES = Object.freeze([
  {
    tema: 'Relojes de pulsera conectados (smartwatch) sin tarjeta SIM/eSIM',
    texto: 'Si dan la hora y miden por si mismos (pulso, pasos, velocidad) sin emparejarse con otro aparato, y solo reciben notificaciones del telefono por Bluetooth, sus funciones (8517, 9029, 9031, 9102) tienen igual importancia: no hay funcion principal y se aplica la RGI 3 c), es decir, la ultima partida por orden de numeracion, la 9102. No van a la 8517: el Reglamento descarta que sean comparables al criterio 8517.62/23 del SA. Dentro de la 9102, la subpartida depende del indicador: solo mecanico (agujas), solo optoelectronico (pantalla) o los demas (ambos). El criterio no cubre los que admiten SIM o eSIM.',
    fuente: 'Reglamento de Ejecucion (UE) 2024/964, http://data.europa.eu/eli/reg_impl/2024/964/oj'
  },
  {
    tema: 'Articulos decorativos con luz (figuras, adornos), con o sin panel solar',
    texto: 'Los articulos iluminados disenados solo para decoracion interior o exterior, cuya luz realza el adorno y es demasiado debil para servir de iluminacion funcional, se excluyen de la partida 9405 y se clasifican por la materia constitutiva del componente decorativo (por ejemplo, de plastico, 3926 40). El panel solar no es pertinente. Siguen en la 9405 los que estan disenados principalmente para iluminar y las lamparas especializadas.',
    fuente: 'Nota explicativa de la NC de la partida 9405, C/2026/5274, http://data.europa.eu/eli/C/2026/5274/oj; en el mismo sentido, Reglamento de Ejecucion (UE) 2016/283'
  }
]);

const bloqueCriteriosOficiales = () => [
  'CRITERIOS OFICIALES DE CLASIFICACION DE LA UE (comprobados en EUR-Lex; prevalecen sobre lo que recuerdes). Aplicalos a los productos de la misma clase, tras comprobar que cumplen sus condiciones, y cita la fuente en "reasoning":',
  ...CRITERIOS_OFICIALES.map((c) => `- ${c.tema}: ${c.texto} Fuente: ${c.fuente}.`)
].join('\n');

module.exports = { CRITERIOS_OFICIALES, bloqueCriteriosOficiales };
