// GET /api/programacao?dia=AAAA-MM-DD -> geração programada por usina e MMGD programada de AM, AP e RR
// (Programação Diária do ONS; o dia seguinte sai por volta das 18 h).
const { exigir } = require('./_lib/guarda');
const { json } = require('./_lib/http');
const { programacao } = require('./_lib/programacao');
const { simulada } = require('./_lib/programacaosim');

module.exports = async (req, res) => {
  const s = await exigir(req, res); if (!s) return;
  const url = new URL(req.url, 'http://x');
  const hoje = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
  const dia = url.searchParams.get('dia') || hoje;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia) || isNaN(new Date(dia))) return json(res, 400, { erro: 'dia deve ser AAAA-MM-DD' });
  if (Date.parse(dia) > Date.parse(hoje) + 864e5) return json(res, 400, { erro: 'A programação vai no máximo até amanhã.' });
  const t0 = Date.now();
  try {
    const d = s.modo === 'real' ? await programacao(dia) : simulada(dia);
    if (!d) return json(res, 404, { erro: `A programação de ${dia.split('-').reverse().join('/')} ainda não foi publicada pelo ONS (sai por volta das 18 h da véspera).` });
    json(res, 200, { ...d, modo: s.modo, consultado_em: new Date().toISOString(), latencia_ms: Date.now() - t0 });
  } catch (e) {
    console.error('programacao falhou:', e.message);
    json(res, e.status || 502, { erro: e.message });
  }
};
