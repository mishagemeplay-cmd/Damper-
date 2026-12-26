import type { ParsedElf, ElfSymbol } from './elfParser';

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
