// Pure TypeScript Itanium C++ ABI demangler & JNI signature formatter

const BUILTIN_TYPES: Record<string, string> = {
  v: 'void',
  w: 'wchar_t',
  b: 'bool',
  c: 'char',
  a: 'signed char',
  h: 'unsigned char',
  s: 'short',
  t: 'unsigned short',
  i: 'int',
  j: 'unsigned int',
  l: 'long',
  m: 'unsigned long',
  x: 'long long',
  y: 'unsigned long long',
  n: '__int128',
  o: 'unsigned __int128',
  f: 'float',
  d: 'double',
  e: 'long double',
  g: '__float128',
  z: '...',
  Ds: 'char16_t',
  Di: 'char32_t',
  Du: 'char8_t',
  Dn: 'std::nullptr_t',
  Df: '_Float',
};

const OPERATORS: Record<string, string> = {
  nw: 'operator new',
  na: 'operator new[]',
  dl: 'operator delete',
  da: 'operator delete[]',
  ps: 'operator+',
  ng: 'operator-',
  ad: 'operator&',
  de: 'operator*',
  co: 'operator~',
  pl: 'operator+',
  mi: 'operator-',
  ml: 'operator*',
  dv: 'operator/',
  rm: 'operator%',
  an: 'operator&',
  or: 'operator|',
  eo: 'operator^',
  aS: 'operator=',
  pL: 'operator+=',
  mI: 'operator-=',
  mL: 'operator*=',
  dV: 'operator/=',
  rM: 'operator%=',
  aN: 'operator&=',
  oR: 'operator|=',
  eO: 'operator^=',
  ls: 'operator<<',
  rs: 'operator>>',
  lS: 'operator<<=',
  rS: 'operator>>=',
  eq: 'operator==',
  ne: 'operator!=',
  lt: 'operator<',
  gt: 'operator>',
  le: 'operator<=',
  ge: 'operator>=',
  nt: 'operator!',
  aa: 'operator&&',
  oo: 'operator||',
  pp: 'operator++',
  mm: 'operator--',
  cm: 'operator,',
  pm: 'operator->*',
  pt: 'operator->',
  cl: 'operator()',
  ix: 'operator[]',
  qu: 'operator?',
  ss: 'operator<=>',
};

const STD_ABBREVS: Record<string, string> = {
  St: 'std',
  Sa: 'std::allocator',
  Sb: 'std::basic_string',
  Ss: 'std::string',
  Si: 'std::istream',
  So: 'std::ostream',
  Sd: 'std::iostream',
};

function decodeBase36(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    if (ch >= 48 && ch <= 57) n = n * 36 + (ch - 48);
    else if (ch >= 65 && ch <= 90) n = n * 36 + (ch - 55);
    else return -1;
  }
  return n;
}

class DemanglerState {
  input: string;
  pos: number;
  subs: string[] = [];
  templateArgs: string[] = [];
  lastName = '';
  depth = 0;

  constructor(input: string, startPos = 2) {
    this.input = input;
    this.pos = startPos;
  }

  peek(offset = 0): string {
    return this.input[this.pos + offset] ?? '';
  }

  remaining(): number {
    return this.input.length - this.pos;
  }

  readNumber(): number | null {
    const start = this.pos;
    while (this.pos < this.input.length && /[0-9]/.test(this.input[this.pos])) {
      this.pos++;
    }
    if (this.pos === start) return null;
    return parseInt(this.input.slice(start, this.pos), 10);
  }

  readSourceName(): string | null {
    const len = this.readNumber();
    if (len === null || len < 0 || this.pos + len > this.input.length) return null;
    const name = this.input.slice(this.pos, this.pos + len);
    this.pos += len;
    this.lastName = name;
    return name;
  }

  readAbiTags(): string {
    let tags = '';
    while (this.peek() === 'B') {
      this.pos++;
      const tag = this.readSourceName();
      if (tag) tags += `[abi:${tag}]`;
      else break;
    }
    return tags;
  }

  addSub(s: string) {
    if (s && !this.subs.includes(s)) {
      this.subs.push(s);
    }
  }

  parseEncoding(): { name: string; params: string | null; isConst: boolean; prefix: string } | null {
    if (this.depth > 32) return null;
    this.depth++;
    try {
      const ch = this.peek();
      if (ch === 'T') {
        const prefix = this.parseSpecialName();
        return prefix ? { name: prefix, params: null, isConst: false, prefix: '' } : null;
      }

      let isConst = false;
      let fullName = '';

      if (ch === 'N') {
        const nested = this.parseNestedName();
        if (!nested) return null;
        fullName = nested.name;
        isConst = nested.isConst;
      } else {
        const name = this.parseUnscopedName();
        if (!name) return null;
        fullName = name;
        if (this.peek() === 'I') {
          const targs = this.parseTemplateArgs();
          if (targs !== null) {
            fullName += `<${targs}>`;
          }
        }
      }

      if (this.pos >= this.input.length) {
        return { name: fullName, params: null, isConst, prefix: '' };
      }

      // Function parameter list
      const params: string[] = [];
      let guard = 0;
      while (this.pos < this.input.length && this.peek() !== 'E' && guard++ < 64) {
        const prevPos = this.pos;
        const typeStr = this.parseType();
        if (!typeStr) break;
        params.push(typeStr);
        if (this.pos === prevPos) break;
      }

      if (params.length === 1 && params[0] === 'void') {
        return { name: fullName, params: '', isConst, prefix: '' };
      }
      if (params.length > 0) {
        return { name: fullName, params: params.join(', '), isConst, prefix: '' };
      }
      return { name: fullName, params: null, isConst, prefix: '' };
    } finally {
      this.depth--;
    }
  }

  parseSpecialName(): string | null {
    if (this.peek() !== 'T') return null;
    const kind = this.input.slice(this.pos, this.pos + 2);
    this.pos += 2;
    const labels: Record<string, string> = {
      TV: 'vtable for ',
      TT: 'VTT for ',
      TI: 'typeinfo for ',
      TS: 'typeinfo name for ',
      Th: 'non-virtual thunk to ',
      Tv: 'virtual thunk to ',
      TC: 'construction vtable for ',
      TG: 'guard variable for ',
    };
    if (kind === 'TI' || kind === 'TS' || kind === 'TV' || kind === 'TT') {
      const target = this.parseType();
      return target ? `${labels[kind] ?? ''}${target}` : null;
    }
    const enc = this.parseEncoding();
    if (!enc) return null;
    const sig = enc.params !== null ? `${enc.name}(${enc.params})` : enc.name;
    return `${labels[kind] ?? ''}${sig}`;
  }

  parseUnscopedName(): string | null {
    const two = this.input.slice(this.pos, this.pos + 2);
    if (two === 'St') {
      this.pos += 2;
      const inner = this.parseUnqualifiedName();
      return inner ? `std::${inner}` : 'std';
    }
    return this.parseUnqualifiedName();
  }

  parseUnqualifiedName(): string | null {
    const ch = this.peek();
    if (ch >= '0' && ch <= '9') {
      const s = this.readSourceName();
      return s ? s + this.readAbiTags() : null;
    }
    if (ch === 'C') {
      const next = this.peek(1);
      if (next === '1' || next === '2' || next === '3' || next === '5') {
        this.pos += 2;
        return this.lastName || 'ctor';
      }
    }
    if (ch === 'D') {
      const next = this.peek(1);
      if (next === '0' || next === '1' || next === '2' || next === '5') {
        this.pos += 2;
        return `~${this.lastName || 'dtor'}`;
      }
    }
    if (ch === 'c' && this.peek(1) === 'v') {
      this.pos += 2;
      const targetType = this.parseType();
      return targetType ? `operator ${targetType}` : 'operator cast';
    }
    const two = this.input.slice(this.pos, this.pos + 2);
    if (OPERATORS[two]) {
      this.pos += 2;
      return OPERATORS[two] + this.readAbiTags();
    }
    return null;
  }

  parseNestedName(): { name: string; isConst: boolean } | null {
    if (this.peek() !== 'N') return null;
    this.pos++;

    let isConst = false;
    while (this.peek() === 'K' || this.peek() === 'V' || this.peek() === 'r' || this.peek() === 'R' || this.peek() === 'O') {
      if (this.peek() === 'K') isConst = true;
      this.pos++;
    }

    const parts: string[] = [];
    let guard = 0;
    while (this.pos < this.input.length && this.peek() !== 'E' && guard++ < 48) {
      const prevPos = this.pos;
      const ch = this.peek();

      if (ch === 'S') {
        const sub = this.parseSubstitution();
        if (sub) {
          parts.push(sub);
          this.lastName = sub.split('::').pop() || sub;
        } else {
          break;
        }
      } else if (ch === 'I') {
        const targs = this.parseTemplateArgs();
        if (targs !== null && parts.length > 0) {
          parts[parts.length - 1] += `<${targs}>`;
          this.addSub(parts.join('::'));
        }
      } else if (ch === 'L') {
        this.pos++;
      } else {
        const unq = this.parseUnqualifiedName();
        if (!unq) break;
        parts.push(unq);
        this.addSub(parts.join('::'));
      }

      if (this.pos === prevPos) break;
    }

    if (this.peek() === 'E') this.pos++;
    if (parts.length === 0) return null;
    return { name: parts.join('::'), isConst };
  }

  parseSubstitution(): string | null {
    if (this.peek() !== 'S') return null;
    const two = this.input.slice(this.pos, this.pos + 2);
    if (STD_ABBREVS[two]) {
      this.pos += 2;
      return STD_ABBREVS[two];
    }
    this.pos++; // skip 'S'
    if (this.peek() === '_') {
      this.pos++;
      return this.subs[0] ?? 'sub0';
    }
    const start = this.pos;
    while (this.pos < this.input.length && this.peek() !== '_') {
      this.pos++;
    }
    if (this.peek() !== '_') {
      this.pos = start - 1;
      return null;
    }
    const idxStr = this.input.slice(start, this.pos);
    this.pos++; // skip '_'
    const idx = decodeBase36(idxStr) + 1;
    return this.subs[idx] ?? `sub${idx}`;
  }

  parseTemplateArgs(): string | null {
    if (this.peek() !== 'I') return null;
    this.pos++;
    const args: string[] = [];
    let guard = 0;
    while (this.pos < this.input.length && this.peek() !== 'E' && guard++ < 32) {
      const prev = this.pos;
      if (this.peek() === 'L') {
        this.pos++;
        const t = this.parseType();
        const numStart = this.pos;
        if (this.peek() === 'n') this.pos++;
        while (this.pos < this.input.length && /[0-9]/.test(this.peek())) this.pos++;
        const rawVal = this.input.slice(numStart, this.pos).replace(/^n/, '-');
        if (this.peek() === 'E') this.pos++;
        args.push(rawVal || t || '0');
      } else if (this.peek() === 'J') {
        this.pos++;
        while (this.pos < this.input.length && this.peek() !== 'E') {
          const item = this.parseType();
          if (item) args.push(item);
          else break;
        }
        if (this.peek() === 'E') this.pos++;
      } else {
        const arg = this.parseType();
        if (!arg) break;
        args.push(arg);
      }
      if (this.pos === prev) break;
    }
    if (this.peek() === 'E') this.pos++;
    return args.join(', ');
  }

  parseType(): string | null {
    if (this.depth > 32 || this.pos >= this.input.length) return null;
    this.depth++;
    try {
      const ch = this.peek();

      // CV qualifiers
      if (ch === 'K') {
        this.pos++;
        const inner = this.parseType();
        if (!inner) return null;
        const res = `${inner} const`;
        this.addSub(res);
        return res;
      }
      if (ch === 'V') {
        this.pos++;
        const inner = this.parseType();
        if (!inner) return null;
        const res = `${inner} volatile`;
        this.addSub(res);
        return res;
      }
      if (ch === 'r') {
        this.pos++;
        const inner = this.parseType();
        if (!inner) return null;
        return `${inner} __restrict`;
      }
      // Pointer & references
      if (ch === 'P') {
        this.pos++;
        const inner = this.parseType();
        if (!inner) return null;
        const res = `${inner}*`;
        this.addSub(res);
        return res;
      }
      if (ch === 'R') {
        this.pos++;
        const inner = this.parseType();
        if (!inner) return null;
        const res = `${inner}&`;
        this.addSub(res);
        return res;
      }
      if (ch === 'O') {
        this.pos++;
        const inner = this.parseType();
        if (!inner) return null;
        const res = `${inner}&&`;
        this.addSub(res);
        return res;
      }
      // Array
      if (ch === 'A') {
        this.pos++;
        const dim = this.readNumber();
        if (this.peek() === '_') this.pos++;
        const elem = this.parseType();
        return elem ? `${elem}[${dim ?? ''}]` : null;
      }
      // Function type
      if (ch === 'F') {
        this.pos++;
        const ret = this.parseType() ?? 'void';
        const fnParams: string[] = [];
        while (this.pos < this.input.length && this.peek() !== 'E') {
          const prev = this.pos;
          const p = this.parseType();
          if (!p) break;
          fnParams.push(p);
          if (this.pos === prev) break;
        }
        if (this.peek() === 'E') this.pos++;
        const pStr = fnParams.length === 1 && fnParams[0] === 'void' ? '' : fnParams.join(', ');
        return `${ret} (*)(${pStr})`;
      }
      // Nested name type
      if (ch === 'N') {
        const nested = this.parseNestedName();
        return nested ? nested.name : null;
      }
      // Substitution
      if (ch === 'S') {
        const sub = this.parseSubstitution();
        if (!sub) return null;
        let full = sub;
        if (this.peek() === 'I') {
          const targs = this.parseTemplateArgs();
          if (targs !== null) {
            full += `<${targs}>`;
            this.addSub(full);
          }
        }
        return full;
      }
      // Built-in 2-char types
      const two = this.input.slice(this.pos, this.pos + 2);
      if (BUILTIN_TYPES[two]) {
        this.pos += 2;
        return BUILTIN_TYPES[two];
      }
      // Built-in 1-char types
      if (BUILTIN_TYPES[ch]) {
        this.pos++;
        return BUILTIN_TYPES[ch];
      }
      // Class / enum / struct source name
      if (ch >= '0' && ch <= '9') {
        let name = this.readSourceName();
        if (!name) return null;
        name += this.readAbiTags();
        if (this.peek() === 'I') {
          const targs = this.parseTemplateArgs();
          if (targs !== null) name += `<${targs}>`;
        }
        this.addSub(name);
        return name;
      }
      // Vendor extension or template param
      if (ch === 'T') {
        this.pos++;
        while (this.pos < this.input.length && this.peek() !== '_') this.pos++;
        if (this.peek() === '_') this.pos++;
        return 'T';
      }

      return null;
    } finally {
      this.depth--;
    }
  }
}

export interface DemangledInfo {
  demangled: string;
  isMangled: boolean;
  isJni: boolean;
  namespace: string;
  shortName: string;
  signature: string | null;
}

function unescapeJni(str: string): string {
  return str
    .replace(/_1/g, '_')
    .replace(/_2/g, ';')
    .replace(/_3/g, '[')
    .replace(/_/g, '.');
}

export function demangleSymbol(raw: string): DemangledInfo {
  if (!raw) {
    return { demangled: '', isMangled: false, isJni: false, namespace: '', shortName: '', signature: null };
  }

  // Handle Android / Java JNI exported symbols: Java_com_example_Class_method(__sig)
  if (raw.startsWith('Java_')) {
    const rest = raw.slice(5);
    const overloadIdx = rest.indexOf('__');
    const body = overloadIdx >= 0 ? rest.slice(0, overloadIdx) : rest;
    const rawParts = body.split('_');
    if (rawParts.length >= 2) {
      const methodRaw = rawParts.pop()!;
      const classPath = unescapeJni(rawParts.join('_'));
      const method = methodRaw.replace(/_1/g, '_');
      const shortClass = classPath.split('.').pop() || classPath;
      const readable = `${classPath}.${method}(JNIEnv*, jobject /* ... */)`;
      return {
        demangled: readable,
        isMangled: false,
        isJni: true,
        namespace: classPath,
        shortName: `${shortClass}::${method}`,
        signature: `JNIEXPORT void JNICALL ${raw}(JNIEnv* env, jobject thiz)`,
      };
    }
  }

  // Standard Itanium ABI C++ mangled symbol
  if (raw.startsWith('_Z') || raw.startsWith('__Z')) {
    const startIdx = raw.startsWith('__Z') ? 3 : 2;
    const state = new DemanglerState(raw, startIdx);
    const enc = state.parseEncoding();
    if (enc && enc.name) {
      const constSuffix = enc.isConst ? ' const' : '';
      const full = enc.params !== null ? `${enc.name}(${enc.params})${constSuffix}` : enc.name;
      const sepIdx = enc.name.lastIndexOf('::');
      const namespace = sepIdx >= 0 ? enc.name.slice(0, sepIdx) : '';
      const shortName = sepIdx >= 0 ? enc.name.slice(sepIdx + 2) : enc.name;
      return {
        demangled: full,
        isMangled: true,
        isJni: false,
        namespace,
        shortName,
        signature: enc.params !== null ? full : null,
      };
    }
  }

  return {
    demangled: raw,
    isMangled: false,
    isJni: false,
    namespace: '',
    shortName: raw,
    signature: null,
  };
}
