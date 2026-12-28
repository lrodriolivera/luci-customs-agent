"""Añade a articulos.json las fuentes españolas: leyes del BOE y criterios de la AEAT.

CARPETA contiene:
  boe/<ID>.xml          texto consolidado (API de datos abiertos del BOE)
  nov/novedades.json    novedades de Aduanas de la AEAT: [{url, titulo, texto, pdf}]
  nov/<nota>.txt        notas informativas en texto, con «=====Pn=====» por página
  aeat/InfCAUGENERAL.txt  Información complementaria del H1 (separatas)
  aeat/dv1.html         página de la AEAT sobre la declaración de valor DV1

De las leyes solo entran los artículos que usa una agencia de aduanas.

Uso: python3 -I trocearEspana.py CARPETA ../src/data/normativa/articulos.json
"""
import html
import json
import re
import sys
from pathlib import Path

BOE = 'https://www.boe.es/buscar/act.php?id='
SEDE = 'https://sede.agenciatributaria.gob.es'
H1_ENLACE = f'{SEDE}/static_files/Sede/Tema/Aduanas/adu_electronica/info/guias_tecnicas/InfCAUGENERAL.pdf'
DV1_ENLACE = f'{SEDE}/Sede/aduanas/deuda-aduanera-garantias-elementos/valor-mercancia/declaracion-valor-que-documento-dv1-presentacion.html'
SEMINARIO = f'{SEDE}/static_files/Sede/Tema/Aduanas/Entrada_salida/ayuda/Despacho_101225.pdf'
MINIMO = 40
MAX_ENTRADA = 45000  # una entrada mayor no deja sitio a las demás en la consulta


def tramo(desde: int, hasta: int) -> set[str]:
    return {str(n) for n in range(desde, hasta + 1)}


# Clave: (nombre, id del BOE, artículos útiles o None si son todos)
LEYES: dict[str, tuple[str, str, set[str] | None]] = {
    'LIVA': ('Ley 37/1992 del IVA (España)', 'BOE-A-1992-28740',
             tramo(1, 5) | tramo(13, 19) | tramo(21, 68) | {'8', '8 bis', '9', '9 bis', '71', '73'} | tramo(75, 77)
             | tramo(82, 87) | {'90', '91', '94', '96', '97', '98', '99'} | {'163 quinvicies', '163 sexvicies', '163 septvicies', '163 octovicies', '167', '167 bis', '170', '171'}),
    'RIVA': ('Real Decreto 1624/1992, Reglamento del IVA (España)', 'BOE-A-1992-28925',
             tramo(9, 22) | {'2', '24', '26 bis', '30', '66', '71', '72', '73', '74', '78', '79', '80', '81'}),
    'LIIEE': ('Ley 38/1992 de Impuestos Especiales (España)', 'BOE-A-1992-28741', tramo(1, 99) | {'50 bis', '50 ter'} | {f'64 {x}' for x in ('bis', 'ter', 'quáter', 'quinto', 'quinquies', 'sexto', 'sexies', 'septies', 'octies', 'nonies', 'decies')}),
    'RIIEE': ('Real Decreto 1165/1995, Reglamento de los Impuestos Especiales (España)', 'BOE-A-1995-18266',
              tramo(1, 48) | {'13 bis', '30 bis', '32 bis', '33 bis', '33 ter', '33 quater', '123', '124', '125', '128', '141'}),
    'CONTR': ('Ley Orgánica 12/1995 de represión del contrabando (España)', 'BOE-A-1995-26836', None),
    'RCONTR': ('Real Decreto 1649/1998, infracciones administrativas de contrabando (España)', 'BOE-A-1998-21017', None),
    'LGT': ('Ley 58/2003 General Tributaria (España)', 'BOE-A-2003-23186',
            tramo(26, 29) | {'41', '42', '43', '44', '46', '47', '48', '58', '60', '62', '64', '65'} | tramo(66, 70) | {'80', '81', '82', '88', '89', '90'}
            | tramo(120, 122) | {'161', '178', '179'} | tramo(181, 212) | tramo(220, 249)),
    'PLAST': ('Ley 7/2022, impuesto especial sobre los envases de plástico no reutilizables y traslado de residuos (España)', 'BOE-A-2022-5809',
              {'31', '32'} | tramo(67, 83)),
    'CAN': ('Ley 20/1991, IGIC y AIEM en las importaciones a Canarias', 'BOE-A-1991-14463',
            tramo(1, 4) | {'8', '9', '11', '12', '13', '14', '15', '18', '21', '21 bis', '25', '26', '61', '62', '63'} | tramo(65, 92)),
    'REPR': ('Real Decreto 335/2010, representante aduanero y derecho a declarar (España)', 'BOE-A-2010-5944', None),
    'SEGIND': ('Real Decreto 330/2008, control de la importación por seguridad de los productos: SOIVRE y juguetes, textil, eléctricos (España)', 'BOE-A-2008-4730', None),
    'RDUAL': ('Real Decreto 679/2014, comercio exterior de material de defensa y doble uso (España)', 'BOE-A-2014-8926', None),
}
FILA = re.compile(r'<tr\b.*?</tr>', re.S)
NUMERO = re.compile(r'^"?Art[ií]culo\s+(\d+(?: [a-záéíóú]+)?)\.\s*(.*)$', re.I)
DISPOSICION = re.compile(r'^(Disposición (?:adicional|transitoria) \S+)\.?\s*(.*)$')

# Notas de la AEAT que otra posterior sustituye, o que no son criterio aduanero.
NOTAS_FUERA = {'03/2025', '05/2026', '22/2026', '25/2025', '27/2025'}
FICHEROS_FUERA = re.compile(r'SedeValencia|Plan_Con_Def|^log\.|filename=')
NOVEDAD_TECNICA = re.compile(
    r'gu[ií]a|especificaciones t[eé]cnicas|servicios? web|documentaci[oó]n t[eé]cnica|seminario|grabaci[oó]n|encuesta|interrupci|parada planificada'
    r'|subasta|preproducci|certificado electr[oó]nico de la sede|horario|cierre de|versi[oó]n|jornada|nota informativa|publicaci[oó]n nota|bizum|embarcaciones'
    r'|financiaci[oó]n europea|bolet[ií]n|folleto|conexi[oó]n limitada|capacitaci[oó]n|baja del|nueva consulta|bandeja de entrada|^novedad$', re.I)
PIE_AEAT = re.compile(r'^(=====P\d+|Departamento de (Aduanas|Inform)|Subdirecci[oó]n General de Aplicaciones|Agencia Tributaria$|Informaci[oó]n complementaria H1 Versi|_{5,}|P[aá]gina \d+ de|\d{1,3}$'
                      r'|Documento firmado electr|diciembre de 20|https://sede\.agencia\S+$|Autenticidad verificable)')


def limpia(marcado: str) -> str:
    return re.sub(r'\s+', ' ', html.unescape(re.sub(r'<[^>]+>', ' ', marcado))).strip()


def vigente(bloque: str) -> str:
    """El BOE da todas las redacciones de un artículo: vale la última."""
    return re.findall(r'<version [^>]*>(.*?)</version>', bloque, re.S)[-1]


def fila(tr: re.Match[str]) -> str:
    """Una fila de tabla en una línea, con « | » entre celdas."""
    return f"<tr>{' | '.join(limpia(c) for c in re.findall(r'<t[dh][^>]*>(.*?)</t[dh]>', tr[0], re.S))}</tr>"


def ley(xml: str, utiles: set[str] | None) -> list[dict[str, str]]:
    articulos: list[dict[str, str]] = []
    vistos: set[str] = set()
    capitulo = ''
    for tipo, bloque in re.findall(r'<bloque id="[^"]+" tipo="(\w+)"[^>]*>(.*?)</bloque>', xml, re.S):
        cuerpo = re.sub(r'<blockquote>.*?</blockquote>', '', vigente(bloque), flags=re.S)
        lineas = [t for p in re.findall(r'<(?:p|tr)\b[^>]*>(.*?)</(?:p|tr)>', FILA.sub(fila, cuerpo), re.S) if (t := limpia(p))]
        if tipo == 'encabezado':
            capitulo = lineas[-1].rstrip('.') if lineas else capitulo
            continue
        if tipo != 'precepto' or not lineas:
            continue
        encontrado = NUMERO.match(lineas[0]) or DISPOSICION.match(lineas[0])
        if not encontrado:
            continue
        numero, titulo = encontrado.group(1), encontrado.group(2).rstrip('.')
        es_disposicion = numero.startswith('Disp')
        # El reglamento aprobado repite la numeración del real decreto que lo aprueba: vale el segundo.
        if (utiles is not None and (es_disposicion or numero not in utiles)) or re.match(r'\(?derogad', ' '.join(lineas[1:2]), re.I):
            continue
        cabecera = f'{titulo or numero} ({capitulo})' if capitulo else titulo or numero
        texto = '\n'.join([cabecera, *lineas[1:]])
        if len(texto) < MINIMO:
            continue
        if numero in vistos:
            articulos = [a for a in articulos if a['articulo'] != numero]
        vistos.add(numero)
        articulos.append({'articulo': numero, 'texto': texto})
    return articulos


def lineas_aeat(fichero: Path) -> list[str]:
    lineas = (re.sub(r'\s+', ' ', x).strip() for x in fichero.read_text('utf-8').split('\n'))
    return [x for x in lineas if x and not PIE_AEAT.match(x)]


def notas(carpeta: Path, novedades: list[dict]) -> list[dict[str, str]]:
    enlaces = {Path(p).name.removesuffix('.pdf'): p for n in novedades for p in n['pdf']}
    entradas = []
    for fichero in sorted(carpeta.glob('*.txt')):
        if FICHEROS_FUERA.search(fichero.name):
            continue
        texto = ' '.join(lineas_aeat(fichero)[:12])
        numero = re.search(r'nota informativa (\d+)/(\d{4})', texto, re.I)
        if not numero:
            raise ValueError(f'{fichero.name}: sin número de nota')
        clave = f'{int(numero[1]):02d}/{numero[2]}'
        if clave in NOTAS_FUERA:
            continue
        asunto = re.search(r'NOTA INFORMATIVA \d+/\d{4}.*?(?:ESPECIALES|ADUANERA),? *(?:DE \d+ DE \w+ )?(.{20,260}?)(?:\.| (?=[A-Z][a-z]))', ' '.join(lineas_aeat(fichero)[:25]))
        titulo = (asunto[1] if asunto else texto[:200]).strip(' ,').capitalize()
        cuerpo = [x for x in lineas_aeat(fichero) if not re.match(r'^Nota informativa \d+/\d{4}', x) or len(x) > 400]
        entradas.append({'articulo': clave, 'texto': f'{titulo}\n' + '\n'.join(cuerpo)[:MAX_ENTRADA],
                         **({'enlace': enlaces[fichero.stem]} if fichero.stem in enlaces else {})})
    return sorted(entradas, key=lambda e: (e['articulo'][3:], e['articulo']), reverse=True)


def avisos(novedades: list[dict]) -> list[dict[str, str]]:
    meses = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
    entradas: list[dict[str, str]] = []
    for n in novedades:
        if NOVEDAD_TECNICA.search(n['titulo']):
            continue
        fecha = re.search(r'novedades/(\d{4})/([a-z]+)/(\d+)', n['url'])
        if not fecha:
            continue
        dia = f'{int(fecha[3])}/{meses.index(fecha[2]) + 1}/{fecha[1]}'
        repetidas = sum(e['articulo'].split(' ')[0] == dia for e in entradas)
        cuerpo = n['texto'].split('\n', 2)[-1]
        entradas.append({'articulo': f'{dia} ({repetidas + 1})' if repetidas else dia, 'texto': f"{n['titulo']}\nPublicado el {dia}.\n{cuerpo}", 'enlace': n['url']})
    return entradas


def separatas(fichero: Path) -> list[dict[str, str]]:
    """Cada «N. Separata M: título» del documento; las anteriores son el historial de versiones."""
    lineas = lineas_aeat(fichero)
    cortes = [(i, m[1]) for i, x in enumerate(lineas) if (m := re.match(r'^\d+\. ?Separata (\d+)[:.]', x))]
    entradas = []
    for (desde, numero), (hasta, _) in zip(cortes, [*cortes[1:], (len(lineas), '')]):
        titulo = re.sub(r'^\d+\. ?Separata \d+[:.] *', '', f'{lineas[desde]} {lineas[desde + 1]}')[:160]
        texto = '\n'.join(lineas[desde + 1:hasta])
        if 'blanco intencionadamente' in titulo:
            continue
        partes = [texto[i:i + MAX_ENTRADA] for i in range(0, len(texto), MAX_ENTRADA)]
        entradas += [{'articulo': f'separata {numero}' + (f', parte {k + 1}' if len(partes) > 1 else ''), 'texto': f'{titulo}\n{p}'} for k, p in enumerate(partes)]
    return entradas


def dv1(fichero: Path) -> list[dict[str, str]]:
    principal = re.search(r'<main.*?</main>', fichero.read_text('utf-8'), re.S)[0]
    texto = re.sub(r'\s*\n\s*', '\n', html.unescape(re.sub(r'<[^>]+>', '\n', re.sub(r'<(script|style).*?</\1>', '', principal, flags=re.S))))
    texto = texto[texto.index('La declaración del valor en aduana es un documento'):texto.index('Generar PDF')]
    return [
        {'articulo': 'página de la AEAT', 'texto': f'Declaración de valor DV1: cuándo es obligatoria (más de 20.000 euros) y dispensas\nPágina de la AEAT actualizada el 4/3/2026.\n{texto}', 'enlace': DV1_ENLACE},
        {'articulo': 'seminario H1', 'texto': 'Declaración de valor DV1 en la declaración de importación H1: la AEAT no la exige\n'
         'Seminario web de la AEAT del 10/12/2025 sobre el despacho de importación, «Principales novedades», grupo 14 de datos (información de valoración e impuestos): '
         '«Proporciona detalles sobre la valoración de las mercancías y los impuestos aplicables, incluyendo el valor en aduana y los métodos de pago. No se exige la DV-1».\n'
         'Nota de LUCI: la página general de la AEAT sobre el valor en aduana (DV1 página de la AEAT) sigue describiendo el impreso DV1 por encima de 20.000 euros. '
         'En el H1 los datos de valoración (vinculación, ajustes, método) van en la propia declaración. Si la aduana pide el impreso en un despacho concreto, hay que aportarlo.', 'enlace': SEMINARIO},
    ]


def main(carpeta: Path, destino: Path) -> None:
    datos = json.loads(destino.read_text('utf-8'))
    for clave, (nombre, boe, utiles) in LEYES.items():
        articulos = ley((carpeta / 'boe' / f'{boe}.xml').read_text('utf-8'), utiles)
        faltan = (utiles or set()) - {a['articulo'] for a in articulos}
        datos[clave] = {'nombre': nombre, 'enlace': f'{BOE}{boe}', 'articulos': articulos}
        print(clave, len(articulos), 'mayor', max(len(a['texto']) for a in articulos), 'sin encontrar', sorted(faltan))
    novedades = json.loads((carpeta / 'nov' / 'novedades.json').read_text('utf-8'))
    aeat = {
        'NI': ('Notas informativas del Departamento de Aduanas de la AEAT, 2025 y 2026', f'{SEDE}/Sede/aduanas/novedades.html', notas(carpeta / 'nov', novedades)),
        'NOV': ('Novedades de Aduanas publicadas por la AEAT, 2025 y 2026 (por fecha)', f'{SEDE}/Sede/aduanas/novedades.html', avisos(novedades)),
        'H1': ('Información complementaria de la declaración de importación H1 de la AEAT, versión 3.26 (14/9/2026)', H1_ENLACE, separatas(carpeta / 'aeat' / 'InfCAUGENERAL.txt')),
        'DV1': ('Declaración de valor en aduana DV1: criterio de la AEAT', DV1_ENLACE, dv1(carpeta / 'aeat' / 'dv1.html')),
    }
    for clave, (nombre, enlace, articulos) in aeat.items():
        datos[clave] = {'nombre': nombre, 'enlace': enlace, 'articulos': articulos}
        print(clave, len(articulos), 'mayor', max(len(a['texto']) for a in articulos))
    destino.write_text(json.dumps(datos, ensure_ascii=False, indent=0), 'utf-8')


if __name__ == '__main__':
    main(Path(sys.argv[1]), Path(sys.argv[2]))
