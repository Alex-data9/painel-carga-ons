// Leitura do PDF do PDO-VAL (VAL_PDES_AAAAMMDD.pdf): acha as tabelas das inequações pedidas (XGJP, JPOR)
// e devolve uma linha por meia hora: {dia, inequacao, hora, valor, lim_inf, lim_sup, perc}.
// O texto do PDF sai com posição (x, y) de cada pedaço; as linhas são remontadas pela altura e cada número
// vai para a coluna cujo título (Limite inferior, Valor, Limite superior, %) está mais perto na horizontal.
// Sem título reconhecível, usa a ordem mais comum: lim. inferior, valor, lim. superior, %.
const INEQUACOES = (process.env.PDOVAL_INEQUACOES || 'XGJP,JPOR').split(',').map(s => s.trim().toUpperCase()).filter(Boolean);

let pdfjs;
async function carregar() {
  if (!pdfjs) {
    // worker no mesmo processo (função serverless não tem Web Worker)
    globalThis.pdfjsWorker = await import('pdfjs-dist/legacy/build/pdf.worker.mjs');
    pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  }
  return pdfjs;
}

const norm = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
const chave = s => norm(s).replace(/[\s_()\-]/g, '');
// nome da inequação na linha (aceita XGJP, FXGJP, F(XGJP), F_XGJP...)
const achaInequacao = txt => { const c = chave(txt); return INEQUACOES.find(k => new RegExp(`(^|[^A-Z0-9])F?${k}([^A-Z0-9]|$)`).test(norm(txt).replace(/[_()\-]/g, ' ')) || c.includes('F' + k) || c === k) || null; };
const numero = s => {
  let t = s.replace(/%/g, '').trim();
  if (!/^-?[\d.,]+$/.test(t) || !/\d/.test(t)) return null;
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');           // 1.234,5
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');        // 1.234
  const n = +t; return Number.isFinite(n) ? n : null;
};
const HORA = /(?:^|\s)(\d{1,2}):(\d{2})(?::\d{2})?(?=\s|$)/;

// páginas -> linhas [{y, itens:[{x, s}], texto}]
async function linhasDoPdf(buf) {
  const lib = await carregar();
  const doc = await lib.getDocument({ data: new Uint8Array(buf), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 }).promise;
  const paginas = [];
  try {
    for (let p = 1; p <= doc.numPages; p++) {
      const pg = await doc.getPage(p);
      const { items } = await pg.getTextContent();
      const grupos = [];
      for (const it of items) {
        const s = (it.str || '').trim(); if (!s) continue;
        const x = it.transform[4], y = it.transform[5];
        let g = grupos.find(g => Math.abs(g.y - y) <= 2.5);
        if (!g) grupos.push(g = { y, itens: [] });
        g.itens.push({ x, s, w: it.width || 0 });
      }
      grupos.sort((a, b) => b.y - a.y);
      for (const g of grupos) { g.itens.sort((a, b) => a.x - b.x); g.texto = g.itens.map(i => i.s).join(' '); }
      paginas.push(grupos);
      pg.cleanup();
    }
  } finally { await doc.destroy(); }
  return paginas;
}

// reconhece a linha de títulos e devolve [{col, x}]
function cabecalho(linha) {
  const t = norm(linha.texto);
  if (!/LIMITE|LIM\.|VALOR|%|PERC|USO/.test(t)) return null;
  const cols = [];
  // junta pedaços vizinhos do título (ex.: "Limite" + "Inferior") pelo centro do pedaço
  for (const it of linha.itens) {
    const s = norm(it.s), cx = it.x + it.w / 2;
    let col = null;
    if (/INF/.test(s)) col = 'lim_inf';
    else if (/SUP/.test(s)) col = 'lim_sup';
    else if (/%|PERC|USO|UTILIZ/.test(s)) col = 'perc';
    else if (/VALOR|FLUXO|GERAC|MW$/.test(s) && !/LIMITE/.test(s)) col = 'valor';
    if (col && !cols.some(c => c.col === col)) cols.push({ col, x: cx });
  }
  return cols.length >= 2 ? cols : null;
}

// lê as tabelas de todas as páginas; dia = AAAA-MM-DD do arquivo
function extrair(paginas, dia) {
  const porIneq = new Map();   // inequacao -> Map(horaFim -> linha)
  const paginasAchadas = [];
  let atual = null, cols = null;   // a tabela pode continuar na página seguinte, com ou sem título repetido
  for (let p = 0; p < paginas.length; p++) {
    for (const ln of paginas[p]) {
      const nome = achaInequacao(ln.texto);
      const h = HORA.exec(ln.texto);
      if (nome && !h) { atual = nome; cols = null; continue; }
      if (!h && /INEQUA/.test(norm(ln.texto))) { atual = null; cols = null; continue; }   // título de outra inequação
      const cab = !h && cabecalho(ln);
      if (cab) { cols = cab; continue; }
      if (!atual || !h) continue;
      // números depois da hora (ignora a data dd/mm/aaaa e a própria hora)
      const nums = [];
      for (const it of ln.itens) {
        if (/\d{1,2}\/\d{1,2}\/\d{2,4}/.test(it.s) || /^\d{1,2}:\d{2}/.test(it.s) || HORA.test(' ' + it.s + ' ')) continue;
        for (const pedaco of it.s.split(/\s+/)) {
          const n = numero(pedaco); if (n != null) nums.push({ n, x: it.x + it.w / 2, pct: pedaco.includes('%') });
        }
      }
      if (nums.length < 2) continue;
      const o = { valor: null, lim_inf: null, lim_sup: null, perc: null };
      if (cols) {
        for (const v of nums) {
          const c = cols.reduce((a, b) => Math.abs(b.x - v.x) < Math.abs(a.x - v.x) ? b : a);
          if (o[c.col] == null) o[c.col] = v.n;
        }
      } else {
        const ordem = nums.length >= 4 ? ['lim_inf', 'valor', 'lim_sup', 'perc'] : ['valor', 'lim_sup', 'perc'];
        ordem.forEach((k, i) => { if (nums[i]) o[k] = nums[i].n; });
        const pct = nums.find(v => v.pct); if (pct) o.perc = pct.n;
      }
      if (o.perc == null && o.valor != null && o.lim_sup) o.perc = Math.round(o.valor / o.lim_sup * 1e4) / 100;
      if (o.perc == null || o.perc < 0 || o.perc > 1000) continue;
      const hh = +h[1], mm = +h[2];
      if (hh > 24 || (mm !== 0 && mm !== 30)) continue;
      if (!porIneq.has(atual)) porIneq.set(atual, new Map());
      const m = porIneq.get(atual), min = hh * 60 + mm;
      if (!m.has(min)) m.set(min, o);
      if (!paginasAchadas.includes(p + 1)) paginasAchadas.push(p + 1);
    }
  }
  // a tabela pode marcar o início (00:00..23:30) ou o fim (00:30..24:00) da meia hora: o painel usa o início
  const linhas = [];
  for (const [inequacao, m] of porIneq) {
    const mins = [...m.keys()];
    const fim = mins.includes(1440) || (!mins.includes(0) && mins.includes(30));
    for (const [min, o] of m) {
      const ini = fim ? min - 30 : min;
      if (ini < 0 || ini >= 1440) continue;
      linhas.push({ dia, inequacao, hora: `${String(ini / 60 | 0).padStart(2, '0')}:${ini % 60 ? '30' : '00'}`, ...o });
    }
  }
  linhas.sort((a, b) => a.inequacao.localeCompare(b.inequacao) || a.hora.localeCompare(b.hora));
  return { linhas, paginas: paginasAchadas };
}

// Formato do ONS (conferido no VAL_PDES_20261209.pdf, 205 páginas): uma inequação por página, com o título
// na 3ª linha ("MM FJPOR-IO-ON.N.5MM rev.67", "MM FXGJP < 0,45*[...]-IO-" + "ON.N.5MM rev.67") e 48 linhas
//   Patamar | Valor limite inferior (MW) | Percentual limite inferior (%) | Diferença limite inferior (MW) |
//   Resultado (MW) | Valor limite superior (MW) | Percentual limite superior (%) | Diferença limite superior (MW)
//   00:00-00:30 | - | 0,00 | 0,00 | 898,60 | 949,45 | 94,64 | 50,85
// "-" = sem limite. O % de uso é o percentual do limite superior.
const FAIXA = /^(\d{2}):(\d{2})\s*-\s*(\d{2}):(\d{2})$/;
function extrairOns(paginas, dia) {
  const linhas = [], achadas = [];
  for (let p = 0; p < paginas.length; p++) {
    const pg = paginas[p];
    const ti = pg.findIndex(l => /-IO-|\brev\.\s*\d/i.test(l.texto) && !/\.{5,}/.test(l.texto));   // título (o sumário tem pontilhado)
    if (ti < 0) continue;
    const titulo = pg[ti].texto + (pg[ti + 1] && /\brev\.\s*\d/i.test(pg[ti + 1].texto) && !/\brev\./i.test(pg[ti].texto) ? ' ' + pg[ti + 1].texto : '');
    const nome = achaInequacao(titulo.split('<')[0]);   // só o nome antes da fórmula
    if (!nome) continue;
    const vistas = new Set();
    for (const ln of pg) {
      const f = FAIXA.exec(ln.itens[0]?.s || '');
      if (!f) continue;
      const v = ln.itens.slice(1).map(i => i.s === '-' ? null : numero(i.s));
      if (v.length !== 7 || v.some((x, i) => x === undefined || (x === null && ln.itens[i + 1].s !== '-'))) continue;
      const [limInf, , , valor, limSup, percSup] = v;
      let perc = percSup;
      if (perc == null && valor != null && limSup) perc = Math.round(valor / limSup * 1e4) / 100;
      if (perc == null || perc < 0 || perc > 1000) continue;
      const hora = `${f[1]}:${f[2]}`;
      if (!/^([01]\d|2[0-3]):(00|30)$/.test(hora) || vistas.has(hora)) continue;
      vistas.add(hora);
      linhas.push({ dia, inequacao: nome, hora, valor, lim_inf: limInf, lim_sup: limSup, perc, titulo: titulo.replace(/\s+/g, ' ').slice(0, 120) });
    }
    if (vistas.size) achadas.push(p + 1);
  }
  // a mesma inequação pode aparecer em mais de uma página (outra revisão): fica a primeira de cada hora
  const unicas = new Map();
  for (const l of linhas) { const k = l.inequacao + l.hora; if (!unicas.has(k)) unicas.set(k, l); }
  return { linhas: [...unicas.values()].map(({ titulo, ...l }) => l).sort((a, b) => a.inequacao.localeCompare(b.inequacao) || a.hora.localeCompare(b.hora)), paginas: achadas };
}

// páginas que citam as inequações (texto cru, para conferir o formato quando a leitura falhar)
function amostra(paginas, max = 4) {
  const out = [];
  for (let p = 0; p < paginas.length && out.length < max; p++) {
    if (!paginas[p].some(l => achaInequacao(l.texto))) continue;
    out.push({ pagina: p + 1, texto: paginas[p].map(l => l.itens.map(i => `${i.s}@${Math.round(i.x)}`).join(' | ')).join('\n').slice(0, 20000) });
  }
  return out;
}

async function lerPdf(buf, dia) {
  const paginas = await linhasDoPdf(buf);
  const ons = extrairOns(paginas, dia);
  const r = ons.linhas.length ? ons : extrair(paginas, dia);
  return { ...r, total_paginas: paginas.length, amostra: r.linhas.length ? [] : amostra(paginas) };
}

module.exports = { lerPdf, extrair, extrairOns, INEQUACOES };
