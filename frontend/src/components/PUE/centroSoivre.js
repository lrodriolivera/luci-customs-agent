// El centro elegido se guarda en codCice; soivreOffice solo lo llevan las solicitudes antiguas.
export const centroSoivre = ({ codCice, soivreOffice }) =>
  codCice?.name || codCice?.code || soivreOffice?.name || soivreOffice?.code || '-'
