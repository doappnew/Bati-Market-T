// Visuels illustrés générés (aucune photo externe n'est téléchargeable depuis le serveur).
// Les vraies photos se téléversent depuis l'admin (Produits → Images).
const GLYPHS = {
  'gros-oeuvre': '<rect x="70" y="110" width="60" height="30" rx="3"/><rect x="140" y="110" width="60" height="30" rx="3"/><rect x="105" y="75" width="60" height="30" rx="3"/><rect x="175" y="75" width="60" height="30" rx="3" opacity=".6"/><rect x="35" y="75" width="60" height="30" rx="3" opacity=".6"/>',
  plomberie: '<path d="M60 95h90v-25h30v70h-30v-25H60z"/><circle cx="195" cy="105" r="12" fill="none" stroke="#fff" stroke-width="6"/><rect x="45" y="85" width="22" height="30" rx="4"/>',
  electricite: '<path d="M150 50 105 125h38l-14 45 55-85h-40z"/>',
  couverture: '<path d="M40 130 150 60l110 70z"/><path d="M60 138h180v18H60z" opacity=".6"/>',
  menuiserie: '<rect x="100" y="55" width="100" height="125" rx="4"/><rect x="115" y="70" width="70" height="45" rx="2" fill="none" stroke="#fff" stroke-width="5"/><circle cx="185" cy="140" r="7" fill="#fff"/>',
  finitions: '<rect x="85" y="65" width="90" height="38" rx="6"/><rect x="170" y="78" width="45" height="12"/><rect x="95" y="108" width="14" height="60" rx="5"/>',
  outillage: '<rect x="70" y="60" width="150" height="26" rx="8" transform="rotate(30 150 100)"/><rect x="138" y="95" width="26" height="85" rx="8" transform="rotate(30 150 100)"/>',
  'equipements-de-chantier': '<path d="M70 135a80 70 0 0 1 160 0z"/><rect x="60" y="135" width="180" height="16" rx="6"/><rect x="140" y="62" width="20" height="45" rx="5" opacity=".6"/>',
  'quincaillerie-generale': '<circle cx="110" cy="105" r="28"/><circle cx="110" cy="105" r="10" fill="#fff"/><rect x="150" y="92" width="85" height="26" rx="6"/><path d="M150 92v26" stroke="#fff" stroke-width="4"/>',
  'machines-et-equipements': '<rect x="65" y="80" width="170" height="80" rx="10"/><rect x="85" y="60" width="50" height="20"/><circle cx="105" cy="125" r="16" fill="#fff"/><rect x="150" y="105" width="65" height="14" rx="4" fill="#fff"/>',
};
const PALETTE = { 'gros-oeuvre': ['#1d3f7a', '#3a6bc4'], plomberie: ['#0b6e8a', '#2fb4d6'], electricite: ['#c2410c', '#f59e0b'], couverture: ['#7c2d12', '#c2552a'],
  menuiserie: ['#6b4423', '#b07a45'], finitions: ['#5b21b6', '#8b5cf6'], outillage: ['#1f2937', '#4b5563'], 'equipements-de-chantier': ['#b45309', '#f59e0b'],
  'quincaillerie-generale': ['#374151', '#6b7280'], 'machines-et-equipements': ['#0f172a', '#1d4ed8'] };

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function wrapText(t, n = 26) { const w = String(t).split(' '); const lines = []; let cur = '';
  for (const x of w) { if ((cur + ' ' + x).trim().length > n) { lines.push(cur.trim()); cur = x; } else cur += ' ' + x; } if (cur) lines.push(cur.trim()); return lines.slice(0, 2); }

function svg(rootSlug, label, { withLabel = true } = {}) {
  const [a, b] = PALETTE[rootSlug] || PALETTE['quincaillerie-generale']; const g = GLYPHS[rootSlug] || GLYPHS['quincaillerie-generale'];
  const lines = withLabel ? wrapText(label) : [];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 220" role="img" aria-label="${esc(label)}">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs>
<rect width="300" height="220" fill="url(#g)"/><circle cx="260" cy="30" r="70" fill="#fff" opacity=".07"/><circle cx="30" cy="210" r="60" fill="#fff" opacity=".07"/>
<g fill="#fff" fill-opacity=".92" transform="translate(0 ${lines.length ? -12 : 0})">${g}</g>
${lines.map((l, i) => `<text x="150" y="${190 + i * 16}" text-anchor="middle" fill="#fff" font-family="Arial,sans-serif" font-size="14" font-weight="700">${esc(l)}</text>`).join('')}
</svg>`;
}
module.exports = { svg, GLYPHS };
