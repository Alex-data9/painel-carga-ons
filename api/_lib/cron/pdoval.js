// Busca automática do PDO-VAL no SINtegre (VAL_PDES_AAAAMMDD.pdf), leitura das tabelas das inequações
// (XGJP, JPOR) e gravação em painel_inequacoes. Usa a conta de serviço do ONS das variáveis de ambiente.
//   Cron (vercel.json): Authorization: Bearer <CRON_SECRET>; olha amanhã, hoje e ontem e pula dias já gravados.
//   Administrador logado: /api/cron/pdoval?dia=AAAA-MM-DD[&forcar=1][&diag=1]
//     diag=1 mostra os passos do acesso (só host, caminho e status; nunca cookie, usuário ou senha).
// Cada leitura também guarda em painel_pdoval_debug o texto das páginas que citam as inequações, para
// conferir o formato do PDF quando a leitura não achar a tabela.
const { json } = require('../http');
const { exigir } = require('../guarda');
const dados = require('../dados');
const sintegre = require('../sintegre');
const { lerPdf } = require('../pdoval');
const { somaDias } = require('../cargaaberta');

const PASTA = process.env.PDOVAL_PASTA || '/sites/9/51/Produtos/801';
const LIMITE_MS = 22000;   // a função tem 30 s
const hoje = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);

async function processar(dia, passos) {
  const nome = `VAL_PDES_${dia.replace(/-/g, '')}.pdf`;
  const pdf = await sintegre.baixarProduto(`${PASTA}/${nome}`, passos);
  if (!pdf) { await dados.salvarPdovalDebug(dia, { status: 'não publicado', linhas: 0, paginas: null }).catch(() => {}); return { dia, status: 'não publicado' }; }
  const r = await lerPdf(pdf, dia);
  const status = r.linhas.length ? 'ok' : 'tabela não encontrada';
  await dados.salvarPdovalDebug(dia, { status, linhas: r.linhas.length, paginas: { total: r.total_paginas, com_dados: r.paginas, amostra: r.amostra } }).catch(e => console.error('pdoval debug', e.message));
  if (r.linhas.length) await dados.salvarInequacoes(r.linhas);
  const porIneq = {};
  for (const l of r.linhas) porIneq[l.inequacao] = (porIneq[l.inequacao] || 0) + 1;
  return { dia, status, bytes: pdf.length, paginas_pdf: r.total_paginas, paginas_com_dados: r.paginas, meias_horas: porIneq };
}

// chamada pela aba Inequações quando o dia (ontem, hoje ou amanhã) ainda não tem dados: busca na hora,
// no máximo uma vez a cada 20 min por dia (ou 2 min enquanto outra busca está em andamento)
async function buscarSeFaltar(dia) {
  const h = hoje();
  if (![somaDias(h, -1), h, somaDias(h, 1)].includes(dia)) return null;
  const ult = await dados.lerPdovalDebug(dia).catch(() => null);
  if (ult) {
    const idade = Date.now() - Date.parse(ult.atualizado);
    if (ult.status === 'buscando' ? idade < 2 * 60e3 : idade < (ult.status === 'ok' ? 20 : 5) * 60e3) return { status: ult.status, em: ult.atualizado };
  }
  await dados.salvarPdovalDebug(dia, { status: 'buscando', linhas: 0, paginas: null }).catch(() => {});
  const passos = [];
  try {
    const r = await processar(dia, passos);
    console.log('pdoval sob demanda', JSON.stringify(r), JSON.stringify(passos).slice(0, 3000));
    if (r.status === 'não publicado') await dados.salvarPdovalDebug(dia, { status: r.status, linhas: 0, paginas: { passos } }).catch(() => {});
    return { status: r.status };
  } catch (e) {
    console.error('pdoval sob demanda', dia, e.message, JSON.stringify(passos).slice(0, 3000));
    await dados.salvarPdovalDebug(dia, { status: 'erro: ' + e.message.slice(0, 200), linhas: 0, paginas: { passos } }).catch(() => {});
    return { status: 'erro', erro: e.message };
  }
}

module.exports = async (req, res) => {
  const segredo = process.env.CRON_SECRET;
  const viaCron = Boolean(segredo) && req.headers.authorization === `Bearer ${segredo}`;
  if (!viaCron) { const s = await exigir(req, res, { admin: true }); if (!s) return; }
  const q = new URL(req.url, 'http://x').searchParams;
  const diag = !viaCron && q.get('diag') === '1';
  let dias, forcar = q.get('forcar') === '1';
  if (q.get('dia')) {
    const d = q.get('dia');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || isNaN(Date.parse(d))) return json(res, 400, { erro: 'dia deve ser AAAA-MM-DD' });
    dias = [d]; if (!viaCron) forcar = forcar || diag;
  } else {
    const h = hoje(); dias = [somaDias(h, 1), h, somaDias(h, -1)];
  }
  const t0 = Date.now(), out = [], passos = [];
  if (!forcar) {
    const ja = await dados.diasComInequacoes(dias).catch(() => []);
    for (const d of ja) out.push({ dia: d, status: 'já gravado' });
    dias = dias.filter(d => !ja.includes(d));
  }
  for (const dia of dias) {
    if (Date.now() - t0 > LIMITE_MS) { out.push({ dia, status: 'adiado (tempo)' }); continue; }
    try { out.push(await processar(dia, passos)); }
    catch (e) {
      out.push({ dia, status: 'erro', erro: e.message });
      await dados.salvarPdovalDebug(dia, { status: 'erro: ' + e.message.slice(0, 200), linhas: 0, paginas: null }).catch(() => {});
      if (e.status === 401 || e.status === 429 || e.status === 503) break;   // login recusado/pausado ou sem conta: não insiste
    }
  }
  console.log('cron pdoval', JSON.stringify(out));
  json(res, 200, diag ? { resultado: out, passos, ms: Date.now() - t0 } : { resultado: out });
};

module.exports.buscarSeFaltar = buscarSeFaltar;
