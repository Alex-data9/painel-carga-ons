// Dados do controle de acesso: usuários, regras (liberado/bloqueado), códigos, envios e registro.
// Produção: Supabase (Postgres) pela API REST, com a chave service_role, que só existe no servidor
// (variáveis SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY). As tabelas têm RLS ligado e nenhuma política,
// então a chave pública (anon) não lê nada. Esquema em supabase/esquema.sql.
// Testes locais: ARMAZENAMENTO=memoria guarda tudo na memória do processo (nunca em produção).
const URL_SB = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const CHAVE_SB = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
const memoria = process.env.ARMAZENAMENTO === 'memoria' && process.env.VERCEL_ENV !== 'production';

const erro = m => Object.assign(new Error(m), { status: 503 });

async function rest(metodo, caminho, corpo, extra = {}) {
  if (!URL_SB || !CHAVE_SB) throw erro('Armazenamento não configurado no servidor (SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY).');
  let r;
  try {
    r = await fetch(`${URL_SB}/rest/v1/${caminho}`, {
      method: metodo,
      // chaves novas (sb_secret_...) vão só no cabeçalho apikey; as antigas (JWT service_role) também como Bearer
      headers: { apikey: CHAVE_SB, ...(CHAVE_SB.startsWith('sb_') ? {} : { Authorization: `Bearer ${CHAVE_SB}` }), 'Content-Type': 'application/json', Accept: 'application/json', ...extra },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
      signal: AbortSignal.timeout(8000),
    });
  } catch { throw erro('Não consegui falar com o Supabase.'); }
  const txt = await r.text();
  if (!r.ok) {
    console.error('supabase', metodo, caminho.split('?')[0], r.status, txt.slice(0, 200));
    if (r.status === 401 || r.status === 403) throw erro('O Supabase recusou a chave do servidor. Confira se SUPABASE_SERVICE_ROLE_KEY é a chave secreta (sb_secret_… ou service_role), não a publicável/anon.');
    throw erro(`Supabase respondeu HTTP ${r.status}.`);
  }
  return txt ? JSON.parse(txt) : null;
}
const eq = v => 'eq.' + encodeURIComponent(v);
const upsert = (tabela, linha, chave = 'email') => rest('POST', `${tabela}?on_conflict=${chave}`, linha, { Prefer: 'resolution=merge-duplicates,return=minimal' });

// ---- memória (mesma interface) ----
const M = { usuarios: new Map(), regras: new Map(), codigos: new Map(), envios: [], log: [], minutos: new Map(), programacao: new Map(), inequacoes: new Map(), pdovalDebug: new Map() };

// junta duas listas [[epoch ms, MW], ...] por minuto (a nova vence) e ordena
const juntarMinutos = (a, b) => [...new Map([...(a || []), ...(b || [])].map(([t, v]) => [t, [t, v]])).values()].sort((x, y) => x[0] - y[0]);

const supabase = {
  async regra(email) { return (await rest('GET', `painel_regras?select=regra&email=${eq(email)}`))[0]?.regra || null; },
  async regras() { return rest('GET', 'painel_regras?select=email,regra,por,em&order=email'); },
  async definirRegra(email, regra, por) { return upsert('painel_regras', { email, regra, por, em: new Date().toISOString() }); },
  async apagarRegra(email) { return rest('DELETE', `painel_regras?email=${eq(email)}`); },
  async contarEnvios(email, ip, desde) {
    const iso = encodeURIComponent(new Date(desde).toISOString());
    const [a, b] = await Promise.all([rest('GET', `painel_envios?select=id&email=${eq(email)}&em=gte.${iso}&limit=100`), rest('GET', `painel_envios?select=id&ip=${eq(ip)}&em=gte.${iso}&limit=100`)]);
    return [a.length, b.length];
  },
  async registrarEnvio(email, ip) { return rest('POST', 'painel_envios', { email, ip }, { Prefer: 'return=minimal' }); },
  async salvarCodigo(email, hash, expira) { return upsert('painel_codigos', { email, hash, tentativas: 0, expira: new Date(expira).toISOString() }); },
  async lerCodigo(email) { const c = (await rest('GET', `painel_codigos?select=hash,tentativas,expira&email=${eq(email)}`))[0]; return c ? { ...c, expira: Date.parse(c.expira) } : null; },
  async errouCodigo(email, tentativas) { return rest('PATCH', `painel_codigos?email=${eq(email)}`, { tentativas }, { Prefer: 'return=minimal' }); },
  // reserva a tentativa n+1 só se ninguém mudou o contador (evita várias tentativas em paralelo)
  async consumirTentativa(email, n) {
    const r = await rest('PATCH', `painel_codigos?email=${eq(email)}&tentativas=eq.${Number(n)}`, { tentativas: Number(n) + 1 }, { Prefer: 'return=representation' });
    return Array.isArray(r) && r.length === 1;
  },
  async apagarCodigo(email) { return rest('DELETE', `painel_codigos?email=${eq(email)}`); },
  async usuario(email) { return (await rest('GET', `painel_usuarios?select=*&email=${eq(email)}`))[0] || null; },
  async salvarUsuario(u) { return upsert('painel_usuarios', u); },
  async usuarios() { return rest('GET', 'painel_usuarios?select=*&order=ultimo.desc.nullslast&limit=1000'); },
  async evento(e) { return rest('POST', 'painel_log', e, { Prefer: 'return=minimal' }); },
  async log(n = 200) { return rest('GET', `painel_log?select=t,email,tipo,detalhe,ip&order=t.desc&limit=${n}`); },
  // histórico da carga em tempo real (o ONS só publica o minuto a minuto do dia de hoje)
  async lerProgramacao(dia) { return (await rest('GET', `painel_programacao?select=dados&dia=${eq(dia)}`))[0]?.dados || null; },
  // só a MMGD programada de vários dias (período): { dia: {AM: [48], ...} }
  async lerMmgdProgramada(ini, fim) {
    const l = await rest('GET', `painel_programacao?select=dia,mmgd:dados->mmgd&dia=gte.${encodeURIComponent(ini)}&dia=lte.${encodeURIComponent(fim)}`);
    return Object.fromEntries((l || []).filter(x => x.mmgd).map(x => [x.dia, x.mmgd]));
  },
  // Validação Elétrica (inequações): linhas {dia, inequacao, hora, valor, lim_inf, lim_sup, perc}
  async lerInequacoes(ini, fim) {
    const out = [];
    for (let de = 0; ; de += 1000) {   // o PostgREST devolve no máximo 1000 por vez
      const l = await rest('GET', `painel_inequacoes?select=dia,inequacao,hora,valor,lim_inf,lim_sup,perc&dia=gte.${encodeURIComponent(ini)}&dia=lte.${encodeURIComponent(fim)}&order=dia,inequacao,hora&limit=1000&offset=${de}`);
      out.push(...(l || [])); if (!l || l.length < 1000) return out;
    }
  },
  async diasComInequacoes(dias) {
    if (!dias.length) return [];
    const l = await rest('GET', `painel_inequacoes?select=dia&dia=in.(${dias.map(encodeURIComponent).join(',')})&limit=1000`);
    return [...new Set(l.map(x => x.dia))];
  },
  async lerPdovalDebug(dia) { const l = await rest('GET', `painel_pdoval_debug?select=status,atualizado&dia=eq.${encodeURIComponent(dia)}`); return l[0] || null; },
  async salvarPdovalDebug(dia, registro) { await rest('POST', 'painel_pdoval_debug?on_conflict=dia', { dia, ...registro, atualizado: new Date().toISOString() }, { Prefer: 'resolution=merge-duplicates,return=minimal' }); },
  async salvarInequacoes(linhas) {
    const agora = new Date().toISOString();
    for (let i = 0; i < linhas.length; i += 1000) await rest('POST', 'painel_inequacoes?on_conflict=dia,inequacao,hora', linhas.slice(i, i + 1000).map(l => ({ ...l, atualizado: agora })), { Prefer: 'resolution=merge-duplicates,return=minimal' });
  },
  async salvarProgramacao(dia, d) { return upsert('painel_programacao', { dia, dados: d, atualizado: new Date().toISOString() }, 'dia'); },
  async lerMinutos(area, dia) { return (await rest('GET', `painel_carga_minuto?select=pontos&area=${eq(area)}&dia=${eq(dia)}`))[0]?.pontos || null; },
  async salvarMinutos(area, dia, pontos) {
    const todos = juntarMinutos(await this.lerMinutos(area, dia), pontos);
    return upsert('painel_carga_minuto', { area, dia, pontos: todos, atualizado: new Date().toISOString() }, 'area,dia');
  },
};

const local = {
  async regra(email) { return M.regras.get(email)?.regra || null; },
  async regras() { return [...M.regras.values()].sort((a, b) => a.email.localeCompare(b.email)); },
  async definirRegra(email, regra, por) { M.regras.set(email, { email, regra, por, em: new Date().toISOString() }); },
  async apagarRegra(email) { M.regras.delete(email); },
  async contarEnvios(email, ip, desde) { const r = M.envios.filter(e => e.em >= desde); return [r.filter(e => e.email === email).length, r.filter(e => e.ip === ip).length]; },
  async registrarEnvio(email, ip) { M.envios.push({ email, ip, em: Date.now() }); },
  async salvarCodigo(email, hash, expira) { M.codigos.set(email, { hash, tentativas: 0, expira }); },
  async lerCodigo(email) { const c = M.codigos.get(email); return c ? { ...c } : null; },
  async errouCodigo(email, tentativas) { const c = M.codigos.get(email); if (c) c.tentativas = tentativas; },
  async consumirTentativa(email, n) { const c = M.codigos.get(email); if (!c || c.tentativas !== n) return false; c.tentativas = n + 1; return true; },
  async apagarCodigo(email) { M.codigos.delete(email); },
  async usuario(email) { return M.usuarios.has(email) ? { ...M.usuarios.get(email) } : null; },
  async salvarUsuario(u) { M.usuarios.set(u.email, { ...u }); },
  async usuarios() { return [...M.usuarios.values()].sort((a, b) => String(b.ultimo).localeCompare(String(a.ultimo))); },
  async evento(e) { M.log.unshift({ t: new Date().toISOString(), ...e }); M.log.length = Math.min(M.log.length, 1000); },
  async log(n = 200) { return M.log.slice(0, n); },
  async lerProgramacao(dia) { return M.programacao.get(dia) || null; },
  async salvarProgramacao(dia, d) { M.programacao.set(dia, d); },
  async lerInequacoes(ini, fim) { return [...M.inequacoes.values()].filter(l => l.dia >= ini && l.dia <= fim).sort((a, b) => (a.dia + a.inequacao + a.hora).localeCompare(b.dia + b.inequacao + b.hora)); },
  async diasComInequacoes(dias) { return [...new Set([...M.inequacoes.values()].map(l => l.dia).filter(d => dias.includes(d)))]; },
  async lerPdovalDebug(dia) { return M.pdovalDebug.get(dia) || null; },
  async salvarPdovalDebug(dia, registro) { M.pdovalDebug.set(dia, { ...registro, atualizado: new Date().toISOString() }); },
  async salvarInequacoes(linhas) { for (const l of linhas) M.inequacoes.set(l.dia + '|' + l.inequacao + '|' + l.hora, { ...l }); },
  async lerMmgdProgramada(ini, fim) { return Object.fromEntries([...M.programacao].filter(([d, x]) => d >= ini && d <= fim && x?.mmgd).map(([d, x]) => [d, x.mmgd])); },
  async lerMinutos(area, dia) { return M.minutos.get(area + dia) || null; },
  async salvarMinutos(area, dia, pontos) { M.minutos.set(area + dia, juntarMinutos(M.minutos.get(area + dia), pontos)); },
};

module.exports = memoria ? local : supabase;
