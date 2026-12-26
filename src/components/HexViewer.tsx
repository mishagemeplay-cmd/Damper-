import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { ElfSectionHeader } from '../lib/elfParser';

interface HexViewerProps {
  bytes: Uint8Array;
  sections: ElfSectionHeader[];
}

const BYTES_PER_ROW = 16;
const ROWS_PER_PAGE = 32;
const PAGE_SIZE = BYTES_PER_ROW * ROWS_PER_PAGE;

export const HexViewer: React.FC<HexViewerProps> = ({ bytes, sections }) => {
  const [offset, setOffset] = useState(0);
  const [jumpInput, setJumpInput] = useState('0x0');

  const maxOffset = Math.max(0, bytes.length - PAGE_SIZE);

  const rows = useMemo(() => {
    const start = Math.max(0, Math.min(offset, Math.max(0, bytes.length - 1)));
    const result: Array<{ addr: number; hex: string[]; ascii: string }> = [];
    for (let r = 0; r < ROWS_PER_PAGE; r++) {
      const rowStart = start + r * BYTES_PER_ROW;
      if (rowStart >= bytes.length) break;
      const hex: string[] = [];
      let ascii = '';
      for (let c = 0; c < BYTES_PER_ROW; c++) {
        if (rowStart + c < bytes.length) {
          const b = bytes[rowStart + c];
          hex.push(b.toString(16).padStart(2, '0'));
          ascii += b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : '.';
        } else {
          hex.push('  ');
          ascii += ' ';
        }
      }
      result.push({ addr: rowStart, hex, ascii });
    }
    return result;
  }, [bytes, offset]);

  const jumpTo = (target: number) => {
    const clamped = Math.max(0, Math.min(target, maxOffset));
    const aligned = Math.floor(clamped / BYTES_PER_ROW) * BYTES_PER_ROW;
    setOffset(aligned);
    setJumpInput('0x' + aligned.toString(16));
  };

  const handleJumpSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = jumpInput.trim();
    const parsed = cleaned.startsWith('0x') || cleaned.startsWith('0X')
      ? parseInt(cleaned, 16)
      : parseInt(cleaned, 10);
    if (!Number.isNaN(parsed)) {
      jumpTo(parsed);
    }
  };

  return (
    <div className="bg-[#0F1218] border border-[#232936] rounded-xl overflow-hidden">
      <div className="px-4 py-2.5 bg-[#13161C] border-b border-[#232936] flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="Перейти к секции"
            onChange={(e) => {
              const secOff = Number(e.target.value);
              if (!Number.isNaN(secOff)) jumpTo(secOff);
            }}
            defaultValue="0"
            className="px-2.5 py-1.5 text-xs bg-[#0C0E12] border border-[#232936] rounded-md text-[#E6E9EF] focus:outline-none focus:border-[#3B82F6]"
          >
            <option value="0">Начало файла (0x0)</option>
            {sections
              .filter((s) => s.size > 0 && s.offset > 0 && s.offset < bytes.length)
              .map((s) => (
                <option key={s.index} value={String(s.offset)}>
                  {s.name} (0x{s.offset.toString(16)})
                </option>
              ))}
          </select>

          <form onSubmit={handleJumpSubmit} className="flex items-center gap-1.5">
            <input
              type="text"
              value={jumpInput}
              onChange={(e) => setJumpInput(e.target.value)}
              className="w-28 px-2.5 py-1.5 text-xs font-mono bg-[#0C0E12] border border-[#232936] rounded-md text-[#E6E9EF] focus:outline-none focus:border-[#3B82F6]"
              placeholder="0x0"
            />
            <button
              type="submit"
              className="px-2.5 py-1.5 text-xs font-medium bg-[#191D26] hover:bg-[#232936] border border-[#2F3748] rounded-md text-[#CBD5E1] transition-colors whitespace-nowrap"
            >
              Перейти
            </button>
          </form>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs font-mono text-[#64748B] tabular-nums whitespace-nowrap">
            0x{offset.toString(16)} / 0x{bytes.length.toString(16)}
          </span>
          <button
            type="button"
            onClick={() => jumpTo(offset - PAGE_SIZE)}
            disabled={offset === 0}
            className="p-1.5 rounded-md bg-[#191D26] hover:bg-[#232936] border border-[#232936] text-[#CBD5E1] disabled:opacity-40 transition-colors"
            aria-label="Предыдущая страница"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => jumpTo(offset + PAGE_SIZE)}
            disabled={offset >= maxOffset}
            className="p-1.5 rounded-md bg-[#191D26] hover:bg-[#232936] border border-[#232936] text-[#CBD5E1] disabled:opacity-40 transition-colors"
            aria-label="Следующая страница"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="overflow-x-auto p-4 font-mono text-[12px] leading-[1.65] tabular-nums">
        <table className="border-collapse">
          <thead>
            <tr className="text-[#4B5568] border-b border-[#1E2430]">
              <th className="pr-5 pb-2 text-left font-medium">Offset</th>
              <th className="pr-5 pb-2 text-left font-medium">00 01 02 03 04 05 06 07  08 09 0A 0B 0C 0D 0E 0F</th>
              <th className="pb-2 text-left font-medium">ASCII</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.addr} className="hover:bg-[#161B24]">
                <td className="pr-5 text-[#60A5FA] whitespace-nowrap">
                  {row.addr.toString(16).padStart(8, '0')}
                </td>
                <td className="pr-5 text-[#CBD5E1] whitespace-nowrap">
                  {row.hex.slice(0, 8).join(' ')}
                  <span className="inline-block w-3" />
                  {row.hex.slice(8, 16).join(' ')}
                </td>
                <td className="text-[#86EFAC] whitespace-pre">{row.ascii}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
