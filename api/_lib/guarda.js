// Confere a sessão de cada chamada. Para sessões reais, refaz a regra de acesso a cada vez,
// para que um bloqueio feito pelo administrador valha na hora (sem esperar a sessão expirar).
const sessao = require('./sessao');
const { politica } = require('./acesso');
const { json } = require('./http');

const ultima = new Map();   // e-mail -> { p, t }: última política lida do banco
const TOLERANCIA_MS = 15 * 60e3;

async function exigir(req, res, { admin = false } = {}) {
  let s;
  try { s = sessao.ler(req); } catch (e) { json(res, 500, { erro: e.message }); return null; }
  if (!s) { json(res, 401, { erro: 'Sessão expirada. Entre de novo.' }); return null; }
  if (s.modo !== 'real') {
    if (admin) { json(res, 403, { erro: 'Só o administrador acessa esta área.' }); return null; }
    return s;
  }
  let p;
  try { p = await politica(s.u); ultima.set(s.u, { p, t: Date.now() }); }
  catch (e) {
    // banco fora do ar: usa a última decisão desta instância (até 15 min) para o painel não cair junto
    const u = ultima.get(s.u);
    if (u && Date.now() - u.t < TOLERANCIA_MS) { p = u.p; console.warn('política do cache por falha no banco:', e.message); }
    else { json(res, e.status || 503, { erro: e.message }); return null; }
  }
  if (!p.permitido) { sessao.apagar(res); json(res, 401, { erro: 'Seu acesso foi bloqueado. Fale com o administrador.' }); return null; }
  s.papel = p.papel;
  if (admin && p.papel !== 'admin') { json(res, 403, { erro: 'Só o administrador acessa esta área.' }); return null; }
  return s;
}
module.exports = { exigir };
