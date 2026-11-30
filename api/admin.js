// Administração do acesso (só administradores).
// GET  -> usuários, regras (liberados e bloqueados) e últimos registros de acesso.
// POST {acao: 'liberar'|'bloquear'|'desbloquear'|'retirar', email}
const { json, mesmaOrigem, corpoJson } = require('./_lib/http');
const { exigir } = require('./_lib/guarda');
const dados = require('./_lib/dados');
const { ADMINS, DOMINIOS, normalizar, ehAdmin, registrar } = require('./_lib/acesso');

async function estado() {
  const [usuarios, regras, log] = await Promise.all([dados.usuarios(), dados.regras(), dados.log(200)]);
  return { usuarios, regras, admins: ADMINS, dominios: DOMINIOS, log };
}

module.exports = async (req, res) => {
  const s = await exigir(req, res, { admin: true }); if (!s) return;
  try {
    if (req.method === 'GET') return json(res, 200, await estado());
    if (req.method !== 'POST') return json(res, 405, { erro: 'use GET ou POST' });
    if (!mesmaOrigem(req) || !(req.headers['content-type'] || '').includes('application/json')) return json(res, 403, { erro: 'origem não permitida' });
    const b = await corpoJson(req), email = normalizar(b.email);
    if (!email) return json(res, 400, { erro: 'Informe um e-mail válido.' });
    if (ehAdmin(email) && b.acao === 'bloquear') return json(res, 400, { erro: 'Administradores não podem ser bloqueados por aqui (mude ADMIN_EMAILS na Vercel).' });
    if (b.acao === 'liberar') await dados.definirRegra(email, 'liberado', s.u);
    else if (b.acao === 'bloquear') await dados.definirRegra(email, 'bloqueado', s.u);
    else if (b.acao === 'desbloquear' || b.acao === 'retirar') await dados.apagarRegra(email);
    else return json(res, 400, { erro: 'Ação inválida.' });
    await registrar(req, s.u, 'admin_' + b.acao, email);
    json(res, 200, await estado());
  } catch (e) {
    console.error('admin falhou:', e.message);
    json(res, e.status || 502, { erro: e.message });
  }
};
