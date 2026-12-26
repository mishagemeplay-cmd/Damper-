import React, { useMemo, useState, useEffect } from 'react';
import { Check, ChevronLeft, ChevronRight, Copy, Download, Search, WrapText } from 'lucide-react';

interface CodeViewerProps {
  code: string;
  fileName: string;
  language?: 'cpp' | 'json' | 'markdown';
  extraActions?: React.ReactNode;
}

const CPP_KEYWORDS = new Set([
  'pragma', 'once', 'ifndef', 'ifdef', 'define', 'endif', 'include',
  'namespace', 'class', 'struct', 'enum', 'union', 'public', 'private', 'protected',
  'extern', 'const', 'constexpr', 'volatile', 'static', 'inline', 'virtual', 'override',
  'return', 'if', 'else', 'for', 'while', 'switch', 'case', 'break', 'continue', 'try', 'catch',
  'new', 'delete', 'nullptr', 'true', 'false', 'void', 'bool', 'char', 'short', 'int', 'long',
  'float', 'double', 'signed', 'unsigned', 'auto', 'typename', 'template', 'using', 'typedef',
  'JNIEXPORT', 'JNICALL', 'JNIEnv', 'jobject', 'jclass', 'jstring', 'jint', 'jlong', 'jboolean',
  'uint8_t', 'uint16_t', 'uint32_t', 'uint64_t', 'int8_t', 'int16_t', 'int32_t', 'int64_t', 'size_t',
]);

const LINES_PER_PAGE = 400;

function renderCppLine(line: string, lineIdx: number): React.ReactNode {
  const trimmed = line.trimStart();
  if (trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*') || trimmed.startsWith('*/')) {
    return <span className="text-[#64748B] italic">{line}</span>;
  }
  if (trimmed.startsWith('#')) {
    return <span className="text-[#C084FC]">{line}</span>;
  }

  const parts: React.ReactNode[] = [];
  const regex = /(\/\/.*$|\/\*.*?\*\/|"(?:\\.|[^"\\])*"|0x[0-9a-fA-F]+|\b\d+\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let k = 0;

  while ((match = regex.exec(line)) !== null) {
    if (match.index > lastIndex) {
      parts.push(line.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('//') || token.startsWith('/*')) {
      parts.push(<span key={`${lineIdx}-${k++}`} className="text-[#64748B] italic">{token}</span>);
    } else if (token.startsWith('"')) {
      parts.push(<span key={`${lineIdx}-${k++}`} className="text-[#86EFAC]">{token}</span>);
    } else if (token.startsWith('0x') || /^\d+$/.test(token)) {
      parts.push(<span key={`${lineIdx}-${k++}`} className="text-[#FCD34D]">{token}</span>);
    } else if (CPP_KEYWORDS.has(token)) {
      parts.push(<span key={`${lineIdx}-${k++}`} className="text-[#60A5FA]">{token}</span>);
    } else {
      parts.push(token);
    }
    lastIndex = regex.lastIndex;
  }
  if (lastIndex < line.length) {
    parts.push(line.slice(lastIndex));
  }
  return parts;
}

export const CodeViewer: React.FC<CodeViewerProps> = ({
  code,
  fileName,
  language = 'cpp',
  extraActions,
}) => {
  const [copied, setCopied] = useState(false);
  const [wrap, setWrap] = useState(false);
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState('');

  const allLines = useMemo(() => code.split('\n'), [code]);

  useEffect(() => {
    setPage(0);
  }, [fileName, code.length]);

  const indexedLines = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return null;
    const matches: Array<{ num: number; text: string }> = [];
    for (let i = 0; i < allLines.length; i++) {
      if (allLines[i].toLowerCase().includes(q)) {
        matches.push({ num: i + 1, text: allLines[i] });
      }
    }
    return matches;
  }, [allLines, search]);

  const totalItems = indexedLines ? indexedLines.length : allLines.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / LINES_PER_PAGE));
  const safePage = Math.min(page, totalPages - 1);
  const startIdx = safePage * LINES_PER_PAGE;

  const visibleRows = useMemo(() => {
    if (indexedLines) {
      return indexedLines.slice(startIdx, startIdx + LINES_PER_PAGE);
    }
    return allLines
      .slice(startIdx, startIdx + LINES_PER_PAGE)
      .map((text, offset) => ({ num: startIdx + offset + 1, text }));
  }, [indexedLines, allLines, startIdx]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const handleDownload = () => {
    const mime = language === 'json' ? 'application/json' : language === 'markdown' ? 'text/markdown' : 'text/plain';
    const bridge = (window as unknown as {
      AndroidBridge?: { saveFile?: (name: string, data: string, mimeType: string) => void };
    }).AndroidBridge;
    if (bridge?.saveFile) {
      bridge.saveFile(fileName, code, mime);
      return;
    }
    const blob = new Blob([code], { type: `${mime};charset=utf-8` });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex flex-col h-full min-h-[420px] bg-[#0F1218] border border-[#232936] rounded-xl overflow-hidden">
      <div className="px-4 py-2.5 bg-[#13161C] border-b border-[#232936] flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3 min-w-0">
          <span className="font-mono text-xs text-[#E6E9EF] truncate">{fileName}</span>
          <span className="text-xs text-[#64748B] tabular-nums whitespace-nowrap shrink-0">
            {allLines.length} строк
          </span>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(0);
              }}
              placeholder="Поиск в дампе..."
              className="w-40 sm:w-48 pl-8 pr-2.5 py-1 text-xs bg-[#0C0E12] border border-[#232936] focus:border-[#3B82F6] focus:outline-none rounded-md text-[#E6E9EF] placeholder:text-[#64748B]"
            />
          </div>
          {extraActions}
          <button
            type="button"
            onClick={() => setWrap((w) => !w)}
            className={`px-2.5 py-1.5 text-xs font-medium rounded-md flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
              wrap
                ? 'bg-[#232936] text-white'
                : 'text-[#94A3B8] hover:text-white hover:bg-[#191D26]'
            }`}
            title="Перенос строк"
          >
            <WrapText className="w-3.5 h-3.5" />
            <span>Перенос</span>
          </button>
          <button
            type="button"
            onClick={handleCopy}
            className="px-2.5 py-1.5 text-xs font-medium text-[#CBD5E1] hover:text-white hover:bg-[#191D26] rounded-md flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-[#4ADE80]" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? 'Скопировано' : 'Копировать всё'}</span>
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="px-3 py-1.5 text-xs font-medium text-[#CBD5E1] bg-[#191D26] hover:bg-[#232936] border border-[#2F3748] rounded-md flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Скачать</span>
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-auto p-4 font-mono text-[12.5px] leading-[1.6] text-[#D8DEE9] max-h-[640px]">
        {visibleRows.length === 0 ? (
          <div className="py-12 text-center text-xs text-[#64748B] font-sans">
            По запросу «{search}» ничего не найдено.
          </div>
        ) : (
          <table className="w-full border-collapse">
            <tbody>
              {visibleRows.map((row) => (
                <tr key={row.num} className="hover:bg-[#161B24]">
                  <td className="pr-4 select-none text-right align-top text-[#4B5568] tabular-nums w-14">
                    {row.num}
                  </td>
                  <td className={wrap ? 'whitespace-pre-wrap break-all' : 'whitespace-pre'}>
                    {language === 'cpp' ? renderCppLine(row.text, row.num) : row.text}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {totalPages > 1 && (
        <div className="px-4 py-2 bg-[#13161C] border-t border-[#232936] flex items-center justify-between gap-4 text-xs text-[#64748B]">
          <span className="tabular-nums">
            {indexedLines ? `Найдено ${totalItems} совпадений · ` : ''}
            Строки {startIdx + 1}–{Math.min(startIdx + LINES_PER_PAGE, totalItems)} из {totalItems}
            {' '}(в скачиваемом файле — весь дамп целиком)
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={safePage === 0}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              className="p-1 rounded bg-[#191D26] hover:bg-[#232936] text-[#CBD5E1] disabled:opacity-40"
              aria-label="Предыдущая страница"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="font-mono tabular-nums text-[#CBD5E1]">
              {safePage + 1} / {totalPages}
            </span>
            <button
              type="button"
              disabled={safePage >= totalPages - 1}
              onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
              className="p-1 rounded bg-[#191D26] hover:bg-[#232936] text-[#CBD5E1] disabled:opacity-40"
              aria-label="Следующая страница"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
