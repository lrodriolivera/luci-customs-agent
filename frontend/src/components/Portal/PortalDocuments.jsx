import React, { useState, useCallback } from 'react'
import { useOutletContext, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useDropzone } from 'react-dropzone'
import { portalAPI } from '../../services/api'
import { documentosParaElCliente } from '../../utils/portalEstado'
import toast from 'react-hot-toast'
import {
  CloudArrowUpIcon,
  DocumentIcon,
  CheckCircleIcon,
  XMarkIcon,
  ArrowPathIcon
} from '@heroicons/react/24/outline'
import { esImportacion } from '../../utils/expedition'

// Maximo por archivo del portal (el mismo que anuncia portal.fileFormats).
const MAX_BYTES = 10 * 1024 * 1024

// Justificante de pago del modelo 031 (pago previo al levante).
const TIPO_JUSTIFICANTE_031 = 'customs_payment_receipt'
// Certificado de plastico reciclado (casilla 44, 1135).
const TIPO_CERTIFICADO_PLASTICO = 'plastic_recycled_certificate'

export default function PortalDocuments() {
  const { t } = useTranslation()
  const { expedition, token, refrescar } = useOutletContext()
  const [searchParams] = useSearchParams()
  const [uploading, setUploading] = useState(false)
  const [uploadedFiles, setUploadedFiles] = useState([])
  const pago = expedition?.pagoTributos
  const admiteJustificante031 = pago?.paymentMethod === 'A' && Boolean(pago?.mrn)
  const pideCertificadoPlastico = (expedition?.documentChecklist || []).some((c) => c.documentType === TIPO_CERTIFICADO_PLASTICO)

  const documentTypes = [
    { value: 'commercial_invoice', label: t('portal.docCommercialInvoice') },
    { value: 'packing_list', label: t('portal.docPackingList') },
    { value: 'bill_of_lading', label: t('portal.docBillOfLading') },
    { value: 'air_waybill', label: t('portal.docAirWaybill') },
    { value: 'cmr', label: t('portal.docCmr') },
    { value: 'dispatch_authorization', label: t('portal.docDispatchAuthorization') },
    { value: 'certificate_origin', label: t('portal.docCertificateOrigin') },
    { value: 'eur1', label: t('portal.docEur1') },
    { value: 'sanitary_certificate', label: t('portal.docHealthCert') },
    { value: 'phytosanitary_certificate', label: t('portal.docPhytoCert') },
    // 'insurance' no existe en el modelo: la subida de la poliza fallaba.
    { value: 'insurance_certificate', label: t('portal.docInsurance') },
    // Solo con pago previo al levante y el H1 ya presentado (UAT 16/Nov/2026).
    ...(admiteJustificante031 ? [{ value: TIPO_JUSTIFICANTE_031, label: t('portal.docPaymentReceipt031') }] : []),
    // Solo si alguna partida declara plastico reciclado (impuesto al plastico).
    ...(pideCertificadoPlastico ? [{ value: TIPO_CERTIFICADO_PLASTICO, label: t('portal.docPlasticRecycledCertificate') }] : []),
    { value: 'other', label: t('portal.docOther') }
  ]

  // Desde la seccion de pago se llega con ?tipo=customs_payment_receipt: ya elegido.
  const tipoPedido = searchParams.get('tipo')
  const [selectedDocType, setSelectedDocType] = useState(
    documentTypes.some((d) => d.value === tipoPedido) ? tipoPedido : ''
  )
  // La autorizacion de despacho vale cuatro años desde su fecha: hay que indicarla.
  const [documentDate, setDocumentDate] = useState('')
  const needsDate = selectedDocType === 'dispatch_authorization'

  const onDrop = useCallback(async (acceptedFiles, rechazados = []) => {
    // Los que no pasan el filtro desaparecian sin decir nada.
    for (const { file, errors = [] } of rechazados) {
      const grande = errors.some((e) => e.code === 'file-too-large')
      toast.error(`${file.name}: ${t(grande ? 'portal.fileTooLarge' : 'portal.fileTypeNotAllowed')}`)
    }
    // Sin nada que subir se conserva el tipo elegido.
    if (acceptedFiles.length === 0) return

    if (!selectedDocType) {
      toast.error(t('portal.selectDocFirst'))
      return
    }

    if (needsDate && !documentDate) {
      toast.error(t('portal.authDateRequired'))
      return
    }

    setUploading(true)

    for (const file of acceptedFiles) {
      try {
        const formData = new FormData()
        formData.append('documentType', selectedDocType)
        if (needsDate) formData.append('documentDate', documentDate)
        // El backend monta upload.single('file') en POST /api/portal/:token/documents
        // (src/routes/portal.js): el campo debe llamarse 'file', igual que el
        // resto de subidas de LUCI (documentsAPI.upload/readDraft en api.js).
        // Con 'document', multer rechazaba el campo y la subida fallaba siempre.
        formData.append('file', file)

        await portalAPI.uploadDocument(token, formData)

        setUploadedFiles(prev => [...prev, {
          name: file.name,
          type: selectedDocType,
          status: 'success'
        }])

        toast.success(`${file.name} ${t('portal.uploadSuccess')}`)
      } catch (error) {
        setUploadedFiles(prev => [...prev, {
          name: file.name,
          type: selectedDocType,
          status: 'error'
        }])
        const motivo = error.response?.data?.error
        toast.error(`${t('portal.uploadError')} ${file.name}${motivo ? `: ${motivo}` : ''}`)
      }
    }

    await refrescar?.()
    setUploading(false)
    setSelectedDocType('')
    setDocumentDate('')
  }, [token, selectedDocType, needsDate, documentDate, refrescar, t])

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: {
      'application/pdf': ['.pdf'],
      'image/*': ['.jpg', '.jpeg', '.png', '.tiff'],
      'application/msword': ['.doc'],
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx']
    },
    maxSize: MAX_BYTES,
    disabled: uploading || !selectedDocType || (needsDate && !documentDate)
  })

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">{t('portal.uploadTitle')}</h1>
        <p className="text-gray-600 mt-1">
          {esImportacion(expedition) ? t('portal.uploadSubtitleImport') : t('portal.uploadSubtitleExport')}
        </p>
      </div>

      {/* Document Type Selection */}
      <div className="card">
        <h2 className="text-lg font-semibold mb-4">{t('portal.selectDocType')}</h2>
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2">
          {documentTypes.map(type => (
            <button
              key={type.value}
              onClick={() => setSelectedDocType(type.value)}
              className={`p-3 rounded-lg border-2 text-sm font-medium transition-colors ${
                selectedDocType === type.value
                  ? 'border-luci bg-luci-light text-luci'
                  : 'border-gray-200 hover:border-gray-300 text-gray-700'
              }`}
            >
              {type.label}
            </button>
          ))}
        </div>
      </div>

      {/* Upload Area */}
      <div className="card">
        <h2 className="text-lg font-semibold mb-4">{t('portal.uploadFile')}</h2>

        {needsDate && (
          <div className="mb-4 md:w-1/2">
            <label className="label" htmlFor="portal-document-date">{t('portal.authDate')} *</label>
            <input
              id="portal-document-date"
              type="date"
              max={new Date().toISOString().slice(0, 10)}
              value={documentDate}
              onChange={(e) => setDocumentDate(e.target.value)}
              className="input"
            />
            <p className="mt-1 text-xs text-gray-500">{t('portal.authDateHint')}</p>
          </div>
        )}

        <div
          {...getRootProps()}
          className={`dropzone ${isDragActive ? 'dropzone-active' : ''} ${
            !selectedDocType || (needsDate && !documentDate) ? 'opacity-50 cursor-not-allowed' : ''
          }`}
        >
          <input {...getInputProps()} />

          {uploading ? (
            <div className="flex flex-col items-center">
              <ArrowPathIcon className="w-12 h-12 text-luci animate-spin mb-4" />
              <p className="text-gray-600">{t('portal.uploading')}</p>
            </div>
          ) : (
            <div className="flex flex-col items-center">
              <CloudArrowUpIcon className="w-16 h-16 text-gray-400 mb-4" />
              <p className="text-gray-700 font-medium">
                {selectedDocType
                  ? t('portal.dragFiles')
                  : t('portal.selectFirst')
                }
              </p>
              <p className="text-sm text-gray-500 mt-2">
                {t('portal.fileFormats')}
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Uploaded Files */}
      {uploadedFiles.length > 0 && (
        <div className="card">
          <h2 className="text-lg font-semibold mb-4">{t('portal.uploadedFiles')}</h2>
          <div className="space-y-2">
            {uploadedFiles.map((file, index) => (
              <div
                key={index}
                className={`flex items-center gap-3 p-3 rounded-lg ${
                  file.status === 'success' ? 'bg-green-50' : 'bg-red-50'
                }`}
              >
                {file.status === 'success' ? (
                  <CheckCircleIcon className="w-5 h-5 text-green-500" />
                ) : (
                  <XMarkIcon className="w-5 h-5 text-red-500" />
                )}
                <DocumentIcon className="w-5 h-5 text-gray-400" />
                <div className="flex-1">
                  <p className="font-medium text-sm">{file.name}</p>
                  <p className="text-xs text-gray-500">
                    {documentTypes.find(t => t.value === file.type)?.label}
                  </p>
                </div>
                <span className={`text-xs ${
                  file.status === 'success' ? 'text-green-600' : 'text-red-600'
                }`}>
                  {file.status === 'success' ? t('portal.uploaded') : t('common.error')}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Checklist */}
      <div className="card">
        <h2 className="text-lg font-semibold mb-4">{t('portal.docChecklist')}</h2>
        <div className="space-y-2">
          {expedition?.documentChecklist && documentosParaElCliente(expedition).map((doc, index) => (
            <div
              key={index}
              className={`flex items-center gap-3 p-3 rounded-lg ${
                doc.received ? 'bg-green-50' : 'bg-gray-50'
              }`}
            >
              {doc.received ? (
                <CheckCircleIcon className="w-5 h-5 text-green-500" />
              ) : (
                <div className="w-5 h-5 border-2 border-gray-300 rounded-full" />
              )}
              <span className={doc.received ? 'text-green-700' : 'text-gray-700'}>
                {doc.documentName}
                {doc.coveredByPrevious && (
                  <span className="block text-xs text-green-600">
                    {t('portal.authValidFromPrevious', {
                      date: doc.validUntil ? new Date(doc.validUntil).toLocaleDateString('es-ES') : '—'
                    })}
                  </span>
                )}
              </span>
              {doc.required && (
                <span className={`text-xs ml-auto ${doc.received ? 'text-green-600' : 'text-red-500'}`}>
                  {doc.required ? t('common.required') : t('common.optional')}
                </span>
              )}
            </div>
          )) || (
            <p className="text-gray-500 text-sm">{t('portal.loadingChecklist')}</p>
          )}
        </div>
      </div>

      {/* Help */}
      <div className="card bg-blue-50 border-blue-200">
        <h3 className="font-semibold text-blue-900 mb-2">{t('portal.needHelp')}</h3>
        <p className="text-sm text-blue-800">
          {t('portal.helpText')}
        </p>
      </div>
    </div>
  )
}
