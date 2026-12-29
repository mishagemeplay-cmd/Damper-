import type { ParsedElf, ElfSymbol } from './elfParser';
import type { EngineId } from './engines';

export const APP_AUTHOR = 'Grayp';

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function sanitizeGuard(name: string): string {
  return (
    name
      .replace(/[^a-zA-Z0-9]/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '')
      .toUpperCase() + '_H'
  );
}

function groupByNamespace(symbols: ElfSymbol[]): Map<string, ElfSymbol[]> {
  const groups = new Map<string, ElfSymbol[]>();
  for (const sym of symbols) {
    const key = sym.isJni
      ? `JNI :: ${sym.namespace}`
      : sym.namespace
        ? sym.namespace
        : sym.type === 'OBJECT'
          ? 'Global Data'
          : 'C Symbols';
    const arr = groups.get(key) ?? [];
    arr.push(sym);
    groups.set(key, arr);
  }
  return groups;
}

function escapeCComment(str: string): string {
  return str.replace(/\*\//g, '* /').replace(/[\r\n]+/g, ' ');
}

export interface FullHeaderOptions {
  includeInternal?: boolean;
  includeStrings?: boolean;
}

export function generateReadableHeader(
  elf: ParsedElf,
  options: FullHeaderOptions = {}
): string {
  const includeInternal = options.includeInternal ?? true;
  const includeStrings = options.includeStrings ?? true;

  const { header, programHeaders, sections, symbols, strings, initArray, finiArray, relocations, stats } = elf;
  const guard = sanitizeGuard(header.soname || header.fileName);
  const lines: string[] = [];

  lines.push(`#pragma once`);
  lines.push(`#ifndef ${guard}`);
  lines.push(`#define ${guard}`);
  lines.push('');
  lines.push(`/*`);
  lines.push(` * ============================================================================`);
  lines.push(` *  ПОЛНЫЙ ДАМП ELF / .so БИБЛИОТЕКИ`);
  lines.push(` *  Инструмент:  SO Dumper Studio`);
  lines.push(` *  Автор:       ${APP_AUTHOR}`);
  lines.push(` * ============================================================================`);
  lines.push(` *  Файл:        ${header.fileName} (${formatBytes(header.fileSize)})`);
  if (header.soname) lines.push(` *  SONAME:      ${header.soname}`);
  lines.push(` *  Формат:      ${header.elfClass} · ${header.machine} · ${header.endianness}`);
  lines.push(` *  OS/ABI:      ${header.osAbi}`);
  lines.push(` *  Тип файла:   ${header.type}`);
  lines.push(` *  Точка входа: ${header.entryPoint}`);
  if (header.buildId) lines.push(` *  Build ID:    ${header.buildId}`);
  if (header.runpath) lines.push(` *  RUNPATH:     ${header.runpath}`);
  if (header.rpath) lines.push(` *  RPATH:       ${header.rpath}`);
  lines.push(` *  Отладка:     ${header.hasDebugSections ? 'есть .debug_* секции' : 'отсутствуют (.debug_*)'}`);
  lines.push(` *  Таблица:     ${header.isStripped ? 'stripped (только .dynsym)' : 'полная (.symtab + .dynsym)'}`);
  lines.push(` *  ----------------------------------------------------------------------------`);
  lines.push(` *  Всего символов:  ${stats.totalSymbols}`);
  lines.push(` *    Экспорты:      ${stats.exportsCount}`);
  lines.push(` *    Импорты (UND): ${stats.importsCount}`);
  lines.push(` *    Внутренние:    ${stats.internalCount}`);
  lines.push(` *    Функции:       ${stats.functionsCount}`);
  lines.push(` *    Объекты:       ${stats.objectsCount}`);
  lines.push(` *    C++ (demang.): ${stats.demangledCount}`);
  lines.push(` *    JNI-методы:    ${stats.jniCount}`);
  lines.push(` *  Секции / Сегм.:  ${sections.length} / ${programHeaders.length}`);
  lines.push(` *  Релокации:       ${stats.relocationsCount}`);
  lines.push(` *  Строки:          ${stats.stringsCount}`);
  lines.push(` * ============================================================================`);
  lines.push(` */`);
  lines.push('');
  lines.push('#include <cstdint>');
  lines.push('#include <cstddef>');
  if (stats.jniCount > 0) {
    lines.push('#include <jni.h>');
  }
  lines.push('');

  // 1. Dynamic library dependencies
  if (header.neededLibs.length > 0) {
    lines.push('// ============================================================================');
    lines.push(`// 1. ЗАВИСИМОСТИ ДИНАМИЧЕСКОГО КОМПОНОВЩИКА (DT_NEEDED: ${header.neededLibs.length})`);
    lines.push('// ============================================================================');
    for (const lib of header.neededLibs) {
      lines.push(`//   #link "${lib}"`);
    }
    lines.push('');
  }

  // 2. Program Headers
  if (programHeaders.length > 0) {
    lines.push('// ============================================================================');
    lines.push(`// 2. ПРОГРАММНЫЕ ЗАГОЛОВКИ / СЕГМЕНТЫ (Program Headers: ${programHeaders.length})`);
    lines.push('// ============================================================================');
    lines.push('//   #  Тип               Флаги  Вирт. адрес        Смещение     Файл         Память');
    for (const ph of programHeaders) {
      const idx = String(ph.index).padStart(2, ' ');
      const type = ph.type.padEnd(17, ' ');
      const flags = ph.flags.padEnd(5, ' ');
      const vaddr = ph.vaddr.padEnd(18, ' ');
      const off = `0x${ph.offset.toString(16)}`.padEnd(12, ' ');
      const fsz = formatBytes(ph.fileSize).padEnd(12, ' ');
      const msz = formatBytes(ph.memSize);
      lines.push(`//  ${idx}  ${type} ${flags}  ${vaddr} ${off} ${fsz} ${msz}`);
    }
    lines.push('');
  }

  // 3. Section Headers
  if (sections.length > 0) {
    lines.push('// ============================================================================');
    lines.push(`// 3. ТАБЛИЦА СЕКЦИЙ (Section Headers: ${sections.length})`);
    lines.push('// ============================================================================');
    lines.push('//   #  Имя                           Тип           Флаги  Адрес              Смещение     Размер');
    for (const s of sections) {
      const idx = String(s.index).padStart(2, ' ');
      const name = s.name.padEnd(28, ' ');
      const type = s.type.padEnd(13, ' ');
      const flags = s.flags.padEnd(6, ' ');
      const addr = s.addr.padEnd(18, ' ');
      const off = `0x${s.offset.toString(16)}`.padEnd(12, ' ');
      const sz = formatBytes(s.size);
      lines.push(`//  ${idx}  ${name}  ${type} ${flags} ${addr} ${off} ${sz}`);
    }
    lines.push('');
  }

  // 4. Relocations & Constructors/Destructors
  if (relocations.length > 0 || initArray.length > 0 || finiArray.length > 0) {
    lines.push('// ============================================================================');
    lines.push('// 4. РЕЛОКАЦИИ И КОНСТРУКТОРЫ МОДУЛЯ');
    lines.push('// ============================================================================');
    for (const r of relocations) {
      lines.push(`//   ${r.section.padEnd(20, ' ')} ${r.type.padEnd(6, ' ')} записей: ${r.count} (${formatBytes(r.size)})`);
    }
    if (initArray.length > 0) {
      lines.push(`//   .init_array (${initArray.length}): ${initArray.join(', ')}`);
    }
    if (finiArray.length > 0) {
      lines.push(`//   .fini_array (${finiArray.length}): ${finiArray.join(', ')}`);
    }
    lines.push('');
  }

  // 5. ALL Exported C functions and objects
  const exports = symbols.filter((s) => s.isExport);
  const jniExports = exports.filter((s) => s.isJni);
  const cExports = exports.filter((s) => !s.isJni && !s.namespace && !s.isMangled);
  const cppExports = exports.filter((s) => !s.isJni && (s.namespace || s.isMangled));

  if (cExports.length > 0) {
    lines.push('// ============================================================================');
    lines.push(`// 5. ЭКСПОРТИРУЕМЫЕ C-ФУНКЦИИ И ГЛОБАЛЬНЫЕ ОБЪЕКТЫ (ВСЕГО: ${cExports.length})`);
    lines.push('// ============================================================================');
    lines.push('#ifdef __cplusplus');
    lines.push('extern "C" {');
    lines.push('#endif');
    lines.push('');
    for (const sym of cExports) {
      const meta = `/* @ ${sym.value} | ${sym.section} | ${sym.binding} | ${sym.type}${sym.size ? ` | ${sym.size}B` : ''} */`;
      if (sym.type === 'OBJECT') {
        lines.push(`extern const uint8_t ${sym.rawName}[${sym.size || 0}]; ${meta}`);
      } else if (sym.type === 'FUNC' || sym.type === 'GNU_IFUNC') {
        lines.push(`void* ${sym.rawName}(/* ... */); ${meta}`);
      } else {
        lines.push(`// [${sym.type}] ${sym.rawName} ${meta}`);
      }
    }
    lines.push('');
    lines.push('#ifdef __cplusplus');
    lines.push('}');
    lines.push('#endif');
    lines.push('');
  }

  // 6. ALL JNI Exports
  if (jniExports.length > 0) {
    lines.push('// ============================================================================');
    lines.push(`// 6. JNI-МЕТОДЫ ANDROID / JAVA (ВСЕГО: ${jniExports.length})`);
    lines.push('// ============================================================================');
    lines.push('extern "C" {');
    for (const sym of jniExports) {
      lines.push(`// Java: ${sym.demangled}`);
      lines.push(`JNIEXPORT void JNICALL ${sym.rawName}(JNIEnv* env, jobject thiz /*, ... */); /* @ ${sym.value}${sym.size ? ` | ${sym.size}B` : ''} */`);
    }
    lines.push('}');
    lines.push('');
  }

  // 7. ALL Demangled C++ Exports grouped by namespace/class
  if (cppExports.length > 0) {
    lines.push('// ============================================================================');
    lines.push(`// 7. ЭКСПОРТИРУЕМЫЕ C++ СИМВОЛЫ — ПОЛНЫЙ СПИСОК (ВСЕГО: ${cppExports.length})`);
    lines.push('// ============================================================================');
    const grouped = groupByNamespace(cppExports);
    for (const [ns, items] of grouped) {
      const isSpecial = ns === 'C Symbols' || ns === 'Global Data';
      if (!isSpecial) {
        lines.push(`namespace ${ns} { // (${items.length})`);
      } else {
        lines.push(`// --- ${ns} (${items.length}) ---`);
      }
      for (const sym of items) {
        const indent = isSpecial ? '' : '  ';
        const decl =
          !isSpecial && sym.demangled.startsWith(`${ns}::`)
            ? sym.demangled.slice(ns.length + 2)
            : sym.demangled;
        const meta = `// @ ${sym.value} | ${sym.section} | ${sym.type}${sym.size ? ` | ${sym.size}B` : ''}`;
        lines.push(`${indent}${decl}; ${meta}`);
      }
      if (!isSpecial) {
        lines.push(`} // namespace ${ns}`);
      }
      lines.push('');
    }
  }

  // 8. ALL Internal / Local / Hidden symbols (when present, e.g. unstripped .symtab)
  if (includeInternal) {
    const internal = symbols.filter((s) => !s.isExport && !s.isImport);
    if (internal.length > 0) {
      lines.push('// ============================================================================');
      lines.push(`// 8. ВНУТРЕННИЕ / ЛОКАЛЬНЫЕ / HIDDEN СИМВОЛЫ (ВСЕГО: ${internal.length})`);
      lines.push('// ============================================================================');
      for (const sym of internal) {
        lines.push(
          `// [${sym.source} | ${sym.binding} | ${sym.visibility} | ${sym.type}] ${sym.demangled} @ ${sym.value}${sym.size ? ` (${sym.size}B)` : ''} in ${sym.section}`
        );
      }
      lines.push('');
    }
  }

  // 9. ALL Imports (UND)
  const imports = symbols.filter((s) => s.isImport);
  if (imports.length > 0) {
    lines.push('// ============================================================================');
    lines.push(`// 9. ВНЕШНИЕ ИМПОРТЫ (UND), ВЫЗЫВАЕМЫЕ БИБЛИОТЕКОЙ (ВСЕГО: ${imports.length})`);
    lines.push('// ============================================================================');
    for (const sym of imports) {
      lines.push(`// extern [${sym.binding} ${sym.type}] ${sym.demangled}`);
    }
    lines.push('');
  }

  // 10. ALL Extracted Strings
  if (includeStrings && strings.length > 0) {
    lines.push('// ============================================================================');
    lines.push(`// 10. ИЗВЛЕЧЁННЫЕ СТРОКОВЫЕ ЛИТЕРАЛЫ (ВСЕГО: ${strings.length})`);
    lines.push('// ============================================================================');
    for (const st of strings) {
      const off = `0x${st.offset.toString(16).padStart(7, '0')}`;
      lines.push(`// [${off} | ${st.section}] "${escapeCComment(st.value)}"`);
    }
    lines.push('');
  }

  lines.push(`#endif // ${guard}`);
  lines.push(`// Конец полного дампа · SO Dumper Studio · Автор: ${APP_AUTHOR}`);
  return lines.join('\n');
}

export function generateJsonReport(elf: ParsedElf): string {
  const payload = {
    tool: 'SO Dumper Studio',
    author: APP_AUTHOR,
    header: elf.header,
    stats: elf.stats,
    programHeaders: elf.programHeaders,
    sections: elf.sections,
    initArray: elf.initArray,
    finiArray: elf.finiArray,
    relocations: elf.relocations,
    symbols: elf.symbols.map((s) => ({
      name: s.demangled,
      rawName: s.rawName,
      address: s.value,
      size: s.size,
      binding: s.binding,
      type: s.type,
      visibility: s.visibility,
      section: s.section,
      source: s.source,
      kind: s.isExport ? 'export' : s.isImport ? 'import' : 'internal',
    })),
    strings: elf.strings.map((s) => ({
      offset: `0x${s.offset.toString(16)}`,
      section: s.section,
      length: s.length,
      value: s.value,
    })),
  };
  return JSON.stringify(payload, null, 2);
}

export function buildAiPayload(elf: ParsedElf, mode: 'header' | 'pseudocode' | 'overview') {
  const exportedSymbols = elf.symbols
    .filter((s) => s.isExport)
    .slice(0, 150)
    .map((s) => `${s.type} ${s.demangled} @ ${s.value}${s.size ? ` (${s.size}B)` : ''}`);

  const importedSymbols = elf.symbols
    .filter((s) => s.isImport)
    .slice(0, 60)
    .map((s) => s.demangled);

  const notableStrings = elf.strings
    .filter((s) => s.length >= 6 && s.length <= 120)
    .slice(0, 80)
    .map((s) => s.value);

  const sections = elf.sections
    .filter((s) => s.name && s.name !== '(sec_0)')
    .slice(0, 30)
    .map((s) => `${s.name} (${s.type}, ${s.flags}, ${formatBytes(s.size)})`);

  return {
    fileName: elf.header.fileName,
    architecture: elf.header.machine,
    elfClass: elf.header.elfClass,
    endianness: elf.header.endianness,
    soname: elf.header.soname || '',
    neededLibs: elf.header.neededLibs,
    sections,
    exportedSymbols,
    importedSymbols,
    notableStrings,
    mode,
  };
}

export function downloadTextFile(fileName: string, content: string, mimeType = 'text/plain'): void {
  const bridge = (window as unknown as {
    AndroidBridge?: { saveFile?: (name: string, data: string, mimeType: string) => void };
  }).AndroidBridge;
  if (bridge?.saveFile) {
    bridge.saveFile(fileName, content, mimeType);
    return;
  }
  const blob = new Blob([content], { type: `${mimeType};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function parseHexBigInt(hex: string): bigint {
  try {
    return BigInt(hex);
  } catch {
    return 0n;
  }
}

function sanitizeCsIdentifier(raw: string, fallback = 'Member'): string {
  const cleaned = raw
    .replace(/[^a-zA-Z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!cleaned) return fallback;
  return /^[0-9]/.test(cleaned) ? `_${cleaned}` : cleaned;
}

function extractMethodName(demangled: string, shortName: string): string {
  const beforeParen = (demangled.split('(')[0] || shortName).trim();
  const tail = beforeParen.split('::').pop() || shortName;
  return sanitizeCsIdentifier(tail.replace(/^~/, 'Dtor_').replace(/operator/g, 'op_'), 'Method');
}

function escapeCSharpComment(str: string): string {
  return str.replace(/[\r\n]+/g, ' ');
}

function buildOffsetResolver(elf: ParsedElf): (sym: ElfSymbol) => string {
  const loadSegments = elf.programHeaders
    .filter((ph) => ph.type === 'PT_LOAD' && ph.fileSize > 0)
    .map((ph) => ({
      vaddr: parseHexBigInt(ph.vaddr),
      memSize: BigInt(ph.memSize),
      fileSize: BigInt(ph.fileSize),
      offset: BigInt(ph.offset),
    }));

  const sectionByName = new Map(
    elf.sections.map((s) => [
      s.name,
      {
        addr: parseHexBigInt(s.addr),
        size: BigInt(s.size),
        offset: BigInt(s.offset),
      },
    ])
  );

  return (sym: ElfSymbol): string => {
    if (sym.section === 'UND' || sym.section === 'ABS' || sym.section === 'COMMON') {
      return 'N/A';
    }
    const v = sym.valueNum;
    for (const seg of loadSegments) {
      if (v >= seg.vaddr && v < seg.vaddr + seg.fileSize) {
        const fileOff = seg.offset + (v - seg.vaddr);
        return `0x${fileOff.toString(16)}`;
      }
    }
    const sec = sectionByName.get(sym.section);
    if (sec && sec.size > 0n && v >= sec.addr && v < sec.addr + sec.size) {
      const fileOff = sec.offset + (v - sec.addr);
      return `0x${fileOff.toString(16)}`;
    }
    return 'N/A';
  };
}

function formatHexUpper(val: bigint): string {
  return '0x' + val.toString(16).toUpperCase();
}

function findEngineKeySymbols(elf: ParsedElf, engine: EngineId): ElfSymbol[] {
  if (engine === 'unreal') {
    const patterns = [
      'GNames',
      'FNamePool',
      'GUObjectArray',
      'GWorld',
      'GEngine',
      'ProcessEvent',
      'StaticFindObject',
      'UObject',
      'UClass',
      'AActor',
      'APawn',
      'FProperty',
      'FField',
      'FName::',
      'FString::',
    ];
    return elf.symbols.filter((s) =>
      patterns.some((p) => s.demangled.includes(p) || s.rawName.includes(p))
    );
  }
  if (engine === 'godot') {
    const patterns = [
      'ClassDB',
      'GDScript',
      'SceneTree',
      'ResourceLoader',
      'godot_gdnative',
      'Object::_bind_methods',
      'Variant::',
      'Node::',
      'RefCounted',
    ];
    return elf.symbols.filter((s) =>
      patterns.some((p) => s.demangled.includes(p) || s.rawName.includes(p))
    );
  }
  return [];
}

function findEngineKeyStrings(elf: ParsedElf, engine: EngineId): string[] {
  if (engine === 'unreal') {
    const re = /\b(GNames|FNamePool|GUObjectArray|GWorld|GEngine|UObject|UClass|AActor|ProcessEvent|UE4|Unreal)\b/i;
    return elf.strings.filter((s) => re.test(s.value)).slice(0, 60).map((s) => s.value);
  }
  if (engine === 'godot') {
    const re = /\b(ClassDB|GDScript|Godot|SceneTree|Variant|ResourceLoader|PackedScene)\b/i;
    return elf.strings.filter((s) => re.test(s.value)).slice(0, 60).map((s) => s.value);
  }
  return [];
}

export function generateCSharpDump(elf: ParsedElf, engine: EngineId = 'native'): string {
  const {
    header,
    programHeaders,
    sections,
    symbols,
    strings,
    initArray,
    finiArray,
    relocations,
    stats,
  } = elf;

  const resolveOffset = buildOffsetResolver(elf);
  const resolveOffsetUpper = (sym: ElfSymbol): string => {
    const raw = resolveOffset(sym);
    return raw === 'N/A' ? '-1' : '0x' + raw.slice(2).toUpperCase();
  };

  const lines: string[] = [];
  const engineLabel =
    engine === 'unity'
      ? 'Unity (IL2CPP — без global-metadata.dat)'
      : engine === 'unreal'
        ? 'Unreal Engine'
        : engine === 'godot'
          ? 'Godot Engine'
          : 'Native ELF / .so';

  lines.push(`// Dumped by SO Dumper Studio (${engineLabel}) · Автор: ${APP_AUTHOR}`);
  lines.push(`// Binary: ${header.fileName} (${formatBytes(header.fileSize)})`);
  lines.push(`// Format: ${header.elfClass} | ${header.machine} | ${header.endianness} | Entry: ${header.entryPoint}`);
  if (header.soname) lines.push(`// SONAME: ${header.soname}`);
  if (header.buildId) lines.push(`// Build ID: ${header.buildId}`);
  lines.push(`// Table: ${header.isStripped ? 'stripped (.dynsym)' : 'full (.symtab + .dynsym)'} | Debug: ${header.hasDebugSections ? 'yes' : 'no'}`);
  lines.push(`// Stats: Symbols ${stats.totalSymbols} (Exports ${stats.exportsCount}, Internal ${stats.internalCount}, Imports ${stats.importsCount}) | Sections ${sections.length} | Segments ${programHeaders.length} | Relocs ${stats.relocationsCount} | Strings ${stats.stringsCount}`);
  if (engine === 'unity') {
    lines.push('// NOTE: Для полного Unity dump.cs (классы, поля, оффсеты и методы Assembly-CSharp.dll) загрузите global-metadata.dat в разделе Unity.');
  }
  lines.push('');

  // Image list matching Il2CppDumper format
  const imgName = header.soname || header.fileName;
  lines.push(`// Image 0: ${imgName} - 0`);
  for (let i = 0; i < header.neededLibs.length; i++) {
    lines.push(`// Dependency ${i}: ${header.neededLibs[i]}`);
  }
  lines.push('');

  // Section Headers summary
  if (sections.length > 0) {
    lines.push(`// Section Headers (${sections.length}):`);
    for (const s of sections) {
      if (!s.name || s.name === '(sec_0)') continue;
      lines.push(
        `//   ${s.name.padEnd(24, ' ')} ${s.type.padEnd(12, ' ')} ${s.flags.padEnd(5, ' ')} VA:${s.addr} Offset:0x${s.offset.toString(16).toUpperCase()} Size:${formatBytes(s.size)}`
      );
    }
    lines.push('');
  }

  // Relocations / init_array / fini_array
  if (relocations.length > 0 || initArray.length > 0 || finiArray.length > 0) {
    for (const r of relocations) {
      lines.push(`// Relocation: ${r.section} (${r.type}) count=${r.count} size=${formatBytes(r.size)}`);
    }
    if (initArray.length > 0) {
      lines.push(`// .init_array (${initArray.length}): ${initArray.slice(0, 16).join(', ')}${initArray.length > 16 ? ' ...' : ''}`);
    }
    if (finiArray.length > 0) {
      lines.push(`// .fini_array (${finiArray.length}): ${finiArray.slice(0, 16).join(', ')}${finiArray.length > 16 ? ' ...' : ''}`);
    }
    lines.push('');
  }

  let typeDefIndex = 0;

  // Specialized engine highlight block for Unreal / Godot
  const engineKeySyms = findEngineKeySymbols(elf, engine);
  const engineKeyStrings = findEngineKeyStrings(elf, engine);
  if (engineKeySyms.length > 0 || engineKeyStrings.length > 0) {
    const classTitle = engine === 'unreal' ? 'UnrealEngineGlobals' : 'GodotEngineGlobals';
    lines.push(`// Namespace: ${engine === 'unreal' ? 'UE' : 'Godot'}`);
    lines.push(`public static class ${classTitle} // TypeDefIndex: ${typeDefIndex++}`);
    lines.push('{');
    if (engineKeyStrings.length > 0) {
      lines.push('\t// Fields');
      for (let i = 0; i < engineKeyStrings.length; i++) {
        lines.push(`\tpublic const string Marker_${i} = ${JSON.stringify(engineKeyStrings[i])};`);
      }
      if (engineKeySyms.length > 0) lines.push('');
    }
    if (engineKeySyms.length > 0) {
      lines.push('\t// Methods');
      for (const sym of engineKeySyms) {
        const vaHex = formatHexUpper(sym.valueNum);
        const offHex = resolveOffsetUpper(sym);
        lines.push('');
        lines.push(`\t// RVA: ${vaHex} Offset: ${offHex} VA: ${vaHex}`);
        const safeName = extractMethodName(sym.demangled, sym.shortName || sym.rawName);
        lines.push(`\tpublic static IntPtr ${safeName}() { } // ${escapeCSharpComment(sym.demangled)}`);
      }
    }
    lines.push('}');
    lines.push('');
  }

  const exports = symbols.filter((s) => s.isExport);
  const jniExports = exports.filter((s) => s.isJni);
  const cExports = exports.filter((s) => !s.isJni && !s.namespace && !s.isMangled);
  const cppExports = exports.filter((s) => !s.isJni && (s.namespace || s.isMangled));
  const internalSyms = symbols.filter((s) => !s.isExport && !s.isImport);

  const emitIl2CppStyleClass = (
    ns: string,
    className: string,
    items: ElfSymbol[],
    vis: 'public' | 'internal'
  ) => {
    const fields = items.filter((s) => s.type === 'OBJECT');
    const methods = items.filter((s) => s.type !== 'OBJECT');

    lines.push(`// Namespace: ${ns}`);
    lines.push(`${vis} static class ${className} // TypeDefIndex: ${typeDefIndex++}`);
    if (fields.length === 0 && methods.length === 0) {
      lines.push('{}');
      lines.push('');
      return;
    }
    lines.push('{');
    if (fields.length > 0) {
      lines.push('\t// Fields');
      for (const sym of fields) {
        const safeName = extractMethodName(sym.demangled, sym.shortName || sym.rawName);
        const offHex = resolveOffsetUpper(sym);
        lines.push(
          `\t${vis} static readonly IntPtr ${safeName}; // ${formatHexUpper(sym.valueNum)} (Offset: ${offHex}, Size: ${sym.size}B)`
        );
      }
    }
    if (methods.length > 0) {
      if (fields.length > 0) lines.push('');
      lines.push('\t// Methods');
      for (const sym of methods) {
        const vaHex = formatHexUpper(sym.valueNum);
        const offHex = resolveOffsetUpper(sym);
        const safeName = extractMethodName(sym.demangled, sym.shortName || sym.rawName);
        lines.push('');
        lines.push(`\t// RVA: ${vaHex} Offset: ${offHex} VA: ${vaHex} // Size: ${sym.size}B | ${sym.section} | ${sym.source}`);
        if (sym.isMangled || sym.isJni) {
          lines.push(`\t// ${escapeCSharpComment(sym.demangled)}`);
        }
        if (sym.type === 'FUNC' || sym.type === 'GNU_IFUNC') {
          lines.push(`\t${vis} static IntPtr ${safeName}() { }`);
        } else {
          lines.push(`\t// [${sym.binding} ${sym.type}] ${escapeCSharpComment(sym.rawName)}`);
        }
      }
    }
    lines.push('}');
    lines.push('');
  };

  if (cExports.length > 0) {
    emitIl2CppStyleClass('', 'NativeExports', cExports, 'public');
  }
  if (jniExports.length > 0) {
    emitIl2CppStyleClass('Android.JNI', 'JniExports', jniExports, 'public');
  }
  if (cppExports.length > 0) {
    const grouped = groupByNamespace(cppExports);
    for (const [ns, items] of grouped) {
      const cleanNs = ns === 'C Symbols' || ns === 'Global Data' ? '' : ns.replace(/::/g, '.');
      const parts = cleanNs.split('.').filter(Boolean);
      const className = sanitizeCsIdentifier(parts.pop() || ns.replace(/::/g, '_'), 'NativeClass');
      const nsHeader = parts.join('.');
      emitIl2CppStyleClass(nsHeader, className, items, 'public');
    }
  }
  if (internalSyms.length > 0) {
    const grouped = groupByNamespace(internalSyms);
    for (const [ns, items] of grouped) {
      const cleanNs = ns === 'C Symbols' || ns === 'Global Data' ? 'Internal' : `Internal.${ns.replace(/::/g, '.')}`;
      const parts = cleanNs.split('.').filter(Boolean);
      const className = sanitizeCsIdentifier(parts.pop() || 'Symbols', 'InternalClass');
      const nsHeader = parts.join('.');
      emitIl2CppStyleClass(nsHeader, className, items, 'internal');
    }
  }

  // Extracted strings class
  if (strings.length > 0) {
    lines.push('// Namespace: Metadata');
    lines.push(`public static class ExtractedStrings // TypeDefIndex: ${typeDefIndex++}`);
    lines.push('{');
    lines.push('\t// Fields');
    for (let i = 0; i < strings.length; i++) {
      const st = strings[i];
      const off = `0x${st.offset.toString(16).toUpperCase().padStart(7, '0')}`;
      lines.push(`\tpublic const string Str_${i} = ${JSON.stringify(st.value)}; // ${off} (${st.section})`);
    }
    lines.push('}');
    lines.push('');
  }

  return lines.join('\n');
}
