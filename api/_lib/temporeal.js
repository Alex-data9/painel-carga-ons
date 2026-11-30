// Dados públicos do ONS em tempo real (os mesmos do "Energia Agora" do SINtegre):
// https://tr.ons.org.br/Content/Get/<conjunto>, sem token, só o dia de hoje, um ponto por minuto.
//   Carga_AM_json, Carga_AP_json, Carga_RR_json, Carga_Norte_json -> [{instante, carga}]
//   Geracao_Norte_<Fonte>_json                                     -> [{instante, geracao}]
// HTTP 204 = conjunto sem dado (ex.: nuclear no Norte).
const BASE = (process.env.GERACAO_BASE_URL || 'https://tr.ons.org.br/Content/Get').replace(/\/+$/, '');
const cache = new Map();   // nome -> { t, lista } (60 s por instância)

async function baixar(nome) {
  const c = cache.get(nome);
  if (c && Date.now() - c.t < 60e3) return c.lista;
  let r;
  try { r = await fetch(`${BASE}/${nome}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(15000) }); }
  catch { throw Object.assign(new Error('Não consegui falar com o ONS (dados em tempo real).'), { status: 502 }); }
  if (r.status === 204) return [];
  if (!r.ok) throw Object.assign(new Error(`ONS respondeu HTTP ${r.status} em ${nome}`), { status: 502 });
  const lista = await r.json().catch(() => []);
  const ok = Array.isArray(lista) ? lista : [];
  cache.set(nome, { t: Date.now(), lista: ok });
  return ok;
}

// [[epoch ms, MW], ...] com 1 casa decimal
const pontos = (lista, campo) => lista
  .filter(p => p && p.instante && p[campo] != null && !isNaN(+p[campo]))
  .map(p => [new Date(p.instante).getTime(), Math.round(+p[campo] * 10) / 10]);

// Conjunto de carga em tempo real de cada área do painel
const CARGA_TR = { AM: 'Carga_AM_json', AP: 'Carga_AP_json', RR: 'Carga_RR_json', N: 'Carga_Norte_json' };

module.exports = { baixar, pontos, CARGA_TR, BASE };
