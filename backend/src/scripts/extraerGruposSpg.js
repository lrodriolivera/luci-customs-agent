/**
 * Genera src/data/taric/gruposSpg.json: paises de los grupos del SPG (2005,
 * 2020 y 2027) con sus fechas, de «Geographical areas composition.xlsx» del mes
 * mas reciente en CIRCABC (Comision Europea, DG TAXUD).
 *
 * No toca la base de datos. Por defecto es una SIMULACION; con --escribir
 * guarda el JSON en el repositorio.
 *
 * Ejecutar:  node src/scripts/extraerGruposSpg.js [--escribir]
 */
const fs = require('fs');
const path = require('path');
const circabc = require('../services/taric/circabcTaric');
const { leerPrimeraHoja } = require('../services/taric/xlsxSimple');
const { leerComposicionSpg } = require('../services/taric/gruposSpg');

const FICHERO = 'geographical areas composition.xlsx';
const DESTINO = path.join(__dirname, '../data/taric/gruposSpg.json');

async function ficheroDeComposicion() {
  for (const mes of await circabc.mesesPublicados()) {
    const fichero = (await circabc.hijos(mes.id)).find((f) => !f.carpeta && f.name.toLowerCase() === FICHERO);
    if (fichero) return { mes: `${mes.anio}-${String(mes.mes).padStart(2, '0')}`, id: fichero.id, nombre: fichero.name };
  }
  throw new Error('CIRCABC: ningún mes tiene «Geographical areas composition.xlsx»');
}

async function main() {
  const fichero = await ficheroDeComposicion();
  const grupos = leerComposicionSpg(leerPrimeraHoja(await circabc.descargar(fichero.id)));
  const datos = {
    fuente: {
      nombre: 'TARIC - composición de áreas geográficas (grupos del SPG)',
      editor: 'Comisión Europea, DG TAXUD (CIRCABC, «TARIC data»)',
      fichero: fichero.nombre,
      mes: fichero.mes,
      enlace: `https://circabc.europa.eu/rest/download/${fichero.id}`,
      extraido: new Date().toISOString().slice(0, 10)
    },
    grupos
  };
  Object.entries(grupos).forEach(([g, paises]) => console.log(`Grupo ${g} (${fichero.mes}): ${Object.keys(paises).length} países`));
  if (!process.argv.includes('--escribir')) {
    console.log('SIMULACION: nada se ha escrito. Repite con --escribir para guardar el JSON.');
    return;
  }
  fs.writeFileSync(DESTINO, `${JSON.stringify(datos, null, 1)}\n`);
  console.log(`Escrito ${DESTINO}`);
}

main().catch((error) => { console.error('ERROR:', error.message); process.exit(1); });
