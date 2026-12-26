import { demangleSymbol } from './demangle';

export interface ElfHeaderInfo {
  isElf: boolean;
  fileName: string;
  fileSize: number;
  elfClass: 'ELF32' | 'ELF64';
  endianness: 'Little Endian' | 'Big Endian';
  osAbi: string;
  type: string;
  machine: string;
  entryPoint: string;
  phOffset: number;
  shOffset: number;
  phEntrySize: number;
  phCount: number;
  shEntrySize: number;
  shCount: number;
  shStrIndex: number;
  soname: string | null;
  buildId: string | null;
  neededLibs: string[];
  rpath: string | null;
  runpath: string | null;
  isStripped: boolean;
  hasDebugSections: boolean;
}

export interface ElfProgramHeader {
  index: number;
  type: string;
  flags: string;
  offset: number;
  vaddr: string;
  paddr: string;
  fileSize: number;
  memSize: number;
  align: number;
}

export interface ElfSectionHeader {
  index: number;
  name: string;
  type: string;
  flags: string;
  addr: string;
  offset: number;
  size: number;
  link: number;
  info: number;
  align: number;
  entSize: number;
}

export interface ElfSymbol {
  id: number;
  rawName: string;
  demangled: string;
  namespace: string;
  shortName: string;
  isMangled: boolean;
  isJni: boolean;
  value: string;
  valueNum: bigint;
  size: number;
  binding: string;
  type: string;
  visibility: string;
  section: string;
  source: '.dynsym' | '.symtab';
  isExport: boolean;
  isImport: boolean;
}

export interface ExtractedString {
  id: number;
  offset: number;
  section: string;
  value: string;
  length: number;
}

export interface RelocationSummary {
  section: string;
  type: string;
  count: number;
  size: number;
}

export interface ParsedElf {
  header: ElfHeaderInfo;
  programHeaders: ElfProgramHeader[];
  sections: ElfSectionHeader[];
  symbols: ElfSymbol[];
  strings: ExtractedString[];
  initArray: string[];
  finiArray: string[];
  relocations: RelocationSummary[];
  stats: {
    totalSymbols: number;
    exportsCount: number;
    importsCount: number;
    internalCount: number;
    functionsCount: number;
    objectsCount: number;
    jniCount: number;
    demangledCount: number;
    stringsCount: number;
    relocationsCount: number;
  };
  rawBytes: Uint8Array;
}

const MACHINE_MAP: Record<number, string> = {
  0: 'No machine',
  3: 'x86 (i386)',
  8: 'MIPS',
  20: 'PowerPC',
  21: 'PowerPC64',
  40: 'ARM (armeabi-v7a)',
  62: 'x86_64 (AMD64)',
  183: 'AArch64 (arm64-v8a)',
  243: 'RISC-V',
  258: 'LoongArch',
};

const ELF_TYPE_MAP: Record<number, string> = {
  0: 'ET_NONE',
  1: 'ET_REL (Relocatable)',
  2: 'ET_EXEC (Executable)',
  3: 'ET_DYN (Shared Object)',
  4: 'ET_CORE (Core Dump)',
};

const OS_ABI_MAP: Record<number, string> = {
  0: 'System V (Linux/Android)',
  3: 'GNU/Linux',
  9: 'FreeBSD',
  12: 'OpenBSD',
};

const PT_TYPE_MAP: Record<number, string> = {
  0: 'PT_NULL',
  1: 'PT_LOAD',
  2: 'PT_DYNAMIC',
  3: 'PT_INTERP',
  4: 'PT_NOTE',
  5: 'PT_SHLIB',
  6: 'PT_PHDR',
  7: 'PT_TLS',
  0x6474e550: 'PT_GNU_EH_FRAME',
  0x6474e551: 'PT_GNU_STACK',
  0x6474e552: 'PT_GNU_RELRO',
  0x6474e553: 'PT_GNU_PROPERTY',
};

const SHT_TYPE_MAP: Record<number, string> = {
  0: 'NULL',
  1: 'PROGBITS',
  2: 'SYMTAB',
  3: 'STRTAB',
  4: 'RELA',
  5: 'HASH',
  6: 'DYNAMIC',
  7: 'NOTE',
  8: 'NOBITS',
  9: 'REL',
  10: 'SHLIB',
  11: 'DYNSYM',
  14: 'INIT_ARRAY',
  15: 'FINI_ARRAY',
  16: 'PREINIT_ARRAY',
  17: 'GROUP',
  18: 'SYMTAB_SHNDX',
  0x6ffffff6: 'GNU_HASH',
  0x6ffffffd: 'GNU_VERDEF',
  0x6ffffffe: 'GNU_VERNEED',
  0x6fffffff: 'GNU_VERSYM',
};

const STB_MAP: Record<number, string> = {
  0: 'LOCAL',
  1: 'GLOBAL',
  2: 'WEAK',
  10: 'GNU_UNIQUE',
};

const STT_MAP: Record<number, string> = {
  0: 'NOTYPE',
  1: 'OBJECT',
  2: 'FUNC',
  3: 'SECTION',
  4: 'FILE',
  5: 'COMMON',
  6: 'TLS',
  10: 'GNU_IFUNC',
};

const STV_MAP: Record<number, string> = {
  0: 'DEFAULT',
  1: 'INTERNAL',
  2: 'HIDDEN',
  3: 'PROTECTED',
};

function toHex(val: bigint, padWidth: number): string {
  return '0x' + val.toString(16).padStart(padWidth, '0');
}

function readCString(bytes: Uint8Array, offset: number, maxLen = 4096): string {
  if (offset < 0 || offset >= bytes.length) return '';
  let end = offset;
  const limit = Math.min(bytes.length, offset + maxLen);
  while (end < limit && bytes[end] !== 0) {
    end++;
  }
  const decoder = new TextDecoder('utf-8', { fatal: false });
  return decoder.decode(bytes.subarray(offset, end));
}

function formatSectionFlags(flags: bigint): string {
  let out = '';
  if ((flags & 0x2n) !== 0n) out += 'A'; // SHF_ALLOC
  if ((flags & 0x1n) !== 0n) out += 'W'; // SHF_WRITE
  if ((flags & 0x4n) !== 0n) out += 'X'; // SHF_EXECINSTR
  if ((flags & 0x10n) !== 0n) out += 'M'; // SHF_MERGE
  if ((flags & 0x20n) !== 0n) out += 'S'; // SHF_STRINGS
  if ((flags & 0x40n) !== 0n) out += 'I'; // SHF_INFO_LINK
  if ((flags & 0x400n) !== 0n) out += 'T'; // SHF_TLS
  return out || '—';
}

function formatPhFlags(flags: number): string {
  let out = '';
  if ((flags & 4) !== 0) out += 'R';
  if ((flags & 2) !== 0) out += 'W';
  if ((flags & 1) !== 0) out += 'X';
  return out || '—';
}

function extractStringsFromSlice(
  bytes: Uint8Array,
  start: number,
  size: number,
  sectionName: string,
  minLen: number,
  limit: number,
  out: ExtractedString[],
  seen: Set<string>
) {
  const end = Math.min(bytes.length, start + size);
  let i = Math.max(0, start);
  while (i < end && out.length < limit) {
    if (bytes[i] >= 0x20 && bytes[i] <= 0x7e) {
      const strStart = i;
      while (i < end && (bytes[i] >= 0x20 && bytes[i] <= 0x7e || bytes[i] === 0x09)) {
        i++;
      }
      const len = i - strStart;
      if (len >= minLen) {
        const val = new TextDecoder('ascii').decode(bytes.subarray(strStart, Math.min(i, strStart + 240)));
        if (!seen.has(val)) {
          seen.add(val);
          out.push({
            id: out.length,
            offset: strStart,
            section: sectionName,
            value: val,
            length: len,
          });
        }
      }
    } else {
      i++;
    }
  }
}

export function parseElfBuffer(buffer: ArrayBuffer, fileName: string): ParsedElf {
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 52) {
    throw new Error('Файл слишком маленький — это не корректная ELF / .so библиотека.');
  }

  // Check ELF magic: 0x7F 'E' 'L' 'F'
  if (bytes[0] !== 0x7f || bytes[1] !== 0x45 || bytes[2] !== 0x4c || bytes[3] !== 0x46) {
    throw new Error('Неверная сигнатура файла: отсутствует заголовок ELF (0x7F E L F). Убедитесь, что это .so библиотека.');
  }

  const eiClass = bytes[4];
  const eiData = bytes[5];
  const eiOsAbi = bytes[7];

  if (eiClass !== 1 && eiClass !== 2) {
    throw new Error(`Неподдерживаемый класс ELF: ${eiClass}. Ожидается ELF32 или ELF64.`);
  }
  if (eiData !== 1 && eiData !== 2) {
    throw new Error(`Неподдерживаемый порядок байт ELF: ${eiData}.`);
  }

  const is64 = eiClass === 2;
  const le = eiData === 1;
  const view = new DataView(buffer);

  const readU16 = (off: number) => (off + 2 <= bytes.length ? view.getUint16(off, le) : 0);
  const readU32 = (off: number) => (off + 4 <= bytes.length ? view.getUint32(off, le) : 0);
  const readU64 = (off: number) => (off + 8 <= bytes.length ? view.getBigUint64(off, le) : 0n);

  const eType = readU16(16);
  const eMachine = readU16(18);
  const eEntry = is64 ? readU64(24) : BigInt(readU32(24));
  const ePhOff = is64 ? Number(readU64(32)) : readU32(28);
  const eShOff = is64 ? Number(readU64(40)) : readU32(32);
  const ePhEntSize = readU16(is64 ? 54 : 42);
  const ePhNum = readU16(is64 ? 56 : 44);
  const eShEntSize = readU16(is64 ? 58 : 46);
  const eShNum = readU16(is64 ? 60 : 48);
  const eShStrNdx = readU16(is64 ? 62 : 50);

  // Parse Program Headers
  const programHeaders: ElfProgramHeader[] = [];
  if (ePhOff > 0 && ePhNum > 0 && ePhEntSize >= (is64 ? 56 : 32)) {
    const safePhNum = Math.min(ePhNum, 256);
    for (let i = 0; i < safePhNum; i++) {
      const base = ePhOff + i * ePhEntSize;
      if (base + (is64 ? 56 : 32) > bytes.length) break;
      const pType = readU32(base);
      const pFlags = is64 ? readU32(base + 4) : readU32(base + 24);
      const pOffset = is64 ? Number(readU64(base + 8)) : readU32(base + 4);
      const pVaddr = is64 ? readU64(base + 16) : BigInt(readU32(base + 8));
      const pPaddr = is64 ? readU64(base + 24) : BigInt(readU32(base + 12));
      const pFilesz = is64 ? Number(readU64(base + 32)) : readU32(base + 16);
      const pMemsz = is64 ? Number(readU64(base + 40)) : readU32(base + 20);
      const pAlign = is64 ? Number(readU64(base + 48)) : readU32(base + 28);
      programHeaders.push({
        index: i,
        type: PT_TYPE_MAP[pType] ?? `0x${pType.toString(16)}`,
        flags: formatPhFlags(pFlags),
        offset: pOffset,
        vaddr: toHex(pVaddr, is64 ? 12 : 8),
        paddr: toHex(pPaddr, is64 ? 12 : 8),
        fileSize: pFilesz,
        memSize: pMemsz,
        align: pAlign,
      });
    }
  }

  // Parse Section Headers
  const rawSections: Array<{
    index: number;
    shName: number;
    shType: number;
    shFlags: bigint;
    shAddr: bigint;
    shOffset: number;
    shSize: number;
    shLink: number;
    shInfo: number;
    shAlign: number;
    shEntSize: number;
  }> = [];

  if (eShOff > 0 && eShNum > 0 && eShEntSize >= (is64 ? 64 : 40)) {
    const safeShNum = Math.min(eShNum, 512);
    for (let i = 0; i < safeShNum; i++) {
      const base = eShOff + i * eShEntSize;
      if (base + (is64 ? 64 : 40) > bytes.length) break;
      rawSections.push({
        index: i,
        shName: readU32(base),
        shType: readU32(base + 4),
        shFlags: is64 ? readU64(base + 8) : BigInt(readU32(base + 8)),
        shAddr: is64 ? readU64(base + 16) : BigInt(readU32(base + 12)),
        shOffset: is64 ? Number(readU64(base + 24)) : readU32(base + 16),
        shSize: is64 ? Number(readU64(base + 32)) : readU32(base + 20),
        shLink: readU32(is64 ? base + 40 : base + 24),
        shInfo: readU32(is64 ? base + 44 : base + 28),
        shAlign: is64 ? Number(readU64(base + 48)) : readU32(base + 32),
        shEntSize: is64 ? Number(readU64(base + 56)) : readU32(base + 36),
      });
    }
  }

  const shStrSec = rawSections[eShStrNdx];
  const sections: ElfSectionHeader[] = rawSections.map((s) => ({
    index: s.index,
    name: shStrSec ? readCString(bytes, shStrSec.shOffset + s.shName) || `(sec_${s.index})` : `(sec_${s.index})`,
    type: SHT_TYPE_MAP[s.shType] ?? `0x${s.shType.toString(16)}`,
    flags: formatSectionFlags(s.shFlags),
    addr: toHex(s.shAddr, is64 ? 12 : 8),
    offset: s.shOffset,
    size: s.shSize,
    link: s.shLink,
    info: s.shInfo,
    align: s.shAlign,
    entSize: s.shEntSize,
  }));

  // Parse GNU Build ID from .note.gnu.build-id
  let buildId: string | null = null;
  const noteSec = sections.find((s) => s.name === '.note.gnu.build-id');
  if (noteSec && noteSec.size >= 16 && noteSec.offset + noteSec.size <= bytes.length) {
    const nNamesz = readU32(noteSec.offset);
    const nDescsz = readU32(noteSec.offset + 4);
    const nType = readU32(noteSec.offset + 8);
    if (nType === 3 && nDescsz > 0 && nDescsz <= 64) {
      const alignedName = Math.ceil(nNamesz / 4) * 4;
      const descOff = noteSec.offset + 12 + alignedName;
      if (descOff + nDescsz <= bytes.length) {
        buildId = Array.from(bytes.subarray(descOff, descOff + nDescsz))
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('');
      }
    }
  }

  // Parse Dynamic section (.dynamic)
  const neededLibs: string[] = [];
  let soname: string | null = null;
  let rpath: string | null = null;
  let runpath: string | null = null;

  const dynSecRaw = rawSections.find((s) => s.shType === 6);
  const dynStrSec =
    dynSecRaw && rawSections[dynSecRaw.shLink]
      ? rawSections[dynSecRaw.shLink]
      : rawSections.find((s, i) => sections[i]?.name === '.dynstr');

  if (dynSecRaw && dynStrSec && dynSecRaw.shOffset + dynSecRaw.shSize <= bytes.length) {
    const entSize = is64 ? 16 : 8;
    const count = Math.min(Math.floor(dynSecRaw.shSize / entSize), 1024);
    for (let i = 0; i < count; i++) {
      const base = dynSecRaw.shOffset + i * entSize;
      const dTag = is64 ? Number(readU64(base)) : readU32(base);
      const dVal = is64 ? Number(readU64(base + 8)) : readU32(base + 4);
      if (dTag === 0) break; // DT_NULL
      if (dTag === 1) {
        const lib = readCString(bytes, dynStrSec.shOffset + dVal);
        if (lib) neededLibs.push(lib);
      } else if (dTag === 14) {
        soname = readCString(bytes, dynStrSec.shOffset + dVal) || null;
      } else if (dTag === 15) {
        rpath = readCString(bytes, dynStrSec.shOffset + dVal) || null;
      } else if (dTag === 29) {
        runpath = readCString(bytes, dynStrSec.shOffset + dVal) || null;
      }
    }
  }

  // Parse Symbol Tables (.dynsym & .symtab)
  const symbols: ElfSymbol[] = [];
  const seenKey = new Set<string>();
  const MAX_SYMBOLS = 100000;

  const parseSymTab = (secIdx: number, source: '.dynsym' | '.symtab') => {
    const sec = rawSections[secIdx];
    if (!sec) return;
    const strSec = rawSections[sec.shLink];
    if (!strSec) return;
    const entSize = sec.shEntSize || (is64 ? 24 : 16);
    if (entSize < (is64 ? 24 : 16)) return;
    const count = Math.min(Math.floor(sec.shSize / entSize), MAX_SYMBOLS);

    for (let i = 0; i < count; i++) {
      const base = sec.shOffset + i * entSize;
      if (base + entSize > bytes.length) break;

      const stName = readU32(base);
      const stInfo = is64 ? bytes[base + 4] : bytes[base + 12];
      const stOther = is64 ? bytes[base + 5] : bytes[base + 13];
      const stShndx = is64 ? readU16(base + 6) : readU16(base + 14);
      const stValue = is64 ? readU64(base + 8) : BigInt(readU32(base + 4));
      const stSize = is64 ? Number(readU64(base + 16)) : readU32(base + 8);

      const rawName = readCString(bytes, strSec.shOffset + stName, 1024);
      if (!rawName) continue;

      const dedupeKey = `${rawName}|${stValue.toString(16)}`;
      if (seenKey.has(dedupeKey)) continue;
      seenKey.add(dedupeKey);

      const bindingNum = stInfo >> 4;
      const typeNum = stInfo & 0x0f;
      const visNum = stOther & 0x03;

      const sectionLabel =
        stShndx === 0
          ? 'UND'
          : stShndx === 0xfff1
            ? 'ABS'
            : stShndx === 0xfff2
              ? 'COMMON'
              : sections[stShndx]?.name ?? `[${stShndx}]`;

      const isImport = stShndx === 0 && (bindingNum === 1 || bindingNum === 2);
      const isExport = stShndx !== 0 && (bindingNum === 1 || bindingNum === 2 || bindingNum === 10) && visNum !== 1 && visNum !== 2;

      const dm = demangleSymbol(rawName);

      symbols.push({
        id: symbols.length,
        rawName,
        demangled: dm.demangled,
        namespace: dm.namespace,
        shortName: dm.shortName,
        isMangled: dm.isMangled,
        isJni: dm.isJni,
        value: toHex(stValue, is64 ? 12 : 8),
        valueNum: stValue,
        size: stSize,
        binding: STB_MAP[bindingNum] ?? `${bindingNum}`,
        type: STT_MAP[typeNum] ?? `${typeNum}`,
        visibility: STV_MAP[visNum] ?? `${visNum}`,
        section: sectionLabel,
        source,
        isExport,
        isImport,
      });

      if (symbols.length >= MAX_SYMBOLS) break;
    }
  };

  let hasSymtab = false;
  rawSections.forEach((sec, idx) => {
    if (sec.shType === 11) parseSymTab(idx, '.dynsym');
    else if (sec.shType === 2) {
      hasSymtab = true;
      parseSymTab(idx, '.symtab');
    }
  });

  // Sort symbols: exports first, then functions, then alphabetical
  symbols.sort((a, b) => {
    if (a.isExport !== b.isExport) return a.isExport ? -1 : 1;
    if ((a.type === 'FUNC') !== (b.type === 'FUNC')) return a.type === 'FUNC' ? -1 : 1;
    return a.demangled.localeCompare(b.demangled);
  });

  // Extract Strings (.rodata*, .data*, .data.rel.ro, fallback full scan if sparse)
  const strings: ExtractedString[] = [];
  const seenStrings = new Set<string>();
  const MAX_STRINGS = 15000;

  const targetSections = sections.filter(
    (s) =>
      s.name.startsWith('.rodata') ||
      s.name === '.data' ||
      s.name === '.data1' ||
      s.name.startsWith('.data.rel.ro')
  );
  for (const sec of targetSections) {
    if (sec.size > 0 && sec.offset < bytes.length) {
      extractStringsFromSlice(
        bytes,
        sec.offset,
        Math.min(sec.size, 8_000_000),
        sec.name,
        4,
        MAX_STRINGS,
        strings,
        seenStrings
      );
    }
  }
  if (strings.length < 50 && bytes.length < 24_000_000) {
    extractStringsFromSlice(bytes, 0, bytes.length, 'binary', 5, MAX_STRINGS, strings, seenStrings);
  }

  // Parse .init_array / .fini_array constructor & destructor pointers
  const readPointerArray = (sectionName: string): string[] => {
    const sec = sections.find((s) => s.name === sectionName);
    if (!sec || sec.size <= 0 || sec.offset >= bytes.length) return [];
    const ptrSize = is64 ? 8 : 4;
    const count = Math.min(Math.floor(sec.size / ptrSize), 1024);
    const addrs: string[] = [];
    for (let i = 0; i < count; i++) {
      const off = sec.offset + i * ptrSize;
      if (off + ptrSize > bytes.length) break;
      const val = is64 ? readU64(off) : BigInt(readU32(off));
      addrs.push(toHex(val, is64 ? 12 : 8));
    }
    return addrs;
  };
  const initArray = readPointerArray('.init_array');
  const finiArray = readPointerArray('.fini_array');

  // Summarize relocation sections (.rela.*, .rel.*)
  const relocations: RelocationSummary[] = [];
  let relocationsCount = 0;
  for (const sec of sections) {
    if (sec.type === 'RELA' || sec.type === 'REL') {
      const ent = sec.entSize || (sec.type === 'RELA' ? (is64 ? 24 : 12) : (is64 ? 16 : 8));
      const count = ent > 0 ? Math.floor(sec.size / ent) : 0;
      relocationsCount += count;
      relocations.push({
        section: sec.name,
        type: sec.type,
        count,
        size: sec.size,
      });
    }
  }

  const hasDebugSections = sections.some((s) => s.name.startsWith('.debug_'));
  const exportsCount = symbols.filter((s) => s.isExport).length;
  const importsCount = symbols.filter((s) => s.isImport).length;
  const internalCount = Math.max(0, symbols.length - exportsCount - importsCount);

  const stats = {
    totalSymbols: symbols.length,
    exportsCount,
    importsCount,
    internalCount,
    functionsCount: symbols.filter((s) => s.type === 'FUNC' || s.type === 'GNU_IFUNC').length,
    objectsCount: symbols.filter((s) => s.type === 'OBJECT').length,
    jniCount: symbols.filter((s) => s.isJni).length,
    demangledCount: symbols.filter((s) => s.isMangled).length,
    stringsCount: strings.length,
    relocationsCount,
  };

  return {
    header: {
      isElf: true,
      fileName,
      fileSize: bytes.length,
      elfClass: is64 ? 'ELF64' : 'ELF32',
      endianness: le ? 'Little Endian' : 'Big Endian',
      osAbi: OS_ABI_MAP[eiOsAbi] ?? `ABI ${eiOsAbi}`,
      type: ELF_TYPE_MAP[eType] ?? `0x${eType.toString(16)}`,
      machine: MACHINE_MAP[eMachine] ?? `Machine 0x${eMachine.toString(16)}`,
      entryPoint: toHex(eEntry, is64 ? 12 : 8),
      phOffset: ePhOff,
      shOffset: eShOff,
      phEntrySize: ePhEntSize,
      phCount: ePhNum,
      shEntrySize: eShEntSize,
      shCount: eShNum,
      shStrIndex: eShStrNdx,
      soname,
      buildId,
      neededLibs,
      rpath,
      runpath,
      isStripped: !hasSymtab,
      hasDebugSections,
    },
    programHeaders,
    sections,
    symbols,
    strings,
    initArray,
    finiArray,
    relocations,
    stats,
    rawBytes: bytes,
  };
}
