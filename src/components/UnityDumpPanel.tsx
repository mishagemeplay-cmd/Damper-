import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Database,
  Download,
  FileCode2,
  HardDrive,
  Play,
  Search,
  Upload,
} from 'lucide-react';
import type { ParsedElf } from '../lib/elfParser';
import { downloadTextFile, formatBytes } from '../lib/codeGenerator';
import { generateIl2CppDumpCs } from '../lib/il2cppParser';
import type { MetadataPreviewInfo, ParsedIl2CppDump } from '../lib/il2cppParser';
import { CodeViewer } from './CodeViewer';

interface UnityDumpPanelProps {
  elf: ParsedElf | null;
  metadataPreview: MetadataPreviewInfo | null;
  il2cppDump: ParsedIl2CppDump | null;
  parsingSo: boolean;
  parsingMeta: boolean;
  generating: boolean;
  error: string | null;
  onPickSoLocal: () => void;
  onPickMetaLocal: () => void;
  onPickSoDrive?: () => void;
  onPickMetaDrive?: () => void;
  onGenerate: () => void;
  onSaveToDrive?: (fileName: string, content: string) => void;
  onNotify?: (msg: string) => void;
}

const TYPES_PAGE_SIZE = 50;

export const UnityDumpPanel: React.FC<UnityDumpPanelProps> = ({
  elf,
  metadataPreview,
  il2cppDump,
  parsingSo,
  parsingMeta,
  generating,
  error,
  onPickSoLocal,
  onPickMetaLocal,
  onPickSoDrive,
  onPickMetaDrive,
  onGenerate,
  onSaveToDrive,
  onNotify,
}) => {
  const [selectedImage, setSelectedImage] = useState<string>('');
  const [viewMode, setViewMode] = useState<'code' | 'classes'>('code');
  const [classQuery, setClassQuery] = useState('');
  const [classPage, setClassPage] = useState(0);

  const canGenerate = Boolean(elf && metadataPreview?.isValid && !generating);

  const dumpCsCode = useMemo(() => {
    if (!il2cppDump) return '';
    return generateIl2CppDumpCs(il2cppDump, {
      imageFilter: selectedImage || null,
      includeHeaderBanner: true,
    });
  }, [il2cppDump, selectedImage]);

  const filteredTypes = useMemo(() => {
    if (!il2cppDump) return [];
    const q = classQuery.trim().toLowerCase();
    return il2cppDump.types.filter((t) => {
      if (selectedImage && t.imageName !== selectedImage) return false;
      if (!q) return true;
      if (
        t.displayName.toLowerCase().includes(q) ||
        t.namespace.toLowerCase().includes(q) ||
        t.imageName.toLowerCase().includes(q)
      ) {
        return true;
      }
      return t.methods.some((m) => m.name.toLowerCase().includes(q));
    });
  }, [il2cppDump, selectedImage, classQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredTypes.length / TYPES_PAGE_SIZE));
  const safePage = Math.min(classPage, totalPages - 1);
  const pageItems = filteredTypes.slice(
    safePage * TYPES_PAGE_SIZE,
    (safePage + 1) * TYPES_PAGE_SIZE
  );

  const downloadFileName = selectedImage
    ? `dump_${selectedImage.replace(/\.dll$/i, '')}.cs`
    : 'dump.cs';

  const handleDownload = () => {
    if (!dumpCsCode) return;
    downloadTextFile(downloadFileName, dumpCsCode, 'text/plain');
    onNotify?.(`Скачивание ${downloadFileName}...`);
  };

  return (
    <div className="space-y-5">
      {/* Required dual-file cards for Unity IL2CPP */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Slot 1: libil2cpp.so */}
        <div
          className={`rounded-xl border p-5 transition-colors ${
            elf
              ? 'bg-[#11191E] border-[#1F4A3A]'
              : 'bg-[#11141B] border-[#2F3748] border-dashed'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-lg bg-[#191D26] border border-[#232936] flex items-center justify-center shrink-0">
                {elf ? (
                  <CheckCircle2 className="w-4 h-4 text-[#4ADE80]" />
                ) : (
                  <FileCode2 className="w-4 h-4 text-[#60A5FA]" />
                )}
              </div>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-white">1. Библиотека (libil2cpp.so)</div>
                <div className="text-xs text-[#94A3B8] truncate">
                  {elf
                    ? `${elf.header.fileName} · ${formatBytes(elf.header.fileSize)}`
                    : 'Обязательный файл .so из lib/arm64-v8a'}
                </div>
              </div>
            </div>
            {parsingSo && (
              <div className="w-4 h-4 border-2 border-[#2F3748] border-t-[#3B82F6] rounded-full animate-spin shrink-0 mt-1" />
            )}
          </div>

          {elf && (
            <div className="mt-3 text-[11px] font-mono text-[#94A3B8] tabular-nums">
              {elf.header.elfClass} · {elf.header.machine} · Секций: {elf.sections.length}
            </div>
          )}

          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={parsingSo}
              onClick={onPickSoLocal}
              className="px-3.5 py-2 text-xs font-medium text-white bg-[#3B82F6] hover:bg-[#2563EB] rounded-md inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{elf ? 'Заменить libil2cpp.so' : 'Выбрать libil2cpp.so'}</span>
            </button>
            {onPickSoDrive && (
              <button
                type="button"
                disabled={parsingSo}
                onClick={onPickSoDrive}
                className="px-3.5 py-2 text-xs font-medium text-[#E6E9EF] bg-[#191D26] hover:bg-[#232936] border border-[#2F3748] rounded-md inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <HardDrive className="w-3.5 h-3.5 text-[#60A5FA]" />
                <span>Из Drive</span>
              </button>
            )}
          </div>
        </div>

        {/* Slot 2: global-metadata.dat */}
        <div
          className={`rounded-xl border p-5 transition-colors ${
            metadataPreview?.isValid
              ? 'bg-[#11191E] border-[#1F4A3A]'
              : 'bg-[#11141B] border-[#2F3748] border-dashed'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-lg bg-[#191D26] border border-[#232936] flex items-center justify-center shrink-0">
                {metadataPreview?.isValid ? (
                  <CheckCircle2 className="w-4 h-4 text-[#4ADE80]" />
                ) : (
                  <Database className="w-4 h-4 text-[#60A5FA]" />
                )}
              </div>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-white">2. Метадата (global-metadata.dat)</div>
                <div className="text-xs text-[#94A3B8] truncate">
                  {metadataPreview
                    ? `${metadataPreview.fileName} · ${formatBytes(metadataPreview.fileSize)}`
                    : 'Обязательный файл из assets/bin/Data/Managed/Metadata'}
                </div>
              </div>
            </div>
            {parsingMeta && (
              <div className="w-4 h-4 border-2 border-[#2F3748] border-t-[#3B82F6] rounded-full animate-spin shrink-0 mt-1" />
            )}
          </div>

          {metadataPreview && (
            <div className="mt-3 text-[11px] font-mono text-[#94A3B8] tabular-nums">
              {metadataPreview.layoutLabel} · Images: {metadataPreview.imagesCount} · Типы:{' '}
              {metadataPreview.typesCount} · Методы: {metadataPreview.methodsCount}
            </div>
          )}

          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={parsingMeta}
              onClick={onPickMetaLocal}
              className="px-3.5 py-2 text-xs font-medium text-white bg-[#3B82F6] hover:bg-[#2563EB] rounded-md inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>
                {metadataPreview ? 'Заменить metadata' : 'Выбрать global-metadata.dat'}
              </span>
            </button>
            {onPickMetaDrive && (
              <button
                type="button"
                disabled={parsingMeta}
                onClick={onPickMetaDrive}
                className="px-3.5 py-2 text-xs font-medium text-[#E6E9EF] bg-[#191D26] hover:bg-[#232936] border border-[#2F3748] rounded-md inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <HardDrive className="w-3.5 h-3.5 text-[#60A5FA]" />
                <span>Из Drive</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Action / readiness bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl bg-[#13161C] border border-[#232936]">
        <div className="text-xs text-[#94A3B8]">
          {!elf && !metadataPreview && (
            <span>Загрузите оба файла Unity: <span className="font-mono text-[#E6E9EF]">libil2cpp.so</span> и <span className="font-mono text-[#E6E9EF]">global-metadata.dat</span>.</span>
          )}
          {elf && !metadataPreview && (
            <span className="text-[#FBBF24]">
              Осталось загрузить <span className="font-mono">global-metadata.dat</span> — для Unity нужны и либка, и метадата.
            </span>
          )}
          {!elf && metadataPreview && (
            <span className="text-[#FBBF24]">
              Осталось загрузить <span className="font-mono">libil2cpp.so</span> — для Unity нужны и либка, и метадата.
            </span>
          )}
          {elf && metadataPreview && !il2cppDump && (
            <span className="text-[#86EFAC]">
              Оба файла готовы. Нажмите «Собрать dump.cs», чтобы сопоставить классы, поля и RVA методов.
            </span>
          )}
          {il2cppDump && (
            <span className="text-[#86EFAC]">
              Готов Unity IL2CPP dump.cs · {il2cppDump.stats.typesCount} типов · {il2cppDump.stats.mappedMethodsCount} из {il2cppDump.stats.methodsCount} методов с RVA
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={onGenerate}
          disabled={!canGenerate}
          className="px-4 py-2 text-xs font-medium text-white bg-[#16A34A] hover:bg-[#15803D] rounded-md inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-40"
        >
          {generating ? (
            <div className="w-3.5 h-3.5 border-2 border-white/40 border-t-white rounded-full animate-spin" />
          ) : (
            <Play className="w-3.5 h-3.5" />
          )}
          <span>{generating ? 'Сборка dump.cs...' : il2cppDump ? 'Пересобрать dump.cs' : 'Собрать dump.cs'}</span>
        </button>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-[#2A1418] border border-[#5C222B] text-xs text-[#FCA5A5]">
          {error}
        </div>
      )}

      {il2cppDump && (
        <div className="space-y-4">
          {il2cppDump.warnings.length > 0 && (
            <div className="p-3.5 rounded-xl bg-[#241E12] border border-[#5C4920] space-y-1">
              {il2cppDump.warnings.map((w, idx) => (
                <div key={idx} className="flex items-start gap-2 text-xs text-[#FCD34D]">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          )}

          {/* Metrics */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-x-6 gap-y-3 pb-4 border-b border-[#1E2430]">
            <div>
              <div className="text-[11px] text-[#64748B]">Images (.dll)</div>
              <div className="font-mono text-lg font-semibold text-white tabular-nums mt-0.5">
                {il2cppDump.stats.imagesCount}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#64748B]">Типы / Классы</div>
              <div className="font-mono text-lg font-semibold text-white tabular-nums mt-0.5">
                {il2cppDump.stats.typesCount}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#64748B]">Методы</div>
              <div className="font-mono text-lg font-semibold text-white tabular-nums mt-0.5">
                {il2cppDump.stats.methodsCount}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#64748B]">С адресом RVA</div>
              <div className="font-mono text-lg font-semibold text-[#4ADE80] tabular-nums mt-0.5">
                {il2cppDump.stats.mappedMethodsCount}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#64748B]">Поля / Оффсеты</div>
              <div className="font-mono text-lg font-semibold text-white tabular-nums mt-0.5">
                {il2cppDump.stats.mappedFieldOffsetsCount}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#64748B]">CodeGenMod</div>
              <div className="font-mono text-lg font-semibold text-white tabular-nums mt-0.5">
                {il2cppDump.stats.codeGenModulesFound}/{il2cppDump.stats.imagesCount}
              </div>
            </div>
          </div>

          {/* Controls: assembly filter, view mode, download */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 p-1 bg-[#13161C] border border-[#232936] rounded-lg">
                <button
                  type="button"
                  onClick={() => setViewMode('code')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
                    viewMode === 'code' ? 'bg-[#232936] text-white' : 'text-[#94A3B8] hover:text-white'
                  }`}
                >
                  dump.cs
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('classes')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
                    viewMode === 'classes' ? 'bg-[#232936] text-white' : 'text-[#94A3B8] hover:text-white'
                  }`}
                >
                  Классы ({filteredTypes.length})
                </button>
              </div>

              <select
                value={selectedImage}
                onChange={(e) => {
                  setSelectedImage(e.target.value);
                  setClassPage(0);
                }}
                className="px-3 py-1.5 text-xs bg-[#13161C] border border-[#232936] focus:border-[#3B82F6] focus:outline-none rounded-md text-[#E6E9EF] max-w-[260px]"
              >
                <option value="">Все сборки ({il2cppDump.images.length})</option>
                {il2cppDump.images.map((img) => (
                  <option key={img.index} value={img.name}>
                    {img.name} ({img.typeCount})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleDownload}
                className="px-3.5 py-2 text-xs font-medium text-white bg-[#16A34A] hover:bg-[#15803D] rounded-md inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Скачать {downloadFileName}</span>
              </button>
              {onSaveToDrive && (
                <button
                  type="button"
                  onClick={() => onSaveToDrive(downloadFileName, dumpCsCode)}
                  className="px-3.5 py-2 text-xs font-medium text-white bg-[#3B82F6] hover:bg-[#2563EB] rounded-md inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <HardDrive className="w-3.5 h-3.5" />
                  <span>В Drive</span>
                </button>
              )}
            </div>
          </div>

          {viewMode === 'code' ? (
            <CodeViewer
              code={dumpCsCode}
              fileName={downloadFileName}
              language="csharp"
            />
          ) : (
            <div className="space-y-3">
              <div className="relative max-w-md">
                <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={classQuery}
                  onChange={(e) => {
                    setClassQuery(e.target.value);
                    setClassPage(0);
                  }}
                  placeholder="Поиск класса, namespace или метода..."
                  className="w-full pl-8 pr-3 py-2 text-xs bg-[#13161C] border border-[#232936] focus:border-[#3B82F6] focus:outline-none rounded-md text-[#E6E9EF] placeholder:text-[#64748B]"
                />
              </div>

              <div className="bg-[#0F1218] border border-[#232936] rounded-xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs font-mono">
                    <thead>
                      <tr className="bg-[#13161C] border-b border-[#232936] text-[11px] text-[#64748B] font-sans">
                        <th className="py-2.5 px-4">Index</th>
                        <th className="py-2.5 px-3">Сборка</th>
                        <th className="py-2.5 px-3">Тип</th>
                        <th className="py-2.5 px-3 text-right">Поля</th>
                        <th className="py-2.5 px-4 text-right">Методы</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1A202B]">
                      {pageItems.map((t) => (
                        <tr key={t.index} className="hover:bg-[#161B24]">
                          <td className="py-2 px-4 text-[#64748B] tabular-nums whitespace-nowrap">
                            {t.index}
                          </td>
                          <td className="py-2 px-3 text-[#94A3B8] whitespace-nowrap">
                            {t.imageName}
                          </td>
                          <td className="py-2 px-3 text-[#E6E9EF] break-all">
                            <span className="text-[#64748B]">
                              {t.namespace ? `${t.namespace}.` : ''}
                            </span>
                            {t.displayName}
                          </td>
                          <td className="py-2 px-3 text-right text-[#CBD5E1] tabular-nums whitespace-nowrap">
                            {t.fields.length}
                          </td>
                          <td className="py-2 px-4 text-right text-[#60A5FA] tabular-nums whitespace-nowrap">
                            {t.methods.length}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="px-4 py-2.5 bg-[#13161C] border-t border-[#232936] flex items-center justify-between text-xs text-[#64748B]">
                  <span className="tabular-nums">
                    Стр. {safePage + 1} / {totalPages} ({filteredTypes.length})
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={safePage === 0}
                      onClick={() => setClassPage((p) => Math.max(0, p - 1))}
                      className="p-1.5 rounded bg-[#191D26] text-[#CBD5E1] hover:bg-[#232936] disabled:opacity-40"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      disabled={safePage >= totalPages - 1}
                      onClick={() => setClassPage((p) => Math.min(totalPages - 1, p + 1))}
                      className="p-1.5 rounded bg-[#191D26] text-[#CBD5E1] hover:bg-[#232936] disabled:opacity-40"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
