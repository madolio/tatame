// Layout do Portal no celular: menu inferior com 7 abas (aluno) e 8 (responsável), lista "Próximas aulas" com nome longo, teclado.
// Uso: em um terminal  node tools/dev-checkin.mjs 8791   e em outro  node tests/e2e_portal_mobile.mjs [http://localhost:8791] [pasta-das-capturas]
// O servidor de demonstração cria uma turma com nome de 59 caracteres (o limite é 60), dada hoje: o pior caso real do Início.
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');
const BASE = process.argv[2] || 'http://localhost:8791', OUT = process.argv[3] || 'portal-mobile-capturas';
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.TATAME_CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
const errors = [];
const assert = (c, m) => { if (!c) { errors.push(m); console.log('FAIL', m); } else console.log('ok  ', m); };
const PASS = 'aluno-local-123';

async function session(email, width, height = 800) {
  const mobile = width < 900;
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: mobile ? 3 : 1, isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block', locale: 'pt-BR' });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  await page.goto(BASE + '/aluno/'); await page.waitForSelector('#f-login');
  await page.fill('#f-login [name=email]', email); await page.fill('#f-login [name=password]', PASS);
  await page.click('#f-login button[type=submit]'); await page.waitForSelector('#root .app');
  return { ctx, page };
}
const go = async (page, r, sel) => { await page.evaluate(x => { location.hash = '#/' + x; }, r); await page.waitForSelector(sel); await page.waitForTimeout(250); };
const shot = (page, name, full = false) => page.screenshot({ path: `${OUT}/${name}.png`, fullPage: full });

for (const [who, email, tabs] of [['aluno', 'henrique@tatame.local', 7], ['responsável', 'familia@tatame.local', 8]]) {
  for (const w of [320, 360, 390, 768, 1366]) {
    const { ctx, page } = await session(email, w);
    await go(page, 'inicio', '.hero');
    const m = await page.evaluate(() => {
      const links = [...document.querySelectorAll('.nav a')];
      return {
        page: document.documentElement.scrollWidth, inner: innerWidth, n: links.length,
        cut: links.filter(a => { const s = a.querySelector('span'); return s && s.scrollWidth > s.clientWidth + 0.5; }).map(a => a.textContent.trim()),
        minW: Math.min(...links.map(a => a.getBoundingClientRect().width)),
        font: getComputedStyle(links[0].querySelector('span')).fontSize
      };
    });
    const tag = `${who} ${w}px`;
    assert(m.n === tabs, `${tag}: ${tabs} abas no menu`);
    assert(m.page <= w, `${tag}: Início sem rolagem lateral (${m.page})`);
    assert(m.cut.length === 0, `${tag}: nenhum rótulo cortado${m.cut.length ? ' (' + m.cut.join(', ') + ')' : ''}`);
    if (w < 900) assert(m.minW >= (w >= 360 ? 44 : 40) && parseFloat(m.font) >= 10.5, `${tag}: abas com ${m.minW.toFixed(0)}px de largura e letra de ${m.font}`);
    // Lista "Próximas aulas": a turma de nome longo fica dentro da tela, em até duas linhas, com o horário inteiro.
    const L = await page.evaluate(() => {
      const li = [...document.querySelectorAll('.lesson')].find(x => /demonstração/.test(x.textContent));
      if (!li) return null;
      const b = li.querySelector('.l-top b'), t = li.querySelector('.time'), lh = parseFloat(getComputedStyle(b).lineHeight) || 20;
      return { cut: b.scrollHeight > b.clientHeight + 1, right: li.getBoundingClientRect().right, lines: Math.round(b.getBoundingClientRect().height / lh), timeCut: t.scrollWidth > t.clientWidth + 0.5, timeRight: t.getBoundingClientRect().right };
    });
    if (L) assert(L.right <= w && L.timeRight <= w && L.lines <= 3 && !L.cut && !L.timeCut, `${tag}: aula de nome longo dentro da tela, nome inteiro (${L.lines} linha(s)) e horário inteiro`);
    else assert(false, `${tag}: aula de demonstração na lista "Próximas aulas"`);
    if ((w === 360 || w === 1366) && who === 'aluno') await shot(page, `inicio-${who}-${w}`);
    if (w === 360) {
      const READY = { checkin: '.ci-hero, .ci-empty', diario: '.j-card, .j-empty', progresso: '#view-body .card:not(.skeleton)' };
      for (const r of ['checkin', 'diario', 'progresso']) {
        await go(page, r, READY[r]);
        const pw = await page.evaluate(() => document.documentElement.scrollWidth);
        assert(pw <= w, `${tag}: ${r} sem rolagem lateral (${pw})`);
        assert(await page.locator(`.nav a[href="#/${r}"][aria-current="page"]`).count() === 1, `${tag}: aba ${r} marcada como atual`);
      }
      await shot(page, `menu-${who}-360-progresso`);
    }
    if (w === 360 && who === 'aluno') {
      // Teclado: Tab percorre todas as abas (anel de foco visível dentro da aba) e Enter abre a área.
      await go(page, 'inicio', '.hero');
      // Chega à primeira aba pelo teclado (foco feito por script não ativa o :focus-visible do navegador).
      await page.focus('.nav a[href="#/inicio"]'); await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab');
      const seen = [];
      for (let i = 0; i < tabs; i++) {
        const f = await page.evaluate(() => { const a = document.activeElement; const cs = getComputedStyle(a); return { href: a.getAttribute('href'), ring: cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 2 }; });
        seen.push(f);
        if (i < tabs - 1) await page.keyboard.press('Tab');
      }
      assert(seen.every(s => s.href && s.href.startsWith('#/')) && new Set(seen.map(s => s.href)).size === tabs, `${tag}: Tab percorre as ${tabs} abas na ordem`);
      console.log('     foco:', seen.map(s => s.href + (s.ring ? '✓' : '✗')).join(' '));
      assert(seen.every(s => s.ring), `${tag}: anel de foco visível em todas as abas`);
      await page.focus('.nav a[href="#/progresso"]'); await page.keyboard.press('Enter');
      await page.waitForSelector('.nav a[href="#/progresso"][aria-current="page"]');
      assert(true, `${tag}: Enter na aba Progresso abre a área`);
      await page.focus('.nav a[href="#/checkin"]');
      await shot(page, 'menu-aluno-360-foco-teclado');
    }
    await ctx.close();
  }
}
await browser.close();
if (errors.length) { console.log('\nERROS:\n' + errors.join('\n')); process.exit(1); }
console.log('\nLAYOUT DO PORTAL NO CELULAR OK');
