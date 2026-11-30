const { enviarSmtp } = require('./smtp');
// Envio do código de acesso por e-mail.
// Produção: Resend (https://resend.com), variáveis RESEND_API_KEY e EMAIL_REMETENTE.
// Testes locais: EMAIL_MODO=console escreve o código no log do servidor (recusado em produção).
// Alternativa: SMTP_HOST, SMTP_PORTA (465), SMTP_USUARIO, SMTP_SENHA (ex.: Gmail com senha de app); tem prioridade sobre o Resend.
async function enviarCodigo(para, codigo) {
  if (process.env.EMAIL_MODO === 'console' && process.env.VERCEL_ENV !== 'production') {
    console.log(`[codigo] ${para} ${codigo}`);
    return;
  }
  const texto = `Seu código de acesso ao Painel de Carga é ${codigo}.\n\nEle vale por 10 minutos. Se não foi você que pediu, ignore este e-mail.`;
  const html = `<p>Seu código de acesso ao <b>Painel de Carga</b> é:</p><p style="font-size:28px;font-weight:700;letter-spacing:6px">${codigo}</p><p>Ele vale por 10 minutos. Se não foi você que pediu, ignore este e-mail.</p>`;
  // SMTP (ex.: Gmail com senha de app) tem prioridade quando configurado
  if (process.env.SMTP_HOST) {
    const de = process.env.EMAIL_REMETENTE || process.env.SMTP_USUARIO;
    try {
      await enviarSmtp({ host: process.env.SMTP_HOST, porta: +(process.env.SMTP_PORTA || 465), usuario: process.env.SMTP_USUARIO, senha: (process.env.SMTP_SENHA || '').replace(/\s+/g, ''),
        de, para, assunto: `Código de acesso: ${codigo}`, texto, html });
    } catch (e) {
      console.error('smtp falhou:', e.message);
      throw Object.assign(new Error('O servidor de e-mail recusou o envio. Avise o administrador.'), { status: 502 });
    }
    return;
  }
  const chave = process.env.RESEND_API_KEY, de = process.env.EMAIL_REMETENTE;
  if (!chave || !de) throw Object.assign(new Error('Envio de e-mail não configurado no servidor (RESEND_API_KEY e EMAIL_REMETENTE).'), { status: 503 });
  let r;
  try {
    r = await fetch('https://api.resend.com/emails', {
      method: 'POST', headers: { Authorization: `Bearer ${chave}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: de, to: [para], subject: `Código de acesso: ${codigo}`, text: texto,
        html,
      }),
      signal: AbortSignal.timeout(10000),
    });
  } catch { throw Object.assign(new Error('Não consegui enviar o e-mail agora. Tente de novo.'), { status: 502 }); }
  if (!r.ok) {
    console.error('resend falhou:', r.status, (await r.text()).slice(0, 300));
    throw Object.assign(new Error('O serviço de e-mail recusou o envio. Avise o administrador.'), { status: 502 });
  }
}
module.exports = { enviarCodigo };
