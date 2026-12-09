// Acesso ao portal SINtegre (SharePoint do ONS) sem navegador, para baixar produtos publicados em PDF
// (ex.: PDO-VAL, Validação Elétrica da Programação: VAL_PDES_AAAAMMDD.pdf).
// O portal manda para a tela de login própria do ONS ("Nome de usuário ou e-mail" + "Senha"); o servidor
// segue os redirecionamentos guardando os cookies, preenche esse formulário com a conta de serviço
// (SINTEGRE_USUARIO/SINTEGRE_SENHA ou, se não houver, ONS_USUARIO/ONS_SENHA, só em variáveis de ambiente)
// e reenvia os formulários automáticos de volta ao portal (SAML/OIDC). Não usa o login Microsoft.
// Proteções: depois de uma senha recusada, fica 30 min sem tentar (para não bloquear a conta); nenhum passo
// registrado guarda cookie, senha ou corpo de resposta, só host, caminho e status.
const PORTAL = (process.env.SINTEGRE_URL || 'https://sintegre.ons.org.br').replace(/\/+$/, '');
const conta = () => ({
  usuario: (process.env.SINTEGRE_USUARIO || process.env.ONS_USUARIO || '').trim(),
  senha: process.env.SINTEGRE_SENHA || process.env.ONS_SENHA || '',
});
let jar = [];              // [{nome, valor, dominio}] (sessão desta instância)
let pausaAte = 0;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// tira do texto de diagnóstico o usuário da conta (e a parte antes do @), se a página mostrar
function ocultarConta(t) {
  const u = conta().usuario; if (!u) return t;
  for (const x of [u, u.split('@')[0]].filter(v => v.length >= 3)) t = t.split(x).join('[conta]');
  return t.replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[e-mail]');
}
const erro = (m, status = 502) => Object.assign(new Error(m), { status });
function guardarCookies(url, r) {
  const host = new URL(url).hostname;
  const lista = typeof r.headers.getSetCookie === 'function' ? r.headers.getSetCookie() : [];
  for (const c of lista) {
    const [par, ...attrs] = c.split(';');
    const i = par.indexOf('='); if (i < 1) continue;
    const nome = par.slice(0, i).trim(), valor = par.slice(i + 1).trim();
    const dom = (attrs.map(a => a.trim()).find(a => /^domain=/i.test(a)) || '').replace(/^domain=\.?/i, '').toLowerCase() || host;
    const expirou = attrs.some(a => /^max-age=0$/i.test(a.trim()) || (/^expires=/i.test(a.trim()) && Date.parse(a.trim().slice(8)) < Date.now()));
    jar = jar.filter(x => !(x.nome === nome && x.dominio === dom));
    if (!expirou) jar.push({ nome, valor, dominio: dom });
  }
}
const cookiesPara = url => { const h = new URL(url).hostname; return jar.filter(c => h === c.dominio || h.endsWith('.' + c.dominio)).map(c => `${c.nome}=${c.valor}`).join('; '); };

// um pedido HTTP, sem seguir redirecionamento (para guardar os cookies de cada salto)
async function pedido(url, { metodo = 'GET', corpo, passos, rotulo, ms = 12000 } = {}) {
  const headers = { 'User-Agent': UA, Accept: 'text/html,application/pdf,*/*', 'Accept-Language': 'pt-BR,pt;q=0.9' };
  const ck = cookiesPara(url); if (ck) headers.Cookie = ck;
  if (corpo) headers['Content-Type'] = 'application/x-www-form-urlencoded';
  let r;
  try { r = await fetch(url, { method: metodo, headers, body: corpo, redirect: 'manual', signal: AbortSignal.timeout(ms) }); }
  catch (e) { passos?.push({ passo: rotulo, host: new URL(url).hostname, erro: e.name }); throw erro(`Não consegui falar com ${new URL(url).hostname} (${e.name}).`); }
  guardarCookies(url, r);
  const u = new URL(url);
  passos?.push({ passo: rotulo, metodo, host: u.hostname, caminho: u.pathname.slice(0, 80), status: r.status, tipo: (r.headers.get('content-type') || '').split(';')[0] });
  return r;
}

// entidades HTML (inclui as numéricas &#13; &#x2F;, comuns no token WS-Fed/SAML); &amp; por último
const ent = s => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, '\u00a0').replace(/&amp;/g, '&');
const attr = (tag, n) => { const m = new RegExp(`\\b${n}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag); return m ? ent(m[2] ?? m[3] ?? m[4] ?? '') : null; };
// formulários da página: [{acao, metodo, campos: [{nome, tipo, valor}]}]
function formularios(html, base) {
  const out = [];
  for (const m of html.matchAll(/<form\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/form>/gi)) {
    const acao = new URL(attr(m[1], 'action') || base, base).href;
    const campos = [...m[2].matchAll(/<input\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)].map(i => ({ nome: attr(i[0], 'name'), tipo: (attr(i[0], 'type') || 'text').toLowerCase(), valor: attr(i[0], 'value') ?? '' }))
      .concat([...m[2].matchAll(/<textarea\b([^>]*)>([\s\S]*?)<\/textarea>/gi)].map(t => ({ nome: attr(t[1], 'name'), tipo: 'textarea', valor: ent(t[2]) })))
      .filter(c => c.nome);
    out.push({ acao, metodo: (attr(m[1], 'method') || 'GET').toUpperCase(), campos });
  }
  return out;
}

// destino de uma página que redireciona sozinha: <meta http-equiv=refresh>, location = '...' no script ou o link "aqui"
function redirecionamento(html, base, origem) {
  const abs = u => { try { const x = new URL(ent(u.replace(/\\\//g, '/')), base); return /^https?:$/.test(x.protocol) ? x.href : null; } catch { return null; } };
  const cands = [];
  const meta = /<meta[^>]+http-equiv\s*=\s*["']?refresh["']?[^>]*>/i.exec(html);
  if (meta) { const c = attr(meta[0], 'content') || ''; const m = /url\s*=\s*['"]?([^'";]+)/i.exec(c); if (m) cands.push(abs(m[1])); }
  for (const m of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi))
    for (const j of m[1].matchAll(/(?:window\.|document\.|top\.|self\.)?location(?:\.href)?\s*=\s*["']([^"']+)["']|location\.(?:replace|assign)\(\s*["']([^"']+)["']/g)) cands.push(abs(j[1] || j[2]));
  const ok = [...new Set(cands.filter(Boolean))];
  const host = origem ? new URL(origem).hostname : '';
  return ok.find(u => new URL(u).hostname === host) || ok.find(u => /_trust|wresult|returnurl|wreply|SAML/i.test(u)) || ok[0] || null;
}

// esqueleto da página para diagnóstico: sem valores de campos, textos de script curtos e sem tokens longos
function esqueleto(html) {
  return html.replace(/(\bvalue\s*=\s*)("[^"]*"|'[^']*')/gi, (_, a, v) => `${a}"[${v.length - 2}]"`)
    .replace(/(<textarea\b[^>]*>)([\s\S]*?)(<\/textarea>)/gi, (_, a, v, b) => `${a}[${v.length}]${b}`)
    .replace(/[A-Za-z0-9+\/=_\-.%]{60,}/g, m => `[${m.length}]`)
    .replace(/<style[\s\S]*?<\/style>/gi, '<style/>').replace(/\s+/g, ' ').slice(0, 3000);
}

// segue o fluxo a partir de url até chegar a uma resposta final (PDF ou página do portal)
async function navegar(url, passos, { podeLogar = true } = {}) {
  let atual = url, metodo = 'GET', corpo, logou = false;
  const vistos = new Map();
  for (let salto = 0; salto < 25; salto++) {
    const r = await pedido(atual, { metodo, corpo, passos, rotulo: `salto ${salto + 1}` });
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) {
      atual = new URL(r.headers.get('location'), atual).href; metodo = 'GET'; corpo = undefined; r.body?.cancel?.(); continue;
    }
    const tipo = r.headers.get('content-type') || '';
    if (!tipo.includes('html')) return { r, url: atual, logou };
    const html = await r.text();
    const forms = formularios(html, atual);
    const login = forms.find(f => f.campos.some(c => c.tipo === 'password'));
    if (login) {
      if (logou) { pausaAte = Date.now() + 30 * 60e3; throw erro('O ONS recusou o usuário ou a senha do SINtegre. Novas tentativas pausadas por 30 min para não bloquear a conta.', 401); }
      if (!podeLogar) throw erro('O portal pediu login.', 401);
      const { usuario, senha } = conta();
      if (!usuario || !senha) throw erro('Conta do SINtegre não configurada (SINTEGRE_USUARIO/SINTEGRE_SENHA ou ONS_USUARIO/ONS_SENHA).', 503);
      if (Date.now() < pausaAte) throw erro('Login no SINtegre em pausa após senha recusada; tente mais tarde.', 429);
      const pw = login.campos.find(c => c.tipo === 'password');
      const us = login.campos.find(c => /^(username|user|login|email|usuario|loginfmt|j_username)$/i.test(c.nome)) || login.campos.find(c => ['text', 'email'].includes(c.tipo));
      if (!us) throw erro('Formato inesperado na tela de login do ONS (campo de usuário não encontrado).');
      const p = new URLSearchParams();
      for (const c of login.campos) if (!['submit', 'button', 'checkbox', 'password'].includes(c.tipo) && c !== us) p.append(c.nome, c.valor);
      p.append(us.nome, usuario); p.append(pw.nome, senha);
      passos.push({ passo: 'login', host: new URL(login.acao).hostname, campos: login.campos.map(c => c.nome).join(',') });
      atual = login.acao; metodo = 'POST'; corpo = p.toString(); logou = true; continue;
    }
    // formulário que o navegador enviaria sozinho (volta do login: SAMLResponse, wresult, code, id_token...)
    const auto = forms.find(f => f.metodo === 'POST' && f.campos.some(c => /^(SAMLResponse|wresult|wa|code|id_token|state|RelayState)$/i.test(c.nome)));
    if (auto) {
      passos.push({ passo: 'formulário de retorno do login', host: new URL(auto.acao).hostname, caminho: new URL(auto.acao).pathname.slice(0, 80), campos: auto.campos.map(c => `${c.nome}:${c.tipo}:${c.valor.length}`).join(',') });
      const p = new URLSearchParams(); for (const c of auto.campos) if (c.tipo !== 'submit') p.append(c.nome, c.valor);
      atual = auto.acao; metodo = 'POST'; corpo = p.toString(); continue;
    }
    // formulário que o script da página envia sozinho (ex.: FormRedirect do ONS: POST vazio para a mesma página)
    const porScript = /\.submit\s*\(\s*\)/.test(html) && forms.find(f => !f.campos.some(c => ['text', 'email', 'password'].includes(c.tipo)));
    if (porScript && (vistos.get('script:' + porScript.acao) || 0) < 2) {
      vistos.set('script:' + porScript.acao, (vistos.get('script:' + porScript.acao) || 0) + 1);
      const p = new URLSearchParams(); for (const c of porScript.campos) if (c.tipo !== 'submit') p.append(c.nome, c.valor);
      passos.push({ passo: 'formulário enviado pelo script da página', metodo: porScript.metodo, host: new URL(porScript.acao).hostname, caminho: new URL(porScript.acao).pathname.slice(0, 80), campos: porScript.campos.map(c => c.nome).join(',') });
      if (porScript.metodo === 'POST') { atual = porScript.acao; metodo = 'POST'; corpo = p.toString(); }
      else { const u = new URL(porScript.acao); for (const [k, v] of p) u.searchParams.set(k, v); atual = u.href; metodo = 'GET'; corpo = undefined; }
      continue;
    }
    // página "Aguarde... redirecionando" que o navegador seguiria por meta refresh ou JavaScript
    const destino = redirecionamento(html, atual, url);
    if (destino && vistos.get(destino) !== true) {
      vistos.set(destino, true);
      passos.push({ passo: 'redirecionamento da página', de: new URL(atual).pathname.slice(0, 60), host: new URL(destino).hostname, caminho: new URL(destino).pathname.slice(0, 80), esqueleto: ocultarConta(esqueleto(html)) });
      atual = destino; metodo = 'GET'; corpo = undefined; continue;
    }
    // um formulário sem campos de usuário (o navegador o envia sozinho) numa página de redirecionamento
    const so = forms.length === 1 && !forms[0].campos.some(c => ['text', 'email', 'password'].includes(c.tipo)) && /redirecion|redirect|aguarde/i.test(html) ? forms[0] : null;
    if (so && !vistos.has('form:' + so.acao)) {
      vistos.set('form:' + so.acao, true);
      const p = new URLSearchParams(); for (const c of so.campos) if (c.tipo !== 'submit') p.append(c.nome, c.valor);
      passos.push({ passo: 'formulário da página de redirecionamento', metodo: so.metodo, host: new URL(so.acao).hostname, caminho: new URL(so.acao).pathname.slice(0, 80), campos: so.campos.map(c => c.nome).join(',') });
      if (so.metodo === 'POST') { atual = so.acao; metodo = 'POST'; corpo = p.toString(); }
      else { const u = new URL(so.acao); for (const [k, v] of p) u.searchParams.set(k, v); atual = u.href; metodo = 'GET'; corpo = undefined; }
      continue;
    }
    return { r, url: atual, html, logou };
  }
  throw erro('Redirecionamentos demais no SINtegre.');
}

// baixa um arquivo de produto: devolve Buffer do PDF ou null se não publicado
async function baixarProduto(caminho, passos = []) {
  const url = `${PORTAL}/sites/9/51/_layouts/download.aspx?SourceUrl=${encodeURIComponent(caminho)}`;
  for (let tentativa = 0; tentativa < 2; tentativa++) {
    const { r, html, logou, url: atual } = await navegar(url, passos);
    const tipo = r.headers.get('content-type') || '';
    if (!html) {
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.subarray(0, 5).toString() === '%PDF-') { passos.push({ passo: 'pdf', bytes: buf.length }); return buf; }
      if (r.status === 404) return null;
      throw erro(`Resposta inesperada do SINtegre (${r.status}, ${tipo}).`);
    }
    // o que veio no lugar do PDF (sem valores de campos: só título, texto visível e nomes dos campos)
    const visivel = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    passos.push({ passo: 'html no lugar do PDF', status: r.status, url: new URL(atual).hostname + new URL(atual).pathname.slice(0, 80), logou,
      titulo: (/<title>([^<]*)/i.exec(html)?.[1] || '').trim().slice(0, 80), texto: ocultarConta(visivel.slice(0, 300)),
      esqueleto: ocultarConta(esqueleto(html)),
      formularios: formularios(html, atual).map(f => `${f.metodo} ${new URL(f.acao).pathname.slice(0, 60)} [${f.campos.map(c => c.nome + ':' + c.tipo).join(',').slice(0, 200)}]`).slice(0, 4) });
    if (r.status === 404 || /não foi encontrad|does not exist|não existe|cannot be found|não pode ser encontrad/i.test(visivel)) { passos.push({ passo: 'sem arquivo', status: r.status }); return null; }
    if (!logou && tentativa === 0) { jar = []; continue; }   // pode ser sessão velha: limpa e entra de novo
    return null;   // com login novo e ainda sem PDF: o portal não tem o arquivo desse dia (como no script do PC)
  }
}

module.exports = { baixarProduto, navegar, PORTAL, _zerar: () => { jar = []; pausaAte = 0; } };
