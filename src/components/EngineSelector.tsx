import React from 'react';
import { Box, Cpu, Gamepad2, Layers } from 'lucide-react';
import { ENGINE_DEFINITIONS } from '../lib/engines';
import type { EngineId } from '../lib/engines';

interface EngineSelectorProps {
  selected: EngineId;
  onSelect: (engine: EngineId) => void;
  compact?: boolean;
}

const ENGINE_ICONS: Record<EngineId, React.ComponentType<{ className?: string }>> = {
  unity: Box,
  unreal: Gamepad2,
  godot: Layers,
  native: Cpu,
};

export const EngineSelector: React.FC<EngineSelectorProps> = ({
  selected,
  onSelect,
  compact = false,
}) => {
  if (compact) {
    return (
      <div className="flex items-center gap-1 p-1 bg-[#13161C] border border-[#232936] rounded-lg overflow-x-auto">
        {ENGINE_DEFINITIONS.map((eng) => {
          const Icon = ENGINE_ICONS[eng.id];
          const active = selected === eng.id;
          return (
            <button
              key={eng.id}
              type="button"
              onClick={() => onSelect(eng.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-[#2563EB] text-white'
                  : 'text-[#94A3B8] hover:text-white hover:bg-[#191D26]'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{eng.shortName}</span>
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 w-full max-w-4xl">
      {ENGINE_DEFINITIONS.map((eng) => {
        const Icon = ENGINE_ICONS[eng.id];
        const active = selected === eng.id;
        return (
          <button
            key={eng.id}
            type="button"
            onClick={() => onSelect(eng.id)}
            className={`text-left p-4 rounded-xl border transition-colors flex flex-col gap-2 ${
              active
                ? 'bg-[#131D30] border-[#3B82F6] text-white'
                : 'bg-[#11141B] border-[#232936] text-[#CBD5E1] hover:border-[#3A455C] hover:bg-[#151922]'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Icon
                  className={`w-4 h-4 shrink-0 ${active ? 'text-[#60A5FA]' : 'text-[#64748B]'}`}
                />
                <span className="font-display text-sm font-semibold truncate">{eng.name}</span>
              </div>
              {eng.requiresMetadata && (
                <span className="text-[10px] font-mono text-[#60A5FA] whitespace-nowrap shrink-0">
                  2 файла
                </span>
              )}
            </div>
            <p className="text-xs text-[#94A3B8] leading-snug">{eng.subtitle}</p>
            <span className="text-[11px] font-mono text-[#64748B] truncate mt-auto pt-1">
              {eng.exampleFiles}
            </span>
          </button>
        );
      })}
    </div>
  );
};
