import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { makeD1 } from './d1shim.mjs';
import Worker from '../web/_worker.js';

const DB = makeD1();
DB.raw.exec(readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8'));
const origin = 'https://tatame.test';
const types = { '.js': 'application/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ttf': 'font/ttf' };
const env = { DB, ASSETS: { fetch: async request => {
  const { pathname } = new URL(request.url);
  const file = new URL('.' + (pathname === '/' ? '/index.html' : pathname), new URL('../web/', import.meta.url));
  if (!statSync(file, { throwIfNoEntry: false })?.isFile()) return new Response(null, { status: 404 });
  return new Response(readFileSync(file), { headers: { 'content-type': types[pathname.match(/\.[^.\/]+$/)?.[0]] || 'text/html' } });
} } };
const response = await Worker.fetch(new Request(origin + '/api/public/academies/register', {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-tatame': '1' },
  body: JSON.stringify({ academy_name: 'Tatame Gratuito', name: 'Admin Local', email: 'free@tatame.test', password: 'senha-gratuita-de-teste' })
}), env);
assert.equal(response.status, 201);
const { academy } = await response.json();
const insert = DB.raw.prepare("INSERT INTO students (id, academy_id, name, status, start_date, belt_since, degree_since) VALUES (?, ?, ?, ?, '2026-01-01', '2026-01-01', '2026-01-01')");
for (let i = 0; i <= 40; i++) insert.run(crypto.randomUUID(), academy.id, 'Aluno ' + String(i).padStart(2, '0'), i ? 'ativo' : 'inativo');

const browser = await chromium.launch({ executablePath: process.env.TATAME_CHROME });
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  const [session] = response.headers.getSetCookie()[0].split(';');
  await context.addCookies([{ name: 'tatame_sid', value: session.split('=')[1], url: origin, secure: true }]);
  await context.route(origin + '/**', async route => {
    const req = route.request();
    const r = await Worker.fetch(new Request(req.url(), { method: req.method(), headers: await req.allHeaders(), body: req.postDataBuffer() || undefined }), env);
    await route.fulfill({ status: r.status, headers: Object.fromEntries(r.headers), body: Buffer.from(await r.arrayBuffer()) });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin);
  await page.getByRole('heading', { name: 'Plano Gratuito', exact: true }).waitFor();
  await page.getByRole('link', { name: 'Fazer chamada avulsa' }).waitFor();
  assert.equal(await page.locator('#free-upgrade-modal').count(), 0);
  await page.locator('.nav [data-tab=diario]').click();
  const modal = page.locator('#free-upgrade-modal');
  await modal.getByText('Recurso de plano pago').waitFor();
  await modal.getByRole('button', { name: 'Agora não' }).click();
  await page.locator('.nav [data-tab=alunos]').click();
  await page.getByRole('button', { name: 'Novo aluno' }).click();
  await page.locator('#stu-form [name=name]').fill('Novo aluno acima do limite');
  await page.getByRole('button', { name: 'Cadastrar aluno' }).click();
  await modal.getByText(/permite até 40 alunos ativos/).waitFor();
  await modal.getByRole('button', { name: 'Agora não' }).click();
  assert.equal(await page.locator('#stu-form [name=name]').inputValue(), 'Novo aluno acima do limite');
  await page.locator('#sheet [data-act=close-sheet]').click();
  await page.getByRole('button', { name: /Trancados\/inativos/ }).click();
  await page.getByRole('link', { name: /Aluno 00/ }).click();
  await page.locator('#stu-form [name=status]').selectOption('ativo');
  await page.getByRole('button', { name: 'Salvar dados' }).click();
  await modal.getByText(/permite até 40 alunos ativos/).waitFor();
  await modal.getByRole('link', { name: /Ver planos/ }).click();
  await page.getByRole('heading', { name: 'Plano e Assinatura', exact: true }).waitFor();
  await page.locator('.nav [data-tab=aulas]').click();
  await page.getByRole('button', { name: 'Nova chamada avulsa' }).click();
  await page.locator('#att-list [data-act=att-toggle]').first().click();
  await page.getByRole('button', { name: 'Salvar chamada (1)' }).click();
  await page.getByText('Chamada salva.').waitFor();
  await page.locator('.mob-me').click();
  await page.getByRole('link', { name: 'Abrir Portal do Aluno' }).waitFor();
  await page.getByRole('button', { name: 'Sair de todos os aparelhos' }).click();
  await page.getByRole('button', { name: 'Sair', exact: true }).click();
  await page.locator('#auth [name=email]').waitFor();
  assert.equal(await page.evaluate(async () => (await fetch('/api/me')).status), 401);
  assert.deepEqual(errors, []);
  console.log('E2E PLANO GRATUITO OK (modal, formulário preservado, reativação, upgrade e chamada)');
} finally {
  await browser.close();
}
