const { exigir } = require('./_lib/guarda');
const ons = require('./_lib/ons');
const { json } = require('./_lib/http');
const { REGIOES, PADRAO } = require('./_lib/regioes');
const { baixar, pontos, CARGA_TR } = require('./_lib/temporeal');
const aberta = require('./_lib/cargaaberta');
const dados = require('./_lib/dados');
const { programacao, fimPatamar, ESTADOS: ESTADOS_PROG } = require('./_lib/programacao');

// Histórico minuto a minuto: o ONS só publica o tempo real de HOJE. A cada consulta de hoje (no máximo a
// cada 5 min por área nesta instância) e no cron diário (api/cron/carga.js) o painel guarda os minutos no
// Supabase; nos dias anteriores, usa esse histórico quando existe.
const salvoEm = new Map();

// Dependências opcionais (Integra e histórico no Supabase) têm fonte alternativa. Para uma falha delas não
// travar cada consulta (o Integra pode levar 25 s até desistir) nem repetir o login recusado a cada minuto
// (risco de bloquear a conta do ONS), cada uma tem limite de tempo e fica em pausa por alguns minutos
// depois de falhar (por instância da função).
const pausa = { integra: 0, historico: 0 };
const PAUSA_MS = { integra: 10 * 60e3, integraRecusado: 30 * 60e3, historico: 5 * 60e3 };
const LIMITE_MS = { integra: 8000, historico: 4000 };
function comLimite(p, ms, rotulo) {
  let timer;
  return Promise.race([p, new Promise((_, rej) => { timer = setTimeout(() => rej(Object.assign(new Error(`${rotulo}: tempo esgotado (${ms / 1000} s)`), { status: 504 })), ms); })])
    .finally(() => clearTimeout(timer));
}
async function historico(f) {
  if (Date.now() < pausa.historico) throw new Error('histórico em pausa após falha recente');
  try { return await comLimite(f(), LIMITE_MS.historico, 'histórico'); }
  catch (e) { pausa.historico = Date.now() + PAUSA_MS.historico; throw e; }
}
async function guardar(area, dia, tr, forcar = false) {
  const k = area + dia;
  if (!forcar && Date.now() - (salvoEm.get(k) || 0) < 300e3) return;
  salvoEm.set(k, Date.now());
  try { await historico(() => dados.salvarMinutos(area, dia, tr.map(({ t, v }) => [t, v]))); }
  catch (e) { salvoEm.delete(k); console.warn('histórico minuto a minuto não salvo:', area, dia, e.message); }
}

const PERFIL = { AM: 1900, AP: 330, RR: 260, N: 7800 };
const MMGD_PICO = { AM: 90, AP: 45, RR: 40, N: 900 };   // só para a demonstração (MW no meio-dia)

function aleatorio(semente) {   // PRNG determinístico simples
  let h = 2166136261;
  for (const ch of semente) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return ((h ^= h >>> 16) >>> 0) / 4294967296; };
}

const r1 = v => Math.round(v * 10) / 10;

function simulado(area, dia) {
  const base = PERFIL[area] || 500, rnd = aleatorio(area + dia);
  const inicio = new Date(`${dia}T00:00:00-03:00`).getTime(), agora = Date.now();
  const serie = [];
  for (let i = 1; i <= 48; i++) {
    const t = inicio + i * 30 * 60e3, h = i / 2;
    const forma = 0.8 + 0.12 * Math.sin((h - 9) / 24 * 2 * Math.PI) + 0.07 * Math.exp(-((h - 15) ** 2) / 8);
    const prev = base * forma;
    const solP = h - 0.25 > 6 && h - 0.25 < 18 ? Math.sin((h - 0.25 - 6) / 12 * Math.PI) ** 1.5 : 0;
    const p = { instante: new Date(t).toISOString(), prevista: r1(prev), mmgd_prog: r1((MMGD_PICO[area] || 20) * solP * 0.95) };
    if (t <= agora) {
      const sol = h > 6 && h < 18 ? Math.sin((h - 6) / 12 * Math.PI) ** 1.5 : 0;
      const mmgd = (MMGD_PICO[area] || 20) * sol * (0.85 + rnd() * 0.3);
      const medida = prev * (1 + (rnd() - 0.5) * 0.05);
      Object.assign(p, { medida: r1(medida), mmgd: r1(mmgd), com_mmgd: r1(medida + mmgd) });
    }
    serie.push(p);
  }
  return serie;
}

const n = v => (v == null || v === '' || isNaN(+v)) ? null : +v;

// Nomes: o campo com_mmgd é a carga global (val_cargaglobal), mostrada na tela como "Carga sem MMGD"
// (carga total, sem o abatimento da geração distribuída); medida = carga líquida de MMGD (linha de baixo).
// Fontes (modo real):
// - Carga verificada com MMGD: API pública dos Dados Abertos do ONS (cargaaberta.js), meia hora,
//   atualizada ao longo do dia: val_cargaglobal (com MMGD), val_cargaglobalsmmgd (sem MMGD), val_cargammgd.
//   Se ela falhar, cai no Integra GET /cargaglobal/cargav (val_cargaglobal, sem MMGD separada).
// - HOJE: carga em tempo real minuto a minuto (Carga_AM/AP/RR_json, temporeal.js). Esse valor é a carga
//   global, com MMGD (bate com val_cargaglobal). A carga sem MMGD de cada minuto é ela menos a MMGD
//   verificada da meia hora que contém o minuto.
// - Carga programada: Integra GET /cargaglobal/cargap (val_cargaprogramada); se falhar, Dados Abertos
//   cargaprogramada (val_cargaglobalprogramada). Também é carga global (com MMGD).
// - din_referenciautc é o FIM da meia hora em todas.
async function verificadaIntegra(s, area, dia) {
  const params = { cod_areacarga: area, dat_referencia_ini: dia, dat_referencia_fim: dia };
  const [v, nova] = await ons.get(s, '/cargaglobal/cargav', params);
  const out = [];
  for (const r of ons.lista(v)) {
    const t = r.din_referenciautc, m = n(r.val_cargaglobal);
    if (t && m != null) out.push({ instante: new Date(t).toISOString(), medida: m });
  }
  return [out, nova];
}
async function programadaIntegra(s, area, dia) {
  const params = { cod_areacarga: area, dat_referencia_ini: dia, dat_referencia_fim: dia };
  const [p, nova] = await ons.get(s, '/cargaglobal/cargap', params);
  const out = [];
  for (const r of ons.lista(p)) {
    const t = r.din_referenciautc, v = n(r.val_cargaprogramada ?? r.val_cargaglobalprogramada);
    if (t && v != null) out.push({ instante: new Date(t).toISOString(), prevista: v });
  }
  return [out, nova];
}
async function tempoReal(area) {
  const l = await baixar(CARGA_TR[area]);
  return Object.assign(pontos(l, 'carga').map(([t, v]) => ({ t, v })).sort((a, b) => a.t - b.t), { antigo_ms: l.antigo_ms || 0 });
}
// minuto a minuto: com MMGD = tempo real; MMGD = a da meia hora (fim t) que contém o minuto
function combinarMinuto(tr, meias) {
  const fins = meias.map(p => [Date.parse(p.instante), p.mmgd]);
  let j = 0;
  return tr.map(({ t, v }) => {
    while (j < fins.length && fins[j][0] < t) j++;
    const mm = j < fins.length && fins[j][0] - 1800e3 < t ? fins[j][1] : null;
    return { instante: new Date(t).toISOString(), com_mmgd: v, mmgd: mm, medida: mm != null ? r1(v - mm) : null };
  });
}
const quieto = async (f, rotulo) => { try { return await f(); } catch (e) { console.warn(rotulo, 'falhou:', e.status || '', e.message); return null; } };

// junta listas de pontos {instante, ...} num só eixo de tempo
function juntar(...listas) {
  const m = new Map();
  for (const l of listas) for (const p of l) {   // um valor vazio (null) não apaga o que outra fonte já trouxe
    const o = m.get(p.instante) || {};
    for (const [k, v] of Object.entries(p)) if (v != null || o[k] == null) o[k] = v;
    m.set(p.instante, o);
  }
  return [...m.values()].sort((a, b) => a.instante.localeCompare(b.instante));
}

// Soma séries de várias áreas por instante. Um campo só entra na soma
// de um instante se todas as áreas tiverem o valor.
const CAMPOS = ['medida', 'mmgd', 'com_mmgd', 'prevista', 'mmgd_prog'];
function somar(series) {
  const m = new Map();
  for (const serie of series) for (const p of serie) {
    const x = m.get(p.instante) || { instante: p.instante, v: {} };
    for (const c of CAMPOS) if (p[c] != null) (x.v[c] ||= []).push(p[c]);
    m.set(p.instante, x);
  }
  const qtd = series.length;
  return [...m.values()].sort((a, b) => a.instante.localeCompare(b.instante)).map(x => {
    const o = { instante: x.instante };
    for (const c of CAMPOS) if (x.v[c]?.length === qtd) o[c] = r1(x.v[c].reduce((a, b) => a + b, 0));
    return o;
  });
}

// "verificada" = carga medida, mantido para compatibilidade.
const compat = serie => serie.map(p => (p.medida != null ? { ...p, verificada: p.medida } : p));

// Desvio carga − programada da última meia hora completa: média da carga com MMGD (a programada também é
// global) em (t − 30 min, t] contra a programada de t (fim do intervalo). Sem a carga com MMGD, usa a medida.
// Com dados de meia hora, usa o próprio ponto t.
function desvio(serie) {
  const campo = serie.some(p => p.com_mmgd != null) ? 'com_mmgd' : 'medida';
  const med = serie.filter(p => p[campo] != null).map(p => [Date.parse(p.instante), p[campo]]);
  const prog = serie.filter(p => p.prevista != null).map(p => [Date.parse(p.instante), p.prevista]);
  for (let i = prog.length - 1; i >= 0; i--) {
    const [t, pv] = prog[i];
    const dentro = med.filter(([x]) => x > t - 1800e3 && x <= t);
    const minuto = dentro.length > 1;
    if (minuto ? dentro.length < 20 || dentro.at(-1)[0] < t - 120e3 : !dentro.some(([x]) => x === t)) continue;
    const media = dentro.reduce((a, [, v]) => a + v, 0) / dentro.length;
    return { instante: new Date(t).toISOString(), campo, carga: r1(media), medida: r1(media), prevista: pv, valor: r1(media - pv), pontos: dentro.length };
  }
  return null;
}

function resumo(serie) {
  // último ponto completo (com e sem MMGD); a MMGD da meia hora em curso só sai quando ela fecha
  const ult = serie.filter(p => p.medida != null && (p.com_mmgd != null || p.mmgd == null)).at(-1)
    || serie.filter(p => p.medida != null || p.com_mmgd != null).at(-1) || null;
  return {
    serie: compat(serie), ultimo: ult ? { ...ult, verificada: ult.medida } : null, desvio: desvio(serie),
    registros: { verificada: serie.filter(p => p.medida != null || p.com_mmgd != null).length, prevista: serie.filter(p => p.prevista != null).length },
  };
}

// Dias anteriores de um período, por meia hora: carga verificada (com a MMGD) e programada dos Dados
// Abertos, e a MMGD programada que o painel já guardou no Supabase (não baixa 30 CSVs de 40 MB do ONS).
async function anteriores(lista, ini, fim, real) {
  const porArea = {}; let faltam = 0;
  if (!real) {
    for (const a of lista) { porArea[a] = []; for (let d = ini; d <= fim; d = aberta.somaDias(d, 1)) porArea[a].push(...simulado(a, d)); }
    return { porArea, faltam };
  }
  const [mmgdProg, ...porA] = await Promise.all([
    quieto(() => historico(() => dados.lerMmgdProgramada(ini, fim)), 'MMGD programada do período'),
    ...lista.map(a => Promise.all([aberta.faixa(aberta.verificada, a, ini, fim), aberta.faixa(aberta.programada, a, ini, fim)])),
  ]);
  lista.forEach((a, i) => {
    const [v, p] = porA[i];
    faltam = Math.max(faltam, v.faltam);
    const mp = [];
    for (const [d, m] of Object.entries(mmgdProg || {})) (m?.[a] || []).forEach((x, k) => mp.push({ instante: fimPatamar(d, k + 1), mmgd_prog: x }));
    porArea[a] = juntar(v, p, mp);
  });
  return { porArea, faltam };
}

module.exports = async (req, res) => {
  const s = await exigir(req, res); if (!s) return;

  const url = new URL(req.url, 'http://x');
  const regiao = REGIOES[url.searchParams.get('regiao')] ? url.searchParams.get('regiao') : PADRAO;
  const separado = url.searchParams.get('separado') === '1';
  const dia = url.searchParams.get('dia') || new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia) || isNaN(new Date(dia))) return json(res, 400, { erro: 'dia deve ser AAAA-MM-DD' });
  // período: `dias` dias terminando em `dia` (1 a 30). O último dia é montado exatamente como na visão de um
  // dia (minuto a minuto); os anteriores vêm por meia hora (carga verificada e programada dos Dados Abertos).
  const dias = Math.min(30, Math.max(1, parseInt(url.searchParams.get('dias'), 10) || 1));
  const ini = aberta.somaDias(dia, 1 - dias);

  const t0 = Date.now();
  try {
    const porArea = {};
    const ehHoje = dia === new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
    const fontes = new Set();
    let atual = null, semIntegra = false, atraso = 0, semTempoReal = false;   // conta de serviço do ONS: só autentica se precisar
    const integra = async f => {
      if (semIntegra || Date.now() < pausa.integra) throw new Error('Integra indisponível ou em pausa após falha recente');
      try {
        return await comLimite((async () => {
          atual ||= await ons.sessaoServico();
          const [r, nova] = await f(atual);
          if (nova) { atual = nova; ons.atualizarServico(nova); }
          return r;
        })(), LIMITE_MS.integra, 'Integra');
      } catch (e) {
        if (e.status === 401) ons.esquecerServico();
        semIntegra = true;
        pausa.integra = Date.now() + (e.status === 401 || e.status === 503 ? PAUSA_MS.integraRecusado : PAUSA_MS.integra);
        throw e;
      }
    };
    const lista = REGIOES[regiao].areas;
    const real = s.modo === 'real';
    // dias anteriores do período, em paralelo com o dia principal
    const antes = dias > 1 ? anteriores(lista, ini, aberta.somaDias(dia, -1), real) : null;
    // Programação Diária (MMGD programada) em paralelo com o resto
    const progDia = real && lista.some(a => ESTADOS_PROG.includes(a))
      ? quieto(() => comLimite(programacao(dia), 12000, 'Programação Diária'), 'programação diária') : null;
    // 1) fontes públicas das áreas, todas em paralelo (antes era uma área por vez: com o ONS lento, somava mais de 30 s)
    const publicas = await Promise.all(lista.map(async area => {
      if (!real) return null;
      const [meias, tr, salvos, progAberta] = await Promise.all([
        quieto(() => aberta.verificada(area, dia), `verificada aberta ${area}`),
        ehHoje ? quieto(() => tempoReal(area), `tempo real ${area}`) : null,
        ehHoje ? null : quieto(() => historico(() => dados.lerMinutos(area, dia)), `histórico ${area}`),
        quieto(() => aberta.programada(area, dia), `programada aberta ${area}`),
      ]);
      return { meias, tr, salvos, progAberta };
    }));
    // 2) Integra (conta de serviço) só onde falta dado, uma área por vez para reaproveitar o token renovado
    for (const [i, area] of lista.entries()) {
      if (!real) { porArea[area] = simulado(area, dia); fontes.add('simulada'); continue; }
      const { meias, tr, salvos, progAberta } = publicas[i];
      let med = null;
      if (tr?.length) {
        await guardar(area, dia, tr);
        med = meias ? combinarMinuto(tr, meias) : tr.map(({ t, v }) => ({ instante: new Date(t).toISOString(), medida: v }));
        fontes.add('tempo_real');
        if (tr.antigo_ms) atraso = Math.max(atraso, tr.antigo_ms);
      } else if (ehHoje) semTempoReal = true;
      if (!ehHoje && salvos?.length >= 30) {   // dia anterior: minuto a minuto salvo pelo painel, completado pela meia hora onde faltar
        const trs = salvos.map(([t, v]) => ({ t, v }));
        const ini = trs[0].t, fim = trs.at(-1).t;
        med = meias ? combinarMinuto(trs, meias) : trs.map(({ t, v }) => ({ instante: new Date(t).toISOString(), medida: v }));
        if (meias) med = juntar(med, meias.filter(p => { const x = Date.parse(p.instante); return x < ini || x - 1800e3 > fim; }));
        fontes.add('historico');
      }
      if (!med && meias) { med = meias; fontes.add('verificada'); }
      if (!med) { med = await integra(x => verificadaIntegra(x, area, dia)); fontes.add('verificada'); }
      const prog = await quieto(() => integra(x => programadaIntegra(x, area, dia)), `cargap ${area}`)
        ?? progAberta ?? [];
      porArea[area] = juntar(med, prog);
    }
    // MMGD programada (Programação Diária do ONS), por meia hora, marcada no fim do patamar
    if (progDia) {
      const prog = await progDia;
      if (prog) for (const a of Object.keys(porArea)) if (prog.mmgd?.[a]) porArea[a] = juntar(porArea[a], prog.mmgd[a].map((v, i) => ({ instante: fimPatamar(dia, i + 1), mmgd_prog: v })));
    }
    let faltamDias = 0;
    if (antes) {
      const ant = await antes;
      faltamDias = ant.faltam;
      for (const a of Object.keys(porArea)) if (ant.porArea[a]?.length) porArea[a] = juntar(ant.porArea[a], porArea[a]);
    }
    const areas = Object.keys(porArea);
    const fonte = fontes.size === 1 ? [...fontes][0] : fontes.has('tempo_real') ? 'misto' : fontes.has('historico') ? 'historico' : [...fontes][0];
    const mmgdOk = Object.values(porArea).every(sr => sr.some(p => p.mmgd != null));
    const base = { modo: s.modo, fonte_medida: fonte, mmgd_disponivel: mmgdOk, regiao, nome: REGIOES[regiao].nome, areas, dia, consultado_em: new Date().toISOString(), latencia_ms: Date.now() - t0 };
    if (dias > 1) Object.assign(base, { dias, inicio: ini });
    // aviso quando o tempo real do ONS falhou: a tela continua com o que há (último dado bom ou meia hora)
    if (atraso) base.aviso = `O tempo real do ONS não respondeu; mostrando o minuto a minuto de ${Math.max(1, Math.round(atraso / 60e3))} min atrás.`;
    else if (faltamDias) base.aviso = `O ONS não respondeu para ${faltamDias} dia(s) do período; esses dias ficam em branco. Nova tentativa na próxima atualização.`;
    else if (semTempoReal) base.aviso = 'O tempo real do ONS não respondeu; mostrando a carga verificada por meia hora até ele voltar.';
    if (separado) {   // uma série por área (painel com os três gráficos)
      const por = {};
      for (const a of areas) por[a] = { nome: REGIOES[a]?.nome || a, ...resumo(porArea[a]) };
      return json(res, 200, { ...base, por_area: por });
    }
    const serie = areas.length === 1 ? porArea[areas[0]] : somar(Object.values(porArea));
    const r = resumo(serie), regs = {};
    for (const a of areas) regs[a] = resumo(porArea[a]).registros;
    json(res, 200, { ...base, serie: r.serie, ultimo: r.ultimo, desvio: r.desvio, registros: regs });
  } catch (e) {
    console.error('carga falhou:', e.status || '', e.message);
    if (e.status === 401) ons.esquecerServico();   // token do ONS recusado: autentica de novo na próxima
    json(res, e.status === 503 ? 503 : 502, { erro: e.status === 401 ? 'O ONS recusou o acesso da conta de serviço. Tente de novo em instantes.' : e.message, modo: s.modo });
  }
};

module.exports.guardar = guardar;
module.exports.tempoReal = tempoReal;
