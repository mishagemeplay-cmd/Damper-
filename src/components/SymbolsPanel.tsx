import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Code2, Search, X } from 'lucide-react';
import type { ElfSymbol } from '../lib/elfParser';

interface SymbolsPanelProps {
  symbols: ElfSymbol[];
  libraryName: string;
  token: string;
  onAuthExpired: () => void;
}

type SymbolFilter = 'all' | 'exports' | 'imports' | 'func' | 'object' | 'jni';
const PAGE_SIZE = 100;

export const SymbolsPanel: React.FC<SymbolsPanelProps> = ({
  symbols,
  libraryName,
  token,
  onAuthExpired,
}) => {
  const [filter, setFilter] = useState<SymbolFilter>('exports');
  const [query, setQuery] = useState('');
  const [showRaw, setShowRaw] = useState(false);
  const [page, setPage] = useState(0);

  const [selectedSymbol, setSelectedSymbol] = useState<ElfSymbol | null>(null);
  const [explanation, setExplanation] = useState<string>('');
  const [explaining, setExplaining] = useState(false);
  const [explainError, setExplainError] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return symbols.filter((s) => {
      if (filter === 'exports' && !s.isExport) return false;
      if (filter === 'imports' && !s.isImport) return false;
      if (filter === 'func' && s.type !== 'FUNC' && s.type !== 'GNU_IFUNC') return false;
      if (filter === 'object' && s.type !== 'OBJECT') return false;
      if (filter === 'jni' && !s.isJni) return false;
      if (!q) return true;
      return (
        s.demangled.toLowerCase().includes(q) ||
        s.rawName.toLowerCase().includes(q) ||
        s.value.toLowerCase().includes(q) ||
        s.section.toLowerCase().includes(q)
      );
    });
  }, [symbols, filter, query]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageItems = filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  const handleFilterChange = (next: SymbolFilter) => {
    setFilter(next);
    setPage(0);
  };

  const handleExplain = async (sym: ElfSymbol) => {
    setSelectedSymbol(sym);
    setExplanation('');
    setExplainError(null);
    setExplaining(true);

    try {
      const related = symbols
        .filter((other) => other.id !== sym.id && sym.namespace && other.namespace === sym.namespace)
        .slice(0, 10)
        .map((s) => s.demangled);

      const resp = await fetch('/api/explain-symbol', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          libraryName,
          rawName: sym.rawName,
          demangledName: sym.demangled,
          binding: sym.binding,
          type: sym.type,
          section: sym.section,
          size: sym.size,
          relatedSymbols: related,
        }),
      });

      if (resp.status === 401) {
        onAuthExpired();
        return;
      }

      const data = (await resp.json()) as { explanation?: string; error?: string };
      if (!resp.ok) {
        throw new Error(data.error || 'Не удалось получить описание символа.');
      }
      setExplanation(data.explanation || '');
    } catch (err) {
      setExplainError(err instanceof Error ? err.message : 'Ошибка запроса.');
    } finally {
      setExplaining(false);
    }
  };

  const tabs: Array<{ id: SymbolFilter; label: string }> = [
    { id: 'exports', label: 'Экспорты' },
    { id: 'imports', label: 'Импорты' },
    { id: 'func', label: 'Функции' },
    { id: 'object', label: 'Объекты' },
    { id: 'jni', label: 'JNI' },
    { id: 'all', label: 'Все' },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-[#13161C] border border-[#232936] rounded-lg overflow-x-auto">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => handleFilterChange(t.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                filter === t.id
                  ? 'bg-[#232936] text-white'
                  : 'text-[#94A3B8] hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2.5 flex-1 min-w-[240px] max-w-md justify-end">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(0);
              }}
              placeholder="Фильтр по имени, адресу или секции..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#13161C] border border-[#232936] focus:border-[#3B82F6] focus:outline-none rounded-md text-[#E6E9EF] placeholder:text-[#64748B]"
            />
          </div>
          <label className="flex items-center gap-1.5 text-xs text-[#94A3B8] cursor-pointer whitespace-nowrap shrink-0 select-none">
            <input
              type="checkbox"
              checked={showRaw}
              onChange={(e) => setShowRaw(e.target.checked)}
              className="rounded border-[#2F3748] bg-[#13161C] text-[#3B82F6]"
            />
            Raw
          </label>
        </div>
      </div>

      <div className="bg-[#0F1218] border border-[#232936] rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#13161C] border-b border-[#232936] text-[11px] font-medium text-[#64748B]">
                <th className="py-2.5 px-4 whitespace-nowrap">Адрес</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Размер</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Тип</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Секция</th>
                <th className="py-2.5 px-3">Имя символа</th>
                <th className="py-2.5 px-4 text-right whitespace-nowrap">Разбор</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1A202B] text-xs">
              {pageItems.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 px-4 text-center text-[#64748B]">
                    Символы по выбранному фильтру не найдены.
                  </td>
                </tr>
              ) : (
                pageItems.map((sym) => (
                  <tr key={sym.id} className="hover:bg-[#161B24] transition-colors">
                    <td className="py-2 px-4 font-mono text-[#60A5FA] tabular-nums whitespace-nowrap">
                      {sym.value}
                    </td>
                    <td className="py-2 px-3 text-right font-mono text-[#94A3B8] tabular-nums whitespace-nowrap">
                      {sym.size > 0 ? sym.size : '—'}
                    </td>
                    <td className="py-2 px-3 font-mono whitespace-nowrap">
                      <span
                        className={
                          sym.type === 'FUNC' || sym.type === 'GNU_IFUNC'
                            ? 'text-[#4ADE80]'
                            : sym.type === 'OBJECT'
                              ? 'text-[#FBBF24]'
                              : 'text-[#94A3B8]'
                        }
                      >
                        {sym.type}
                      </span>
                      <span className="text-[#475569]"> · {sym.binding}</span>
                    </td>
                    <td className="py-2 px-3 font-mono text-[#94A3B8] whitespace-nowrap">
                      {sym.section}
                    </td>
                    <td className="py-2 px-3 font-mono text-[#E6E9EF] break-all min-w-[260px]">
                      <div>{showRaw ? sym.rawName : sym.demangled}</div>
                      {!showRaw && sym.isMangled && (
                        <div className="text-[11px] text-[#64748B] truncate max-w-2xl mt-0.5">
                          {sym.rawName}
                        </div>
                      )}
                    </td>
                    <td className="py-2 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleExplain(sym)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-[#CBD5E1] bg-[#191D26] hover:bg-[#232936] border border-[#2F3748] rounded transition-colors whitespace-nowrap"
                      >
                        <Code2 className="w-3 h-3" />
                        Разобрать
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="px-4 py-2.5 bg-[#13161C] border-t border-[#232936] flex items-center justify-between gap-4 text-xs text-[#64748B]">
          <span className="tabular-nums">
            Показано {filtered.length === 0 ? 0 : safePage * PAGE_SIZE + 1}–
            {Math.min((safePage + 1) * PAGE_SIZE, filtered.length)} из {filtered.length}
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
      </div>

      {selectedSymbol && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4 py-6"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-2xl max-h-[85vh] flex flex-col bg-[#13161C] border border-[#2F3748] rounded-xl overflow-hidden shadow-2xl">
            <div className="px-5 py-4 border-b border-[#232936] flex items-start justify-between gap-4">
              <div className="min-w-0">
                <h3 className="font-display text-sm font-semibold text-white">
                  Разбор символа
                </h3>
                <p className="font-mono text-xs text-[#60A5FA] break-all mt-1">
                  {selectedSymbol.demangled}
                </p>
                <p className="text-[11px] font-mono text-[#64748B] mt-1">
                  {selectedSymbol.value} · {selectedSymbol.type} · {selectedSymbol.binding} · {selectedSymbol.section}
                  {selectedSymbol.size > 0 ? ` · ${selectedSymbol.size} байт` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedSymbol(null)}
                className="text-[#64748B] hover:text-white p-1 rounded shrink-0"
                aria-label="Закрыть"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-auto flex-1">
              {explaining ? (
                <div className="space-y-3">
                  <div className="h-4 bg-[#1E2430] rounded w-3/4 animate-pulse" />
                  <div className="h-24 bg-[#1E2430] rounded w-full animate-pulse" />
                  <div className="h-4 bg-[#1E2430] rounded w-5/6 animate-pulse" />
                </div>
              ) : explainError ? (
                <div className="p-3 rounded-lg bg-[#2A1418] border border-[#5C222B] text-xs text-[#FCA5A5]">
                  {explainError}
                </div>
              ) : (
                <pre className="whitespace-pre-wrap font-mono text-xs leading-relaxed text-[#D8DEE9]">
                  {explanation}
                </pre>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
