const sessao = require('./_lib/sessao');
const { json, mesmaOrigem } = require('./_lib/http');
const { registrar } = require('./_lib/acesso');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return json(res, 405, { erro: 'use POST' });
  if (!mesmaOrigem(req)) return json(res, 403, { erro: 'origem não permitida' });
  let s = null; try { s = sessao.ler(req); } catch {}
  if (s?.modo === 'real') await registrar(req, s.u, 'saida');
  sessao.apagar(res);
  json(res, 200, { ok: true });
};
