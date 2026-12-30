import { useEffect, useState } from 'react';
import { ExternalLink, Paperclip, Trash2, Upload } from 'lucide-react';
import { isDropboxConnected, subscribeDropboxStatus, uploadDropboxAttachment } from '@/src/services/dropbox';
import { extractFirestoreError } from '@/src/services/firestoreHelpers';
import { useToast } from '@/src/context/ToastContext';
import type { DropboxAttachment } from '@/src/types/ea';

export const ALLOWED_ATTACHMENT_ACCEPT = '.pdf,.png,.jpg,.jpeg,.webp,.xml,.xls,.xlsx,.csv';

interface AttachmentsPanelProps {
  label?: string;
  folderPath: string;
  uploadedByEmail: string;
  attachments: DropboxAttachment[];
  onChange: (next: DropboxAttachment[]) => void;
  /** Si se provee, también permite subir de inmediato y notificar el cambio persistido */
  prefix?: string;
  /** Cuando aún no existe el registro, permite encolar archivos locales y subirlos al guardar */
  pendingFiles?: File[];
  onPendingFilesChange?: (files: File[]) => void;
  deferUpload?: boolean;
  compact?: boolean;
}

function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return new Intl.DateTimeFormat('es-MX', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(d);
}

export function AttachmentsPanel({
  label = 'Archivos adjuntos (Dropbox)',
  folderPath,
  uploadedByEmail,
  attachments,
  onChange,
  prefix,
  pendingFiles,
  onPendingFilesChange,
  deferUpload = false,
  compact = false,
}: AttachmentsPanelProps) {
  const { toast } = useToast();
  const [connected, setConnected] = useState<boolean>(() => isDropboxConnected());
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    return subscribeDropboxStatus(setConnected);
  }, []);

  const handleFileSelect = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const selected = Array.from(files);

    if (deferUpload && onPendingFilesChange) {
      onPendingFilesChange([...(pendingFiles || []), ...selected]);
      return;
    }

    if (!connected) {
      toast('Conecta tu cuenta de Dropbox en el módulo Dropbox para adjuntar archivos.', 'error');
      return;
    }

    setUploading(true);
    try {
      const uploaded: DropboxAttachment[] = [];
      for (const file of selected) {
        const att = await uploadDropboxAttachment(folderPath, file, uploadedByEmail, prefix);
        uploaded.push(att);
      }
      onChange([...attachments, ...uploaded]);
      toast(
        uploaded.length === 1
          ? `Adjunto subido a Dropbox: ${uploaded[0].name}`
          : `${uploaded.length} adjuntos subidos a Dropbox.`,
        'success',
      );
    } catch (err) {
      toast(extractFirestoreError(err), 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleRemoveExisting = (idx: number) => {
    onChange(attachments.filter((_, i) => i !== idx));
  };

  const handleRemovePending = (idx: number) => {
    if (!onPendingFilesChange || !pendingFiles) return;
    onPendingFilesChange(pendingFiles.filter((_, i) => i !== idx));
  };

  return (
    <div className={compact ? 'space-y-2' : 'border-t border-[#E5E5E5] dark:border-[#2B2B2B] pt-3 space-y-2.5'}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="ea-label !mb-0 flex items-center gap-1.5">
            <Paperclip className="w-3 h-3" />
            <span>{label}</span>
          </p>
          {!compact && (
            <p className="font-mono text-[10px] text-[#7A7A7A] dark:text-[#8A8A8A] truncate max-w-md mt-0.5">
              {folderPath}
            </p>
          )}
        </div>

        <label
          className={`ea-btn-secondary !py-1.5 !px-2.5 text-xs ${
            uploading || (!deferUpload && !connected)
              ? 'opacity-50 pointer-events-none'
              : 'cursor-pointer'
          }`}
        >
          <Upload className="w-3.5 h-3.5" />
          <span>
            {uploading ? 'Subiendo…' : 'Adjuntar archivo'}
          </span>
          <input
            type="file"
            multiple
            accept={ALLOWED_ATTACHMENT_ACCEPT}
            className="hidden"
            disabled={uploading || (!deferUpload && !connected)}
            onChange={(e) => {
              void handleFileSelect(e.target.files);
              e.target.value = '';
            }}
          />
        </label>
      </div>

      {!connected && (
        <p className="text-[11px] text-[#A8544E] dark:text-[#DA8C86]">
          Dropbox desconectado: conecta tu cuenta en el módulo Dropbox para subir archivos.
        </p>
      )}

      {attachments.length > 0 && (
        <ul className="divide-y divide-[#EAEAEA] dark:divide-[#2A2A2A] border border-[#E5E5E5] dark:border-[#2B2B2B] bg-[#FAFAFA] dark:bg-[#181818]">
          {attachments.map((att, idx) => (
            <li key={`${att.dropboxPath}-${idx}`} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
              <div className="min-w-0">
                <div className="font-medium truncate text-[#1A1A1A] dark:text-[#F2F2F2]">
                  {att.name}
                </div>
                <div className="font-mono text-[10px] text-[#7A7A7A] dark:text-[#8A8A8A] truncate">
                  {formatShortDate(att.uploadedAt)} · {att.uploadedByEmail}
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {att.dropboxUrl && (
                  <a
                    href={att.dropboxUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="ea-btn-secondary !px-2 !py-1 text-[11px] inline-flex"
                    title="Abrir en Dropbox"
                  >
                    <ExternalLink className="w-3 h-3" />
                    <span>Abrir</span>
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => handleRemoveExisting(idx)}
                  className="p-1 text-[#7A7A7A] hover:text-[#A8544E] cursor-pointer"
                  title="Quitar de este registro"
                  aria-label="Quitar adjunto"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {pendingFiles && pendingFiles.length > 0 && (
        <ul className="divide-y divide-[#EAEAEA] dark:divide-[#2A2A2A] border border-dashed border-[#C8C8C8] dark:border-[#3D3D3D] bg-[#F7F7F7] dark:bg-[#1B1B1B]">
          {pendingFiles.map((file, idx) => (
            <li key={`${file.name}-${idx}`} className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs">
              <span className="truncate font-mono text-[11px]">
                Pendiente de subir: {file.name}
              </span>
              <button
                type="button"
                onClick={() => handleRemovePending(idx)}
                className="p-1 text-[#7A7A7A] hover:text-[#A8544E] cursor-pointer"
                aria-label="Quitar archivo pendiente"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}

      {attachments.length === 0 && (!pendingFiles || pendingFiles.length === 0) && (
        <p className="text-[11px] text-[#7A7A7A] dark:text-[#8A8A8A]">
          PDF, imágenes, XML o Excel (.xls, .xlsx, .csv).
        </p>
      )}
    </div>
  );
}
