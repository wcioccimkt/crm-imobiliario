// Testes da API do crm-imobiliario com KV simulado. Rode com: npm test
import assert from 'node:assert';
import { handleApi } from '../src/worker.js';

function kvSimulado() {
  const dados = new Map();
  return {
    async get(k) { return dados.has(k) ? dados.get(k) : null; },
    async put(k, v) { dados.set(k, String(v)); },
    async delete(k) { dados.delete(k); },
  };
}

const env = { CRM_KV: kvSimulado(), APP_NAME: 'CRM de Teste', ADMIN_EMAIL: 'admin@example.com' };
const chamar = async (metodo, caminho, corpo, token) => {
  const req = new Request('https://crm.example.com' + caminho, {
    method: metodo,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  const res = await handleApi(env, req, new URL(req.url));
  const texto = await res.text();
  let dados = null;
  try { dados = JSON.parse(texto); } catch { /* CSV */ }
  return { status: res.status, dados, texto };
};

// Status inicial: sem senha, marca configurável
let r = await chamar('GET', '/api/status');
assert.equal(r.status, 200);
assert.equal(r.dados.hasPassword, false);
assert.equal(r.dados.appName, 'CRM de Teste');

// Setup: e-mail não autorizado é recusado; autorizado cria senha
r = await chamar('POST', '/api/setup', { email: 'outro@example.com', password: 'segredo1' });
assert.equal(r.status, 403);
r = await chamar('POST', '/api/setup', { email: 'admin@example.com', password: 'segredo1' });
assert.equal(r.status, 200);
const token = r.dados.token;
assert.ok(token);

// Login errado e certo
r = await chamar('POST', '/api/login', { email: 'admin@example.com', password: 'errada' });
assert.equal(r.status, 401);
r = await chamar('POST', '/api/login', { email: 'admin@example.com', password: 'segredo1' });
assert.equal(r.status, 200);

// Sem token: 401
r = await chamar('GET', '/api/crm/clientes');
assert.equal(r.status, 401);

// Criar cliente com campos novos + histórico de criação
r = await chamar('POST', '/api/crm/clientes', {
  nome: 'Maria Exemplo', whatsapp: '(11) 90000-0001', email: 'maria@example.com',
  interesse: 'Apartamento 2 dorm.', bairroDesejado: 'Centro', faixaPreco: 'Até R$ 600 mil', origem: 'Site',
}, token);
assert.equal(r.status, 200);
const maria = r.dados.cliente;
assert.equal(maria.etapa, 'interessado');
assert.equal(maria.historico.length, 1);
assert.equal(maria.historico[0].tipo, 'criacao');

// Mudança de etapa registrada no histórico; PUT não apaga histórico
r = await chamar('PUT', `/api/crm/clientes/${maria.id}`, { ...maria, etapa: 'visita' }, token);
assert.equal(r.status, 200);
assert.equal(r.dados.cliente.etapa, 'visita');
assert.ok(r.dados.cliente.historico.some((h) => h.tipo === 'etapa' && h.descricao.includes('interessado para visita')));

// Nota e atendimento entram no histórico
r = await chamar('POST', `/api/crm/clientes/${maria.id}/notas`, { texto: 'Prefere andar alto.' }, token);
assert.equal(r.status, 200);
r = await chamar('POST', `/api/crm/clientes/${maria.id}/atendimentos`, { tipo: 'visita', data: '2026-12-20', anotacao: 'Visitou o AP0001 e gostou.' }, token);
assert.equal(r.status, 200);
assert.equal(r.dados.cliente.atendimentos.length, 1);
assert.ok(r.dados.cliente.historico.length >= 4);

// Importar CSV: 1 novo, duplicado e sem nome ignorados
const csv = 'nome;telefone;email;interesse;bairro;faixa de preco;origem;etapa\n'
  + 'João Exemplo;(11) 90000-0002;joao@example.com;Casa;Jardim;Até R$ 900 mil;Indicação;proposta\n'
  + 'Maria Exemplo;(11) 90000-0001;maria@example.com;;;;;\n'
  + ';(11) 90000-0003;semnome@example.com;;;;;\n';
r = await chamar('POST', '/api/crm/clientes/importar', { csv }, token);
assert.equal(r.status, 200);
assert.equal(r.dados.importados, 1);
assert.equal(r.dados.ignorados, 2);

// Exportar CSV contém os dois clientes
r = await chamar('GET', '/api/crm/clientes/exportar.csv', null, token);
assert.equal(r.status, 200);
assert.ok(r.texto.includes('Maria Exemplo') && r.texto.includes('João Exemplo'));

// Lembretes: criar, marcar feito, excluir
r = await chamar('POST', '/api/crm/lembretes', { titulo: 'Ligar para a Maria', data: '2026-12-21' }, token);
assert.equal(r.status, 200);
const lembrete = r.dados.lembrete;
r = await chamar('PUT', `/api/crm/lembretes/${lembrete.id}`, { ...lembrete, feito: true }, token);
assert.equal(r.dados.lembrete.feito, true);
r = await chamar('DELETE', `/api/crm/lembretes/${lembrete.id}`, null, token);
assert.equal(r.status, 200);

// Excluir cliente
r = await chamar('DELETE', `/api/crm/clientes/${maria.id}`, null, token);
assert.equal(r.status, 200);
r = await chamar('GET', '/api/crm/clientes', null, token);
assert.equal(r.dados.clientes.length, 1);
assert.equal(r.dados.clientes[0].nome, 'João Exemplo');
assert.equal(r.dados.clientes[0].etapa, 'proposta');


// Importação grande: 2.500 linhas entram de uma vez (limite é 10.000 por arquivo)
const linhasGrandes = ['nome;telefone;email'];
for (let i = 0; i < 2500; i++) linhasGrandes.push(`Cliente ${i};(13) 90000-${String(i).padStart(4, '0')};cliente${i}@example.com`);
r = await chamar('POST', '/api/crm/clientes/importar', { csv: linhasGrandes.join('\n') }, token);
assert.equal(r.status, 200);
assert.equal(r.dados.importados, 2500);
assert.equal(r.dados.excedentes, 0);
assert.equal(r.dados.totalLinhas, 2500);

console.log('Todos os testes passaram ✅');
