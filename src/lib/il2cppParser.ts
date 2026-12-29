import type { ParsedElf } from './elfParser';
import { APP_AUTHOR, formatBytes } from './codeGenerator';

export interface Il2CppImageSummary {
  index: number;
  name: string;
  typeStart: number;
  typeCount: number;
}

export interface Il2CppFieldInfo {
  name: string;
  typeName: string;
  modifiers: string;
  offset: number | null; // null if unknown or const
  isConst: boolean;
  isStatic: boolean;
  constValue: string | null;
  token: number;
}

export interface Il2CppPropertyInfo {
  name: string;
  typeName: string;
  modifiers: string;
  hasGet: boolean;
  hasSet: boolean;
}

export interface Il2CppMethodInfo {
  name: string;
  returnType: string;
  modifiers: string;
  params: Array<{ typeName: string; name: string; modifier: string }>;
  rva: bigint | null;
  offset: bigint | null;
  va: bigint | null;
  slot: number;
  token: number;
  isGeneric: boolean;
  isAbstract: boolean;
}

export interface Il2CppTypeInfo {
  index: number;
  imageIndex: number;
  imageName: string;
  namespace: string;
  name: string;
  displayName: string;
  kind: 'class' | 'struct' | 'enum' | 'interface';
  modifiers: string;
  baseType: string | null;
  interfaces: string[];
  isFlagsEnum: boolean;
  fields: Il2CppFieldInfo[];
  properties: Il2CppPropertyInfo[];
  methods: Il2CppMethodInfo[];
  token: number;
}

export interface ParsedIl2CppDump {
  metadataFileName: string;
  metadataFileSize: number;
  metadataVersion: number;
  detectedLayout: string;
  soFileName: string;
  soFileSize: number;
  soArch: string;
  is64Bit: boolean;
  images: Il2CppImageSummary[];
  types: Il2CppTypeInfo[];
  stats: {
    imagesCount: number;
    typesCount: number;
    methodsCount: number;
    mappedMethodsCount: number;
    fieldsCount: number;
    mappedFieldOffsetsCount: number;
    mappedTypesCount: number;
    codeGenModulesFound: number;
    metadataRegFound: boolean;
  };
  warnings: string[];
}

export interface MetadataPreviewInfo {
  fileName: string;
  fileSize: number;
  version: number;
  isValid: boolean;
  imagesCount: number;
  typesCount: number;
  methodsCount: number;
  fieldsCount: number;
  layoutLabel: string;
}

interface HeaderPair {
  offset: number;
  size: number;
}

interface SegmentMap {
  vaddr: bigint;
  fileOffset: bigint;
  fileSize: bigint;
  memSize: bigint;
  flags: string;
}

const IL2CPP_SANITY = 0xfab11baf;

const TYPE_NAME_MAP: Record<number, string> = {
  0x01: 'void',
  0x02: 'bool',
  0x03: 'char',
  0x04: 'sbyte',
  0x05: 'byte',
  0x06: 'short',
  0x07: 'ushort',
  0x08: 'int',
  0x09: 'uint',
  0x0a: 'long',
  0x0b: 'ulong',
  0x0c: 'float',
  0x0d: 'double',
  0x0e: 'string',
  0x16: 'TypedReference',
  0x18: 'IntPtr',
  0x19: 'UIntPtr',
  0x1c: 'object',
};

const utf8Decoder = new TextDecoder('utf-8', { fatal: false });

function readCString(bytes: Uint8Array, offset: number, maxLen = 512): string {
  if (offset < 0 || offset >= bytes.length) return '';
  let end = offset;
  const limit = Math.min(bytes.length, offset + maxLen);
  while (end < limit && bytes[end] !== 0) {
    end++;
  }
  return utf8Decoder.decode(bytes.subarray(offset, end));
}

function isPrintableAscii(str: string): boolean {
  if (str.length === 0) return false;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    if (c < 0x20 || c > 0x7e) return false;
  }
  return true;
}

function parseHexBigInt(hex: string): bigint {
  try {
    return BigInt(hex);
  } catch {
    return 0n;
  }
}

function formatHexUpper(val: bigint): string {
  return '0x' + val.toString(16).toUpperCase();
}

function buildElfMemoryMapper(elf: ParsedElf) {
  const segments: SegmentMap[] = elf.programHeaders
    .filter((ph) => ph.type === 'PT_LOAD' && ph.fileSize > 0)
    .map((ph) => ({
      vaddr: parseHexBigInt(ph.vaddr),
      fileOffset: BigInt(ph.offset),
      fileSize: BigInt(ph.fileSize),
      memSize: BigInt(ph.memSize),
      flags: ph.flags,
    }))
    .sort((a, b) => (a.vaddr < b.vaddr ? -1 : a.vaddr > b.vaddr ? 1 : 0));

  const is64 = elf.header.elfClass === 'ELF64';
  const ptrSize = is64 ? 8 : 4;
  const le = elf.header.endianness === 'Little Endian';
  const bytes = elf.rawBytes;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  const vaToOffset = (va: bigint): number => {
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      if (va >= seg.vaddr && va < seg.vaddr + seg.fileSize) {
        const off = Number(seg.fileOffset + (va - seg.vaddr));
        if (off >= 0 && off < bytes.length) return off;
      }
    }
    return -1;
  };

  const offsetToVa = (off: number): bigint | null => {
    const bo = BigInt(off);
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      if (bo >= seg.fileOffset && bo < seg.fileOffset + seg.fileSize) {
        return seg.vaddr + (bo - seg.fileOffset);
      }
    }
    return null;
  };

  const isExecutableVa = (va: bigint): boolean => {
    if (va === 0n) return false;
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      if (seg.flags.includes('X') && va >= seg.vaddr && va < seg.vaddr + seg.fileSize) {
        return true;
      }
    }
    return false;
  };

  const readPtrAtOffset = (off: number): bigint => {
    if (off < 0 || off + ptrSize > bytes.length) return 0n;
    return is64 ? view.getBigUint64(off, le) : BigInt(view.getUint32(off, le));
  };

  const readU32AtOffset = (off: number): number => {
    if (off < 0 || off + 4 > bytes.length) return 0;
    return view.getUint32(off, le);
  };

  const readI32AtOffset = (off: number): number => {
    if (off < 0 || off + 4 > bytes.length) return 0;
    return view.getInt32(off, le);
  };

  const readU16AtOffset = (off: number): number => {
    if (off < 0 || off + 2 > bytes.length) return 0;
    return view.getUint16(off, le);
  };

  const readCStringAtVa = (va: bigint, maxLen = 256): string | null => {
    const off = vaToOffset(va);
    if (off < 0) return null;
    return readCString(bytes, off, maxLen);
  };

  // Search data sections (.data.rel.ro*, .data*) for scanning registration structs
  const dataRanges: Array<{ start: number; end: number }> = [];
  for (const sec of elf.sections) {
    if (
      sec.size > 0 &&
      sec.offset > 0 &&
      sec.offset + sec.size <= bytes.length &&
      (sec.name.startsWith('.data.rel.ro') || sec.name === '.data' || sec.name === '.got')
    ) {
      dataRanges.push({ start: sec.offset, end: sec.offset + sec.size });
    }
  }
  if (dataRanges.length === 0) {
    for (const seg of segments) {
      if (seg.flags.includes('W') || seg.flags === 'R') {
        const start = Number(seg.fileOffset);
        const end = Math.min(bytes.length, start + Number(seg.fileSize));
        if (end > start) dataRanges.push({ start, end });
      }
    }
  }

  // Search rodata sections for module name strings
  const rodataRanges: Array<{ start: number; end: number }> = [];
  for (const sec of elf.sections) {
    if (
      sec.size > 0 &&
      sec.offset + sec.size <= bytes.length &&
      sec.name.startsWith('.rodata')
    ) {
      rodataRanges.push({ start: sec.offset, end: sec.offset + sec.size });
    }
  }
  if (rodataRanges.length === 0) {
    for (const seg of segments) {
      if (!seg.flags.includes('W') && !seg.flags.includes('X')) {
        const start = Number(seg.fileOffset);
        const end = Math.min(bytes.length, start + Number(seg.fileSize));
        if (end > start) rodataRanges.push({ start, end });
      }
    }
  }

  const baseImageVa = segments.length > 0 ? segments[0].vaddr : 0n;

  return {
    segments,
    dataRanges,
    rodataRanges,
    baseImageVa,
    is64,
    ptrSize,
    le,
    bytes,
    view,
    vaToOffset,
    offsetToVa,
    isExecutableVa,
    readPtrAtOffset,
    readU32AtOffset,
    readI32AtOffset,
    readU16AtOffset,
    readCStringAtVa,
  };
}

function findAsciiStringVas(
  mapper: ReturnType<typeof buildElfMemoryMapper>,
  target: string
): bigint[] {
  const needle = new TextEncoder().encode(target + '\0');
  const found: bigint[] = [];
  const { bytes, rodataRanges, offsetToVa } = mapper;

  for (const range of rodataRanges) {
    const start = Math.max(0, range.start);
    const end = Math.min(bytes.length - needle.length, range.end);
    for (let i = start; i <= end; i++) {
      if (bytes[i] !== needle[0]) continue;
      let match = true;
      for (let j = 1; j < needle.length; j++) {
        if (bytes[i + j] !== needle[j]) {
          match = false;
          break;
        }
      }
      if (match && (i === 0 || bytes[i - 1] === 0)) {
        const va = offsetToVa(i);
        if (va !== null) found.push(va);
        if (found.length >= 8) return found;
      }
    }
  }
  return found;
}

function parseHeaderPairs(view: DataView, byteLength: number): HeaderPair[] {
  const pairs: HeaderPair[] = [];
  const maxPairs = Math.min(34, Math.floor((byteLength - 8) / 8));
  for (let i = 0; i < maxPairs; i++) {
    const off = 8 + i * 8;
    pairs.push({
      offset: view.getUint32(off, true),
      size: view.getUint32(off + 4, true),
    });
  }
  return pairs;
}

function detectMetadataLayout(
  bytes: Uint8Array,
  view: DataView,
  version: number,
  pairs: HeaderPair[]
): {
  imagesPairIdx: number;
  imageStructSize: number;
  typeDefStructSize: number;
  typeDefByvalOffset: number;
  typeDefFlagsOffset: number;
  typeDefFieldStartOffset: number;
  typeDefMethodStartOffset: number;
  typeDefPropStartOffset: number;
  typeDefInterfacesStartOffset: number;
  typeDefCountsOffset: number;
  typeDefBitfieldOffset: number;
  typeDefTokenOffset: number;
  methodStructSize: number;
  methodParamStartOffset: number;
  methodTokenOffset: number;
  methodFlagsOffset: number;
  methodSlotOffset: number;
  methodParamCountOffset: number;
  fieldStructSize: number;
  fieldTokenOffset: number;
  paramStructSize: number;
  paramTokenOffset: number;
  paramTypeOffset: number;
  propStructSize: number;
  propAttrsOffset: number;
  propTokenOffset: number;
  layoutLabel: string;
} {
  const strPair = pairs[2];
  const typeDefsPair = pairs[19];

  // Detect images pair index (20 in v24.2+ / v27 / v29 / v31; 21 in v24.0 / v24.1)
  let imagesPairIdx = 20;
  let imageStructSize = 40;

  for (const candidateIdx of [20, 21]) {
    const p = pairs[candidateIdx];
    if (!p || p.offset === 0 || p.size === 0 || p.offset + p.size > bytes.length) continue;
    for (const sz of [40, 36, 32, 44]) {
      if (p.size % sz !== 0) continue;
      const count = p.size / sz;
      if (count < 1 || count > 2000) continue;
      const nameIdx = view.getUint32(p.offset, true);
      if (nameIdx >= strPair.size) continue;
      const firstImg = readCString(bytes, strPair.offset + nameIdx, 128);
      if (
        firstImg.endsWith('.dll') ||
        firstImg.endsWith('.exe') ||
        firstImg === '__Generated' ||
        firstImg.includes('mscorlib') ||
        firstImg.includes('Assembly-CSharp')
      ) {
        imagesPairIdx = candidateIdx;
        imageStructSize = sz;
        break;
      }
    }
    if (imageStructSize && p.size % imageStructSize === 0) {
      const nameIdx = view.getUint32(p.offset, true);
      const firstImg = nameIdx < strPair.size ? readCString(bytes, strPair.offset + nameIdx, 128) : '';
      if (firstImg.endsWith('.dll') || firstImg.includes('mscorlib')) break;
    }
  }

  // Compute total types from images to pin exact Il2CppTypeDefinition size
  const imgPair = pairs[imagesPairIdx];
  const imgCount = imgPair && imageStructSize > 0 ? Math.floor(imgPair.size / imageStructSize) : 0;
  let sumTypes = 0;
  for (let i = 0; i < imgCount; i++) {
    const base = imgPair.offset + i * imageStructSize;
    if (base + 16 <= bytes.length) {
      sumTypes += view.getUint32(base + 12, true);
    }
  }

  let typeDefStructSize = 88;
  if (sumTypes > 0 && typeDefsPair.size > 0 && typeDefsPair.size % sumTypes === 0) {
    typeDefStructSize = typeDefsPair.size / sumTypes;
  } else if (version < 27) {
    typeDefStructSize = typeDefsPair.size % 92 === 0 ? 92 : typeDefsPair.size % 96 === 0 ? 96 : 88;
  } else {
    typeDefStructSize = 88;
  }

  // Exact offsets inside Il2CppTypeDefinition based on struct size
  // 88 bytes: v27 / v27.1 / v27.2 / v29 / v31 (no byrefTypeIndex, no customAttributeIndex)
  // 92 bytes: v24.2 - v24.5 (has byrefTypeIndex at +12? No: customAttributeIndex removed, byrefTypeIndex at +12)
  // 96 bytes: v24.1 (customAttributeIndex + byrefTypeIndex)
  // 100 bytes: v24.0
  let typeDefByvalOffset = 8;
  let typeDefFlagsOffset = 28;
  let typeDefFieldStartOffset = 32;
  let typeDefMethodStartOffset = 36;
  let typeDefPropStartOffset = 44;
  let typeDefInterfacesStartOffset = 52;
  let typeDefCountsOffset = 64;
  let typeDefBitfieldOffset = 80;
  let typeDefTokenOffset = 84;

  if (typeDefStructSize === 92) {
    // v24.2 - v24.5: has extra int32 (byrefTypeIndex) right after byvalTypeIndex
    typeDefByvalOffset = 8;
    typeDefFlagsOffset = 32;
    typeDefFieldStartOffset = 36;
    typeDefMethodStartOffset = 40;
    typeDefPropStartOffset = 48;
    typeDefInterfacesStartOffset = 56;
    typeDefCountsOffset = 68;
    typeDefBitfieldOffset = 84;
    typeDefTokenOffset = 88;
  } else if (typeDefStructSize === 96) {
    // v24.1
    typeDefByvalOffset = 12;
    typeDefFlagsOffset = 36;
    typeDefFieldStartOffset = 40;
    typeDefMethodStartOffset = 44;
    typeDefPropStartOffset = 52;
    typeDefInterfacesStartOffset = 60;
    typeDefCountsOffset = 72;
    typeDefBitfieldOffset = 88;
    typeDefTokenOffset = 92;
  } else if (typeDefStructSize >= 100) {
    // v24.0
    typeDefByvalOffset = 12;
    typeDefFlagsOffset = 40;
    typeDefFieldStartOffset = 44;
    typeDefMethodStartOffset = 48;
    typeDefPropStartOffset = 56;
    typeDefInterfacesStartOffset = 64;
    typeDefCountsOffset = 76;
    typeDefBitfieldOffset = 92;
    typeDefTokenOffset = 96;
  }

  // Detect Il2CppMethodDefinition size
  const methodsPair = pairs[5];
  let methodStructSize = 32;
  let methodParamStartOffset = 12;
  let methodTokenOffset = 20;
  let methodFlagsOffset = 24;
  let methodSlotOffset = 28;
  let methodParamCountOffset = 30;

  if (version >= 31 && methodsPair.size % 36 === 0 && methodsPair.size % 32 !== 0) {
    // v31.x with returnParameterToken
    methodStructSize = 36;
    methodParamStartOffset = 16;
    methodTokenOffset = 24;
    methodFlagsOffset = 28;
    methodSlotOffset = 32;
    methodParamCountOffset = 34;
  } else if (version < 27) {
    if (methodsPair.size % 52 === 0 && methodsPair.size % 32 !== 0) {
      methodStructSize = 52;
      methodParamStartOffset = 16;
      methodTokenOffset = 40;
      methodFlagsOffset = 44;
      methodSlotOffset = 48;
      methodParamCountOffset = 50;
    } else if (methodsPair.size % 48 === 0 && methodsPair.size % 32 !== 0) {
      methodStructSize = 48;
      methodParamStartOffset = 16;
      methodTokenOffset = 36;
      methodFlagsOffset = 40;
      methodSlotOffset = 44;
      methodParamCountOffset = 46;
    } else if (methodsPair.size % 40 === 0 && methodsPair.size % 32 !== 0) {
      methodStructSize = 40;
      methodParamStartOffset = 12;
      methodTokenOffset = 28;
      methodFlagsOffset = 32;
      methodSlotOffset = 36;
      methodParamCountOffset = 38;
    } else if (methodsPair.size % 36 === 0 && methodsPair.size % 32 !== 0) {
      methodStructSize = 36;
      methodParamStartOffset = 12;
      methodTokenOffset = 24;
      methodFlagsOffset = 28;
      methodSlotOffset = 32;
      methodParamCountOffset = 34;
    } else if (methodsPair.size % 32 === 0) {
      methodStructSize = 32;
    }
  } else if (version >= 27 && methodsPair.size > 0) {
    // Verify 32 vs 36 by checking token high byte (0x06xxxxxx for MethodDef)
    const testToken = (sz: number, tokOff: number) => {
      let ok = 0;
      const samples = Math.min(20, Math.floor(methodsPair.size / sz));
      for (let i = 0; i < samples; i++) {
        const t = view.getUint32(methodsPair.offset + i * sz + tokOff, true);
        if ((t >>> 24) === 0x06) ok++;
      }
      return ok;
    };
    const score32 = methodsPair.size % 32 === 0 ? testToken(32, 20) : -1;
    const score36 = methodsPair.size % 36 === 0 ? testToken(36, 24) : -1;
    const score36b = methodsPair.size % 36 === 0 ? testToken(36, 20) : -1;
    if (score36 > score32 && score36 >= score36b) {
      methodStructSize = 36;
      methodParamStartOffset = 16;
      methodTokenOffset = 24;
      methodFlagsOffset = 28;
      methodSlotOffset = 32;
      methodParamCountOffset = 34;
    } else if (score36b > score32) {
      methodStructSize = 36;
      methodParamStartOffset = 12;
      methodTokenOffset = 20;
      methodFlagsOffset = 28;
      methodSlotOffset = 32;
      methodParamCountOffset = 34;
    }
  }

  // Fields (12 bytes standard, 16 bytes on legacy v24.0)
  const fieldsPair = pairs[11];
  const fieldStructSize =
    version < 25 && fieldsPair.size % 16 === 0 && fieldsPair.size % 12 !== 0 ? 16 : 12;
  const fieldTokenOffset = fieldStructSize === 16 ? 12 : 8;

  // Parameters (12 bytes standard)
  const paramsPair = pairs[10];
  const paramStructSize =
    version < 25 && paramsPair.size % 16 === 0 && paramsPair.size % 12 !== 0 ? 16 : 12;
  const paramTokenOffset = paramStructSize === 16 ? 8 : 4;
  const paramTypeOffset = paramStructSize === 16 ? 12 : 8;

  // Properties (20 bytes standard, 24 bytes on legacy v24.0)
  const propsPair = pairs[4];
  const propStructSize =
    version < 25 && propsPair.size % 24 === 0 && propsPair.size % 20 !== 0 ? 24 : 20;
  const propAttrsOffset = 12;
  const propTokenOffset = propStructSize === 24 ? 20 : 16;

  return {
    imagesPairIdx,
    imageStructSize,
    typeDefStructSize,
    typeDefByvalOffset,
    typeDefFlagsOffset,
    typeDefFieldStartOffset,
    typeDefMethodStartOffset,
    typeDefPropStartOffset,
    typeDefInterfacesStartOffset,
    typeDefCountsOffset,
    typeDefBitfieldOffset,
    typeDefTokenOffset,
    methodStructSize,
    methodParamStartOffset,
    methodTokenOffset,
    methodFlagsOffset,
    methodSlotOffset,
    methodParamCountOffset,
    fieldStructSize,
    fieldTokenOffset,
    paramStructSize,
    paramTokenOffset,
    paramTypeOffset,
    propStructSize,
    propAttrsOffset,
    propTokenOffset,
    layoutLabel: `v${version} (TD:${typeDefStructSize}B M:${methodStructSize}B F:${fieldStructSize}B)`,
  };
}

export function previewGlobalMetadata(buffer: ArrayBuffer, fileName: string): MetadataPreviewInfo {
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 256) {
    throw new Error('Файл global-metadata.dat слишком маленький.');
  }
  const view = new DataView(buffer);
  const sanity = view.getUint32(0, true);
  if (sanity !== IL2CPP_SANITY) {
    throw new Error(
      'Неверная сигнатура global-metadata.dat (ожидается 0xFAB11BAF). Возможно, метадата зашифрована или выбрана не та версия.'
    );
  }
  const version = view.getUint32(4, true);
  if (version < 20 || version > 40) {
    throw new Error(`Неподдерживаемая версия global-metadata.dat: v${version}.`);
  }

  const pairs = parseHeaderPairs(view, bytes.length);
  const layout = detectMetadataLayout(bytes, view, version, pairs);

  const imgPair = pairs[layout.imagesPairIdx];
  const typeDefsPair = pairs[19];
  const methodsPair = pairs[5];
  const fieldsPair = pairs[11];

  return {
    fileName,
    fileSize: bytes.length,
    version,
    isValid: true,
    imagesCount: imgPair ? Math.floor(imgPair.size / layout.imageStructSize) : 0,
    typesCount: typeDefsPair ? Math.floor(typeDefsPair.size / layout.typeDefStructSize) : 0,
    methodsCount: methodsPair ? Math.floor(methodsPair.size / layout.methodStructSize) : 0,
    fieldsCount: fieldsPair ? Math.floor(fieldsPair.size / layout.fieldStructSize) : 0,
    layoutLabel: layout.layoutLabel,
  };
}

function readDefaultValue(
  dataBytes: Uint8Array,
  dataView: DataView,
  dataBaseOffset: number,
  dataIndex: number,
  typeName: string,
  enumBaseType: string | null
): string | null {
  if (dataIndex < 0) return null;
  const off = dataBaseOffset + dataIndex;
  if (off >= dataBytes.length) return null;
  const effective = (enumBaseType || typeName).toLowerCase();

  try {
    if (effective === 'bool' || effective === 'boolean') {
      return dataBytes[off] !== 0 ? 'true' : 'false';
    }
    if (effective === 'byte') return String(dataBytes[off]);
    if (effective === 'sbyte') return String(dataView.getInt8(off));
    if (effective === 'short' || effective === 'int16') {
      return off + 2 <= dataBytes.length ? String(dataView.getInt16(off, true)) : null;
    }
    if (effective === 'ushort' || effective === 'uint16') {
      return off + 2 <= dataBytes.length ? String(dataView.getUint16(off, true)) : null;
    }
    if (effective === 'char') {
      if (off + 2 <= dataBytes.length) {
        const ch = dataView.getUint16(off, true);
        return `'\\u${ch.toString(16).padStart(4, '0').toUpperCase()}'`;
      }
      return null;
    }
    if (effective === 'int' || effective === 'int32') {
      return off + 4 <= dataBytes.length ? String(dataView.getInt32(off, true)) : null;
    }
    if (effective === 'uint' || effective === 'uint32') {
      return off + 4 <= dataBytes.length ? String(dataView.getUint32(off, true)) : null;
    }
    if (effective === 'long' || effective === 'int64') {
      return off + 8 <= dataBytes.length ? String(dataView.getBigInt64(off, true)) : null;
    }
    if (effective === 'ulong' || effective === 'uint64') {
      return off + 8 <= dataBytes.length ? String(dataView.getBigUint64(off, true)) : null;
    }
    if (effective === 'float' || effective === 'single') {
      if (off + 4 <= dataBytes.length) {
        const f = dataView.getFloat32(off, true);
        return Number.isFinite(f) ? `${f}f` : '0f';
      }
      return null;
    }
    if (effective === 'double') {
      if (off + 8 <= dataBytes.length) {
        const d = dataView.getFloat64(off, true);
        return Number.isFinite(d) ? `${d}` : '0';
      }
      return null;
    }
    if (effective === 'string') {
      if (off + 4 <= dataBytes.length) {
        const len = dataView.getInt32(off, true);
        if (len >= 0 && len < 2048 && off + 4 + len <= dataBytes.length) {
          return JSON.stringify(utf8Decoder.decode(dataBytes.subarray(off + 4, off + 4 + len)));
        }
      }
      return null;
    }
    // Fallback for enums whose base type wasn't resolved yet
    if (enumBaseType === null && off + 4 <= dataBytes.length) {
      return String(dataView.getInt32(off, true));
    }
  } catch {
    return null;
  }
  return null;
}

export function parseUnityIl2Cpp(
  elf: ParsedElf,
  metadataBuffer: ArrayBuffer,
  metadataFileName: string
): ParsedIl2CppDump {
  const warnings: string[] = [];
  const metaBytes = new Uint8Array(metadataBuffer);
  if (metaBytes.length < 256) {
    throw new Error('Файл global-metadata.dat слишком маленький.');
  }
  const metaView = new DataView(metadataBuffer);
  const sanity = metaView.getUint32(0, true);
  if (sanity !== IL2CPP_SANITY) {
    throw new Error(
      'Неверная сигнатура global-metadata.dat (ожидается 0xFAB11BAF). Файл может быть зашифрован или повреждён.'
    );
  }
  const version = metaView.getUint32(4, true);
  if (version < 20 || version > 40) {
    throw new Error(`Неподдерживаемая версия global-metadata.dat: v${version}.`);
  }

  const pairs = parseHeaderPairs(metaView, metaBytes.length);
  const layout = detectMetadataLayout(metaBytes, metaView, version, pairs);

  const strPair = pairs[2];
  const strCache = new Map<number, string>();
  const getMetaString = (idx: number): string => {
    if (idx < 0 || idx >= strPair.size) return '';
    const cached = strCache.get(idx);
    if (cached !== undefined) return cached;
    const s = readCString(metaBytes, strPair.offset + idx, 512);
    strCache.set(idx, s);
    return s;
  };

  // Parse Images
  const imgPair = pairs[layout.imagesPairIdx];
  const imagesCount = imgPair ? Math.floor(imgPair.size / layout.imageStructSize) : 0;
  const images: Il2CppImageSummary[] = [];
  const typeToImage = new Map<number, number>();

  for (let i = 0; i < imagesCount; i++) {
    const base = imgPair.offset + i * layout.imageStructSize;
    if (base + 16 > metaBytes.length) break;
    const nameIndex = metaView.getUint32(base, true);
    const typeStart = metaView.getUint32(base + 8, true);
    const typeCount = metaView.getUint32(base + 12, true);
    const name = getMetaString(nameIndex) || `Image_${i}.dll`;
    images.push({ index: i, name, typeStart, typeCount });
    for (let t = 0; t < typeCount; t++) {
      typeToImage.set(typeStart + t, i);
    }
  }

  // Count TypeDefs
  const typeDefsPair = pairs[19];
  const totalTypes = Math.floor(typeDefsPair.size / layout.typeDefStructSize);

  // Build raw type names for fallback & declaring-type prefixes
  const rawTypeNames: string[] = new Array(totalTypes);
  const rawTypeNamespaces: string[] = new Array(totalTypes);
  const rawDeclaringTypes: number[] = new Array(totalTypes);

  for (let i = 0; i < totalTypes; i++) {
    const base = typeDefsPair.offset + i * layout.typeDefStructSize;
    if (base + layout.typeDefStructSize > metaBytes.length) break;
    rawTypeNames[i] = getMetaString(metaView.getUint32(base, true));
    rawTypeNamespaces[i] = getMetaString(metaView.getUint32(base + 4, true));
    rawDeclaringTypes[i] = metaView.getInt32(
      base + (layout.typeDefStructSize >= 96 ? 16 : 12),
      true
    );
  }

  const getFullTypeDefName = (typeIdx: number, depth = 0): string => {
    if (typeIdx < 0 || typeIdx >= totalTypes || depth > 8) return `Type_${typeIdx}`;
    const name = rawTypeNames[typeIdx] || `Type_${typeIdx}`;
    const decl = rawDeclaringTypes[typeIdx];
    if (decl >= 0 && decl < totalTypes && decl !== typeIdx) {
      return `${getFullTypeDefName(decl, depth + 1)}.${name}`;
    }
    return name;
  };

  // Correlate with libil2cpp.so
  const mapper = buildElfMemoryMapper(elf);
  const ptrSize = mapper.ptrSize;

  // 1. Find MetadataRegistration (types array + fieldOffsets array)
  let metadataRegFound = false;
  let typesArrayVa = 0n;
  let typesCount = 0;
  let fieldOffsetsArrayVa = 0n;
  let fieldOffsetsArePtrs = true;

  const targetCount = BigInt(totalTypes);
  if (totalTypes > 10) {
    outer: for (const range of mapper.dataRanges) {
      const alignedStart = Math.ceil(range.start / ptrSize) * ptrSize;
      const limit = range.end - ptrSize * 12;
      for (let off = alignedStart; off < limit; off += ptrSize) {
        const c1 = mapper.readPtrAtOffset(off);
        if (c1 !== targetCount) continue;
        const p1 = mapper.readPtrAtOffset(off + ptrSize);
        const c2 = mapper.readPtrAtOffset(off + ptrSize * 2);
        const p2 = mapper.readPtrAtOffset(off + ptrSize * 3);
        if (c2 === targetCount && p1 > 0n && p2 > 0n) {
          const off1 = mapper.vaToOffset(p1);
          const off2 = mapper.vaToOffset(p2);
          if (off1 >= 0 && off2 >= 0) {
            // Check types pair at off - 4*ptrSize
            const candTypesCount = mapper.readPtrAtOffset(off - ptrSize * 4);
            const candTypesPtr = mapper.readPtrAtOffset(off - ptrSize * 3);
            const typesOff = mapper.vaToOffset(candTypesPtr);
            if (
              candTypesCount >= 50n &&
              candTypesCount <= 2_500_000n &&
              typesOff >= 0
            ) {
              metadataRegFound = true;
              typesCount = Number(candTypesCount);
              typesArrayVa = candTypesPtr;
              fieldOffsetsArrayVa = p1;

              // Check whether fieldOffsets[i] entries are pointers (v24.2+) or flat int32s
              let ptrHits = 0;
              const checkSamples = Math.min(20, totalTypes);
              for (let s = 0; s < checkSamples; s++) {
                const entry = mapper.readPtrAtOffset(off1 + s * ptrSize);
                if (entry === 0n || mapper.vaToOffset(entry) >= 0) ptrHits++;
              }
              fieldOffsetsArePtrs = ptrHits >= Math.floor(checkSamples * 0.8);
              break outer;
            }
          }
        }
      }
    }
  }

  if (!metadataRegFound) {
    warnings.push(
      'Не удалось автоматически найти MetadataRegistration в libil2cpp.so — имена типов и смещения полей показаны по индексам метадаты (RVA/типы могут быть неполными).'
    );
  }

  // Build Il2CppType resolver using MetadataRegistration.types
  const typesArrayFileOff = metadataRegFound ? mapper.vaToOffset(typesArrayVa) : -1;
  const typeCacheByVa = new Map<string, string>();
  const typeCacheByIdx = new Map<number, string>();

  const resolveIl2CppTypeAtVa = (va: bigint, depth = 0): string => {
    if (va === 0n || depth > 8) return 'object';
    const key = va.toString(16);
    const cached = typeCacheByVa.get(key);
    if (cached) return cached;

    const off = mapper.vaToOffset(va);
    if (off < 0 || off + ptrSize + 4 > mapper.bytes.length) return 'object';

    const dataPtr = mapper.readPtrAtOffset(off);
    const typeEnum = mapper.bytes[off + ptrSize + 2];

    let result = TYPE_NAME_MAP[typeEnum];
    if (!result) {
      if (typeEnum === 0x11 || typeEnum === 0x12) {
        // VALUETYPE or CLASS: data holds TypeDefinitionIndex (or pointer in older runtime)
        const tdIdx = Number(dataPtr & 0xffffffffn);
        if (tdIdx >= 0 && tdIdx < totalTypes) {
          result = getFullTypeDefName(tdIdx);
        } else {
          result = `Type_${tdIdx}`;
        }
      } else if (typeEnum === 0x1d) {
        // SZARRAY
        result = `${resolveIl2CppTypeAtVa(dataPtr, depth + 1)}[]`;
      } else if (typeEnum === 0x14) {
        // ARRAY: Il2CppArrayType { Il2CppType* etype; uint8 rank; }
        const arrOff = mapper.vaToOffset(dataPtr);
        if (arrOff >= 0) {
          const elemPtr = mapper.readPtrAtOffset(arrOff);
          const rank = Math.max(1, Math.min(8, mapper.bytes[arrOff + ptrSize] || 1));
          const commas = ','.repeat(rank - 1);
          result = `${resolveIl2CppTypeAtVa(elemPtr, depth + 1)}[${commas}]`;
        } else {
          result = 'Array';
        }
      } else if (typeEnum === 0x0f) {
        // PTR
        result = `${resolveIl2CppTypeAtVa(dataPtr, depth + 1)}*`;
      } else if (typeEnum === 0x10) {
        // BYREF
        result = `ref ${resolveIl2CppTypeAtVa(dataPtr, depth + 1)}`;
      } else if (typeEnum === 0x15) {
        // GENERICINST: Il2CppGenericClass { type/index; Il2CppGenericContext { class_inst; method_inst; } }
        const gcOff = mapper.vaToOffset(dataPtr);
        if (gcOff >= 0) {
          const basePtrOrIdx = mapper.readPtrAtOffset(gcOff);
          let baseName = 'GenericType';
          if (version >= 27) {
            baseName = resolveIl2CppTypeAtVa(basePtrOrIdx, depth + 1);
          } else {
            const bIdx = Number(basePtrOrIdx & 0xffffffffn);
            baseName = bIdx >= 0 && bIdx < totalTypes ? getFullTypeDefName(bIdx) : `Type_${bIdx}`;
          }
          // Strip `1, `2 generic arity suffix from C# type name
          baseName = baseName.replace(/`\d+$/, '');

          const classInstVa = mapper.readPtrAtOffset(gcOff + ptrSize);
          const instOff = mapper.vaToOffset(classInstVa);
          if (instOff >= 0) {
            const argc = mapper.readU32AtOffset(instOff);
            const argvPtr = mapper.readPtrAtOffset(instOff + ptrSize);
            const argvOff = mapper.vaToOffset(argvPtr);
            if (argc > 0 && argc <= 12 && argvOff >= 0) {
              const args: string[] = [];
              for (let a = 0; a < argc; a++) {
                const argTypeVa = mapper.readPtrAtOffset(argvOff + a * ptrSize);
                args.push(resolveIl2CppTypeAtVa(argTypeVa, depth + 1));
              }
              result = `${baseName}<${args.join(', ')}>`;
            } else {
              result = baseName;
            }
          } else {
            result = baseName;
          }
        } else {
          result = 'GenericType';
        }
      } else if (typeEnum === 0x13) {
        result = 'T';
      } else if (typeEnum === 0x1e) {
        result = 'TM';
      } else {
        result = 'object';
      }
    }

    typeCacheByVa.set(key, result);
    return result;
  };

  const resolveTypeByIndex = (typeIdx: number): string => {
    if (typeIdx < 0) return 'void';
    const cached = typeCacheByIdx.get(typeIdx);
    if (cached) return cached;
    if (typesArrayFileOff >= 0 && typeIdx < typesCount) {
      const typePtrVa = mapper.readPtrAtOffset(typesArrayFileOff + typeIdx * ptrSize);
      const name = resolveIl2CppTypeAtVa(typePtrVa, 0);
      typeCacheByIdx.set(typeIdx, name);
      return name;
    }
    return `Type#${typeIdx}`;
  };

  // Field offset reader
  const fieldOffsetsFileOff = metadataRegFound ? mapper.vaToOffset(fieldOffsetsArrayVa) : -1;
  const getFieldOffset = (typeIdx: number, localFieldIdx: number): number | null => {
    if (fieldOffsetsFileOff < 0 || typeIdx < 0 || typeIdx >= totalTypes) return null;
    if (fieldOffsetsArePtrs) {
      const arrVa = mapper.readPtrAtOffset(fieldOffsetsFileOff + typeIdx * ptrSize);
      if (arrVa === 0n) return null;
      const arrOff = mapper.vaToOffset(arrVa);
      if (arrOff < 0) return null;
      const val = mapper.readI32AtOffset(arrOff + localFieldIdx * 4);
      if (val < 0 || val > 0x100000) return null;
      return val;
    }
    return null;
  };

  // 2. Find CodeGenModules in libil2cpp.so to map every method token -> RVA / Offset / VA
  const moduleMethodPointers = new Map<string, bigint[]>();
  const imageNameSet = new Set(images.map((im) => im.name));
  const anchorNames = ['mscorlib.dll', 'Assembly-CSharp.dll', images[0]?.name || ''].filter(Boolean);
  const anchorVas: bigint[] = [];
  for (const name of anchorNames) {
    const vas = findAsciiStringVas(mapper, name);
    for (const v of vas) anchorVas.push(v);
  }

  if (anchorVas.length > 0) {
    const anchorSet = new Set(anchorVas.map((v) => v.toString(16)));
    const candidateModuleStructs: number[] = [];

    for (const range of mapper.dataRanges) {
      const alignedStart = Math.ceil(range.start / ptrSize) * ptrSize;
      for (let off = alignedStart; off < range.end - ptrSize * 3; off += ptrSize) {
        const p = mapper.readPtrAtOffset(off);
        if (!anchorSet.has(p.toString(16))) continue;
        const count = mapper.readU32AtOffset(off + ptrSize);
        const methodPtrsVa = mapper.readPtrAtOffset(off + ptrSize * 2);
        if (count > 0 && count < 400000 && (methodPtrsVa === 0n || mapper.vaToOffset(methodPtrsVa) >= 0)) {
          candidateModuleStructs.push(off);
        }
      }
    }

    // Find the array of Il2CppCodeGenModule* containing one of the candidate structs
    const candidateVas = new Set<string>();
    for (const cOff of candidateModuleStructs) {
      const va = mapper.offsetToVa(cOff);
      if (va !== null) candidateVas.add(va.toString(16));
    }

    let bestModules: Map<string, bigint[]> = new Map();

    const tryReadCodeGenModule = (modVa: bigint): { name: string; ptrs: bigint[] } | null => {
      const modOff = mapper.vaToOffset(modVa);
      if (modOff < 0 || modOff + ptrSize * 3 > mapper.bytes.length) return null;
      const nameVa = mapper.readPtrAtOffset(modOff);
      const name = mapper.readCStringAtVa(nameVa, 160);
      if (!name || !isPrintableAscii(name) || !imageNameSet.has(name)) return null;
      const count = mapper.readU32AtOffset(modOff + ptrSize);
      if (count > 400000) return null;
      const ptrsVa = mapper.readPtrAtOffset(modOff + ptrSize * 2);
      const ptrs: bigint[] = new Array(count);
      if (count > 0 && ptrsVa > 0n) {
        const ptrsOff = mapper.vaToOffset(ptrsVa);
        if (ptrsOff < 0) return null;
        for (let m = 0; m < count; m++) {
          ptrs[m] = mapper.readPtrAtOffset(ptrsOff + m * ptrSize);
        }
      } else {
        ptrs.fill(0n);
      }
      return { name, ptrs };
    };

    for (const range of mapper.dataRanges) {
      const alignedStart = Math.ceil(range.start / ptrSize) * ptrSize;
      for (let off = alignedStart; off < range.end - ptrSize; off += ptrSize) {
        const p = mapper.readPtrAtOffset(off);
        if (!candidateVas.has(p.toString(16))) continue;

        // Walk backwards to start of array
        let start = off;
        while (start - ptrSize >= range.start) {
          const prev = mapper.readPtrAtOffset(start - ptrSize);
          if (tryReadCodeGenModule(prev)) {
            start -= ptrSize;
          } else {
            break;
          }
        }
        // Walk forward and collect all valid CodeGenModules
        const collected = new Map<string, bigint[]>();
        for (let cur = start; cur + ptrSize <= range.end; cur += ptrSize) {
          const modVa = mapper.readPtrAtOffset(cur);
          const mod = tryReadCodeGenModule(modVa);
          if (!mod) break;
          collected.set(mod.name, mod.ptrs);
        }
        if (collected.size > bestModules.size) {
          bestModules = collected;
        }
        if (bestModules.size >= images.length && images.length > 0) break;
      }
      if (bestModules.size >= images.length && images.length > 0) break;
    }

    for (const [k, v] of bestModules) {
      moduleMethodPointers.set(k, v);
    }
  }

  if (moduleMethodPointers.size === 0) {
    warnings.push(
      'Не удалось сопоставить таблицу CodeGenModules (methodPointers) в libil2cpp.so — RVA/Offset методов отмечены как -1. Проверьте, что libil2cpp.so и global-metadata.dat из одной сборки игры.'
    );
  } else if (moduleMethodPointers.size < images.length) {
    warnings.push(
      `Найдено ${moduleMethodPointers.size} из ${images.length} CodeGenModules в libil2cpp.so.`
    );
  }

  // Build FieldDefaultValues map (fieldIndex -> dataIndex)
  const fdvPair = pairs[7];
  const defaultDataPair = pairs[8];
  const fieldDefaultMap = new Map<number, number>();
  if (fdvPair && fdvPair.size > 0 && fdvPair.offset + fdvPair.size <= metaBytes.length) {
    const fdvCount = Math.floor(fdvPair.size / 12);
    for (let i = 0; i < fdvCount; i++) {
      const b = fdvPair.offset + i * 12;
      const fIdx = metaView.getInt32(b, true);
      const dIdx = metaView.getInt32(b + 8, true);
      fieldDefaultMap.set(fIdx, dIdx);
    }
  }

  const fieldsPair = pairs[11];
  const propsPair = pairs[4];
  const methodsPair = pairs[5];
  const paramsPair = pairs[10];
  const interfacesPair = pairs[16];

  // Build all TypeInfos
  const types: Il2CppTypeInfo[] = [];
  let totalFields = 0;
  let totalMethods = 0;
  let mappedMethods = 0;
  let mappedFieldOffsets = 0;

  for (let i = 0; i < totalTypes; i++) {
    const base = typeDefsPair.offset + i * layout.typeDefStructSize;
    if (base + layout.typeDefStructSize > metaBytes.length) break;

    const imageIndex = typeToImage.get(i) ?? 0;
    const imageName = images[imageIndex]?.name ?? 'Unknown.dll';
    const namespace = rawTypeNamespaces[i] || '';
    const name = rawTypeNames[i] || `Type_${i}`;
    const displayName = getFullTypeDefName(i);

    const parentIdx = metaView.getInt32(
      base + (layout.typeDefStructSize >= 96 ? 20 : 16),
      true
    );
    const flags = metaView.getUint32(base + layout.typeDefFlagsOffset, true);
    const fieldStart = metaView.getInt32(base + layout.typeDefFieldStartOffset, true);
    const methodStart = metaView.getInt32(base + layout.typeDefMethodStartOffset, true);
    const propertyStart = metaView.getInt32(base + layout.typeDefPropStartOffset, true);
    const interfacesStart = metaView.getInt32(base + layout.typeDefInterfacesStartOffset, true);

    const methodCount = metaView.getUint16(base + layout.typeDefCountsOffset, true);
    const propertyCount = metaView.getUint16(base + layout.typeDefCountsOffset + 2, true);
    const fieldCount = metaView.getUint16(base + layout.typeDefCountsOffset + 4, true);
    const interfacesCount = metaView.getUint16(base + layout.typeDefCountsOffset + 12, true);

    const bitfield = metaView.getUint32(base + layout.typeDefBitfieldOffset, true);
    const token = metaView.getUint32(base + layout.typeDefTokenOffset, true);

    const isValueType = (bitfield & 0x1) !== 0;
    const isEnum = (bitfield & 0x2) !== 0;
    const isInterface = (flags & 0x20) !== 0;
    const isAbstract = (flags & 0x80) !== 0;
    const isSealed = (flags & 0x100) !== 0;

    const vis = flags & 0x7;
    let visMod = 'internal';
    if (vis === 1 || vis === 2) visMod = 'public';
    else if (vis === 3) visMod = 'private';
    else if (vis === 4) visMod = 'protected';
    else if (vis === 5) visMod = 'internal';
    else if (vis === 6) visMod = 'private protected';
    else if (vis === 7) visMod = 'protected internal';

    let kind: Il2CppTypeInfo['kind'] = 'class';
    let modifiers = visMod;
    if (isInterface) {
      kind = 'interface';
      modifiers = `${visMod} interface`;
    } else if (isEnum) {
      kind = 'enum';
      modifiers = `${visMod} enum`;
    } else if (isValueType) {
      kind = 'struct';
      modifiers = `${visMod} struct`;
    } else if (isAbstract && isSealed) {
      kind = 'class';
      modifiers = `${visMod} static class`;
    } else if (isAbstract) {
      kind = 'class';
      modifiers = `${visMod} abstract class`;
    } else if (isSealed) {
      kind = 'class';
      modifiers = `${visMod} sealed class`;
    } else {
      modifiers = `${visMod} class`;
    }

    let baseType: string | null = null;
    if (!isInterface && !isEnum && !isValueType && parentIdx >= 0) {
      const bt = resolveTypeByIndex(parentIdx);
      if (bt && bt !== 'object' && bt !== 'System.Object') {
        baseType = bt;
      }
    }

    const interfaces: string[] = [];
    if (interfacesStart >= 0 && interfacesCount > 0 && interfacesPair) {
      for (let k = 0; k < interfacesCount; k++) {
        const iOff = interfacesPair.offset + (interfacesStart + k) * 4;
        if (iOff + 4 > metaBytes.length) break;
        const ifaceTypeIdx = metaView.getInt32(iOff, true);
        if (ifaceTypeIdx >= 0) interfaces.push(resolveTypeByIndex(ifaceTypeIdx));
      }
    }

    // Parse Fields
    const fields: Il2CppFieldInfo[] = [];
    let enumBaseType: string | null = null;
    if (fieldStart >= 0 && fieldCount > 0) {
      for (let f = 0; f < fieldCount; f++) {
        const fIdx = fieldStart + f;
        const fOff = fieldsPair.offset + fIdx * layout.fieldStructSize;
        if (fOff + layout.fieldStructSize > metaBytes.length) break;

        const fNameIdx = metaView.getUint32(fOff, true);
        const fTypeIdx = metaView.getInt32(fOff + 4, true);
        const fToken = metaView.getUint32(fOff + layout.fieldTokenOffset, true);
        const fName = getMetaString(fNameIdx) || `field_${f}`;
        const fTypeName = resolveTypeByIndex(fTypeIdx);

        if (isEnum && fName === 'value__') {
          enumBaseType = fTypeName;
        }

        const isConst = isEnum && fName !== 'value__';
        const hasDefault = fieldDefaultMap.has(fIdx);
        const constVal =
          hasDefault && defaultDataPair
            ? readDefaultValue(
                metaBytes,
                metaView,
                defaultDataPair.offset,
                fieldDefaultMap.get(fIdx)!,
                fTypeName,
                isEnum ? enumBaseType : null
              )
            : null;

        const fieldOffset = isConst ? null : getFieldOffset(i, f);
        if (fieldOffset !== null) mappedFieldOffsets++;

        fields.push({
          name: fName,
          typeName: fTypeName,
          modifiers: isConst ? 'public const' : 'public',
          offset: fieldOffset,
          isConst: isConst || (hasDefault && !fieldOffset),
          isStatic: false,
          constValue: constVal,
          token: fToken,
        });
        totalFields++;
      }
    }

    // Parse Properties
    const properties: Il2CppPropertyInfo[] = [];
    if (propertyStart >= 0 && propertyCount > 0) {
      for (let p = 0; p < propertyCount; p++) {
        const pOff = propsPair.offset + (propertyStart + p) * layout.propStructSize;
        if (pOff + layout.propStructSize > metaBytes.length) break;
        const pNameIdx = metaView.getUint32(pOff, true);
        const getIdx = metaView.getInt32(pOff + 4, true);
        const setIdx = metaView.getInt32(pOff + 8, true);
        const pName = getMetaString(pNameIdx) || `Prop_${p}`;

        let pType = 'object';
        let pMods = 'public';
        if (getIdx >= 0 && methodStart + getIdx >= 0) {
          const gmOff = methodsPair.offset + (methodStart + getIdx) * layout.methodStructSize;
          if (gmOff + layout.methodStructSize <= metaBytes.length) {
            const retTypeIdx = metaView.getInt32(gmOff + 8, true);
            pType = resolveTypeByIndex(retTypeIdx);
            const gFlags = metaView.getUint16(gmOff + layout.methodFlagsOffset, true);
            if ((gFlags & 0x10) !== 0) pMods = 'public static';
          }
        }
        properties.push({
          name: pName,
          typeName: pType,
          modifiers: pMods,
          hasGet: getIdx >= 0,
          hasSet: setIdx >= 0,
        });
      }
    }

    // Parse Methods
    const methods: Il2CppMethodInfo[] = [];
    const codeGenPtrs = moduleMethodPointers.get(imageName);
    if (methodStart >= 0 && methodCount > 0) {
      for (let m = 0; m < methodCount; m++) {
        const mIdx = methodStart + m;
        const mOff = methodsPair.offset + mIdx * layout.methodStructSize;
        if (mOff + layout.methodStructSize > metaBytes.length) break;

        const mNameIdx = metaView.getUint32(mOff, true);
        const mRetTypeIdx = metaView.getInt32(mOff + 8, true);
        const mParamStart = metaView.getInt32(mOff + layout.methodParamStartOffset, true);
        const mGenericIdx = metaView.getInt32(mOff + 16, true);
        const mToken = metaView.getUint32(mOff + layout.methodTokenOffset, true);
        const mFlags = metaView.getUint16(mOff + layout.methodFlagsOffset, true);
        const mSlot = metaView.getUint16(mOff + layout.methodSlotOffset, true);
        const mParamCount = metaView.getUint16(mOff + layout.methodParamCountOffset, true);

        const mName = getMetaString(mNameIdx) || `Method_${m}`;
        const retType = resolveTypeByIndex(mRetTypeIdx);

        const mVis = mFlags & 0x7;
        let visStr = 'internal';
        if (mVis === 1) visStr = 'private';
        else if (mVis === 2) visStr = 'private protected';
        else if (mVis === 3) visStr = 'internal';
        else if (mVis === 4) visStr = 'protected';
        else if (mVis === 5) visStr = 'protected internal';
        else if (mVis === 6) visStr = 'public';

        const modParts = [visStr];
        if ((mFlags & 0x10) !== 0) modParts.push('static');
        if ((mFlags & 0x400) !== 0) modParts.push('abstract');
        else if ((mFlags & 0x40) !== 0) {
          if ((mFlags & 0x100) === 0) modParts.push('override');
          else modParts.push('virtual');
        }
        if ((mFlags & 0x2000) !== 0) modParts.push('extern');

        const params: Il2CppMethodInfo['params'] = [];
        if (mParamStart >= 0 && mParamCount > 0) {
          for (let pr = 0; pr < mParamCount; pr++) {
            const prOff = paramsPair.offset + (mParamStart + pr) * layout.paramStructSize;
            if (prOff + layout.paramStructSize > metaBytes.length) break;
            const prNameIdx = metaView.getUint32(prOff, true);
            const prTypeIdx = metaView.getInt32(prOff + layout.paramTypeOffset, true);
            const prName = getMetaString(prNameIdx) || `arg${pr}`;
            let prType = resolveTypeByIndex(prTypeIdx);
            let modifier = '';
            if (prType.startsWith('ref ')) {
              modifier = 'ref ';
              prType = prType.slice(4);
            }
            params.push({ typeName: prType, name: prName, modifier });
          }
        }

        // Map token RID to CodeGenModule.methodPointers[rid - 1]
        let rva: bigint | null = null;
        let offset: bigint | null = null;
        let va: bigint | null = null;
        if (codeGenPtrs && (mToken & 0x00ffffff) > 0) {
          const rid = (mToken & 0x00ffffff) - 1;
          if (rid >= 0 && rid < codeGenPtrs.length) {
            const fnVa = codeGenPtrs[rid];
            if (fnVa && fnVa > 0n) {
              va = fnVa;
              rva = fnVa >= mapper.baseImageVa ? fnVa - mapper.baseImageVa : fnVa;
              const fOff = mapper.vaToOffset(fnVa);
              if (fOff >= 0) offset = BigInt(fOff);
              mappedMethods++;
            }
          }
        }

        methods.push({
          name: mName,
          returnType: retType,
          modifiers: modParts.join(' '),
          params,
          rva,
          offset,
          va,
          slot: mSlot,
          token: mToken,
          isGeneric: mGenericIdx >= 0,
          isAbstract: (mFlags & 0x400) !== 0,
        });
        totalMethods++;
      }
    }

    types.push({
      index: i,
      imageIndex,
      imageName,
      namespace,
      name,
      displayName,
      kind,
      modifiers,
      baseType,
      interfaces,
      isFlagsEnum: false,
      fields,
      properties,
      methods,
      token,
    });
  }

  return {
    metadataFileName,
    metadataFileSize: metaBytes.length,
    metadataVersion: version,
    detectedLayout: layout.layoutLabel,
    soFileName: elf.header.fileName,
    soFileSize: elf.header.fileSize,
    soArch: `${elf.header.elfClass} · ${elf.header.machine}`,
    is64Bit: mapper.is64,
    images,
    types,
    stats: {
      imagesCount: images.length,
      typesCount: types.length,
      methodsCount: totalMethods,
      mappedMethodsCount: mappedMethods,
      fieldsCount: totalFields,
      mappedFieldOffsetsCount: mappedFieldOffsets,
      mappedTypesCount: metadataRegFound ? typesCount : 0,
      codeGenModulesFound: moduleMethodPointers.size,
      metadataRegFound,
    },
    warnings,
  };
}

export function generateIl2CppDumpCs(
  dump: ParsedIl2CppDump,
  options: { imageFilter?: string | null; includeHeaderBanner?: boolean } = {}
): string {
  const { imageFilter = null, includeHeaderBanner = true } = options;
  const lines: string[] = [];

  if (includeHeaderBanner) {
    lines.push(`// Dumped by SO Dumper Studio (Unity IL2CPP) · Автор: ${APP_AUTHOR}`);
    lines.push(`// Binary: ${dump.soFileName} (${formatBytes(dump.soFileSize)}, ${dump.soArch})`);
    lines.push(`// Metadata: ${dump.metadataFileName} (${formatBytes(dump.metadataFileSize)}, ${dump.detectedLayout})`);
    lines.push(`// Images: ${dump.stats.imagesCount} | Types: ${dump.stats.typesCount} | Methods: ${dump.stats.methodsCount} (RVA mapped: ${dump.stats.mappedMethodsCount}) | Field offsets: ${dump.stats.mappedFieldOffsetsCount}`);
    if (dump.warnings.length > 0) {
      for (const w of dump.warnings) {
        lines.push(`// WARNING: ${w}`);
      }
    }
    lines.push('');
  }

  // Exact Il2CppDumper header format matching dump_89cc7ed2.cs
  for (const img of dump.images) {
    lines.push(`// Image ${img.index}: ${img.name} - ${img.typeStart}`);
  }
  lines.push('');

  const filteredTypes = imageFilter
    ? dump.types.filter((t) => t.imageName === imageFilter)
    : dump.types;

  for (const t of filteredTypes) {
    lines.push(`// Namespace: ${t.namespace}`);
    const inheritList: string[] = [];
    if (t.baseType) inheritList.push(t.baseType);
    for (const iface of t.interfaces) inheritList.push(iface);
    const inheritClause = inheritList.length > 0 ? ` : ${inheritList.join(', ')}` : '';
    const declLine = `${t.modifiers} ${t.displayName}${inheritClause} // TypeDefIndex: ${t.index}`;

    if (t.fields.length === 0 && t.properties.length === 0 && t.methods.length === 0) {
      lines.push(declLine);
      lines.push('{}');
      lines.push('');
      continue;
    }

    lines.push(declLine);
    lines.push('{');

    if (t.fields.length > 0) {
      lines.push('\t// Fields');
      for (const f of t.fields) {
        if (f.isConst && f.constValue !== null) {
          lines.push(`\t${f.modifiers} ${f.typeName} ${f.name} = ${f.constValue};`);
        } else if (f.offset !== null) {
          lines.push(`\t${f.modifiers} ${f.typeName} ${f.name}; // 0x${f.offset.toString(16).toUpperCase()}`);
        } else if (f.constValue !== null) {
          lines.push(`\t${f.modifiers} ${f.typeName} ${f.name} = ${f.constValue};`);
        } else {
          lines.push(`\t${f.modifiers} ${f.typeName} ${f.name};`);
        }
      }
    }

    if (t.properties.length > 0) {
      if (t.fields.length > 0) lines.push('');
      lines.push('\t// Properties');
      for (const p of t.properties) {
        const accessors = [p.hasGet ? 'get;' : '', p.hasSet ? 'set;' : ''].filter(Boolean).join(' ');
        lines.push(`\t${p.modifiers} ${p.typeName} ${p.name} { ${accessors} }`);
      }
    }

    if (t.methods.length > 0) {
      if (t.fields.length > 0 || t.properties.length > 0) lines.push('');
      lines.push('\t// Methods');
      for (const m of t.methods) {
        lines.push('');
        const slotPart = m.slot !== 0xffff && m.slot < 10000 ? ` Slot: ${m.slot}` : '';
        if (m.rva !== null && m.offset !== null && m.va !== null) {
          lines.push(
            `\t// RVA: ${formatHexUpper(m.rva)} Offset: ${formatHexUpper(m.offset)} VA: ${formatHexUpper(m.va)}${slotPart}`
          );
        } else {
          lines.push(`\t// RVA: -1 Offset: -1${slotPart}`);
        }
        const paramStr = m.params
          .map((pr) => `${pr.modifier}${pr.typeName} ${pr.name}`)
          .join(', ');
        lines.push(`\t${m.modifiers} ${m.returnType} ${m.name}(${paramStr}) { }`);
      }
    }

    lines.push('}');
    lines.push('');
  }

  return lines.join('\n');
}
