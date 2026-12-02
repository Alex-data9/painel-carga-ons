// Programação Diária do ONS (Dados Abertos, sem login):
//   https://ons-aws-prod-opendata.s3.amazonaws.com/dataset/programacao_diaria/PROGRAMACAO_DIARIA_AAAA_MM_DD.csv
// Um arquivo por dia, publicado por volta das 18 h da véspera. Traz a geração programada de cada usina por
// meia hora (num_patamar 1..48, horário de Brasília; o patamar p vai de (p−1)×30 min a p×30 min), com o
// estado da usina (id_estado). A MMGD aparece como usinas "MMGD Fotovoltaica Totalizada na Barra N", que
// aqui são somadas por estado (é a MMGD programada do DESSEM).
// O CSV tem uns 40 MB; ele é lido em fluxo e só AM, AP e RR são guardados (Supabase, tabela
// painel_programacao), pela rotina diária (api/cron/programacao.js) ou na primeira consulta do dia.
const dados = require('./dados');

const BASE = (process.env.PROGRAMACAO_BASE_URL || 'https://ons-aws-prod-opendata.s3.amazonaws.com/dataset/programacao_diaria').replace(/\/+$/, '');
const ESTADOS = ['AM', 'AP', 'RR'];
const TIPOS = { 'TÉRMICA': 'Termica', 'HIDRÁULICA': 'Hidraulica', 'EÓLICA': 'Eolica', 'SOLAR': 'Solar', 'NUCLEAR': 'Nuclear' };
const r1 = v => Math.round(v * 10) / 10;

// Baixa e resume o arquivo do dia. -> { dia, publicado, mmgd: {AM: [48]...}, usinas: [{nome, cod, estado, tipo, modalidade, v: [48]}] } ou null
async function baixar(dia) {
  const url = `${BASE}/PROGRAMACAO_DIARIA_${dia.replace(/-/g, '_')}.csv`;
  let r;
  try { r = await fetch(url, { signal: AbortSignal.timeout(25000) }); }
  catch { throw Object.assign(new Error('Não consegui baixar a Programação Diária do ONS.'), { status: 502 }); }
  if (r.status === 403 || r.status === 404) { r.body?.cancel?.(); return null; }   // ainda não publicada
  if (!r.ok) throw Object.assign(new Error(`Dados Abertos do ONS responderam HTTP ${r.status} na Programação Diária`), { status: 502 });

  const mmgd = Object.fromEntries(ESTADOS.map(e => [e, Array(48).fill(0)]));
  const usinas = new Map();
  let col = null, resto = '';
  const linha = l => {
    if (!l) return;
    const f = l.split(';');
    if (!col) { col = Object.fromEntries(f.map((c, i) => [c.trim().replace(/^﻿/, ''), i])); return; }
    const e = (f[col.id_estado] || '').trim();
    if (!ESTADOS.includes(e)) return;
    const p = +f[col.num_patamar], v = +(f[col.val_geracaoprogramada] || 0) || 0;
    if (!(p >= 1 && p <= 48)) return;
    const nome = (f[col.nom_usina] || '').trim();
    if (/^MMGD/i.test(nome)) { mmgd[e][p - 1] += v; return; }
    const k = e + '|' + nome;
    let u = usinas.get(k);
    if (!u) {
      const tipo = (f[col.tip_geracao] || '').trim().toUpperCase();
      u = { nome, cod: (f[col.cod_exibicaousina] || '').trim(), estado: e, tipo: TIPOS[tipo] || 'Outra', modalidade: (f[col.nom_modalidadeoperacao] || '').trim(), v: Array(48).fill(0) };
      usinas.set(k, u);
    }
    u.v[p - 1] += v;
  };
  const dec = new TextDecoder('utf-8');
  for await (const pedaco of r.body) {
    resto += dec.decode(pedaco, { stream: true });
    const ls = resto.split('\n'); resto = ls.pop();
    for (const l of ls) linha(l.replace(/\r$/, ''));
  }
  linha((resto + dec.decode()).replace(/\r$/, ''));
  if (!col || !('id_estado' in col)) throw Object.assign(new Error('Formato inesperado na Programação Diária do ONS.'), { status: 502 });
  for (const e of ESTADOS) mmgd[e] = mmgd[e].map(r1);
  const lista = [...usinas.values()].map(u => ({ ...u, v: u.v.map(r1) }))
    .sort((a, b) => b.v.reduce((s, x) => s + x, 0) - a.v.reduce((s, x) => s + x, 0));
  return { dia, publicado: r.headers.get('last-modified') ? new Date(r.headers.get('last-modified')).toISOString() : null, mmgd, usinas: lista };
}

// Lê do Supabase; se não houver, baixa, guarda e devolve. null = ainda não publicada.
const cache = new Map(), emCurso = new Map();   // dia -> { t, d }
async function programacao(dia, { forcar = false } = {}) {
  const c = cache.get(dia);
  if (!forcar && c && Date.now() - c.t < (c.d ? 30 * 60e3 : 10 * 60e3)) return c.d;
  if (emCurso.has(dia)) return emCurso.get(dia);
  const p = (async () => {
    let d = null;
    if (!forcar) { try { d = await dados.lerProgramacao(dia); } catch (e) { console.warn('programação não lida do banco:', e.message); } }
    if (!d) {
      d = await baixar(dia);
      if (d) { try { await dados.salvarProgramacao(dia, d); } catch (e) { console.warn('programação não salva no banco:', e.message); } }
    }
    cache.set(dia, { t: Date.now(), d });
    if (cache.size > 20) cache.delete(cache.keys().next().value);
    return d;
  })();
  emCurso.set(dia, p);
  try { return await p; } finally { emCurso.delete(dia); }
}

// instante (ISO) do fim do patamar p (1..48) do dia, em Brasília
const fimPatamar = (dia, p) => new Date(Date.parse(`${dia}T00:00:00-03:00`) + p * 1800e3).toISOString();

module.exports = { programacao, baixar, fimPatamar, ESTADOS, BASE };
