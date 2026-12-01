// Cron diário (vercel.json, ~23 h de Brasília): guarda a carga em tempo real do dia inteiro no Supabase,
// porque o ONS só publica o minuto a minuto do dia de hoje. Só lê dados públicos do ONS e grava no
// histórico; se CRON_SECRET estiver definido, exige o cabeçalho que a Vercel envia no cron. Sem ele,
// chamadas repetidas não forçam gravação (no máximo uma a cada 5 min por área e instância).
const { json } = require('../_lib/http');
const carga = require('../carga');

module.exports = async (req, res) => {
  const segredo = process.env.CRON_SECRET;
  if (segredo && req.headers.authorization !== `Bearer ${segredo}`) return json(res, 401, { erro: 'não autorizado' });
  const dia = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10), out = {};
  for (const area of ['AM', 'AP', 'RR']) {
    try { const tr = await carga.tempoReal(area); if (tr.length) await carga.guardar(area, dia, tr, Boolean(segredo)); out[area] = tr.length; }
    catch (e) { out[area] = 'erro: ' + e.message; }
  }
  console.log('cron carga', dia, JSON.stringify(out));
  json(res, 200, { dia, minutos: out });
};
