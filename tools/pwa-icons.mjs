// Gera os ícones PNG do aplicativo (PWA) a partir do desenho da marca. Rodar só quando a marca mudar:
//   TATAME_CHROME="C:\Program Files\Google\Chrome\Application\chrome.exe" node tools/pwa-icons.mjs
// Saída em web/icons/. Os PNG gerados vão para o Git (o deploy é upload direto da pasta web/).
//   any       ícone com cantos arredondados (Chrome desktop, atalhos).
//   maskable  fundo até a borda e desenho dentro da zona segura (80% central): o Android recorta em círculo/squircle.
//   apple     fundo até a borda, sem transparência: o iOS arredonda sozinho e pinta de preto o que for transparente.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const BG = '#0A0A0B';
// Equipe (web/icons/): fundo preto obsidiana com o selo T vermelho Tatame e detalhe da faixa preta (diferente do Portal do Aluno em fundo vermelho).
const belt = `<rect x="20" y="20" width="472" height="472" rx="96" fill="none" stroke="#E5383B" stroke-opacity=".28" stroke-width="10"/>
  <rect x="120" y="106" width="272" height="60" rx="14" fill="#E5383B"/><rect x="224" y="156" width="64" height="196" rx="14" fill="#E5383B"/>
  <rect x="104" y="388" width="304" height="34" rx="8" fill="#1A1A1D" stroke="#34343B" stroke-width="4"/>
  <rect x="292" y="388" width="76" height="34" fill="#C8191F"/><rect x="308" y="388" width="8" height="34" fill="#F2F2F3"/><rect x="326" y="388" width="8" height="34" fill="#F2F2F3"/>`;
const svg = {
  any: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="112" fill="${BG}"/>${belt}</svg>`,
  full: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="${BG}"/>${belt}</svg>`,
  // Zona segura: o desenho encolhe para 72% em torno do centro.
  maskable: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="${BG}"/><g transform="translate(256 256) scale(.72) translate(-256 -256)">${belt}</g></svg>`
};
const out = [['icon-192.png', 'any', 192], ['icon-512.png', 'any', 512], ['maskable-512.png', 'maskable', 512], ['maskable-192.png', 'maskable', 192], ['apple-touch-icon.png', 'full', 180]];

// Portal do Aluno (web/aluno/icons/): fundo vermelho da marca, faixa preta com ponteira branca. Diferente do ícone da equipe
// para o aluno não confundir os dois apps na tela inicial.
const RED = '#C8191F';
const beltAluno = `<rect x="64" y="214" width="384" height="84" rx="10" fill="#0A0A0B" stroke="#000" stroke-width="6"/>
  <rect x="300" y="214" width="96" height="84" fill="#F2F2F3"/><rect x="322" y="214" width="12" height="84" fill="${RED}"/><rect x="346" y="214" width="12" height="84" fill="${RED}"/>`;
const svgAluno = {
  any: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="112" fill="${RED}"/>${beltAluno}</svg>`,
  full: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="${RED}"/>${beltAluno}</svg>`,
  maskable: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="${RED}"/><g transform="translate(256 256) scale(.72) translate(-256 -256)">${beltAluno}</g></svg>`
};

if (!process.env.TATAME_CHROME) { console.error('Defina TATAME_CHROME com o caminho do Chrome/Edge.'); process.exit(2); }
const WEB = join(import.meta.dirname, '..', 'web');
const sets = [[join(WEB, 'icons'), svg], [join(WEB, 'aluno', 'icons'), svgAluno]];
const browser = await chromium.launch({ executablePath: process.env.TATAME_CHROME });
try {
  for (const [dir, svg] of sets) for (const [file, kind, size] of out) {
    mkdirSync(dir, { recursive: true });
    const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
    await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg[kind]}`);
    await page.screenshot({ path: join(dir, file), omitBackground: true });
    await page.close(); console.log('ok', dir.slice(WEB.length + 1) || '.', file);
  }
} finally { await browser.close(); }
