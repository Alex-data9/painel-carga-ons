// API pública de carga dos Dados Abertos do ONS (sem login):
//   https://apicarga.ons.org.br/prd/cargaverificada?dat_inicio=AAAA-MM-DD&dat_fim=AAAA-MM-DD&cod_areacarga=AM
//   https://apicarga.ons.org.br/prd/cargaprogramada?...mesmos parâmetros
// A verificada traz a MMGD: val_cargaglobal (com MMGD), val_cargaglobalsmmgd (líquida de MMGD) e
// val_cargammgd, em MWmed de meia hora; din_referenciautc é o FIM da meia hora. É atualizada ao longo
// do dia (atraso de minutos); as meias horas que ainda não aconteceram vêm com zero e são descartadas.
const BASE = (process.env.CARGA_ABERTA_URL || 'https://apicarga.ons.org.br/prd').replace(/\/+$/, '');
const cache = new Map();   // url -> { t, lista }

const emCurso = new Map();  // url -> Promise (pedidos iguais em paralelo esperam a mesma busca)

async function baixar(caminho, area, dia) {
  const url = `${BASE}/${caminho}?dat_inicio=${dia}&dat_fim=${dia}&cod_areacarga=${encodeURIComponent(area)}`;
  const hoje = dia === new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
  const c = cache.get(url);
  if (c && Date.now() - c.t < (hoje ? 60e3 : 600e3)) return c.lista;
  if (!emCurso.has(url)) emCurso.set(url, (async () => {
    let r;
    try { r = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(10000) }); }
    catch { throw Object.assign(new Error('Não consegui falar com a API de carga dos Dados Abertos do ONS.'), { status: 502 }); }
    if (r.status === 204) return [];
    if (!r.ok) throw Object.assign(new Error(`Dados Abertos do ONS responderam HTTP ${r.status} em ${caminho}`), { status: 502 });
    const j = await r.json().catch(() => null);
    return Array.isArray(j) ? j : [];
  })().finally(() => emCurso.delete(url)));
  try {
    const lista = await emCurso.get(url);
    cache.set(url, { t: Date.now(), lista });
    if (cache.size > 200) cache.delete(cache.keys().next().value);
    return lista;
  } catch (e) {
    if (c && Date.now() - c.t < 3 * 3600e3) { console.warn('carga aberta: usando dado anterior -', e.message); return c.lista; }   // último dado bom
    throw e;
  }
}

const n = v => (v == null || v === '' || isNaN(+v)) ? null : +v;
const r1 = v => Math.round(v * 10) / 10;

// [{instante, com_mmgd, medida (sem MMGD), mmgd}] só das meias horas já apuradas
async function verificada(area, dia) {
  const out = [], agora = Date.now();
  for (const r of await baixar('cargaverificada', area, dia)) {
    const t = r.din_referenciautc && Date.parse(r.din_referenciautc);
    const g = n(r.val_cargaglobal), s = n(r.val_cargaglobalsmmgd ?? r.val_cargaglobalsmmg), m = n(r.val_cargammgd);
    if (!t || t > agora + 60e3 || !g) continue;   // futuro ou ainda não apurado (vem 0)
    out.push({ instante: new Date(t).toISOString(), com_mmgd: r1(g), medida: r1(s ?? g - (m ?? 0)), mmgd: r1(m ?? (s != null ? g - s : 0)) });
  }
  return out.sort((a, b) => a.instante.localeCompare(b.instante));
}

async function programada(area, dia) {
  const out = [];
  for (const r of await baixar('cargaprogramada', area, dia)) {
    const t = r.din_referenciautc, v = n(r.val_cargaglobalprogramada ?? r.val_cargaprogramada);
    if (t && v != null) out.push({ instante: new Date(t).toISOString(), prevista: v });
  }
  return out;
}

module.exports = { verificada, programada, BASE };
