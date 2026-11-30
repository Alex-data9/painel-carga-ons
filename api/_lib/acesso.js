// Regras de acesso ao painel.
// - Administradores (ADMIN_EMAILS) sempre entram e podem liberar ou bloquear e-mails.
// - E-mail bloqueado nunca entra.
// - E-mail liberado pelo administrador entra (serve para quem não é do domínio).
// - Qualquer e-mail dos domínios em DOMINIOS_PERMITIDOS entra e ganha conta na primeira vez.
// O e-mail só vale depois de confirmado pelo código enviado a ele (ver api/acesso/*).
const crypto = require('crypto');
const dados = require('./dados');

const lista = v => String(v || '').split(/[,;\s]+/).map(x => x.trim().toLowerCase()).filter(Boolean);
const ADMINS = lista(process.env.ADMIN_EMAILS);   // definido só na Vercel / .env.local
const DOMINIOS = lista(process.env.DOMINIOS_PERMITIDOS || 'eneva.com.br');

function normalizar(email) {
  const e = String(email || '').trim().toLowerCase();
  return e.length <= 254 && /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(e) ? e : null;
}
const ehAdmin = e => ADMINS.includes(e);

// -> { permitido, papel: 'admin'|'usuario', origem: 'admin'|'liberado'|'dominio', motivo }
async function politica(email) {
  if (ehAdmin(email)) return { permitido: true, papel: 'admin', origem: 'admin' };
  const r = await dados.regra(email);
  if (r === 'bloqueado') return { permitido: false, motivo: 'bloqueado' };
  if (r === 'liberado') return { permitido: true, papel: 'usuario', origem: 'liberado' };
  if (DOMINIOS.includes(email.split('@')[1])) return { permitido: true, papel: 'usuario', origem: 'dominio' };
  return { permitido: false, motivo: 'fora_do_dominio' };
}

function ip(req) { return String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim().slice(0, 45); }

async function registrar(req, email, tipo, detalhe = '') {
  try { await dados.evento({ email, tipo, detalhe, ip: ip(req) }); } catch (e) { console.error('registro falhou:', e.message); }
}

function hashCodigo(email, codigo) {
  return crypto.createHmac('sha256', process.env.SESSION_SECRET || '').update(email + ':' + codigo).digest('hex');
}

module.exports = { ADMINS, DOMINIOS, normalizar, ehAdmin, politica, registrar, hashCodigo, ip };
