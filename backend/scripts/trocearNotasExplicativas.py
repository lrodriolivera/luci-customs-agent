"""Trocea las notas explicativas de la NC (DO C 119/2019, HTML de EUR-Lex) por código.

Uso: python3 -I trocear.py documento.html notasExplicativas.json
"""
import json
import re
import sys
from html.parser import HTMLParser

CODIGO = re.compile(r'\d{4}(?: \d{2}){0,3}')
BLOQUES = {'p', 'tr', 'div', 'br', 'table'}


class Filas(HTMLParser):
    """Filas de las tablas «codigo | nota», con las tablas anidadas dentro de su celda."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.filas: list[list[str]] = []
        self.abiertas: list[bool] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        dentro = any(self.abiertas)
        clase = dict(attrs).get('class')
        if tag == 'tr' and clase == 'table' and not dentro:
            self.filas.append([])
        if tag == 'td':
            principal = clase == 'table' and not dentro and bool(self.filas)
            self.abiertas.append(principal)
            if principal:
                self.filas[-1].append('')
            else:
                self.escribir(' ')
        elif tag in BLOQUES:
            self.escribir('\n')

    def handle_endtag(self, tag: str) -> None:
        if tag == 'td' and self.abiertas:
            self.abiertas.pop()

    def handle_data(self, data: str) -> None:
        self.escribir(re.sub(r'\s+', ' ', data))

    def escribir(self, t: str) -> None:
        if any(self.abiertas):
            self.filas[-1][-1] += t


def limpiar(t: str) -> str:
    lineas = (re.sub(r'\s+', ' ', n).strip() for n in t.split('\n'))
    limpio = '\n'.join(x for x in lineas if x)
    return re.sub(r'(?m)^(\d+\.|[a-z]\)|—|–)\n', r'\1 ', limpio)


def trocear(h: str) -> list[dict]:
    lector = Filas()
    lector.feed(h)
    notas: list[dict] = []
    for celdas in lector.filas:
        if len(celdas) < 2:
            continue
        cab = limpiar(celdas[0]).replace('\n', ' ')
        cuerpo = limpiar('\n'.join(celdas[1:]))
        cods = [c.replace(' ', '') for c in CODIGO.findall(cab)]
        if cods and re.fullmatch(r'[\d aey,()/.–-]+', cab) and '\n' in cuerpo:
            notas.append({'codigos': cods, 'rango': bool(re.search(r'\ba\b', cab)), 'texto': cuerpo})
    return notas


if __name__ == '__main__':
    with open(sys.argv[1], encoding='utf8') as f:
        datos = trocear(f.read())
    with open(sys.argv[2], 'w', encoding='utf8') as f:
        json.dump({
            'fuente': 'Notas explicativas de la nomenclatura combinada de la Unión Europea (2019/C 119/01), DO C 119 de 29.3.2019',
            'url': 'https://eur-lex.europa.eu/legal-content/ES/TXT/?uri=CELEX:52019XC0329(02)',
            'notas': datos,
        }, f, ensure_ascii=False, indent=0)
