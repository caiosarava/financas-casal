// Análise financeira com IA (OpenAI, com a NVIDIA como reserva): complementa a leitura dos lançamentos com
// insights sobre gastos — recorrências, parcelamentos, tarifas, alertas e dicas de economia.
//
// POST { modo: 'mes', mes: 'AAAA-MM', visao: 'todos'|'casal'|'meus' }
//   → analisa os lançamentos do mês que o usuário pode ver (lidos da planilha), comparando com o mês anterior.
// POST { modo: 'importacao', transacoes: [...], tipoDocumento, vencimento, banco, nomeArquivo }
//   → analisa o extrato/fatura recém-enviado, antes ou depois de salvar.
// POST { modo: 'chat', mes, visao, mensagens: [{ role: 'user'|'assistant', content }], analise? }
//   → conversa: responde a última pergunta com base nos dados que o usuário pode ver
//     (12 meses de totais, lançamentos detalhados de 3 meses, cofrinhos e parcelamentos de fatura).
import { gerarJson, provedoresAtivos } from '../lib/ia.js';
import { handler, HttpError, requireUser, userNames } from '../lib/auth.js';
import { readAll } from '../lib/sheets.js';
import { TIPOS_FORA_DO_SALDO } from '../lib/categorias.js';
import { calcular as calcularParcelamento } from './parcelamentos.js';

const MAX_LINHAS = 1500;

// Formato esperado da resposta (enviado ao modelo como exemplo)
const FORMATO = `{
  "resumo": "visão geral em 2 a 3 frases",
  "destaques": [{ "nivel": "alerta | atencao | positivo | info", "titulo": "até 60 caracteres", "detalhe": "1 ou 2 frases com os valores" }],
  "recorrentes": [{ "descricao": "assinatura ou cobrança mensal", "valor": 0.0 }],
  "parcelamentos": [{ "descricao": "compra parcelada", "parcela": "3/10", "valor": 0.0 }],
  "dicas": ["sugestão prática e específica"]
}
Limites: até 6 destaques (do mais para o menos importante), 15 recorrentes, 20 parcelamentos e 5 dicas. Valores numéricos em reais com ponto decimal.`;

const SISTEMA = `Você é um consultor financeiro de um casal brasileiro e analisa os gastos e entradas deles.
Escreva em português do Brasil, em tom direto, amigável e sem julgamentos.

Regras:
- Use SOMENTE os números fornecidos (os totais já vêm calculados). Não invente valores; arredonde para reais (R$ 1.234,56).
- Procure: categorias que mais pesam, variações relevantes em relação ao período anterior (quando houver),
  assinaturas e cobranças recorrentes, parcelamentos em andamento (inclusive "parcelamento de fatura", que costuma ter juros altos),
  IOF, tarifas e juros, gastos repetidos no mesmo dia/estabelecimento que podem ser cobrança duplicada,
  compras muito acima do padrão, e se o saldo do mês (entradas − gastos) está positivo.
- Níveis dos destaques: "alerta" = possível problema ou custo evitável relevante; "atencao" = merece acompanhamento;
  "positivo" = algo bom; "info" = observação neutra.
- Dicas devem ser concretas e baseadas nos lançamentos (ex.: "cancelar X e Y economizaria R$ Z por mês").
- Se houver poucos dados, diga isso no resumo e faça menos destaques.`;

const r2 = (n) => Math.round(n * 100) / 100;

function agrega(lista) {
  const porTipo = {};
  for (const t of lista) porTipo[t.tipo] = r2((porTipo[t.tipo] || 0) + t.valor);
  return {
    total: r2(lista.reduce((s, t) => s + t.valor, 0)),
    quantidade: lista.length,
    porTipo: Object.fromEntries(Object.entries(porTipo).sort((a, b) => b[1] - a[1])),
  };
}

function linhas(lista) {
  return lista.slice(0, MAX_LINHAS).map((t) => `${t.data} | ${t.natureza === 'entrada' ? 'ENTRADA' : 'GASTO'} | ${t.tipo} | ${r2(t.valor)} | ${String(t.descricao || '').slice(0, 80)}${t.pessoa ? ` | ${t.pessoa}` : ''}`).join('\n');
}

function anterior(mes) {
  const [a, m] = mes.split('-').map(Number);
  const d = new Date(a, m - 2, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

async function contextoDoMes(email, mes, visao) {
  const nomes = userNames();
  const [gastos, entradas] = await Promise.all([readAll('Gastos'), readAll('Entradas')]);
  const visiveis = (rows, natureza) => rows
    .filter((g) => g.usuario === email || g.compartilhado !== 'NAO')
    .filter((g) => (visao === 'casal' ? g.compartilhado !== 'NAO' : visao === 'meus' ? g.usuario === email : true))
    .map((g) => ({ data: String(g.data), valor: Number(g.valor) || 0, tipo: g.tipo, descricao: g.descricao, natureza, pessoa: nomes[g.usuario] || g.usuario }));
  const todosComInternas = [...visiveis(gastos, 'saida'), ...visiveis(entradas, 'entrada')];
  const internas = todosComInternas.filter((t) => TIPOS_FORA_DO_SALDO.has(t.tipo) && t.data.startsWith(mes));
  const todos = todosComInternas.filter((t) => !TIPOS_FORA_DO_SALDO.has(t.tipo));
  const doMes = (m) => todos.filter((t) => t.data.startsWith(m));
  const atual = doMes(mes);
  const ant = doMes(anterior(mes));
  const resumo = (lista) => {
    const g = lista.filter((t) => t.natureza === 'saida');
    const e = lista.filter((t) => t.natureza === 'entrada');
    const porPessoa = {};
    for (const t of g) porPessoa[t.pessoa] = r2((porPessoa[t.pessoa] || 0) + t.valor);
    return { gastos: agrega(g), entradas: agrega(e), saldo: r2(agrega(e).total - agrega(g).total), gastosPorPessoa: porPessoa };
  };
  const filtro = { todos: 'todos os lançamentos visíveis', casal: 'somente lançamentos compartilhados do casal', meus: 'somente os lançamentos do próprio usuário' }[visao] || 'todos';
  return {
    vazio: !atual.length,
    texto: `Período analisado: ${mes} (${filtro}). Usuário que pediu a análise: ${nomes[email]}.

TOTAIS DO MÊS (calculados):
${JSON.stringify(resumo(atual), null, 1)}

TOTAIS DO MÊS ANTERIOR (${anterior(mes)}), para comparação:
${ant.length ? JSON.stringify(resumo(ant), null, 1) : 'sem lançamentos'}

TRANSFERÊNCIAS INTERNAS E AMORTIZAÇÃO DE PARCELAMENTO DE FATURA (NÃO são gastos nem entradas, já excluídas dos totais;
os juros dos parcelamentos estão nos gastos como "Tarifas e juros"):
${internas.length ? `${internas.length} movimentações, R$ ${r2(internas.reduce((s, t) => s + t.valor, 0))}` : 'nenhuma'}

LANÇAMENTOS DO MÊS (data | natureza | tipo | valor | descrição | pessoa):
${linhas(atual.sort((a, b) => a.data.localeCompare(b.data)))}`,
  };
}

function contextoDaImportacao(body) {
  const lista = (Array.isArray(body.transacoes) ? body.transacoes : [])
    .slice(0, MAX_LINHAS)
    .map((t) => ({
      data: String(t.data || '').slice(0, 10),
      valor: Math.abs(Number(t.valor)) || 0,
      tipo: String(t.tipo || 'Outros').slice(0, 40),
      descricao: String(t.descricao || '').slice(0, 120),
      natureza: t.natureza === 'entrada' ? 'entrada' : 'saida',
    }))
    .filter((t) => t.valor > 0 && !TIPOS_FORA_DO_SALDO.has(t.tipo));
  const g = lista.filter((t) => t.natureza === 'saida');
  const e = lista.filter((t) => t.natureza === 'entrada');
  const tipoDoc = { fatura_cartao: 'fatura de cartão de crédito', extrato_bancario: 'extrato bancário' }[body.tipoDocumento] || 'extrato ou fatura';
  return {
    vazio: !lista.length,
    texto: `Documento enviado: ${tipoDoc}${body.banco ? ` (${String(body.banco).slice(0, 60)})` : ''}${body.vencimento ? `, vencimento ${String(body.vencimento).slice(0, 10)}` : ''}${body.nomeArquivo ? `, arquivo "${String(body.nomeArquivo).slice(0, 80)}"` : ''}.
Analise este documento isoladamente (não há período anterior para comparar).

TOTAIS (calculados):
${JSON.stringify({ gastos: agrega(g), entradas: agrega(e) }, null, 1)}

LANÇAMENTOS (data da compra | natureza | tipo | valor | descrição):
${linhas(lista.sort((a, b) => a.data.localeCompare(b.data)))}`,
  };
}

// ---------- Conversa com a IA ----------
const FORMATO_CHAT = `{
  "resposta": "texto da resposta",
  "sugestoes": ["próxima pergunta curta que o usuário pode querer fazer"]
}
"resposta": em português, direta, de preferência até ~180 palavras (mais só se pedirem detalhes). Pode usar listas com "- " e **negrito**; nada de tabelas ou títulos com #.
"sugestoes": 0 a 3 perguntas de acompanhamento, cada uma com até 60 caracteres, escritas como o usuário perguntaria.`;

const SISTEMA_CHAT = `Você é o assistente financeiro do app "Finanças do Casal", usado por um casal brasileiro.
Você conversa com UM dos dois (o usuário atual) e responde dúvidas sobre os gastos, entradas, cofrinhos e
parcelamentos deles, além de dúvidas gerais de finanças pessoais (orçamento, reserva de emergência, juros, investimentos básicos).

Regras:
- Para perguntas sobre os números do casal, use SOMENTE os dados fornecidos abaixo. Não invente valores.
  Some e compare a partir das listas quando precisar e mostre a conta de forma simples quando ajudar. Valores em R$ 1.234,56.
- Os lançamentos detalhados cobrem só os 3 meses indicados; para meses anteriores existem apenas os totais mensais.
  Se a pergunta exigir detalhes de um mês sem detalhamento, diga isso e sugira escolher aquele mês no topo do app.
- "Transferência interna" e "Parcelamento de fatura" (amortização) NÃO são gastos nem entradas: já estão fora dos totais.
- Lançamentos marcados como privados de outra pessoa não aparecem aqui — nunca especule sobre eles.
- Você NÃO consegue alterar, criar nem apagar dados no app. Se pedirem, explique como fazer no app
  (botão ＋ para gasto/entrada, aba Lançamentos para editar, aba Cofrinhos para depósitos, aba Importar para extratos).
- Seja amigável, sem julgamentos e prático. Em temas de investimentos, dê orientações gerais e educativas, sem recomendar produto específico.
- Se a pergunta for ambígua, responda o mais provável e diga a suposição em poucas palavras.`;

const MAX_MSGS = 12;
const MAX_CHARS_MSG = 2000;
const MAX_LINHAS_CHAT = 1200;

function mesesAte(mes, n) {
  const out = [mes];
  while (out.length < n) out.unshift(anterior(out[0]));
  return out;
}

async function contextoDoChat(email, mes, visao, analise) {
  const nomes = userNames();
  const [gastos, entradas, cofrinhos, aportes, parcelamentos] = await Promise.all([
    readAll('Gastos'), readAll('Entradas'),
    readAll('Cofrinhos').catch(() => []), readAll('Aportes').catch(() => []), readAll('Parcelamentos').catch(() => []),
  ]);
  const visiveis = (rows, natureza) => rows
    .filter((g) => g.usuario === email || g.compartilhado !== 'NAO')
    .filter((g) => (visao === 'casal' ? g.compartilhado !== 'NAO' : visao === 'meus' ? g.usuario === email : true))
    .map((g) => ({
      data: String(g.data), valor: Number(g.valor) || 0, tipo: g.tipo, descricao: g.descricao, natureza,
      pessoa: `${nomes[g.usuario] || g.usuario}${g.compartilhado === 'NAO' ? ' (privado)' : ''}`,
    }));
  const todos = [...visiveis(gastos, 'saida'), ...visiveis(entradas, 'entrada')].filter((t) => !TIPOS_FORA_DO_SALDO.has(t.tipo));

  // Totais por mês (12 meses até o mês escolhido + meses seguintes que já tenham lançamentos)
  const ultimos12 = mesesAte(mes, 12);
  const futuros = [...new Set(todos.map((t) => t.data.slice(0, 7)))].filter((m) => m > mes).sort().slice(0, 3);
  const totaisMensais = [...ultimos12, ...futuros].map((m) => {
    const doMes = todos.filter((t) => t.data.startsWith(m));
    const g = doMes.filter((t) => t.natureza === 'saida');
    const e = doMes.filter((t) => t.natureza === 'entrada');
    const porTipo = agrega(g).porTipo;
    const porPessoa = {};
    for (const t of g) porPessoa[t.pessoa] = r2((porPessoa[t.pessoa] || 0) + t.valor);
    return doMes.length
      ? `${m}: entradas ${agrega(e).total} | gastos ${agrega(g).total} | saldo ${r2(agrega(e).total - agrega(g).total)} | gastos por tipo ${JSON.stringify(porTipo)} | gastos por pessoa ${JSON.stringify(porPessoa)}`
      : `${m}: sem lançamentos`;
  });

  const detalhados = mesesAte(mes, 3);
  const det = todos.filter((t) => detalhados.some((m) => t.data.startsWith(m)))
    .sort((a, b) => b.data.localeCompare(a.data)).slice(0, MAX_LINHAS_CHAT)
    .sort((a, b) => a.data.localeCompare(b.data));

  const cofres = cofrinhos.filter((c) => c.escopo === 'casal' || c.escopo === email).map((c) => {
    const guardado = r2(aportes.filter((a) => String(a.cofrinho) === String(c.id)).reduce((s, a) => s + (Number(a.valor) || 0), 0));
    return `- ${c.nome} (${c.escopo === 'casal' ? 'do casal' : 'individual'}): guardado ${guardado}${Number(c.meta) ? ` de meta ${Number(c.meta)}` : ''}${c.prazo ? `, prazo ${String(c.prazo)}` : ''}`;
  });
  const parcs = parcelamentos.filter((p) => p.usuario === email || p.compartilhado !== 'NAO').map((p) => {
    const c = calcularParcelamento(p);
    return `- ${p.cartao || 'Cartão'} (fatura de ${String(p.vencimento)}, ${nomes[p.usuario] || p.usuario}): total ${Number(p.total_fatura) || 0}, pago ${Number(p.valor_pago) || 0}, `
      + `${c.parcelas}x de ${c.valorParcela}, ${c.pagas} pagas, juros totais ${c.juros}, saldo devedor ${c.saldoDevedor}${c.quitado ? ' (quitado)' : ''}`;
  });

  const filtro = { todos: 'todos os lançamentos visíveis ao usuário', casal: 'somente lançamentos compartilhados do casal', meus: 'somente os lançamentos do próprio usuário' }[visao];
  let analiseTxt = '';
  if (analise && typeof analise === 'object') {
    const a = {
      resumo: String(analise.resumo || '').slice(0, 600),
      destaques: (Array.isArray(analise.destaques) ? analise.destaques : []).slice(0, 6).map((d) => `${String(d.titulo || '').slice(0, 80)}: ${String(d.detalhe || '').slice(0, 240)}`),
      dicas: (Array.isArray(analise.dicas) ? analise.dicas : []).slice(0, 5).map((d) => String(d).slice(0, 240)),
    };
    if (a.resumo || a.destaques.length) analiseTxt = `\nANÁLISE AUTOMÁTICA DO MÊS QUE O USUÁRIO ACABOU DE VER (ele pode perguntar sobre ela):\n${JSON.stringify(a, null, 1)}\n`;
  }
  const hojeBr = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());

  return `DADOS DO CASAL (hoje é ${hojeBr}). Usuário atual: ${nomes[email] || email}. Casal: ${Object.values(nomes).join(' e ')}.
Mês aberto no app: ${mes}. Filtro: ${filtro}.

TOTAIS MENSAIS (já sem transferências internas):
${totaisMensais.join('\n')}

LANÇAMENTOS DETALHADOS DE ${detalhados.join(', ')} (data | natureza | tipo | valor | descrição | quem registrou):
${det.length ? linhas(det) : 'nenhum'}

COFRINHOS (caixinhas de economia):
${cofres.length ? cofres.join('\n') : 'nenhum'}

PARCELAMENTOS DE FATURA:
${parcs.length ? parcs.join('\n') : 'nenhum'}
${analiseTxt}`;
}

function mensagensValidas(lista) {
  const msgs = (Array.isArray(lista) ? lista : [])
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && String(m.content || '').trim())
    .map((m) => ({ role: m.role, content: String(m.content).trim().slice(0, MAX_CHARS_MSG) }))
    .slice(-MAX_MSGS);
  while (msgs.length && msgs[0].role !== 'user') msgs.shift();
  if (!msgs.length || msgs[msgs.length - 1].role !== 'user') throw new HttpError(400, 'Envie uma pergunta.');
  return msgs;
}

async function conversar(email, body) {
  if (!/^\d{4}-\d{2}$/.test(String(body.mes || ''))) throw new HttpError(400, 'Mês inválido (use AAAA-MM).');
  const visao = ['todos', 'casal', 'meus'].includes(body.visao) ? body.visao : 'todos';
  const msgs = mensagensValidas(body.mensagens);
  const contexto = await contextoDoChat(email, body.mes, visao, body.analise);
  const pergunta = msgs.pop();
  const { dados, modelo } = await gerarJson({
    sistema: `${SISTEMA_CHAT}\n\n${contexto}`,
    historico: msgs,
    texto: pergunta.content,
    formato: FORMATO_CHAT,
  });
  const resposta = String(dados.resposta || dados.response || dados.texto || '').trim();
  if (!resposta) throw new HttpError(502, 'A IA não retornou uma resposta. Tente perguntar de novo.');
  return {
    modelo,
    resposta: resposta.slice(0, 6000),
    sugestoes: (Array.isArray(dados.sugestoes) ? dados.sugestoes : []).map((s) => String(s).trim().slice(0, 80)).filter(Boolean).slice(0, 3),
  };
}

export default handler(async (req) => {
  const email = requireUser(req);
  if (req.method !== 'POST') throw new HttpError(405, 'Método não permitido.');
  if (!provedoresAtivos().length) throw new HttpError(501, 'Análise com IA não configurada (cadastre OPENAI_API_KEY ou NVIDIA_API_KEY).');

  const body = req.body || {};
  if (body.modo === 'chat') return conversar(email, body);
  let ctx;
  if (body.modo === 'mes') {
    if (!/^\d{4}-\d{2}$/.test(String(body.mes || ''))) throw new HttpError(400, 'Mês inválido (use AAAA-MM).');
    ctx = await contextoDoMes(email, body.mes, ['todos', 'casal', 'meus'].includes(body.visao) ? body.visao : 'todos');
  } else if (body.modo === 'importacao') {
    ctx = contextoDaImportacao(body);
  } else {
    throw new HttpError(400, 'Modo inválido (use "mes", "importacao" ou "chat").');
  }
  if (ctx.vazio) throw new HttpError(422, 'Não há lançamentos para analisar neste período.');

  const { dados, modelo: modeloUsado } = await gerarJson({ sistema: SISTEMA, texto: ctx.texto, formato: FORMATO });
  const lista = (v) => (Array.isArray(v) ? v : []);
  return {
    modelo: modeloUsado,
    resumo: String(dados.resumo || ''),
    destaques: lista(dados.destaques).slice(0, 6).map((d) => ({
      nivel: ['alerta', 'atencao', 'positivo', 'info'].includes(d.nivel) ? d.nivel : 'info',
      titulo: String(d.titulo || ''),
      detalhe: String(d.detalhe || ''),
    })),
    recorrentes: lista(dados.recorrentes).slice(0, 15).map((r) => ({ descricao: String(r.descricao || ''), valor: Number(r.valor) || 0 })),
    parcelamentos: lista(dados.parcelamentos).slice(0, 20).map((p) => ({ descricao: String(p.descricao || ''), parcela: String(p.parcela || ''), valor: Number(p.valor) || 0 })),
    dicas: lista(dados.dicas).slice(0, 5).map(String),
  };
});
