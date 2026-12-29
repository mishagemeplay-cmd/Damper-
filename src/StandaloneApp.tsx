import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  Binary,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Download,
  FileCode2,
  Layers,
  Search,
  Type,
  Upload,
  X,
} from 'lucide-react';
import { parseElfBuffer } from './lib/elfParser';
import type { ParsedElf } from './lib/elfParser';
import {
  APP_AUTHOR,
  downloadTextFile,
  formatBytes,
  generateCSharpDump,
  generateJsonReport,
  generateReadableHeader,
} from './lib/codeGenerator';
import { detectEngineFromElf } from './lib/engines';
import type { EngineId } from './lib/engines';
import { parseUnityIl2Cpp, previewGlobalMetadata } from './lib/il2cppParser';
import type { MetadataPreviewInfo, ParsedIl2CppDump } from './lib/il2cppParser';
import { CodeViewer } from './components/CodeViewer';
import { HexViewer } from './components/HexViewer';
import { EngineSelector } from './components/EngineSelector';
import { UnityDumpPanel } from './components/UnityDumpPanel';

type Tab = 'code' | 'symbols' | 'sections' | 'strings' | 'hex';
type SymbolFilter = 'exports' | 'imports' | 'func' | 'object' | 'jni' | 'all';

const MAX_UPLOAD_BYTES = 120 * 1024 * 1024;
const SYM_PAGE_SIZE = 80;

export default function StandaloneApp() {
  const [engine, setEngine] = useState<EngineId>('unity');
  const [elf, setElf] = useState<ParsedElf | null>(null);
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);

  const [metadataBuffer, setMetadataBuffer] = useState<ArrayBuffer | null>(null);
  const [metadataFileName, setMetadataFileName] = useState<string>('');
  const [metadataPreview, setMetadataPreview] = useState<MetadataPreviewInfo | null>(null);
  const [parsingMeta, setParsingMeta] = useState(false);
  const [il2cppDump, setIl2cppDump] = useState<ParsedIl2CppDump | null>(null);
  const [generatingIl2cpp, setGeneratingIl2cpp] = useState(false);
  const [unityError, setUnityError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<Tab>('code');
  const [codeFormat, setCodeFormat] = useState<'h' | 'cs' | 'json'>('cs');
  const [includeInternal, setIncludeInternal] = useState(true);
  const [includeStrings, setIncludeStrings] = useState(true);
  const [downloadNotice, setDownloadNotice] = useState<string | null>(null);

  const [symFilter, setSymFilter] = useState<SymbolFilter>('exports');
  const [symQuery, setSymQuery] = useState('');
  const [symShowRaw, setSymShowRaw] = useState(false);
  const [symPage, setSymPage] = useState(0);

  const [strQuery, setStrQuery] = useState('');
  const [minStrLen, setMinStrLen] = useState(4);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const metaInputRef = useRef<HTMLInputElement | null>(null);

  const showNotice = useCallback((msg: string) => {
    setDownloadNotice(msg);
    setTimeout(() => setDownloadNotice((cur) => (cur === msg ? null : cur)), 3200);
  }, []);

  const handleMetadataFile = useCallback(
    (file: File | undefined) => {
      if (!file) return;
      setUnityError(null);
      setIl2cppDump(null);
      setParsingMeta(true);
      const reader = new FileReader();
      reader.onload = () => {
        requestAnimationFrame(() => {
          try {
            if (!(reader.result instanceof ArrayBuffer)) {
              throw new Error('Не удалось прочитать global-metadata.dat.');
            }
            const preview = previewGlobalMetadata(reader.result, file.name);
            setMetadataBuffer(reader.result);
            setMetadataFileName(file.name);
            setMetadataPreview(preview);
            setEngine('unity');
            showNotice(`Метадата загружена: v${preview.version} (${preview.typesCount} типов)`);
          } catch (err) {
            setMetadataBuffer(null);
            setMetadataPreview(null);
            setUnityError(
              err instanceof Error ? err.message : 'Ошибка разбора global-metadata.dat.'
            );
          } finally {
            setParsingMeta(false);
          }
        });
      };
      reader.onerror = () => {
        setParsingMeta(false);
        setUnityError('Не удалось прочитать global-metadata.dat.');
      };
      reader.readAsArrayBuffer(file);
    },
    [showNotice]
  );

  const handleFile = useCallback(
    (file: File | undefined) => {
      if (!file) return;
      if (file.name.toLowerCase().includes('metadata') || file.name.toLowerCase().endsWith('.dat')) {
        handleMetadataFile(file);
        return;
      }
      setParseError(null);
      setUnityError(null);
      setIl2cppDump(null);
      setParsing(true);
      const reader = new FileReader();
      reader.onload = () => {
        requestAnimationFrame(() => {
          try {
            if (!(reader.result instanceof ArrayBuffer)) {
              throw new Error('Не удалось прочитать файл.');
            }
            if (reader.result.byteLength > MAX_UPLOAD_BYTES) {
              throw new Error(`Файл превышает лимит ${formatBytes(MAX_UPLOAD_BYTES)}.`);
            }
            const parsed = parseElfBuffer(reader.result, file.name);
            setElf(parsed);
            setActiveTab('code');
            setCodeFormat('cs');
            setSymPage(0);
            const detected = detectEngineFromElf(parsed);
            if (engine === 'native' && detected !== 'native') {
              setEngine(detected);
            }
            if (detected === 'unity' && !metadataPreview) {
              showNotice('Для Unity также загрузите global-metadata.dat');
            }
          } catch (err) {
            setParseError(err instanceof Error ? err.message : 'Ошибка разбора файла.');
          } finally {
            setParsing(false);
          }
        });
      };
      reader.onerror = () => {
        setParsing(false);
        setParseError('Не удалось прочитать выбранный файл.');
      };
      reader.readAsArrayBuffer(file);
    },
    [engine, handleMetadataFile, metadataPreview, showNotice]
  );

  const handleGenerateUnityDump = useCallback(() => {
    if (!elf || !metadataBuffer) {
      setUnityError('Для Unity нужны оба файла: libil2cpp.so и global-metadata.dat.');
      return;
    }
    setUnityError(null);
    setGeneratingIl2cpp(true);
    requestAnimationFrame(() => {
      try {
        const result = parseUnityIl2Cpp(elf, metadataBuffer, metadataFileName || 'global-metadata.dat');
        setIl2cppDump(result);
        setActiveTab('code');
        showNotice(`Готов dump.cs: ${result.stats.typesCount} типов`);
      } catch (err) {
        setUnityError(err instanceof Error ? err.message : 'Ошибка сборки Unity dump.cs.');
      } finally {
        setGeneratingIl2cpp(false);
      }
    });
  }, [elf, metadataBuffer, metadataFileName, showNotice]);

  const headerCode = useMemo(
    () =>
      elf
        ? generateReadableHeader(elf, {
            includeInternal,
            includeStrings,
          })
        : '',
    [elf, includeInternal, includeStrings]
  );

  const csharpCode = useMemo(() => (elf ? generateCSharpDump(elf, engine) : ''), [elf, engine]);
  const jsonCode = useMemo(() => (elf ? generateJsonReport(elf) : ''), [elf]);

  const handleDownloadDampCs = useCallback(() => {
    if (!csharpCode) return;
    downloadTextFile('Damp.cs', csharpCode, 'text/plain');
    showNotice('Файл Damp.cs сохранён');
  }, [csharpCode]);

  const baseName = (elf?.header.fileName || 'library').replace(/\.so(\..*)?$/i, '');

  const filteredSymbols = useMemo(() => {
    if (!elf) return [];
    const q = symQuery.trim().toLowerCase();
    return elf.symbols.filter((s) => {
      if (symFilter === 'exports' && !s.isExport) return false;
      if (symFilter === 'imports' && !s.isImport) return false;
      if (symFilter === 'func' && s.type !== 'FUNC' && s.type !== 'GNU_IFUNC') return false;
      if (symFilter === 'object' && s.type !== 'OBJECT') return false;
      if (symFilter === 'jni' && !s.isJni) return false;
      if (!q) return true;
      return (
        s.demangled.toLowerCase().includes(q) ||
        s.rawName.toLowerCase().includes(q) ||
        s.value.toLowerCase().includes(q) ||
        s.section.toLowerCase().includes(q)
      );
    });
  }, [elf, symFilter, symQuery]);

  const symTotalPages = Math.max(1, Math.ceil(filteredSymbols.length / SYM_PAGE_SIZE));
  const safeSymPage = Math.min(symPage, symTotalPages - 1);
  const symPageItems = filteredSymbols.slice(
    safeSymPage * SYM_PAGE_SIZE,
    (safeSymPage + 1) * SYM_PAGE_SIZE
  );

  const filteredStrings = useMemo(() => {
    if (!elf) return [];
    const q = strQuery.trim().toLowerCase();
    return elf.strings.filter((s) => {
      if (s.length < minStrLen) return false;
      if (!q) return true;
      return s.value.toLowerCase().includes(q) || s.section.toLowerCase().includes(q);
    });
  }, [elf, strQuery, minStrLen]);

  return (
    <div className="min-h-screen bg-[#0C0E12] text-[#E6E9EF] flex flex-col">
      <header className="h-14 px-4 border-b border-[#232936] bg-[#101319] flex items-center justify-between gap-4 sticky top-0 z-30">
        <button
          type="button"
          onClick={() => {
            setElf(null);
            setIl2cppDump(null);
            setParseError(null);
          }}
          className="font-bold text-base tracking-tight text-white whitespace-nowrap shrink-0"
        >
          SO Dumper
        </button>

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="px-3.5 py-1.5 text-xs font-medium text-white bg-[#3B82F6] hover:bg-[#2563EB] rounded-md inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
        >
          <Upload className="w-3.5 h-3.5" />
          <span>Открыть .so</span>
        </button>
      </header>

      <input
        ref={fileInputRef}
        type="file"
        className="hidden"
        onChange={(e) => {
          handleFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      <input
        ref={metaInputRef}
        type="file"
        className="hidden"
        onChange={(e) => {
          handleMetadataFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      <main className="flex-1 px-4 py-5 max-w-6xl w-full mx-auto">
        {parseError && (
          <div className="mb-4 p-3.5 rounded-xl bg-[#2A1418] border border-[#5C222B] flex items-start justify-between gap-3">
            <div className="text-xs text-[#FCA5A5]">{parseError}</div>
            <button
              type="button"
              onClick={() => setParseError(null)}
              className="text-[#FCA5A5] shrink-0"
              aria-label="Закрыть"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {downloadNotice && (
          <div className="mb-4 px-3 py-2 rounded-lg bg-[#12261B] border border-[#1E4D33] text-xs text-[#86EFAC]">
            {downloadNotice}
          </div>
        )}

        {!elf || (engine === 'unity' && (!il2cppDump || activeTab === 'code')) ? (
          <div className="space-y-5">
            <div className="flex flex-col items-center gap-3 text-center">
              <h1 className="text-lg font-semibold text-white">Выберите движок</h1>
              <p className="text-xs text-[#94A3B8]">
                Для Unity (IL2CPP) нужны оба файла: <span className="font-mono text-[#E6E9EF]">libil2cpp.so</span> и <span className="font-mono text-[#E6E9EF]">global-metadata.dat</span>.
              </p>
              <EngineSelector selected={engine} onSelect={setEngine} />
            </div>

            {engine === 'unity' ? (
              <div className="space-y-4">
                <UnityDumpPanel
                  elf={elf}
                  metadataPreview={metadataPreview}
                  il2cppDump={il2cppDump}
                  parsingSo={parsing}
                  parsingMeta={parsingMeta}
                  generating={generatingIl2cpp}
                  error={unityError}
                  onPickSoLocal={() => fileInputRef.current?.click()}
                  onPickMetaLocal={() => metaInputRef.current?.click()}
                  onGenerate={handleGenerateUnityDump}
                  onNotify={showNotice}
                />

                {elf && (
                  <div className="flex items-center gap-1 border-b border-[#232936] overflow-x-auto pt-1">
                    {[
                      { id: 'code' as const, label: 'dump.cs', icon: FileCode2 },
                      { id: 'symbols' as const, label: `Символы (${elf.stats.totalSymbols})`, icon: Layers },
                      { id: 'sections' as const, label: 'Секции', icon: Cpu },
                      { id: 'strings' as const, label: 'Строки', icon: Type },
                      { id: 'hex' as const, label: 'Hex', icon: Binary },
                    ].map((t) => {
                      const Icon = t.icon;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setActiveTab(t.id)}
                          className={`px-3 py-2 text-xs font-medium inline-flex items-center gap-1.5 border-b-2 whitespace-nowrap shrink-0 -mb-px ${
                            activeTab === t.id
                              ? 'border-[#3B82F6] text-white'
                              : 'border-transparent text-[#94A3B8]'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5" />
                          <span>{t.label}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              <div className="flex items-center justify-center py-4">
                <div className="w-full max-w-md rounded-xl border border-dashed border-[#2F3748] bg-[#11141B] p-8 text-center">
                  <div className="w-12 h-12 rounded-xl bg-[#191D26] border border-[#232936] flex items-center justify-center mx-auto mb-4">
                    {parsing ? (
                      <div className="w-5 h-5 border-2 border-[#2F3748] border-t-[#3B82F6] rounded-full animate-spin" />
                    ) : (
                      <Upload className="w-5 h-5 text-[#60A5FA]" />
                    )}
                  </div>
                  <h2 className="text-lg font-semibold text-white">
                    {parsing
                      ? 'Разбор .so файла...'
                      : engine === 'unreal'
                        ? 'Загрузите libUE4.so / libUnreal.so'
                        : engine === 'godot'
                          ? 'Загрузите libgodot_android.so'
                          : 'Загрузите .so библиотеку'}
                  </h2>
                  <p className="text-xs text-[#94A3B8] mt-2 leading-relaxed">
                    {engine === 'unreal'
                      ? 'Выделяет маркеры GNames, FNamePool, GUObjectArray, GWorld и собирает дамп в формате dump.cs.'
                      : engine === 'godot'
                        ? 'Выделяет ClassDB, GDScript, Variant и нативные биндинги с RVA и Offset.'
                        : 'Полный офлайн-разбор ELF32/ELF64 прямо на телефоне: секции, сегменты, релокации, деманглинг C++ / JNI и dump.cs / .h.'}
                  </p>
                  <button
                    type="button"
                    disabled={parsing}
                    onClick={() => fileInputRef.current?.click()}
                    className="mt-6 w-full py-2.5 text-xs font-medium text-white bg-[#3B82F6] hover:bg-[#2563EB] rounded-lg inline-flex items-center justify-center gap-2 disabled:opacity-50"
                  >
                    <Upload className="w-4 h-4" />
                    <span>Выбрать файл .so</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <EngineSelector selected={engine} onSelect={setEngine} compact />
              {engine === 'unity' && (
                <button
                  type="button"
                  onClick={() => metaInputRef.current?.click()}
                  className="px-3 py-1.5 text-xs font-medium text-[#93C5FD] bg-[#131D30] border border-[#2A426E] rounded-md whitespace-nowrap shrink-0"
                >
                  {metadataPreview ? `Metadata v${metadataPreview.version}` : 'Загрузить metadata'}
                </button>
              )}
            </div>

            <div className="pb-3 border-b border-[#232936] flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <h1 className="font-mono text-base font-semibold text-white break-all">
                  {elf.header.fileName}
                </h1>
                <div className="flex flex-wrap gap-x-2 gap-y-1 text-[11px] font-mono text-[#94A3B8] tabular-nums">
                  <span>{elf.header.elfClass}</span>
                  <span>·</span>
                  <span>{elf.header.machine}</span>
                  <span>·</span>
                  <span>{formatBytes(elf.header.fileSize)}</span>
                  <span>·</span>
                  <span className={elf.header.isStripped ? 'text-[#FBBF24]' : 'text-[#4ADE80]'}>
                    {elf.header.isStripped ? 'Stripped (.dynsym)' : 'Full (.symtab)'}
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={handleDownloadDampCs}
                disabled={!csharpCode}
                className="px-3.5 py-2 text-xs font-medium text-white bg-[#16A34A] hover:bg-[#15803D] rounded-md inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Скачать Damp.cs</span>
              </button>
            </div>

            <div className="grid grid-cols-3 sm:grid-cols-6 gap-3 pb-3 border-b border-[#1E2430]">
              <div>
                <div className="text-[10px] text-[#64748B]">Экспорты</div>
                <div className="font-mono text-sm font-semibold text-white tabular-nums">{elf.stats.exportsCount}</div>
              </div>
              <div>
                <div className="text-[10px] text-[#64748B]">Импорты</div>
                <div className="font-mono text-sm font-semibold text-white tabular-nums">{elf.stats.importsCount}</div>
              </div>
              <div>
                <div className="text-[10px] text-[#64748B]">Функции</div>
                <div className="font-mono text-sm font-semibold text-white tabular-nums">{elf.stats.functionsCount}</div>
              </div>
              <div>
                <div className="text-[10px] text-[#64748B]">C++ / JNI</div>
                <div className="font-mono text-sm font-semibold text-white tabular-nums">{elf.stats.demangledCount}/{elf.stats.jniCount}</div>
              </div>
              <div>
                <div className="text-[10px] text-[#64748B]">Секции</div>
                <div className="font-mono text-sm font-semibold text-white tabular-nums">{elf.sections.length}</div>
              </div>
              <div>
                <div className="text-[10px] text-[#64748B]">Строки</div>
                <div className="font-mono text-sm font-semibold text-white tabular-nums">{elf.stats.stringsCount}</div>
              </div>
            </div>

            <div className="flex items-center gap-1 border-b border-[#232936] overflow-x-auto">
              {[
                { id: 'code' as const, label: 'Дамп .h', icon: FileCode2 },
                { id: 'symbols' as const, label: `Символы (${elf.stats.totalSymbols})`, icon: Layers },
                { id: 'sections' as const, label: 'Секции', icon: Cpu },
                { id: 'strings' as const, label: 'Строки', icon: Type },
                { id: 'hex' as const, label: 'Hex', icon: Binary },
              ].map((t) => {
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setActiveTab(t.id)}
                    className={`px-3 py-2 text-xs font-medium inline-flex items-center gap-1.5 border-b-2 whitespace-nowrap shrink-0 -mb-px ${
                      activeTab === t.id
                        ? 'border-[#3B82F6] text-white'
                        : 'border-transparent text-[#94A3B8]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </div>

            {activeTab === 'code' && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1 p-1 bg-[#13161C] border border-[#232936] rounded-lg overflow-x-auto">
                    <button
                      type="button"
                      onClick={() => setCodeFormat('h')}
                      className={`px-3 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
                        codeFormat === 'h' ? 'bg-[#232936] text-white' : 'text-[#94A3B8]'
                      }`}
                    >
                      Полный дамп .h
                    </button>
                    <button
                      type="button"
                      onClick={() => setCodeFormat('cs')}
                      className={`px-3 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
                        codeFormat === 'cs' ? 'bg-[#232936] text-white' : 'text-[#94A3B8]'
                      }`}
                    >
                      Damp.cs
                    </button>
                    <button
                      type="button"
                      onClick={() => setCodeFormat('json')}
                      className={`px-3 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
                        codeFormat === 'json' ? 'bg-[#232936] text-white' : 'text-[#94A3B8]'
                      }`}
                    >
                      JSON
                    </button>
                  </div>

                  {codeFormat === 'h' && (
                    <div className="flex items-center gap-3 text-xs text-[#94A3B8]">
                      <label className="inline-flex items-center gap-1.5 whitespace-nowrap">
                        <input
                          type="checkbox"
                          checked={includeInternal}
                          onChange={(e) => setIncludeInternal(e.target.checked)}
                        />
                        <span>Внутр. ({elf.stats.internalCount})</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5 whitespace-nowrap">
                        <input
                          type="checkbox"
                          checked={includeStrings}
                          onChange={(e) => setIncludeStrings(e.target.checked)}
                        />
                        <span>Строки ({elf.stats.stringsCount})</span>
                      </label>
                    </div>
                  )}
                </div>

                <CodeViewer
                  code={
                    codeFormat === 'h'
                      ? headerCode
                      : codeFormat === 'cs'
                        ? csharpCode
                        : jsonCode
                  }
                  fileName={
                    codeFormat === 'h'
                      ? `${baseName}_full.h`
                      : codeFormat === 'cs'
                        ? 'Damp.cs'
                        : `${baseName}_elf.json`
                  }
                  language={
                    codeFormat === 'h' ? 'cpp' : codeFormat === 'cs' ? 'csharp' : 'json'
                  }
                />
              </div>
            )}

            {activeTab === 'symbols' && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1 p-1 bg-[#13161C] border border-[#232936] rounded-lg overflow-x-auto">
                    {(
                      [
                        ['exports', 'Экспорты'],
                        ['imports', 'Импорты'],
                        ['func', 'Функции'],
                        ['object', 'Объекты'],
                        ['jni', 'JNI'],
                        ['all', 'Все'],
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => {
                          setSymFilter(id);
                          setSymPage(0);
                        }}
                        className={`px-2.5 py-1 text-xs rounded-md whitespace-nowrap ${
                          symFilter === id ? 'bg-[#232936] text-white' : 'text-[#94A3B8]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <div className="relative flex-1 min-w-[180px]">
                    <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={symQuery}
                      onChange={(e) => {
                        setSymQuery(e.target.value);
                        setSymPage(0);
                      }}
                      placeholder="Поиск символа..."
                      className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-[#13161C] border border-[#232936] rounded-md text-[#E6E9EF]"
                    />
                  </div>
                  <label className="inline-flex items-center gap-1.5 text-xs text-[#94A3B8]">
                    <input
                      type="checkbox"
                      checked={symShowRaw}
                      onChange={(e) => setSymShowRaw(e.target.checked)}
                    />
                    Raw
                  </label>
                </div>

                <div className="bg-[#0F1218] border border-[#232936] rounded-xl overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs font-mono">
                      <thead>
                        <tr className="bg-[#13161C] border-b border-[#232936] text-[11px] text-[#64748B] font-sans">
                          <th className="py-2 px-3">Адрес</th>
                          <th className="py-2 px-2">Тип</th>
                          <th className="py-2 px-3">Имя</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#1A202B]">
                        {symPageItems.map((sym) => (
                          <tr key={sym.id}>
                            <td className="py-2 px-3 text-[#60A5FA] whitespace-nowrap">{sym.value}</td>
                            <td className="py-2 px-2 text-[#94A3B8] whitespace-nowrap">{sym.type}</td>
                            <td className="py-2 px-3 text-[#E6E9EF] break-all">
                              {symShowRaw ? sym.rawName : sym.demangled}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="px-3 py-2 bg-[#13161C] border-t border-[#232936] flex items-center justify-between text-xs text-[#64748B]">
                    <span>
                      {safeSymPage + 1} / {symTotalPages} ({filteredSymbols.length})
                    </span>
                    <div className="flex gap-1">
                      <button
                        type="button"
                        disabled={safeSymPage === 0}
                        onClick={() => setSymPage((p) => Math.max(0, p - 1))}
                        className="p-1 rounded bg-[#191D26] text-[#CBD5E1] disabled:opacity-40"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        disabled={safeSymPage >= symTotalPages - 1}
                        onClick={() => setSymPage((p) => Math.min(symTotalPages - 1, p + 1))}
                        className="p-1 rounded bg-[#191D26] text-[#CBD5E1] disabled:opacity-40"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'sections' && (
              <div className="space-y-4">
                <div className="bg-[#13161C] border border-[#232936] rounded-xl p-4">
                  <h2 className="text-sm font-semibold text-white mb-2">Зависимости (DT_NEEDED)</h2>
                  {elf.header.neededLibs.length === 0 ? (
                    <p className="text-xs text-[#64748B]">Нет зависимостей.</p>
                  ) : (
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs font-mono text-[#93C5FD]">
                      {elf.header.neededLibs.map((lib, i) => (
                        <span key={`${lib}-${i}`}>{lib}</span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="bg-[#0F1218] border border-[#232936] rounded-xl overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs font-mono tabular-nums">
                    <thead>
                      <tr className="bg-[#13161C] border-b border-[#232936] text-[11px] text-[#64748B] font-sans">
                        <th className="py-2 px-3">Имя</th>
                        <th className="py-2 px-2">Флаги</th>
                        <th className="py-2 px-3">Адрес</th>
                        <th className="py-2 px-3 text-right">Размер</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1A202B]">
                      {elf.sections.map((s) => (
                        <tr key={s.index}>
                          <td className="py-2 px-3 text-[#E6E9EF] whitespace-nowrap">{s.name}</td>
                          <td className="py-2 px-2 text-[#FBBF24] whitespace-nowrap">{s.flags}</td>
                          <td className="py-2 px-3 text-[#60A5FA] whitespace-nowrap">{s.addr}</td>
                          <td className="py-2 px-3 text-right text-[#CBD5E1] whitespace-nowrap">{formatBytes(s.size)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {activeTab === 'strings' && (
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={strQuery}
                    onChange={(e) => setStrQuery(e.target.value)}
                    placeholder="Поиск по строкам..."
                    className="flex-1 px-3 py-1.5 text-xs bg-[#13161C] border border-[#232936] rounded-md text-[#E6E9EF]"
                  />
                  <select
                    value={minStrLen}
                    onChange={(e) => setMinStrLen(Number(e.target.value))}
                    className="px-2 py-1.5 text-xs bg-[#13161C] border border-[#232936] rounded-md text-[#E6E9EF]"
                  >
                    <option value={4}>≥ 4</option>
                    <option value={6}>≥ 6</option>
                    <option value={8}>≥ 8</option>
                  </select>
                </div>
                <div className="bg-[#0F1218] border border-[#232936] rounded-xl overflow-x-auto max-h-[540px]">
                  <table className="w-full text-left border-collapse text-xs font-mono">
                    <tbody className="divide-y divide-[#1A202B]">
                      {filteredStrings.slice(0, 600).map((st) => (
                        <tr key={st.id}>
                          <td className="py-1.5 px-3 text-[#60A5FA] whitespace-nowrap">0x{st.offset.toString(16)}</td>
                          <td className="py-1.5 px-2 text-[#94A3B8] whitespace-nowrap">{st.section}</td>
                          <td className="py-1.5 px-3 text-[#86EFAC] break-all">{st.value}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {activeTab === 'hex' && <HexViewer bytes={elf.rawBytes} sections={elf.sections} />}
          </div>
        )}
      </main>

      <footer className="px-4 py-3 border-t border-[#1E2430] flex items-center justify-between text-xs text-[#64748B]">
        <span>SO Dumper</span>
        <span>
          Автор: <span className="text-[#CBD5E1] font-medium">{APP_AUTHOR}</span>
        </span>
      </footer>
    </div>
  );
}
