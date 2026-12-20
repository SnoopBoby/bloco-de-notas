// Motor de fórmulas das planilhas.
// Aceita fórmulas no estilo do Excel/Sheets, com nomes em inglês ou português:
//   =SOMA(A1:A5)  =SUM(A1;B2)  =SE(A1>10;"alto";"baixo")  =A1*2+B3
// Separador de argumentos: ";" ou ",". Números em fórmulas usam ponto decimal.

export class FormulaError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

const ERR = {
  REF: '#REF!',
  DIV0: '#DIV/0!',
  VALUE: '#VALOR!',
  NAME: '#NOME?',
  CYCLE: '#CICLO!',
  PARSE: '#ERRO!',
};
export const ERRORS = ERR;

// ---------- endereços de células ----------

export function colToIndex(col) {
  let n = 0;
  for (const ch of col.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export function indexToCol(i) {
  let s = '';
  i += 1;
  while (i > 0) {
    const r = (i - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    i = Math.floor((i - 1) / 26);
  }
  return s;
}

export function cellId(col, row) {
  return indexToCol(col) + (row + 1);
}

export function parseCellId(id) {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d+)$/.exec(id);
  if (!m) return null;
  return { col: colToIndex(m[1]), row: parseInt(m[2], 10) - 1 };
}

// ---------- tokenização ----------

function tokenize(src) {
  const tokens = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === '"') {
      let j = i + 1, s = '';
      while (j < src.length) {
        if (src[j] === '"') {
          if (src[j + 1] === '"') { s += '"'; j += 2; continue; }
          break;
        }
        s += src[j++];
      }
      if (j >= src.length) throw new FormulaError(ERR.PARSE);
      tokens.push({ t: 'str', v: s });
      i = j + 1;
      continue;
    }
    const num = /^\d+(\.\d+)?([eE][+-]?\d+)?/.exec(src.slice(i));
    if (num) {
      tokens.push({ t: 'num', v: parseFloat(num[0]) });
      i += num[0].length;
      continue;
    }
    const ref = /^\$?[A-Za-z]{1,3}\$?\d+(:\$?[A-Za-z]{1,3}\$?\d+)?(?![A-Za-z0-9_.(])/.exec(src.slice(i));
    if (ref) {
      tokens.push({ t: ref[0].includes(':') ? 'range' : 'ref', v: ref[0].replace(/\$/g, '').toUpperCase() });
      i += ref[0].length;
      continue;
    }
    const ident = /^[A-Za-zÀ-ÿ_][A-Za-zÀ-ÿ0-9_.]*/.exec(src.slice(i));
    if (ident) {
      tokens.push({ t: 'ident', v: ident[0].toUpperCase() });
      i += ident[0].length;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (['<=', '>=', '<>'].includes(two)) { tokens.push({ t: 'op', v: two }); i += 2; continue; }
    if ('+-*/^&=<>%'.includes(ch)) { tokens.push({ t: 'op', v: ch }); i++; continue; }
    if (ch === '(' || ch === ')') { tokens.push({ t: ch }); i++; continue; }
    if (ch === ',' || ch === ';') { tokens.push({ t: 'sep' }); i++; continue; }
    throw new FormulaError(ERR.PARSE);
  }
  return tokens;
}

// ---------- parser (descida recursiva) ----------

function parse(src) {
  const tokens = tokenize(src);
  let pos = 0;
  const peek = () => tokens[pos];
  const next = () => tokens[pos++];
  const isOp = (...ops) => peek() && peek().t === 'op' && ops.includes(peek().v);

  function comparison() {
    let left = concat();
    while (isOp('=', '<>', '<', '>', '<=', '>=')) {
      const op = next().v;
      left = { k: 'bin', op, left, right: concat() };
    }
    return left;
  }
  function concat() {
    let left = additive();
    while (isOp('&')) { next(); left = { k: 'bin', op: '&', left, right: additive() }; }
    return left;
  }
  function additive() {
    let left = multiplicative();
    while (isOp('+', '-')) {
      const op = next().v;
      left = { k: 'bin', op, left, right: multiplicative() };
    }
    return left;
  }
  function multiplicative() {
    let left = power();
    while (isOp('*', '/')) {
      const op = next().v;
      left = { k: 'bin', op, left, right: power() };
    }
    return left;
  }
  function power() {
    let left = unary();
    while (isOp('^')) { next(); left = { k: 'bin', op: '^', left, right: unary() }; }
    return left;
  }
  function unary() {
    if (isOp('-')) { next(); return { k: 'neg', e: unary() }; }
    if (isOp('+')) { next(); return unary(); }
    return percent();
  }
  function percent() {
    let e = primary();
    while (isOp('%')) { next(); e = { k: 'bin', op: '/', left: e, right: { k: 'num', v: 100 } }; }
    return e;
  }
  function primary() {
    const tok = next();
    if (!tok) throw new FormulaError(ERR.PARSE);
    if (tok.t === 'num') return { k: 'num', v: tok.v };
    if (tok.t === 'str') return { k: 'str', v: tok.v };
    if (tok.t === 'ref') return { k: 'ref', v: tok.v };
    if (tok.t === 'range') return { k: 'range', v: tok.v };
    if (tok.t === '(') {
      const e = comparison();
      if (!peek() || peek().t !== ')') throw new FormulaError(ERR.PARSE);
      next();
      return e;
    }
    if (tok.t === 'ident') {
      if (peek() && peek().t === '(') {
        next();
        const args = [];
        if (peek() && peek().t !== ')') {
          args.push(comparison());
          while (peek() && peek().t === 'sep') { next(); args.push(comparison()); }
        }
        if (!peek() || peek().t !== ')') throw new FormulaError(ERR.PARSE);
        next();
        return { k: 'call', name: tok.v, args };
      }
      if (tok.v === 'TRUE' || tok.v === 'VERDADEIRO') return { k: 'bool', v: true };
      if (tok.v === 'FALSE' || tok.v === 'FALSO') return { k: 'bool', v: false };
      throw new FormulaError(ERR.NAME);
    }
    throw new FormulaError(ERR.PARSE);
  }

  const ast = comparison();
  if (pos !== tokens.length) throw new FormulaError(ERR.PARSE);
  return ast;
}

// ---------- valores ----------

// Converte o texto digitado numa célula comum em número, quando for um número.
// Aceita "1,5", "1.234,56", "1234.5", "10%" e "R$ 12,90".
export function parseLiteral(raw) {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (s === '') return null;
  let t = s.replace(/^R\$\s*/i, '');
  let pct = false;
  if (t.endsWith('%')) { pct = true; t = t.slice(0, -1).trim(); }
  let n = null;
  if (/^-?\d+(\.\d+)?$/.test(t)) n = parseFloat(t);
  else if (/^-?\d+(,\d+)?$/.test(t)) n = parseFloat(t.replace(',', '.'));
  else if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) n = parseFloat(t.replace(/\./g, '').replace(',', '.'));
  if (n === null) {
    const up = s.toUpperCase();
    if (up === 'VERDADEIRO' || up === 'TRUE') return true;
    if (up === 'FALSO' || up === 'FALSE') return false;
    return s;
  }
  return pct ? n / 100 : n;
}

function toNumber(v) {
  if (v === null || v === undefined || v === '') return 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const p = parseLiteral(v);
  if (typeof p === 'number') return p;
  throw new FormulaError(ERR.VALUE);
}

function toText(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'VERDADEIRO' : 'FALSO';
  return String(v);
}

function toBool(v) {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (v === null || v === undefined || v === '') return false;
  const up = String(v).toUpperCase();
  if (up === 'VERDADEIRO' || up === 'TRUE') return true;
  if (up === 'FALSO' || up === 'FALSE') return false;
  throw new FormulaError(ERR.VALUE);
}

function flatten(args) {
  const out = [];
  for (const a of args) {
    if (Array.isArray(a)) out.push(...a);
    else out.push({ v: a, direct: true });
  }
  return out;
}

// Valores numéricos de uma lista de argumentos: em intervalos, ignora texto e vazios.
function numbers(args) {
  const out = [];
  for (const item of flatten(args)) {
    if (item.direct) out.push(toNumber(item.v));
    else if (typeof item.v === 'number') out.push(item.v);
  }
  return out;
}

const FUNCS = {
  SUM: (a) => numbers(a).reduce((s, x) => s + x, 0),
  AVERAGE: (a) => {
    const n = numbers(a);
    if (!n.length) throw new FormulaError(ERR.DIV0);
    return n.reduce((s, x) => s + x, 0) / n.length;
  },
  MIN: (a) => { const n = numbers(a); return n.length ? Math.min(...n) : 0; },
  MAX: (a) => { const n = numbers(a); return n.length ? Math.max(...n) : 0; },
  COUNT: (a) => flatten(a).filter((i) => typeof i.v === 'number').length,
  COUNTA: (a) => flatten(a).filter((i) => i.v !== null && i.v !== '' && i.v !== undefined).length,
  ROUND: (a) => {
    const d = a.length > 1 ? toNumber(a[1]) : 0;
    const f = 10 ** d;
    return Math.round(toNumber(a[0]) * f) / f;
  },
  ABS: (a) => Math.abs(toNumber(a[0])),
  SQRT: (a) => {
    const n = toNumber(a[0]);
    if (n < 0) throw new FormulaError(ERR.VALUE);
    return Math.sqrt(n);
  },
  CONCAT: (a) => flatten(a).map((i) => toText(i.v)).join(''),
  UPPER: (a) => toText(a[0]).toUpperCase(),
  LOWER: (a) => toText(a[0]).toLowerCase(),
  LEN: (a) => toText(a[0]).length,
  AND: (a) => flatten(a).every((i) => toBool(i.v)),
  OR: (a) => flatten(a).some((i) => toBool(i.v)),
  NOT: (a) => !toBool(a[0]),
  TODAY: () => new Date().toLocaleDateString('pt-BR'),
};

const ALIASES = {
  SOMA: 'SUM', MÉDIA: 'AVERAGE', MEDIA: 'AVERAGE', MÍNIMO: 'MIN', MINIMO: 'MIN',
  MÁXIMO: 'MAX', MAXIMO: 'MAX', 'CONT.NÚM': 'COUNT', 'CONT.NUM': 'COUNT',
  'CONT.VALORES': 'COUNTA', ARRED: 'ROUND', ARREDONDAR: 'ROUND', RAIZ: 'SQRT',
  CONCATENAR: 'CONCAT', MAIÚSCULA: 'UPPER', MAIUSCULA: 'UPPER', MINÚSCULA: 'LOWER',
  MINUSCULA: 'LOWER', 'NÚM.CARACT': 'LEN', 'NUM.CARACT': 'LEN', E: 'AND', OU: 'OR',
  NÃO: 'NOT', NAO: 'NOT', HOJE: 'TODAY', SE: 'IF',
};

export const FUNCTION_NAMES = [...Object.keys(FUNCS), 'IF', ...Object.keys(ALIASES)];

// ---------- avaliação de uma planilha ----------

// cells: { "A1": "texto digitado", ... }
// Devolve { "A1": valor calculado } onde valor é número, texto, booleano ou { error }.
export function evaluateSheet(cells) {
  const cache = new Map();
  const visiting = new Set();
  const astCache = new Map();

  function rawValue(id) {
    return cells[id] ?? '';
  }

  function valueOf(id) {
    if (cache.has(id)) {
      const c = cache.get(id);
      if (c && c.error) throw new FormulaError(c.error);
      return c;
    }
    if (visiting.has(id)) throw new FormulaError(ERR.CYCLE);
    visiting.add(id);
    let result;
    try {
      result = compute(id);
    } catch (e) {
      result = { error: e instanceof FormulaError ? e.code : ERR.PARSE };
    }
    visiting.delete(id);
    cache.set(id, result);
    if (result && result.error) throw new FormulaError(result.error);
    return result;
  }

  function compute(id) {
    const raw = rawValue(id);
    if (typeof raw === 'string' && raw.startsWith('=') && raw.length > 1) {
      let ast = astCache.get(raw);
      if (!ast) { ast = parse(raw.slice(1)); astCache.set(raw, ast); }
      const v = evalNode(ast);
      if (Array.isArray(v)) {
        if (v.length === 1) return v[0].v;
        throw new FormulaError(ERR.VALUE);
      }
      if (typeof v === 'number' && !Number.isFinite(v)) throw new FormulaError(ERR.DIV0);
      return v;
    }
    return parseLiteral(raw);
  }

  function rangeValues(r) {
    const [a, b] = r.split(':');
    const p1 = parseCellId(a), p2 = parseCellId(b);
    if (!p1 || !p2) throw new FormulaError(ERR.REF);
    const out = [];
    for (let row = Math.min(p1.row, p2.row); row <= Math.max(p1.row, p2.row); row++) {
      for (let col = Math.min(p1.col, p2.col); col <= Math.max(p1.col, p2.col); col++) {
        out.push({ v: valueOf(cellId(col, row)) });
      }
    }
    return out;
  }

  function evalNode(n) {
    switch (n.k) {
      case 'num': case 'str': case 'bool': return n.v;
      case 'ref': return valueOf(n.v);
      case 'range': return rangeValues(n.v);
      case 'neg': return -toNumber(scalar(evalNode(n.e)));
      case 'bin': {
        const l = scalar(evalNode(n.left));
        const r = scalar(evalNode(n.right));
        switch (n.op) {
          case '+': return toNumber(l) + toNumber(r);
          case '-': return toNumber(l) - toNumber(r);
          case '*': return toNumber(l) * toNumber(r);
          case '/': {
            const d = toNumber(r);
            if (d === 0) throw new FormulaError(ERR.DIV0);
            return toNumber(l) / d;
          }
          case '^': return toNumber(l) ** toNumber(r);
          case '&': return toText(l) + toText(r);
          default: return compare(n.op, l, r);
        }
      }
      case 'call': {
        const name = ALIASES[n.name] || n.name;
        if (name === 'IF') {
          if (n.args.length < 2) throw new FormulaError(ERR.VALUE);
          const cond = toBool(scalar(evalNode(n.args[0])));
          if (cond) return scalar(evalNode(n.args[1]));
          return n.args.length > 2 ? scalar(evalNode(n.args[2])) : false;
        }
        const fn = FUNCS[name];
        if (!fn) throw new FormulaError(ERR.NAME);
        return fn(n.args.map(evalNode));
      }
      default: throw new FormulaError(ERR.PARSE);
    }
  }

  function scalar(v) {
    if (Array.isArray(v)) {
      if (v.length === 1) return v[0].v;
      throw new FormulaError(ERR.VALUE);
    }
    return v;
  }

  function compare(op, l, r) {
    let a = l, b = r;
    if (typeof a === 'string' || typeof b === 'string') {
      a = toText(a).toLowerCase(); b = toText(b).toLowerCase();
    } else { a = toNumber(a); b = toNumber(b); }
    switch (op) {
      case '=': return a === b;
      case '<>': return a !== b;
      case '<': return a < b;
      case '>': return a > b;
      case '<=': return a <= b;
      case '>=': return a >= b;
    }
    throw new FormulaError(ERR.PARSE);
  }

  const out = {};
  for (const id of Object.keys(cells)) {
    try {
      out[id] = valueOf(id);
    } catch (e) {
      out[id] = { error: e instanceof FormulaError ? e.code : ERR.PARSE };
    }
  }
  return out;
}

const numberFormat = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 10 });

export function formatValue(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object' && v.error) return v.error;
  if (typeof v === 'number') return numberFormat.format(v);
  if (typeof v === 'boolean') return v ? 'VERDADEIRO' : 'FALSO';
  return String(v);
}
