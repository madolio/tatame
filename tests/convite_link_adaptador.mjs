// Adaptador de TESTE: o convite por código (POST /api/students/:id/portal/invite + POST /api/portal/activate) foi desativado (410).
// Muitos testes usavam esse par só como PREPARAÇÃO (dar acesso ao portal a um aluno/responsável para testar outra coisa). Este
// adaptador mantém esses roteiros e executa por trás o fluxo REAL de link de 72h, pelo próprio Worker:
//   portal/invite  -> POST /api/admin/invites (entrada; ou recuperação, quando vem { account_id }) — devolve { issued: { code: <token> } }
//   portal/activate -> POST /api/invites/public/consume { token: code, password } — devolve a sessão do portal (Set-Cookie)
// Os testes da semântica própria do código (tentativas, bloqueio do código, reemissão por código) foram reescritos ou removidos.
// Uso: const W = comConviteLink((await import('../web/_worker.js')).default);
const INVITE = /^\/api\/students\/([0-9a-f-]{36})\/portal\/invite$/;

export function comConviteLink(worker) {
  const inner = (path, init, env, ctx, base) => worker.fetch(new Request(new URL(path, base), init), env, ctx);
  return {
    ...worker,
    async fetch(req, env, ctx) {
      const u = new URL(req.url);
      const m = req.method === 'POST' && u.pathname.match(INVITE);
      const isActivate = req.method === 'POST' && u.pathname === '/api/portal/activate';
      // Sem o cabeçalho anti-CSRF ou sem JSON, a requisição segue para o Worker como veio (ele responde do jeito dele).
      if ((!m && !isActivate) || req.headers.get('x-tatame') !== '1') return worker.fetch(req, env, ctx);
      const b = await req.clone().json().catch(() => ({}));
      const H = { 'content-type': 'application/json', 'x-tatame': '1', ...(req.headers.get('cookie') ? { cookie: req.headers.get('cookie') } : {}),
        ...(req.headers.get('cf-connecting-ip') ? { 'cf-connecting-ip': req.headers.get('cf-connecting-ip') } : {}) };
      if (m) {
        const sid = m[1];
        let inv;
        if (b.account_id) {
          const view = await (await inner(`/api/students/${sid}/portal`, { headers: H }, env, ctx, u)).json();
          const acc = (view.accounts || []).find(a => a.account_id === b.account_id);
          if (!acc) return new Response(JSON.stringify({ error: 'Conta não vinculada a este aluno.' }), { status: 404, headers: { 'content-type': 'application/json' } });
          inv = await inner('/api/admin/invites', { method: 'POST', headers: H, body: JSON.stringify({ kind: 'recovery', target_role: acc.kind, email: acc.email }) }, env, ctx, u);
        } else {
          inv = await inner('/api/admin/invites', { method: 'POST', headers: H, body: JSON.stringify({ kind: 'entry', target_role: b.kind === 'guardian' ? 'guardian' : 'student',
            email: b.email, ...(b.name ? { name: b.name } : {}), student_id: sid }) }, env, ctx, u);
        }
        if (!inv.ok) return inv;
        const r = await inv.json();
        const view = await (await inner(`/api/students/${sid}/portal`, { headers: H }, env, ctx, u)).json();
        const issued = r.linked ? { account_id: r.account_id, code: null, expires_at: null, recovery: false }
          : { account_id: null, code: r.token, expires_at: r.expires_at, recovery: !!b.account_id, link: r.invite_link };
        return new Response(JSON.stringify({ ...view, issued }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return inner('/api/invites/public/consume', { method: 'POST', headers: H, body: JSON.stringify({ token: b.code, password: b.password, ...(b.name ? { name: b.name } : {}) }) }, env, ctx, u);
    }
  };
}
