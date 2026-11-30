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

const cache = new Map();   // sub -> { t, dados } (vale 60 s por instância)

module.exports = async (req, res) => {
  const s = await exigir(req, res); if (!s) return;

  const url = new URL(req.url, 'http://x');
  const sub = SUBSISTEMAS[url.searchParams.get('sub')] ? url.searchParams.get('sub') : 'Norte';
  const t0 = Date.now();
  const c = cache.get(sub);
  if (c && t0 - c.t < 60e3) return json(res, 200, { ...c.dados, cache: true, latencia_ms: Date.now() - t0 });
  try {
    const listas = await Promise.all([...FONTES.map(f => baixar(`Geracao_${sub}_${f}_json`)), baixar(`Carga_${sub}_json`)]);
    const fontes = {};
    FONTES.forEach((f, i) => { const p = pontos(listas[i], 'geracao'); if (p.length) fontes[f] = p; });
    const dados = {
      sub, nome: SUBSISTEMAS[sub], fontes, carga: pontos(listas[FONTES.length], 'carga'),
      consultado_em: new Date().toISOString(),
    };
    cache.set(sub, { t: t0, dados });
    json(res, 200, { ...dados, latencia_ms: Date.now() - t0 });
  } catch (e) {
    console.error('geracao falhou:', e.message);
    json(res, e.status || 502, { erro: e.message });
  }
};
