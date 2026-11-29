// Endereços como o Cloudflare Pages serve os arquivos estáticos (comportamento conferido no staging real em 26/11/2026):
//   /x.html        → 308 para /x        (/offline.html → /offline, /aluno/offline.html → /aluno/offline)
//   /d/index.html  → 308 para /d/       (/index.html → /)
//   /x             → conteúdo de x.html, 200
//   /d/            → conteúdo de d/index.html, 200
// Os servidores locais dos testes de navegador usam isto para que o service worker encontre os mesmos redirecionamentos
// que encontra na Cloudflare (sem isso, uma resposta 308 guardada no cache passa despercebida aqui e quebra lá).
// Devolve { redirect: '/destino' } ou { file: 'caminho relativo dentro de web/' }.
export function pagesPath(pathname, exists) {
  if (/(^|\/)index\.html$/.test(pathname)) return { redirect: pathname.replace(/index\.html$/, '') };
  if (pathname.endsWith('.html')) return { redirect: pathname.slice(0, -'.html'.length) };
  if (pathname.endsWith('/')) return { file: pathname + 'index.html' };
  if (!/\.[a-z0-9]+$/i.test(pathname) && exists(pathname + '.html')) return { file: pathname + '.html' };
  return { file: pathname };
}

export const redirect308 = (to, search = '') => new Response(null, { status: 308, headers: { location: to + search } });
