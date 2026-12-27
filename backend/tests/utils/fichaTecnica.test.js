/** La ficha técnica se recomienda, no se exige (tarjeta ce18d3). */
const { getChecklist } = require('../../src/utils/documentChecklists');

const ficha = (description) => getChecklist('import', 'maritime', [{ description }]).find((d) => d.documentType === 'technical_sheet');

test('un cable eléctrico, con tilde, pide la ficha técnica como recomendada', () => {
  expect(ficha('Cable eléctrico con conectores')).toMatchObject({ documentName: 'Ficha técnica', required: false, conditional: true });
});

test('unas naranjas no la piden', () => {
  expect(ficha('Naranjas frescas')).toBeUndefined();
});
