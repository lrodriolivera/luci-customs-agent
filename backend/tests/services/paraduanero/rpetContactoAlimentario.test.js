const { avisoRpet, declaracionRpet } = require('../../../src/services/paraduanero/rpetContactoAlimentario');

const HOY = new Date('2026-12-28T10:00:00Z');
const expediente = (taricCode, regime = '40') => ({ declaration: { regime }, goods: [{ taricCode }] });

describe('PET reciclado para contacto con alimentos (Reglamento (UE) 2026/2376)', () => {
  test.each([['3907610000', 'P, A o B'], ['3915902000', 'P'], ['3923301010', 'C'], ['3923900000', 'C'], ['3923210000', null], [undefined, null]])(
    '%s → declaración %s', (codigo, esperada) => expect(declaracionRpet(codigo)).toBe(esperada));

  test('avisa por partida, sin afirmar que lo sea', () => {
    const aviso = avisoRpet(expediente('3923301010'), HOY);
    expect(aviso.codigo).toBe('RPET_CONTACTO_ALIMENTARIO');
    expect(aviso.texto).toMatch(/^Si es PET reciclado.*partida 1, declaración C/);
  });

  test('ni antes del 18/11/2026 ni fuera de la libre práctica', () => {
    expect(avisoRpet(expediente('3923301010'), new Date('2026-11-17T22:59:00Z'))).toBeNull();
    expect(avisoRpet(expediente('3923301010', '51'), HOY)).toBeNull();
  });

  test('menciona el periodo transitorio solo mientras dura', () => {
    const texto = (codigo, dia) => avisoRpet(expediente(codigo), new Date(`${dia}T10:00:00Z`)).texto;
    expect(texto('3924100000', '2026-12-28')).toMatch(/18\/5\/2027/);
    expect(texto('3924100000', '2026-12-28')).not.toMatch(/18\/2\/2027/);
    expect(texto('3907610000', '2026-12-28')).toMatch(/18\/2\/2027.*18\/5\/2027/);
    expect(texto('3924100000', '2027-05-18')).toMatch(/18\/5\/2027/);
    expect(texto('3924100000', '2027-05-19')).not.toMatch(/versión anterior/);
  });
});
