// Validação Elétrica da Programação (PDO-VAL do SINtegre): % de uso de cada inequação por meia hora.
// O ONS só publica em PDF (VAL_PDES_AAAAMMDD.pdf), com login no SINtegre. Quem baixa e lê os PDFs é
// api/cron/pdoval.js (todo dia, com a conta de serviço); aqui também entra carga manual de CSV ou de outra rotina.
//   GET  /api/inequacoes?dia=AAAA-MM-DD[&dias=N]  (sessão) -> { dia, inicio, inequacoes: [...], linhas: [...] }
//   POST /api/inequacoes  { linhas: [{dia, inequacao, hora, valor, lim_inf, lim_sup, perc}] }  (até 5000 por vez)
//        quem pode: o administrador logado (carga manual de CSV) ou a rotina, com
//        "Authorization: Bearer <INEQ_CHAVE>" (variável de ambiente; a chave só grava inequações).
const crypto = require('crypto');
const { json, mesmaOrigem, corpoJson } = require('./_lib/http');
const { exigir } = require('./_lib/guarda');
const dados = require('./_lib/dados');
const { somaDias } = require('./_lib/cargaaberta');

const MAX_LINHAS = 5000;
const hoje = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
const HORAS = Array.from({ length: 48 }, (_, i) => `${String(i >> 1).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);

function chaveRotina(req) {
  const c = (process.env.INEQ_CHAVE || '').trim();
  const h = (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
  if (c.length < 24 || !h) return false;   // chave curta demais = desligada
  const a = crypto.createHash('sha256').update(c).digest(), b = crypto.createHash('sha256').update(h).digest();
  return crypto.timingSafeEqual(a, b);
}

const num = v => {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : +String(v).replace('%', '').trim().replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
  return Number.isFinite(n) ? n : NaN;
};
// valida e normaliza uma linha; devolve [linha] ou [null, motivo]
function validar(l, i) {
  const m = `linha ${i + 1}`;
  if (!l || typeof l !== 'object') return [null, `${m}: formato inválido`];
  const dia = String(l.dia || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia) || isNaN(Date.parse(dia))) return [null, `${m}: dia deve ser AAAA-MM-DD`];
  const inequacao = String(l.inequacao || '').trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9 _.\-\/+]{0,39}$/.test(inequacao)) return [null, `${m}: nome da inequação inválido`];
  let hora = String(l.hora || '').trim().replace(/^(\d):/, '0$1:').slice(0, 5);
  if (!HORAS.includes(hora)) return [null, `${m}: hora deve ser HH:00 ou HH:30 (início da meia hora)`];
  const o = { dia, inequacao, hora };
  for (const k of ['valor', 'lim_inf', 'lim_sup', 'perc']) {
    const v = num(l[k]);
    if (Number.isNaN(v) || (v != null && Math.abs(v) > 1e7)) return [null, `${m}: ${k} não é número`];
    o[k] = v;
  }
  if (o.perc == null && o.valor != null && o.lim_sup) o.perc = Math.round(o.valor / o.lim_sup * 1e4) / 100;   // % de uso do limite superior
  if (o.perc == null) return [null, `${m}: falta o % de uso (perc) ou valor e lim_sup`];
  if (o.perc < 0 || o.perc > 1000) return [null, `${m}: % de uso fora da faixa (0 a 1000)`];
  return [o];
}

// demonstração: formato do exemplo do Excel (XGJP perto do limite, JPOR em torno de 75-85%)
const BASE = {
  XGJP: [99.65, 99.53, 99.86, 99.54, 99.51, 99.66, 99.7, 99.86, 99.74, 99.46, 99.43, 99.51, 99.38, 99.19, 99.26, 95.73, 99.34, 99.74, 99.28, 99.99, 99.74, 99.44, 100.26, 100.67, 100.24, 99.73, 99.7, 99.52, 99.65, 99.63, 99.97, 100.13, 100.2, 100.14, 99.82, 96.13, 98.78, 84.61, 88.57, 91.3, 92.62, 96.7, 99.91, 99.56, 99.82, 99.68, 99.99, 99.87],
  JPOR: [75.34, 75.59, 75.95, 75.67, 75.68, 75.81, 75.74, 75.89, 76.01, 75.72, 75.83, 76.44, 77.43, 78.02, 78.61, 75.1, 79.18, 80.22, 81.1, 82.53, 82.46, 82.59, 84.35, 84.86, 84.49, 83.41, 81.72, 79.76, 78.54, 77.95, 78.97, 78.86, 78.26, 77.74, 77.32, 72.9, 74.7, 59.16, 63.42, 66.48, 68.09, 72.42, 75.72, 75.19, 75.35, 75.15, 75.51, 75.61],
};
function simulado(ini, fim) {
  const out = [];
  for (let d = ini; d <= fim && d <= somaDias(hoje(), 1); d = somaDias(d, 1)) {
    const k = [...d].reduce((a, c) => a + c.charCodeAt(0), 0);
    for (const [q, vs] of Object.entries(BASE)) vs.forEach((p, i) => {
      const perc = Math.round(Math.min(101, p * (1 + 0.015 * Math.sin(k + i / 5))) * 100) / 100, lim = q === 'XGJP' ? 2400 : 1800;
      out.push({ dia: d, inequacao: q, hora: HORAS[i], valor: Math.round(perc * lim) / 100, lim_inf: null, lim_sup: lim, perc });
    });
  }
  return out;
}

module.exports = async (req, res) => {
  if (req.method === 'POST') {
    const rotina = chaveRotina(req);
    if (!rotina && /^Bearer\s/i.test(req.headers.authorization || '')) return json(res, 401, { erro: 'Chave inválida (INEQ_CHAVE).' });
    if (!rotina) {
      const s = await exigir(req, res, { admin: true }); if (!s) return;
      if (!mesmaOrigem(req) || !(req.headers['content-type'] || '').includes('application/json')) return json(res, 403, { erro: 'origem não permitida' });
    }
    const b = await corpoJson(req), linhas = Array.isArray(b.linhas) ? b.linhas : null;
    if (!linhas || !linhas.length) return json(res, 400, { erro: 'Envie { linhas: [...] } com pelo menos uma linha.' });
    if (linhas.length > MAX_LINHAS) return json(res, 413, { erro: `No máximo ${MAX_LINHAS} linhas por envio; divida em partes.` });
    const boas = new Map(), erros = [];
    linhas.forEach((l, i) => { const [o, e] = validar(l, i); if (o) boas.set(o.dia + '|' + o.inequacao + '|' + o.hora, o); else if (erros.length < 20) erros.push(e); });
    if (erros.length) return json(res, 400, { erro: 'Nada foi gravado: há linhas com problema.', detalhes: erros });   // tudo ou nada
    try { await dados.salvarInequacoes([...boas.values()]); }
    catch (e) { console.error('inequações não salvas:', e.message); return json(res, e.status || 503, { erro: e.message }); }
    const dias = [...new Set([...boas.values()].map(o => o.dia))].sort();
    console.log('inequações gravadas:', boas.size, 'linhas,', dias[0], 'a', dias.at(-1), rotina ? '(rotina)' : '(carga manual)');
    return json(res, 200, { gravadas: boas.size, de: dias[0], ate: dias.at(-1) });
  }
  if (req.method !== 'GET') return json(res, 405, { erro: 'use GET ou POST' });

  const s = await exigir(req, res); if (!s) return;
  const url = new URL(req.url, 'http://x');
  const dia = url.searchParams.get('dia') || hoje();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia) || isNaN(Date.parse(dia))) return json(res, 400, { erro: 'dia deve ser AAAA-MM-DD' });
  const dias = Math.min(30, Math.max(1, parseInt(url.searchParams.get('dias'), 10) || 1));
  const ini = somaDias(dia, 1 - dias), t0 = Date.now();
  try {
    let linhas = s.modo === 'real' ? await dados.lerInequacoes(ini, dia) : simulado(ini, dia), busca = null;
    // dia recente ainda sem dados: tenta buscar o PDF no SINtegre agora (com intervalo mínimo entre tentativas)
    if (s.modo === 'real' && !linhas.some(l => l.dia === dia)) {
      busca = await require('./_lib/cron/pdoval').buscarSeFaltar(dia).catch(e => ({ status: 'erro', erro: e.message }));
      if (busca?.status === 'ok') linhas = await dados.lerInequacoes(ini, dia);
    }
    const ORDEM = ['XGJP', 'JPOR'], pos = q => { const i = ORDEM.indexOf(q); return i < 0 ? 99 : i; };
    const inequacoes = [...new Set(linhas.map(l => l.inequacao))].sort((a, b) => pos(a) - pos(b) || a.localeCompare(b));
    const ultimoDia = linhas.length ? linhas.reduce((a, l) => l.dia > a ? l.dia : a, '') : null;
    json(res, 200, { dia, inicio: ini, dias, modo: s.modo, inequacoes, linhas, busca, ultimo_dia: ultimoDia, consultado_em: new Date().toISOString(), latencia_ms: Date.now() - t0 });
  } catch (e) {
    console.error('inequações não lidas:', e.message);
    json(res, e.status || 503, { erro: e.message });
  }
};
module.exports.validar = validar;
