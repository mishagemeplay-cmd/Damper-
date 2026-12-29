import type { ParsedElf } from './elfParser';

export type EngineId = 'unity' | 'unreal' | 'godot' | 'native';

export interface EngineDefinition {
  id: EngineId;
  name: string;
  shortName: string;
  subtitle: string;
  requiresMetadata: boolean;
  exampleFiles: string;
}

export const ENGINE_DEFINITIONS: EngineDefinition[] = [
  {
    id: 'unity',
    name: 'Unity (IL2CPP)',
    shortName: 'Unity',
    subtitle: 'Нужны оба файла: libil2cpp.so + global-metadata.dat',
    requiresMetadata: true,
    exampleFiles: 'libil2cpp.so + global-metadata.dat',
  },
  {
    id: 'unreal',
    name: 'Unreal Engine',
    shortName: 'Unreal',
    subtitle: 'GNames, GUObjectArray, GWorld и классы UObject',
    requiresMetadata: false,
    exampleFiles: 'libUE4.so / libUnreal.so',
  },
  {
    id: 'godot',
    name: 'Godot Engine',
    shortName: 'Godot',
    subtitle: 'ClassDB, Variant, GDScript и нативные биндинги',
    requiresMetadata: false,
    exampleFiles: 'libgodot_android.so',
  },
  {
    id: 'native',
    name: 'Native / Другой',
    shortName: 'Native',
    subtitle: 'Любая .so библиотека (Cocos2d, NDK, C/C++, JNI)',
    requiresMetadata: false,
    exampleFiles: 'libgame.so / libmain.so',
  },
];

export function detectEngineFromFileName(fileName: string): EngineId {
  const lower = fileName.toLowerCase();
  if (lower.includes('il2cpp') || lower.includes('metadata')) return 'unity';
  if (lower.includes('ue4') || lower.includes('unreal') || lower.includes('libue')) return 'unreal';
  if (lower.includes('godot')) return 'godot';
  return 'native';
}

export function detectEngineFromElf(elf: ParsedElf): EngineId {
  const fromName = detectEngineFromFileName(elf.header.fileName);
  if (fromName !== 'native') return fromName;

  const hasUnity = elf.symbols.some((s) => s.rawName.startsWith('il2cpp_'));
  if (hasUnity) return 'unity';

  const hasUnreal = elf.symbols.some(
    (s) =>
      s.rawName.includes('GNames') ||
      s.rawName.includes('GUObjectArray') ||
      s.rawName.includes('GWorld') ||
      s.rawName.includes('FNamePool')
  );
  if (hasUnreal) return 'unreal';

  const hasGodot = elf.symbols.some(
    (s) => s.rawName.includes('godot_gdnative') || s.demangled.includes('ClassDB::')
  );
  if (hasGodot) return 'godot';

  return 'native';
}
