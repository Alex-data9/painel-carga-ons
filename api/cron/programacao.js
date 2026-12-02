// Cron diário (vercel.json, ~20 h de Brasília): baixa a Programação Diária do ONS de amanhã (e a de hoje,
// que pode ter sido revisada) e guarda o resumo de AM, AP e RR no Supabase.
const { json } = require('../_lib/http');
const { programacao } = require('../_lib/programacao');

module.exports = async (req, res) => {
  const segredo = process.env.CRON_SECRET;
  if (segredo && req.headers.authorization !== `Bearer ${segredo}`) return json(res, 401, { erro: 'não autorizado' });
  const hoje = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
  const amanha = new Date(Date.parse(hoje) + 864e5).toISOString().slice(0, 10), out = {};
  for (const dia of [amanha, hoje]) {
    try { const d = await programacao(dia, { forcar: Boolean(segredo) }); out[dia] = d ? `${d.usinas.length} usinas` : 'não publicada'; }
    catch (e) { out[dia] = 'erro: ' + e.message; }
  }
  console.log('cron programacao', JSON.stringify(out));
  json(res, 200, out);
};
