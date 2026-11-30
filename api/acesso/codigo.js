// POST {email} -> envia um código de 6 dígitos ao e-mail, se ele tiver acesso.
const crypto = require('crypto');
const { json, mesmaOrigem, corpoJson } = require('../_lib/http');
const dados = require('../_lib/dados');
const { normalizar, politica, registrar, hashCodigo, ip } = require('../_lib/acesso');
const { enviarCodigo } = require('../_lib/email');

const VALIDADE_MIN = 10;
const MAX_ENVIOS = 5;          // por e-mail a cada 15 min
const MAX_ENVIOS_IP = 30;      // por IP a cada 15 min

module.exports = async (req, res) => {
  if (req.method !== 'POST') return json(res, 405, { erro: 'use POST' });
  if (!mesmaOrigem(req) || !(req.headers['content-type'] || '').includes('application/json')) return json(res, 403, { erro: 'origem não permitida' });
  const email = normalizar((await corpoJson(req)).email);
  if (!email) return json(res, 400, { erro: 'Informe um e-mail válido.' });
  try {
    const [nE, nI] = await dados.contarEnvios(email, ip(req), Date.now() - 15 * 60e3);
    if (nE >= MAX_ENVIOS || nI >= MAX_ENVIOS_IP) return json(res, 429, { erro: 'Muitos pedidos de código. Espere 15 minutos e tente de novo.' });
    const p = await politica(email);
    if (!p.permitido) {
      await registrar(req, email, 'negado', p.motivo === 'bloqueado' ? 'e-mail bloqueado' : 'fora do domínio e não liberado');
      return json(res, 403, { erro: p.motivo === 'bloqueado'
        ? 'Este e-mail está bloqueado. Fale com o administrador do painel.'
        : 'Este e-mail não tem acesso. Use seu e-mail da Eneva ou peça liberação ao administrador.' });
    }
    await dados.registrarEnvio(email, ip(req));
    const codigo = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
    await dados.salvarCodigo(email, hashCodigo(email, codigo), Date.now() + VALIDADE_MIN * 60e3);
    await enviarCodigo(email, codigo);
    await registrar(req, email, 'codigo_enviado');
    json(res, 200, { ok: true, validade_min: VALIDADE_MIN });
  } catch (e) {
    console.error('codigo falhou:', e.message);
    json(res, e.status || 502, { erro: e.message });
  }
};
