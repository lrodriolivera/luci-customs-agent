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
}
# De estas normas solo interesan a una agencia los artículos del precio de entrada.
SOLO: dict[str, set[str]] = {'OCM': {'181'}, 'FH': {'75'}}
ARTICULO = re.compile(r'^Artículo (\d+(?: (?:bis|ter|quater|quinquies|sexies|septies|octies|nonies|decies))?)$', re.I)
CORTE = re.compile(r'^(TÍTULO [IVXL]+.*|CAPÍTULO [\dIVXL]+.*|SECCIÓN \d+.*|Sección \d+.*|Subsección \d+.*|Hecho en .*)$')
ANEXO = re.compile(r'^ANEXO ?([IVXL]*)$')
MARCAS = re.compile(r'[▼►]\S*|◄|\(\s*\)')
PUNTO = re.compile(r'^(\d+\)|[a-z]\)) \| ')
DE_PLANTACION = re.compile(r'^(Semillas|Bulbos|Vegetales (anuales|herbáceos|para plantación))|L\.,? para plantación$')
MINIMO_ARTICULO = 40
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
    return []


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
        extra = anexos_utiles(norma, anexos)
        datos[norma] = {'nombre': nombre, 'celex': celex, 'articulos': articulos + extra}
        largo = max(len(a['texto']) for a in articulos + extra)
        print(norma, len(articulos), '+', len(extra), 'mayor', largo, 'último', articulos[-1]['articulo'])
    salida.write_text(json.dumps(datos, ensure_ascii=False, indent=0), encoding='utf-8')


if __name__ == '__main__':
    main()
