// Cliente SMTP mínimo (TLS direto na porta 465, AUTH LOGIN), sem dependências.
// Serve para Gmail (smtp.gmail.com, senha de app), Outlook/Microsoft 365 com SMTP AUTH liberado, etc.
const tls = require('tls');

function enviarSmtp({ host, porta = 465, usuario, senha, de, para, assunto, texto, html }) {
  return new Promise((ok, falha) => {
    const s = tls.connect({ host, port: porta, servername: host });
    s.setTimeout(15000, () => { s.destroy(); falha(new Error('tempo esgotado no SMTP')); });
    s.on('error', falha);
    let buf = '';
    const b64 = x => Buffer.from(x, 'utf8').toString('base64');
    const enderecoDe = (de.match(/<([^>]+)>/) || [, de])[1];
    const limite = 'b' + Date.now().toString(36);
    const msg = [
      `From: ${de.includes('<') ? `=?UTF-8?B?${b64(de.split('<')[0].trim())}?= <${enderecoDe}>` : de}`,
      `To: <${para}>`, `Subject: =?UTF-8?B?${b64(assunto)}?=`, 'MIME-Version: 1.0',
      `Date: ${new Date().toUTCString()}`, `Message-ID: <${Date.now()}.${Math.random().toString(36).slice(2)}@${enderecoDe.split('@')[1]}>`,
      `Content-Type: multipart/alternative; boundary="${limite}"`, '',
      `--${limite}`, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', b64(texto).replace(/.{76}/g, '$&\r\n'),
      `--${limite}`, 'Content-Type: text/html; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', b64(html).replace(/.{76}/g, '$&\r\n'),
      `--${limite}--`, '',
    ].join('\r\n');
    const passos = [
      [null, 220], [`EHLO painel-carga`, 250], ['AUTH LOGIN', 334], [b64(usuario), 334], [b64(senha), 235],
      [`MAIL FROM:<${enderecoDe}>`, 250], [`RCPT TO:<${para}>`, 250], ['DATA', 354], [msg + '\r\n.', 250], ['QUIT', 221],
    ];
    let i = 0;
    const proximo = () => { const [cmd] = passos[i]; if (cmd !== null) s.write(cmd + '\r\n'); };
    s.on('data', d => {
      buf += d.toString('utf8');
      // resposta completa: última linha no formato "NNN texto"
      const linhas = buf.split('\r\n').filter(Boolean);
      if (!linhas.length || !/^\d{3} /.test(linhas.at(-1))) return;
      const cod = +linhas.at(-1).slice(0, 3); buf = '';
      if (cod !== passos[i][1]) {
        s.destroy();
        return falha(new Error(`SMTP respondeu ${cod} no passo ${i === 4 ? 'de senha' : i}: ${linhas.at(-1).slice(0, 160)}`));
      }
      i++;
      if (i >= passos.length) { s.end(); return ok(); }
      proximo();
    });
  });
}
module.exports = { enviarSmtp };
