// Geração por fonte e carga do subsistema Norte, minuto a minuto, no dia de hoje.
// Fonte: conjuntos públicos "Geracao_<Subsistema>_<Fonte>_json" e "Carga_<Subsistema>_json"
// do ONS (os mesmos do painel "Energia Agora"; não precisam de token e só trazem o dia atual).
const { exigir } = require('./_lib/guarda');
const { json } = require('./_lib/http');

const { baixar, pontos } = require('./_lib/temporeal');
// Só o subsistema Norte interessa ao painel (os conjuntos existem também para SIN, Nordeste,
// SudesteECentroOeste e Sul: basta acrescentar aqui).
const SUBSISTEMAS = { Norte: 'Norte' };
const FONTES = ['Hidraulica', 'Termica', 'Eolica', 'Solar', 'Nuclear'];

const cache = new Map();   // sub -> { t, dados }: última resposta completa (nova por 60 s; depois, reserva se o ONS falhar)

module.exports = async (req, res) => {
  const s = await exigir(req, res); if (!s) return;

  const url = new URL(req.url, 'http://x');
  const sub = SUBSISTEMAS[url.searchParams.get('sub')] ? url.searchParams.get('sub') : 'Norte';
  const t0 = Date.now();
  const c = cache.get(sub);
  if (c && t0 - c.t < 60e3) return json(res, 200, { ...c.dados, cache: true, latencia_ms: Date.now() - t0 });
  // cada conjunto pode falhar sozinho; baixar() já devolve o último dado bom quando o ONS não responde
  const res6 = await Promise.allSettled([...FONTES.map(f => baixar(`Geracao_${sub}_${f}_json`)), baixar(`Carga_${sub}_json`)]);
  const falhas = res6.filter(r => r.status === 'rejected');
  if (falhas.length === res6.length) {   // nada veio: devolve a última resposta boa, se houver
    console.error('geracao falhou:', falhas[0].reason.message);
    if (c) return json(res, 200, { ...c.dados, aviso: `O ONS não respondeu; mostrando os dados de ${Math.max(1, Math.round((t0 - c.t) / 60e3))} min atrás.`, latencia_ms: Date.now() - t0 });
    return json(res, falhas[0].reason.status || 502, { erro: falhas[0].reason.message });
  }
  const listas = res6.map(r => r.status === 'fulfilled' ? r.value : null);
  const fontes = {};
  FONTES.forEach((f, i) => { const p = listas[i] ? pontos(listas[i], 'geracao') : c?.dados.fontes[f]; if (p?.length) fontes[f] = p; });   // fonte que falhou: a da última resposta boa
  const atraso = Math.max(0, ...listas.map(l => l?.antigo_ms || 0));
  const faltam = FONTES.filter((f, i) => !listas[i]).concat(listas[FONTES.length] ? [] : ['carga']);
  const dados = {
    sub, nome: SUBSISTEMAS[sub], fontes, carga: listas[FONTES.length] ? pontos(listas[FONTES.length], 'carga') : (c?.dados.carga || []),
    consultado_em: new Date().toISOString(),
  };
  if (faltam.length) dados.aviso = `O ONS não respondeu para: ${faltam.join(', ')}. Nova tentativa na próxima atualização.`;
  else if (atraso) dados.aviso = `O ONS não respondeu; mostrando os dados de ${Math.max(1, Math.round(atraso / 60e3))} min atrás.`;
  else cache.set(sub, { t: t0, dados });
  json(res, 200, { ...dados, latencia_ms: Date.now() - t0 });
};
