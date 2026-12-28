"""Añade a articulos.json el transporte de mercancías peligrosas.

Lee el texto de dos PDF del BOE (una línea «=====Pn=====» por página):
  adr.txt: ADR 2025, BOE-A-2025-77, con la corrección BOE-A-2025-8910.
  aereo.txt: Instrucciones Técnicas de la OACI 2025-2026, BOE-A-2024-26051.
El Código IMDG está reservado a fines no comerciales: aquí solo hay un resumen
propio con el enlace, no su texto.

Los cambios del ADR 2027 salen de las enmiendas oficiales de la CEPE (documentos
ECE/TRANS/WP.15/274, Add.1 y Corr.1), traducidas por LUCI: el BOE aún no ha
publicado la edición consolidada. Con «solo-2027» solo se añaden esos cambios.

Uso: python3 -I trocearPeligrosas.py CARPETA ../src/data/normativa/articulos.json [solo-2027]
"""
import json
import re
import sys
from pathlib import Path

ADR_NOMBRE = 'ADR 2025 con los cambios del ADR 2027, transporte de mercancías peligrosas por carretera'
OACI_NOMBRE = 'Instrucciones Técnicas de la OACI 2025-2026, transporte de mercancías peligrosas por vía aérea (en 2027 rige la edición 2027-2028)'
IMDG_NOMBRE = 'Código IMDG, Enmienda 42-24, mercancías peligrosas por vía marítima (resumen de LUCI, no texto oficial)'
ADR_ENLACE = 'https://www.boe.es/buscar/doc.php?id=BOE-A-2025-77'
OACI_ENLACE = 'https://www.boe.es/buscar/doc.php?id=BOE-A-2024-26051'
IMDG_ENLACE = 'https://cdn.transportes.gob.es/portal-web-transportes/ministerio/organos-colegiados/cctmp/enmiendas-al-codigo-imdg-4224.pdf'

PIE = re.compile(r'^(BOLETÍN OFICIAL DEL ESTADO|Núm\. \d+ |cve: |Verificable en|=====P|EDICIÓN 20|Capítulo \d+ \d-|\d-\d+-\d+ Parte|[≠+]?$)')
# Apartado del ADR: (principio, principio del siguiente, título)
ADR_APARTADOS: dict[str, tuple[str, str, str]] = {
    '3.4': ('3.4.1 Este capítulo', 'CAPÍTULO 3.5', 'Cantidades limitadas (LQ) por carretera: límites, marcas e información al transportista'),
    '5.3.2': ('5.3.2 Panel naranja', '5.3.3 Marca para', 'Paneles naranja del vehículo o cisterna: número de peligro y número ONU'),
    '5.4.1.1.1': ('5.4.1.1.1 El o los documentos', '5.4.1.1.2 Las informaciones', 'Carta de porte (CMR) de mercancías peligrosas por carretera: datos obligatorios'),
    '5.4.3': ('5.4.3 Instrucciones escritas', '5.4.4 Archivo', 'Instrucciones escritas para la tripulación del vehículo'),
    '8.1.2': ('8.1.2 Documentos de a bordo', '8.1.3 Placas', 'Documentos a bordo del vehículo: qué lleva el conductor'),
    '8.2.1': ('8.2.1 Campo de aplicación', '8.2.2 Disposiciones', 'Certificado de formación ADR del conductor'),
}
OACI_APARTADOS: dict[str, tuple[str, str, str]] = {
    'instrucción de embalaje 965': ('Instrucción de embalaje 965', 'Instrucción de embalaje 966', 'Baterías de ion litio sueltas (ONU 3480) por avión: prohibidas en aviones de pasajeros, carga máxima del 30 %'),
    'parte 5, 4.1.1 a 4.1.4': ('4.1.1 Información general', '4.1.5 Información', 'Documento de transporte (declaración del expedidor) por vía aérea: datos'),
    'parte 5, 4.1.5.8': ('4.1.5.8 Condiciones adicionales', '4.1.5.9', 'Documento de transporte por vía aérea: instrucción de embalaje y avión de pasajeros o de carga'),
    'parte 5, 4.1.6': ('4.1.6 Certificación', '4.3 DOCUMENTACIÓN', 'Certificación firmada del expedidor y carta de porte aéreo'),
    'disposición especial A201': ('A201 En el caso', 'A202 ', 'Excepción para llevar baterías de litio en aviones de pasajeros'),
}
CORRECCIONES: dict[str, str] = {
    'h) parte 8.6.3.3 y del 8.6.4.': 'h) parte 8, 8.2.3, 8.6.3.3 y 8.6.4.',
    'bordo la cabina de conducción': 'bordo de la cabina de conducción',
}
FILA = re.compile(
    r'^(?P<onu>\d{4}) (?P<nombre>.+?) (?P<clase>\d(?:\.\d)?) (?P<codigo>[A-Z]{1,3}\d{0,2}|\d[A-Z]{1,3}|\d\.\d[A-Z]) '
    r'(?:(?P<grupo>I{1,3}) )?(?P<etiquetas>\d[\dA-Z.]*(?: ?\+ ?\d[\dA-Z.]*)*) (?P<medio>.*?)'
    r'(?P<categoria>\d) \((?P<tunel>[A-E](?:\d+C)?(?:/[A-E])?|-|─)\)(?P<resto>.*)$')
# «1108 1-PENTENO», «1274 n-PROPANOL», «0504 1H-TETRAZOL»; no «1000 ml/m3»
PRINCIPIO_FILA = re.compile(r"^\d{4} (?:[A-ZÁÉÍÓÚÑ]|\d[\d,']*H?-|(?:alfa|beta|n|o|p|m|sec|terc)-)")
LIMITADA = re.compile(r'(?:^| )(\d[\d.,]* ?(?:L|ml|kg|g)|0) E\d(?: |$)')
PELIGRO = re.compile(r' (X?\d{2,3})$')

IMDG_RESUMEN: list[dict[str, str]] = [
    {'articulo': '5.4.1', 'texto': '''Documento de transporte marítimo de mercancías peligrosas (y conocimiento de embarque, BL): datos obligatorios
Resumen de LUCI, no es el texto del Código.
- 5.4.1.4.1 y 5.4.1.4.2: número ONU con las letras UN, nombre de expedición (con el nombre técnico si hace falta), clase o división, peligros secundarios entre paréntesis y grupo de embalaje, en ese orden y sin intercalar otra información.
- 5.4.1.3: nombre y dirección del consignador y del consignatario, y fecha.
- 5.4.1.5.1: cantidad total, y número y tipo de bultos.
- 5.4.1.4.3: si procede, «contaminante del mar» y punto de inflamación (líquidos de clase 3 con 60 °C o menos).
- 5.4.1.5.2.1: si van en cantidades limitadas, las palabras «cantidad limitada» o «CANT. LTDA.».
- 5.4.1.5.8: si un aerosol supera 1.000 ml de capacidad, hay que declararlo.
- 5.4.1.6: declaración firmada y fechada del consignador.'''},
    {'articulo': '3.4', 'texto': '''Cantidades limitadas (LQ) por vía marítima: sí hace falta documento
Resumen de LUCI, no es el texto del Código.
- 3.4.1.2.5: a las cantidades limitadas se les sigue aplicando el capítulo 5.4, así que en barco hace falta el documento de transporte con el número ONU. Por carretera el ADR no lo exige.
- 3.4.6.1: además, el documento lleva «cantidad limitada» o «CANT. LTDA.» junto a la descripción.
- 3.4.2.1 y 3.4.2.2: masa bruta máxima por bulto de 30 kg, o 20 kg en bandejas con funda retráctil.'''},
    {'articulo': 'ONU 1950', 'texto': '''Aerosoles (UN 1950) por vía marítima
Resumen de LUCI, no es el texto del Código.
- Nombre de expedición: AEROSOLES. Clase 2: 2.1 si son inflamables, 2.2 si no lo son; depende del contenido (disposición especial 63).
- Cantidad limitada por envase: 1.000 ml, o 120 ml si contienen sustancias tóxicas (disposición especial 277).
- Llevan un protector contra la descarga accidental. No están sujetos los de 50 ml o menos con contenido no tóxico (disposición especial 190).
- Mención del documento para aerosoles inflamables en cantidades limitadas: «UN 1950, AEROSOLES, 2.1, CANTIDAD LIMITADA» (sin grupo de embalaje).'''},
]


def leer(fichero: Path) -> list[str]:
    lineas = (re.sub(r'\s+', ' ', re.sub(r'^(?:[≠+]\s+|≠|\s+)+', '', linea)).strip() for linea in fichero.read_text('utf-8').split('\n'))
    return [linea for linea in lineas if linea and not PIE.match(linea)]


def apartado(lineas: list[str], referencia: str, principio: str, siguiente: str, titulo: str) -> dict[str, str]:
    desde = next(i for i, linea in enumerate(lineas) if linea.startswith(principio) and not linea.endswith('…'))
    hasta = next(i for i in range(desde + 1, len(lineas)) if lineas[i].startswith(siguiente))
    texto = '\n'.join(lineas[desde:hasta])
    for mal, bien in CORRECCIONES.items():
        texto = texto.replace(mal, bien)
    return {'articulo': referencia, 'texto': f'{titulo}\n{texto}'}


def es_coherente(fila: re.Match[str]) -> bool:
    """La etiqueta principal casa con la clase. Explosivos y radiactivos tienen su propia mención: fuera."""
    return (fila['clase'][0] not in '17' and fila['etiquetas'].startswith(fila['clase'][0])
            and int(fila['categoria']) <= 4 and not re.search(r'\([A-E]', fila['medio'])
            and not re.search(r'(?:^| )\d{4} \S', fila['resto']))


def ficha(fila: re.Match[str]) -> str:
    grupo = fila['grupo']
    etiquetas = re.sub(r' ?\+ ?', '+', fila['etiquetas']).split('+')
    clase = '9' if fila['clase'] == '9' else etiquetas[0] + (f" ({', '.join(etiquetas[1:])})" if etiquetas[1:] else '')
    mencion = ', '.join(x for x in (f"UN {fila['onu']}", fila['nombre'], clase, grupo, f"({fila['tunel']})") if x)
    limitada = LIMITADA.search(fila['medio'])
    peligro = PELIGRO.search(re.split(r' (?:Cisternas ADR|Nombre y descripción)', fila['resto'])[0])
    datos = [
        f"Clase {fila['clase']}, código de clasificación {fila['codigo']}",
        f'grupo de embalaje {grupo}' if grupo else 'sin grupo de embalaje',
        f"etiquetas {'+'.join(etiquetas)}",
        f"cantidad limitada por envase interior: {limitada[1] if limitada[1] != '0' else 'no se admite'}" if limitada else '',
        f"categoría de transporte {fila['categoria']}",
        f"código de túneles ({fila['tunel']})",
        f'número de peligro del panel naranja: {peligro[1]}' if peligro else '',
        'añade el nombre técnico entre paréntesis (3.1.2.8)' if re.search(r'\b274\b', fila['medio']) else '',
    ]
    return f"Mención en la carta de porte (5.4.1.1.1): «{mencion}»\n{'; '.join(d for d in datos if d)}."


def tabla_a(lineas: list[str]) -> list[dict[str, str]]:
    """Una ficha por número ONU. Las filas que no se leen con seguridad se dejan fuera."""
    desde = next(i for i, linea in enumerate(lineas) if linea.startswith('3.2.1 Tabla A: lista'))
    hasta = next(i for i in range(desde, len(lineas)) if lineas[i].startswith('3.2.2 Tabla B'))
    filas: list[list[str]] = []
    for linea in lineas[desde:hasta]:
        if PRINCIPIO_FILA.match(linea):
            filas.append([linea])
        elif filas:
            filas[-1].append(linea)
    leidas = [(fila[0][:4], FILA.match(' '.join(fila))) for fila in filas]
    dudosas = {onu for onu, leida in leidas if not leida or not es_coherente(leida)}
    fichas: dict[str, list[str]] = {}
    for onu, leida in leidas:
        if leida and onu not in dudosas:
            fichas.setdefault(onu, []).append(ficha(leida))
    print(f'Tabla A: {len(filas)} filas, {len(fichas)} números ONU, {len(dudosas)} fuera')
    return [{
        'articulo': f'ONU {onu}',
        'texto': f'Ficha de UN {onu} por carretera (tabla A del capítulo 3.2)\n' + '\n'.join(textos),
        'porNumero': onu,
    } for onu, textos in fichas.items()]


TITULO_2027 = 'CAMBIO DEL ADR 2027 (en vigor el 1/1/2027; hasta el 30/6/2027 se puede seguir transportando con el ADR 2025, apartado 1.6.1.1; traducción de LUCI):'
ADR_2027_ENLACE = 'https://docs.un.org/es/ECE/TRANS/WP.15/274'
CAMBIOS_APARTADOS: dict[str, str] = {
    '5.3.2': """- 5.3.2.1.4: los paneles naranja con números van también en los dos costados de las unidades de transporte con baterías instaladas (ONU 3536, 3563 y 3564), salvo lo previsto en 1.1.3.6.
- 5.3.2.1.6: si la unidad de transporte lleva mercancías de un solo número ONU, con un solo número de peligro, y ninguna mercancía no peligrosa, no hacen falta los paneles de los costados (5.3.2.1.2, 5.3.2.1.4 y 5.3.2.1.5) siempre que los de delante y detrás lleven el número de peligro y el número ONU.""",
    '5.4.1.1.1': """- Las letras c) y d) solo cambian para materias radiactivas con peligro secundario (disposición especial 172). El orden y los datos de la mención no cambian.
- 5.4.1.1.3.2 (residuos): en cisternas se puede estimar la cantidad si un dispositivo o procedimiento asegura el grado de llenado. No se puede estimar para la exención 1.1.3.6 ni para las materias de la clase 4.3.""",
    '5.4.3': """- 5.4.3.4: hay un modelo nuevo de instrucciones escritas. Cambia la descripción de los peligros («puede provocar incendio», «puede provocar explosión» en vez de «riesgo de») y la primera instrucción: en vez de «desconectar el interruptor general», accionar el dispositivo que corta la corriente de los sistemas eléctricos.
- 1.6.1.58: las instrucciones escritas del modelo anterior se pueden seguir usando hasta el 31/12/2027.""",
    '8.1.2': """- 8.1.2.2, letra a): el certificado de aprobación de un remolque no tiene que ir en la cabina si se guarda accesible, en un lugar seguro del remolque y protegido de la intemperie.""",
    '8.2.1': """- 8.2.2.4.3: la formación inicial se puede dar presencial, a distancia en directo o combinada; los ejercicios prácticos individuales, solo presenciales.
- 8.2.2.5.4: el reciclaje admite además formación en línea, pero la parte teórica no puede ser toda en línea.""",
}
CAMBIOS_ONU: dict[str, str] = {
    '1040': 'código de clasificación 2TFC y etiquetas 2.3+2.1+8: la mención pasa a «2.3 (2.1, 8)».',
    '1041': 'código de clasificación 2FC y etiquetas 2.1+8: la mención pasa a «2.1 (8)»; número de peligro del panel naranja: 238.',
    '1727': 'código de clasificación CT2 y etiquetas 8+6.1: la mención pasa a «8 (6.1)»; número de peligro del panel naranja: 86.',
    '2020': 'la designación pasa a «CLOROFENOLES TÓXICOS SÓLIDOS, N.E.P.» y hay que añadir el nombre técnico entre paréntesis (274).',
    '2021': 'la designación pasa a «CLOROFENOLES TÓXICOS LÍQUIDOS, N.E.P.» y hay que añadir el nombre técnico entre paréntesis (274).',
    '2359': 'número de peligro del panel naranja: 368.',
    '2372': 'código de clasificación FTC y etiquetas 3+6.1+8: la mención pasa a «3 (6.1, 8)»; número de peligro del panel naranja: 368.',
    '2857': 'la designación admite también «MÁQUINAS DE CALEFACCIÓN».',
    '3358': 'la designación admite también «MÁQUINAS DE CALEFACCIÓN».',
    '2862': 'esta entrada (grupo III) queda para el pentóxido de vanadio no fundido con menos del 10 % de partículas respirables. Con el 10 % o más hay una entrada nueva: 6.1, grupo de embalaje II, (D/E), cantidad limitada 500 g, número de peligro 60.',
    '2348': 'entrada nueva para los acrilatos de butilo estabilizados en grupo de embalaje II: clase 3, cantidad limitada 1 L, (D/E), número de peligro 339.',
    '2941': 'se suprime el número ONU 2941 (fluoranilinas). No se puede usar con el ADR 2027.',
    '2956': 'ya no se admite en cantidades limitadas (antes, 5 kg).',
    '3300': 'código de clasificación 2TFC y etiquetas 2.3+2.1+8: la mención pasa a «2.3 (2.1, 8)».',
    '3536': 'solo vale para baterías de ion litio («BATERÍAS DE ION LITIO INSTALADAS EN LA UNIDAD DE TRANSPORTE»); número de peligro del panel naranja: 90. Las de metal litio pasan a ONU 3563 y las de ion sodio son ONU 3564.',
}
NUEVOS_2027: dict[str, str] = {
    '3561': '«UN 3561, CLOROFENOLES CORROSIVOS TÓXICOS SÓLIDOS, N.E.P. (nombre técnico), 8 (6.1), II, (E)». Código de clasificación CT2; cantidad limitada 1 kg; categoría de transporte 2; número de peligro 86.',
    '3562': '«UN 3562, CLOROFENOLES CORROSIVOS SÓLIDOS, N.E.P., 8, II, (E)». Código de clasificación C4; cantidad limitada 1 kg; categoría de transporte 2; número de peligro 80.',
    '3563': '«UN 3563, BATERÍAS DE METAL LITIO INSTALADAS EN LA UNIDAD DE TRANSPORTE, 9, (E)». Código de clasificación M4; sin cantidad limitada; categoría de transporte 2; número de peligro 90. Antes iban como ONU 3536.',
    '3564': '«UN 3564, BATERÍAS DE ION SODIO INSTALADAS EN LA UNIDAD DE TRANSPORTE, 9, (E)». Código de clasificación M4; sin cantidad limitada; categoría de transporte 2; número de peligro 90.',
}
RESUMEN_2027 = {
    'articulo': '2027, cambios',
    'enlace': ADR_2027_ENLACE,
    'texto': """ADR 2027: entrada en vigor, periodo transitorio y principales cambios
Resumen de LUCI de las enmiendas oficiales de la CEPE (ECE/TRANS/WP.15/274, Add.1 y Corr.1). A 28/12/2026 el BOE no ha publicado la edición 2027.
- Entra en vigor el 1/1/2027. Hasta el 30/6/2027 se puede seguir transportando con las reglas del ADR 2025 (1.6.1.1). Desde el 1/7/2027 solo vale el ADR 2027.
- Instrucciones escritas (5.4.3): modelo nuevo; el anterior vale hasta el 31/12/2027 (1.6.1.58).
- Números ONU nuevos: 3561 y 3562 (clorofenoles corrosivos sólidos), 3563 (baterías de metal litio instaladas en la unidad de transporte) y 3564 (baterías de ion sodio instaladas en la unidad de transporte). Se suprime el 2941.
- Cambian de peligro: 1040, 1041, 1727, 2359, 2372 y 3300. Cambia la designación de 2020, 2021, 2857, 3358, 2862 y 3536.
- Baterías híbridas con celdas de ion litio y de ion sodio: se asignan a ONU 3480, 3481 o 3536 (disposición especial 410).
- Paneles naranja (5.3.2.1.6), certificado del remolque (8.1.2.2) y formación a distancia de conductores (8.2.2): ver esos apartados.""",
}
OACI_2026 = [{
    'articulo': 'adenda 1 de 2026',
    'enlace': 'https://www.boe.es/diario_boe/txt.php?id=BOE-A-2026-9940',
    'texto': """Baterías de litio, baterías portátiles y aparatos electrónicos que llevan los pasajeros y la tripulación: Adenda 1 (2026)
Nota de LUCI. La Adenda 1 de la edición 2025-2026 se aplica desde el 27/3/2026 (BOE del 7/5/2026). Cambia lo que pueden llevar pasajeros y tripulación, no las normas de la carga. Las reglas concretas están en el anexo del BOE enlazado.""",
}, {
    'articulo': 'edición 2027-2028',
    'enlace': 'https://www.icao.int/dangerous-goods/Technical-Instructions',
    'texto': """Instrucciones Técnicas de la OACI, edición 2027-2028: qué se sabe
Nota de LUCI. Se aplican desde el 1/1/2027. A 28/12/2026 el BOE no ha publicado esta edición y LUCI no tiene su texto final: hay que comprobar cada envío aéreo de 2027 con la edición vigente o con la compañía aérea.
El grupo de expertos de la OACI (DGP/30) recomendó, entre otros cambios (recomendaciones, no texto final):
- Baterías de ion litio sueltas (ONU 3480): siguen prohibidas en aviones de pasajeros y con carga máxima del 30 % en los de carga.
- Baterías instaladas en la unidad de transporte (ONU 3536, 3563 y 3564): prohibidas en aviones de pasajeros y de carga.""",
}]


def con_cambios_2027(datos: dict) -> dict:
    """Pone cada cambio al lado del texto que cambia; se puede repetir sin duplicarlo."""
    def cambiado(a: dict) -> dict:
        cambio = CAMBIOS_APARTADOS.get(a['articulo']) or CAMBIOS_ONU.get(a.get('porNumero', ''))
        base = a['texto'].split(f'\n{TITULO_2027}')[0]
        return {**a, 'texto': f'{base}\n{TITULO_2027}\n{cambio}' if cambio else base}
    propios = {RESUMEN_2027['articulo'], *(f'ONU {n}' for n in NUEVOS_2027), *(a['articulo'] for a in OACI_2026)}
    adr = [cambiado(a) for a in datos['ADR']['articulos'] if a['articulo'] not in propios]
    sin_ficha = set(CAMBIOS_ONU) - {a.get('porNumero') for a in adr}
    print('Cambios de 2027 sin ficha donde ponerlos:', sorted(sin_ficha))
    nuevas = [{'articulo': f'ONU {n}', 'enlace': ADR_2027_ENLACE, 'porNumero': n,
               'texto': f'Ficha de UN {n} por carretera: número nuevo del ADR 2027, desde el 1/1/2027 (traducción de LUCI)\nMención en la carta de porte (5.4.1.1.1): {t}'}
              for n, t in NUEVOS_2027.items()]
    aereo = [a for a in datos['OACI']['articulos'] if a['articulo'] not in propios]
    return {**datos, 'ADR': {**datos['ADR'], 'nombre': ADR_NOMBRE, 'articulos': [RESUMEN_2027, *adr, *nuevas]},
            'OACI': {**datos['OACI'], 'nombre': OACI_NOMBRE, 'articulos': aereo + OACI_2026}}


def main(carpeta: Path, destino: Path, solo_2027: bool) -> None:
    datos = json.loads(destino.read_text('utf-8'))
    if not solo_2027:
        adr, aereo = leer(carpeta / 'adr.txt'), leer(carpeta / 'aereo.txt')
        datos = {
            **datos,
            'ADR': {'nombre': ADR_NOMBRE, 'enlace': ADR_ENLACE, 'articulos': [apartado(adr, r, *x) for r, x in ADR_APARTADOS.items()] + tabla_a(adr)},
            'OACI': {'nombre': OACI_NOMBRE, 'enlace': OACI_ENLACE, 'articulos': [apartado(aereo, r, *x) for r, x in OACI_APARTADOS.items()]},
            'IMDG': {'nombre': IMDG_NOMBRE, 'enlace': IMDG_ENLACE, 'articulos': IMDG_RESUMEN},
        }
    destino.write_text(json.dumps(con_cambios_2027(datos), ensure_ascii=False, indent=0), 'utf-8')


if __name__ == '__main__':
    main(Path(sys.argv[1]), Path(sys.argv[2]), 'solo-2027' in sys.argv[3:])
