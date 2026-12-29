import React, { useEffect, useState, useCallback } from 'react';
import {
  FileCode2,
  FolderOpen,
  HardDrive,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  DriveAuthError,
  deleteDriveFile,
  listDriveMetadataFiles,
  listDriveSoFiles,
  listSavedDumps,
} from '../lib/drive';
import type { DriveFile } from '../lib/drive';
import { formatBytes } from '../lib/codeGenerator';
import { ConfirmModal } from './ConfirmModal';

interface DriveModalProps {
  open: boolean;
  token: string;
  initialTab?: 'so' | 'metadata' | 'dumps';
  onClose: () => void;
  onOpenSoFile: (file: DriveFile) => Promise<void>;
  onOpenMetadataFile?: (file: DriveFile) => Promise<void>;
  onOpenSavedDump: (file: DriveFile) => Promise<void>;
  onAuthExpired: () => void;
}

export const DriveModal: React.FC<DriveModalProps> = ({
  open,
  token,
  initialTab = 'so',
  onClose,
  onOpenSoFile,
  onOpenMetadataFile,
  onOpenSavedDump,
  onAuthExpired,
}) => {
  const [tab, setTab] = useState<'so' | 'metadata' | 'dumps'>(initialTab);
  const [search, setSearch] = useState('');
  const [files, setFiles] = useState<DriveFile[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<DriveFile | null>(null);
  const [deleting, setDeleting] = useState(false);

  const fetchFiles = useCallback(async () => {
    if (!open || !token) return;
    setLoading(true);
    setError(null);
    try {
      const result =
        tab === 'so'
          ? await listDriveSoFiles(token, search)
          : tab === 'metadata'
            ? await listDriveMetadataFiles(token, search)
            : await listSavedDumps(token);
      setFiles(result);
    } catch (err) {
      if (err instanceof DriveAuthError) {
        onAuthExpired();
        return;
      }
      setError(err instanceof Error ? err.message : 'Не удалось загрузить список файлов.');
    } finally {
      setLoading(false);
    }
  }, [open, token, tab, search, onAuthExpired]);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
    }
  }, [open, initialTab]);

  useEffect(() => {
    if (open) {
      fetchFiles();
    }
  }, [open, tab, fetchFiles]);

  const handleOpen = async (file: DriveFile) => {
    setOpeningId(file.id);
    setError(null);
    try {
      if (tab === 'so') {
        await onOpenSoFile(file);
      } else if (tab === 'metadata' && onOpenMetadataFile) {
        await onOpenMetadataFile(file);
      } else {
        await onOpenSavedDump(file);
      }
      onClose();
    } catch (err) {
      if (err instanceof DriveAuthError) {
        onAuthExpired();
        return;
      }
      setError(err instanceof Error ? err.message : 'Не удалось открыть файл.');
    } finally {
      setOpeningId(null);
    }
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    setError(null);
    try {
      await deleteDriveFile(token, pendingDelete.id);
      setFiles((prev) => prev.filter((f) => f.id !== pendingDelete.id));
      setPendingDelete(null);
    } catch (err) {
      if (err instanceof DriveAuthError) {
        onAuthExpired();
        return;
      }
      setError(err instanceof Error ? err.message : 'Не удалось удалить файл.');
    } finally {
      setDeleting(false);
    }
  };

  if (!open) return null;

  return (
    <>
      <div
        className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 px-4 py-6"
        role="dialog"
        aria-modal="true"
        aria-labelledby="drive-modal-title"
      >
        <div className="w-full max-w-2xl max-h-[85vh] flex flex-col bg-[#13161C] border border-[#2F3748] rounded-xl overflow-hidden shadow-2xl">
          <div className="px-5 py-4 border-b border-[#232936] flex items-center justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <HardDrive className="w-5 h-5 text-[#3B82F6]" />
              <h2 id="drive-modal-title" className="font-display text-base font-semibold text-white">
                Файлы Google Drive
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="text-[#64748B] hover:text-white p-1.5 rounded-md transition-colors"
              aria-label="Закрыть"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="px-5 py-3 border-b border-[#232936] flex flex-wrap items-center justify-between gap-3 bg-[#101319]">
            <div className="flex items-center gap-1 p-1 bg-[#191D26] rounded-lg overflow-x-auto">
              <button
                type="button"
                onClick={() => setTab('so')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  tab === 'so'
                    ? 'bg-[#283142] text-white'
                    : 'text-[#94A3B8] hover:text-white'
                }`}
              >
                Библиотеки .so
              </button>
              {onOpenMetadataFile && (
                <button
                  type="button"
                  onClick={() => setTab('metadata')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    tab === 'metadata'
                      ? 'bg-[#283142] text-white'
                      : 'text-[#94A3B8] hover:text-white'
                  }`}
                >
                  Метадата (.dat)
                </button>
              )}
              <button
                type="button"
                onClick={() => setTab('dumps')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  tab === 'dumps'
                    ? 'bg-[#283142] text-white'
                    : 'text-[#94A3B8] hover:text-white'
                }`}
              >
                Сохранённые дампы
              </button>
            </div>

            <div className="flex items-center gap-2 flex-1 min-w-[200px] max-w-xs">
              {(tab === 'so' || tab === 'metadata') && (
                <form
                  className="relative flex-1"
                  onSubmit={(e) => {
                    e.preventDefault();
                    fetchFiles();
                  }}
                >
                  <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Поиск по имени..."
                    className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#0C0E12] border border-[#232936] focus:border-[#3B82F6] focus:outline-none rounded-md text-[#E6E9EF] placeholder:text-[#64748B]"
                  />
                </form>
              )}
              <button
                type="button"
                onClick={fetchFiles}
                disabled={loading}
                className="p-1.5 text-[#94A3B8] hover:text-white bg-[#191D26] hover:bg-[#232936] border border-[#232936] rounded-md transition-colors disabled:opacity-50"
                title="Обновить"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-auto min-h-[280px]">
            {error && (
              <div className="m-4 p-3 rounded-lg bg-[#2A1418] border border-[#5C222B] text-xs text-[#FCA5A5]">
                {error}
              </div>
            )}

            {loading ? (
              <div className="p-4 space-y-2.5">
                {[0, 1, 2, 3].map((i) => (
                  <div
                    key={i}
                    className="h-12 rounded-lg bg-[#191D26] animate-pulse"
                  />
                ))}
              </div>
            ) : files.length === 0 ? (
              <div className="py-16 px-6 text-center space-y-2">
                <FolderOpen className="w-8 h-8 text-[#475569] mx-auto" />
                <div className="text-sm font-medium text-[#CBD5E1]">
                  {tab === 'so'
                    ? 'Файлы .so в Google Drive не найдены'
                    : tab === 'metadata'
                      ? 'Файлы global-metadata.dat не найдены'
                      : 'Сохранённых дампов пока нет'}
                </div>
                <p className="text-xs text-[#64748B] max-w-sm mx-auto">
                  {tab === 'so'
                    ? 'Загрузите .so библиотеку на ваш Google Drive или используйте поиск по другому имени файла.'
                    : tab === 'metadata'
                      ? 'Загрузите global-metadata.dat (Unity IL2CPP) на ваш Google Drive или найдите файл по имени.'
                      : 'Откройте любую .so библиотеку и нажмите «Сохранить в Drive», чтобы сохранить дамп.'}
                </p>
              </div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#232936] text-[11px] font-medium text-[#64748B]">
                    <th className="py-2.5 px-5">Имя файла</th>
                    <th className="py-2.5 px-3 text-right">Размер</th>
                    <th className="py-2.5 px-3 text-right">Изменён</th>
                    <th className="py-2.5 px-5 text-right">Действия</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1C212C]">
                  {files.map((file) => {
                    const sizeNum = file.size ? Number(file.size) : 0;
                    const dateStr = file.modifiedTime
                      ? new Date(file.modifiedTime).toLocaleDateString('ru-RU')
                      : '—';
                    return (
                      <tr key={file.id} className="hover:bg-[#191D26] transition-colors">
                        <td className="py-2.5 px-5">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <FileCode2 className="w-4 h-4 text-[#60A5FA] shrink-0" />
                            <span className="font-mono text-xs text-[#E6E9EF] truncate max-w-[260px]">
                              {file.name}
                            </span>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-xs text-[#94A3B8] tabular-nums whitespace-nowrap">
                          {sizeNum > 0 ? formatBytes(sizeNum) : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-xs text-[#64748B] tabular-nums whitespace-nowrap">
                          {dateStr}
                        </td>
                        <td className="py-2.5 px-5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleOpen(file)}
                              disabled={openingId !== null}
                              className="px-3 py-1 text-xs font-medium text-white bg-[#3B82F6] hover:bg-[#2563EB] rounded-md transition-colors disabled:opacity-50"
                            >
                              {openingId === file.id ? 'Загрузка...' : 'Открыть'}
                            </button>
                            {tab === 'dumps' && (
                              <button
                                type="button"
                                onClick={() => setPendingDelete(file)}
                                disabled={openingId !== null}
                                className="p-1.5 text-[#94A3B8] hover:text-[#F87171] hover:bg-[#2A1418] rounded-md transition-colors"
                                title="Удалить из Drive"
                                aria-label={`Удалить ${file.name}`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>

      <ConfirmModal
        open={Boolean(pendingDelete)}
        title="Удалить файл из Google Drive?"
        description={
          pendingDelete
            ? `Вы уверены, что хотите безвозвратно удалить «${pendingDelete.name}» из вашего Google Drive? Это действие нельзя отменить.`
            : ''
        }
        confirmLabel="Удалить"
        variant="danger"
        busy={deleting}
        onConfirm={confirmDelete}
        onCancel={() => setPendingDelete(null)}
      />
    </>
  );
};
