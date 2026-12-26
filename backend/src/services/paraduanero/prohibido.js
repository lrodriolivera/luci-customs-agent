/**
 * ¿El control es de una mercancia prohibida? Los creados antes de guardar
 * `prohibited` solo lo dicen en el motivo o en su primer evento; al juntar varias
 * partidas, la prohibicion puede no ir al principio del texto.
 */
const MARCA = 'PROHIBIDO';

function esControlProhibido(control) {
  if (control?.prohibited) return true;
  const creado = (control?.timeline || []).find((e) => e.action === 'control_created');
  return [control?.reason, creado?.description].some((t) => String(t || '').includes(MARCA));
}

module.exports = { esControlProhibido };
