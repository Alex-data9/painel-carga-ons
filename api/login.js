// Só a demonstração (dados simulados). O acesso real é por código no e-mail: api/acesso/*.
// DEMO_HABILITADA=0 desliga a demonstração.
const sessao = require('./_lib/sessao');
const { json, mesmaOrigem, corpoJson } = require('./_lib/http');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return json(res, 405, { erro: 'use POST' });
  if (!mesmaOrigem(req) || !(req.headers['content-type'] || '').includes('application/json')) return json(res, 403, { erro: 'origem não permitida' });
  if (process.env.DEMO_HABILITADA === '0') return json(res, 403, { erro: 'A demonstração está desligada.' });
  if ((await corpoJson(req)).demo !== true) return json(res, 400, { erro: 'Entre com o código enviado ao seu e-mail.' });
  sessao.gravar(res, { modo: 'simulado', u: 'demonstração', criada: Math.floor(Date.now() / 1000) });
  json(res, 200, { ok: true, modo: 'simulado' });
};
