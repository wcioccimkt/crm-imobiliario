// crm-imobiliario — interface do CRM (JavaScript puro, sem build).
const ETAPAS = ['interessado', 'visita', 'proposta', 'fechado'];
const TOKEN_KEY = 'crm-imobiliario-token';
let status = null;
let clientes = [];
let lembretes = [];
let cliEdit = null;
const historicoAberto = {};

const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function api(path, opts = {}) {
  const token = localStorage.getItem(TOKEN_KEY);
  const r = await fetch(path, {
    ...opts,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}), ...(opts.headers || {}) },
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Erro inesperado.');
  return d;
}

function avisar(texto, ok = true) {
  const el = $('msg');
  el.textContent = texto;
  el.className = 'msg ' + (ok ? 'ok' : 'err');
  el.hidden = false;
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function carregar() {
  const [a, b] = await Promise.all([api('/api/crm/clientes'), api('/api/crm/lembretes')]);
  clientes = a.clientes || [];
  lembretes = b.lembretes || [];
  render();
}

function mostrarTela(logado) {
  $('tela-login').hidden = logado;
  $('tela-crm').hidden = !logado;
  $('btn-sair').hidden = !logado;
}

async function iniciar() {
  status = await fetch('/api/status').then((r) => r.json()).catch(() => ({ hasPassword: true, appName: 'CRM Imobiliário' }));
  document.title = status.appName || 'CRM Imobiliário';
  $('app-name').textContent = status.appName || 'CRM Imobiliário';
  $('login-titulo').textContent = status.hasPassword ? 'Entrar' : 'Crie sua senha';
  $('login-texto').textContent = status.hasPassword
    ? 'Entre com seu e-mail e senha para gerenciar seus clientes.'
    : 'Primeiro acesso: informe seu e-mail e defina a senha do administrador (mínimo 6 caracteres).';
  $('login-botao').textContent = status.hasPassword ? 'Entrar' : 'Criar senha e entrar';
  if (status.adminEmail) $('login-email').value = status.adminEmail;
  if (localStorage.getItem(TOKEN_KEY)) {
    try { await carregar(); mostrarTela(true); return; }
    catch { localStorage.removeItem(TOKEN_KEY); }
  }
  mostrarTela(false);
}

$('form-login').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const d = await api(status.hasPassword ? '/api/login' : '/api/setup', {
      method: 'POST',
      body: JSON.stringify({ email: $('login-email').value, password: $('login-senha').value }),
    });
    localStorage.setItem(TOKEN_KEY, d.token);
    status.hasPassword = true;
    await carregar();
    mostrarTela(true);
    avisar('Login feito. Bem-vindo!');
  } catch (err) { avisar(err.message, false); }
});

$('btn-sair').addEventListener('click', () => {
  localStorage.removeItem(TOKEN_KEY);
  mostrarTela(false);
});

// ---------- Clientes ----------
const CAMPOS = ['nome', 'whatsapp', 'email', 'imovelInteresse', 'interesse', 'bairroDesejado', 'faixaPreco', 'origem', 'etapa', 'observacoes'];

function lerFormularioCliente() {
  const dados = {};
  for (const campo of CAMPOS) dados[campo] = $('f-' + campo).value;
  return dados;
}
function preencherFormularioCliente(cli) {
  for (const campo of CAMPOS) $('f-' + campo).value = cli[campo] || (campo === 'etapa' ? 'interessado' : '');
  cliEdit = cli.id || null;
  $('cliente-titulo').textContent = cliEdit ? 'Editar cliente' : 'Novo cliente interessado';
  $('cliente-botao').textContent = cliEdit ? 'Salvar cliente' : 'Cadastrar cliente';
  $('cliente-cancelar').hidden = !cliEdit;
}
$('cliente-cancelar').addEventListener('click', () => preencherFormularioCliente({}));

$('form-cliente').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const dados = lerFormularioCliente();
    if (cliEdit) await api(`/api/crm/clientes/${cliEdit}`, { method: 'PUT', body: JSON.stringify(dados) });
    else await api('/api/crm/clientes', { method: 'POST', body: JSON.stringify(dados) });
    preencherFormularioCliente({});
    avisar('Cliente salvo.');
    await carregar();
  } catch (err) { avisar(err.message, false); }
});

$('busca').addEventListener('input', render);
$('filtro-etapa').addEventListener('change', render);

$('btn-exportar').addEventListener('click', async () => {
  try {
    const token = localStorage.getItem(TOKEN_KEY);
    const r = await fetch('/api/crm/clientes/exportar.csv', { headers: token ? { authorization: 'Bearer ' + token } : {} });
    if (!r.ok) throw new Error('Não foi possível exportar.');
    const url = URL.createObjectURL(await r.blob());
    const a = document.createElement('a');
    a.href = url; a.download = 'clientes-crm.csv'; a.click();
    URL.revokeObjectURL(url);
    avisar('Planilha de clientes exportada.');
  } catch (err) { avisar(err.message, false); }
});

$('input-importar').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const csv = await file.text();
    const d = await api('/api/crm/clientes/importar', { method: 'POST', body: JSON.stringify({ csv }) });
    avisar(`Importação concluída: ${d.importados} cliente(s) novo(s), ${d.ignorados} ignorado(s) (duplicado ou sem nome).${d.excedentes ? ` Atenção: ${d.excedentes} linha(s) acima do limite de 10.000 por arquivo não entraram — importe o restante em outro arquivo.` : ''}`);
    await carregar();
  } catch (err) { avisar(err.message, false); }
});

// Linha do tempo: histórico + atendimentos/notas antigos (sem duplicar)
function linhaDoTempo(cli) {
  const eventos = [...(cli.historico || [])].map((h) => ({ id: 'h' + h.id, data: h.data, tipo: h.tipo, texto: h.descricao }));
  const textos = new Set(eventos.map((ev) => ev.texto));
  for (const a of cli.atendimentos || []) if (!textos.has(a.anotacao)) eventos.push({ id: 'a' + a.id, data: a.data, tipo: a.tipo, texto: a.anotacao });
  for (const n of cli.notas || []) if (!textos.has(n.texto)) eventos.push({ id: 'n' + n.id, data: n.data, tipo: 'nota', texto: n.texto });
  return eventos.sort((x, y) => String(y.data).localeCompare(String(x.data)));
}
const ROTULO = { criacao: 'Cadastro', importacao: 'Importação', etapa: 'Mudança de etapa', nota: 'Nota', atendimento: 'Atendimento', visita: 'Visita', ligacao: 'Ligação', whatsapp: 'WhatsApp', proposta: 'Proposta' };
function formatarData(d) {
  if (!d) return '';
  const dt = new Date(d.length <= 10 ? d + 'T12:00:00' : d);
  return isNaN(dt) ? d : dt.toLocaleString('pt-BR', d.length <= 10 ? { dateStyle: 'short' } : { dateStyle: 'short', timeStyle: 'short' });
}

// Link de WhatsApp do cliente (wa.me), com DDI 55 quando faltar
function linkWhatsApp(cli) {
  let digitos = String(cli.whatsapp || '').replace(/\D/g, '');
  if (digitos.startsWith('0')) digitos = digitos.replace(/^0+/, '');
  if (digitos.length === 10 || digitos.length === 11) digitos = '55' + digitos;
  if (digitos.length < 12 || digitos.length > 15) return null;
  const primeiroNome = String(cli.nome || '').trim().split(/\s+/)[0] || '';
  const marca = (status && status.appName) || 'CRM Imobiliário';
  const interesse = cli.interesse ? ` sobre ${cli.interesse}` : ' sobre o imóvel que você procura';
  const texto = `Olá${primeiroNome ? ', ' + primeiroNome : ''}! Aqui é da ${marca},${interesse}. Posso te ajudar?`;
  return `https://wa.me/${digitos}?text=${encodeURIComponent(texto)}`;
}
function botaoWhatsApp(cli) {
  const link = linkWhatsApp(cli);
  return link
    ? `<a class="btn btn-whatsapp btn-small" href="${esc(link)}" target="_blank" rel="noopener">💬 WhatsApp</a>`
    : `<button class="btn btn-ghost btn-small" type="button" disabled title="Cadastre o WhatsApp/telefone do cliente para habilitar">💬 WhatsApp (sem telefone)</button>`;
}

$('btn-novo-whatsapp').addEventListener('click', () => {
  const form = $('form-whatsapp-rapido');
  form.hidden = !form.hidden;
  if (!form.hidden) $('wa-nome').focus();
});
$('wa-cancelar').addEventListener('click', () => { $('form-whatsapp-rapido').hidden = true; });
$('form-whatsapp-rapido').addEventListener('submit', async (e) => {
  e.preventDefault();
  const nome = $('wa-nome').value.trim();
  const whatsapp = $('wa-whatsapp').value.trim();
  const interesse = $('wa-interesse').value.trim();
  try {
    const numero = (v) => { let d = String(v || '').replace(/\D/g, '').replace(/^0+/, ''); if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2); return d; };
    const existente = numero(whatsapp) ? clientes.find((c) => numero(c.whatsapp) === numero(whatsapp)) : null;
    if (existente) {
      await api(`/api/crm/clientes/${existente.id}/atendimentos`, {
        method: 'POST',
        body: JSON.stringify({ data: new Date().toISOString().slice(0, 10), tipo: 'whatsapp', anotacao: `Novo contato pelo WhatsApp${interesse ? ': ' + interesse : ''}.` }),
      });
      e.target.reset();
      $('form-whatsapp-rapido').hidden = true;
      avisar(`${existente.nome} já estava cadastrado(a) com esse WhatsApp — não criei duplicado e registrei o novo contato no histórico.`);
      await carregar();
      return;
    }
    const d = await api('/api/crm/clientes', { method: 'POST', body: JSON.stringify({ nome, whatsapp, interesse, origem: 'WhatsApp', etapa: 'interessado' }) });
    await api(`/api/crm/clientes/${d.cliente.id}/atendimentos`, {
      method: 'POST',
      body: JSON.stringify({ data: new Date().toISOString().slice(0, 10), tipo: 'whatsapp', anotacao: `Primeiro contato pelo WhatsApp${interesse ? ': ' + interesse : ''}.` }),
    });
    e.target.reset();
    $('form-whatsapp-rapido').hidden = true;
    avisar('Contato do WhatsApp cadastrado no funil.');
    await carregar();
  } catch (err) { avisar(err.message, false); }
});

function clientesFiltrados() {
  const filtro = $('filtro-etapa').value;
  const q = $('busca').value.trim().toLowerCase();
  return clientes.filter((c) => {
    if (filtro !== 'todas' && (c.etapa || 'interessado') !== filtro) return false;
    if (!q) return true;
    return [c.nome, c.whatsapp, c.email, c.interesse, c.bairroDesejado, c.faixaPreco, c.origem, c.imovelInteresse, c.observacoes]
      .some((v) => String(v || '').toLowerCase().includes(q));
  });
}

function cartaoCliente(cli) {
  const eventos = linhaDoTempo(cli);
  const aberto = !!historicoAberto[cli.id];
  const linha = (icone, rotulo, valor) => (valor ? `<div>${icone} ${rotulo ? esc(rotulo) + ': ' : ''}${esc(valor)}</div>` : '');
  return `
  <div class="cli-card" data-id="${esc(cli.id)}" draggable="true" title="Arraste para outra coluna para mudar a etapa">
    <b>${esc(cli.nome)}</b>
    ${linha('📱', '', cli.whatsapp)}
    ${linha('✉️', '', cli.email)}
    ${linha('🏠', 'Imóvel', cli.imovelInteresse)}
    ${linha('🎯', 'Interesse', cli.interesse)}
    ${linha('📍', 'Bairro desejado', cli.bairroDesejado)}
    ${linha('💰', 'Faixa de preço', cli.faixaPreco)}
    ${linha('🧭', 'Origem', cli.origem)}
    ${cli.observacoes ? `<div>${esc(cli.observacoes)}</div>` : ''}
    <label class="mudar-etapa">Mudar etapa
      <select data-acao="etapa">${ETAPAS.map((t) => `<option value="${t}" ${t === (cli.etapa || 'interessado') ? 'selected' : ''}>${t[0].toUpperCase() + t.slice(1)}</option>`).join('')}</select>
    </label>
    <div class="linha-botoes">
      ${botaoWhatsApp(cli)}
      <button class="btn btn-ghost btn-small" data-acao="editar">Editar</button>
      <button class="btn btn-danger btn-small" data-acao="excluir">Excluir</button>
      <button class="btn btn-ghost btn-small" data-acao="historico">${aberto ? 'Ocultar histórico' : `Histórico completo (${eventos.length})`}</button>
    </div>
    ${aberto ? (eventos.length
      ? eventos.map((ev) => `<div class="evento"><small>${esc(formatarData(ev.data))} · ${esc(ROTULO[ev.tipo] || ev.tipo)}</small><br>${esc(ev.texto)}</div>`).join('')
      : '<div class="evento"><small>Nenhum registro ainda.</small></div>') : ''}
    <textarea rows="2" data-campo="nota" placeholder="Nota livre sobre o cliente"></textarea>
    <button class="btn btn-ghost btn-small" data-acao="nota">Adicionar nota</button>
    <input type="date" data-campo="at-data">
    <select data-campo="at-tipo">
      <option value="atendimento">Atendimento</option><option value="visita">Visita</option>
      <option value="ligacao">Ligação</option><option value="whatsapp">WhatsApp</option><option value="proposta">Proposta</option>
    </select>
    <textarea rows="2" data-campo="at-anotacao" placeholder="Anotação do atendimento/visita"></textarea>
    <button class="btn btn-primary btn-small" data-acao="atendimento">Registrar atendimento</button>
  </div>`;
}

function render() {
  const filtrados = clientesFiltrados();
  $('clientes-contagem').textContent = `Clientes (${filtrados.length} de ${clientes.length})`;
  $('funil').innerHTML = ETAPAS.map((etapa) => {
    const daEtapa = filtrados.filter((c) => (c.etapa || 'interessado') === etapa);
    return `<div class="col" data-etapa="${etapa}"><h3>${etapa} (${daEtapa.length})</h3>${daEtapa.map(cartaoCliente).join('') || '<small>Nenhum cliente nesta etapa.</small>'}</div>`;
  }).join('');
  $('lembretes').innerHTML = lembretes.length ? lembretes.map((l) => `
    <div class="admin-item" data-lembrete="${esc(l.id)}">
      <span style="${l.feito ? 'text-decoration: line-through' : ''}">${esc(l.titulo)}${l.data ? ' · ' + esc(l.data) : ''}</span>
      <span class="linha-botoes">
        <button class="btn btn-ghost btn-small" data-acao="alternar-lembrete">${l.feito ? 'Reabrir' : 'Marcar feito'}</button>
        <button class="btn btn-danger btn-small" data-acao="excluir-lembrete">Excluir</button>
      </span>
    </div>`).join('') : '<p>Nenhum lembrete ainda.</p>';
}

// Ações dos cartões e lembretes (delegação de eventos)
document.addEventListener('click', async (e) => {
  const botao = e.target.closest('[data-acao]');
  if (!botao) return;
  const cartao = e.target.closest('.cli-card');
  const cli = cartao ? clientes.find((c) => c.id === cartao.dataset.id) : null;
  const itemLembrete = e.target.closest('[data-lembrete]');
  const lembrete = itemLembrete ? lembretes.find((l) => l.id === itemLembrete.dataset.lembrete) : null;
  try {
    switch (botao.dataset.acao) {
      case 'editar':
        preencherFormularioCliente({ ...cli });
        window.scrollTo({ top: 0, behavior: 'smooth' });
        break;
      case 'excluir':
        if (!confirm(`Excluir o cliente ${cli.nome} e seus atendimentos?`)) return;
        await api(`/api/crm/clientes/${cli.id}`, { method: 'DELETE' });
        avisar('Cliente excluído.');
        await carregar();
        break;
      case 'historico':
        historicoAberto[cli.id] = !historicoAberto[cli.id];
        render();
        break;
      case 'nota': {
        const texto = cartao.querySelector('[data-campo="nota"]').value.trim();
        if (!texto) return avisar('Escreva a nota.', false);
        await api(`/api/crm/clientes/${cli.id}/notas`, { method: 'POST', body: JSON.stringify({ texto }) });
        avisar('Nota registrada.');
        await carregar();
        break;
      }
      case 'atendimento': {
        const anotacao = cartao.querySelector('[data-campo="at-anotacao"]').value.trim();
        if (!anotacao) return avisar('Escreva a anotação do atendimento.', false);
        await api(`/api/crm/clientes/${cli.id}/atendimentos`, {
          method: 'POST',
          body: JSON.stringify({
            data: cartao.querySelector('[data-campo="at-data"]').value || new Date().toISOString().slice(0, 10),
            tipo: cartao.querySelector('[data-campo="at-tipo"]').value,
            anotacao,
          }),
        });
        avisar('Atendimento registrado.');
        await carregar();
        break;
      }
      case 'alternar-lembrete':
        await api(`/api/crm/lembretes/${lembrete.id}`, { method: 'PUT', body: JSON.stringify({ ...lembrete, feito: !lembrete.feito }) });
        await carregar();
        break;
      case 'excluir-lembrete':
        await api(`/api/crm/lembretes/${lembrete.id}`, { method: 'DELETE' });
        await carregar();
        break;
    }
  } catch (err) { avisar(err.message, false); }
});

document.addEventListener('change', async (e) => {
  if (e.target.dataset.acao !== 'etapa') return;
  const cartao = e.target.closest('.cli-card');
  const cli = clientes.find((c) => c.id === cartao.dataset.id);
  try {
    await api(`/api/crm/clientes/${cli.id}`, { method: 'PUT', body: JSON.stringify({ ...cli, etapa: e.target.value }) });
    await carregar();
  } catch (err) { avisar(err.message, false); }
});

// Arrastar e soltar cartões entre as colunas do funil
let arrastandoId = null;
const funilEl = $('funil');
funilEl.addEventListener('dragstart', (e) => {
  const cartao = e.target.closest('.cli-card');
  if (!cartao || e.target.closest('input,select,textarea,button,a,label')) { e.preventDefault(); return; }
  arrastandoId = cartao.dataset.id;
  cartao.classList.add('arrastando');
  e.dataTransfer.effectAllowed = 'move';
  try { e.dataTransfer.setData('text/plain', arrastandoId); } catch {}
});
funilEl.addEventListener('dragend', () => {
  arrastandoId = null;
  funilEl.querySelectorAll('.alvo').forEach((el) => el.classList.remove('alvo'));
  funilEl.querySelectorAll('.arrastando').forEach((el) => el.classList.remove('arrastando'));
});
funilEl.addEventListener('dragover', (e) => {
  const coluna = e.target.closest('.col[data-etapa]');
  if (!coluna || !arrastandoId) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  funilEl.querySelectorAll('.alvo').forEach((el) => { if (el !== coluna) el.classList.remove('alvo'); });
  coluna.classList.add('alvo');
});
funilEl.addEventListener('dragleave', (e) => {
  const coluna = e.target.closest('.col[data-etapa]');
  if (coluna && !coluna.contains(e.relatedTarget)) coluna.classList.remove('alvo');
});
funilEl.addEventListener('drop', async (e) => {
  const coluna = e.target.closest('.col[data-etapa]');
  if (!coluna || !arrastandoId) return;
  e.preventDefault();
  const etapa = coluna.dataset.etapa;
  const cli = clientes.find((c) => c.id === arrastandoId);
  arrastandoId = null;
  coluna.classList.remove('alvo');
  if (!cli || (cli.etapa || 'interessado') === etapa) return;
  try {
    await api(`/api/crm/clientes/${cli.id}`, { method: 'PUT', body: JSON.stringify({ ...cli, etapa }) });
    await carregar();
  } catch (err) { avisar(err.message, false); }
});

$('form-lembrete').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/api/crm/lembretes', { method: 'POST', body: JSON.stringify({ titulo: $('lem-titulo').value, data: $('lem-data').value }) });
    $('lem-titulo').value = '';
    $('lem-data').value = '';
    avisar('Lembrete criado.');
    await carregar();
  } catch (err) { avisar(err.message, false); }
});

iniciar();
