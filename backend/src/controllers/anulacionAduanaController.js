/**
 * Anulacion tramitada por la aduana.
 *
 * Una declaracion activada no se anula por servicio web: la agencia la pide a
 * la aduana y la resolucion llega fuera de LUCI (Bandeja de Entrada). Sin esta
 * accion el expediente quedaba bloqueado para siempre, porque LUCI no deja
 * generar otra declaracion mientras la presentada siga viva.
 */
const { Expedition } = require('../models');
const logger = require('../config/logger');
const { ensureSameTenant } = require('../utils/tenantGuard');
const { yaPresentada } = require('../services/declaracionPresentada');
const { anulablePorServicio } = require('../services/aeat/h1CauAnulacion');

const MOTIVO_MINIMO = 5;
const MOTIVO_MAXIMO = 512;
const SERVICIO_CAU = 'CC415AV1';

const rechazar = (res, estado, code, error) => res.status(estado).json({ success: false, code, error });

/** H1 del servicio CAU aun sin activar: se anula de verdad ante la AEAT, no se marca. */
function seAnulaPorServicio(declaration) {
  const r = declaration.aeatResponse;
  if (r?.servicio !== SERVICIO_CAU) return false;
  return Boolean(anulablePorServicio(r.consulta?.estado?.operacionRegistrada || r.responseCode || null));
}

/**
 * Marca como anulada una declaracion que ha anulado la aduana. No envia nada.
 * POST /api/declarations/:expeditionId/anulada-por-aduana { motivo, confirmar: true }
 */
const marcarAnuladaPorLaAduana = async (req, res) => {
  try {
    const expedition = await Expedition.findById(req.params.expeditionId);
    if (!ensureSameTenant(expedition, req, res, { resource: 'Expediente' })) return;

    const motivo = typeof req.body?.motivo === 'string' ? req.body.motivo.trim() : '';
    if (motivo.length < MOTIVO_MINIMO || motivo.length > MOTIVO_MAXIMO) {
      return rechazar(res, 400, 'MOTIVO_OBLIGATORIO', `Indica el motivo de la anulación (entre ${MOTIVO_MINIMO} y ${MOTIVO_MAXIMO} caracteres)`);
    }
    if (req.body.confirmar !== true) {
      return rechazar(res, 400, 'CONFIRMACION_OBLIGATORIA', 'Confirma que la aduana ha anulado la declaración');
    }
    if (!yaPresentada(expedition)) {
      return rechazar(res, 409, 'SIN_DECLARACION_PRESENTADA', 'El expediente no tiene una declaración presentada y sin anular');
    }
    const { mrn, lrn, type } = expedition.declaration;
    if (seAnulaPorServicio(expedition.declaration)) {
      return rechazar(res, 409, 'ANULABLE_POR_SERVICIO', 'Esta declaración aún no está activada: anúlala ante la AEAT con «Anular declaración»');
    }

    const ahora = new Date();
    // Condicionado al mismo MRN y a que siga viva: dos pulsaciones no dejan dos trazas.
    const guardado = await Expedition.findOneAndUpdate(
      { _id: expedition._id, tenantId: expedition.tenantId, 'declaration.mrn': mrn, 'declaration.cancelledAt': null },
      {
        $set: { status: 'cancelled', 'declaration.cancelledAt': ahora },
        $push: {
          timeline: {
            action: 'declaration_cancelled_by_customs',
            description: `Declaración ${type || ''} con MRN ${mrn || 'desconocido'} marcada como anulada por la aduana. Motivo: ${motivo}`.replace('  ', ' '),
            userId: req.user?._id,
            performedBy: req.user?.name || 'Sistema',
            timestamp: ahora,
            metadata: { mrn, lrn, type, motivo }
          }
        }
      },
      { new: true }
    );
    if (!guardado) return rechazar(res, 409, 'SIN_DECLARACION_PRESENTADA', 'La declaración ha cambiado: recarga el expediente');

    logger.info(`Declaracion marcada como anulada por la aduana: ${expedition.expeditionId} - MRN ${mrn}`);
    res.json({ success: true, data: { mrn, cancelledAt: ahora } });
  } catch (error) {
    logger.error('Error marcando la anulacion de la aduana:', error);
    res.status(500).json({ success: false, error: 'Error al marcar la declaración como anulada' });
  }
};

module.exports = { marcarAnuladaPorLaAduana };
