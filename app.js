const $ = id => document.getElementById(id);
const num = n => Math.round(n).toLocaleString('pt-BR');
const num1 = n => n.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const fmt = n => n == null ? '–' : num1(n) + ' MW';
const fmtS = n => n == null ? '–' : (n > 0 ? '+' : '') + num1(n) + ' MW';
const ZOOM_MIN = 5 * 60e3;   // menor janela do zoom: 5 minutos
const hora = t => new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });
const hoje = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);   // dia em Brasília
const dataCurta = t => new Date(t).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: 'America/Sao_Paulo' });
// rótulo do eixo X: hora; em períodos de vários dias, a data na meia-noite (ou só a data, com marcas de 1 dia ou mais)
function rotuloX(g, v, ticks) {
  if (!(g.$dias > 1)) return hora(v);
  const passo = ticks.length > 1 ? ticks[1].value - ticks[0].value : 864e5;
  return passo >= 864e5 || hora(v) === '00:00' ? dataCurta(v) : hora(v);
}
const somaDias = (dia, k) => new Date(new Date(dia + 'T12:00:00Z').getTime() + k * 864e5).toISOString().slice(0, 10);
const css = v => getComputedStyle(document.documentElement).getPropertyValue(v).trim();

const AREAS = {
  AM: { nome: 'Amazonas', cor: '#12848a' },
  AP: { nome: 'Amapá', cor: '#6f9a00' },
  RR: { nome: 'Roraima', cor: '#e25839' },
  SOMA: { nome: 'Amazonas + Amapá + Roraima', cod: 'Soma AM + AP + RR', cor: '#0a585c' },
  DUPLA: { nome: '', cod: '', cor: '#3f7fa6' },   // soma de duas áreas à escolha (abaixo da soma dos três)
  GER: { nome: 'Geração Norte', cod: 'Geração Norte', cor: '#ffb500' },
  CZG: { nome: 'Cruzamento', cod: 'Cruzamento (MW)', cor: '#8a7fbf' },
  CZP: { nome: 'Indicadores', cod: 'Indicadores (%)', cor: '#8a7fbf' },
  PRG: { nome: 'Geração programada', cod: 'Programação', cor: '#e25839' },
  INQ: { nome: 'Inequações', cod: 'Validação elétrica', cor: '#3f7fa6' },
};
// combinações de duas áreas do gráfico personalizado (visão Soma)
const PARES = { AM_RR: ['AM', 'RR'], AM_AP: ['AM', 'AP'], AP_RR: ['AP', 'RR'] };
let par = 'AM_RR';
function definirPar(p) {
  par = PARES[p] ? p : 'AM_RR';
  const [a, b] = PARES[par];
  Object.assign(AREAS.DUPLA, { nome: `${AREAS[a].nome} + ${AREAS[b].nome}`, cod: `Soma ${a} + ${b}` });
}
definirPar(lido('par'));
const SOLOS = ['GER', 'CZG', 'CZP', 'PRG', 'INQ'];   // gráficos fora da aba Carga (não são recriados por montarPaineis)
const grupo = c => c === 'GER' ? 'ger' : c === 'PRG' ? 'prog' : c === 'INQ' ? 'inq' : c.startsWith('CZ') ? 'cruz' : 'carga';   // o zoom só sincroniza dentro do grupo
const pct1 = n => n == null || !isFinite(n) ? '–' : n.toFixed(1).replace('.', ',') + '%';
const CURVAS = [
  { chave: 'medida', rotulo: 'Carga global sem MMGD' },   // val_cargaglobalsmmgd
  { chave: 'com_mmgd', rotulo: 'Carga global' },   // val_cargaglobal (linha alta, inclui a MMGD)
  { chave: 'prevista', rotulo: 'Carga global programada' },   // val_cargaglobalprogramada
  { chave: 'mmgd', rotulo: 'Carga MMGD' },          // val_cargammgd, eixo da direita
  { chave: 'mmgd_prog', rotulo: 'Geração programada MMGD' },     // val_geracaoprogramada, eixo da direita (Programação Diária do ONS)
];
const COR_MMGD = '#8a7fbf';

// linhas ligadas/desligadas nos gráficos de carga (vale para todos, inclusive o de duas áreas; fica salvo no navegador)
const ocultas = new Set((lido('linhas-ocultas') || '').split(',').filter(k => CURVAS.some(c => c.chave === k)));
function aplicarLinhas() {
  for (const g of Object.values(graficos)) {
    if (SOLOS.includes(g.$area) || !g.setDatasetVisibility) continue;
    CURVAS.forEach((c, i) => g.setDatasetVisibility(i, !ocultas.has(c.chave)));
    g.update('none');
  }
  document.querySelectorAll('#linhas [data-linha]').forEach(b => b.setAttribute('aria-pressed', String(!ocultas.has(b.dataset.linha))));
  const tb = $('linhasTodas');
  if (tb) tb.textContent = ocultas.size === CURVAS.length ? 'Mostrar todas' : 'Ocultar todas';
  lembrar('linhas-ocultas', [...ocultas].join(','));
}
function alternarLinha(chave) {
  if (ocultas.has(chave)) ocultas.delete(chave); else ocultas.add(chave);
  limparMedicao(); aplicarLinhas();
}
function montarLinhas() {
  const box = $('linhas'); if (!box || box.childElementCount) return;
  const cor = { medida: css('--curva-medida'), com_mmgd: css('--verif'), prevista: css('--prev'), mmgd: COR_MMGD, mmgd_prog: COR_MMGD };
  const tit = document.createElement('span'); tit.className = 'linhas-tit'; tit.textContent = 'Linhas:'; box.append(tit);
  for (const c of CURVAS) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'chip'; b.dataset.linha = c.chave;
    const sw = document.createElement('i'); sw.className = 'chip-sw' + (c.chave === 'prevista' || c.chave === 'mmgd_prog' ? ' trac' : '');
    sw.style.setProperty('--c', cor[c.chave]);
    b.append(sw, c.rotulo);
    b.onclick = () => alternarLinha(c.chave);
    box.append(b);
  }
  const t = document.createElement('button');
  t.type = 'button'; t.className = 'chip chip-todas'; t.id = 'linhasTodas';
  t.onclick = () => { if (ocultas.size === CURVAS.length) ocultas.clear(); else CURVAS.forEach(c => ocultas.add(c.chave)); limparMedicao(); aplicarLinhas(); };
  box.append(t);
  aplicarLinhas();
}

let prgEst = 'TODOS', ultimaProg = null;
let timer, tick, proxima = 0, emCurso = false, iniciado = false, visao = 'areas', aba = 'carga';
// empilhado (áreas) ou linhas separadas, por gráfico: GER = Geração, CZG = Cruzamento, PRG = Programação
const empilhado = { GER: true, CZG: true, PRG: true };
const FONTES = [
  { chave: 'Hidraulica', rotulo: 'Hidráulica', cor: '#2b7bbd' },
  { chave: 'Termica', rotulo: 'Térmica', cor: '#e25839' },
  { chave: 'Eolica', rotulo: 'Eólica', cor: '#12a39a' },
  { chave: 'Solar', rotulo: 'Solar', cor: '#f2a900' },
  { chave: 'Nuclear', rotulo: 'Nuclear', cor: '#8a7fbf' },
];
const graficos = {};          // código da área -> Chart
let medicao = [];             // até 2 pontos {area, curva, x, y}
let sincronizando = false;
function lembrar(k, v) { try { localStorage.setItem('painel-' + k, v) } catch {} }
function lido(k) { try { return localStorage.getItem('painel-' + k) } catch { return null } }

async function postJson(url, corpo) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}), credentials: 'same-origin' });
  let d = {}; try { d = await r.json(); } catch {}
  if (!r.ok) throw new Error(d.erro || `HTTP ${r.status}`);
  return d;
}

let papel = 'demo', emailCodigo = '';
async function verificar() {
  const d = await (await fetch('/api/sessao', { credentials: 'same-origin' })).json();
  if (d.erro) throw new Error(d.erro);
  $('blocoDemo').hidden = d.demo === false && !d.logado;
  if (!d.logado) return mostrarLogin();
  mostrarPainel(d);
}

function erroEm(id, msg) { $(id).textContent = msg || ''; $(id).hidden = !msg; }
function passoLogin(codigo) {
  $('formEmail').hidden = codigo; $('formCodigo').hidden = !codigo;
  if (codigo) { $('enviadoPara').replaceChildren('Enviamos um código para ', Object.assign(document.createElement('b'), { textContent: emailCodigo }), '. Ele vale por 10 minutos.'); $('codigo').value = ''; $('codigo').focus(); }
  else $('email').focus();
}
function mostrarLogin(msg) {
  clearTimeout(timer); clearInterval(tick); proxima = 0;
  $('telaPainel').hidden = true; $('telaLogin').hidden = false;
  erroEm('erroCodigo'); erroEm('erroLogin', msg);
  passoLogin(false);
}

async function pedirCodigo(reenvio) {
  const email = reenvio ? emailCodigo : $('email').value.trim().toLowerCase();
  const erro = reenvio ? 'erroCodigo' : 'erroLogin';
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { erroEm(erro, 'Informe um e-mail válido.'); $('email').focus(); return; }
  const btn = reenvio ? $('btnReenviar') : $('btnCodigo'), txt = btn.textContent;
  btn.disabled = true; btn.textContent = 'Enviando…'; erroEm(erro);
  try {
    await postJson('/api/acesso/codigo', { email });
    emailCodigo = email; passoLogin(true);
    if (reenvio) erroEm('erroCodigo', 'Enviamos um novo código.');
  } catch (e) { erroEm(erro, e.message); }
  finally { btn.disabled = false; btn.textContent = txt; }
}

$('formEmail').onsubmit = ev => { ev.preventDefault(); pedirCodigo(false); };
$('btnReenviar').onclick = () => pedirCodigo(true);
$('btnTrocar').onclick = () => { erroEm('erroCodigo'); passoLogin(false); };
$('codigo').oninput = () => { $('codigo').value = $('codigo').value.replace(/\D/g, '').slice(0, 6); if ($('codigo').value.length === 6) $('formCodigo').requestSubmit(); };
$('formCodigo').onsubmit = async ev => {
  ev.preventDefault();
  const codigo = $('codigo').value;
  if (codigo.length !== 6) { erroEm('erroCodigo', 'O código tem 6 dígitos.'); return; }
  $('btnEntrar').disabled = true; $('btnEntrar').textContent = 'Conferindo…'; erroEm('erroCodigo');
  try { await postJson('/api/acesso/entrar', { email: emailCodigo, codigo }); await verificar(); }
  catch (e) { erroEm('erroCodigo', e.message); $('codigo').select(); }
  finally { $('btnEntrar').disabled = false; $('btnEntrar').textContent = 'Entrar'; }
};
$('btnDemo').onclick = async () => {
  $('btnDemo').disabled = true; $('btnDemo').textContent = 'Abrindo demonstração…';
  try { await postJson('/api/login', { demo: true }); await verificar(); }
  catch (e) { erroEm('erroLogin', e.message); }
  finally { $('btnDemo').disabled = false; $('btnDemo').textContent = 'Ver demonstração'; }
};
function rotuloTema() {
  const esc = document.documentElement.dataset.tema === 'escuro';
  const t = esc ? 'Mudar para modo claro' : 'Mudar para modo escuro';
  $('tema').setAttribute('aria-label', t); $('tema').title = t;
}
$('tema').onclick = () => {
  const novo = document.documentElement.dataset.tema === 'escuro' ? 'claro' : 'escuro';
  document.documentElement.dataset.tema = novo;
  lembrar('tema', novo); rotuloTema();
  if (iniciado) { montarPaineis(); for (const k of SOLOS) if (graficos[k]) { graficos[k].destroy(); delete graficos[k]; } atualizar(); }   // os gráficos pegam as cores do tema ao serem criados
};
rotuloTema();
$('sair').onclick = async () => { try { await postJson('/api/logout'); } catch {} mostrarLogin(); };

function mostrarPainel(s) {
  $('telaLogin').hidden = true; $('telaPainel').hidden = false;
  const real = s.modo === 'real';
  $('badge').textContent = real ? 'API ONS' : 'Demonstração';
  $('badge').className = 'badge ' + (real ? 'real' : 'sim');
  $('aviso').hidden = real;
  $('usr').textContent = s.usuario;
  papel = s.papel || 'demo';
  $('aba-adm').hidden = papel !== 'admin';
  if (papel !== 'admin' && aba === 'adm') mudarAba('carga', false);
  if (!iniciado) {
    iniciado = true;
    if (window.Chart && window.ChartZoom) Chart.register(window.ChartZoom);
    visao = ['areas', 'soma', 'AM', 'AP', 'RR'].includes(lido('visao')) ? lido('visao') : 'areas';
    $('vis-' + visao).checked = true;
    document.querySelectorAll('input[name=visao]').forEach(i => i.onchange = () => mudarVisao(i.value));
    $('recTodos').onclick = () => {
      const recolher = !todosRecolhidos();
      document.querySelectorAll('#paineis .area').forEach(el => recolherPainel(el, recolher));
      atualizarRecTodos();
    };
    $('dia').value = hoje(); $('dia').max = hoje();
    $('intervalo').value = lido('intervalo') ?? '60';
    $('btn').onclick = () => atualizar();
    $('dia').onchange = () => { if ($('dia').value > limiteDia()) $('dia').value = limiteDia(); atualizar(); };
    $('diaAnt').onclick = () => mudarDia(-1);
    $('diaSeg').onclick = () => mudarDia(1);
    $('diaHoje').onclick = () => { $('dia').value = hoje(); atualizar(); };
    $('periodo').value = Math.min(30, Math.max(1, +(lido('periodo') || 1)));
    textoPeriodo();
    $('periodo').oninput = textoPeriodo;
    $('periodo').onchange = () => { textoPeriodo(); lembrar('periodo', $('periodo').value); limparMedicao(); atualizar(); };
    $('intervalo').onchange = () => { lembrar('intervalo', $('intervalo').value); agendar(); };
    $('medLimpar').onclick = () => limparMedicao();
    $('sincZoom').checked = lido('sinc') !== '0';
    $('sincZoom').onchange = () => lembrar('sinc', $('sincZoom').checked ? '1' : '0');
    document.addEventListener('visibilitychange', () => { if (!document.hidden && proxima && Date.now() > proxima) atualizar(); });
    montarPaineis();
    document.querySelectorAll('.aba').forEach(b => b.onclick = () => mudarAba(b.dataset.aba));
    document.querySelectorAll('.ab-empilhar').forEach(b => {
      const k = b.closest('.area').dataset.area;
      empilhado[k] = lido('emp-' + k) !== '0';
      b.onclick = () => { empilhado[k] = !empilhado[k]; lembrar('emp-' + k, empilhado[k] ? '1' : '0'); aplicarEmpilhado(k); };
      aplicarEmpilhado(k);
    });
    prgEst = ['TODOS', 'AM', 'AP', 'RR'].includes(lido('prgEst')) ? lido('prgEst') : 'TODOS';
    $('prg-' + prgEst).checked = true;
    document.querySelectorAll('input[name=prgEst]').forEach(i => i.onchange = () => { prgEst = i.value; lembrar('prgEst', prgEst); limparMedicao(); if (ultimaProg) desenharPrg(ultimaProg); });
    document.querySelectorAll('#secGer .zb, #secCruz .zb, #secProg .zb, #secInq .zb').forEach(b => b.onclick = () => {
      const g = graficos[b.closest('.area').dataset.area]; if (!g?.zoom) return;
      if (b.dataset.z === 'reset') g.resetZoom(); else g.zoom(b.dataset.z === 'in' ? 1.5 : 1 / 1.5);
      sincronizar(g);
    });
    $('inqEnviar').onclick = () => enviarCsvInq();
    $('inqBuscar').onclick = () => buscarSintegre();
    $('formAdm').onsubmit = ev => { ev.preventDefault(); acaoAdm('liberar', $('admEmail').value); };
    $('admBloquear').onclick = () => acaoAdm('bloquear', $('admEmail').value);
    const salva = lido('aba');
    mudarAba(['ger', 'cruz', 'prog', 'inq', 'leg'].includes(salva) || (salva === 'adm' && papel === 'admin') ? salva : 'carga', false);
  }
  atualizar();
}

function mudarAba(nova, recarregar = true) {
  aba = nova; lembrar('aba', nova);
  $('dia').max = limiteDia();
  if ($('dia').value > limiteDia()) $('dia').value = limiteDia();
  $('conteudo').dataset.aba = nova;
  document.querySelectorAll('.aba').forEach(b => b.setAttribute('aria-selected', String(b.dataset.aba === nova)));
  limparMedicao();
  if (recarregar) atualizar();
}

// ---------- Geração do subsistema Norte (áreas empilhadas por fonte + carga) ----------
function graficoGer() {
  if (graficos.GER) return graficos.GER;
  const g = criarGrafico($('gerGraf'), 'GER');
  if (!window.Chart) return (graficos.GER = g);
  const carga = css('--curva-medida');
  g.data.datasets = [
    ...FONTES.map((f, i) => ({ label: f.rotulo, $chave: f.chave, data: [], borderColor: f.cor, backgroundColor: f.cor + 'b3',
      borderWidth: 1, pointRadius: 0, pointHoverRadius: 3, tension: .2, stack: 'ger', fill: i === 0 ? 'origin' : '-1' })),
    { label: 'Carga Norte', $chave: 'carga', data: [], borderColor: carga, backgroundColor: carga, borderWidth: 2.2, borderDash: [5, 4],
      pointRadius: 0, pointHoverRadius: 3, tension: .2, stack: 'carga', fill: false, order: -1 },
  ];
  g.options.plugins.tooltip.callbacks.footer = i => {
    const tot = i.filter(x => x.dataset.stack === 'ger').reduce((a, x) => a + x.parsed.y, 0);
    const c = i.find(x => x.dataset.$chave === 'carga');
    return [`Geração total: ${fmt(tot)}`, ...(c ? [`Geração − carga: ${fmtS(tot - c.parsed.y)}`] : [])];
  };
  g.options.plugins.legend.labels.filter = (it, data) => data.datasets[it.datasetIndex].data.length > 0;   // esconde fonte sem dado (nuclear)
  graficos.GER = g;
  aplicarEmpilhado('GER');
  return g;
}

// Alterna um gráfico entre fontes empilhadas (áreas) e fontes como linhas separadas.
// As linhas de carga/MMGD ficam em pilhas próprias, então não mudam.
function aplicarEmpilhado(k) {
  const emp = empilhado[k];
  const b = document.querySelector(`.area[data-area="${k}"] .ab-empilhar`);
  if (b) {
    b.setAttribute('aria-pressed', String(emp));
    b.textContent = emp ? 'Empilhado' : 'Linhas separadas';
    b.title = emp ? 'Mostrar cada fonte como linha separada' : 'Empilhar as fontes';
  }
  const g = graficos[k]; if (!g?.options?.scales?.y) return;
  g.options.scales.y.stacked = emp;
  g.options.scales.y.min = 0;   // geração e carga nunca são negativas (sem isso a folga do eixo desce abaixo de zero)
  g.data.datasets.forEach((d, i) => { if (d.stack === 'ger') { d.fill = emp ? (i === 0 ? 'origin' : '-1') : false; d.borderWidth = emp ? 1 : 2; } });
  limparMedicao();
  g.update('none');
}

function desenharGer(d) {
  const g = graficoGer();
  const ini = new Date(hoje() + 'T00:00:00-03:00').getTime();
  const serie = k => (k === 'carga' ? d.carga : d.fontes?.[k]) || [];
  g.data.datasets.forEach(ds => { ds.data = serie(ds.$chave).map(([x, y]) => ({ x, y })); ds.hidden = ds.$chave !== 'carga' && !ds.data.length; });
  const x = g.options.scales.x;
  if (g.options.plugins?.zoom) g.options.plugins.zoom.limits.x = { min: ini, max: ini + 864e5, minRange: ZOOM_MIN };
  if (!(g.isZoomedOrPanned && g.isZoomedOrPanned())) { x.min = ini; x.max = ini + 864e5; }
  g.update('none');

  // cartões: último minuto com todas as fontes presentes
  const ult = k => serie(k).at(-1);
  const presentes = FONTES.filter(f => serie(f.chave).length);
  const total = presentes.reduce((a, f) => a + ult(f.chave)[1], 0);
  const carga = ult('carga')?.[1];
  const box = $('gerCards'); box.textContent = '';
  const card = (rotulo, valor, sub, cor, dest) => {
    const m = document.createElement('div'); m.className = 'm' + (dest ? ' m-dest' : '');
    const k = document.createElement('span'); k.className = 'k';
    if (cor) { const sw = document.createElement('i'); sw.className = 'sw'; sw.style.background = cor; k.append(sw); }
    k.append(rotulo);
    const b = document.createElement('b'); b.textContent = valor;
    m.append(k, b);
    if (sub) { const s = document.createElement('small'); s.textContent = sub; m.append(s); }
    box.append(m);
  };
  for (const f of presentes) { const v = ult(f.chave)[1]; card(f.rotulo, fmt(v), total ? `${(v / total * 100).toFixed(1).replace('.', ',')}% da geração` : '', f.cor); }
  card('Geração total', fmt(total), `${presentes.length} fontes`);
  card('Carga Norte', fmt(carga), '');
  card('Geração − carga', carga != null ? fmtS(total - carga) : '–', carga != null ? (total >= carga ? 'Norte exporta' : 'Norte importa') : '', null, true);
  const t = presentes.length ? ult(presentes[0].chave)[0] : null;
  $('gerRef').textContent = t ? `Referência: ${hora(t)} de hoje.` + (serie('Nuclear').length ? '' : ' O Norte não tem geração nuclear.') : 'Sem dados de geração ainda hoje.';
}

// ---------- Programação Diária: geração programada por usina (AM, AP, RR) ----------
const TIPO_PRG = [...FONTES, { chave: 'Outra', rotulo: 'Outra', cor: '#7a8a8c' }];
const ESTADOS_PRG = ['AM', 'AP', 'RR'];
function graficoPrg() {
  if (graficos.PRG) return graficos.PRG;
  const g = criarGrafico($('prgGraf'), 'PRG');
  if (!window.Chart) return (graficos.PRG = g);
  g.data.datasets = [
    ...TIPO_PRG.map((f, i) => ({ label: f.rotulo, $chave: f.chave, data: [], borderColor: f.cor, backgroundColor: f.cor + 'b3',
      borderWidth: 1, pointRadius: 0, pointHoverRadius: 3, tension: .2, stack: 'ger', fill: i === 0 ? 'origin' : '-1' })),
    { label: 'Geração programada MMGD', $chave: 'mmgd', data: [], borderColor: COR_MMGD, backgroundColor: COR_MMGD, borderWidth: 2, borderDash: [4, 4],
      pointRadius: 0, pointHoverRadius: 3, tension: .25, stack: 'mmgd', fill: false, order: -1 },
  ];
  g.options.plugins.tooltip.callbacks.title = i => i.length ? `${hora(i[0].parsed.x - 1800e3)}–${hora(i[0].parsed.x)}` : '';
  g.options.plugins.tooltip.callbacks.footer = i => `Geração programada total: ${fmt(i.filter(x => x.dataset.stack === 'ger').reduce((a, x) => a + x.parsed.y, 0))}`;
  g.options.plugins.legend.labels.filter = (it, data) => data.datasets[it.datasetIndex].data.some(p => p.y);
  graficos.PRG = g;
  aplicarEmpilhado('PRG');
  return g;
}

function desenharPrg(d) {
  const g = graficoPrg();
  const ests = prgEst === 'TODOS' ? ESTADOS_PRG : [prgEst];
  const ini = new Date(d.dia + 'T00:00:00-03:00').getTime();
  const fim = p => ini + (p + 1) * 1800e3;   // fim da meia hora (índice 0..47)
  const usinas = (d.usinas || []).filter(u => ests.includes(u.estado));
  const porTipo = {};
  for (const u of usinas) { const k = TIPO_PRG.some(f => f.chave === u.tipo) ? u.tipo : 'Outra'; porTipo[k] ||= Array(48).fill(0); u.v.forEach((v, i) => porTipo[k][i] += v); }
  const mmgd = Array(48).fill(0); let temMmgd = false;
  for (const e of ests) if (d.mmgd?.[e]) { temMmgd = true; d.mmgd[e].forEach((v, i) => mmgd[i] += v); }
  const total = Array.from({ length: 48 }, (_, i) => Object.values(porTipo).reduce((a, s) => a + s[i], 0));
  g.data.datasets.forEach(ds => {
    const sr = ds.$chave === 'mmgd' ? (temMmgd ? mmgd : null) : porTipo[ds.$chave];
    ds.data = sr ? sr.map((y, i) => ({ x: fim(i), y: Math.round(y * 10) / 10 })) : [];
    ds.hidden = false;
  });
  const x = g.options.scales.x;
  if (g.options.plugins?.zoom) g.options.plugins.zoom.limits.x = { min: ini, max: ini + 864e5, minRange: ZOOM_MIN };
  const novoDia = g.$ini !== undefined && g.$ini !== ini; g.$ini = ini;
  if (novoDia && g.resetZoom) g.resetZoom('none');
  if (novoDia || !(g.isZoomedOrPanned && g.isZoomedOrPanned())) { const xx = g.options.scales.x; xx.min = ini; xx.max = ini + 864e5; }
  g.update('none');

  // meia hora de referência: a atual, se for hoje; senão, a de maior geração
  const agora = Date.now(), ehHoje = d.dia === hoje();
  const ref = ehHoje ? Math.min(47, Math.max(0, Math.floor((agora - ini) / 1800e3))) : total.indexOf(Math.max(...total));
  const faixa = `${hora(fim(ref) - 1800e3)}–${hora(fim(ref))}`;
  const box = $('prgCards'); box.textContent = '';
  const card = (rotulo, valor, sub, cor, dest) => {
    const m = document.createElement('div'); m.className = 'm' + (dest ? ' m-dest' : '');
    const k = document.createElement('span'); k.className = 'k';
    if (cor) { const sw = document.createElement('i'); sw.className = 'sw'; sw.style.background = cor; k.append(sw); }
    k.append(rotulo);
    const b = document.createElement('b'); b.textContent = valor;
    m.append(k, b);
    if (sub) { const s2 = document.createElement('small'); s2.textContent = sub; m.append(s2); }
    box.append(m);
  };
  const tipos = TIPO_PRG.filter(f => porTipo[f.chave]?.some(v => v));
  for (const f of tipos) { const v = porTipo[f.chave][ref]; card(f.rotulo, fmt(v), total[ref] ? `${(v / total[ref] * 100).toFixed(1).replace('.', ',')}% da geração` : '', f.cor); }
  if (usinas.length) card('Geração programada', fmt(total[ref]), `${usinas.filter(u => u.v[ref]).length} usinas gerando`, null, true);
  if (temMmgd) card('Geração programada MMGD', fmt(mmgd[ref]), 'geração distribuída', COR_MMGD);
  const ests_txt = ests.join(' + ');
  $('prgCod').textContent = `${ests_txt} · por meia hora`;
  $('prgRef').textContent = d.vazio ? d.vazio
    : `${d.simulada ? 'Dados simulados. ' : ''}Cartões: meia hora ${faixa} de ${d.dia.split('-').reverse().join('/')} (${ehHoje ? 'agora' : 'maior geração do dia'}).` + (d.publicado ? ` Publicada pelo ONS em ${new Date(d.publicado).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' })}.` : '');

  const tb = $('tabUsinas').tBodies[0]; tb.textContent = '';
  const linhas = usinas.map(u => ({ u, e: u.v.reduce((a, v) => a + v, 0) / 2, mx: Math.max(...u.v) })).sort((a, b) => b.e - a.e);
  const mwh = n => n.toLocaleString('pt-BR', { maximumFractionDigits: 0 }) + ' MWh';
  for (const { u, e, mx } of linhas) {
    const tr = document.createElement('tr');
    const f = TIPO_PRG.find(t => t.chave === u.tipo) || TIPO_PRG.at(-1);
    celula(tr, u.nome); celula(tr, u.estado);
    const sw = document.createElement('span'); const i = document.createElement('i'); i.className = 'sw'; i.style.background = f.cor; sw.append(i, f.rotulo); celula(tr, sw);
    celula(tr, u.modalidade || '–'); celula(tr, fmt(u.v[ref]), 'num'); celula(tr, fmt(mx), 'num'); celula(tr, mwh(e), 'num');
    tb.append(tr);
  }
  if (!linhas.length) { const tr = document.createElement('tr'); celula(tr, d.vazio || 'Nenhuma usina programada.', 'vazio').colSpan = 7; tb.append(tr); }
}

// ---------- Validação elétrica (PDO-VAL): % de uso das inequações por meia hora ----------
// Os dados vêm da rotina do PC (lê os PDFs do SINtegre) ou da carga manual de CSV; /api/inequacoes devolve
// linhas {dia, inequacao, hora (início da meia hora), valor, lim_inf, lim_sup, perc}.
const CORES_INQ = ['#2b7bbd', '#e25839', '#8a7fbf', '#12a39a', '#f2a900', '#6f9a00', '#c0508a', '#7a8a8c'];
const COR_LIMITE = '#5aa02c';
let ultimaInq = null;
let inqSel = new Set((lido('inq-sel') || 'XGJP,JPOR').split(',').filter(Boolean));
const instInq = l => Date.parse(`${l.dia}T${l.hora}:00-03:00`);
const pct = n => n == null || !isFinite(n) ? '–' : n.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + '%';

function graficoInq() {
  if (graficos.INQ) return graficos.INQ;
  const g = criarGrafico($('inqGraf'), 'INQ');
  if (!window.Chart) return (graficos.INQ = g);
  g.data.datasets = [];
  const y = g.options.scales.y;
  y.grace = '4%'; y.min = undefined; y.suggestedMin = 50; y.suggestedMax = 105;
  y.ticks.callback = v => v.toLocaleString('pt-BR') + '%';
  y.title.text = '% de uso';
  g.options.plugins.tooltip.callbacks.label = i => ` ${i.dataset.label}: ${pct(i.parsed.y)}`;
  g.options.plugins.tooltip.callbacks.footer = () => '';
  g.options.plugins.legend.labels.filter = () => true;
  return (graficos.INQ = g);
}

function chipsInq(lista) {
  const box = $('inqSel'); box.textContent = '';
  if (!lista.length) return;
  // se nenhuma das escolhidas existe nos dados, mostra as duas primeiras
  if (![...inqSel].some(q => lista.includes(q))) inqSel = new Set(lista.slice(0, 2));
  lista.forEach((q, i) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'chip'; b.dataset.inq = q;
    b.setAttribute('aria-pressed', String(inqSel.has(q)));
    const sw = document.createElement('i'); sw.className = 'chip-sw'; sw.style.setProperty('--c', CORES_INQ[i % CORES_INQ.length]);
    b.append(sw, q);
    b.onclick = () => { if (inqSel.has(q)) inqSel.delete(q); else inqSel.add(q); lembrar('inq-sel', [...inqSel].join(',')); limparMedicao(); desenharInq(ultimaInq); };
    box.append(b);
  });
}

function textoBusca(b) {
  const st = b?.status || '';
  if (st === 'não publicado') return 'O ONS ainda não publicou o PDF da Validação Elétrica deste dia no SINtegre. O painel tenta de novo a cada 5 min enquanto a aba estiver aberta.';
  if (st === 'buscando') return 'Buscando o PDF no SINtegre agora; atualize em instantes.';
  if (st === 'tabela não encontrada') return 'O PDF foi baixado, mas a leitura não achou as tabelas de XGJP/JPOR. O texto das páginas ficou guardado para ajustar a leitura.';
  if (st.startsWith('erro')) return 'A busca no SINtegre falhou: ' + (b.erro || st.replace(/^erro: /, ''));
  return 'O painel busca o PDF da Validação Elétrica no SINtegre (ontem, hoje e amanhã) ao abrir a aba e todo dia por volta das 20h30.';
}

function desenharInq(d) {
  if (!d) return;
  const g = graficoInq();
  const lista = d.inequacoes || [];
  chipsInq(lista);
  const sel = lista.filter(q => inqSel.has(q));
  const por = {};
  for (const l of d.linhas || []) if (inqSel.has(l.inequacao)) (por[l.inequacao] ||= []).push(l);
  const ini = new Date(`${d.inicio || d.dia}T00:00:00-03:00`).getTime(), fimX = new Date(`${d.dia}T00:00:00-03:00`).getTime() + 864e5;
  if (window.Chart && g.data) {
    g.data.datasets = [
      ...sel.map(q => { const c = CORES_INQ[lista.indexOf(q) % CORES_INQ.length]; return { label: q, data: (por[q] || []).map(l => ({ x: instInq(l), y: l.perc })), borderColor: c, backgroundColor: c, borderWidth: 2, pointRadius: 0, pointHoverRadius: 4, tension: .2 }; }),
      { label: 'Limite', data: [{ x: ini, y: 100 }, { x: fimX, y: 100 }], borderColor: COR_LIMITE, backgroundColor: COR_LIMITE, borderWidth: 2, pointRadius: 0, pointHoverRadius: 0, tension: 0 },
    ];
    const novo = g.$ini !== undefined && (g.$ini !== ini || g.$fim !== fimX);
    g.$ini = ini; g.$fim = fimX; g.$dias = d.dias || 1;
    if (g.options.plugins?.zoom) g.options.plugins.zoom.limits.x = { min: ini, max: fimX, minRange: ZOOM_MIN };
    if (novo && g.resetZoom) g.resetZoom('none');
    if (novo || !(g.isZoomedOrPanned && g.isZoomedOrPanned())) { const x = g.options.scales.x; x.min = ini; x.max = fimX; }
    g.update('none');
  }
  const dm = x => x.split('-').reverse().join('/');
  $('inqCod').textContent = (d.dias > 1 ? `${dm(d.inicio)} a ${dm(d.dia)}` : dm(d.dia)) + ' · por meia hora';

  // cartões: por inequação escolhida, pico, média e meias horas no limite (≥ 100%)
  const box = $('inqCards'); box.textContent = '';
  for (const q of sel) {
    const ls = por[q] || []; if (!ls.length) continue;
    const pico = ls.reduce((a, l) => l.perc > a.perc ? l : a);
    const media = ls.reduce((a, l) => a + l.perc, 0) / ls.length, noLim = ls.filter(l => l.perc >= 100).length;
    const m = document.createElement('div'); m.className = 'm' + (pico.perc >= 100 ? ' m-dest' : '');
    const k = document.createElement('span'); k.className = 'k';
    const sw = document.createElement('i'); sw.className = 'sw'; sw.style.background = CORES_INQ[lista.indexOf(q) % CORES_INQ.length]; k.append(sw, `${q}: pico`);
    const b = document.createElement('b'); b.textContent = pct(pico.perc);
    const sm = document.createElement('small'); sm.textContent = `${d.dias > 1 ? dm(pico.dia).slice(0, 5) + ' ' : ''}${pico.hora} · média ${pct(media)} · ${noLim} meia(s) hora(s) ≥ 100%`;
    m.append(k, b, sm); box.append(m);
  }
  const semDados = !(d.linhas || []).length;
  $('inqRef').textContent = semDados
    ? `Ainda não há inequações ${d.dias > 1 ? 'neste período' : 'para ' + dm(d.dia)}. ` + textoBusca(d.busca)
    : `${d.modo !== 'real' ? 'Dados simulados. ' : ''}Horário no início da meia hora. % de uso = valor ÷ limite.` + (d.ultimo_dia ? ` Último dia com dados: ${dm(d.ultimo_dia)}.` : '');

  // tabela: um dia = cada meia hora; vários dias = pico de cada dia
  const th = $('tabInq').tHead, tb = $('tabInq').tBodies[0]; th.textContent = ''; tb.textContent = '';
  const trh = document.createElement('tr');
  const cab = (t, cls) => { const c = document.createElement('th'); c.textContent = t; if (cls) c.className = cls; trh.append(c); };
  const umDia = !(d.dias > 1);
  cab(umDia ? 'Hora' : 'Dia');
  for (const q of sel) { cab(`${q} percentual limite superior (%)`, 'num'); if (umDia) { cab(`${q} resultado (MW)`, 'num'); cab(`${q} valor limite superior (MW)`, 'num'); } }
  th.append(trh);
  const num1 = n => n == null ? '–' : n.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const tdPct = (tr, v) => { const td = celula(tr, pct(v), 'num'); if (v >= 100) td.classList.add('acima'); };
  if (umDia) {
    const idx = {}; for (const q of sel) for (const l of por[q] || []) idx[q + l.hora] = l;
    const horas = [...new Set(sel.flatMap(q => (por[q] || []).map(l => l.hora)))].sort();
    for (const h of horas) {
      const tr = document.createElement('tr'); celula(tr, h);
      for (const q of sel) { const l = idx[q + h]; tdPct(tr, l?.perc); celula(tr, num1(l?.valor), 'num'); celula(tr, num1(l?.lim_sup), 'num'); }
      tb.append(tr);
    }
    $('inqTabTit').textContent = 'Valores por meia hora'; $('inqTabNota').textContent = 'Resultado da inequação na programação e valor limite superior. Em vermelho, meias horas com percentual do limite superior de 100% ou mais.';
  } else {
    const dias = [...new Set(sel.flatMap(q => (por[q] || []).map(l => l.dia)))].sort().reverse();
    for (const dd of dias) {
      const tr = document.createElement('tr'); celula(tr, dm(dd));
      for (const q of sel) { const ls = (por[q] || []).filter(l => l.dia === dd); tdPct(tr, ls.length ? Math.max(...ls.map(l => l.perc)) : null); }
      tb.append(tr);
    }
    $('inqTabTit').textContent = 'Pico de cada dia'; $('inqTabNota').textContent = 'Maior percentual limite superior do dia. Para ver cada meia hora, volte o período para 1 dia.';
  }
  if (!tb.childElementCount) { const tr = document.createElement('tr'); celula(tr, 'Sem dados.', 'vazio').colSpan = Math.max(1, trh.childElementCount); tb.append(tr); }
}

// carga manual de CSV (só administrador): lê no navegador e envia em partes de até 5000 linhas
function lerCsvInq(txt) {
  const ls = txt.replace(/^\uFEFF/, '').split(/\r?\n/).filter(l => l.trim());
  if (ls.length < 2) throw new Error('O arquivo não tem linhas de dados.');
  const sep = ls[0].includes(';') ? ';' : ',';
  const norm = t => t.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/["']/g, '');
  const APELIDOS = { dia: ['dia', 'data', 'data_documento'], inequacao: ['inequacao', 'id_inequacao'], hora: ['hora', 'horario', 'data_hora'], valor: ['valor', 'valor_verificado'],
    lim_inf: ['lim_inf', 'limite_inferior', 'valor_limite_inferior'], lim_sup: ['lim_sup', 'limite_superior', 'valor_limite_superior'], perc: ['perc', 'percentual', 'percentual_uso', 'percentual_limite_superior'] };
  const cab = ls[0].split(sep).map(norm), col = {};
  for (const [k, ap] of Object.entries(APELIDOS)) { const i = cab.findIndex(c => ap.includes(c)); if (i >= 0) col[k] = i; }
  for (const k of ['dia', 'inequacao', 'hora']) if (col[k] == null) throw new Error(`Falta a coluna "${k}" no cabeçalho.`);
  return ls.slice(1).map(l => {
    const f = l.split(sep).map(x => x.trim().replace(/^"|"$/g, ''));
    const o = {}; for (const [k, i] of Object.entries(col)) o[k] = f[i] ?? '';
    const br = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(o.dia); if (br) o.dia = `${br[3]}-${br[2]}-${br[1]}`;
    o.dia = o.dia.slice(0, 10);
    const h = /(\d{1,2}):(\d{2})/.exec(o.hora); if (h) o.hora = `${h[1].padStart(2, '0')}:${h[2]}`;
    return o;
  });
}
async function enviarCsvInq() {
  const f = $('inqArquivo').files[0], msg = $('inqCargaMsg');
  if (!f) { msg.textContent = 'Escolha um arquivo .csv.'; return; }
  let linhas;
  try { linhas = lerCsvInq(await f.text()); } catch (e) { msg.textContent = e.message; return; }
  $('inqEnviar').disabled = true;
  try {
    let n = 0;
    for (let i = 0; i < linhas.length; i += 5000) {
      msg.textContent = `Enviando ${Math.min(i + 5000, linhas.length).toLocaleString('pt-BR')} de ${linhas.length.toLocaleString('pt-BR')} linhas…`;
      const r = await fetch('/api/inequacoes', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ linhas: linhas.slice(i, i + 5000) }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error((d.erro || `HTTP ${r.status}`) + (d.detalhes ? ' ' + d.detalhes.slice(0, 5).join('; ') : '') + (n ? ` (${n} linhas já gravadas antes desta parte)` : ''));
      n += d.gravadas;
    }
    msg.textContent = `${n.toLocaleString('pt-BR')} linhas gravadas.`;
    $('inqArquivo').value = '';
    atualizar();
  } catch (e) { msg.textContent = e.message; }
  finally { $('inqEnviar').disabled = false; }
}

// busca manual no SINtegre do dia mostrado (só administrador)
async function buscarSintegre() {
  const msg = $('inqBuscarMsg'), b = $('inqBuscar'), dia = $('dia').value || hoje();
  b.disabled = true; msg.textContent = `Buscando o PDO-VAL de ${dia.split('-').reverse().join('/')} no SINtegre…`;
  try {
    const r = await fetch(`/api/cron/pdoval?dia=${dia}&forcar=1`, { credentials: 'same-origin' });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.erro || `HTTP ${r.status}`);
    const x = (d.resultado || [])[0] || {};
    msg.textContent = x.status === 'ok' ? `PDF lido: ${Object.entries(x.meias_horas || {}).map(([q, n]) => `${q} ${n} meias horas`).join(', ')}.`
      : x.status === 'não publicado' ? 'O ONS ainda não publicou o PDF deste dia.'
      : x.status === 'tabela não encontrada' ? 'Baixei o PDF, mas não achei as tabelas de XGJP/JPOR. O texto das páginas ficou guardado para ajustar a leitura.'
      : `Não deu certo: ${x.erro || x.status || 'sem resposta'}`;
    if (x.status === 'ok') atualizar();
  } catch (e) { msg.textContent = e.message; }
  finally { b.disabled = false; }
}

// ---------- Cruzamento: geração do Norte × carga de AM + AP + RR ----------
// Hoje tudo vem minuto a minuto (geração e carga do Norte, carga de AM, AP e RR em tempo real),
// então os pontos são casados pelo mesmo minuto, sem médias nem deslocamento de intervalo.
// (Na demonstração a carga dos estados é simulada por meia hora: casa só nesses minutos.)
const MIN = 60e3;
const porMinuto = lista => new Map((lista || []).map(([x, y]) => [Math.floor(x / MIN) * MIN, y]));

function graficoCruz() {
  if (graficos.CZG) return [graficos.CZG, graficos.CZP];
  const g = criarGrafico($('czGraf'), 'CZG'), p = criarGrafico($('czPct'), 'CZP');
  if (!window.Chart) return [(graficos.CZG = g), (graficos.CZP = p)];
  const tinta = css('--curva-medida'), roxo = '#8a7fbf';
  const linha = (label, $chave, cor, extra = {}) => ({ label, $chave, data: [], borderColor: cor, backgroundColor: cor, borderWidth: 2.4,
    pointRadius: 0, pointHoverRadius: 4, tension: .25, fill: false, ...extra });
  g.data.datasets = [
    ...FONTES.map((f, i) => ({ label: f.rotulo + ' (Norte)', $chave: f.chave, data: [], borderColor: f.cor, backgroundColor: f.cor + '8c',
      borderWidth: 1, pointRadius: 0, pointHoverRadius: 3, tension: .25, stack: 'ger', fill: i === 0 ? 'origin' : '-1' })),
    linha('Carga Norte', 'cargaN', tinta, { borderDash: [5, 4], stack: 'c1', order: -1 }),
    linha('Carga AM + AP + RR', 'carga3', roxo, { borderWidth: 3, stack: 'c2', order: -2 }),
  ];
  g.options.plugins.legend.labels.filter = (it, data) => data.datasets[it.datasetIndex].data.length > 0;
  g.options.plugins.tooltip.callbacks.footer = i => {
    const tot = i.filter(x => x.dataset.stack === 'ger').reduce((a, x) => a + x.parsed.y, 0);
    const n = i.find(x => x.dataset.$chave === 'cargaN'), t = i.find(x => x.dataset.$chave === 'carga3');
    const ter = i.find(x => x.dataset.$chave === 'Termica');
    return [`Geração Norte: ${fmt(tot)}`,
      ...(n ? [`Saldo Norte (geração − carga): ${fmtS(tot - n.parsed.y)}`] : []),
      ...(n && t ? [`AM + AP + RR na carga Norte: ${pct1(t.parsed.y / n.parsed.y * 100)}`] : []),
      ...(ter && t ? [`Cobertura térmica: ${pct1(ter.parsed.y / t.parsed.y * 100)}`] : [])];
  };
  p.data.datasets = [
    linha('AM + AP + RR na carga Norte', 'part', roxo),
    linha('Cobertura térmica', 'cob', '#e25839'),
  ];
  p.options.scales.y.title.text = '%';
  p.options.scales.y.grace = '10%';
  p.options.scales.y.ticks.callback = v => v.toLocaleString('pt-BR') + '%';
  p.options.plugins.tooltip.callbacks.label = i => ` ${i.dataset.label}: ${pct1(i.parsed.y)}`;
  for (const c of [g, p]) c.options.plugins.zoom.limits.x.minRange = ZOOM_MIN;
  graficos.CZG = g; graficos.CZP = p;
  aplicarEmpilhado('CZG');
  return [g, p];
}

function desenharCruz(ger, car) {
  const [g, p] = graficoCruz();
  const ini = new Date(hoje() + 'T00:00:00-03:00').getTime();
  const fontes = Object.fromEntries(FONTES.map(f => [f.chave, porMinuto(ger.fontes?.[f.chave])]));
  const cargaN = porMinuto(ger.carga);
  // carga global (val_cargaglobal), a mesma base da carga do Norte; sem ela, a medida
  const carga3 = porMinuto((car.serie || []).filter(x => (x.com_mmgd ?? x.medida) != null).map(x => [Date.parse(x.instante), x.com_mmgd ?? x.medida]));
  // minutos em que há geração, carga Norte e carga dos três estados
  const presentes = FONTES.filter(f => fontes[f.chave].size);
  const ts = [...cargaN.keys()].filter(t => carga3.has(t) && presentes.every(f => fontes[f.chave].has(t))).sort((a, b) => a - b);
  const pt = (m, t) => ({ x: t, y: Math.round(m.get(t) * 10) / 10 });
  const total = t => presentes.reduce((a, f) => a + fontes[f.chave].get(t), 0);
  for (const ds of g.data.datasets) {
    const m = ds.$chave === 'cargaN' ? cargaN : ds.$chave === 'carga3' ? carga3 : fontes[ds.$chave];
    ds.data = m.size ? ts.map(t => pt(m, t)) : [];
    ds.hidden = !ds.data.length && ds.stack === 'ger';
  }
  const ter = fontes.Termica;
  p.data.datasets[0].data = ts.map(t => ({ x: t, y: carga3.get(t) / cargaN.get(t) * 100 }));
  p.data.datasets[1].data = ter.size ? ts.map(t => ({ x: t, y: ter.get(t) / carga3.get(t) * 100 })) : [];
  for (const c of [g, p]) {
    if (c.options.plugins?.zoom) c.options.plugins.zoom.limits.x = { min: ini, max: ini + 864e5, minRange: ZOOM_MIN };
    if (!(c.isZoomedOrPanned && c.isZoomedOrPanned())) { c.options.scales.x.min = ini; c.options.scales.x.max = ini + 864e5; }
    c.update('none');
  }

  // cartões: último minuto com os dois lados, e o minuto de maior carga dos três estados
  const box = $('czCards'); box.textContent = '';
  const card = (rotulo, valor, sub, cor, dest) => {
    const m = document.createElement('div'); m.className = 'm' + (dest ? ' m-dest' : '');
    const k = document.createElement('span'); k.className = 'k';
    if (cor) { const sw = document.createElement('i'); sw.className = 'sw'; sw.style.background = cor; k.append(sw); }
    k.append(rotulo);
    const b = document.createElement('b'); b.textContent = valor;
    m.append(k, b);
    if (sub) { const s = document.createElement('small'); s.textContent = sub; m.append(s); }
    box.append(m);
  };
  const t = ts.at(-1);
  if (t == null) {
    for (const r of ['Carga AM + AP + RR', 'Participação no Norte', 'Cobertura térmica', 'Saldo Norte', 'Saldo no pico']) card(r, '–', '');
    $('czRef').textContent = 'Ainda não há minuto de hoje com geração e carga dos três estados.';
    return 0;
  }
  const c3 = carga3.get(t), cn = cargaN.get(t), gt = total(t), tt = ter.get(t);
  const pico = ts.reduce((a, b) => carga3.get(b) > carga3.get(a) ? b : a, ts[0]);
  const saldoPico = total(pico) - cargaN.get(pico);
  card('Carga AM + AP + RR', fmt(c3), 'carga global', '#8a7fbf');
  card('Participação no Norte', pct1(c3 / cn * 100), `resto do Norte: ${fmt(cn - c3)}`);
  card('Cobertura térmica', tt != null ? pct1(tt / c3 * 100) : '–', tt != null ? `térmica Norte: ${fmt(tt)}` : 'sem térmica', '#e25839');
  card('Saldo Norte', fmtS(gt - cn), gt >= cn ? 'Norte exporta' : 'Norte importa');
  card(`Saldo no pico (${hora(pico)})`, fmtS(saldoPico), `pico de AM + AP + RR: ${fmt(carga3.get(pico))}`, null, true);
  $('czRef').textContent = `Referência: ${hora(t)} de hoje. Geração e carga casadas minuto a minuto (dados em tempo real do ONS).`;
  return ts.length;
}

// ---------- Administração de acessos ----------
const quando = t => t ? new Date(t).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'America/Manaus' }) : '–';
const EVENTOS = { entrada: 'Entrou', saida: 'Saiu', codigo_enviado: 'Código enviado', codigo_errado: 'Código errado', negado: 'Acesso negado',
  admin_liberar: 'Liberou', admin_bloquear: 'Bloqueou', admin_desbloquear: 'Desbloqueou', admin_retirar: 'Retirou liberação' };
function celula(tr, txt, cls) { const td = document.createElement('td'); if (cls) td.className = cls; if (txt instanceof Node) td.append(txt); else td.textContent = txt ?? '–'; tr.append(td); return td; }
function desenharAdm(d) {
  $('admRegra').textContent = `Entra quem tem e-mail ${d.dominios.map(x => '@' + x).join(', ')} confirmado por código, ou quem você liberar. Administração: ${d.admins.join(', ')}.`;
  const regra = Object.fromEntries(d.regras.map(r => [r.email, r.regra]));
  const pessoas = new Map(d.usuarios.map(u => [u.email, u]));
  for (const r of d.regras) if (!pessoas.has(r.email)) pessoas.set(r.email, { email: r.email });   // liberados/bloqueados que ainda não entraram
  const tb = $('tabUsuarios').tBodies[0]; tb.textContent = '';
  for (const u of pessoas.values()) {
    const tr = document.createElement('tr');
    const adm = d.admins.includes(u.email), sit = adm ? 'admin' : regra[u.email] || (u.acessos ? 'dominio' : '');
    celula(tr, u.email);
    celula(tr, Object.assign(document.createElement('span'), { className: 'sit ' + sit, textContent: { admin: 'Administrador', bloqueado: 'Bloqueado', liberado: 'Liberado', dominio: 'Ativo (domínio)' }[sit] || 'Sem acesso ainda' }));
    celula(tr, String(u.acessos || 0), 'num');
    celula(tr, quando(u.ultimo)); celula(tr, quando(u.criado));
    const td = celula(tr, '');
    if (!adm) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'ab';
      const acao = regra[u.email] === 'bloqueado' ? 'desbloquear' : 'bloquear';
      b.textContent = acao === 'bloquear' ? 'Bloquear' : 'Desbloquear';
      b.onclick = () => acaoAdm(acao, u.email);
      td.append(b);
      if (regra[u.email] === 'liberado') { const r = document.createElement('button'); r.type = 'button'; r.className = 'ab'; r.textContent = 'Retirar liberação'; r.onclick = () => acaoAdm('retirar', u.email); td.append(' ', r); }
    }
    tb.append(tr);
  }
  if (!pessoas.size) { const tr = document.createElement('tr'); celula(tr, 'Ninguém entrou ainda.', 'vazio').colSpan = 6; tb.append(tr); }
  const tl = $('tabLog').tBodies[0]; tl.textContent = '';
  for (const e of d.log) {
    const tr = document.createElement('tr');
    celula(tr, quando(e.t)); celula(tr, e.email); celula(tr, EVENTOS[e.tipo] || e.tipo); celula(tr, e.detalhe || ''); celula(tr, e.ip || '');
    tl.append(tr);
  }
  if (!d.log.length) { const tr = document.createElement('tr'); celula(tr, 'Sem registros ainda.', 'vazio').colSpan = 5; tl.append(tr); }
}
async function acaoAdm(acao, email) {
  email = String(email || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { erroEm('erroAdm', 'Informe um e-mail válido.'); return; }
  erroEm('erroAdm');
  try { desenharAdm(await postJson('/api/admin', { acao, email })); if ($('admEmail').value.trim().toLowerCase() === email) $('admEmail').value = ''; }
  catch (e) { erroEm('erroAdm', e.message); }
}

// Período da aba Carga: N dias terminando no dia escolhido (1 = só o dia, como sempre foi)
const periodo = () => Math.min(30, Math.max(1, +$('periodo').value || 1));
function textoPeriodo() {
  const n = periodo(), fim = $('dia').value || hoje(), ini = somaDias(fim, 1 - n);
  const dm = d => d.slice(8, 10) + '/' + d.slice(5, 7);
  $('periodoTxt').textContent = n === 1 ? '1 dia' : `${n} dias (${dm(ini)} a ${dm(fim)})`;
}
const limiteDia = () => aba === 'prog' || aba === 'inq' ? somaDias(hoje(), 1) : hoje();   // a programação de amanhã já existe
function mudarDia(k) {
  const d = somaDias($('dia').value || hoje(), k);
  if (d > limiteDia()) return;
  $('dia').value = d; atualizar();
}

// ---------- Painéis (um por área, ou um só com a soma) ----------
function montarPaineis() {
  for (const k of Object.keys(graficos)) { if (SOLOS.includes(k)) continue; graficos[k].destroy(); delete graficos[k]; }
  limparMedicao();
  const box = $('paineis');
  box.textContent = '';
  const codigos = visao === 'soma' ? ['SOMA', 'DUPLA'] : visao === 'areas' ? ['AM', 'AP', 'RR'] : [visao];
  box.classList.toggle('um', codigos.length < 3);
  for (const cod of codigos) {
    const a = AREAS[cod];
    const el = $('tplPainel').content.firstElementChild.cloneNode(true);
    el.dataset.area = cod;
    el.style.setProperty('--cor-area', a.cor);
    el.querySelector('.area-nome').textContent = a.nome;
    el.querySelector('.area-cod').textContent = a.cod || cod;
    el.querySelector('canvas').setAttribute('aria-label', `Gráfico da carga de ${a.nome} ao longo do dia, em MW`);
    const foco = el.querySelector('.ab-foco');
    if (cod === 'SOMA' || cod === 'DUPLA') foco.hidden = true;
    if (cod === 'DUPLA') el.querySelector('.area-top > div').append(seletorPar(el));
    else if (visao === cod) { foco.querySelector('span').textContent = 'Ver os três'; foco.onclick = () => mudarVisao('areas'); }
    else { foco.onclick = () => mudarVisao(cod); }
    el.querySelector('.ab-rec').onclick = () => { recolherPainel(el, !el.classList.contains('recolhido')); atualizarRecTodos(); };
    recolherPainel(el, lido('rec-' + cod) === '1');
    el.querySelectorAll('.zb').forEach(b => b.onclick = () => {
      const g = graficos[cod]; if (!g?.zoom) return;
      if (b.dataset.z === 'reset') { g.resetZoom(); sincronizar(g); }
      else { g.zoom(b.dataset.z === 'in' ? 1.5 : 1 / 1.5); sincronizar(g); }
    });
    box.append(el);
    graficos[cod] = criarGrafico(el.querySelector('canvas'), cod);
  }
  montarLinhas(); aplicarLinhas();
  atualizarRecTodos();
}

// seletor da combinação de duas áreas (só no gráfico personalizado)
function seletorPar(el) {
  const f = document.createElement('fieldset');
  f.className = 'seg seg-par';
  const lg = document.createElement('legend'); lg.className = 'sr'; lg.textContent = 'Combinação de duas áreas'; f.append(lg);
  for (const [k, [a, b]] of Object.entries(PARES)) {
    const i = document.createElement('input'); i.type = 'radio'; i.name = 'par'; i.id = 'par-' + k; i.value = k; i.checked = k === par;
    const l = document.createElement('label'); l.htmlFor = i.id; l.textContent = `${a} + ${b}`;
    i.onchange = () => {
      definirPar(k); lembrar('par', k);
      el.querySelector('.area-nome').textContent = AREAS.DUPLA.nome;
      el.querySelector('.area-cod').textContent = AREAS.DUPLA.cod;
      el.querySelector('canvas').setAttribute('aria-label', `Gráfico da carga de ${AREAS.DUPLA.nome} ao longo do dia, em MW`);
      limparMedicao(); atualizar();
    };
    f.append(i, l);
  }
  return f;
}

function mudarVisao(v) {
  visao = v; lembrar('visao', v);
  const r = $('vis-' + v); if (r) r.checked = true;
  montarPaineis(); atualizar();
  window.scrollTo({ top: $('paineis').getBoundingClientRect().top + scrollY - 16, behavior: 'smooth' });
}

// Recolher/expandir os cartões de informação de um estado (o gráfico continua visível).
function recolherPainel(el, recolher) {
  el.classList.toggle('recolhido', recolher);
  const b = el.querySelector('.ab-rec');
  b.setAttribute('aria-expanded', String(!recolher));
  b.querySelector('span').textContent = recolher ? 'Mostrar' : 'Recolher';
  b.title = recolher ? 'Mostrar as informações deste estado' : 'Recolher as informações deste estado';
  lembrar('rec-' + el.dataset.area, recolher ? '1' : '0');
}
const todosRecolhidos = () => [...document.querySelectorAll('#paineis .area')].every(el => el.classList.contains('recolhido'));
function atualizarRecTodos() {
  $('recTodos').textContent = todosRecolhidos() ? 'Mostrar todas as informações' : 'Recolher todas as informações';
}

// Tooltip: em cada curva, o ponto mais próximo no tempo (as curvas têm resoluções diferentes:
// carga medida minuto a minuto, programada por meia hora).
function registrarModoX() {
  if (!window.Chart || Chart.Interaction.modes.xProximo) return;
  Chart.Interaction.modes.xProximo = (chart, e) => {
    const pos = Chart.helpers.getRelativePosition(e, chart), itens = [];
    if (pos.x < chart.chartArea.left || pos.x > chart.chartArea.right) return itens;
    chart.data.datasets.forEach((ds, di) => {
      const meta = chart.getDatasetMeta(di);
      if (!chart.isDatasetVisible(di) || !meta.data.length) return;
      let lo = 0, hi = meta.data.length - 1;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (meta.data[m].x < pos.x) lo = m; else hi = m; }
      const idx = Math.abs(meta.data[lo].x - pos.x) <= Math.abs(meta.data[hi].x - pos.x) ? lo : hi;
      if (Math.abs(meta.data[idx].x - pos.x) <= 24) itens.push({ element: meta.data[idx], datasetIndex: di, index: idx });
    });
    return itens;
  };
}

function criarGrafico(canvas, cod) {
  registrarModoX();
  if (!window.Chart) {
    $('erro').textContent = 'Biblioteca de gráficos não carregou (cdn.jsdelivr.net). Os números continuam funcionando.'; $('erro').hidden = false;
    return { data: { datasets: CURVAS.map(() => ({ data: [] })) }, options: { scales: { x: {} } }, update() {}, destroy() {} };
  }
  Chart.defaults.font.family = css('--fonte');
  Chart.defaults.font.size = 12;
  const tinta = css('--curva-medida'), mmgd = css('--verif'), prev = css('--prev'), mut = css('--mut'), borda = css('--borda');
  let inicio = null;   // para distinguir clique de arraste (zoom)
  canvas.addEventListener('pointerdown', e => { inicio = [e.clientX, e.clientY]; });
  const g = new Chart(canvas, {
    type: 'line',
    data: { datasets: [
      { label: CURVAS[0].rotulo, data: [], borderColor: tinta, backgroundColor: tinta, borderWidth: 2, pointRadius: 0, pointHoverRadius: 4, tension: .25 },
      { label: CURVAS[1].rotulo, data: [], borderColor: mmgd, backgroundColor: mmgd + '2e', fill: { target: 0, above: mmgd + '2e', below: 'transparent' }, borderWidth: 2, pointRadius: 0, pointHoverRadius: 4, tension: .25 },
      { label: CURVAS[2].rotulo, data: [], borderColor: prev, backgroundColor: prev, borderWidth: 2, borderDash: [6, 5], pointRadius: 0, pointHoverRadius: 4, tension: .25 },
      { label: CURVAS[3].rotulo, data: [], yAxisID: 'y2', borderColor: COR_MMGD, backgroundColor: COR_MMGD, borderWidth: 1.6, pointRadius: 0, pointHoverRadius: 4, tension: .2 },
      { label: CURVAS[4].rotulo, data: [], yAxisID: 'y2', borderColor: COR_MMGD, backgroundColor: COR_MMGD, borderWidth: 1.6, borderDash: [4, 4], pointRadius: 0, pointHoverRadius: 4, tension: .25 },
    ]},
    options: {
      responsive: true, maintainAspectRatio: false, animation: false, parsing: false, normalized: true,
      interaction: { mode: 'xProximo', intersect: false },
      layout: { padding: { top: 4, right: 6 } },
      scales: {
        x: { type: 'linear', ticks: { color: mut, callback(v, i, t) { return rotuloX(this.chart, v, t); }, maxRotation: 0, autoSkip: true }, grid: { display: false }, border: { color: borda },
             afterBuildTicks: ax => {   // marcas em horários redondos, de 1 min a 6 h conforme o zoom
               const vis = ax.max - ax.min, larg = ax.width || 300;
               const passos = [1, 2, 5, 10, 15, 30, 60, 120, 180, 360, 720, 1440, 2880, 10080].map(m => m * 60e3);
               const passo = passos.find(p => vis / p <= Math.max(3, Math.floor(larg / 55))) || 7 * 864e5;
               const base = ax.chart.$ini ?? (new Date(`${$('dia').value}T00:00:00-03:00`).getTime() || 0), t = [];
               for (let v = base + Math.ceil((ax.min - base) / passo) * passo; v <= ax.max; v += passo) t.push({ value: v });
               ax.ticks = t;
             } },
        y: { grace: '6%', ticks: { color: mut, callback: v => v.toLocaleString('pt-BR'), maxTicksLimit: 6 }, grid: { color: borda }, border: { display: false },
             title: { display: true, text: 'MW', color: mut, font: { weight: '600' } } },
        // MMGD (verificada e programada) na escala da direita, para não achatar as curvas de carga
        y2: { display: 'auto', position: 'right', min: 0, grace: '10%', grid: { display: false }, border: { display: false },
              ticks: { color: COR_MMGD, callback: v => v.toLocaleString('pt-BR'), maxTicksLimit: 5 },
              title: { display: true, text: 'MMGD (MW)', color: COR_MMGD, font: { weight: '600' } } },
      },
      plugins: {
        legend: { position: 'top', align: 'start', labels: { color: css('--tinta'), boxWidth: 18, boxHeight: 2, padding: 12, font: { weight: '600' },
          filter: (it, data) => data.datasets[it.datasetIndex].data.length > 0 },   // esconde curva sem dado (ex.: MMGD indisponível)
          // nos gráficos de carga, clicar na legenda liga/desliga a linha em todos os gráficos de carga
          onClick: (e, it, lg) => SOLOS.includes(cod) ? Chart.defaults.plugins.legend.onClick.call(lg, e, it, lg) : alternarLinha(CURVAS[it.datasetIndex].chave) },
        tooltip: {
          backgroundColor: '#062f31', titleColor: '#fff', bodyColor: '#dceeef', padding: 10, cornerRadius: 8, boxPadding: 4,
          titleFont: { weight: '700' },
          callbacks: {
            title: i => !i.length ? '' : (i[0].chart.$dias > 1 ? dataCurta(i[0].parsed.x) + ' ' : '') + hora(i[0].parsed.x),
            label: i => ` ${i.dataset.label}: ${fmt(i.parsed.y)}`,
            footer: i => {
              if (SOLOS.includes(i[0]?.chart?.$area)) return '';
              const m = i.find(x => x.datasetIndex === 0), c = i.find(x => x.datasetIndex === 1);
              return m && c && m.parsed.x === c.parsed.x ? `Δ global − sem MMGD: ${fmtS(c.parsed.y - m.parsed.y)}` : '';
            },
          },
        },
        zoom: {
          limits: { x: { minRange: ZOOM_MIN } },
          zoom: { drag: { enabled: true, threshold: 10, backgroundColor: 'rgba(18,132,138,.12)', borderColor: 'rgba(18,132,138,.6)', borderWidth: 1 },
                  wheel: { enabled: true, modifierKey: 'ctrl' }, pinch: { enabled: true }, mode: 'x',
                  onZoomComplete: ({ chart }) => sincronizar(chart) },
          pan: { enabled: true, mode: 'x', modifierKey: 'shift', onPanComplete: ({ chart }) => sincronizar(chart) },
        },
      },
      onClick: (ev, _el, chart) => {
        const n = ev.native;
        if (inicio && n && Math.hypot(n.clientX - inicio[0], n.clientY - inicio[1]) > 6) return;   // foi arraste
        marcarPonto(cod, chart, ev);
      },
    },
    plugins: [marcasPlugin],
  });
  g.$area = cod;
  return g;
}

function sincronizar(origem) {
  if (sincronizando || !$('sincZoom').checked) return;
  sincronizando = true;
  const { min, max } = origem.scales.x;
  const cheio = origem.isZoomedOrPanned ? !origem.isZoomedOrPanned() : false;
  for (const g of Object.values(graficos)) {
    if (g === origem || !g.zoomScale || grupo(g.$area) !== grupo(origem.$area) || origem.$area === 'GER') continue;
    if (cheio) g.resetZoom('none'); else g.zoomScale('x', { min, max }, 'none');
  }
  sincronizando = false;
}

// ---------- Medição de Δ (dois cliques no mesmo gráfico) ----------
const marcasPlugin = {
  id: 'marcas',
  afterDatasetsDraw(chart) {
    const pts = medicao.filter(p => p.area === chart.$area);
    if (!pts.length) return;
    const { ctx, scales: { x, y }, chartArea: a } = chart;
    ctx.save();
    ctx.beginPath(); ctx.rect(a.left, a.top, a.width, a.height); ctx.clip();
    const xy = pts.map(p => {   // posição do próprio ponto desenhado (vale também para áreas empilhadas)
      const el = chart.getDatasetMeta(p.di)?.data?.[p.idx];
      return el && !chart.getDatasetMeta(p.di).hidden ? [el.x, el.y] : [x.getPixelForValue(p.x), y.getPixelForValue(p.y)];
    });
    if (xy.length === 2) {
      ctx.strokeStyle = '#062f31'; ctx.setLineDash([4, 3]); ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(...xy[0]); ctx.lineTo(...xy[1]); ctx.stroke(); ctx.setLineDash([]);
    }
    xy.forEach(([px, py], i) => {
      ctx.fillStyle = '#ffb500'; ctx.strokeStyle = '#062f31'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(px, py, 6, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#062f31'; ctx.font = '700 10px ' + css('--fonte'); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(i + 1), px, py + 0.5);
    });
    ctx.restore();
  },
};

function marcarPonto(cod, chart, ev) {
  // ponto mais próximo do clique entre as curvas visíveis
  const els = chart.getElementsAtEventForMode(ev, 'nearest', { intersect: false, axis: 'xy' }, false);
  if (!els.length) return;
  const { datasetIndex: di, index } = els[0];
  const p = chart.data.datasets[di].data[index];
  if (!p) return;
  const ponto = { area: cod, curva: chart.data.datasets[di].label, x: p.x, y: p.y, di, idx: index };
  if (medicao.length === 2 || (medicao.length === 1 && medicao[0].area !== cod)) medicao = [];
  medicao.push(ponto);
  mostrarMedicao();
  Object.values(graficos).forEach(g => g.update('none'));
}

function mostrarMedicao() {
  const out = $('medRes');
  out.classList.toggle('ok', medicao.length === 2);
  if (!medicao.length) { out.textContent = 'Selecione o primeiro ponto.'; return; }
  const [a, b] = medicao, nomeA = AREAS[a.area].cod || a.area;
  const f = a.area === 'CZP' ? pct1 : fmt, fS = a.area === 'CZP' ? (n => (n > 0 ? '+' : '') + pct1(n).replace('%', ' p.p.')) : fmtS;
  const desc = p => `${p.curva} às ${hora(p.x)}: ${f(p.y)}`;
  if (!b) { out.textContent = `${nomeA} · ① ${desc(a)}. Agora selecione o segundo ponto.`; return; }
  const dt = Math.round((b.x - a.x) / 60e3), dmw = b.y - a.y, pct = a.y ? dmw / a.y * 100 : 0;
  const dtTxt = `${dt < 0 ? '−' : ''}${Math.floor(Math.abs(dt) / 60)}h${String(Math.abs(dt) % 60).padStart(2, '0')}`;
  out.textContent = `${nomeA} · ① ${desc(a)} → ② ${desc(b)} · Δt ${dtTxt} · ` + (a.area === 'CZP' ? `Δ ${fS(dmw)}` : `ΔMW ${fS(dmw)} (${pct >= 0 ? '+' : ''}${pct.toFixed(1).replace('.', ',')}%)`);
}

function limparMedicao() {
  medicao = [];
  mostrarMedicao();
  Object.values(graficos).forEach(g => g.update && g.update('none'));
}

// ---------- Dados ----------
// Falha de comunicação: se já há dados na tela, eles ficam e aparece um aviso (não um erro), com nova
// tentativa mais cedo (20 s, 40 s, 60 s...), sem passar do intervalo escolhido.
let falhas = 0;
const okEm = {};   // aba -> hora da última atualização boa
function sucesso(aviso) {
  falhas = 0; okEm[aba] = Date.now();
  $('erro').className = 'erro' + (aviso ? ' aviso' : ''); $('erro').textContent = aviso || ''; $('erro').hidden = !aviso;
  if (aviso) { $('dot').className = 'dot load'; $('st').textContent = 'Com atraso do ONS'; }
}
function falhou(msg) {
  falhas++;
  const antes = okEm[aba] && Date.now() - okEm[aba] < 3 * 3600e3;
  const espera = Math.min(20 * falhas, +$('intervalo').value || 60);
  $('dot').className = 'dot err'; $('st').textContent = antes ? 'Falha momentânea' : 'Falhou';
  $('erro').className = 'erro' + (antes ? ' aviso' : '');
  $('erro').textContent = antes
    ? `${msg} Mostrando os dados de ${new Date(okEm[aba]).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}; nova tentativa em ${espera} s.`
    : `${msg} Nova tentativa em ${espera} s.`;
  $('erro').hidden = false;
  return espera;
}

function agendar(cedo) {
  clearTimeout(timer); clearInterval(tick);
  const escolhido = +$('intervalo').value, seg = cedo && escolhido ? Math.min(cedo, escolhido) : escolhido;
  if (!seg || $('telaPainel').hidden) { proxima = 0; $('prox').textContent = seg ? '' : 'atualização automática desligada'; return; }
  proxima = Date.now() + seg * 1000;
  timer = setTimeout(atualizar, seg * 1000);
  const mostra = () => $('prox').textContent = `próxima em ${Math.max(0, Math.ceil((proxima - Date.now()) / 1000))} s`;
  mostra(); tick = setInterval(mostra, 1000);
}

async function atualizar() {
  if (emCurso) return;
  emCurso = true; $('btn').disabled = true; $('btn').classList.add('girando');
  $('diaSeg').disabled = $('dia').value >= limiteDia();
  textoPeriodo();
  $('dot').className = 'dot load'; $('st').textContent = 'consultando…';
  let cedo = 0;
  try {
    if (aba === 'leg') {   // aba Legendas: só texto, nada a consultar
      $('erro').hidden = true;
      $('dot').className = 'dot'; $('st').textContent = 'Legendas';
      $('consulta').textContent = ''; $('regs').textContent = 'fonte: ONS (APIs e dados abertos)';
      return;
    }
    if (aba === 'ger') {
      const r = await fetch('/api/geracao?sub=Norte', { credentials: 'same-origin' });
      const d = await r.json().catch(() => ({}));
      if (r.status === 401) { emCurso = false; $('btn').disabled = false; $('btn').classList.remove('girando'); return mostrarLogin(d.erro || 'Sessão expirada. Entre de novo.'); }
      if (!r.ok) throw new Error(d.erro || `HTTP ${r.status}`);
      desenharGer(d);
      $('erro').hidden = true;
      $('dot').className = 'dot'; $('st').textContent = `Em dia (${d.latencia_ms} ms)`;
      sucesso(d.aviso);
      $('consulta').textContent = `consultado às ${new Date(d.consultado_em).toLocaleTimeString('pt-BR')}`;
      $('regs').textContent = 'fonte: ONS, conjuntos Geracao_Norte_*_json e Carga_Norte_json';
      return;
    }
    if (aba === 'prog') {
      const r = await fetch('/api/programacao?dia=' + $('dia').value, { credentials: 'same-origin' });
      const d = await r.json().catch(() => ({}));
      if (r.status === 401) { emCurso = false; $('btn').disabled = false; $('btn').classList.remove('girando'); return mostrarLogin(d.erro || 'Sessão expirada. Entre de novo.'); }
      if (!r.ok && r.status !== 404) throw new Error(d.erro || `HTTP ${r.status}`);
      ultimaProg = r.ok ? d : { dia: $('dia').value, vazio: d.erro, mmgd: {}, usinas: [] };
      desenharPrg(ultimaProg);
      $('erro').hidden = true;
      $('dot').className = 'dot'; $('st').textContent = r.ok ? `Em dia (${d.latencia_ms} ms)` : 'Sem programação';
      sucesso();
      $('consulta').textContent = `consultado às ${new Date().toLocaleTimeString('pt-BR')}`;
      $('regs').textContent = 'fonte: ONS, Dados Abertos, Programação Diária';
      return;
    }
    if (aba === 'inq') {
      const per = periodo() > 1 ? `&dias=${periodo()}` : '';
      const r = await fetch(`/api/inequacoes?dia=${$('dia').value}${per}`, { credentials: 'same-origin' });
      const d = await r.json().catch(() => ({}));
      if (r.status === 401) { emCurso = false; $('btn').disabled = false; $('btn').classList.remove('girando'); return mostrarLogin(d.erro || 'Sessão expirada. Entre de novo.'); }
      if (!r.ok) throw new Error(d.erro || `HTTP ${r.status}`);
      ultimaInq = d; desenharInq(d);
      $('inqCarga').hidden = papel !== 'admin';
      $('erro').hidden = true;
      $('dot').className = 'dot'; $('st').textContent = d.linhas.length ? `Em dia (${d.latencia_ms} ms)` : 'Sem dados';
      sucesso();
      $('consulta').textContent = `consultado às ${new Date().toLocaleTimeString('pt-BR')}`;
      $('regs').textContent = 'fonte: ONS, SINtegre, PDO-VAL (Validação Elétrica da Programação)';
      return;
    }
    if (aba === 'adm') {
      const r = await fetch('/api/admin', { credentials: 'same-origin' });
      const d = await r.json().catch(() => ({}));
      if (r.status === 401) { emCurso = false; $('btn').disabled = false; $('btn').classList.remove('girando'); return mostrarLogin(d.erro); }
      if (!r.ok) throw new Error(d.erro || `HTTP ${r.status}`);
      desenharAdm(d);
      $('erro').hidden = true;
      $('dot').className = 'dot'; $('st').textContent = 'Em dia';
      sucesso();
      $('consulta').textContent = `consultado às ${new Date().toLocaleTimeString('pt-BR')}`;
      return;
    }
    if (aba === 'cruz') {
      const pega = async url => {
        const r = await fetch(url, { credentials: 'same-origin' });
        const d = await r.json().catch(() => ({}));
        if (r.status === 401) throw Object.assign(new Error(d.erro || 'Sessão expirada. Entre de novo.'), { sessao: true });
        if (!r.ok) throw new Error(d.erro || `HTTP ${r.status}`);
        return d;
      };
      let ger, car;
      try { [ger, car] = await Promise.all([pega('/api/geracao?sub=Norte'), pega(`/api/carga?regiao=AM_AP_RR&dia=${hoje()}`)]); }
      catch (e) { if (!e.sessao) throw e; emCurso = false; $('btn').disabled = false; $('btn').classList.remove('girando'); return mostrarLogin(e.message); }
      const regs = desenharCruz(ger, car);
      $('erro').hidden = true;
      $('dot').className = 'dot'; $('st').textContent = `Em dia (${Math.max(ger.latencia_ms, car.latencia_ms)} ms)`;
      sucesso(ger.aviso || car.aviso);
      $('consulta').textContent = `consultado às ${new Date(ger.consultado_em).toLocaleTimeString('pt-BR')}`;
      $('regs').textContent = `minutos com os dois dados: ${regs}`;
      return;
    }
    const reg = ['AM', 'AP', 'RR'].includes(visao) ? visao : 'AM_AP_RR';
    const per = periodo() > 1 ? `&dias=${periodo()}` : '';
    const q = `regiao=${reg}&dia=${$('dia').value}${per}` + (visao === 'areas' ? '&separado=1' : '');
    const pede = url => fetch(url, { credentials: 'same-origin' }).then(async r => ({ r, d: await r.json().catch(() => ({})) }));
    const [{ r, d }, dupla] = await Promise.all([pede('/api/carga?' + q), visao === 'soma' ? pede(`/api/carga?regiao=${par}&dia=${$('dia').value}${per}`) : null]);
    if (r.status === 401 || dupla?.r.status === 401) { emCurso = false; $('btn').disabled = false; $('btn').classList.remove('girando'); return mostrarLogin(d.erro || dupla?.d.erro || 'Sessão expirada. Entre de novo.'); }
    if (!r.ok) throw new Error(d.erro || `HTTP ${r.status}`);
    if (dupla && !dupla.r.ok) throw new Error(dupla.d.erro || `HTTP ${dupla.r.status}`);
    if (dupla) desenhar('DUPLA', dupla.d);
    if (d.por_area) for (const [cod, x] of Object.entries(d.por_area)) desenhar(cod, { ...x, fonte_medida: d.fonte_medida, mmgd_disponivel: d.mmgd_disponivel, dias: d.dias, inicio: d.inicio });
    else desenhar(visao === 'soma' ? 'SOMA' : visao, d);
    $('erro').hidden = true;
    $('dot').className = 'dot'; $('st').textContent = `Em dia (${d.latencia_ms} ms)`;
    sucesso(d.aviso || dupla?.d.aviso);
    $('consulta').textContent = `consultado às ${new Date(d.consultado_em).toLocaleTimeString('pt-BR')}`;
    const regs = d.por_area ? Object.fromEntries(Object.entries(d.por_area).map(([a, x]) => [a, x.registros])) : d.registros;
    $('regs').textContent = 'registros (medida/programada): ' + Object.entries(regs || {}).map(([a, n]) => `${a} ${n.verificada}/${n.prevista}`).join(' · ');
  } catch (e) {
    cedo = falhou(e.name === 'TypeError' ? 'Sem conexão com o servidor do painel.' : e.message);
  } finally {
    emCurso = false; $('btn').disabled = false; $('btn').classList.remove('girando'); agendar(cedo);
  }
}

function desenhar(cod, d) {
  const g = graficos[cod]; if (!g) return;
  const el = document.querySelector(`.area[data-area="${cod}"]`);
  const pts = (d.serie || []).map(p => ({ ...p, x: new Date(p.instante).getTime() }));
  CURVAS.forEach((c, i) => { g.data.datasets[i].data = pts.filter(p => p[c.chave] != null).map(p => ({ x: p.x, y: p[c.chave] })); });

  // limites do dia inteiro (ou do período de vários dias); o zoom do usuário é mantido entre atualizações
  const ini = new Date(`${d.inicio || $('dia').value}T00:00:00-03:00`).getTime();
  const fimX = new Date(`${$('dia').value}T00:00:00-03:00`).getTime() + 864e5;
  if (!isNaN(ini)) {
    const novoDia = g.$ini !== undefined && (g.$ini !== ini || g.$fim !== fimX);
    g.$ini = ini; g.$fim = fimX; g.$dias = d.dias || 1;
    if (g.options.plugins?.zoom) g.options.plugins.zoom.limits.x = { min: ini, max: fimX, minRange: ZOOM_MIN };
    const z = g.isZoomedOrPanned && g.isZoomedOrPanned() && !novoDia;
    // ao trocar de dia, o plugin de zoom restaura os limites que guardou (os do dia anterior) e troca o
    // objeto de opções do eixo; por isso o eixo é lido de novo depois do reset e o dia é aplicado na sequência
    if (novoDia && g.resetZoom) g.resetZoom('none');
    if (!z) { const x = g.options.scales.x; x.min = ini; x.max = fimX; }
  }
  g.update('none');

  const u = d.ultimo, dv = d.desvio;
  // programada da meia hora em curso (o horário da programada marca o fim do intervalo)
  const tU = u ? Date.parse(u.instante) : Date.now();
  const progAtual = pts.find(p => p.prevista != null && p.x >= tU && p.x - 1800e3 < tU)?.prevista ?? (u?.prevista ?? null);
  const v = {
    medida: fmt(u?.medida), mmgd: fmt(u?.mmgd), com_mmgd: fmt(u?.com_mmgd), prevista: fmt(progAtual),
    d_prog: dv ? fmtS(dv.valor) : '–',
    d_mmgd: u && u.com_mmgd != null ? fmtS(u.com_mmgd - u.medida) : '–',
  };
  for (const [k, t] of Object.entries(v)) el.querySelector(`[data-m="${k}"]`).textContent = t;
  // MMGD programada da mesma meia hora, embaixo da MMGD verificada
  const progMmgd = pts.find(p => p.mmgd_prog != null && p.x >= tU && p.x - 1800e3 < tU)?.mmgd_prog;
  const cardMmgd = el.querySelector('[data-m="mmgd"]').parentElement;
  let sub = cardMmgd.querySelector('small');
  if (progMmgd == null) sub?.remove();
  else { if (!sub) { sub = document.createElement('small'); cardMmgd.append(sub); } sub.textContent = `geração programada: ${fmt(progMmgd)}`; }
  const fonte = { tempo_real: 'carga em tempo real (ONS, minuto a minuto) e MMGD verificada da meia hora', misto: 'tempo real e carga verificada (ONS)', historico: 'carga minuto a minuto guardada pelo painel (tempo real do ONS) e MMGD verificada da meia hora', verificada: 'carga verificada (ONS, meia hora)', simulada: 'dados simulados' }[d.fonte_medida] || '';
  const partes = [];
  if (u) partes.push(`Referência: ${hora(u.instante)} de ${new Date(u.instante).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })}${fonte ? ', ' + fonte : ''}.`);
  else partes.push('Sem dado medido neste dia.');
  if (dv) partes.push(`Δ da meia hora encerrada às ${hora(dv.instante)}.`);
  if (d.mmgd_disponivel === false) partes.push('MMGD indisponível no momento.');
  el.querySelector('.ref').textContent = partes.join(' ');
}

verificar().catch(e => mostrarLogin('Não consegui falar com o servidor: ' + e.message));
