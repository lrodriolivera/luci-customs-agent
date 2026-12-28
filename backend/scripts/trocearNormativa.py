"""Añade a articulos.json la normativa sanitaria y de sustancias químicas.

Lee los textos consolidados de EUR-Lex en HTML (un fichero «CELEX.html» por
norma) y los parte en artículos citables. De los anexos solo entran las tablas
que contestan preguntas de una agencia: requisitos, prohibiciones y listas.

Uso: python3 -I trocearNormativa.py CARPETA_HTML ../src/data/normativa/articulos.json
"""
import json
import re
import sys
from html.parser import HTMLParser
from pathlib import Path

NORMAS: dict[str, tuple[str, str]] = {
    'OC': ('Reglamento (UE) 2017/625 de controles oficiales en frontera (DSCE o CHED, TRACES, puestos de control fronterizos)', '02017R0625-20250105'),
    'PREAVISO': ('Reglamento de Ejecución (UE) 2019/1013, plazo de notificación previa del DSCE (CHED)', '32019R1013'),
    'SV': ('Reglamento (UE) 2016/2031 de sanidad vegetal', '02016R2031-20260706'),
    'SVE': ('Reglamento de Ejecución (UE) 2019/2072 de sanidad vegetal', '02019R2072-20261015'),
    'PIC': ('Reglamento (UE) 649/2012 de exportación e importación de productos químicos peligrosos', '02012R0649-20261001'),
    'OCM': ('Reglamento (UE) 1308/2013 de la organización común de mercados agrícolas (precio de entrada)', '02013R1308-20260818'),
    'FH': ('Reglamento Delegado (UE) 2017/891 de frutas y hortalizas (comprobación del precio de entrada)', '02017R0891-20260709'),
    'PREC': ('Reglamento (CE) 111/2005 de comercio de precursores de drogas con terceros países', '02005R0111-20260918'),
    'ADT': ('Reglamento Delegado (UE) 2016/341, normas transitorias del CAU (declaración de valor DV1)', '02016R0341-20210315'),
    'CBAM': ('Reglamento (UE) 2023/956, mecanismo de ajuste en frontera por carbono (CBAM)', '02023R0956-20251020'),
    'EUDR': ('Reglamento (UE) 2023/1115, productos asociados a la deforestación (EUDR)', '02023R1115-20260918'),
    'DUAL': ('Reglamento (UE) 2021/821, exportación de productos de doble uso', '02021R0821-20260921'),
    'GASF': ('Reglamento (UE) 2024/573, gases fluorados de efecto invernadero', '02024R0573-20240220'),
    'OZONO': ('Reglamento (UE) 2024/590, sustancias que agotan la capa de ozono', '32024R0590'),
    'CULT': ('Reglamento (UE) 2019/880, importación de bienes culturales', '32019R0880'),
    'CULTE': ('Reglamento de Ejecución (UE) 2021/1079, licencias y declaraciones de bienes culturales', '32021R1079'),
    'CITES': ('Reglamento (CE) 338/97, comercio de fauna y flora silvestres (CITES)', '01997R0338-20260629'),
    'CITESE': ('Reglamento (CE) 865/2006, permisos y certificados CITES', '02006R0865-20250218'),
    'ECOM': ('Reglamento (UE) 2026/382, derecho de aduana de 3 euros en los envíos de hasta 150 euros', '02026R0382-20260218'),
    'SPG': ('Reglamento (UE) 2026/1395, Sistema de Preferencias Generalizadas (SPG) desde 2027', '32026R1395'),
    'RGSP': ('Reglamento (UE) 2023/988, seguridad general de los productos', '02023R0988-20260529'),
    'RESID': ('Reglamento (UE) 2024/1157, traslados de residuos', '02024R1157-20260730'),
    'INDNR': ('Reglamento (CE) 1005/2008, pesca ilegal: certificado de captura', '02008R1005-20260110'),
    'MARCAS': ('Reglamento (UE) 608/2013, vigilancia aduanera de la propiedad intelectual', '32013R0608'),
    'VMERC': ('Reglamento (UE) 2019/1020, vigilancia del mercado y conformidad (marcado CE)', '02019R1020-20260812'),
    'EFECT': ('Reglamento (UE) 2018/1672, control del dinero efectivo que entra o sale de la Unión', '32018R1672'),
    'RUSIA': ('Reglamento (UE) 833/2014, medidas restrictivas contra Rusia', '02014R0833-20261127'),
    'ECO': ('Reglamento (UE) 2018/848, producción ecológica', '02018R0848-20250325'),
    'EXPLO': ('Reglamento (UE) 2019/1148, precursores de explosivos', '02019R1148-20190711'),
    'HIBR': ('Reglamento de Ejecución (UE) 2026/2614, contingentes de vehículos híbridos nuevos (hasta el 18/6/2027)', '32026R2614'),
    'ACERO': ('Reglamento (UE) 2026/1384, contingentes de acero y derecho del 50 % fuera de ellos', '32026R1384'),
    'ACEROC': ('Reglamento de Ejecución (UE) 2026/2819, reparto por países de los contingentes de acero desde el 1/1/2027', '32026R2819'),
    'FUSION': ('Reglamento de Ejecución (UE) 2026/1963, prueba del país de fusión y colada del acero', '32026R1963'),
    'AMGO': ('Reglamento de Ejecución (UE) 2026/2133, salvaguardia provisional del acero eléctrico de grano orientado, núcleos y transformadores', '32026R2133'),
    'INDIA': ('Reglamento de Ejecución (UE) 2026/2719, suspensión del SPG para productos de la India', '32026R2719'),
    'RPET': ('Reglamento (UE) 2026/2376, plástico reciclado en contacto con alimentos (declaraciones de conformidad A, B, C y P)', '32026R2376'),
    'TASA2': ('Reglamento Delegado (UE) 2026/2152, importe de la tasa de gestión de la Unión (2 euros)', '32026R2152'),
    'CAU27': ('Reglamento (UE) 2026/2108, NUEVO código aduanero, aplicable desde el 21/9/2027 (hoy rige el 952/2013)', '32026R2108'),
}
# De estas normas solo interesan a una agencia algunos artículos.
SOLO: dict[str, set[str]] = {
    'OCM': {'181'}, 'FH': {'75'}, 'ADT': {'6'},
    'ECO': {'2', '30', '33', '34', '35', '45', '46', '47', '48', '57'},
    'VMERC': {'1', '2', '3', '4', '5', '25', '26', '27', '28'},
    'ACERO': {'1', '2', '3', '4', '14'},
    'RPET': {'1', '2'},
    # El código entero repite el vocabulario del vigente y lo taparía en la búsqueda.
    'CAU27': {'20', '74', '75', '145', '175', '284', '285', '287'},
}
# Va en la primera línea, que es el título que ve el modelo al elegir.
AVISOS: dict[str, dict[str, str]] = {
    'HIBR': {'*': '[Provisional, hasta el 18/6/2027]'},
    'ACEROC': {'*': '[Desde el 1/1/2027; antes, el 2026/1457]'},
    'AMGO': {'*': '[Provisional, hasta el 26/2/2027]'},
    'INDIA': {
        'anexo I': '[Del 1/1/2027 al 31/12/2029]',
        'anexo II': '[Desde el 1/7/2027, no antes, y hasta el 31/12/2029]',
    },
    'CAU27': {
        '*': '[Nuevo CAU, desde el 21/9/2027; hoy rige el 952/2013]',
        '20': '[Nuevo CAU; solo la tasa se cobra ya, desde el 1/11/2026]',
        '74': '[Nuevo CAU, este artículo desde el 1/7/2028]',
        '75': '[Nuevo CAU, este artículo desde el 1/7/2028]',
        '145': '[Nuevo CAU, este artículo desde el 1/7/2028]',
        '175': '[Nuevo CAU; este artículo ya se aplica]',
        '287': '[Nuevo CAU: fechas de aplicación]',
    },
}
ARTICULO = re.compile(r'^Artículo (\d+(?: (?:bis|ter|quater|quinquies|sexies|septies|octies|nonies|decies))?)$', re.I)
CORTE = re.compile(r'^(TÍTULO [IVXL]+.*|CAPÍTULO [\dIVXL]+.*|SECCIÓN \d+.*|Sección \d+.*|Subsección \d+.*|Hecho en .*)$')
ANEXO = re.compile(r'^ANEXO ?([IVXL]*)$')
MARCAS = re.compile(r'[▼►]\S*|◄|\(\s*\)')
PUNTO = re.compile(r'^(\d+\)|[a-z]\)) \| ')
DE_PLANTACION = re.compile(r'^(Semillas|Bulbos|Vegetales (anuales|herbáceos|para plantación))|L\.,? para plantación$')
MINIMO_ARTICULO = 40
MAX_ARTICULO = 30000
CAS = re.compile(r'^\d{2,7}-\d{2}-\d')
FRUTAS_Y_HORTALIZAS: dict[str, str] = {
    '0701': 'patatas (Solanum tuberosum)',
    '0702': 'tomates (Solanum lycopersicum)',
    '0709': 'pimientos, berenjenas, apio, albahaca y otras hortalizas (Capsicum, Solanum, Apium, Momordica)',
    '0804': 'mangos y guayabas (Mangifera, Psidium)',
    '0805': 'naranjas, mandarinas, limones, limas y pomelos (Citrus)',
    '0807': 'papayas (Carica papaya)',
    '0808': 'manzanas y peras (Malus, Pyrus)',
    '0809': 'cerezas, melocotones, nectarinas, ciruelas y albaricoques (Prunus)',
    '0810': 'arándanos, granadas, anonas y otras frutas (Vaccinium, Punica, Annona)',
    '0910': 'jengibre y cúrcuma (Zingiber, Curcuma)',
}


class Lector(HTMLParser):
    """Convierte el HTML en líneas; cada fila de tabla es una línea con « | »."""

    BLOQUE = {'p', 'div', 'tr', 'li', 'h1', 'h2', 'h3', 'br', 'table'}
    MUDOS = {'script', 'style', 'head'}

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.lineas: list[str] = []
        self.texto = ''
        self.celdas = 0
        self.mudo = 0

    def corta(self) -> None:
        linea = re.sub(r'\s+', ' ', MARCAS.sub(' ', self.texto)).strip(' |—')
        if linea:
            self.lineas.extend(PUNTO.sub(r'\1\n', linea).split('\n'))
        self.texto = ''

    def handle_starttag(self, tag: str, attrs: list) -> None:
        if tag in self.MUDOS:
            self.mudo += 1
        if tag == 'td':
            self.celdas += 1
            self.texto += ' | '
        elif tag in self.BLOQUE:
            if self.celdas:
                self.texto += ' '
            else:
                self.corta()

    def handle_endtag(self, tag: str) -> None:
        if tag in self.MUDOS:
            self.mudo -= 1
        if tag == 'td':
            self.celdas -= 1
        elif tag in self.BLOQUE and not self.celdas:
            self.corta()

    def handle_data(self, data: str) -> None:
        if not self.mudo:
            self.texto += data


def lineas_de(ruta: Path) -> list[str]:
    lector = Lector()
    lector.feed(ruta.read_text(encoding='utf-8'))
    lector.corta()
    return lector.lineas


def separa(lineas: list[str]) -> tuple[list[dict[str, str]], dict[str, list[str]]]:
    """Artículos por un lado y líneas de cada anexo por otro."""
    articulos: list[dict] = []
    anexos: dict[str, list[str]] = {}
    destino: list[str] | None = None
    en_anexo = False
    for linea in lineas:
        if (m := ANEXO.match(linea)):
            en_anexo = True
            destino = anexos.setdefault(m.group(1) or 'único', [])
        elif not en_anexo and (m := ARTICULO.match(linea)):
            destino = []
            articulos.append({'articulo': m.group(1), 'texto': destino})
        elif not en_anexo and CORTE.match(linea):
            destino = None
        elif destino is not None:
            destino.append(linea)
    unidos = [{'articulo': a['articulo'], 'texto': '\n'.join(a['texto'])} for a in articulos]
    return [a for a in unidos if len(a['texto']) > MINIMO_ARTICULO], anexos


def requisitos_vegetales(lineas: list[str]) -> list[dict[str, str]]:
    """Anexo VII del 2019/2072.

    El anexo nombra las plantas en latín: los requisitos de frutas y hortalizas
    se reúnen por partida, con el nombre corriente; el resto va punto por punto.
    """
    puntos = []
    for i, linea in enumerate(lineas):
        partes = linea.split(' | ')
        if partes[0] == '7.' and len(partes) == 4:  # su requisito viene en las dos filas siguientes, a) y b)
            partes.append(' '.join(fila.replace(' | ', ': ') for fila in lineas[i + 1:i + 3]))
        if len(partes) == 5 and re.match(r'^\d+(\.\d+)?\.?$', partes[0]):
            puntos.append((partes[0].rstrip('.'), *partes[1:]))
    salida, reunidos = [], set()
    for partida, nombre in FRUTAS_Y_HORTALIZAS.items():
        suyos = [p for p in puntos if re.search(rf'\b{partida} \d\d', p[2]) and not DE_PLANTACION.search(p[1])]
        reunidos |= {p[0] for p in suyos}
        textos = [f'Punto {n}. {vegetal}. Origen: {origen}. Requisito: {requisito}' for n, vegetal, _, origen, requisito in suyos]
        salida.append(tabla(f'Requisitos fitosanitarios de entrada en la Unión: {nombre} (partida {partida})', f'anexo VII, partida {partida}', textos))
    return salida + [{
        'articulo': f'anexo VII, punto {n}',
        'texto': f'Requisitos de entrada: {vegetal}\nCódigos NC: {codigos}\nOrigen: {origen}\nRequisitos especiales: {requisito}',
    } for n, vegetal, codigos, origen, requisito in puntos if n not in reunidos]


def tabla(titulo: str, clave: str, lineas: list[str]) -> dict[str, str]:
    return {'articulo': clave, 'texto': '\n'.join([titulo, *lineas])}


def entre(lineas: list[str], desde: str, hasta: str | None) -> list[str]:
    i = lineas.index(desde) + 1
    return lineas[i:lineas.index(hasta, i) if hasta else None]


def nombres_pic(filas: list[list[str]]) -> list[str]:
    """«Nombre (CAS)». Un grupo trae sus miembros, o solo más números CAS, en las filas siguientes."""
    nombres: list[str] = []
    for fila in filas:
        celdas = [celda.strip(' |') for celda in fila]
        if CAS.match(celdas[0]) and nombres:
            nombres[-1] = f'{nombres[-1]}; {celdas[0]}'
        elif len(celdas) >= 3 and celdas[0] and not re.match(r'^(ex \d|i\(|p\()', celdas[0]):
            nombres.append(f'{celdas[0]} ({celdas[1]})' if celdas[1] else celdas[0])
    return nombres


# Donde empieza cada producto dentro de la celda del anexo I: «ex 0201 Carne…», «ex 47 Pulpa…», «ex 9403 30 , ex…».
PRODUCTO_EUDR = re.compile(r'(?<! ex)(?<!^ex)(?<! y) (?=(?:(?:ex )?\d{4}(?: \d{2}){0,2} [A-ZÁÉÍÓÚÑ]|ex \d{2} [A-Z]|ex 9403 30 ,))')
APLAZADO = '(Esta disposición será aplicable a partir del 30 de diciembre de 2027)'


def productos_eudr(lineas: list[str]) -> list[dict[str, str]]:
    """Anexo I del EUDR: un trozo por materia prima y otro con las notas.

    Los productos aplazados al 30/12/2027 llevan la fecha delante, para que la
    consulta no los dé por exigibles.
    """
    salida = []
    cabecera = lineas.index('Materia prima pertinente | Productos pertinentes (5)')
    notas = next(i for i, x in enumerate(lineas) if x.startswith('(1) '))
    for fila in lineas[cabecera + 1:notas]:
        materia, _, celda = fila.partition(' | ')
        materia = re.sub(r' \(\d\)$', '', materia)
        productos = [
            f'[Aplazado: se aplica desde el 30 de diciembre de 2027] {x.replace(APLAZADO, "").strip()}' if APLAZADO in x else x
            for x in PRODUCTO_EUDR.split(celda)
        ]
        titulo = f'Productos sujetos al reglamento de deforestación (EUDR), por código NC: {materia}. «ex» = solo parte del código'
        salida.append(tabla(titulo, f'anexo I, {materia.lower()}', productos))
    return [*salida, tabla('Anexo I del EUDR: qué queda fuera y notas al cuadro de productos', 'anexo I, notas', [*lineas[1:cabecera], *lineas[notas:]])]


CATEGORIA_ACERO = re.compile(r'^\d{1,2}(\.?[AB])?$')
PIE_DEL_DIARIO = re.compile(r'^(ELI: http|ISSN )')


def reparto_del_acero(lineas: list[str]) -> list[dict[str, str]]:
    """Anexo I del 2026/2819: un trozo por categoría de producto, con la cabecera delante."""
    i = next(n for n, x in enumerate(lineas) if x.startswith('Número de producto | '))
    explicacion, cabecera = lineas[1:i], lineas[i].split(' | ', 3)[3]
    categorias: list[list[str]] = []
    for fila in lineas[i + 2:]:
        if CATEGORIA_ACERO.match(fila.split(' | ')[0]):
            numero, producto, codigos, resto = fila.split(' | ', 3)
            categorias.append([f'Contingentes de acero de la categoría {numero}, {producto}', f'Códigos NC: {codigos}', cabecera, resto])
        else:
            categorias[-1].append(fila)
    return [
        tabla('Quién puede usar cada contingente de acero', 'anexo I, explicación', explicacion),
        *[tabla(c[0], f"anexo I, categoría {c[0].split('categoría ')[1].split(',')[0]}", c[1:]) for c in categorias],
    ]


def con_avisos(norma: str, articulos: list[dict[str, str]]) -> list[dict[str, str]]:
    avisos = AVISOS.get(norma, {})
    salida = []
    for a in articulos:
        aviso = avisos.get(a['articulo'], avisos.get('*'))
        salida.append({**a, 'texto': f"{aviso} {a['texto']}"} if aviso else a)
    return salida


def solo_declaraciones_rpet(articulos: list[dict[str, str]]) -> list[dict[str, str]]:
    """Del artículo 1, que modifica el 2022/1616, solo los artículos 5 bis y 29: la documentación."""
    primero, *resto = articulos
    salida = []
    for linea in primero['texto'].split('\n'):
        if (m := re.search(r'«Artículo (5 bis|29) (?=[A-Z])', linea)):
            salida.append({'articulo': f'1, que modifica el artículo {m.group(1)} del 2022/1616', 'texto': linea[m.end():]})
    return [*salida, *resto]


def anexos_utiles(norma: str, anexos: dict[str, list[str]]) -> list[dict[str, str]]:
    if norma == 'SVE':
        xi = anexos['XI']
        return [
            tabla('Vegetales cuya introducción en la Unión está prohibida, por origen', 'anexo VI', anexos['VI'][1:]),
            *requisitos_vegetales(anexos['VII']),
            tabla('Vegetales que entran en la Unión sin certificado fitosanitario (piñas, cocos, duriones, plátanos, dátiles)', 'anexo XI, parte C', entre(xi, 'PARTE C', None)[1:]),
        ]
    if norma == 'PREC':
        return [tabla('Lista de precursores de drogas catalogados, por categoría', 'anexo', [x for x in anexos['único'] if not x.startswith('(')])]
    if norma == 'PIC':
        partes = [
            ('1', '2', 'Lista de productos químicos sujetos a notificación de exportación del artículo 8 (nombre y número CAS)'),
            ('2', '3', 'Lista de productos químicos que reúnen las condiciones para la notificación PIC del artículo 11 (nombre y número CAS)'),
            ('3', None, 'Lista de productos químicos sujetos al procedimiento PIC de los artículos 13 y 14 (nombre y número CAS)'),
        ]
        salida = []
        for parte, siguiente, titulo in partes:
            filas = [x.split(' | ') for x in entre(anexos['I'], f'PARTE {parte}', f'PARTE {siguiente}' if siguiente else None)]
            nombres = nombres_pic([f for f in filas if f[0] != 'Producto químico'])
            salida.append(tabla(titulo, f'anexo I, parte {parte}', nombres))
        return salida
    anexos = {k: [x for x in v if not PIE_DEL_DIARIO.match(x)] for k, v in anexos.items()}
    if norma == 'HIBR':
        return [
            tabla('Países en desarrollo y a cuáles se aplican los contingentes de híbridos', 'anexo I', anexos['I']),
            tabla('Contingentes de vehículos híbridos nuevos por país, con su número de orden', 'anexo II', anexos['II'][1:]),
        ]
    if norma == 'ACERO':
        return [tabla('Categorías de acero, códigos NC, volumen anual y derecho fuera de contingente', 'anexo II', anexos['II'][1:])]
    if norma == 'ACEROC':
        ii = anexos['II']
        return [*reparto_del_acero(anexos['I']), tabla('Países con acuerdo de libre comercio que pueden acceder a los contingentes ALC de acero', 'anexo II.1', ii[1:2])]
    if norma == 'AMGO':
        return [
            tabla('Umbral de precios y contingentes del acero eléctrico y de las laminaciones y núcleos', 'anexo I', anexos['I']),
            tabla('Códigos TARIC del acero eléctrico de grano orientado, laminaciones y núcleos', 'anexo II', anexos['II']),
            tabla('Países en desarrollo a los que se aplica la salvaguardia del acero eléctrico', 'anexo III', anexos['III']),
        ]
    if norma == 'INDIA':
        return [tabla('Productos de la India que pierden la preferencia del SPG, por sección', f'anexo {n}', anexos[n][3:]) for n in ('I', 'II')]
    if norma == 'EUDR':
        return productos_eudr(anexos['I'])
    if norma == 'CBAM':
        return [
            tabla('Mercancías sujetas al CBAM, por código NC', 'anexo I', anexos['I'][1:]),
            tabla('Umbral único basado en la masa, por importador y año (exención de minimis)', 'anexo VII', anexos['VII'][1:2]),
        ]
    return []


def en_partes(articulo: dict[str, str]) -> list[dict[str, str]]:
    """Un artículo enorme (listas de sanciones) no dejaría sitio a los demás en la consulta."""
    if len(articulo['texto']) <= MAX_ARTICULO:
        return [articulo]
    partes = ['']
    for linea in articulo['texto'].split('\n'):
        if len(partes[-1]) + len(linea) > MAX_ARTICULO:
            partes.append('')
        partes[-1] += f'{linea}\n'
    titulo = ' '.join(articulo['texto'].split('\n')[:2])[:100]
    return [{'articulo': f"{articulo['articulo']}, parte {i + 1}", 'texto': parte if i == 0 else f'{titulo} (continuación)\n{parte}'} for i, parte in enumerate(partes)]


def main() -> None:
    carpeta, salida = Path(sys.argv[1]), Path(sys.argv[2])
    datos = json.loads(salida.read_text(encoding='utf-8'))
    for norma, (nombre, celex) in NORMAS.items():
        ruta = carpeta / f'{celex}.html'
        if not ruta.exists():
            print(norma, 'sin fichero: se conserva lo que había')
            continue
        articulos, anexos = separa(lineas_de(ruta))
        articulos = [a for a in articulos if norma not in SOLO or a['articulo'] in SOLO[norma]]
        if norma == 'RUSIA':
            articulos = [parte for a in articulos for parte in en_partes(a)]
        if norma == 'RPET':
            articulos = solo_declaraciones_rpet(articulos)
        extra = con_avisos(norma, anexos_utiles(norma, anexos))
        articulos = con_avisos(norma, articulos)
        datos[norma] = {'nombre': nombre, 'celex': celex, 'articulos': articulos + extra}
        largo = max(len(a['texto']) for a in articulos + extra)
        print(norma, len(articulos), '+', len(extra), 'mayor', largo, 'último', articulos[-1]['articulo'])
    salida.write_text(json.dumps(datos, ensure_ascii=False, indent=0), encoding='utf-8')


if __name__ == '__main__':
    main()
