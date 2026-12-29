import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Binary,
  CheckCircle2,
  Cpu,
  Download,
  FileCode2,
  HardDrive,
  Layers,
  LogOut,
  Search,
  Sparkles,
  Type,
  Upload,
  X,
} from 'lucide-react';
import { clearAccessToken, googleSignIn, initAuth, logout } from './lib/auth';
import { downloadDriveFile, downloadDriveTextFile } from './lib/drive';
import type { DriveFile } from './lib/drive';
import { parseElfBuffer } from './lib/elfParser';
import type { ParsedElf } from './lib/elfParser';
import {
  buildAiPayload,
  downloadTextFile,
  formatBytes,
  generateCSharpDump,
  generateJsonReport,
  generateReadableHeader,
} from './lib/codeGenerator';
import { detectEngineFromElf } from './lib/engines';
import type { EngineId } from './lib/engines';
import {
  parseUnityIl2Cpp,
  previewGlobalMetadata,
} from './lib/il2cppParser';
import type { MetadataPreviewInfo, ParsedIl2CppDump } from './lib/il2cppParser';
import { SignedOutView } from './components/SignedOutView';
import { DriveModal } from './components/DriveModal';
import { SaveDriveModal } from './components/SaveDriveModal';
import { CodeViewer } from './components/CodeViewer';
import { SymbolsPanel } from './components/SymbolsPanel';
import { HexViewer } from './components/HexViewer';
import { EngineSelector } from './components/EngineSelector';
import { UnityDumpPanel } from './components/UnityDumpPanel';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';

type WorkspaceTab = 'code' | 'symbols' | 'sections' | 'strings' | 'hex';
type CodeMode = 'auto-header' | 'damp-cs' | 'ai-header' | 'ai-pseudocode' | 'ai-overview' | 'json';

const MAX_UPLOAD_BYTES = 120 * 1024 * 1024; // 120 MB safety guard

export default function App() {
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [needsAuth, setNeedsAuth] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [engine, setEngine] = useState<EngineId>('unity');
  const [elf, setElf] = useState<ParsedElf | null>(null);
  const [fileSourceLabel, setFileSourceLabel] = useState<string>('');
  const [savedDumpPreview, setSavedDumpPreview] = useState<{ name: string; content: string } | null>(null);
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const [metadataBuffer, setMetadataBuffer] = useState<ArrayBuffer | null>(null);
  const [metadataFileName, setMetadataFileName] = useState<string>('');
  const [metadataPreview, setMetadataPreview] = useState<MetadataPreviewInfo | null>(null);
  const [parsingMeta, setParsingMeta] = useState(false);
  const [il2cppDump, setIl2cppDump] = useState<ParsedIl2CppDump | null>(null);
  const [generatingIl2cpp, setGeneratingIl2cpp] = useState(false);
  const [unityError, setUnityError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('code');
  const [codeMode, setCodeMode] = useState<CodeMode>('damp-cs');
  const [aiOutputs, setAiOutputs] = useState<Record<string, string>>({});
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const [includeInternalInH, setIncludeInternalInH] = useState(true);
  const [includeStringsInH, setIncludeStringsInH] = useState(true);

  const [stringQuery, setStringQuery] = useState('');
  const [minStrLen, setMinStrLen] = useState(4);

  const [driveModalOpen, setDriveModalOpen] = useState(false);
  const [driveInitialTab, setDriveInitialTab] = useState<'so' | 'metadata' | 'dumps'>('so');
  const [saveModalOpen, setSaveModalOpen] = useState(false);
  const [customSavePayload, setCustomSavePayload] = useState<{ fileName: string; content: string } | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const metaInputRef = useRef<HTMLInputElement | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3500);
  }, []);

  const handleAuthExpired = useCallback(() => {
    clearAccessToken();
    setToken(null);
    setNeedsAuth(true);
    setDriveModalOpen(false);
    setSaveModalOpen(false);
    setAuthNotice('Сессия Google истекла. Войдите снова для продолжения работы.');
  }, []);

  useEffect(() => {
    const unsubscribe = initAuth(
      (signedInUser, accessToken) => {
        setUser(signedInUser);
        setToken(accessToken);
        setNeedsAuth(false);
        setIsCheckingAuth(false);
      },
      () => {
        setUser(null);
        setToken(null);
        setNeedsAuth(true);
        setIsCheckingAuth(false);
      }
    );
    return unsubscribe;
  }, []);

  const handleLogin = async () => {
    setIsLoggingIn(true);
    setAuthNotice(null);
    try {
      const result = await googleSignIn();
      setUser(result.user);
      setToken(result.accessToken);
      setNeedsAuth(false);
    } catch {
      setAuthNotice('Вход был отменён или заблокирован. Разрешите всплывающие окна и попробуйте снова.');
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    await logout();
    setUser(null);
    setToken(null);
    setNeedsAuth(true);
    setElf(null);
    setSavedDumpPreview(null);
    setAiOutputs({});
  };

  const loadBuffer = useCallback(
    (buffer: ArrayBuffer, name: string, source: string) => {
      setParseError(null);
      setUnityError(null);
      setAiOutputs({});
      setAiError(null);
      setSavedDumpPreview(null);
      setIl2cppDump(null);
      setParsing(true);

      // Defer parsing to next frame so loading indicator renders cleanly
      requestAnimationFrame(() => {
        try {
          if (buffer.byteLength > MAX_UPLOAD_BYTES) {
            throw new Error(`Файл превышает лимит ${formatBytes(MAX_UPLOAD_BYTES)}.`);
          }
          const parsed = parseElfBuffer(buffer, name);
          setElf(parsed);
          setFileSourceLabel(source);
          setActiveTab('code');
          setCodeMode('damp-cs');
          const detected = detectEngineFromElf(parsed);
          if (engine === 'native' && detected !== 'native') {
            setEngine(detected);
          }
          if (detected === 'unity' && !metadataPreview) {
            showToast('Библиотека загружена. Для Unity также загрузите global-metadata.dat');
          }
        } catch (err) {
          setParseError(err instanceof Error ? err.message : 'Ошибка разбора файла.');
        } finally {
          setParsing(false);
        }
      });
    },
    [engine, metadataPreview, showToast]
  );

  const loadMetadataBuffer = useCallback(
    (buffer: ArrayBuffer, name: string) => {
      setUnityError(null);
      setIl2cppDump(null);
      setParsingMeta(true);
      requestAnimationFrame(() => {
        try {
          const preview = previewGlobalMetadata(buffer, name);
          setMetadataBuffer(buffer);
          setMetadataFileName(name);
          setMetadataPreview(preview);
          setEngine('unity');
          showToast(`Метадата загружена: v${preview.version} (${preview.typesCount} типов)`);
        } catch (err) {
          setMetadataBuffer(null);
          setMetadataPreview(null);
          setUnityError(err instanceof Error ? err.message : 'Ошибка разбора global-metadata.dat.');
        } finally {
          setParsingMeta(false);
        }
      });
    },
    [showToast]
  );

  const handleGenerateUnityDump = useCallback(() => {
    if (!elf || !metadataBuffer) {
      setUnityError('Для Unity IL2CPP нужно загрузить оба файла: libil2cpp.so и global-metadata.dat.');
      return;
    }
    setUnityError(null);
    setGeneratingIl2cpp(true);
    requestAnimationFrame(() => {
      try {
        const result = parseUnityIl2Cpp(elf, metadataBuffer, metadataFileName || 'global-metadata.dat');
        setIl2cppDump(result);
        setActiveTab('code');
        showToast(`Готов dump.cs: ${result.stats.typesCount} типов, ${result.stats.mappedMethodsCount} RVA`);
      } catch (err) {
        setUnityError(err instanceof Error ? err.message : 'Не удалось собрать Unity dump.cs.');
      } finally {
        setGeneratingIl2cpp(false);
      }
    });
  }, [elf, metadataBuffer, metadataFileName, showToast]);

  const handleLocalFile = (file: File | undefined) => {
    if (!file) return;
    if (file.name.toLowerCase().includes('metadata') || file.name.toLowerCase().endsWith('.dat')) {
      handleLocalMetadata(file);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        loadBuffer(reader.result, file.name, 'Локальный файл');
      }
    };
    reader.onerror = () => {
      setParseError('Не удалось прочитать выбранный файл.');
    };
    reader.readAsArrayBuffer(file);
  };

  const handleLocalMetadata = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        loadMetadataBuffer(reader.result, file.name);
      }
    };
    reader.onerror = () => {
      setUnityError('Не удалось прочитать global-metadata.dat.');
    };
    reader.readAsArrayBuffer(file);
  };

  const handleOpenDriveSo = async (file: DriveFile) => {
    if (!token) return;
    const buf = await downloadDriveFile(token, file.id);
    loadBuffer(buf, file.name, 'Google Drive');
  };

  const handleOpenDriveMetadata = async (file: DriveFile) => {
    if (!token) return;
    const buf = await downloadDriveFile(token, file.id);
    loadMetadataBuffer(buf, file.name);
  };

  const handleOpenSavedDump = async (file: DriveFile) => {
    if (!token) return;
    const text = await downloadDriveTextFile(token, file.id);
    setElf(null);
    setIl2cppDump(null);
    setParseError(null);
    setSavedDumpPreview({ name: file.name, content: text });
    showToast(`Открыт сохранённый дамп «${file.name}»`);
  };

  const autoHeaderCode = useMemo(
    () =>
      elf
        ? generateReadableHeader(elf, {
            includeInternal: includeInternalInH,
            includeStrings: includeStringsInH,
          })
        : '',
    [elf, includeInternalInH, includeStringsInH]
  );
  const csharpDumpCode = useMemo(() => (elf ? generateCSharpDump(elf, engine) : ''), [elf, engine]);
  const jsonReportCode = useMemo(() => (elf ? generateJsonReport(elf) : ''), [elf]);

  const activeCodeMeta = useMemo(() => {
    const baseName = (elf?.header.fileName || 'library').replace(/\.so(\..*)?$/i, '');
    if (savedDumpPreview) {
      const lang: 'cpp' | 'csharp' | 'json' | 'markdown' = savedDumpPreview.name.endsWith('.json')
        ? 'json'
        : savedDumpPreview.name.endsWith('.md')
          ? 'markdown'
          : savedDumpPreview.name.endsWith('.cs')
            ? 'csharp'
            : 'cpp';
      return {
        fileName: savedDumpPreview.name,
        content: savedDumpPreview.content,
        language: lang,
        mimeType: lang === 'json' ? 'application/json' : 'text/plain',
      };
    }
    if (!elf) {
      return { fileName: 'dump.h', content: '', language: 'cpp' as const, mimeType: 'text/plain' };
    }
    switch (codeMode) {
      case 'ai-header':
        return {
          fileName: `${baseName}_readable.h`,
          content: aiOutputs['header'] ?? '',
          language: 'cpp' as const,
          mimeType: 'text/plain',
        };
      case 'ai-pseudocode':
        return {
          fileName: `${baseName}_pseudocode.cpp`,
          content: aiOutputs['pseudocode'] ?? '',
          language: 'cpp' as const,
          mimeType: 'text/plain',
        };
      case 'ai-overview':
        return {
          fileName: `${baseName}_overview.md`,
          content: aiOutputs['overview'] ?? '',
          language: 'markdown' as const,
          mimeType: 'text/markdown',
        };
      case 'damp-cs':
        return {
          fileName: 'Damp.cs',
          content: csharpDumpCode,
          language: 'csharp' as const,
          mimeType: 'text/plain',
        };
      case 'json':
        return {
          fileName: `${baseName}_elf.json`,
          content: jsonReportCode,
          language: 'json' as const,
          mimeType: 'application/json',
        };
      default:
        return {
          fileName: `${baseName}.h`,
          content: autoHeaderCode,
          language: 'cpp' as const,
          mimeType: 'text/plain',
        };
    }
  }, [elf, savedDumpPreview, codeMode, aiOutputs, autoHeaderCode, csharpDumpCode, jsonReportCode]);

  const runAiReconstruct = async (mode: 'header' | 'pseudocode' | 'overview') => {
    if (!elf || !token) return;
    setAiError(null);
    setAiLoading(true);
    setCodeMode(mode === 'header' ? 'ai-header' : mode === 'pseudocode' ? 'ai-pseudocode' : 'ai-overview');

    try {
      const resp = await fetch('/api/reconstruct', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(buildAiPayload(elf, mode)),
      });

      if (resp.status === 401) {
        handleAuthExpired();
        return;
      }

      const data = (await resp.json()) as { result?: string; error?: string };
      if (!resp.ok) {
        throw new Error(data.error || 'Не удалось выполнить AI-реконструкцию.');
      }

      setAiOutputs((prev) => ({ ...prev, [mode]: data.result || '' }));
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Ошибка при обращении к серверу.');
    } finally {
      setAiLoading(false);
    }
  };

  const filteredStrings = useMemo(() => {
    if (!elf) return [];
    const q = stringQuery.trim().toLowerCase();
    return elf.strings.filter((s) => {
      if (s.length < minStrLen) return false;
      if (!q) return true;
      return s.value.toLowerCase().includes(q) || s.section.toLowerCase().includes(q);
    });
  }, [elf, stringQuery, minStrLen]);

  if (isCheckingAuth) {
    return (
      <div className="min-h-screen bg-[#0C0E12] flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="w-7 h-7 border-2 border-[#2F3748] border-t-[#3B82F6] rounded-full animate-spin" />
          <span className="text-xs text-[#94A3B8]">Проверка сессии...</span>
        </div>
      </div>
    );
  }

  if (needsAuth || !token) {
    return (
      <>
        <SignedOutView
          onSignIn={handleLogin}
          isSigningIn={isLoggingIn}
          notice={authNotice}
        />
        <OfflineIndicator />
      </>
    );
  }

  return (
    <div className="min-h-screen bg-[#0C0E12] text-[#E6E9EF] flex flex-col">
      {/* Clean 3-zone top bar */}
      <header className="h-14 px-5 md:px-7 border-b border-[#232936] bg-[#101319] flex items-center justify-between gap-6 sticky top-0 z-30">
        <button
          type="button"
          onClick={() => {
            setElf(null);
            setIl2cppDump(null);
            setSavedDumpPreview(null);
            setParseError(null);
          }}
          className="font-display font-bold text-base tracking-tight text-white whitespace-nowrap shrink-0 hover:text-[#93C5FD] transition-colors"
        >
          SO Dumper Studio
        </button>

        <nav className="hidden md:flex items-center gap-5 text-xs font-medium text-[#94A3B8]">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            Открыть .so
          </button>
          <button
            type="button"
            onClick={() => setDriveModalOpen(true)}
            className="hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            Google Drive
          </button>
          {user?.email && (
            <span className="text-[#64748B] truncate max-w-[200px] whitespace-nowrap">
              {user.email}
            </span>
          )}
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <PWAInstallButton />
          <button
            type="button"
            onClick={() => setDriveModalOpen(true)}
            className="px-3.5 py-1.5 text-xs font-medium text-white bg-[#3B82F6] hover:bg-[#2563EB] rounded-md inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
          >
            <HardDrive className="w-3.5 h-3.5" />
            <span>Открыть из Drive</span>
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="p-2 text-[#94A3B8] hover:text-white hover:bg-[#191D26] rounded-md transition-colors shrink-0"
            title="Выйти"
            aria-label="Выйти из аккаунта"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </header>

      <input
        ref={fileInputRef}
        type="file"
        accept=".so,.so.*,.elf,.bin,application/octet-stream"
        className="hidden"
        onChange={(e) => {
          handleLocalFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      <input
        ref={metaInputRef}
        type="file"
        accept=".dat,.metadata,application/octet-stream"
        className="hidden"
        onChange={(e) => {
          handleLocalMetadata(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      {/* Toast notification */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 px-4 py-2.5 bg-[#13161C] border border-[#2F3748] rounded-lg shadow-xl flex items-center gap-2 text-xs text-[#E6E9EF]">
          <CheckCircle2 className="w-4 h-4 text-[#4ADE80] shrink-0" />
          <span>{toast}</span>
        </div>
      )}

      <main className="flex-1 px-5 md:px-7 py-6 max-w-[1440px] w-full mx-auto">
        {parseError && (
          <div className="mb-5 p-4 rounded-xl bg-[#2A1418] border border-[#5C222B] flex items-start justify-between gap-4">
            <div className="text-sm text-[#FCA5A5]">{parseError}</div>
            <button
              type="button"
              onClick={() => setParseError(null)}
              className="text-[#FCA5A5] hover:text-white shrink-0"
              aria-label="Скрыть ошибку"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {savedDumpPreview ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4 pb-3 border-b border-[#232936]">
              <div>
                <h1 className="font-display text-xl font-semibold text-white font-mono">
                  {savedDumpPreview.name}
                </h1>
                <p className="text-xs text-[#94A3B8] mt-1">
                  Сохранённый дамп из папки «SO Dumps» на Google Drive
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSavedDumpPreview(null)}
                className="px-3.5 py-1.5 text-xs font-medium text-[#CBD5E1] bg-[#191D26] hover:bg-[#232936] border border-[#2F3748] rounded-md transition-colors whitespace-nowrap"
              >
                Закрыть просмотр
              </button>
            </div>
            <CodeViewer
              code={savedDumpPreview.content}
              fileName={savedDumpPreview.name}
              language={activeCodeMeta.language}
            />
          </div>
        ) : !elf || (engine === 'unity' && (!il2cppDump || activeTab === 'code')) ? (
          <div className="space-y-6">
            <div className="flex flex-col items-center gap-4 text-center pt-2">
              <div className="space-y-1">
                <h1 className="font-display text-2xl font-semibold text-white tracking-tight">
                  Выберите раздел движка
                </h1>
                <p className="text-xs text-[#94A3B8]">
                  Для Unity (IL2CPP) обязательно загрузите оба файла: <span className="font-mono text-[#E6E9EF]">libil2cpp.so</span> и <span className="font-mono text-[#E6E9EF]">global-metadata.dat</span>.
                </p>
              </div>
              <EngineSelector selected={engine} onSelect={setEngine} />
            </div>

            {engine === 'unity' ? (
              <div className="space-y-5 max-w-6xl mx-auto">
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
                  onPickSoDrive={() => {
                    setDriveInitialTab('so');
                    setDriveModalOpen(true);
                  }}
                  onPickMetaDrive={() => {
                    setDriveInitialTab('metadata');
                    setDriveModalOpen(true);
                  }}
                  onGenerate={handleGenerateUnityDump}
                  onSaveToDrive={(fileName, content) => {
                    setCustomSavePayload({ fileName, content });
                    setSaveModalOpen(true);
                  }}
                  onNotify={showToast}
                />

                {elf && (
                  <div className="flex items-center gap-1 border-b border-[#232936] overflow-x-auto pt-2">
                    {[
                      { id: 'code' as const, label: 'Unity dump.cs', icon: FileCode2 },
                      { id: 'symbols' as const, label: `Символы (${elf.stats.totalSymbols})`, icon: Layers },
                      { id: 'sections' as const, label: `Секции (${elf.sections.length})`, icon: Cpu },
                      { id: 'strings' as const, label: `Строки (${elf.stats.stringsCount})`, icon: Type },
                      { id: 'hex' as const, label: 'Hex-просмотр', icon: Binary },
                    ].map((t) => {
                      const Icon = t.icon;
                      const active = activeTab === t.id;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setActiveTab(t.id)}
                          className={`px-4 py-2.5 text-xs font-medium inline-flex items-center gap-2 border-b-2 transition-colors whitespace-nowrap shrink-0 -mb-px ${
                            active
                              ? 'border-[#3B82F6] text-white'
                              : 'border-transparent text-[#94A3B8] hover:text-white'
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
              <div className="flex flex-col items-center justify-center py-4">
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOver(true);
                  }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOver(false);
                    handleLocalFile(e.dataTransfer.files?.[0]);
                  }}
                  className={`w-full max-w-2xl rounded-xl border border-dashed transition-colors p-10 md:p-12 text-center ${
                    dragOver
                      ? 'border-[#3B82F6] bg-[#131C2E]'
                      : 'border-[#2F3748] bg-[#11141B] hover:border-[#3E4960]'
                  }`}
                >
                  <div className="w-12 h-12 rounded-xl bg-[#191D26] border border-[#232936] flex items-center justify-center mx-auto mb-5">
                    {parsing ? (
                      <div className="w-5 h-5 border-2 border-[#2F3748] border-t-[#3B82F6] rounded-full animate-spin" />
                    ) : (
                      <Upload className="w-5 h-5 text-[#60A5FA]" />
                    )}
                  </div>

                  <h2 className="font-display text-xl font-semibold text-white tracking-tight">
                    {parsing
                      ? 'Разбор ELF-структуры...'
                      : engine === 'unreal'
                        ? 'Загрузите libUE4.so / libUnreal.so'
                        : engine === 'godot'
                          ? 'Загрузите libgodot_android.so'
                          : 'Загрузите библиотеку .so'}
                  </h2>
                  <p className="text-sm text-[#94A3B8] mt-2 max-w-md mx-auto leading-relaxed">
                    {engine === 'unreal'
                      ? 'Раздел Unreal Engine автоматически выделяет маркеры GNames, FNamePool, GUObjectArray, GWorld и формирует дамп в стиле dump.cs.'
                      : engine === 'godot'
                        ? 'Раздел Godot выделяет ClassDB, GDScript, Variant и нативные биндинги с адресами RVA и Offset.'
                        : 'Перетащите файл .so или выберите из Google Drive. Разбор заголовков, секций, символов и строк выполняется прямо в браузере.'}
                  </p>

                  <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
                    <button
                      type="button"
                      disabled={parsing}
                      onClick={() => fileInputRef.current?.click()}
                      className="px-5 py-2.5 text-xs font-medium text-white bg-[#3B82F6] hover:bg-[#2563EB] rounded-lg inline-flex items-center gap-2 transition-colors whitespace-nowrap disabled:opacity-50"
                    >
                      <Upload className="w-4 h-4" />
                      <span>Выбрать файл .so</span>
                    </button>
                    <button
                      type="button"
                      disabled={parsing}
                      onClick={() => {
                        setDriveInitialTab('so');
                        setDriveModalOpen(true);
                      }}
                      className="px-5 py-2.5 text-xs font-medium text-[#E6E9EF] bg-[#191D26] hover:bg-[#232936] border border-[#2F3748] rounded-lg inline-flex items-center gap-2 transition-colors whitespace-nowrap disabled:opacity-50"
                    >
                      <HardDrive className="w-4 h-4 text-[#60A5FA]" />
                      <span>Выбрать из Google Drive</span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        ) : (
          /* Loaded ELF Workspace */
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <EngineSelector selected={engine} onSelect={setEngine} compact />
              {engine === 'unity' && (
                <button
                  type="button"
                  onClick={() => metaInputRef.current?.click()}
                  className="px-3 py-1.5 text-xs font-medium text-[#93C5FD] bg-[#131D30] hover:bg-[#192842] border border-[#2A426E] rounded-md whitespace-nowrap shrink-0"
                >
                  {metadataPreview ? `Metadata v${metadataPreview.version}` : 'Загрузить global-metadata.dat'}
                </button>
              )}
            </div>

            {/* Summary header */}
            <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[#232936]">
              <div className="min-w-0 space-y-1.5">
                <div className="flex items-center gap-3 flex-wrap">
                  <h1 className="font-display font-mono text-xl font-semibold text-white truncate max-w-xl">
                    {elf.header.fileName}
                  </h1>
                  <span className="text-xs text-[#64748B] whitespace-nowrap">
                    {fileSourceLabel}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#94A3B8] font-mono tabular-nums">
                  <span>{elf.header.elfClass}</span>
                  <span className="text-[#3E4960]" aria-hidden="true">·</span>
                  <span>{elf.header.machine}</span>
                  <span className="text-[#3E4960]" aria-hidden="true">·</span>
                  <span>{elf.header.endianness}</span>
                  <span className="text-[#3E4960]" aria-hidden="true">·</span>
                  <span>{formatBytes(elf.header.fileSize)}</span>
                  {elf.header.soname && (
                    <>
                      <span className="text-[#3E4960]" aria-hidden="true">·</span>
                      <span>SONAME: {elf.header.soname}</span>
                    </>
                  )}
                  <span className="text-[#3E4960]" aria-hidden="true">·</span>
                  <span className={elf.header.isStripped ? 'text-[#FBBF24]' : 'text-[#4ADE80]'}>
                    {elf.header.isStripped ? 'Stripped (.dynsym)' : 'Full (.symtab)'}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-3 py-1.5 text-xs font-medium text-[#CBD5E1] bg-[#191D26] hover:bg-[#232936] border border-[#2F3748] rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  Другой файл
                </button>
                <button
                  type="button"
                  onClick={() => {
                    downloadTextFile('Damp.cs', csharpDumpCode, 'text/plain');
                    showToast('Скачивание Damp.cs...');
                  }}
                  disabled={!csharpDumpCode}
                  className="px-3.5 py-1.5 text-xs font-medium text-white bg-[#16A34A] hover:bg-[#15803D] rounded-md inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Скачать Damp.cs</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCustomSavePayload(null);
                    setSaveModalOpen(true);
                  }}
                  disabled={!activeCodeMeta.content}
                  className="px-3.5 py-1.5 text-xs font-medium text-white bg-[#3B82F6] hover:bg-[#2563EB] rounded-md inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  <HardDrive className="w-3.5 h-3.5" />
                  <span>Сохранить в Drive</span>
                </button>
              </div>
            </div>

            {/* Clean flat metric strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-x-6 gap-y-3 py-1 border-b border-[#1E2430] pb-4">
              <div>
                <div className="text-[11px] text-[#64748B]">Экспорты</div>
                <div className="font-mono text-lg font-semibold text-white tabular-nums mt-0.5">
                  {elf.stats.exportsCount}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#64748B]">Импорты</div>
                <div className="font-mono text-lg font-semibold text-white tabular-nums mt-0.5">
                  {elf.stats.importsCount}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#64748B]">Функции</div>
                <div className="font-mono text-lg font-semibold text-white tabular-nums mt-0.5">
                  {elf.stats.functionsCount}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#64748B]">C++ / JNI</div>
                <div className="font-mono text-lg font-semibold text-white tabular-nums mt-0.5">
                  {elf.stats.demangledCount} / {elf.stats.jniCount}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#64748B]">Секции</div>
                <div className="font-mono text-lg font-semibold text-white tabular-nums mt-0.5">
                  {elf.sections.length}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#64748B]">Строки</div>
                <div className="font-mono text-lg font-semibold text-white tabular-nums mt-0.5">
                  {elf.stats.stringsCount}
                </div>
              </div>
            </div>

            {/* Main Workspace Tabs */}
            <div className="flex items-center gap-1 border-b border-[#232936] overflow-x-auto">
              {[
                { id: 'code' as const, label: engine === 'unity' ? 'Unity dump.cs' : 'Читаемый код', icon: FileCode2 },
                { id: 'symbols' as const, label: `Символы (${elf.stats.totalSymbols})`, icon: Layers },
                { id: 'sections' as const, label: `Секции (${elf.sections.length})`, icon: Cpu },
                { id: 'strings' as const, label: `Строки (${elf.stats.stringsCount})`, icon: Type },
                { id: 'hex' as const, label: 'Hex-просмотр', icon: Binary },
              ].map((t) => {
                const Icon = t.icon;
                const active = activeTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setActiveTab(t.id)}
                    className={`px-4 py-2.5 text-xs font-medium inline-flex items-center gap-2 border-b-2 transition-colors whitespace-nowrap shrink-0 -mb-px ${
                      active
                        ? 'border-[#3B82F6] text-white'
                        : 'border-transparent text-[#94A3B8] hover:text-white'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Tab Contents */}
            {activeTab === 'code' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-1 p-1 bg-[#13161C] border border-[#232936] rounded-lg overflow-x-auto">
                    <button
                      type="button"
                      onClick={() => setCodeMode('auto-header')}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        codeMode === 'auto-header'
                          ? 'bg-[#232936] text-white'
                          : 'text-[#94A3B8] hover:text-white'
                      }`}
                    >
                      Полный дамп .h
                    </button>
                    <button
                      type="button"
                      onClick={() => setCodeMode('damp-cs')}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        codeMode === 'damp-cs'
                          ? 'bg-[#232936] text-white'
                          : 'text-[#94A3B8] hover:text-white'
                      }`}
                    >
                      Damp.cs
                    </button>
                    <button
                      type="button"
                      onClick={() => setCodeMode('json')}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        codeMode === 'json'
                          ? 'bg-[#232936] text-white'
                          : 'text-[#94A3B8] hover:text-white'
                      }`}
                    >
                      JSON-отчёт
                    </button>
                    {aiOutputs['header'] && (
                      <button
                        type="button"
                        onClick={() => setCodeMode('ai-header')}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                          codeMode === 'ai-header'
                            ? 'bg-[#232936] text-white'
                            : 'text-[#94A3B8] hover:text-white'
                        }`}
                      >
                        AI Заголовок .h
                      </button>
                    )}
                    {aiOutputs['pseudocode'] && (
                      <button
                        type="button"
                        onClick={() => setCodeMode('ai-pseudocode')}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                          codeMode === 'ai-pseudocode'
                            ? 'bg-[#232936] text-white'
                            : 'text-[#94A3B8] hover:text-white'
                        }`}
                      >
                        AI Псевдокод .cpp
                      </button>
                    )}
                    {aiOutputs['overview'] && (
                      <button
                        type="button"
                        onClick={() => setCodeMode('ai-overview')}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                          codeMode === 'ai-overview'
                            ? 'bg-[#232936] text-white'
                            : 'text-[#94A3B8] hover:text-white'
                        }`}
                      >
                        AI Обзор модуля
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={aiLoading}
                      onClick={() => runAiReconstruct('header')}
                      className="px-3 py-1.5 text-xs font-medium text-[#E6E9EF] bg-[#191D26] hover:bg-[#232936] border border-[#2F3748] rounded-md inline-flex items-center gap-1.5 transition-colors whitespace-nowrap disabled:opacity-50"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-[#60A5FA]" />
                      <span>Улучшить .h</span>
                    </button>
                    <button
                      type="button"
                      disabled={aiLoading}
                      onClick={() => runAiReconstruct('pseudocode')}
                      className="px-3 py-1.5 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-md inline-flex items-center gap-1.5 transition-colors whitespace-nowrap disabled:opacity-50"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Читаемый псевдокод</span>
                    </button>
                    <button
                      type="button"
                      disabled={aiLoading}
                      onClick={() => runAiReconstruct('overview')}
                      className="px-3 py-1.5 text-xs font-medium text-[#E6E9EF] bg-[#191D26] hover:bg-[#232936] border border-[#2F3748] rounded-md transition-colors whitespace-nowrap disabled:opacity-50"
                    >
                      Обзор архитектуры
                    </button>
                  </div>
                </div>

                {aiError && (
                  <div className="p-3 rounded-lg bg-[#2A1418] border border-[#5C222B] text-xs text-[#FCA5A5]">
                    {aiError}
                  </div>
                )}

                {aiLoading && !activeCodeMeta.content ? (
                  <div className="bg-[#0F1218] border border-[#232936] rounded-xl p-6 space-y-3 min-h-[420px]">
                    <div className="flex items-center gap-2.5 text-xs text-[#94A3B8] mb-4">
                      <div className="w-4 h-4 border-2 border-[#2F3748] border-t-[#3B82F6] rounded-full animate-spin" />
                      <span>Формируем читаемый код на основе символов, зависимостей и строк...</span>
                    </div>
                    {[90, 75, 85, 60, 80, 50, 70, 65].map((w, i) => (
                      <div
                        key={i}
                        className="h-3.5 bg-[#191D26] rounded animate-pulse"
                        style={{ width: `${w}%` }}
                      />
                    ))}
                  </div>
                ) : (
                  <CodeViewer
                    code={activeCodeMeta.content}
                    fileName={activeCodeMeta.fileName}
                    language={activeCodeMeta.language}
                    extraActions={
                      codeMode === 'auto-header' ? (
                        <div className="flex items-center gap-3 mr-1 text-xs text-[#94A3B8]">
                          <label className="inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap select-none">
                            <input
                              type="checkbox"
                              checked={includeInternalInH}
                              onChange={(e) => setIncludeInternalInH(e.target.checked)}
                              className="rounded border-[#2F3748] bg-[#0C0E12] text-[#3B82F6]"
                            />
                            <span>Внутр. ({elf.stats.internalCount})</span>
                          </label>
                          <label className="inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap select-none">
                            <input
                              type="checkbox"
                              checked={includeStringsInH}
                              onChange={(e) => setIncludeStringsInH(e.target.checked)}
                              className="rounded border-[#2F3748] bg-[#0C0E12] text-[#3B82F6]"
                            />
                            <span>Строки ({elf.stats.stringsCount})</span>
                          </label>
                        </div>
                      ) : undefined
                    }
                  />
                )}
              </div>
            )}

            {activeTab === 'symbols' && (
              <SymbolsPanel
                symbols={elf.symbols}
                libraryName={elf.header.fileName}
                token={token}
                onAuthExpired={handleAuthExpired}
              />
            )}

            {activeTab === 'sections' && (
              <div className="space-y-6">
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div className="bg-[#13161C] border border-[#232936] rounded-xl p-5">
                    <h2 className="font-display text-sm font-semibold text-white mb-3">
                      Заголовок ELF
                    </h2>
                    <dl className="divide-y divide-[#1E2430] text-xs">
                      {[
                        ['Класс / Разрядность', elf.header.elfClass],
                        ['Порядок байт', elf.header.endianness],
                        ['Архитектура', elf.header.machine],
                        ['Тип файла', elf.header.type],
                        ['OS/ABI', elf.header.osAbi],
                        ['Точка входа', elf.header.entryPoint],
                        ['SONAME', elf.header.soname || '—'],
                        ['Build ID', elf.header.buildId || '—'],
                        ['RPATH / RUNPATH', elf.header.runpath || elf.header.rpath || '—'],
                        ['Отладочные секции', elf.header.hasDebugSections ? 'Присутствуют' : 'Отсутствуют'],
                      ].map(([label, val]) => (
                        <div key={label} className="py-2 flex justify-between gap-4">
                          <dt className="text-[#64748B] shrink-0">{label}</dt>
                          <dd className="font-mono text-[#E6E9EF] text-right break-all">{val}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>

                  <div className="bg-[#13161C] border border-[#232936] rounded-xl p-5">
                    <h2 className="font-display text-sm font-semibold text-white mb-3">
                      Зависимости (DT_NEEDED)
                    </h2>
                    {elf.header.neededLibs.length === 0 ? (
                      <p className="text-xs text-[#64748B]">Внешние зависимости DT_NEEDED не указаны.</p>
                    ) : (
                      <ul className="divide-y divide-[#1E2430] text-xs font-mono">
                        {elf.header.neededLibs.map((lib, idx) => (
                          <li key={`${lib}-${idx}`} className="py-2 text-[#93C5FD] flex items-center justify-between">
                            <span>{lib}</span>
                            <span className="text-[11px] text-[#64748B]">shared</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>

                <div className="bg-[#0F1218] border border-[#232936] rounded-xl overflow-hidden">
                  <div className="px-4 py-3 bg-[#13161C] border-b border-[#232936]">
                    <h2 className="font-display text-sm font-semibold text-white">
                      Таблица секций (Section Headers)
                    </h2>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs font-mono tabular-nums">
                      <thead>
                        <tr className="border-b border-[#232936] text-[11px] text-[#64748B] font-sans">
                          <th className="py-2.5 px-4">#</th>
                          <th className="py-2.5 px-3">Имя</th>
                          <th className="py-2.5 px-3">Тип</th>
                          <th className="py-2.5 px-3">Флаги</th>
                          <th className="py-2.5 px-3">Вирт. адрес</th>
                          <th className="py-2.5 px-3 text-right">Смещение</th>
                          <th className="py-2.5 px-4 text-right">Размер</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#1A202B]">
                        {elf.sections.map((s) => (
                          <tr key={s.index} className="hover:bg-[#161B24]">
                            <td className="py-2 px-4 text-[#64748B]">{s.index}</td>
                            <td className="py-2 px-3 text-[#E6E9EF] whitespace-nowrap">{s.name}</td>
                            <td className="py-2 px-3 text-[#94A3B8] whitespace-nowrap">{s.type}</td>
                            <td className="py-2 px-3 text-[#FBBF24] whitespace-nowrap">{s.flags}</td>
                            <td className="py-2 px-3 text-[#60A5FA] whitespace-nowrap">{s.addr}</td>
                            <td className="py-2 px-3 text-right text-[#94A3B8] whitespace-nowrap">
                              0x{s.offset.toString(16)}
                            </td>
                            <td className="py-2 px-4 text-right text-[#CBD5E1] whitespace-nowrap">
                              {formatBytes(s.size)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {(elf.relocations.length > 0 || elf.initArray.length > 0 || elf.finiArray.length > 0) && (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    <div className="bg-[#13161C] border border-[#232936] rounded-xl p-5">
                      <h2 className="font-display text-sm font-semibold text-white mb-3">
                        Релокации (всего записей: {elf.stats.relocationsCount})
                      </h2>
                      {elf.relocations.length === 0 ? (
                        <p className="text-xs text-[#64748B]">Секции релокаций отсутствуют.</p>
                      ) : (
                        <ul className="divide-y divide-[#1E2430] text-xs font-mono tabular-nums">
                          {elf.relocations.map((r) => (
                            <li key={r.section} className="py-2 flex items-center justify-between gap-4">
                              <span className="text-[#E6E9EF]">{r.section}</span>
                              <span className="text-[#94A3B8]">
                                {r.type} · {r.count} шт. · {formatBytes(r.size)}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div className="bg-[#13161C] border border-[#232936] rounded-xl p-5">
                      <h2 className="font-display text-sm font-semibold text-white mb-3">
                        Конструкторы и деструкторы (.init_array / .fini_array)
                      </h2>
                      <div className="space-y-2 text-xs font-mono">
                        <div>
                          <span className="text-[#64748B]">.init_array ({elf.initArray.length}): </span>
                          <span className="text-[#60A5FA] break-all">
                            {elf.initArray.length > 0 ? elf.initArray.slice(0, 12).join(', ') : '—'}
                            {elf.initArray.length > 12 ? ` … (+${elf.initArray.length - 12})` : ''}
                          </span>
                        </div>
                        <div>
                          <span className="text-[#64748B]">.fini_array ({elf.finiArray.length}): </span>
                          <span className="text-[#94A3B8] break-all">
                            {elf.finiArray.length > 0 ? elf.finiArray.slice(0, 12).join(', ') : '—'}
                            {elf.finiArray.length > 12 ? ` … (+${elf.finiArray.length - 12})` : ''}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {elf.programHeaders.length > 0 && (
                  <div className="bg-[#0F1218] border border-[#232936] rounded-xl overflow-hidden">
                    <div className="px-4 py-3 bg-[#13161C] border-b border-[#232936]">
                      <h2 className="font-display text-sm font-semibold text-white">
                        Программные сегменты (Program Headers: {elf.programHeaders.length})
                      </h2>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs font-mono tabular-nums">
                        <thead>
                          <tr className="border-b border-[#232936] text-[11px] text-[#64748B] font-sans">
                            <th className="py-2.5 px-4">#</th>
                            <th className="py-2.5 px-3">Тип</th>
                            <th className="py-2.5 px-3">Флаги</th>
                            <th className="py-2.5 px-3">Вирт. адрес</th>
                            <th className="py-2.5 px-3 text-right">Смещение</th>
                            <th className="py-2.5 px-3 text-right">В файле</th>
                            <th className="py-2.5 px-4 text-right">В памяти</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#1A202B]">
                          {elf.programHeaders.map((ph) => (
                            <tr key={ph.index} className="hover:bg-[#161B24]">
                              <td className="py-2 px-4 text-[#64748B]">{ph.index}</td>
                              <td className="py-2 px-3 text-[#E6E9EF] whitespace-nowrap">{ph.type}</td>
                              <td className="py-2 px-3 text-[#FBBF24] whitespace-nowrap">{ph.flags}</td>
                              <td className="py-2 px-3 text-[#60A5FA] whitespace-nowrap">{ph.vaddr}</td>
                              <td className="py-2 px-3 text-right text-[#94A3B8] whitespace-nowrap">
                                0x{ph.offset.toString(16)}
                              </td>
                              <td className="py-2 px-3 text-right text-[#CBD5E1] whitespace-nowrap">
                                {formatBytes(ph.fileSize)}
                              </td>
                              <td className="py-2 px-4 text-right text-[#94A3B8] whitespace-nowrap">
                                {formatBytes(ph.memSize)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            )}

            {activeTab === 'strings' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="relative flex-1 min-w-[240px] max-w-md">
                    <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={stringQuery}
                      onChange={(e) => setStringQuery(e.target.value)}
                      placeholder="Поиск по строкам и секциям..."
                      className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#13161C] border border-[#232936] focus:border-[#3B82F6] focus:outline-none rounded-md text-[#E6E9EF] placeholder:text-[#64748B]"
                    />
                  </div>
                  <div className="flex items-center gap-3 text-xs text-[#94A3B8]">
                    <label className="flex items-center gap-2 whitespace-nowrap">
                      <span>Мин. длина:</span>
                      <select
                        value={minStrLen}
                        onChange={(e) => setMinStrLen(Number(e.target.value))}
                        className="px-2 py-1 bg-[#13161C] border border-[#232936] rounded text-[#E6E9EF]"
                      >
                        <option value={4}>4</option>
                        <option value={5}>5</option>
                        <option value={8}>8</option>
                        <option value={12}>12</option>
                      </select>
                    </label>
                    <span className="font-mono tabular-nums text-[#64748B]">
                      {filteredStrings.length} строк
                    </span>
                  </div>
                </div>

                <div className="bg-[#0F1218] border border-[#232936] rounded-xl overflow-hidden">
                  <div className="overflow-x-auto max-h-[600px]">
                    <table className="w-full text-left border-collapse text-xs font-mono">
                      <thead className="sticky top-0 bg-[#13161C] border-b border-[#232936] text-[11px] text-[#64748B] font-sans">
                        <tr>
                          <th className="py-2.5 px-4 whitespace-nowrap">Offset</th>
                          <th className="py-2.5 px-3 whitespace-nowrap">Секция</th>
                          <th className="py-2.5 px-3 text-right whitespace-nowrap">Длина</th>
                          <th className="py-2.5 px-4">Значение</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#1A202B]">
                        {filteredStrings.length === 0 ? (
                          <tr>
                            <td colSpan={4} className="py-10 text-center text-[#64748B] font-sans">
                              Строки не найдены.
                            </td>
                          </tr>
                        ) : (
                          filteredStrings.slice(0, 600).map((st) => (
                            <tr key={st.id} className="hover:bg-[#161B24]">
                              <td className="py-2 px-4 text-[#60A5FA] tabular-nums whitespace-nowrap">
                                0x{st.offset.toString(16)}
                              </td>
                              <td className="py-2 px-3 text-[#94A3B8] whitespace-nowrap">
                                {st.section}
                              </td>
                              <td className="py-2 px-3 text-right text-[#64748B] tabular-nums whitespace-nowrap">
                                {st.length}
                              </td>
                              <td className="py-2 px-4 text-[#86EFAC] break-all">{st.value}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'hex' && (
              <HexViewer bytes={elf.rawBytes} sections={elf.sections} />
            )}
          </div>
        )}
      </main>

      <footer className="px-5 md:px-7 py-3.5 border-t border-[#1E2430] flex items-center justify-between text-xs text-[#64748B]">
        <span>SO Dumper Studio</span>
        <span>Автор: <span className="text-[#CBD5E1] font-medium">Grayp</span></span>
      </footer>

      <DriveModal
        open={driveModalOpen}
        token={token}
        initialTab={driveInitialTab}
        onClose={() => setDriveModalOpen(false)}
        onOpenSoFile={handleOpenDriveSo}
        onOpenMetadataFile={handleOpenDriveMetadata}
        onOpenSavedDump={handleOpenSavedDump}
        onAuthExpired={handleAuthExpired}
      />

      <SaveDriveModal
        open={saveModalOpen}
        token={token}
        defaultFileName={customSavePayload ? customSavePayload.fileName : activeCodeMeta.fileName}
        content={customSavePayload ? customSavePayload.content : activeCodeMeta.content}
        mimeType={customSavePayload ? 'text/plain' : activeCodeMeta.mimeType}
        sourceLibrary={elf?.header.fileName || ''}
        onClose={() => {
          setSaveModalOpen(false);
          setCustomSavePayload(null);
        }}
        onSaved={(file) => showToast(`Сохранено в Google Drive: ${file.name}`)}
        onAuthExpired={handleAuthExpired}
      />
      <OfflineIndicator />
    </div>
  );
}
