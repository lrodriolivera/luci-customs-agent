"""Añade a articulos.json el transporte de mercancías peligrosas.

Lee el texto de dos PDF del BOE (una línea «=====Pn=====» por página):
  adr.txt: ADR 2025, BOE-A-2025-77, con la corrección BOE-A-2025-8910.
  aereo.txt: Instrucciones Técnicas de la OACI 2025-2026, BOE-A-2024-26051.
El Código IMDG está reservado a fines no comerciales: aquí solo hay un resumen
propio con el enlace, no su texto.

Uso: python3 -I trocearPeligrosas.py CARPETA ../src/data/normativa/articulos.json
"""
import json
import re
import sys
from pathlib import Path

ADR_NOMBRE = 'ADR 2025, transporte de mercancías peligrosas por carretera (en 2027 rige el ADR 2027, con transición hasta el 30/6/2027)'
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


def main(carpeta: Path, destino: Path) -> None:
    adr, aereo = leer(carpeta / 'adr.txt'), leer(carpeta / 'aereo.txt')
    normas = {
        **json.loads(destino.read_text('utf-8')),
        'ADR': {'nombre': ADR_NOMBRE, 'enlace': ADR_ENLACE, 'articulos': [apartado(adr, r, *x) for r, x in ADR_APARTADOS.items()] + tabla_a(adr)},
        'OACI': {'nombre': OACI_NOMBRE, 'enlace': OACI_ENLACE, 'articulos': [apartado(aereo, r, *x) for r, x in OACI_APARTADOS.items()]},
        'IMDG': {'nombre': IMDG_NOMBRE, 'enlace': IMDG_ENLACE, 'articulos': IMDG_RESUMEN},
    }
    destino.write_text(json.dumps(normas, ensure_ascii=False, indent=0), 'utf-8')


if __name__ == '__main__':
    main(Path(sys.argv[1]), Path(sys.argv[2]))
