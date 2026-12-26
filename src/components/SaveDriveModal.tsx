import React, { useEffect, useState } from 'react';
import { HardDrive, X } from 'lucide-react';
import { DriveAuthError, listSavedDumps, saveDumpToDrive, updateDumpInDrive } from '../lib/drive';
import type { DriveFile } from '../lib/drive';
import { ConfirmModal } from './ConfirmModal';

interface SaveDriveModalProps {
  open: boolean;
  token: string;
  defaultFileName: string;
  content: string;
  mimeType: string;
  sourceLibrary: string;
  onClose: () => void;
  onSaved: (file: DriveFile) => void;
  onAuthExpired: () => void;
}

export const SaveDriveModal: React.FC<SaveDriveModalProps> = ({
  open,
  token,
  defaultFileName,
  content,
  mimeType,
  sourceLibrary,
  onClose,
  onSaved,
  onAuthExpired,
}) => {
  const [fileName, setFileName] = useState(defaultFileName);
  const [existingDumps, setExistingDumps] = useState<DriveFile[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [overwriteTarget, setOverwriteTarget] = useState<DriveFile | null>(null);

  useEffect(() => {
    if (!open) return;
    setFileName(defaultFileName);
    setError(null);
    setOverwriteTarget(null);
    listSavedDumps(token)
      .then(setExistingDumps)
      .catch((err) => {
        if (err instanceof DriveAuthError) onAuthExpired();
      });
  }, [open, defaultFileName, token, onAuthExpired]);

  const executeSave = async (targetToOverwrite: DriveFile | null) => {
    setSaving(true);
    setError(null);
    try {
      const saved = targetToOverwrite
        ? await updateDumpInDrive(token, targetToOverwrite.id, content, mimeType)
        : await saveDumpToDrive(token, fileName.trim(), content, mimeType, sourceLibrary);
      setOverwriteTarget(null);
      onSaved(saved);
      onClose();
    } catch (err) {
      if (err instanceof DriveAuthError) {
        onAuthExpired();
        return;
      }
      setError(err instanceof Error ? err.message : 'Не удалось сохранить файл в Google Drive.');
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = fileName.trim();
    if (!cleaned) {
      setError('Укажите имя файла.');
      return;
    }
    const duplicate = existingDumps.find((f) => f.name === cleaned);
    if (duplicate) {
      setOverwriteTarget(duplicate);
      return;
    }
    executeSave(null);
  };

  if (!open) return null;

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="save-drive-title"
      >
        <div className="w-full max-w-md bg-[#13161C] border border-[#2F3748] rounded-xl p-6 shadow-2xl">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <HardDrive className="w-5 h-5 text-[#3B82F6]" />
              <h3 id="save-drive-title" className="font-display text-base font-semibold text-white">
                Сохранить в Google Drive
              </h3>
            </div>
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="text-[#64748B] hover:text-white p-1 rounded"
              aria-label="Закрыть"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <p className="text-xs text-[#94A3B8] mt-2 leading-relaxed">
            Файл будет сохранён в папку <span className="font-mono text-[#E6E9EF]">SO Dumps</span> на вашем Google Drive.
          </p>

          <form onSubmit={handleSubmit} className="mt-4 space-y-4">
            <div>
              <label htmlFor="drive-filename" className="block text-xs font-medium text-[#CBD5E1] mb-1.5">
                Имя файла
              </label>
              <input
                id="drive-filename"
                type="text"
                value={fileName}
                onChange={(e) => setFileName(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono bg-[#0C0E12] border border-[#2F3748] focus:border-[#3B82F6] focus:outline-none rounded-lg text-[#E6E9EF]"
              />
            </div>

            {error && (
              <div className="p-2.5 rounded-lg bg-[#2A1418] border border-[#5C222B] text-xs text-[#FCA5A5]">
                {error}
              </div>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={onClose}
                disabled={saving}
                className="px-4 py-2 text-xs font-medium text-[#CBD5E1] bg-[#191D26] hover:bg-[#232936] border border-[#2F3748] rounded-lg transition-colors"
              >
                Отмена
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-xs font-medium text-white bg-[#3B82F6] hover:bg-[#2563EB] rounded-lg transition-colors disabled:opacity-50"
              >
                {saving ? 'Сохранение...' : 'Сохранить'}
              </button>
            </div>
          </form>
        </div>
      </div>

      <ConfirmModal
        open={Boolean(overwriteTarget)}
        title="Перезаписать существующий файл?"
        description={
          overwriteTarget
            ? `В папке «SO Dumps» уже существует файл «${overwriteTarget.name}». Заменить его содержимое новым дампом?`
            : ''
        }
        confirmLabel="Перезаписать"
        variant="primary"
        busy={saving}
        onConfirm={() => executeSave(overwriteTarget)}
        onCancel={() => setOverwriteTarget(null)}
      />
    </>
  );
};
