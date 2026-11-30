const { json } = require('./_lib/http');
const { exigir } = require('./_lib/guarda');
const { REGIOES, PADRAO } = require('./_lib/regioes');

module.exports = async (req, res) => {
  const cab = req.headers.cookie || '';
  if (!/ons_sess0=/.test(cab)) return json(res, 200, { logado: false, demo: process.env.DEMO_HABILITADA !== '0' });
  // responde 200 com logado:false em vez de 401 para a tela de login não mostrar erro
  const mudo = { statusCode: 200, setHeader: res.setHeader.bind(res), end: () => {} };   // repassa só o cookie apagado
  const s = await exigir(req, mudo);
  if (!s) return json(res, 200, { logado: false, demo: process.env.DEMO_HABILITADA !== '0' });
  json(res, 200, {
    logado: true, modo: s.modo, usuario: s.u, papel: s.papel || 'demo',
    regioes: Object.entries(REGIOES).map(([id, r]) => ({ id, nome: r.nome })), padrao: PADRAO,
  });
};
