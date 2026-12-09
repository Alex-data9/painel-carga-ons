// Uma função só para as rotinas diárias (o plano Hobby da Vercel aceita no máximo 12 funções por deploy).
// Os endereços continuam os mesmos: /api/cron/carga, /api/cron/programacao, /api/cron/pdoval.
const { json } = require('../_lib/http');
const TAREFAS = {
  carga: () => require('../_lib/cron/carga'),
  programacao: () => require('../_lib/cron/programacao'),
  pdoval: () => require('../_lib/cron/pdoval'),
};
module.exports = (req, res) => {
  const nome = new URL(req.url, 'http://x').pathname.split('/').filter(Boolean).pop();
  const t = Object.hasOwn(TAREFAS, nome) && TAREFAS[nome];
  if (!t) return json(res, 404, { erro: 'rotina desconhecida' });
  return t()(req, res);
};
