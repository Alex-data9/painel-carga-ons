// Dados públicos do ONS em tempo real (os mesmos do "Energia Agora" do SINtegre):
// https://tr.ons.org.br/Content/Get/<conjunto>, sem token, só o dia de hoje, um ponto por minuto.
//   Carga_AM_json, Carga_AP_json, Carga_RR_json, Carga_Norte_json -> [{instante, carga}]
//   Geracao_Norte_<Fonte>_json                                     -> [{instante, geracao}]
// HTTP 204 = conjunto sem dado (ex.: nuclear no Norte).
const BASE = (process.env.GERACAO_BASE_URL || 'https://tr.ons.org.br/Content/Get').replace(/\/+$/, '');
// O tr.ons.org.br às vezes demora ou recusa por alguns minutos. Para isso não travar as consultas:
// - cada conjunto é buscado no máximo uma vez por vez nesta instância (pedidos iguais esperam o mesmo);
// - duas tentativas curtas (6 s e 4 s) em vez de uma longa;
// - depois de uma falha, o servidor fica em pausa por 45 s e nem tenta (falha na hora, sem esperar);
// - se falhar, devolve o último dado bom (até 3 h), marcado com antigo_ms.
const cache = new Map();     // nome -> { t, lista } (último dado bom)
const emCurso = new Map();   // nome -> Promise
let pausaAte = 0;
const FRESCO_MS = 60e3, VELHO_MS = 3 * 3600e3, PAUSA_MS = 45e3, TENTATIVAS = [6000, 4000];

async function buscar(nome) {
  let ultimo;
  for (const [i, ms] of TENTATIVAS.entries()) {
    if (i) await new Promise(r => setTimeout(r, 500));
    try {
      const r = await fetch(`${BASE}/${nome}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(ms) });
      if (r.status === 204) return [];
      if (r.ok) { const l = await r.json(); return Array.isArray(l) ? l : []; }
      ultimo = Object.assign(new Error(`ONS respondeu HTTP ${r.status} em ${nome}`), { status: 502 });
      if (r.status < 500 && r.status !== 429) break;   // erro definitivo: não insiste
    } catch (e) {
      ultimo = Object.assign(new Error('Não consegui falar com o ONS (dados em tempo real).'), { status: 502, causa: e.name });
    }
  }
  throw ultimo;
}

async function baixar(nome) {
  const c = cache.get(nome), agora = Date.now();
  if (c && agora - c.t < FRESCO_MS) return c.lista;
  const velho = () => c && agora - c.t < VELHO_MS ? Object.assign(c.lista.slice(), { antigo_ms: Date.now() - c.t }) : null;
  if (agora < pausaAte) { const v = velho(); if (v) return v; throw Object.assign(new Error('Não consegui falar com o ONS (dados em tempo real). Nova tentativa em instantes.'), { status: 502 }); }
  if (!emCurso.has(nome)) emCurso.set(nome, buscar(nome).finally(() => emCurso.delete(nome)));
  try {
    const lista = await emCurso.get(nome);
    cache.set(nome, { t: Date.now(), lista });
    return lista;
  } catch (e) {
    pausaAte = Date.now() + PAUSA_MS;
    const v = velho(); if (v) { console.warn('tempo real: usando dado anterior de', nome, '-', e.message); return v; }
    throw e;
  }
}

// [[epoch ms, MW], ...] com 1 casa decimal
const pontos = (lista, campo) => lista
  .filter(p => p && p.instante && p[campo] != null && !isNaN(+p[campo]))
  .map(p => [new Date(p.instante).getTime(), Math.round(+p[campo] * 10) / 10]);

// Conjunto de carga em tempo real de cada área do painel
const CARGA_TR = { AM: 'Carga_AM_json', AP: 'Carga_AP_json', RR: 'Carga_RR_json', N: 'Carga_Norte_json' };

module.exports = { baixar, pontos, CARGA_TR, BASE };
