// POST {email, codigo} -> confere o código e abre a sessão do painel.
const crypto = require('crypto');
const sessao = require('../_lib/sessao');
const { json, mesmaOrigem, corpoJson } = require('../_lib/http');
const dados = require('../_lib/dados');
const { normalizar, politica, registrar, hashCodigo } = require('../_lib/acesso');

const MAX_TENTATIVAS = 5;

module.exports = async (req, res) => {
  if (req.method !== 'POST') return json(res, 405, { erro: 'use POST' });
  if (!mesmaOrigem(req) || !(req.headers['content-type'] || '').includes('application/json')) return json(res, 403, { erro: 'origem não permitida' });
  const b = await corpoJson(req);
  const email = normalizar(b.email), codigo = String(b.codigo || '').replace(/\D/g, '');
  if (!email || codigo.length !== 6) return json(res, 400, { erro: 'Informe o código de 6 dígitos.' });
  try {
    const c = await dados.lerCodigo(email);
    if (!c || c.expira < Date.now()) { if (c) await dados.apagarCodigo(email); return json(res, 400, { erro: 'Código expirado ou já usado. Peça um novo.' }); }
    if (c.tentativas >= MAX_TENTATIVAS) { await dados.apagarCodigo(email); return json(res, 400, { erro: 'Código expirado ou já usado. Peça um novo.' }); }
    // conta a tentativa ANTES de conferir, de forma atômica: pedidos em paralelo não ganham tentativas extras
    if (!(await dados.consumirTentativa(email, c.tentativas))) return json(res, 429, { erro: 'Muitas tentativas ao mesmo tempo. Tente de novo.' });
    const certo = crypto.timingSafeEqual(Buffer.from(c.hash, 'hex'), Buffer.from(hashCodigo(email, codigo), 'hex'));
    if (!certo) {
      const n = c.tentativas + 1;
      if (n >= MAX_TENTATIVAS) await dados.apagarCodigo(email);
      await registrar(req, email, 'codigo_errado', `tentativa ${n}`);
      return json(res, 401, { erro: n >= MAX_TENTATIVAS ? 'Código errado muitas vezes. Peça um novo.' : `Código incorreto. Restam ${MAX_TENTATIVAS - n} tentativas.` });
    }
    await dados.apagarCodigo(email);
    const p = await politica(email);   // pode ter sido bloqueado entre o envio e a entrada
    if (!p.permitido) { await registrar(req, email, 'negado', 'bloqueado após pedir o código'); return json(res, 403, { erro: 'Este e-mail está bloqueado. Fale com o administrador do painel.' }); }
    const agora = new Date().toISOString();
    const antes = await dados.usuario(email);
    await dados.salvarUsuario({ email, criado: antes?.criado || agora, ultimo: agora, acessos: (antes?.acessos || 0) + 1, origem: p.origem });
    await registrar(req, email, 'entrada', antes ? '' : 'primeiro acesso, conta criada');
    sessao.gravar(res, { modo: 'real', u: email, criada: Math.floor(Date.now() / 1000) });
    json(res, 200, { ok: true, papel: p.papel });
  } catch (e) {
    console.error('entrar falhou:', e.message);
    json(res, e.status || 502, { erro: e.message });
  }
};
