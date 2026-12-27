/**
 * Caché en memoria con caducidad y dos topes: número de entradas y tamaño
 * total. Al pasarse de cualquiera se descarta lo que lleva más tiempo sin usarse.
 * El tamaño de cada entrada lo da quien la guarda (aquí, caracteres de texto).
 */
class CacheAcotada {
  constructor({ maxEntradas, maxTamano, caducidadMs }) {
    this.maxEntradas = maxEntradas;
    this.maxTamano = maxTamano;
    this.caducidadMs = caducidadMs;
    this.entradas = new Map();
    this.tamano = 0;
  }

  get size() {
    return this.entradas.size;
  }

  get(clave) {
    const entrada = this.entradas.get(clave);
    if (!entrada) return undefined;
    this.delete(clave);
    if (Date.now() - entrada.guardada >= this.caducidadMs) return undefined;
    // Se vuelve a poner al final: Map conserva el orden de inserción.
    this._poner(clave, entrada);
    return entrada.valor;
  }

  set(clave, valor, tamano) {
    this.delete(clave);
    // Lo que no cabe ni solo no se guarda: vaciaría la caché para nada.
    if (tamano > this.maxTamano) return;
    this._poner(clave, { valor, tamano, guardada: Date.now() });
    while (this.entradas.size > this.maxEntradas || this.tamano > this.maxTamano) {
      this.delete(this.entradas.keys().next().value);
    }
  }

  delete(clave) {
    const entrada = this.entradas.get(clave);
    if (!entrada) return;
    this.tamano -= entrada.tamano;
    this.entradas.delete(clave);
  }

  clear() {
    this.entradas.clear();
    this.tamano = 0;
  }

  _poner(clave, entrada) {
    this.entradas.set(clave, entrada);
    this.tamano += entrada.tamano;
  }
}

module.exports = { CacheAcotada };
