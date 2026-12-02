// Programação simulada para a demonstração (mesmo formato de programacao.js)
const sol = p => { const h = (p - .5) / 2; return h > 6 && h < 18 ? Math.sin((h - 6) / 12 * Math.PI) : 0; };
const forma = p => { const h = p / 2; return 0.85 + 0.1 * Math.sin((h - 9) / 24 * 2 * Math.PI); };
const serie = (base, f = forma) => Array.from({ length: 48 }, (_, i) => Math.round(base * f(i + 1) * 10) / 10);
function simulada(dia) {
  return {
    dia, publicado: null, simulada: true,
    mmgd: { AM: serie(180, sol), AP: serie(110, sol), RR: serie(80, sol) },
    usinas: [
      { nome: 'Térmica A (simulada)', cod: 'SIMTA', estado: 'AM', tipo: 'Termica', modalidade: 'TIPO I', v: serie(480) },
      { nome: 'Hidrelétrica B (simulada)', cod: 'SIMHB', estado: 'AM', tipo: 'Hidraulica', modalidade: 'TIPO I', v: serie(170) },
      { nome: 'Térmica C (simulada)', cod: 'SIMTC', estado: 'AM', tipo: 'Termica', modalidade: 'TIPO I', v: serie(110) },
      { nome: 'Térmica D (simulada)', cod: 'SIMTD', estado: 'RR', tipo: 'Termica', modalidade: 'TIPO I', v: serie(90) },
      { nome: 'Hidrelétrica E (simulada)', cod: 'SIMHE', estado: 'AP', tipo: 'Hidraulica', modalidade: 'TIPO I', v: serie(60) },
      { nome: 'Solar F (simulada)', cod: 'SIMSF', estado: 'RR', tipo: 'Solar', modalidade: 'TIPO III', v: serie(20, sol) },
    ],
  };
}
module.exports = { simulada };
