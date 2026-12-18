// crm-imobiliario — CRM open source para corretores de imóveis.
// Roda inteiro na Cloudflare gratuita: um Worker + um namespace KV.
// Sem Supabase, sem servidor, sem mensalidade.
//
// Configuração (wrangler.jsonc → "vars"):
//   APP_NAME    nome exibido na tela (ex.: "CRM da Minha Imobiliária")
//   ADMIN_EMAIL e-mail autorizado a criar a senha no primeiro acesso.
//               Se ficar vazio, o e-mail informado no primeiro acesso
//               vira o e-mail do administrador.
//
// Dados no KV (binding CRM_KV):
//   auth:passwordHash  "salt:hash" da senha do administrador
//   auth:adminEmail    e-mail do administrador (quando definido no setup)
//   auth:secret        segredo interno para assinar tokens de sessão
//   crm:clientes       lista de clientes (JSON)
//   crm:lembretes      lista de lembretes (JSON)

async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function getSecret(env) {
  let secret = await env.CRM_KV.get('auth:secret');
  if (!secret) {
    secret = crypto.randomUUID() + crypto.randomUUID();
    await env.CRM_KV.put('auth:secret', secret);
  }
  return secret;
}

async function makeToken(env) {
  const secret = await getSecret(env);
  const exp = Date.now() + 1000 * 60 * 60 * 24 * 7; // 7 dias
  const sig = await sha256(secret + ':' + exp);
  return exp + '.' + sig;
}

async function checkToken(env, req) {
  const auth = req.headers.get('authorization') || '';
  const token = auth.replace(/^Bearer\s+/i, '');
  const [exp, sig] = token.split('.');
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  const secret = await getSecret(env);
  return sig === (await sha256(secret + ':' + exp));
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

async function adminEmail(env) {
  const configurado = String(env.ADMIN_EMAIL || '').trim().toLowerCase();
  if (configurado) return configurado;
  return (await env.CRM_KV.get('auth:adminEmail')) || '';
}

export async function handleApi(env, req, url) {
  const path = url.pathname;

  if (path === '/api/status' && req.method === 'GET') {
    const hash = await env.CRM_KV.get('auth:passwordHash');
    return json({
      appName: String(env.APP_NAME || 'CRM Imobiliário'),
      hasPassword: !!hash,
      adminEmail: await adminEmail(env),
    });
  }

  if (path === '/api/setup' && req.method === 'POST') {
    const existing = await env.CRM_KV.get('auth:passwordHash');
    if (existing) return json({ error: 'Senha já criada. Faça login.' }, 400);
    const { email, password } = await req.json().catch(() => ({}));
    const emailLimpo = String(email || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(emailLimpo)) return json({ error: 'Informe um e-mail válido.' }, 400);
    const autorizado = await adminEmail(env);
    if (autorizado && emailLimpo !== autorizado) return json({ error: 'E-mail não autorizado.' }, 403);
    if (!password || password.length < 6) return json({ error: 'A senha precisa ter pelo menos 6 caracteres.' }, 400);
    const salt = crypto.randomUUID();
    await env.CRM_KV.put('auth:passwordHash', salt + ':' + (await sha256(salt + ':' + password)));
    if (!autorizado) await env.CRM_KV.put('auth:adminEmail', emailLimpo);
    return json({ ok: true, token: await makeToken(env) });
  }

  if (path === '/api/login' && req.method === 'POST') {
    const { email, password } = await req.json().catch(() => ({}));
    const stored = await env.CRM_KV.get('auth:passwordHash');
    if (!stored) return json({ error: 'Senha ainda não criada. Crie sua senha primeiro.' }, 400);
    const [salt, hash] = stored.includes(':') ? stored.split(':') : ['', stored];
    const confere = (await sha256(salt ? salt + ':' + (password || '') : (password || ''))) === hash;
    if (String(email || '').trim().toLowerCase() !== (await adminEmail(env)) || !confere) {
      return json({ error: 'E-mail ou senha incorretos.' }, 401);
    }
    return json({ ok: true, token: await makeToken(env) });
  }

  // Daqui em diante, só logado
  if (!(await checkToken(env, req))) return json({ error: 'Não autorizado. Faça login.' }, 401);

  // ---------- CRM ----------
  const getLista = async (key) => { const raw = await env.CRM_KV.get(key); return raw ? JSON.parse(raw) : []; };
  const ETAPAS = ['interessado', 'visita', 'proposta', 'fechado'];
  const txt = (v, max = 300) => String(v ?? '').trim().slice(0, max);
  // Migração suave: clientes antigos ganham os campos novos vazios, sem apagar nada.
  const normalizarCliente = (c) => ({
    interesse: '', bairroDesejado: '', faixaPreco: '', origem: '',
    ...c,
    atendimentos: Array.isArray(c.atendimentos) ? c.atendimentos : [],
    notas: Array.isArray(c.notas) ? c.notas : [],
    historico: Array.isArray(c.historico) ? c.historico : [],
  });
  const getClientes = async () => (await getLista('crm:clientes')).map(normalizarCliente);
  const salvarClientes = async (clientes) => env.CRM_KV.put('crm:clientes', JSON.stringify(clientes));
  const registrarHistorico = (cli, tipo, descricao) => {
    cli.historico = Array.isArray(cli.historico) ? cli.historico : [];
    cli.historico.push({ id: crypto.randomUUID().slice(0, 8), data: new Date().toISOString(), tipo, descricao });
  };
  const camposCliente = (body) => ({
    nome: txt(body.nome, 160), whatsapp: txt(body.whatsapp, 40), email: txt(body.email, 160),
    imovelInteresse: txt(body.imovelInteresse, 80), interesse: txt(body.interesse, 200),
    bairroDesejado: txt(body.bairroDesejado, 120), faixaPreco: txt(body.faixaPreco, 80),
    origem: txt(body.origem, 120), observacoes: txt(body.observacoes, 2000),
  });

  if (path === '/api/crm/clientes' && req.method === 'GET') {
    return json({ clientes: await getClientes() });
  }
  if (path === '/api/crm/clientes/exportar.csv' && req.method === 'GET') {
    const clientes = await getClientes();
    const esc = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
    const linhas = [['nome', 'telefone', 'email', 'interesse', 'bairro', 'faixa de preco', 'origem', 'etapa', 'imovel de interesse', 'observacoes'].join(';')];
    for (const c of clientes) {
      linhas.push([c.nome, c.whatsapp, c.email, c.interesse, c.bairroDesejado, c.faixaPreco, c.origem, c.etapa, c.imovelInteresse, c.observacoes].map(esc).join(';'));
    }
    return new Response('﻿' + linhas.join('\r\n'), {
      headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="clientes-crm.csv"', 'cache-control': 'no-store' },
    });
  }
  if (path === '/api/crm/clientes/importar' && req.method === 'POST') {
    const body = await req.json().catch(() => null);
    const csv = String(body?.csv || '');
    if (!csv.trim()) return json({ error: 'Arquivo CSV vazio.' }, 400);
    if (csv.length > 5000000) return json({ error: 'Arquivo muito grande (máximo ~5 MB). Divida a planilha em partes e importe uma de cada vez.' }, 400);
    // Parser CSV simples com aspas; aceita ; ou , como separador (detecta na 1ª linha).
    const primeiraLinha = csv.split(/\r?\n/)[0] || '';
    const sep = (primeiraLinha.match(/;/g) || []).length >= (primeiraLinha.match(/,/g) || []).length ? ';' : ',';
    const linhas = [];
    let atual = [''], aspas = false;
    for (let i = 0; i < csv.length; i++) {
      const ch = csv[i];
      if (aspas) {
        if (ch === '"' && csv[i + 1] === '"') { atual[atual.length - 1] += '"'; i++; }
        else if (ch === '"') aspas = false;
        else atual[atual.length - 1] += ch;
      } else if (ch === '"') aspas = true;
      else if (ch === sep) atual.push('');
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && csv[i + 1] === '\n') i++;
        linhas.push(atual); atual = [''];
      } else atual[atual.length - 1] += ch;
    }
    if (atual.some((v) => v.trim())) linhas.push(atual);
    const semAcento = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
    const mapa = {
      nome: ['nome', 'name', 'cliente', 'contato'],
      whatsapp: ['telefone', 'whatsapp', 'celular', 'phone', 'fone', 'tel'],
      email: ['email', 'e-mail', 'mail'],
      interesse: ['interesse', 'interest', 'procura', 'busca'],
      bairroDesejado: ['bairro', 'bairro desejado', 'regiao', 'neighborhood'],
      faixaPreco: ['faixa de preco', 'faixa', 'preco', 'orcamento', 'valor', 'budget'],
      origem: ['origem', 'source', 'canal', 'indicacao'],
      etapa: ['etapa', 'stage', 'funil', 'status'],
      imovelInteresse: ['imovel de interesse', 'imovel', 'codigo do imovel', 'codigo'],
      observacoes: ['observacoes', 'observacao', 'notas', 'nota', 'notes'],
    };
    const cabecalho = (linhas[0] || []).map(semAcento);
    const temCabecalho = cabecalho.some((h) => Object.values(mapa).flat().includes(h));
    const idx = {};
    for (const [campo, nomes] of Object.entries(mapa)) idx[campo] = cabecalho.findIndex((h) => nomes.includes(h));
    const dados = temCabecalho ? linhas.slice(1) : linhas;
    const clientes = await getClientes();
    const chaveDup = (c) => (txt(c.email).toLowerCase() || txt(c.whatsapp).replace(/\D/g, '') || semAcento(c.nome));
    const existentes = new Set(clientes.map(chaveDup).filter(Boolean));
    let importados = 0, ignorados = 0;
    const LIMITE_IMPORTACAO = 10000;
    const excedentes = Math.max(0, dados.length - LIMITE_IMPORTACAO);
    for (const linha of dados.slice(0, LIMITE_IMPORTACAO)) {
      const pegar = (campo, pos) => txt(temCabecalho ? (idx[campo] >= 0 ? linha[idx[campo]] : '') : linha[pos]);
      const novo = camposCliente({
        nome: pegar('nome', 0), whatsapp: pegar('whatsapp', 1), email: pegar('email', 2),
        interesse: pegar('interesse', 3), bairroDesejado: pegar('bairroDesejado', 4),
        faixaPreco: pegar('faixaPreco', 5), origem: pegar('origem', 6),
        imovelInteresse: pegar('imovelInteresse', 8), observacoes: pegar('observacoes', 9),
      });
      if (!novo.nome) { ignorados++; continue; }
      const etapaTxt = semAcento(pegar('etapa', 7));
      const cliente = normalizarCliente({
        ...novo, id: crypto.randomUUID().slice(0, 8),
        etapa: ETAPAS.includes(etapaTxt) ? etapaTxt : 'interessado',
        atendimentos: [], notas: [], historico: [], criadoEm: new Date().toISOString(),
      });
      const chave = chaveDup(cliente);
      if (chave && existentes.has(chave)) { ignorados++; continue; }
      if (chave) existentes.add(chave);
      registrarHistorico(cliente, 'importacao', 'Cliente importado de planilha CSV.');
      clientes.unshift(cliente);
      importados++;
    }
    if (importados) await salvarClientes(clientes);
    return json({ ok: true, importados, ignorados, totalLinhas: dados.length, excedentes });
  }
  if (path === '/api/crm/clientes' && req.method === 'POST') {
    const body = await req.json().catch(() => null);
    if (!body || !String(body.nome || '').trim()) return json({ error: 'Informe o nome do cliente.' }, 400);
    const clientes = await getClientes();
    const cliente = normalizarCliente({
      id: crypto.randomUUID().slice(0, 8), ...camposCliente(body),
      etapa: ETAPAS.includes(body.etapa) ? body.etapa : 'interessado',
      atendimentos: [], notas: [], historico: [], criadoEm: new Date().toISOString(),
    });
    registrarHistorico(cliente, 'criacao', `Cliente cadastrado na etapa ${cliente.etapa}.`);
    clientes.unshift(cliente);
    await salvarClientes(clientes);
    return json({ ok: true, cliente });
  }
  const cliMatch = path.match(/^\/api\/crm\/clientes\/([\w-]+)$/);
  const atMatch = path.match(/^\/api\/crm\/clientes\/([\w-]+)\/atendimentos$/);
  const notaMatch = path.match(/^\/api\/crm\/clientes\/([\w-]+)\/notas$/);
  if (atMatch && req.method === 'POST') {
    const body = await req.json().catch(() => null);
    if (!body || !String(body.anotacao || '').trim()) return json({ error: 'Escreva a anotação do atendimento.' }, 400);
    const clientes = await getClientes();
    const cli = clientes.find((c) => c.id === atMatch[1]);
    if (!cli) return json({ error: 'Cliente não encontrado.' }, 404);
    const tipos = ['atendimento', 'visita', 'ligacao', 'whatsapp', 'proposta'];
    const atendimento = {
      id: crypto.randomUUID().slice(0, 8),
      data: /^\d{4}-\d{2}-\d{2}/.test(String(body.data || '')) ? String(body.data).slice(0, 10) : new Date().toISOString().slice(0, 10),
      tipo: tipos.includes(body.tipo) ? body.tipo : 'atendimento',
      anotacao: txt(body.anotacao, 2000),
    };
    cli.atendimentos.push(atendimento);
    registrarHistorico(cli, atendimento.tipo, atendimento.anotacao);
    await salvarClientes(clientes);
    return json({ ok: true, cliente: cli });
  }
  if (notaMatch && req.method === 'POST') {
    const body = await req.json().catch(() => null);
    if (!body || !String(body.texto || '').trim()) return json({ error: 'Escreva a nota.' }, 400);
    const clientes = await getClientes();
    const cli = clientes.find((c) => c.id === notaMatch[1]);
    if (!cli) return json({ error: 'Cliente não encontrado.' }, 404);
    const nota = { id: crypto.randomUUID().slice(0, 8), data: new Date().toISOString(), texto: txt(body.texto, 2000) };
    cli.notas.push(nota);
    registrarHistorico(cli, 'nota', nota.texto);
    await salvarClientes(clientes);
    return json({ ok: true, cliente: cli });
  }
  if (cliMatch && req.method === 'PUT') {
    const body = await req.json().catch(() => null);
    if (!body) return json({ error: 'Dados inválidos.' }, 400);
    if (body.nome !== undefined && !String(body.nome || '').trim()) return json({ error: 'Informe o nome do cliente.' }, 400);
    const clientes = await getClientes();
    const idx = clientes.findIndex((c) => c.id === cliMatch[1]);
    if (idx < 0) return json({ error: 'Cliente não encontrado.' }, 404);
    const atual = clientes[idx];
    const etapaNova = ETAPAS.includes(body.etapa) ? body.etapa : atual.etapa;
    // Só campos editáveis; atendimentos/notas/histórico nunca são sobrescritos pelo PUT.
    const editaveis = {};
    for (const [k, v] of Object.entries(camposCliente({ ...atual, ...body }))) editaveis[k] = v;
    clientes[idx] = { ...atual, ...editaveis, etapa: etapaNova };
    if (etapaNova !== atual.etapa) {
      registrarHistorico(clientes[idx], 'etapa', `Etapa alterada de ${atual.etapa} para ${etapaNova}.`);
    }
    await salvarClientes(clientes);
    return json({ ok: true, cliente: clientes[idx] });
  }
  if (cliMatch && req.method === 'DELETE') {
    const clientes = await getClientes();
    await salvarClientes(clientes.filter((c) => c.id !== cliMatch[1]));
    return json({ ok: true });
  }
  if (path === '/api/crm/lembretes' && req.method === 'GET') {
    return json({ lembretes: await getLista('crm:lembretes') });
  }
  if (path === '/api/crm/lembretes' && req.method === 'POST') {
    const body = await req.json().catch(() => null);
    if (!body || !String(body.titulo || '').trim()) return json({ error: 'Informe o lembrete.' }, 400);
    const lembretes = await getLista('crm:lembretes');
    const lembrete = { id: crypto.randomUUID().slice(0, 8), titulo: txt(body.titulo, 300), data: txt(body.data, 10), feito: false, criadoEm: new Date().toISOString() };
    lembretes.unshift(lembrete);
    await env.CRM_KV.put('crm:lembretes', JSON.stringify(lembretes));
    return json({ ok: true, lembrete });
  }
  const lemMatch = path.match(/^\/api\/crm\/lembretes\/([\w-]+)$/);
  if (lemMatch && req.method === 'PUT') {
    const body = await req.json().catch(() => null);
    if (!body) return json({ error: 'Dados inválidos.' }, 400);
    const lembretes = await getLista('crm:lembretes');
    const idx = lembretes.findIndex((l) => l.id === lemMatch[1]);
    if (idx < 0) return json({ error: 'Lembrete não encontrado.' }, 404);
    lembretes[idx] = {
      ...lembretes[idx],
      titulo: body.titulo !== undefined ? txt(body.titulo, 300) : lembretes[idx].titulo,
      data: body.data !== undefined ? txt(body.data, 10) : lembretes[idx].data,
      feito: !!body.feito,
    };
    await env.CRM_KV.put('crm:lembretes', JSON.stringify(lembretes));
    return json({ ok: true, lembrete: lembretes[idx] });
  }
  if (lemMatch && req.method === 'DELETE') {
    const lembretes = await getLista('crm:lembretes');
    await env.CRM_KV.put('crm:lembretes', JSON.stringify(lembretes.filter((l) => l.id !== lemMatch[1])));
    return json({ ok: true });
  }

  return json({ error: 'Rota não encontrada.' }, 404);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/')) return handleApi(env, req, url);
    // Arquivos estáticos da pasta public/ (binding ASSETS do wrangler)
    return env.ASSETS.fetch(req);
  },
};
