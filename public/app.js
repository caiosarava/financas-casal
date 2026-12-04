// Finanças do Casal — frontend (PWA, JS puro)
import { ajusteSalarioMesSeguinte } from './regras.js';

// ---------- Constantes ----------
const CATS = {
  'Mercado': '🛒', 'Farmácia': '💊', 'Padaria': '🥖', 'iFood': '🛵', 'Restaurante': '🍽️',
  'Transporte': '🚗', 'Combustível': '⛽', 'Contas da casa': '🏠', 'Saúde': '🩺',
  'Lazer': '🎉', 'Compras': '🛍️', 'Assinaturas': '📺', 'Educação': '🎓', 'Impostos e taxas': '🧾',
  'Seguros': '🛡️', 'Tarifas e juros': '🏦', 'Transferências': '💸', 'Transferência interna': '🔁', 'Parcelamento de fatura': '🧾', 'Outros': '📦',
};
const CATS_E = {
  'Salário': '💼', 'Pix recebido': '⚡', 'Depósito': '🏦', 'Transferência': '↪️', 'Rendimentos': '📈', 'Outras entradas': '💵',
  'Transferência interna': '🔁',
};
const RAPIDOS = ['Mercado', 'Farmácia', 'Padaria', 'iFood'];
const RAPIDOS_E = ['Salário', 'Pix recebido', 'Depósito', 'Transferência'];
const ENDPOINT = { saida: '/api/gastos', entrada: '/api/entradas' };
// Transferência entre contas do próprio casal / pagamento de fatura: registrada, mas fora de gastos, entradas e saldo
const INTERNA = 'Transferência interna';
// Amortização de parcelamento de fatura: devolve compras já contadas (os juros vão à parte, como gasto)
const PARC_FATURA = 'Parcelamento de fatura';
const conta = (g) => g.tipo !== INTERNA && g.tipo !== PARC_FATURA;
const emojiDe = (tipo) => CATS[tipo] || CATS_E[tipo] || '📦';
const catsDe = (natureza) => (natureza === 'entrada' ? CATS_E : CATS);
const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const fmt = (v) => brl.format(v || 0);
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const hoje = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const parseValor = (s) => {
  let t = String(s).trim().replace(/[R$\s]/g, '');
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  return Number(t);
};

// Regra do salário no mês seguinte (mesma lógica do servidor, em public/regras.js)
const ajusteSalario = (t) => (t.natureza === 'entrada' && state.user
  ? ajusteSalarioMesSeguinte({ data: t.data, tipo: t.tipo }, state.user.email, state.config?.regraSalarioMesSeguinte || [])
  : null);
const dataBR = (iso) => iso.split('-').reverse().join('/');

// ---------- Estado ----------
const state = {
  token: lerLS('fc_token'),
  user: null,
  config: null,
  mes: lerSS('fc_mes') || hoje().slice(0, 7),
  ano: new Date().getFullYear(),
  visao: lerLS('fc_visao') || 'todos',
  view: 'inicio',
  cache: {},          // mes -> { gastos[], entradas[] }
  metas: null,
  charts: {},
  importados: [],
  filtroDono: lerLS('fc_filtro_dono') || 'todos', // Lançamentos: todos | casal | privado
  filtroPessoa: lerLS('fc_filtro_pessoa') || '', // dentro de "Casal": '' = ambos, ou e-mail de quem registrou
  analises: {},       // cache das análises com IA por mês/visão
};

// Mês em exibição: lembrado durante a sessão (sobrevive a "atualizar a tela")
function lerSS(k) { try { return sessionStorage.getItem(k); } catch { return null; } }
function mudarMes(mes) {
  if (!/^\d{4}-\d{2}$/.test(mes || '')) return;
  state.mes = mes;
  try { sessionStorage.setItem('fc_mes', mes); } catch { /* ignore */ }
}

function lerLS(k) { try { return localStorage.getItem(k); } catch { return null; } }
function gravarLS(k, v) { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* ignore */ } }

// ---------- API ----------
async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = {};
  try { data = await res.json(); } catch { /* sem corpo */ }
  if (res.status === 401 && path !== '/api/auth') { sair(); throw new Error(data.error || 'Sessão expirada.'); }
  if (!res.ok) { const e = new Error(data.error || `Erro ${res.status}`); e.status = res.status; e.detalhes = data.detalhes; throw e; }
  return data;
}

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('show'), 2800);
}
const carregando = (on) => $('#carregando').classList.toggle('hidden', !on);

// ---------- Login ----------
async function iniciar() {
  try {
    state.config = await api('/api/config');
  } catch (e) {
    mostrarLogin(`Não foi possível carregar a configuração: ${e.message}`);
    return;
  }
  if (state.token) {
    try {
      const { user } = await api('/api/auth');
      state.user = user;
      return entrarNoApp();
    } catch { gravarLS('fc_token', null); state.token = null; }
  }
  mostrarLogin();
}

function mostrarLogin(erro = '') {
  $('#app').classList.add('hidden');
  $('#tela-login').classList.remove('hidden');
  $('#login-erro').textContent = erro;
  if (!state.config?.googleClientId) {
    $('#login-erro').textContent ||= 'GOOGLE_CLIENT_ID não configurado no servidor.';
    return;
  }
  const render = () => {
    if (!window.google?.accounts?.id) return setTimeout(render, 200);
    google.accounts.id.initialize({ client_id: state.config.googleClientId, callback: aoLogarGoogle, auto_select: true });
    google.accounts.id.renderButton($('#google-btn'), { theme: 'filled_blue', size: 'large', shape: 'pill', text: 'signin_with', locale: 'pt-BR' });
    google.accounts.id.prompt();
  };
  render();
}

async function aoLogarGoogle({ credential }) {
  try {
    carregando(true);
    const { token, user } = await api('/api/auth', { method: 'POST', body: { credential } });
    state.token = token;
    state.user = user;
    gravarLS('fc_token', token);
    entrarNoApp();
  } catch (e) {
    $('#login-erro').textContent = e.message;
  } finally { carregando(false); }
}

function sair() {
  gravarLS('fc_token', null);
  state.token = null;
  state.user = null;
  state.cache = {};
  try { google.accounts.id.disableAutoSelect(); } catch { /* ignore */ }
  mostrarLogin();
}

function entrarNoApp() {
  $('#tela-login').classList.add('hidden');
  $('#app').classList.remove('hidden');
  $('#saudacao').textContent = `Olá, ${state.user.nome} 👋`;
  montarFormularioGasto();
  $$('#filtro-visao button').forEach((b) => b.classList.toggle('on', b.dataset.v === state.visao));
  const params = new URLSearchParams(location.search);
  irPara(params.get('view') || 'inicio');
  if (params.get('acao') === 'novo') abrirGasto();
  if (params.get('acao') === 'entrada') abrirGasto(null, 'entrada');
}

// ---------- Navegação ----------
const TITULOS = { inicio: 'Início', gastos: 'Lançamentos', metas: 'Cofrinhos', importar: 'Importar extrato' };
function irPara(view) {
  state.view = TITULOS[view] ? view : 'inicio';
  $$('.view').forEach((v) => v.classList.toggle('hidden', v.id !== `view-${state.view}`));
  $$('.nav button').forEach((b) => b.classList.toggle('on', b.dataset.view === state.view));
  $('#titulo-tela').textContent = TITULOS[state.view];
  window.scrollTo(0, 0);
  atualizarView();
}

function atualizarView() {
  if (state.view === 'inicio') return renderInicio();
  if (state.view === 'gastos') return renderLista();
  if (state.view === 'metas') return renderMetas();
  if (state.view === 'importar') { renderOpenFinance(); return renderHistorico(); }
}

function mesLabel(mes) {
  const [a, m] = mes.split('-').map(Number);
  const t = new Date(a, m - 1, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
  return t.charAt(0).toUpperCase() + t.slice(1);
}
function deslocarMes(mes, delta) {
  const [a, m] = mes.split('-').map(Number);
  const d = new Date(a, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

async function dadosDoMes(mes, forcar = false) {
  if (!state.cache[mes] || forcar) {
    const [g, e] = await Promise.all([api(`/api/gastos?mes=${mes}`), api(`/api/entradas?mes=${mes}`)]);
    state.cache[mes] = {
      gastos: g.itens.map((x) => ({ ...x, natureza: 'saida' })),
      entradas: e.itens.map((x) => ({ ...x, natureza: 'entrada' })),
    };
  }
  return state.cache[mes];
}

function filtrarVisao(gastos) {
  if (state.visao === 'casal') return gastos.filter((g) => g.compartilhado);
  if (state.visao === 'meus') return gastos.filter((g) => g.meu);
  return gastos;
}

const nomeDe = (email) => state.user.usuarios.find((u) => u.email === email)?.nome || email.split('@')[0];

// Cores: séries categóricas validadas (azul / laranja) — claro e escuro.
const escuro = () => matchMedia('(prefers-color-scheme: dark)').matches;
const COR_PESSOAS = () => (escuro() ? ['#3987e5', '#d95926'] : ['#2a78d6', '#eb6834']);
const corPessoa = (email) => {
  const i = state.user.usuarios.findIndex((u) => u.email === email);
  return COR_PESSOAS()[i < 0 ? 0 : i % 2];
};
const compacto = (v) => (v >= 1000 ? `R$ ${(v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil` : `R$ ${v}`);
const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();

// ---------- Dashboard ----------
async function renderInicio() {
  $('#mes-label').textContent = mesLabel(state.mes);
  let atual, anterior;
  try {
    [atual, anterior] = await Promise.all([dadosDoMes(state.mes), dadosDoMes(deslocarMes(state.mes, -1))]);
  } catch (e) { toast(e.message); return; }
  if (state.view !== 'inicio') return;
  const g = filtrarVisao(atual.gastos).filter(conta);
  const gAnt = filtrarVisao(anterior.gastos).filter(conta);
  const ent = filtrarVisao(atual.entradas).filter(conta);
  const totalEnt = ent.reduce((s, x) => s + x.valor, 0);
  const total = g.reduce((s, x) => s + x.valor, 0);
  const totalAnt = gAnt.reduce((s, x) => s + x.valor, 0);

  $('#total-mes').textContent = fmt(total);
  if (totalAnt > 0) {
    const pct = ((total - totalAnt) / totalAnt) * 100;
    $('#comparativo').textContent = `${pct >= 0 ? '▲' : '▼'} ${Math.abs(pct).toFixed(0)}% vs mês anterior (${fmt(totalAnt)})`;
  } else {
    $('#comparativo').textContent = `${g.length} gasto${g.length === 1 ? '' : 's'} no mês`;
  }

  // Balanço do mês
  const saldo = totalEnt - total;
  $('#bal-entradas').textContent = fmt(totalEnt);
  $('#bal-gastos').textContent = fmt(total);
  $('#bal-saldo').textContent = `${saldo < 0 ? '−' : ''}${fmt(Math.abs(saldo))}`;
  $('#bal-saldo').className = saldo < 0 ? 'neg' : 'pos';

  // Por pessoa
  const soma = (lista, email) => lista.filter((x) => x.usuario === email).reduce((s, x) => s + x.valor, 0);
  $('#cards-pessoas').innerHTML = `<h3>Por pessoa</h3><table class="tabela-pessoas">
    <thead><tr><th></th><th>Entradas</th><th>Gastos</th></tr></thead><tbody>
    ${state.user.usuarios.map((u) => `<tr><td><i class="dot" style="background:${corPessoa(u.email)}"></i>${esc(u.nome)}</td>
      <td class="pos">${fmt(soma(ent, u.email))}</td><td>${fmt(soma(g, u.email))}</td></tr>`).join('')}
    <tr><td class="sub">Compartilhados</td><td>${fmt(ent.filter((x) => x.compartilhado).reduce((s, x) => s + x.valor, 0))}</td>
      <td>${fmt(g.filter((x) => x.compartilhado).reduce((s, x) => s + x.valor, 0))}</td></tr>
    </tbody></table>`;

  // Por tipo (barra horizontal, uma cor — magnitude)
  const porTipo = Object.keys(CATS)
    .map((t) => ({ t, v: g.filter((x) => x.tipo === t).reduce((s, x) => s + x.valor, 0) }))
    .filter((x) => x.v > 0)
    .sort((a, b) => b.v - a.v);
  $('#legenda-tipo').innerHTML = porTipo.length
    ? porTipo.map((x) => `<li data-tipo="${esc(x.t)}"><span>${CATS[x.t]} ${esc(x.t)}</span><span>${((x.v / total) * 100).toFixed(0)}%</span></li>`).join('')
    : '';
  $$('#legenda-tipo li').forEach((li) => li.addEventListener('click', () => {
    $('#filtro-tipo').value = li.dataset.tipo;
    irPara('gastos');
  }));

  if (!window.Chart) { setTimeout(renderInicio, 300); return; }
  Chart.defaults.font.family = 'Inter, system-ui, sans-serif';
  Chart.defaults.color = css('--muted');
  Chart.defaults.borderColor = css('--border');
  const tooltip = { callbacks: { label: (c) => ` ${c.dataset.label ? c.dataset.label + ': ' : ''}${fmt(c.parsed.x ?? c.parsed.y)}` } };

  desenhar('tipo', $('#chart-tipo'), porTipo.length ? {
    type: 'bar',
    data: {
      labels: porTipo.map((x) => `${CATS[x.t]} ${x.t}`),
      datasets: [{ data: porTipo.map((x) => x.v), backgroundColor: css('--primary'), borderRadius: 4, borderSkipped: 'start', barThickness: 14 }],
    },
    options: {
      indexAxis: 'y', maintainAspectRatio: false,
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => ` ${fmt(c.parsed.x)} (${((c.parsed.x / total) * 100).toFixed(0)}%)` } } },
      scales: { x: { grid: { color: css('--border') }, ticks: { callback: compacto, maxTicksLimit: 5, maxRotation: 0 } }, y: { grid: { display: false } } },
      onClick: (_, els) => { if (els[0]) { $('#filtro-tipo').value = porTipo[els[0].index].t; irPara('gastos'); } },
    },
  } : null);
  $('#chart-tipo').parentElement.style.height = `${Math.max(160, porTipo.length * 30 + 40)}px`;

  // Por pessoa e tipo (barras empilhadas, uma série por pessoa)
  desenhar('pessoa', $('#chart-pessoa'), porTipo.length ? {
    type: 'bar',
    data: {
      labels: porTipo.map((x) => `${CATS[x.t]} ${x.t}`),
      datasets: state.user.usuarios.map((u) => ({
        label: u.nome,
        data: porTipo.map((x) => g.filter((y) => y.tipo === x.t && y.usuario === u.email).reduce((s, y) => s + y.valor, 0)),
        backgroundColor: corPessoa(u.email),
        borderColor: css('--card'), borderWidth: { right: 2 }, borderRadius: 4, borderSkipped: false, barThickness: 14,
      })),
    },
    options: {
      indexAxis: 'y', maintainAspectRatio: false,
      plugins: { legend: { position: 'top', align: 'start', labels: { boxWidth: 10, boxHeight: 10, useBorderRadius: true, borderRadius: 5 } }, tooltip },
      scales: { x: { stacked: true, grid: { color: css('--border') }, ticks: { callback: compacto, maxTicksLimit: 5, maxRotation: 0 } }, y: { stacked: true, grid: { display: false } } },
    },
  } : null);
  $('#chart-pessoa').parentElement.style.height = `${Math.max(180, porTipo.length * 30 + 70)}px`;

  // Evolução acumulada: mês atual vs anterior
  const dias = new Date(...state.mes.split('-').map(Number), 0).getDate();
  const acumulado = (lista) => {
    const porDia = Array(31).fill(0);
    lista.forEach((x) => { porDia[Number(x.data.slice(8, 10)) - 1] += x.valor; });
    let s = 0;
    return porDia.map((v) => (s += v));
  };
  const ehMesAtual = state.mes === hoje().slice(0, 7);
  const diaHoje = Number(hoje().slice(8, 10));
  const serieAtual = acumulado(g).slice(0, dias).map((v, i) => (ehMesAtual && i + 1 > diaHoje ? null : v));
  desenhar('dia', $('#chart-dia'), (g.length || gAnt.length) ? {
    type: 'line',
    data: {
      labels: Array.from({ length: dias }, (_, i) => i + 1),
      datasets: [
        { label: 'Este mês', data: serieAtual, borderColor: css('--primary'), backgroundColor: css('--primary'), borderWidth: 2, pointRadius: 0, pointHoverRadius: 5, tension: .2 },
        { label: 'Mês anterior', data: acumulado(gAnt).slice(0, dias), borderColor: css('--muted'), borderDash: [4, 4], borderWidth: 2, pointRadius: 0, pointHoverRadius: 4, tension: .2 },
      ],
    },
    options: {
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { position: 'top', align: 'start', labels: { boxWidth: 10, boxHeight: 2 } },
        tooltip: { callbacks: { title: (c) => `Dia ${c[0].label}`, label: (c) => ` ${c.dataset.label}: ${fmt(c.parsed.y)}` } },
      },
      scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 8 } }, y: { grid: { color: css('--border') }, ticks: { callback: compacto, maxTicksLimit: 5 } } },
    },
  } : null);

  renderMetasMini();
  renderCardAnalise();
  renderCardParcelamentos();
}

function desenhar(nome, canvas, config) {
  state.charts[nome]?.destroy();
  delete state.charts[nome];
  const box = canvas.parentElement;
  box.querySelector('.vazio')?.remove();
  if (!config) {
    canvas.classList.add('hidden');
    box.insertAdjacentHTML('beforeend', '<p class="vazio">Nenhum gasto neste mês.<br><small>Use ‹ › ou toque no nome do mês para ver outros meses.</small></p>');
    return;
  }
  canvas.classList.remove('hidden');
  state.charts[nome] = new Chart(canvas, config);
}


// ---------- Lista ----------
async function renderLista() {
  $('.mes-label-2').textContent = mesLabel(state.mes);
  const ul = $('#lista-gastos');
  let dados;
  try { dados = await dadosDoMes(state.mes); } catch (e) { toast(e.message); return; }
  const filtro = $('#filtro-tipo').value;
  let itens = [...dados.gastos, ...dados.entradas];
  if (filtro === '__saida') itens = dados.gastos;
  else if (filtro === '__entrada') itens = dados.entradas;
  else if (filtro) itens = itens.filter((g) => g.tipo === filtro);
  // Filtro de visibilidade próprio da tela de Lançamentos
  if (state.filtroDono === 'casal') {
    itens = itens.filter((g) => g.compartilhado);
    if (state.filtroPessoa) itens = itens.filter((g) => g.usuario === state.filtroPessoa);
  } else if (state.filtroDono === 'privado') itens = itens.filter((g) => !g.compartilhado && g.meu);
  renderFiltroPessoa();
  $$('#filtro-dono button').forEach((b) => b.classList.toggle('on', b.dataset.d === state.filtroDono));
  itens = itens.sort((a, b) => b.data.localeCompare(a.data) || (a.natureza === 'entrada' ? -1 : 1));
  const soma = (n) => itens.filter((g) => g.natureza === n && conta(g)).reduce((s, g) => s + g.valor, 0);
  const internas = itens.filter((g) => !conta(g));
  $('#resumo-lista').textContent = itens.length
    ? `${itens.length} lançamento${itens.length === 1 ? '' : 's'} · gastos ${fmt(soma('saida'))} · entradas ${fmt(soma('entrada'))}`
      + (internas.length ? ` · ↔ ${internas.length} fora do saldo (transferências/amortizações)` : '')
    : '';
  if (!itens.length) {
    const pessoa = state.filtroDono === 'casal' && state.filtroPessoa ? ` registrado por ${nomeDe(state.filtroPessoa)}` : '';
    const motivo = state.filtroDono === 'casal' ? `compartilhado com o casal${pessoa}` : state.filtroDono === 'privado' ? 'só seu (privado)' : '';
    ul.innerHTML = `<li class="vazio">Nenhum lançamento ${motivo ? `${motivo} ` : ''}neste mês.<br>Use ‹ › ou toque no nome do mês para ver outros meses.</li>`;
    return;
  }
  const sinal = (g) => (g.natureza === 'entrada' ? 1 : -1);
  let html = '';
  let diaAtual = '';
  for (const g of itens) {
    if (g.data !== diaAtual) {
      diaAtual = g.data;
      const totalDia = itens.filter((x) => x.data === g.data && conta(x)).reduce((s, x) => s + sinal(x) * x.valor, 0);
      const d = new Date(`${g.data}T12:00:00`).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: 'short' });
      html += `<li class="dia linha-entre"><span>${d.charAt(0).toUpperCase() + d.slice(1)}</span><span>${totalDia > 0 ? '+' : totalDia < 0 ? '−' : ''}${fmt(Math.abs(totalDia))}</span></li>`;
    }
    const entrada = g.natureza === 'entrada';
    html += `<li class="item" data-id="${esc(g.id)}" data-n="${g.natureza}">
      <span class="emoji" style="background:${corPessoa(g.usuario)}22">${emojiDe(g.tipo)}</span>
      <span class="info"><b>${esc(g.descricao || g.tipo)}</b>
        <small>${esc(g.tipo)} · ${esc(nomeDe(g.usuario))}${g.compartilhado ? '' : '<span class="badge">🔒 só eu</span>'}${g.origem === 'folha' ? '<span class="badge">folha</span>' : g.origem === 'openfinance' ? '<span class="badge">open finance</span>' : g.origem === 'pdf' || g.origem === 'planilha' ? '<span class="badge">importado</span>' : ''}</small></span>
      <span class="valor ${!conta(g) ? 'interna' : entrada ? 'pos' : ''}">${!conta(g) ? '↔ ' : entrada ? '+' : '−'}${fmt(g.valor)}</span></li>`;
  }
  ul.innerHTML = html;
  $$('li.item', ul).forEach((li) => li.addEventListener('click', () => {
    const g = itens.find((x) => x.id === li.dataset.id && x.natureza === li.dataset.n);
    if (g.meu) abrirGasto(g, g.natureza);
    else toast(`Registrado por ${nomeDe(g.usuario)} — só quem registrou pode editar.`);
  }));
}

// Sub-filtro do "Casal": Ambos / cada pessoa (quem registrou)
function renderFiltroPessoa() {
  const el = $('#filtro-pessoa');
  const visivel = state.filtroDono === 'casal';
  el.classList.toggle('hidden', !visivel);
  if (!visivel) return;
  if (state.filtroPessoa && !state.user.usuarios.some((u) => u.email === state.filtroPessoa)) state.filtroPessoa = '';
  el.innerHTML = [{ email: '', nome: 'Ambos' }, ...state.user.usuarios].map((u) => `<button data-p="${esc(u.email)}" class="${u.email === state.filtroPessoa ? 'on' : ''}">${u.email ? `<i class="dot" style="background:${corPessoa(u.email)}"></i>` : '👫 '}${esc(u.nome)}</button>`).join('');
  $$('button', el).forEach((b) => b.addEventListener('click', () => {
    state.filtroPessoa = b.dataset.p;
    gravarLS('fc_filtro_pessoa', state.filtroPessoa);
    renderLista();
  }));
}

// ---------- Formulário de lançamento (gasto ou entrada) ----------
const opcoes = (cats, sel) => Object.keys(cats).map((t) => `<option value="${t}" ${t === sel ? 'selected' : ''}>${cats[t]} ${t}</option>`).join('');

function montarFormularioGasto() {
  if (montarFormularioGasto.ok) return;
  montarFormularioGasto.ok = true;
  $('#filtro-tipo').innerHTML = `<option value="">Todos os lançamentos</option>
    <option value="__saida">💸 Só gastos</option><option value="__entrada">💰 Só entradas</option>
    <optgroup label="Gastos">${opcoes(CATS)}</optgroup><optgroup label="Entradas">${opcoes(Object.fromEntries(Object.entries(CATS_E).filter(([k]) => k !== INTERNA)))}</optgroup>`;
  $('#sel-tipo').addEventListener('change', marcarRapido);
  $('#sel-tipo').addEventListener('change', avisoRegra);
  $('#form-gasto').data.addEventListener('change', avisoRegra);
  $$('#seg-natureza button').forEach((b) => b.addEventListener('click', () => definirNatureza(b.dataset.n)));
}

function marcarRapido() {
  $$('#tipos-rapidos button').forEach((b) => b.classList.toggle('on', b.dataset.tipo === $('#sel-tipo').value));
}

function avisoRegra() {
  const f = $('#form-gasto');
  const novo = !f.id.value;
  const aj = novo ? ajusteSalario({ natureza: f.dataset.natureza, tipo: f.tipo.value, data: f.data.value }) : null;
  $('#aviso-regra').classList.toggle('hidden', !aj);
  if (aj) $('#aviso-regra').textContent = `📅 Salário do último dia útil do mês: será considerado em ${dataBR(aj.data)} (1º dia útil do mês seguinte).`;
}

function definirNatureza(natureza, tipo) {
  const f = $('#form-gasto');
  f.dataset.natureza = natureza;
  const entrada = natureza === 'entrada';
  $$('#seg-natureza button').forEach((b) => b.classList.toggle('on', b.dataset.n === natureza));
  const cats = catsDe(natureza);
  const padrao = tipo || lerLS(entrada ? 'fc_ultimo_tipo_e' : 'fc_ultimo_tipo') || (entrada ? 'Salário' : 'Mercado');
  $('#sel-tipo').innerHTML = opcoes(cats, cats[padrao] ? padrao : Object.keys(cats)[0]);
  $('#tipos-rapidos').innerHTML = (entrada ? RAPIDOS_E : RAPIDOS)
    .map((t) => `<button type="button" data-tipo="${t}">${cats[t]} ${t}</button>`).join('');
  $$('#tipos-rapidos button').forEach((b) => b.addEventListener('click', () => { $('#sel-tipo').value = b.dataset.tipo; marcarRapido(); }));
  marcarRapido();
  avisoRegra();
  $('#inp-descricao').placeholder = entrada ? 'Ex.: salário de novembro' : 'Ex.: compra da semana';
  if (!f.id.value) $('#dlg-gasto-titulo').textContent = entrada ? 'Nova entrada' : 'Novo gasto';
  if (!f.id.value) {
    const comp = lerLS(entrada ? 'fc_ultimo_comp_e' : 'fc_ultimo_comp') || 'SIM';
    $$('input[name=compartilhado]', f).forEach((r) => { r.checked = r.value === comp; });
  }
}

function abrirGasto(g = null, natureza = 'saida') {
  const f = $('#form-gasto');
  f.reset();
  $('#gasto-erro').textContent = '';
  f.id.value = g?.id || '';
  f.valor.value = g ? String(g.valor.toFixed(2)).replace('.', ',') : '';
  f.data.value = g?.data || hoje();
  f.descricao.value = g?.descricao || '';
  definirNatureza(natureza, g?.tipo);
  if (g) $$('input[name=compartilhado]', f).forEach((r) => { r.checked = r.value === (g.compartilhado ? 'SIM' : 'NAO'); });
  $('#seg-natureza').classList.toggle('hidden', Boolean(g));
  if (g) $('#dlg-gasto-titulo').textContent = natureza === 'entrada' ? 'Editar entrada' : 'Editar gasto';
  $('#btn-excluir-gasto').classList.toggle('hidden', !g);
  avisoRegra();
  $('#dlg-gasto').showModal();
  if (!g) setTimeout(() => f.valor.focus(), 50);
}

async function salvarGasto(ev) {
  ev.preventDefault();
  const f = ev.target;
  const natureza = f.dataset.natureza || 'saida';
  const entrada = natureza === 'entrada';
  const valor = parseValor(f.valor.value);
  if (!(valor > 0)) { $('#gasto-erro').textContent = 'Informe um valor maior que zero.'; return; }
  const body = {
    id: f.id.value || undefined,
    valor,
    tipo: f.tipo.value,
    data: f.data.value,
    descricao: f.descricao.value.trim(),
    compartilhado: $('input[name=compartilhado]:checked', f).value === 'SIM',
  };
  const btn = $('button[type=submit]', f);
  btn.disabled = true;
  try {
    const resp = await api(ENDPOINT[natureza], { method: body.id ? 'PUT' : 'POST', body });
    const dataSalva = resp.itens?.[0]?.data || body.data;
    gravarLS(entrada ? 'fc_ultimo_tipo_e' : 'fc_ultimo_tipo', body.tipo);
    gravarLS(entrada ? 'fc_ultimo_comp_e' : 'fc_ultimo_comp', body.compartilhado ? 'SIM' : 'NAO');
    $('#dlg-gasto').close();
    toast(dataSalva !== body.data
      ? `Salário registrado em ${dataBR(dataSalva)} (1º dia útil do mês seguinte) ✔`
      : `${entrada ? 'Entrada' : 'Gasto'} ${body.id ? 'atualizad' : 'registrad'}${entrada ? 'a' : 'o'} ✔`);
    state.analises = {};
    state.cache = {};
    mudarMes(dataSalva.slice(0, 7));
    atualizarView();
  } catch (e) {
    $('#gasto-erro').textContent = e.message;
  } finally { btn.disabled = false; }
}

async function excluirGasto() {
  const f = $('#form-gasto');
  const id = f.id.value;
  const natureza = f.dataset.natureza || 'saida';
  if (!id || !confirm(`Excluir ${natureza === 'entrada' ? 'esta entrada' : 'este gasto'}?`)) return;
  try {
    await api(`${ENDPOINT[natureza]}?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
    $('#dlg-gasto').close();
    toast('Excluído');
    state.cache = {};
    state.analises = {};
    atualizarView();
  } catch (e) { $('#gasto-erro').textContent = e.message; }
}

// ---------- Parcelamentos de fatura (pagamento parcial) ----------
// Parcela de "Parcelamento de fatura" = amortização (fora dos gastos: devolve compras já contadas) + juros (gasto).
const RE_PARC_FATURA = /parcelamento (de |da )?fatura|parc\.? (de )?fatura|financiamento (de |da )?fatura|parcelamento do saldo|fatura parcelada/i;

async function carregarParcelamentos(forcar = false) {
  if (!state.parcelamentos || forcar) state.parcelamentos = (await api('/api/parcelamentos')).itens;
  return state.parcelamentos;
}

const normRotulo = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');

// Acha o parcelamento cadastrado a que uma parcela "k/n de R$ V" pertence
function acharParcelamento(lista, { rotulo, n, valor }) {
  const ativos = lista.filter((p) => p.meu);
  if (rotulo) {
    const r = ativos.find((p) => p.rotulo && normRotulo(p.rotulo) === normRotulo(rotulo));
    if (r) return r;
  }
  const porValor = ativos.filter((p) => p.parcelas === n && (!p.valorParcela || Math.abs(p.valorParcela - valor) <= Math.max(1, valor * 0.05)));
  return porValor.length === 1 ? porValor[0] : porValor.find((p) => !p.quitado) || null;
}

// Fatura: identifica as parcelas do parcelamento e calcula a divisão amortização × juros
function tratarParcelasDeFatura(itens) {
  const lista = state.parcelamentos || [];
  for (const t of itens) {
    if (t.natureza !== 'saida' || !RE_PARC_FATURA.test(t.descricao)) continue;
    const kn = [...t.descricao.matchAll(/(\d{1,2})\s*\/\s*(\d{1,2})(?!\d)/g)].map((m) => [Number(m[1]), Number(m[2])]).filter(([k, n]) => k >= 1 && k <= n && n <= 48).pop();
    const rotulo = (t.descricao.match(/\(([^)]{3,30})\)/) || [])[1] || '';
    t.tipo = PARC_FATURA;
    t.parc = { k: kn?.[0] || 0, n: kn?.[1] || 0, rotulo, valor: t.valor };
    const p = kn ? acharParcelamento(lista, { rotulo, n: kn[1], valor: t.valor }) : null;
    t.parcRef = p?.id || null;
    t.acaoParc = null;
    if (p && p.valorParcela) {
      const amort = Math.min(t.valor, Math.round((p.financiado / p.parcelas) * 100) / 100);
      const juros = Math.max(0, Math.round((t.valor - amort) * 100) / 100);
      t.divisao = { amort, juros, cartao: p.cartao };
      t.nota = `Parcela ${t.parc.k}/${t.parc.n} do parcelamento da fatura ${p.cartao} (${dataBR(p.vencimento)}): ${fmt(amort)} de amortização (fora dos gastos — as compras já foram contadas) + ${fmt(juros)} de juros (entra como gasto).`;
    } else {
      t.divisao = null;
      t.nota = 'Parcelamento de fatura sem cadastro: por enquanto a parcela inteira fica fora dos gastos. Cadastre quanto foi parcelado para separar os juros.';
      t.acaoParc = { cartao: state.importInfo?.banco || '', parcelas: t.parc.n || '', valorParcela: t.valor, rotulo, parcelasPagas: t.parc.k || 0 };
    }
  }
}

// Extrato: pagamento de fatura menor que o total da fatura importada = pagamento parcial
function verificarPagamentosParciais(itens) {
  const faturas = (state.historico || []).filter((h) => h.meu && h.tipoDocumento === 'fatura_cartao' && h.vencimento && h.gastos);
  const pagamentos = itens.filter((t) => t.tipo === INTERNA && t.natureza === 'saida' && RE_PAG_FATURA.test(t.descricao));
  const porFatura = new Map();
  for (const t of pagamentos) {
    const dias = (h) => Math.abs((new Date(t.data) - new Date(h.vencimento)) / 864e5);
    const f = faturas.filter((h) => dias(h) <= 10).sort((a, b) => dias(a) - dias(b))[0];
    if (!f) continue;
    if (!porFatura.has(f.id)) porFatura.set(f.id, { f, itens: [] });
    porFatura.get(f.id).itens.push(t);
  }
  for (const { f, itens: pags } of porFatura.values()) {
    const total = Math.round((f.gastos.total - (f.entradas?.total || 0)) * 100) / 100;
    const pago = Math.round(pags.reduce((s, t) => s + t.valor, 0) * 100) / 100;
    const cadastro = (state.parcelamentos || []).find((p) => p.meu && p.vencimento === f.vencimento);
    const ultimo = pags[pags.length - 1];
    if (pago >= total - 1) continue;
    if (cadastro) {
      ultimo.nota = `Pagamento parcial da fatura ${cadastro.cartao} (${dataBR(f.vencimento)}): ${fmt(cadastro.financiado)} parcelados em ${cadastro.parcelas}× — cadastrado ✔`;
      ultimo.acaoParc = null;
      continue;
    }
    ultimo.nota = `⚠️ Pagamento parcial: a fatura ${f.banco || ''} com vencimento ${dataBR(f.vencimento)} somava ${fmt(total)} e foram pagos ${fmt(pago)} — faltam ${fmt(total - pago)}. Se você parcelou o restante, cadastre o parcelamento.`;
    ultimo.acaoParc = { cartao: f.banco || '', vencimento: f.vencimento, totalFatura: total, valorPago: pago };
  }
}

async function renderCardParcelamentos() {
  const card = $('#card-parcelamentos');
  let lista;
  try { lista = await carregarParcelamentos(); } catch { card.classList.add('hidden'); return; }
  card.classList.remove('hidden');
  const ativos = lista.filter((p) => !p.quitado);
  const devido = ativos.reduce((s, p) => s + p.saldoDevedor, 0);
  card.innerHTML = `<div class="linha-entre"><h3>💳 Parcelamentos de fatura</h3>
      <button type="button" class="btn-chip" id="btn-novo-parc">＋ Pagamento parcial</button></div>
    ${lista.length ? `${ativos.length ? `<p class="sub" style="margin:0 0 8px">Saldo devedor: <b>${fmt(devido)}</b> (já com juros)</p>` : ''}
      ${lista.map((p) => `<button type="button" class="parc-item ${p.quitado ? 'quitado' : ''}" data-parc="${esc(p.id)}">
        <span><b>${esc(p.cartao)} · fatura ${dataBR(p.vencimento)}</b>${p.meu ? '' : ` <span class="badge">${esc(p.nomeUsuario)}</span>`}
          <small>${p.quitado ? '✅ Quitado' : `${p.pagas}/${p.parcelas} parcelas pagas · faltam ${fmt(p.saldoDevedor)}`}</small>
          <small>Fatura ${fmt(p.totalFatura)} · pago ${fmt(p.valorPago)} · parcelado ${fmt(p.financiado)}${p.valorParcela ? ` em ${p.parcelas}× ${fmt(p.valorParcela)} · juros ${fmt(p.juros)}` : ''}</small></span>
        ${p.valorParcela ? `<span class="progresso"><span style="width:${(p.pagas / p.parcelas) * 100}%"></span></span>` : ''}
      </button>`).join('')}`
    : '<p class="sub" style="margin:0">Pagou só parte de uma fatura e parcelou o resto? Cadastre aqui: o app separa os juros das parcelas e mostra o saldo devedor.</p>'}`;
  $('#btn-novo-parc').addEventListener('click', (e) => { e.stopPropagation(); abrirParcelamento(); });
  $$('[data-parc]', card).forEach((b) => b.addEventListener('click', () => abrirParcelamento(lista.find((p) => p.id === b.dataset.parc))));
}

function abrirParcelamento(p = null, pre = {}) {
  const f = $('#form-parc');
  f.reset();
  $('#parc-erro').textContent = '';
  f.id.value = p?.id || '';
  const v = (x) => (x || x === 0 ? String(Number(x).toFixed(2)).replace('.', ',') : '');
  f.cartao.value = p?.cartao ?? pre.cartao ?? '';
  f.vencimento.value = p?.vencimento ?? pre.vencimento ?? '';
  f.totalFatura.value = v(p?.totalFatura ?? pre.totalFatura);
  f.valorPago.value = v(p?.valorPago ?? pre.valorPago);
  f.parcelas.value = p?.parcelas ?? pre.parcelas ?? '';
  f.valorParcela.value = v(p?.valorParcela || pre.valorParcela);
  f.parcelasPagas.value = p?.pagas ?? pre.parcelasPagas ?? 0;
  f.rotulo.value = p?.rotulo ?? pre.rotulo ?? '';
  $$('input[name=compartilhado]', f).forEach((r) => { r.checked = r.value === ((p ? p.compartilhado : true) ? 'SIM' : 'NAO'); });
  const somenteLeitura = p && !p.meu;
  $$('input', f).forEach((i) => { i.disabled = somenteLeitura; });
  $('#btn-salvar-parc').classList.toggle('hidden', somenteLeitura);
  $('#btn-excluir-parc').classList.toggle('hidden', !p || !p.meu);
  $('#parc-titulo').textContent = p ? 'Parcelamento de fatura' : 'Pagamento parcial de fatura';
  previaParcelamento();
  $('#dlg-parc').showModal();
}

function previaParcelamento() {
  const f = $('#form-parc');
  const total = parseValor(f.totalFatura.value) || 0;
  const pago = parseValor(f.valorPago.value) || 0;
  const n = Number(f.parcelas.value) || 0;
  const vp = parseValor(f.valorParcela.value) || 0;
  const fin = Math.max(0, total - pago);
  let t = total ? `Parcelado (financiado): <b>${fmt(fin)}</b>` : 'Informe o total da fatura e quanto foi pago.';
  if (fin && n && vp) {
    const juros = Math.max(0, n * vp - fin);
    t += ` · ${n}× ${fmt(vp)} = ${fmt(n * vp)} · <b>juros ${fmt(juros)}</b> (${((juros / fin) * 100).toFixed(1)}% sobre o parcelado).<br>
      Em cada parcela: ${fmt(fin / n)} de amortização (fora dos gastos) + ${fmt(vp - fin / n)} de juros (gasto).`;
  } else if (fin && n) t += ' · informe o valor da parcela para separar os juros.';
  $('#parc-previa').innerHTML = t;
}

async function salvarParcelamento(ev) {
  ev.preventDefault();
  const f = ev.target;
  const body = {
    acao: f.id.value ? 'editar' : 'criar', id: f.id.value || undefined,
    cartao: f.cartao.value.trim(), vencimento: f.vencimento.value, rotulo: f.rotulo.value.trim(),
    totalFatura: parseValor(f.totalFatura.value), valorPago: f.valorPago.value.trim() ? parseValor(f.valorPago.value) : 0,
    parcelas: Number(f.parcelas.value), valorParcela: f.valorParcela.value.trim() ? parseValor(f.valorParcela.value) : 0,
    parcelasPagas: Number(f.parcelasPagas.value) || 0,
    compartilhado: $('input[name=compartilhado]:checked', f).value === 'SIM',
  };
  try {
    await api('/api/parcelamentos', { method: 'POST', body });
    $('#dlg-parc').close();
    toast('Parcelamento salvo 💳');
    await carregarParcelamentos(true);
    if (state.importados.length) { // revisão aberta: recalcula as linhas
      tratarParcelasDeFatura(state.importados);
      verificarPagamentosParciais(state.importados);
      renderImportados();
    }
    if (state.view === 'inicio') renderCardParcelamentos();
  } catch (e) { $('#parc-erro').textContent = e.message; }
}

async function excluirParcelamento() {
  const id = $('#form-parc').id.value;
  if (!id || !confirm('Excluir este parcelamento? Os lançamentos já importados não mudam.')) return;
  try {
    await api(`/api/parcelamentos?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
    $('#dlg-parc').close();
    toast('Parcelamento excluído');
    await carregarParcelamentos(true);
    renderCardParcelamentos();
  } catch (e) { $('#parc-erro').textContent = e.message; }
}

// ---------- Apagar meus lançamentos ----------
async function abrirApagar() {
  const f = $('#form-apagar');
  f.reset();
  $('#apagar-erro').textContent = '';
  $('#apagar-mes-label').textContent = `Só ${mesLabel(state.mes).toLowerCase()}`;
  $('#btn-confirmar-apagar').disabled = true;
  $('#dlg-apagar').showModal();
  previaApagar();
}

let todosLancamentos = null; // contagem de "todos os meses", buscada só quando necessário
async function previaApagar() {
  const f = $('#form-apagar');
  const el = $('#apagar-previa');
  const todos = f.periodo.value === 'todos';
  el.textContent = 'Calculando…';
  try {
    let gastos;
    let entradas;
    if (todos) {
      todosLancamentos ||= await Promise.all([api('/api/gastos'), api('/api/entradas')]);
      [gastos, entradas] = todosLancamentos.map((r) => r.itens.filter((g) => g.meu));
    } else {
      const d = await dadosDoMes(state.mes);
      gastos = d.gastos.filter((g) => g.meu);
      entradas = d.entradas.filter((g) => g.meu);
    }
    const nG = f.gastos.checked ? gastos.length : 0;
    const nE = f.entradas.checked ? entradas.length : 0;
    const periodo = todos ? 'em todos os meses' : `em ${mesLabel(state.mes).toLowerCase()}`;
    el.innerHTML = nG + nE
      ? `Serão apagados <b>${nG} gasto${nG === 1 ? '' : 's'}</b> e <b>${nE} entrada${nE === 1 ? '' : 's'}</b> registrados por você ${periodo}. <b>Não dá para desfazer pelo app</b> (a planilha guarda o histórico de versões).`
      : `Você não tem lançamentos ${periodo} para apagar.`;
    f.dataset.total = nG + nE;
  } catch (e) {
    el.textContent = e.message;
    f.dataset.total = 0;
  }
  validarApagar();
}

function validarApagar() {
  const f = $('#form-apagar');
  $('#btn-confirmar-apagar').disabled = !(Number(f.dataset.total) > 0 && f.confirmacao.value.trim().toUpperCase() === 'APAGAR'
    && (f.gastos.checked || f.entradas.checked));
}

async function confirmarApagar(ev) {
  ev.preventDefault();
  const f = ev.target;
  const btn = $('#btn-confirmar-apagar');
  btn.disabled = true;
  carregando(true);
  try {
    const qs = `todos=1&confirmar=APAGAR${f.periodo.value === 'mes' ? `&mes=${state.mes}` : ''}`;
    let total = 0;
    if (f.gastos.checked) total += (await api(`/api/gastos?${qs}`, { method: 'DELETE' })).apagados;
    if (f.entradas.checked) total += (await api(`/api/entradas?${qs}`, { method: 'DELETE' })).apagados;
    $('#dlg-apagar').close();
    toast(`${total} lançamento${total === 1 ? '' : 's'} apagado${total === 1 ? '' : 's'} 🗑️`);
    state.cache = {};
    state.analises = {};
    todosLancamentos = null;
    atualizarView();
  } catch (e) {
    $('#apagar-erro').textContent = e.message;
    validarApagar();
  } finally { carregando(false); }
}

// ---------- Análise com IA (NVIDIA) ----------
// Erro com o diagnóstico de cada tentativa (modelo, código, mensagem) para descobrir a causa
function erroAnaliseHtml(e) {
  const t = e.detalhes?.tentativas || [];
  return `<p class="erro">${esc(e.message)}</p>${t.length ? `<details class="detalhes-ia"><summary>Detalhes técnicos</summary><ul>${t.map((x) => `<li><b>${esc(x.modelo)}</b> → ${esc(String(x.status))}: ${esc(x.msg)}</li>`).join('')}</ul></details>` : ''}`;
}
const chaveAnalise = () => `${state.mes}|${state.visao}`;

function renderCardAnalise() {
  const card = $('#card-analise');
  card.classList.toggle('hidden', !state.config?.analiseIaHabilitada);
  if (!state.config?.analiseIaHabilitada) return;
  const pronta = state.analises[chaveAnalise()];
  $('#btn-analise-atualizar').classList.toggle('hidden', !pronta);
  if (pronta) renderAnalise($('#analise-mes'), pronta);
  else {
    $('#analise-mes').innerHTML = `<p class="sub">A IA analisa os lançamentos de ${esc(mesLabel(state.mes).toLowerCase())} e aponta assinaturas, parcelamentos, tarifas, cobranças suspeitas e onde economizar.</p>
      <button class="btn largo" id="btn-analise-mes">Gerar análise</button>`;
    $('#btn-analise-mes').addEventListener('click', () => analisarMes());
  }
}

async function analisarMes(forcar = false) {
  const chave = chaveAnalise();
  if (state.analises[chave] && !forcar) return renderCardAnalise();
  const box = $('#analise-mes');
  box.innerHTML = '<p class="sub">✨ Analisando os lançamentos com IA…</p><div class="spinner" style="margin:8px auto"></div>';
  try {
    state.analises[chave] = await api('/api/analise', { method: 'POST', body: { modo: 'mes', mes: state.mes, visao: state.visao } });
    if (chave === chaveAnalise()) renderCardAnalise();
  } catch (e) {
    box.innerHTML = `${erroAnaliseHtml(e)}<button class="btn largo" id="btn-analise-mes">Tentar novamente</button>`;
    $('#btn-analise-mes').addEventListener('click', () => analisarMes(true));
  }
}

async function analisarImportacao() {
  const itens = state.importados.filter((t) => t.sel);
  const lista = itens.length ? itens : state.importados;
  const box = $('#import-analise');
  const btn = $('#btn-analise-import');
  btn.disabled = true;
  box.innerHTML = '<p class="sub">✨ Analisando o extrato com IA…</p><div class="spinner" style="margin:8px auto"></div>';
  try {
    const dados = await api('/api/analise', {
      method: 'POST',
      body: {
        modo: 'importacao',
        ...state.importInfo,
        transacoes: lista.map(({ data, descricao, valor, natureza, tipo }) => ({ data, descricao, valor, natureza, tipo })),
      },
    });
    renderAnalise(box, dados);
    btn.classList.add('hidden');
  } catch (e) {
    box.innerHTML = erroAnaliseHtml(e);
    btn.textContent = '↻ Tentar novamente';
  } finally { btn.disabled = false; }
}

function renderAnalise(el, a) {
  const icone = { alerta: '🚨', atencao: '⚠️', positivo: '✅', info: 'ℹ️' };
  const somaRec = a.recorrentes.reduce((s, r) => s + r.valor, 0);
  const somaParc = a.parcelamentos.reduce((s, p) => s + p.valor, 0);
  el.innerHTML = `
    <p class="resumo-ia">${esc(a.resumo)}</p>
    ${a.destaques.length ? `<ul class="destaques-ia">${a.destaques.map((d) => `<li class="${d.nivel}"><b>${icone[d.nivel]} ${esc(d.titulo)}</b>${esc(d.detalhe)}</li>`).join('')}</ul>` : ''}
    ${a.recorrentes.length ? `<h4>🔁 Recorrentes / assinaturas · ${fmt(somaRec)}</h4>
      <table class="tabela-ia">${a.recorrentes.map((r) => `<tr><td>${esc(r.descricao)}</td><td>${fmt(r.valor)}</td></tr>`).join('')}</table>` : ''}
    ${a.parcelamentos.length ? `<h4>💳 Parcelamentos · ${fmt(somaParc)} no período</h4>
      <table class="tabela-ia">${a.parcelamentos.map((p) => `<tr><td>${esc(p.descricao)} <span class="sub">${esc(p.parcela)}</span></td><td>${fmt(p.valor)}</td></tr>`).join('')}</table>` : ''}
    ${a.dicas.length ? `<h4>💡 Dicas</h4><ul class="dicas-ia">${a.dicas.map((d) => `<li>${esc(d)}</li>`).join('')}</ul>` : ''}
    <small class="rodape-ia">Análise gerada por IA (${esc(a.modelo)}). Confira os valores antes de tomar decisões.</small>`;
}

// ---------- Conversa com a IA ----------
// Uma conversa por mês + visão (Tudo/Casal/Meus), guardada na sessão do navegador
const SUGESTOES_INICIAIS = [
  'Onde estamos gastando mais este mês?',
  'Comparado ao mês passado, o que mudou?',
  'Quais assinaturas temos?',
  'Quanto dá para guardar por mês?',
  'Como estão nossos cofrinhos?',
];
const chaveChat = () => `fc_chat|${state.mes}|${state.visao}`;
function lerChat() {
  try { const c = JSON.parse(sessionStorage.getItem(chaveChat()) || 'null'); if (c && Array.isArray(c.msgs)) return c; } catch { /* sem armazenamento */ }
  return { msgs: [], sugestoes: SUGESTOES_INICIAIS };
}
function gravarChat(c) { try { sessionStorage.setItem(chaveChat(), JSON.stringify(c)); } catch { /* sem armazenamento */ } }

// Markdown simples da resposta (negrito, itálico, listas, parágrafos) — sempre a partir de texto escapado
function mdSimples(texto) {
  const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|[\s(])\*(?!\s)(.+?)\*(?=[\s).,!?:;]|$)/g, '$1<i>$2</i>');
  const out = [];
  let lista = null;
  const fechar = () => { if (lista) { out.push(`<${lista.tag}>${lista.itens.map((i) => `<li>${i}</li>`).join('')}</${lista.tag}>`); lista = null; } };
  for (const bruta of String(texto).split('\n')) {
    const l = bruta.trim();
    const ul = l.match(/^[-•*]\s+(.*)$/);
    const ol = l.match(/^\d+[.)]\s+(.*)$/);
    if (ul || ol) {
      const tag = ul ? 'ul' : 'ol';
      if (lista?.tag !== tag) { fechar(); lista = { tag, itens: [] }; }
      lista.itens.push(inline((ul || ol)[1]));
    } else {
      fechar();
      if (l) out.push(`<p>${inline(l.replace(/^#+\s*/, ''))}</p>`);
    }
  }
  fechar();
  return out.join('');
}

function abrirChat(pergunta) {
  if (!state.config?.analiseIaHabilitada) return toast('Conversa com IA não configurada.');
  const visao = { todos: 'tudo o que você vê', casal: 'só os do casal', meus: 'só os seus' }[state.visao] || '';
  $('#chat-escopo').textContent = `${mesLabel(state.mes)} · ${visao} · últimos 12 meses`;
  renderChat();
  const dlg = $('#dlg-chat');
  if (!dlg.open) dlg.showModal();
  if (pergunta) enviarChat(pergunta);
  else setTimeout(() => $('#chat-inp').focus(), 50);
}

function renderChat() {
  const c = lerChat();
  const box = $('#chat-msgs');
  box.innerHTML = c.msgs.length
    ? c.msgs.map((m) => (m.role === 'user'
      ? `<div class="chat-msg user">${esc(m.content)}</div>`
      : `<div class="chat-msg assistant">${mdSimples(m.content)}</div>`)).join('')
      + (c.modelo ? `<small class="chat-rodape">Respostas geradas por IA (${esc(c.modelo)}). Confira os valores antes de decidir.</small>` : '')
    : `<p class="chat-boas-vindas">Pergunte o que quiser sobre os gastos, entradas, cofrinhos e parcelamentos de vocês — ou tire dúvidas de finanças.<br>A IA vê os lançamentos que você pode ver no app.</p>`;
  if (state.chatEnviando) box.insertAdjacentHTML('beforeend', '<div class="chat-msg assistant chat-digitando" aria-label="A IA está escrevendo"><span></span><span></span><span></span></div>');
  if (state.chatErro) {
    box.insertAdjacentHTML('beforeend', `<div class="chat-msg assistant erro-chat">${erroAnaliseHtml(state.chatErro)}<button type="button" class="btn" id="btn-chat-repetir">↻ Tentar novamente</button></div>`);
    $('#btn-chat-repetir').addEventListener('click', () => enviarChat());
  }
  const sug = state.chatEnviando || state.chatErro ? [] : (c.sugestoes || []);
  $('#chat-sugestoes').innerHTML = sug.map((s) => `<button type="button">${esc(s)}</button>`).join('');
  $$('#chat-sugestoes button').forEach((b, i) => b.addEventListener('click', () => enviarChat(sug[i])));
  $('#btn-chat-enviar').disabled = !!state.chatEnviando;
  $('#btn-chat-limpar').classList.toggle('hidden', !c.msgs.length);
  box.scrollTop = box.scrollHeight;
}

// pergunta = texto novo; sem pergunta = repetir a última (após erro)
async function enviarChat(pergunta) {
  if (state.chatEnviando) return;
  const c = lerChat();
  if (pergunta !== undefined) {
    const t = String(pergunta).trim();
    if (!t) return;
    c.msgs.push({ role: 'user', content: t });
  }
  if (!c.msgs.length || c.msgs[c.msgs.length - 1].role !== 'user') return;
  gravarChat(c);
  const chave = chaveChat();
  state.chatEnviando = true;
  state.chatErro = null;
  renderChat();
  try {
    const r = await api('/api/analise', {
      method: 'POST',
      body: { modo: 'chat', mes: state.mes, visao: state.visao, mensagens: c.msgs.slice(-12), analise: state.analises[chaveAnalise()] || null },
    });
    c.msgs.push({ role: 'assistant', content: r.resposta });
    c.sugestoes = r.sugestoes || [];
    c.modelo = r.modelo;
    if (chave === chaveChat()) gravarChat(c);
    else try { sessionStorage.setItem(chave, JSON.stringify(c)); } catch { /* sem armazenamento */ }
  } catch (e) {
    state.chatErro = e;
  } finally {
    state.chatEnviando = false;
    if ($('#dlg-chat').open) renderChat();
  }
}

function limparChat() {
  if (!confirm('Começar uma nova conversa? As mensagens desta conversa serão apagadas.')) return;
  try { sessionStorage.removeItem(chaveChat()); } catch { /* sem armazenamento */ }
  state.chatErro = null;
  renderChat();
}

// ---------- Cofrinhos (metas do casal e individuais) ----------
const EMOJIS_COFRE = ['🐷', '✈️', '🏠', '🚗', '🎓', '💍', '👶', '🏖️', '🛟', '🎮', '💻', '🐶', '🎁', '💰'];

async function carregarCofrinhos(forcar = false) {
  if (!state.metas || forcar) state.metas = await api('/api/metas');
  return Array.isArray(state.metas?.cofrinhos) ? state.metas.cofrinhos : [];
}

// Quanto falta por mês até o prazo (ou null)
function ritmoCofre(c) {
  if (!c.meta || !c.prazo || c.guardado >= c.meta) return null;
  const hojeIso = hoje();
  if (c.prazo <= hojeIso) return { atrasado: true };
  const [a1, m1] = hojeIso.split('-').map(Number);
  const [a2, m2] = c.prazo.split('-').map(Number);
  const meses = Math.max(1, (a2 - a1) * 12 + (m2 - m1));
  return { meses, porMes: (c.meta - c.guardado) / meses };
}
const prazoCurto = (iso) => {
  const t = new Date(`${iso}T12:00:00`).toLocaleDateString('pt-BR', { month: 'short', year: 'numeric' }).replace('.', '').replace(' de ', '/');
  return t;
};

function cardCofre(c) {
  const pct = c.meta ? Math.min(100, (c.guardado / c.meta) * 100) : 0;
  const r = ritmoCofre(c);
  const linha2 = c.meta
    ? (c.guardado >= c.meta ? '🎉 Meta atingida!' : `${pct.toFixed(0)}% de ${fmt(c.meta)}${c.prazo ? ` · até ${prazoCurto(c.prazo)}` : ''}`)
    : 'Sem meta definida';
  return `<button class="cofre" data-cofre="${esc(c.id)}">
    <span class="cofre-emoji">${esc(c.emoji)}</span>
    <span class="cofre-info"><b>${esc(c.nome)}</b><strong>${fmt(c.guardado)}</strong>
      ${c.meta ? `<span class="progresso"><span style="width:${pct}%"></span></span>` : ''}
      <small>${linha2}</small>
      ${r && !r.atrasado ? `<small>${fmt(r.porMes)}/mês para chegar lá</small>` : r?.atrasado ? '<small class="erro" style="margin:0">Prazo vencido</small>' : ''}
    </span></button>`;
}

async function renderMetas() {
  let cofres;
  try { cofres = await carregarCofrinhos(true); } catch (e) { toast(e.message); return; }
  const casal = cofres.filter((c) => c.escopo === 'casal');
  const meus = cofres.filter((c) => c.escopo === 'individual');
  const soma = (l) => l.reduce((s, c) => s + c.guardado, 0);
  $('#cofre-total').textContent = fmt(soma(cofres));
  $('#cofre-total-sub').textContent = `👫 casal ${fmt(soma(casal))} · 🙋 meus ${fmt(soma(meus))}`;
  const vazio = (escopo) => `<button class="cofre cofre-novo" data-novo-cofre="${escopo}"><span class="cofre-emoji">＋</span><span class="cofre-info"><b>Criar cofrinho</b><small>${escopo === 'casal' ? 'Ex.: viagem, reserva de emergência, casa' : 'Ex.: curso, presente, aquele gadget'}</small></span></button>`;
  $('#cofres-casal').innerHTML = casal.map(cardCofre).join('') + vazio('casal');
  $('#cofres-meus').innerHTML = meus.map(cardCofre).join('') + vazio('individual');
  $$('#view-metas [data-cofre]').forEach((b) => b.addEventListener('click', () => abrirCofre(b.dataset.cofre)));
  $$('#view-metas [data-novo-cofre]').forEach((b) => b.addEventListener('click', () => abrirFormCofre(null, b.dataset.novoCofre)));
}

async function renderMetasMini() {
  let cofres;
  try { cofres = await carregarCofrinhos(); } catch { return; }
  const total = cofres.reduce((s, c) => s + c.guardado, 0);
  const destaque = [...cofres].sort((a, b) => (b.meta ? b.guardado / b.meta : 0) - (a.meta ? a.guardado / a.meta : 0) || b.guardado - a.guardado).slice(0, 3);
  $('#card-metas-mini').innerHTML = `<h3>🐷 Cofrinhos · ${fmt(total)}</h3>${destaque.length ? destaque.map((c) => {
    const pct = c.meta ? Math.min(100, (c.guardado / c.meta) * 100) : 0;
    return `<div style="margin-top:8px"><div class="meta-num"><span>${esc(c.emoji)} ${esc(c.nome)}${c.escopo === 'casal' ? '' : ' <span class="badge">só eu</span>'}</span>
      <span><b style="font-size:.95rem">${fmt(c.guardado)}</b>${c.meta ? ` / ${fmt(c.meta)}` : ''}</span></div>
      ${c.meta ? `<div class="progresso"><div style="width:${pct}%"></div></div>` : ''}</div>`;
  }).join('') : '<p class="sub">Crie cofrinhos para guardar dinheiro para seus objetivos.</p>'}`;
  $('#card-metas-mini').onclick = () => irPara('metas');
}

function abrirCofre(id) {
  const c = state.metas.cofrinhos.find((x) => x.id === id);
  if (!c) return;
  state.cofreAberto = id;
  const pct = c.meta ? Math.min(100, (c.guardado / c.meta) * 100) : 0;
  const r = ritmoCofre(c);
  $('#cofre-detalhe').innerHTML = `
    <div class="cofre-topo"><span class="cofre-emoji grande">${esc(c.emoji)}</span>
      <div><h3 style="margin:0">${esc(c.nome)}</h3><small class="sub">${c.escopo === 'casal' ? '👫 Cofrinho do casal' : '🔒 Só seu'}</small></div></div>
    <div class="meta-num"><span>Guardado<br><b>${fmt(c.guardado)}</b></span><span style="text-align:right">Meta<br><b>${c.meta ? fmt(c.meta) : '—'}</b></span></div>
    ${c.meta ? `<div class="progresso"><div style="width:${pct}%"></div></div>` : ''}
    <p class="sub">${c.meta && c.guardado >= c.meta ? '🎉 Meta atingida! Parabéns!'
    : c.meta ? `Faltam ${fmt(Math.max(0, c.meta - c.guardado))}${r && !r.atrasado ? ` — cerca de ${fmt(r.porMes)} por mês até ${prazoCurto(c.prazo)}` : r?.atrasado ? ' — o prazo já passou' : ''}.`
      : 'Defina uma meta para acompanhar o progresso.'}</p>
    <div class="meta-acoes">
      <button type="button" class="btn" data-mov="resgate" ${c.guardado > 0 ? '' : 'disabled'}>↩ Resgatar</button>
      <button type="button" class="btn primario" data-mov="aporte">＋ Guardar</button>
    </div>
    ${c.movimentos.length ? `<ul class="aportes">${c.movimentos.map((m) => `<li>
      <span>${dataBR(m.data)} · ${esc(nomeDe(m.usuario))}${m.obs ? ` · ${esc(m.obs)}` : ''}</span>
      <span><b class="${m.valor < 0 ? 'neg' : ''}">${m.valor < 0 ? '−' : '+'}${fmt(Math.abs(m.valor))}</b>${m.meu ? `<button type="button" data-del-mov="${esc(m.id)}" aria-label="Excluir movimentação">✕</button>` : ''}</span></li>`).join('')}</ul>`
    : '<p class="sub">Nenhuma movimentação ainda.</p>'}
    <div class="acoes" style="margin-top:12px">
      <button type="button" class="btn perigo" data-apagar-cofre>Apagar</button>
      <button type="button" class="btn" data-editar-cofre>Editar</button>
      <button type="button" class="btn" data-fechar>Fechar</button>
    </div>`;
  const dlg = $('#dlg-cofre');
  $$('[data-mov]', dlg).forEach((b) => b.addEventListener('click', () => abrirMovimento(c, b.dataset.mov)));
  $$('[data-del-mov]', dlg).forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('Excluir esta movimentação?')) return;
    try { await api(`/api/metas?id=${encodeURIComponent(b.dataset.delMov)}`, { method: 'DELETE' }); toast('Excluída'); await recarregarCofre(); } catch (e) { toast(e.message); }
  }));
  $('[data-editar-cofre]', dlg).addEventListener('click', () => { dlg.close(); abrirFormCofre(c); });
  $('[data-apagar-cofre]', dlg).addEventListener('click', async () => {
    const msg = c.guardado > 0
      ? `Apagar o cofrinho "${c.nome}" e todas as ${c.movimentos.length} movimentações (${fmt(c.guardado)} guardados)? Isto não pode ser desfeito.`
      : `Apagar o cofrinho "${c.nome}"?`;
    if (!confirm(msg)) return;
    try {
      await api(`/api/metas?cofrinho=${encodeURIComponent(c.id)}&confirmar=1`, { method: 'DELETE' });
      dlg.close(); toast('Cofrinho apagado'); state.metas = null; renderMetas();
    } catch (e) { toast(e.message); }
  });
  $('[data-fechar]', dlg).addEventListener('click', () => dlg.close());
  if (!dlg.open) dlg.showModal();
}

async function recarregarCofre() {
  await carregarCofrinhos(true);
  renderMetas();
  if (state.cofreAberto && $('#dlg-cofre').open) abrirCofre(state.cofreAberto);
}

function abrirFormCofre(c, escopo = 'casal') {
  const f = $('#form-cofre');
  f.reset();
  $('#cofre-erro').textContent = '';
  f.id.value = c?.id || '';
  f.nome.value = c?.nome || '';
  f.emoji.value = c?.emoji || '🐷';
  f.meta.value = c?.meta ? String(c.meta.toFixed(2)).replace('.', ',') : '';
  f.prazo.value = c?.prazo || '';
  const esc0 = c ? c.escopo : escopo;
  $$('input[name=escopo]', f).forEach((r) => { r.checked = r.value === esc0; r.disabled = Boolean(c); });
  $('#form-cofre-titulo').textContent = c ? 'Editar cofrinho' : 'Novo cofrinho';
  $('#emojis-cofre').innerHTML = EMOJIS_COFRE.map((e) => `<button type="button" data-emoji="${e}" class="${e === f.emoji.value ? 'on' : ''}">${e}</button>`).join('');
  $$('#emojis-cofre button').forEach((b) => b.addEventListener('click', () => {
    f.emoji.value = b.dataset.emoji;
    $$('#emojis-cofre button').forEach((x) => x.classList.toggle('on', x === b));
  }));
  $('#dlg-cofre-form').showModal();
  setTimeout(() => f.nome.focus(), 50);
}

async function salvarFormCofre(ev) {
  ev.preventDefault();
  const f = ev.target;
  const meta = f.meta.value.trim() ? parseValor(f.meta.value) : 0;
  if (!f.nome.value.trim()) { $('#cofre-erro').textContent = 'Dê um nome ao cofrinho.'; return; }
  if (!(meta >= 0)) { $('#cofre-erro').textContent = 'Meta inválida.'; return; }
  const body = { nome: f.nome.value.trim(), emoji: f.emoji.value, meta, prazo: f.prazo.value };
  try {
    if (f.id.value) await api('/api/metas', { method: 'POST', body: { acao: 'editar', id: f.id.value, ...body } });
    else await api('/api/metas', { method: 'POST', body: { acao: 'criar', escopo: $('input[name=escopo]:checked', f).value, ...body } });
    $('#dlg-cofre-form').close();
    toast(f.id.value ? 'Cofrinho atualizado ✔' : 'Cofrinho criado 🐷');
    await recarregarCofre();
  } catch (e) { $('#cofre-erro').textContent = e.message; }
}

function abrirMovimento(c, acao) {
  const f = $('#form-meta');
  f.reset();
  $('#meta-erro').textContent = '';
  f.acao.value = acao;
  f.cofrinho.value = c.id;
  f.data.value = hoje();
  $('#dlg-meta-titulo').textContent = acao === 'resgate' ? `↩ Resgatar de ${c.emoji} ${c.nome}` : `＋ Guardar em ${c.emoji} ${c.nome}`;
  $('#dlg-meta').showModal();
  setTimeout(() => f.valor.focus(), 50);
}

async function salvarMeta(ev) {
  ev.preventDefault();
  const f = ev.target;
  const valor = parseValor(f.valor.value);
  if (!(valor > 0)) { $('#meta-erro').textContent = 'Informe um valor maior que zero.'; return; }
  try {
    await api('/api/metas', { method: 'POST', body: { acao: f.acao.value, cofrinho: f.cofrinho.value, valor, data: f.data.value, obs: f.obs.value.trim() } });
    $('#dlg-meta').close();
    toast(f.acao.value === 'resgate' ? 'Valor resgatado ✔' : 'Valor guardado ✔ 💰');
    await recarregarCofre();
  } catch (e) { $('#meta-erro').textContent = e.message; }
}

// ---------- Importação de extrato / fatura (PDF, CSV, XLS, XLSX) ----------
function lerBase64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1]);
    r.onerror = reject;
    r.readAsDataURL(file);
  });
}

const ehPdf = (file) => /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
const ehCsv = (file) => /\.(csv|txt)$/i.test(file.name) || file.type === 'text/csv';

async function importarPdf(file) {
  if (!file) return;
  const status = $('#import-status');
  $('#import-revisao').classList.add('hidden');
  // Impressão digital do arquivo: avisa se ele já foi importado antes
  state.importArquivo = { nome: file.name, hash: await hashArquivo(file) };
  const anteriores = (await carregarHistorico().catch(() => [])).filter((h) => h.hash && h.hash === state.importArquivo.hash);
  avisoArquivoRepetido(anteriores);
  renderHistorico();
  const pdf = ehPdf(file);
  status.textContent = state.config.iaHabilitada ? '🤖 Lendo o arquivo com IA… isso pode levar até 1 minuto.' : '📄 Lendo o arquivo…';
  carregando(true);
  let resultado;
  try {
    // Planilhas viram uma tabela (linhas × colunas) antes de qualquer coisa
    const linhas = pdf ? null : await lerPlanilha(file);
    if (linhas && !linhas.length) throw new Error('A planilha está vazia.');
    const local = () => (pdf ? lerPdfLocal(file) : interpretarTabela(linhas));
    if (pdf) {
      carregando(false); // a leitura pode pedir a senha do PDF
      resultado = await lerHoleriteLocal(file).catch(() => null);
      carregando(true);
    }
    if (resultado) {
      // demonstrativo de pagamento lido localmente
    } else if (state.config.iaHabilitada) {
      try {
        const body = pdf
          ? { pdf: await lerBase64(file) }
          : { texto: linhas.map((l) => l.map((c) => String(c).replace(/\|/g, '/')).join(' | ')).join('\n'), nome: file.name };
        try {
          resultado = await api('/api/importar', { method: 'POST', body });
        } catch (e) {
          // PDF que a IA não consegue abrir (senha, arquivo grande ou fora do padrão): envia o texto extraído aqui
          if (!pdf || !(e.status === 400 || e.status === 413 || e.status === 422)) throw e;
          status.textContent = '🔐 Extraindo o texto do PDF para a IA…';
          carregando(false);
          const texto = await textoDoPdf(file);
          carregando(true);
          status.textContent = '🤖 Lendo o arquivo com IA…';
          resultado = await api('/api/importar', { method: 'POST', body: { texto, nome: file.name } });
        }
        resultado.metodo = 'ia';
      } catch (e) {
        if (e.status === 501 || e.status === 413 || e.status >= 500) {
          status.textContent = `IA indisponível (${e.message}). Usando leitura local…`;
          carregando(false);
          resultado = await local();
        } else throw e;
      }
    } else {
      carregando(false); // o leitor local pode pedir a senha do PDF
      resultado = await local();
    }
  } catch (e) {
    status.textContent = `❌ ${e.message}`;
    carregando(false);
    return;
  }

  await prepararRevisao(resultado, { nome: file.name, origemPadrao: pdf ? 'pdf' : 'planilha' });
}

// Monta a tela de revisão a partir de um resultado de leitura (arquivo ou Open Finance)
async function prepararRevisao(resultado, { nome, origemPadrao }) {
  const status = $('#import-status');
  if (!resultado.banco) {
    const m = nome.match(/nubank|santander|ita[uú]|bradesco|c6|inter|caixa|sicredi|sicoob|btg|xp|banco do brasil|bb|picpay|mercado ?pago|neon|original/i);
    if (m) resultado.banco = m[0].length <= 3 ? m[0].toUpperCase() : m[0].charAt(0).toUpperCase() + m[0].slice(1).toLowerCase();
  }
  state.importInfo = { tipoDocumento: resultado.tipoDocumento, vencimento: resultado.vencimento, banco: resultado.banco, nomeArquivo: nome };
  $('#import-analise').innerHTML = '';
  $('#btn-analise-import').classList.remove('hidden');
  $('#btn-analise-import').textContent = '✨ Analisar este extrato com IA';
  const visPadrao = lerLS('fc_import_comp') !== 'NAO';
  state.importados = resultado.transacoes.map((t) => ({
    ...t, natureza: t.natureza === 'entrada' ? 'entrada' : 'saida', origem: t.origem || origemPadrao,
    compartilhado: visPadrao, compManual: false,
  }));
  marcarTransferenciasInternas(state.importados, resultado.tipoDocumento);
  await carregarParcelamentos(true).catch(() => []);
  if (resultado.tipoDocumento === 'fatura_cartao') tratarParcelasDeFatura(state.importados);
  else verificarPagamentosParciais(state.importados);
  $('#import-holerite').classList.toggle('hidden', resultado.tipoDocumento !== 'holerite');
  $('#import-compensar').checked = false;

  // Fatura de cartão: por padrão tudo vai para o mês de vencimento
  const fatura = resultado.tipoDocumento === 'fatura_cartao';
  let venc = resultado.vencimento || '';
  let palpite = false;
  if (fatura && !venc) {
    const m = nome.match(/(20\d{2})[-_.]?(\d{2})[-_.]?(\d{2})/);
    if (m) venc = `${m[1]}-${m[2]}-${m[3]}`;
    else if (state.importados.length) {
      venc = `${deslocarMes(state.importados.map((t) => t.data).sort().pop().slice(0, 7), 1)}-10`;
      palpite = true;
    }
  }
  $('#import-usar-venc').checked = fatura;
  $('#import-venc').value = venc;
  $('#import-venc-aviso').textContent = palpite ? '⚠️ Vencimento estimado — confira a data da sua fatura.' : '';
  state.cache = {};
  await avaliarImportados();
  carregando(false);

  if (!state.importados.length) {
    status.textContent = 'Nenhum lançamento encontrado neste arquivo.';
    return;
  }
  const qtd = (n) => state.importados.filter((t) => t.natureza === n).length;
  status.textContent = `✅ ${qtd('saida')} gastos e ${qtd('entrada')} entradas encontrados${resultado.banco ? ` · ${resultado.banco}` : ''}${resultado.metodo === 'local' ? ' · leitura local, confira os tipos' : resultado.metodo === 'openfinance' ? ' · via Open Finance' : ''}.`;
  renderImportados();
}

function renderImportados() {
  $('#import-lista').innerHTML = state.importados.map((t, i) => `<li data-i="${i}" class="${t.natureza === 'entrada' ? 'entrada' : ''} ${t.compartilhado ? '' : 'privado'}">
    <input type="checkbox" data-k="sel" ${t.sel ? 'checked' : ''} aria-label="Selecionar">
    <div class="campos">
      <input type="text" class="desc" data-k="descricao" value="${esc(t.descricao)}" aria-label="Descrição">
      <input type="date" data-k="data" value="${t.data}" aria-label="Data">
      <input inputmode="decimal" data-k="valor" value="${t.valor.toFixed(2).replace('.', ',')}" aria-label="Valor">
      <select data-k="natureza" aria-label="Gasto ou entrada">
        <option value="saida" ${t.natureza === 'saida' ? 'selected' : ''}>💸 Gasto</option>
        <option value="entrada" ${t.natureza === 'entrada' ? 'selected' : ''}>💰 Entrada</option>
      </select>
      <select data-k="compartilhado" aria-label="Quem pode ver">
        <option value="SIM" ${t.compartilhado ? 'selected' : ''}>👫 Casal</option>
        <option value="NAO" ${t.compartilhado ? '' : 'selected'}>🔒 Só eu</option>
      </select>
      <select data-k="tipo" class="desc" aria-label="Tipo">${opcoes(catsDe(t.natureza), t.tipo)}</select>
      ${t.dup ? '<small class="erro desc" style="margin:0">⚠️ Possível duplicado (já existe lançamento com mesmo valor)</small>' : ''}
      ${t.nota ? `<small class="sub desc" style="margin:0">📄 ${esc(t.nota)}</small>` : ''}
      ${t.acaoParc ? `<button type="button" class="btn-chip desc" data-acao-parc="${i}">💳 ${t.acaoParc.totalFatura ? 'Registrar parcelamento' : 'Cadastrar parcelamento'}</button>` : ''}
      ${ajusteSalario(t) ? `<small class="sub desc" style="margin:0">📅 Salário do último dia útil: será considerado em ${dataBR(ajusteSalario(t).data)}</small>` : ''}
      ${t.mover ? `<small class="sub desc" style="margin:0">↪️ Já importado em ${t.mover.data.split('-').reverse().join('/')} — será movido para o vencimento</small>` : ''}
    </div></li>`).join('');
  $('#import-titulo').textContent = `Revise os lançamentos (${state.importados.length})`;
  $('#import-analise-box').classList.toggle('hidden', !state.config.analiseIaHabilitada);
  atualizarResumoImport();
  $('#import-revisao').classList.remove('hidden');
}

function faturaAtiva() {
  const venc = $('#import-venc').value;
  $('#import-venc-campo').classList.toggle('hidden', !$('#import-usar-venc').checked);
  return { ativo: $('#import-usar-venc').checked && /^\d{4}-\d{2}-\d{2}$/.test(venc), venc };
}

const dataCurta = (iso) => iso.slice(8, 10) + '/' + iso.slice(5, 7);
const descricaoFatura = (t) => (/\(compra \d{2}\/\d{2}\)/.test(t.descricao) ? t.descricao : `${t.descricao} (compra ${dataCurta(t.data)})`);

// Compara com o que já está salvo: marca duplicados e, no modo fatura, lançamentos já
// importados na data da compra (que serão movidos para o vencimento em vez de duplicados).
async function avaliarImportados() {
  const f = faturaAtiva();
  const meses = new Set(state.importados.map((t) => t.data.slice(0, 7)));
  if (f.ativo) meses.add(f.venc.slice(0, 7));
  for (const t of state.importados) { const aj = ajusteSalario(t); if (aj) meses.add(aj.data.slice(0, 7)); }
  const dados = await Promise.all([...meses].map((m) => dadosDoMes(m).catch(() => ({ gastos: [], entradas: [] }))));
  const existentes = dados.flatMap((d) => [...d.gastos, ...d.entradas]).filter((g) => g.meu);
  const usados = new Set();
  const achar = (t, cond) => {
    const g = existentes.find((x) => !usados.has(x.natureza + x.id) && x.natureza === t.natureza && Math.abs(x.valor - t.valor) < 0.01 && cond(x));
    if (g) usados.add(g.natureza + g.id);
    return g;
  };
  for (const t of state.importados) {
    t.dup = false;
    t.mover = null;
    if (f.ativo) {
      const prefixo = t.descricao.slice(0, 12);
      if (achar(t, (x) => x.data === f.venc && (x.descricao || '').startsWith(prefixo))) t.dup = true;
      else t.mover = achar(t, (x) => x.data === t.data && x.origem !== 'manual') || null;
      if (t.mover && !t.compManual) t.compartilhado = t.mover.compartilhado;
    } else {
      const alvo = ajusteSalario(t)?.data;
      if (achar(t, (x) => x.data === t.data || (alvo && x.data === alvo))) t.dup = true;
    }
    t.sel = !t.dup && t.selPadrao !== false;
  }
}

function atualizarResumoImport() {
  const sel = state.importados.filter((t) => t.sel);
  const soma = (n) => sel.filter((t) => t.natureza === n && conta(t)).reduce((s, t) => s + (t.valor || 0), 0);
  const privados = sel.filter((t) => !t.compartilhado).length;
  const internas = sel.filter((t) => !conta(t));
  $('#import-resumo').textContent = `Selecionados: ${sel.length} · gastos ${fmt(soma('saida'))} · entradas ${fmt(soma('entrada'))}`
    + (internas.length ? ` · ↔ ${internas.length} fora do saldo (${fmt(internas.reduce((s, t) => s + t.valor, 0))} em transferências internas/amortizações)` : '')
    + ` · 👫 ${sel.length - privados} casal · 🔒 ${privados} só eu`;
}

async function salvarImportados() {
  let importacaoId = null;
  const sel = state.importados.filter((t) => t.sel);
  if (!sel.length) { toast('Selecione ao menos um lançamento.'); return; }
  if (sel.some((t) => !(t.valor > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(t.data))) { toast('Há lançamentos com valor ou data inválidos.'); return; }
  const f = faturaAtiva();
  if ($('#import-usar-venc').checked && !f.ativo) { toast('Informe a data de vencimento da fatura.'); return; }
  // No modo fatura, a data passa a ser o vencimento e a data da compra vai para a descrição
  const final = (t) => (f.ativo ? { ...t, data: f.venc, descricao: descricaoFatura(t) } : t);
  // Holerite: opcionalmente soma à entrada os descontos lançados como gastos (saldo do mês exato)
  if ($('#import-compensar').checked) {
    const entradaFolha = sel.find((t) => t.natureza === 'entrada' && t.origem === 'folha');
    const somaDesc = sel.filter((t) => t.natureza === 'saida' && t.origem === 'folha').reduce((s, t) => s + t.valor, 0);
    if (entradaFolha && somaDesc) {
      entradaFolha.valor = Math.round((entradaFolha.valor + somaDesc) * 100) / 100;
      entradaFolha.descricao = `${entradaFolha.descricao.replace(/^Salário líquido/, 'Salário (líquido + descontos em folha)')}`;
    }
  }
  // Gastos descontados em folha acompanham a data efetiva do salário (ex.: regra do mês seguinte)
  const entradaRef = sel.find((t) => t.natureza === 'entrada' && t.origem === 'folha');
  const dataFolha = entradaRef ? (ajusteSalario(entradaRef)?.data || entradaRef.data) : null;
  if (dataFolha) sel.filter((t) => t.natureza === 'saida' && t.origem === 'folha').forEach((t) => { t.data = dataFolha; });
  const btn = $('#btn-salvar-import');
  btn.disabled = true;
  carregando(true);
  try {
    let movidos = 0;
    importacaoId = await registrarNoHistorico(sel);
    // Parcelas de parcelamento de fatura: amortização (fora dos gastos) + juros (gasto "Tarifas e juros")
    const dividir = (lista) => lista.flatMap((t) => (t.divisao && t.divisao.juros > 0.004
      ? [{ ...t, valor: t.divisao.amort },
        { ...t, valor: t.divisao.juros, tipo: 'Tarifas e juros', descricao: `Juros do parcelamento de fatura ${t.parc.k}/${t.parc.n} - ${t.divisao.cartao}`, divisao: null }]
      : [t]));
    for (const natureza of ['saida', 'entrada']) {
      const daNatureza = dividir(sel.filter((t) => t.natureza === natureza)).map(final);
      const novos = daNatureza.filter((t) => !t.mover)
        .map(({ data, valor, tipo, descricao, origem, compartilhado }) => ({ data, valor, tipo, descricao, origem, compartilhado, importacao: importacaoId || '' }));
      const mover = daNatureza.filter((t) => t.mover)
        .map(({ data, valor, tipo, descricao, compartilhado, mover: g }) => ({ id: g.id, data, valor, tipo, descricao, compartilhado }));
      if (novos.length) await api(ENDPOINT[natureza], { method: 'POST', body: { itens: novos } });
      if (mover.length) await api(ENDPOINT[natureza], { method: 'PUT', body: { itens: mover } });
      movidos += mover.length;
    }
    const mesesImp = [...new Set(sel.map((t) => (ajusteSalario(final(t))?.data || final(t).data).slice(0, 7)))].sort();
    toast(`${sel.length} lançamentos salvos em ${mesesImp.map((m) => mesLabel(m).toLowerCase()).join(', ')}${movidos ? ` (${movidos} movidos para o vencimento)` : ''} ✔`);
    state.importArquivo = null;
    // Atualiza quantas parcelas de cada parcelamento já apareceram nas faturas
    for (const t of sel.filter((x) => x.parcRef && x.parc?.k)) {
      await api('/api/parcelamentos', { method: 'POST', body: { acao: 'parcela', id: t.parcRef, parcela: t.parc.k, valorParcela: t.parc.valor } }).catch(() => {});
    }
    state.parcelamentos = null;
    avisoArquivoRepetido([]);
    state.importados = [];
    state.cache = {};
    state.analises = {};
    $('#import-revisao').classList.add('hidden');
    $('#import-status').textContent = '';
    $('#input-pdf').value = '';
    mudarMes(mesesImp[mesesImp.length - 1]);
    if (state.of?.atual !== undefined && state.of.documentos?.[state.of.atual]) {
      state.of.documentos[state.of.atual].revisado = true;
      state.of.atual = undefined;
      if (state.of.documentos.some((d) => !d.revisado)) { irPara('importar'); return; } // ainda há documentos para revisar
    }
    irPara('inicio');
  } catch (e) {
    // Falhou no meio: desfaz o que já foi gravado desta importação para não ficar pela metade
    if (importacaoId) await api(`/api/importacoes?id=${encodeURIComponent(importacaoId)}&desfazer=1&forcar=1`, { method: 'DELETE' }).catch(() => {});
    state.historico = null;
    toast(`Não foi possível salvar: ${e.message}${importacaoId ? ' (nada foi gravado)' : ''}`);
  } finally { btn.disabled = false; carregando(false); }
}

// ---------- Open Finance (Meu Pluggy) ----------
// Categorias da Pluggy (em inglês) → tipos do app. Usadas quando a descrição não basta para classificar.
const CATEGORIA_PLUGGY = [
  [INTERNA, /same (person|ownership)|own account|mesma titularidade|credit card payment|bill payment/i],
  ['iFood', /food delivery|delivery/i], ['Mercado', /groceries|supermarket/i], ['Farmácia', /pharmac|drugstore/i],
  ['Padaria', /bakery/i], ['Restaurante', /restaurant|eating out|bars?\b|coffee/i], ['Combustível', /gas station|fuel/i],
  ['Transporte', /taxi|ride|transport|parking|toll|mobility/i],
  ['Contas da casa', /electricity|water|utilit|internet|telecom|phone|rent|housing|condominium|gas\b/i],
  ['Saúde', /health|hospital|doctor|dentist|clinic|gym|fitness|wellness/i], ['Educação', /education|school|course|university|book/i],
  ['Impostos e taxas', /tax|government/i], ['Seguros', /insurance/i], ['Tarifas e juros', /bank fees|fee|interest|iof|late payment/i],
  ['Assinaturas', /subscription|streaming|digital services|software/i], ['Lazer', /travel|leisure|entertainment|hotel|airline|ticket|tourism/i],
  ['Compras', /shopping|clothing|electronics|online|department|pet|home|furniture/i], ['Transferências', /transfer|pix|ted|doc/i],
];
const CATEGORIA_PLUGGY_ENTRADA = [
  [INTERNA, /same (person|ownership)|own account|mesma titularidade/i], ['Salário', /salary|payroll|wage/i],
  ['Rendimentos', /interest|investment|dividend|yield|income/i], ['Pix recebido', /pix/i], ['Depósito', /deposit/i],
  ['Transferência', /transfer|ted|doc/i],
];

function tipoOpenFinance(t) {
  if (t.natureza === 'saida' && RE_PAG_FATURA.test(t.descricao)) return INTERNA;
  const porDescricao = categorizar(t.descricao, t.natureza);
  const regras = t.natureza === 'entrada' ? CATEGORIA_PLUGGY_ENTRADA : CATEGORIA_PLUGGY;
  const porBanco = t.categoriaBanco ? (regras.find(([, re]) => re.test(t.categoriaBanco)) || [])[0] : null;
  if (porBanco === INTERNA) return INTERNA;
  const generico = ['Outros', 'Outras entradas', 'Transferências', 'Transferência', 'Pix recebido'].includes(porDescricao);
  return generico && porBanco ? porBanco : porDescricao;
}

async function hashTexto(t) {
  try {
    const dig = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t));
    return [...new Uint8Array(dig)].map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch { return ''; }
}

const hojeMenos = (dias) => {
  const d = new Date(Date.now() - dias * 864e5);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

async function renderOpenFinance() {
  const box = $('#of-conteudo');
  let r;
  try { r = await api('/api/openfinance'); } catch (e) { box.innerHTML = `<p class="erro">${esc(e.message)}</p>`; return; }
  state.of = { ...(state.of || {}), ...r };
  if (!r.configurado) {
    box.innerHTML = `<p class="sub" style="margin:0">Puxe extratos e faturas direto dos bancos, de graça, pelo <b>Meu Pluggy</b> (cada um com a própria conta):</p>
      <ol class="of-passos">
        <li>Crie sua conta em <a href="https://meu.pluggy.ai" target="_blank" rel="noopener">meu.pluggy.ai</a> e conecte seus bancos (autorização no app do banco, uma vez).</li>
        <li>No <a href="https://dashboard.pluggy.ai" target="_blank" rel="noopener">Dashboard da Pluggy</a>, abra a aplicação demo e conecte o conector <b>Meu Pluggy</b>. Anote o <b>id de cada item</b> e o <b>Client ID / Client Secret</b>.</li>
        <li>Na Vercel, acrescente suas credenciais em <code>PLUGGY_CREDENCIAIS</code> (formato <code>seu-email:clientId:clientSecret</code>; a do outro separada por vírgula) e faça Redeploy.</li>
        <li>Volte aqui e adicione os ids dos itens.</li>
      </ol>`;
    return;
  }
  const conexoes = r.conexoes || [];
  box.innerHTML = `${conexoes.length ? conexoes.map((c) => `<div class="of-conexao" data-of="${esc(c.id)}">
      <div class="of-info"><b>🏦 ${esc(c.apelido || c.banco)}</b>
        <small class="${c.status === 'UPDATED' ? '' : 'erro'}" style="margin:0">${esc(c.statusTexto || c.status || '')}${c.atualizadoEm ? ` · dados de ${dataHora(c.atualizadoEm)}` : ''}</small>
        <small>${c.ultimaSincronizacao ? `Última sincronização no app: ${dataHora(c.ultimaSincronizacao)}` : 'Ainda não sincronizado'}${c.consentimentoAte ? ` · consentimento até ${dataBR(c.consentimentoAte)}` : ''}</small></div>
      <div class="of-acoes">
        <button type="button" class="btn primario" data-of-sync="${esc(c.id)}">↻ Sincronizar</button>
        <button type="button" class="btn-mini" data-of-del="${esc(c.id)}" title="Remover conexão" aria-label="Remover conexão">✕</button>
      </div></div>`).join('') : '<p class="sub" style="margin:0 0 8px">Nenhuma conexão ainda. Adicione o id de cada item do Meu Pluggy (um por banco).</p>'}
    <div class="of-periodo">
      <label>De <input type="date" id="of-de" value="${esc(state.of.de || hojeMenos(31))}"></label>
      <label>Até <input type="date" id="of-ate" value="${esc(state.of.ate || hoje())}"></label>
    </div>
    <details class="of-add"><summary>＋ Adicionar conexão</summary>
      <label>Id do item (Dashboard da Pluggy) <input id="of-item" placeholder="1a2b3c4d-…" autocomplete="off"></label>
      <label>Apelido (opcional) <input id="of-apelido" maxlength="40" placeholder="Ex.: Santander"></label>
      <button type="button" class="btn largo" id="of-adicionar">Adicionar</button>
    </details>
    <div id="of-docs"></div>`;
  $$('[data-of-sync]', box).forEach((b) => b.addEventListener('click', () => sincronizarOpenFinance(b.dataset.ofSync)));
  $$('[data-of-del]', box).forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('Remover esta conexão do app? (Nada muda no Meu Pluggy nem nos lançamentos já salvos.)')) return;
    try { await api(`/api/openfinance?id=${encodeURIComponent(b.dataset.ofDel)}`, { method: 'DELETE' }); renderOpenFinance(); } catch (e) { toast(e.message); }
  }));
  $('#of-adicionar').addEventListener('click', async () => {
    try {
      carregando(true);
      const { conexao } = await api('/api/openfinance', { method: 'POST', body: { acao: 'adicionar', itemId: $('#of-item').value.trim(), apelido: $('#of-apelido').value.trim() } });
      toast(`Conexão ${conexao.apelido || conexao.banco} adicionada 🏦`);
      renderOpenFinance();
    } catch (e) { toast(e.message); } finally { carregando(false); }
  });
  ['of-de', 'of-ate'].forEach((id) => $(`#${id}`).addEventListener('change', (e) => { state.of[id === 'of-de' ? 'de' : 'ate'] = e.target.value; }));
  if (state.of.documentos) renderDocumentosOF();
}

async function sincronizarOpenFinance(conexaoId) {
  const de = $('#of-de').value;
  const ate = $('#of-ate').value;
  carregando(true);
  $('#import-status').textContent = '🏦 Buscando extratos e faturas no Open Finance…';
  try {
    const r = await api('/api/openfinance', { method: 'POST', body: { acao: 'sincronizar', conexaoId, de, ate } });
    state.of = { ...state.of, de, ate, documentos: r.documentos.map((d) => ({ ...d, revisado: false })), banco: r.banco };
    $('#import-status').textContent = r.documentos.length
      ? `✅ ${r.banco}: ${r.documentos.length} documento${r.documentos.length === 1 ? '' : 's'} encontrado${r.documentos.length === 1 ? '' : 's'} — revise um por vez abaixo.`
      : `Nenhum lançamento novo em ${r.banco} no período.`;
    renderOpenFinance(); // atualiza a data da última sincronização (os documentos ficam guardados)
  } catch (e) {
    $('#import-status').textContent = `❌ ${e.message}`;
  } finally { carregando(false); }
}

function renderDocumentosOF() {
  const docs = state.of?.documentos || [];
  const el = $('#of-docs');
  if (!el) return;
  el.innerHTML = docs.length ? `<h4 class="of-titulo">Encontrados — toque para revisar e salvar</h4>${docs.map((d, i) => `
    <button type="button" class="of-doc ${d.revisado ? 'feito' : ''}" data-of-doc="${i}">
      <span>${d.tipoDocumento === 'fatura_cartao' ? '💳' : '🏦'} ${esc(d.titulo)}</span>
      <small>${d.transacoes.length} lançamento${d.transacoes.length === 1 ? '' : 's'}${d.totalFatura ? ` · total da fatura ${fmt(d.totalFatura)}` : ''}${d.revisado ? ' · ✔ salvo' : ''}</small>
    </button>`).join('')}` : '';
  $$('[data-of-doc]', el).forEach((b) => b.addEventListener('click', () => revisarDocumentoOF(Number(b.dataset.ofDoc))));
}

async function revisarDocumentoOF(i) {
  const d = state.of.documentos[i];
  state.of.atual = i;
  state.importArquivo = { nome: `Open Finance · ${d.titulo}`, hash: await hashTexto(d.chave) };
  const anteriores = (await carregarHistorico().catch(() => [])).filter((h) => h.hash && h.hash === state.importArquivo.hash);
  avisoArquivoRepetido(anteriores);
  carregando(true);
  const transacoes = d.transacoes.map((t) => ({ ...t, tipo: tipoOpenFinance(t) }));
  await prepararRevisao({ banco: d.banco, tipoDocumento: d.tipoDocumento, vencimento: d.vencimento, transacoes, metodo: 'openfinance' },
    { nome: state.importArquivo.nome, origemPadrao: 'openfinance' });
  $('#import-revisao').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ----- Histórico de importações -----
async function hashArquivo(file) {
  try {
    const dig = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
    return [...new Uint8Array(dig)].map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch { return ''; }
}

async function carregarHistorico(forcar = false) {
  if (!state.historico || forcar) state.historico = (await api('/api/importacoes')).itens;
  return state.historico;
}

const TIPO_DOC = {
  extrato_bancario: ['🏦', 'Extrato'], fatura_cartao: ['💳', 'Fatura do cartão'], holerite: ['📄', 'Demonstrativo de pagamento'], outro: ['📁', 'Arquivo'],
};
const dataHora = (iso) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

function avisoArquivoRepetido(anteriores) {
  $('#aviso-repetido')?.remove();
  if (!anteriores.length) return;
  const h = anteriores[0];
  $('#import-status').insertAdjacentHTML('afterend', `<p class="aviso-repetido" id="aviso-repetido">⚠️ Este arquivo já foi importado
    ${anteriores.length > 1 ? `${anteriores.length} vezes — a última` : ''} em ${dataHora(h.criadoEm)} por ${h.meu ? 'você' : esc(h.nomeUsuario)}.
    Os lançamentos que já existem vêm desmarcados como duplicados.</p>`);
}

let historicoCompleto = false;
async function renderHistorico() {
  const ul = $('#lista-historico');
  let itens;
  try { itens = await carregarHistorico(); } catch (e) { ul.innerHTML = `<li class="erro">${esc(e.message)}</li>`; return; }
  $('#hist-qtd').textContent = itens.length ? `${itens.length} arquivo${itens.length === 1 ? '' : 's'}` : '';
  if (!itens.length) { ul.innerHTML = '<li class="sub">Nenhum arquivo importado ainda. Os próximos que você salvar aparecem aqui.</li>'; $('#btn-hist-mais').classList.add('hidden'); return; }
  const visiveis = historicoCompleto ? itens : itens.slice(0, 15);
  const hashAtual = state.importArquivo?.hash;
  ul.innerHTML = visiveis.map((h) => {
    const [icone, rotulo] = TIPO_DOC[h.tipoDocumento] || TIPO_DOC.outro;
    const periodo = h.periodoInicio
      ? (h.periodoInicio === h.periodoFim ? dataBR(h.periodoInicio) : `${dataBR(h.periodoInicio)} a ${dataBR(h.periodoFim)}`) : '';
    const resumo = h.meu
      ? [h.gastos.qtd ? `${h.gastos.qtd} gasto${h.gastos.qtd === 1 ? '' : 's'} ${fmt(h.gastos.total)}` : '',
        h.entradas.qtd ? `${h.entradas.qtd} entrada${h.entradas.qtd === 1 ? '' : 's'} ${fmt(h.entradas.total)}` : '',
        h.internas.qtd ? `🔁 ${h.internas.qtd} entre contas` : ''].filter(Boolean).join(' · ')
      : '';
    return `<li class="hist-item ${hashAtual && h.hash === hashAtual ? 'atual' : ''}">
      <span class="hist-icone" title="${rotulo}">${icone}</span>
      <div class="hist-info">
        <b>${esc(h.nomeArquivo)}</b>
        <small>${rotulo}${h.banco ? ` · ${esc(h.banco)}` : ''}${periodo ? ` · ${periodo}` : ''}</small>
        <small>${h.meu ? 'Você' : esc(h.nomeUsuario)} · ${dataHora(h.criadoEm)}</small>
        ${resumo ? `<small>${resumo}</small>` : ''}
        ${h.meu ? `<button type="button" class="btn-desfazer" data-desfazer="${esc(h.id)}">↩ Desfazer importação</button>` : ''}
      </div>
      ${h.meu ? `<button type="button" data-del-hist="${esc(h.id)}" title="Remover só do histórico" aria-label="Remover só do histórico">✕</button>` : ''}
    </li>`;
  }).join('');
  $('#btn-hist-mais').classList.toggle('hidden', historicoCompleto || itens.length <= 15);
  $$('[data-desfazer]', ul).forEach((b) => b.addEventListener('click', () => desfazerImportacao(itens.find((h) => h.id === b.dataset.desfazer))));
  $$('[data-del-hist]', ul).forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('Remover este arquivo do histórico?\nOs lançamentos que foram importados NÃO são apagados.')) return;
    try {
      await api(`/api/importacoes?id=${encodeURIComponent(b.dataset.delHist)}`, { method: 'DELETE' });
      state.historico = null;
      renderHistorico();
    } catch (e) { toast(e.message); }
  }));
}

// Registra a importação ANTES de gravar os lançamentos e devolve o id (gravado em cada lançamento)
async function registrarNoHistorico(sel) {
  if (!state.importArquivo) return null;
  const resumo = (lista) => ({ qtd: lista.length, total: Math.round(lista.reduce((s, t) => s + t.valor, 0) * 100) / 100 });
  const datas = sel.map((t) => t.data).filter(Boolean).sort();
  let id = null;
  try {
    ({ id } = await api('/api/importacoes', {
      method: 'POST',
      body: {
        nomeArquivo: state.importArquivo.nome, hash: state.importArquivo.hash,
        tipoDocumento: state.importInfo?.tipoDocumento, banco: state.importInfo?.banco,
        vencimento: state.importInfo?.tipoDocumento === 'fatura_cartao' ? ($('#import-venc').value || state.importInfo?.vencimento || '') : '',
        periodoInicio: datas[0], periodoFim: datas[datas.length - 1],
        gastos: resumo(sel.filter((t) => t.natureza === 'saida' && conta(t))),
        entradas: resumo(sel.filter((t) => t.natureza === 'entrada' && conta(t))),
        internas: resumo(sel.filter((t) => !conta(t))),
      },
    }));
  } catch (e) { console.warn('Não foi possível registrar no histórico:', e.message); }
  state.historico = null;
  return id;
}

async function desfazerImportacao(h) {
  const partes = [h.gastos?.qtd ? `${h.gastos.qtd} gasto${h.gastos.qtd === 1 ? '' : 's'}` : '', h.entradas?.qtd ? `${h.entradas.qtd} entrada${h.entradas.qtd === 1 ? '' : 's'}` : '',
    h.internas?.qtd ? `${h.internas.qtd} transferência${h.internas.qtd === 1 ? '' : 's'} interna${h.internas.qtd === 1 ? '' : 's'}` : ''].filter(Boolean);
  if (!confirm(`Desfazer a importação de "${h.nomeArquivo}"?\n\nIsso APAGA os lançamentos que vieram deste arquivo${partes.length ? ` (${partes.join(', ')})` : ''}, `
    + 'inclusive os que você editou depois, e tira o arquivo do histórico. Não dá para desfazer pelo app.')) return;
  carregando(true);
  try {
    const r = await api(`/api/importacoes?id=${encodeURIComponent(h.id)}&desfazer=1`, { method: 'DELETE' });
    if (!r.removido) {
      toast('Nenhum lançamento ligado a este arquivo (importado antes desta função). Use "Apagar meus lançamentos" ou remova só do histórico.');
    } else {
      toast(`Importação desfeita: ${r.apagados} lançamento${r.apagados === 1 ? '' : 's'} apagado${r.apagados === 1 ? '' : 's'} ↩`);
      state.cache = {};
      state.analises = {};
    }
    state.historico = null;
    renderHistorico();
  } catch (e) { toast(e.message); } finally { carregando(false); }
}

// ----- Leitura local (sem IA) -----
// Ordem importa: a primeira regra que casar define o tipo. Regras específicas (estabelecimentos)
// vêm antes das genéricas (boleto, Pix enviado), para que "Pix enviado - SUPERMERCADO X" vire Mercado.
const PALAVRAS = [
  ['Tarifas e juros', /\biof\b|tarifa|cesta de servi|pacote de servi|anuidade|juros|encargo|multa|\bmora\b|cheque especial|limite da conta/i],
  ['Impostos e taxas', /\bdarf\b|\bgps\b|\bdas\b|simples nacional|\bipva\b|\biptu\b|licenciamento|detran|tribut|receita federal|prefeitura|sefaz|\bgru\b|\bdae\b|imposto|taxa de lixo/i],
  ['Seguros', /seguro|porto seguro|mapfre|allianz|tokio marine|sulamerica seg|\bhdi\b|liberty|youse|cartao protegido/i],
  ['iFood', /ifood|ifd\*|\bifd\b|ifd\.|rappi|z[eé] delivery|aiqfome|james delivery|delivery much/i],
  ['Padaria', /padar|panific|confeit|p[aã]es|bakery/i],
  ['Farmácia', /farm[aá]c|drog|raia|pacheco|panvel|pague ?menos|nissei|venancio|sao joao farm/i],
  ['Mercado', /mercad(?!o ?livre|o ?pago)|supermerc|atacad|assa[ií]|carrefour|p[aã]o de a[cç]|zaffari|angeloni|hortifr|sacol[aã]o|a[cç]ougue|big ?bom|condor|savegnago|muffato|giassi|bistek|\bnacional\b|\bdia\b|hiper|mercearia|sendas|guanabara|bretas|tenda atacado|makro|fort atacadista/i],
  ['Restaurante', /restaur|lanch|snack|pizz|burger|\bbar\b|churrasc|sushi|caf[eé]|outback|mc ?donald|\bbk\b|subway|habib|steakhouse|cantina|pastel|sorvet/i],
  ['Combustível', /posto|combust|\bshell\b|ipiranga|petrobras|br mania|\bale\b|raizen|gasolina|etanol/i],
  ['Transporte', /uber|\b99\b|99 ?app|99pop|cabify|estacion|pedag|sem parar|conectcar|veloe|metr[oô]|[oô]nibus|bilhete|passagem|\bbrt\b|zul digital|taxi/i],
  ['Contas da casa', /energia|eletric|\bluz\b|cpfl|equatorial|neoenergia|coelba|celpe|cosern|energisa|\blight\b|\benel\b|cemig|copel|celesc|\brge\b|\bceee\b|elektro|\bedp\b|[aá]gua|saneam|sabesp|corsan|sanepar|casan|cedae|copasa|embasa|compesa|caesb|\bdmae\b|\bsaae\b|g[aá]s natural|comg[aá]s|ultragaz|liquig[aá]s|supergasbras|internet|telefon|\bvivo\b|\bclaro\b|\btim\b|\boi\b|\bnet\b|\bsky\b|condom|aluguel|imobili[aá]ria|quinto ?andar|loft/i],
  ['Educação', /escola|col[eé]gio|faculdade|universidade|\bcurso|mensalidade escolar|udemy|alura|livraria|material escolar|idiomas|ingles|creche/i],
  ['Saúde', /hospital|cl[ií]nica|laborat|m[eé]dic|odonto|dent|unimed|amil|hapvida|bradesco sa[uú]de|sulamerica sa[uú]de|academia|smart ?fit|bluefit|psic|fisioter|[oó]tica|exame/i],
  ['Assinaturas', /netflix|spotify|amazon prime|prime video|disney|hbo|max\.com|globoplay|youtube|apple\.com|icloud|google (one|storage|play)|deezer|paramount|crunchyroll|viki|chatgpt|openai|anthropic|claude|microsoft|adobe|canva|dropbox|lovable|assinatura/i],
  ['Lazer', /cinema|cinemark|ingresso|sympla|hotel|pousada|airbnb|booking|decolar|latam|\bgol\b|azul linhas|show|teatro|parque|turismo|viagem|hostel|resort/i],
  ['Compras', /amazon|mercado ?livre|mercadolivre|shopee|magalu|magazine|americanas|renner|riachuelo|\bc&a\b|zara|centauro|netshoes|shein|aliexpress|kabum|leroy|\bloja|casas bahia|ponto frio|havan|decathlon|petz|cobasi|tok ?stok|ikea/i],
  // Genéricas: contas pagas por boleto/débito automático sem estabelecimento reconhecido
  ['Contas da casa', /boleto|pagamento (de )?contas?|pagto\.? (de )?contas?|pgto\.? (de )?contas?|conta de consumo|concession[aá]ria|conv[eê]nio|d[eé]bito autom[aá]tico/i],
  ['Transferências', /pix enviado|pix para|envio de pix|transf(er[eê]ncia)? (enviada|para)|ted enviad|doc enviad|transfer[eê]ncia pix|\bted\b|\bdoc\b|\bpix\b/i],
];
// Categorias que o próprio banco informa (ex.: coluna "Categoria" da fatura do C6)
const CATEGORIA_BANCO = [
  ['Mercado', /supermerc|mercearia|hortifr|atacad/i],
  ['Farmácia', /farm|drog/i],
  ['Restaurante', /restaur|lanchon|\bbar\b|aliment|fast ?food|cafeteria/i],
  ['Combustível', /posto|combust/i],
  ['Transporte', /transporte|estacion|ped[aá]gio|t[aá]xi|mobilidade|companhia a[eé]rea/i],
  ['Saúde', /sa[uú]de|hospital|m[eé]dic|odonto|cl[ií]nica|laborat|[oó]tica/i],
  ['Lazer', /hotel|pousada|turismo|viage|lazer|entreten|cinema|hospedagem|ag[eê]ncia de viagem/i],
  ['Educação', /educa|escola|curso|livrar/i],
  ['Seguros', /seguro|associa[cç][aã]o/i],
  ['Compras', /vestu|roupa|cal[cç]ad|departamento|loja|eletr[oô]|varejo|com[eé]rcio|e-?commerce|marketplace|m[oó]veis|decora|constru|pet ?shop|cosm[eé]t|perfum|joalh/i],
  ['Assinaturas', /assinatura|streaming|digital|telecom|software/i],
  ['Impostos e taxas', /imposto|governo|tribut|taxa/i],
];
const PALAVRAS_E = [
  ['Salário', /sal[aá]rio|folha|l[ií]quido\s?de\s?vencimento|pagto\.? sal|pagamento de sal|cr[eé]dito de sal|pr[oó][- ]?labore|proventos|vencimentos|adiant/i],
  ['Rendimentos', /rendimento|juros|dividend|remunera[cç][aã]o|cdb|cashback/i],
  ['Pix recebido', /pix/i],
  ['Depósito', /dep[oó]sito|\bdep\.?\s/i],
  ['Transferência', /\bted\b|\bdoc\b|transf/i],
];
// Linhas que não são lançamentos: saldos, totais, pagamento da fatura do cartão (já entra pela própria fatura)
// e movimentações de investimento.
const IGNORAR = /^saldo|saldo (anterior|do dia|final|inicial|dispon|em conta)|^total|total (da|de|geral)|inclus[aã]o de pagamento|pagamento recebido|^limite|aplica[cç][aã]o|resgate|invest|poupan[cç]a autom/i;
// Pagamento da fatura do cartão: na fatura é ignorado (espelho); no extrato vira "Transferência interna"
const RE_PAG_FATURA = /pagamento (de |da )?fatura|pagto\.? (de )?fatura|pgto\.? (de )?fatura|fatura (do )?cart[aã]o|pagamento (de |do )?cart[aã]o( de)?( cr[eé]dito)?|pagto\.? cart|pgto\.? cart|nu ?pagamentos.*fatura/i;
const PARECE_ENTRADA = /sal[aá]rio|recebid|dep[oó]sito|cr[eé]dito em conta|estorno|reembolso|rendimento|proventos|ted recebida|pix recebido|transfer[eê]ncia recebida|cashback/i;

// Reconhece Pix/TED/transferências entre contas da própria pessoa ou entre o casal (pelo nome do favorecido/remetente)
const normTxt = (t) => ` ${String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()} `;
const CONECTIVOS = new Set(['de', 'da', 'do', 'dos', 'das', 'e']);
function pessoaDoCasalNaDescricao(descricao) {
  const d = normTxt(descricao);
  if (!/ (pix|ted|doc|transf\w*|transferencia|envio|enviad[oa]|recebid[oa]) /.test(d)) return null;
  const tokens = d.trim().split(' ');
  for (const u of state.user?.usuarios || []) {
    const partes = normTxt(u.nomeCompleto || u.nome || '').trim().split(' ').filter(Boolean);
    // Primeiro nome: do nome completo (perfil Google) e/ou do nome curto configurado
    const primeiros = [partes[0], normTxt(u.nome || '').trim().split(' ')[0]].filter(Boolean);
    if (!primeiros.some((n) => tokens.includes(n))) continue;
    const sobrenomes = partes.slice(1).filter((p) => p.length >= 4 && !CONECTIVOS.has(p));
    // Com sobrenomes conhecidos, exige ao menos um (aceita nome truncado pelo banco: "saraval" ↔ "saravalle")
    const confere = !sobrenomes.length || sobrenomes.some((s) => tokens.some((t) => t.length >= 4 && (s.startsWith(t) || t.startsWith(s))));
    if (confere) return u;
  }
  return null;
}

function marcarTransferenciasInternas(itens, tipoDocumento) {
  if (tipoDocumento === 'fatura_cartao' || tipoDocumento === 'holerite') return; // na fatura, Pix é compra no crédito
  for (const t of itens) {
    if (t.tipo === INTERNA) { t.nota ||= 'Pagamento da fatura do cartão — os gastos entram pela própria fatura'; continue; }
    const p = pessoaDoCasalNaDescricao(t.descricao);
    if (!p) continue;
    t.tipo = INTERNA;
    t.nota = p.email === state.user.email
      ? 'Transferência entre suas próprias contas — não é gasto nem entrada'
      : `Transferência ${t.natureza === 'saida' ? 'para' : 'de'} ${p.nome} — dinheiro do casal mudando de conta`;
  }
  for (const t of itens) if (t.tipo === INTERNA && !t.nota) t.nota = 'Transferência interna — fora de gastos, entradas e saldo';
}

function categorizar(desc, natureza = 'saida', categoriaBanco = '') {
  if (natureza === 'entrada') {
    for (const [cat, re] of PALAVRAS_E) if (re.test(desc)) return cat;
    return 'Outras entradas';
  }
  // 1º estabelecimento/descrição; 2º categoria informada pelo banco; por último regras genéricas
  const especificas = PALAVRAS.slice(0, -2);
  const genericas = PALAVRAS.slice(-2);
  for (const [cat, re] of especificas) if (re.test(desc)) return cat;
  if (categoriaBanco) for (const [cat, re] of CATEGORIA_BANCO) if (re.test(categoriaBanco)) return cat;
  for (const [cat, re] of genericas) if (re.test(desc)) return cat;
  return 'Outros';
}

function carregarScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error('Não foi possível carregar o leitor de arquivos. Verifique a internet.'));
    document.head.appendChild(s);
  });
}

async function carregarPdfJs() {
  if (!window.pdfjsLib) {
    await carregarScript('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js');
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  }
  return window.pdfjsLib;
}

// Converte texto/célula em número no formato brasileiro ou internacional
function numeroBR(v) {
  if (typeof v === 'number') return v;
  let t = String(v ?? '').trim();
  if (!t) return NaN;
  let neg = /^-|-$|^\(.*\)$|\bD$/i.test(t);
  t = t.replace(/[R$\s()]/g, '').replace(/[DC]$/i, '').replace(/^-|-$/g, '');
  if (!/^[\d.,]+$/.test(t)) return NaN;
  if (t.includes(',') && t.lastIndexOf(',') > t.lastIndexOf('.')) t = t.replace(/\./g, '').replace(',', '.');
  else t = t.replace(/,/g, '');
  const n = Number(t);
  return Number.isFinite(n) ? (neg ? -n : n) : NaN;
}

// Converte célula de data (Date, número serial do Excel ou texto) em AAAA-MM-DD
function dataISO(v, anoPadrao) {
  if (v instanceof Date && !Number.isNaN(v)) {
    return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
  }
  if (typeof v === 'number' && v > 20000 && v < 80000) { // serial do Excel
    const d = new Date(Math.round((v - 25569) * 864e5));
    return d.toISOString().slice(0, 10);
  }
  const t = String(v ?? '').trim();
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = t.match(/^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?/);
  if (!m) return null;
  const dia = Number(m[1]);
  const mes = Number(m[2]);
  if (dia < 1 || dia > 31 || mes < 1 || mes > 12) return null;
  const ano = m[3] ? Number(m[3].length === 2 ? `20${m[3]}` : m[3]) : anoPadrao;
  return `${ano}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

// Lê CSV (com detecção de separador e codificação) ou XLS/XLSX/ODS → matriz de células
async function lerPlanilha(file) {
  const buf = await file.arrayBuffer();
  if (ehCsv(file)) {
    let texto;
    try { texto = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { texto = new TextDecoder('windows-1252').decode(buf); }
    return parseCsv(texto.replace(/^﻿/, ''));
  }
  if (!window.XLSX) await carregarScript('https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js');
  const wb = window.XLSX.read(buf, { type: 'array', cellDates: true });
  const linhas = [];
  for (const nome of wb.SheetNames) {
    const rows = window.XLSX.utils.sheet_to_json(wb.Sheets[nome], { header: 1, raw: true, defval: '', blankrows: false });
    linhas.push(...rows);
  }
  return linhas.filter((l) => l.some((c) => String(c).trim() !== ''));
}

function parseCsv(texto) {
  const amostra = texto.split(/\r?\n/).slice(0, 20).join('\n');
  const sep = [';', ',', '\t', '|'].map((c) => [c, amostra.split(c).length]).sort((a, b) => b[1] - a[1])[0][0];
  const linhas = [];
  let linha = [];
  let campo = '';
  let aspas = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (aspas) {
      if (c === '"' && texto[i + 1] === '"') { campo += '"'; i++; } else if (c === '"') aspas = false; else campo += c;
    } else if (c === '"') aspas = true;
    else if (c === sep) { linha.push(campo); campo = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && texto[i + 1] === '\n') i++;
      linha.push(campo); campo = '';
      if (linha.some((x) => x.trim())) linhas.push(linha.map((x) => x.trim()));
      linha = [];
    } else campo += c;
  }
  linha.push(campo);
  if (linha.some((x) => x.trim())) linhas.push(linha.map((x) => x.trim()));
  return linhas;
}

// Identifica colunas (data, descrição, valor ou entrada/saída, categoria, parcela) e monta os lançamentos.
// Reconhece exportações de bancos como C6 (conta: "Entrada(R$)"/"Saída(R$)"; cartão: "Categoria", "Parcela",
// "Valor (em R$)"), Nubank, Itaú, Inter e similares.
function interpretarTabela(linhas) {
  const norm = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
  const RE_DATA = /^(data|date|dt\b|dia\b)/;
  const RE_MONTANTE = /valor|debito|credito|amount|quantia|montante|entrada|saida|r\$/;
  let iCab = linhas.findIndex((l) => l.some((c) => RE_DATA.test(norm(c))) && l.some((c) => RE_MONTANTE.test(norm(c)) && !RE_DATA.test(norm(c))));
  let col;
  if (iCab >= 0) {
    const cab = linhas[iCab].map(norm);
    const todos = (re, exceto) => cab.map((c, i) => [c, i]).filter(([c]) => re.test(c) && !(exceto && exceto.test(c))).map(([, i]) => i);
    const valores = todos(/valor|amount|quantia|montante|^r\$/, /saldo|dolar|us\$|usd|cotacao|^data/);
    col = {
      data: todos(RE_DATA)[0],
      // Pode haver mais de uma coluna descritiva (C6: "Título" + "Descrição"): todas são combinadas
      desc: todos(/descri|historico|lancamento|estabelecimento|title|titulo|memo|detalhe|identificacao|favorecido|beneficiario|destinatario|remetente|contraparte|origem|destino|^nome\b(?!.*cartao)/, /^data|valor|saldo|^dt\b/),
      valor: valores.find((i) => /r\$|brl|reais/.test(cab[i])) ?? valores[0] ?? -1,
      debito: todos(/debito|saida/, /^data|cartao|saldo/)[0] ?? -1,
      credito: todos(/credito|entrada/, /^data|cartao|saldo/)[0] ?? -1,
      categoria: todos(/^categoria|category|ramo|segmento/)[0] ?? -1,
      parcela: todos(/parcela|installment/)[0] ?? -1,
      sinal: todos(/^(tipo|natureza|d\/c|c\/d|debito\/credito|credito\/debito|operacao)$/)[0] ?? -1,
    };
  } else {
    // Sem cabeçalho: deduz pelas linhas (data, texto mais longo, último número)
    iCab = -1;
    const exemplo = linhas.find((l) => l.some((c) => dataISO(c, 2000)) && l.some((c) => !Number.isNaN(numeroBR(c))));
    if (!exemplo) throw new Error('Não encontrei colunas de data e valor na planilha.');
    const data = exemplo.findIndex((c) => dataISO(c, 2000));
    const valor = exemplo.map((c, i) => [c, i]).filter(([c, i]) => i !== data && !Number.isNaN(numeroBR(c))).map(([, i]) => i)[0];
    const desc = exemplo.map((c, i) => [String(c), i]).filter(([, i]) => i !== data && i !== valor).sort((a, b) => b[0].length - a[0].length)[0]?.[1];
    col = { data, valor, desc: desc === undefined ? [] : [desc], debito: -1, credito: -1, categoria: -1, parcela: -1, sinal: -1 };
  }
  if (col.data === undefined || col.data < 0 || (col.valor < 0 && col.debito < 0 && col.credito < 0)) {
    throw new Error('Não encontrei colunas de data e valor na planilha.');
  }
  const temColunasES = col.debito >= 0 || col.credito >= 0;

  const anoAtual = new Date().getFullYear();
  const brutos = [];
  for (const l of linhas.slice(iCab + 1)) {
    const data = dataISO(l[col.data], anoAtual);
    if (!data) continue;
    const partes = col.desc.map((i) => String(l[i] ?? '').replace(/\s+/g, ' ').trim()).filter((p) => p && p !== '-');
    let descricao = [...new Set(partes)].join(' - ');
    if (!descricao) descricao = l.filter((_, i) => i !== col.data && i !== col.valor && i !== col.debito && i !== col.credito).join(' ').replace(/\s+/g, ' ').trim();
    const parcela = col.parcela >= 0 ? String(l[col.parcela] ?? '').trim() : '';
    if (/^\d{1,2}\s*\/\s*\d{1,2}$/.test(parcela) && !/parcela/i.test(descricao)) descricao += ` - Parcela ${parcela.replace(/\s/g, '')}`;
    const categoriaBanco = col.categoria >= 0 ? String(l[col.categoria] ?? '').trim() : '';

    let valor = NaN;
    let natureza = null;
    if (temColunasES) {
      const deb = col.debito >= 0 ? numeroBR(l[col.debito]) : NaN;
      const cre = col.credito >= 0 ? numeroBR(l[col.credito]) : NaN;
      if (!Number.isNaN(deb) && deb !== 0) { valor = Math.abs(deb); natureza = 'saida'; }
      else if (!Number.isNaN(cre) && cre !== 0) { valor = Math.abs(cre); natureza = 'entrada'; }
    }
    if (Number.isNaN(valor) && col.valor >= 0) {
      valor = numeroBR(l[col.valor]);
      if (col.sinal >= 0) { // coluna "Tipo"/"D/C" diz se é crédito ou débito
        const s = norm(l[col.sinal]);
        if (/^(c|cred|credito|entrada|receita)/.test(s)) natureza = 'entrada';
        else if (/^(d|deb|debito|saida|despesa)/.test(s)) natureza = 'saida';
        if (natureza) valor = Math.abs(valor);
      }
    }
    if (!Number.isFinite(valor) || valor === 0 || IGNORAR.test(descricao)) continue;
    brutos.push({ data, descricao: descricao.slice(0, 150), valor, natureza, categoriaBanco, pagFatura: RE_PAG_FATURA.test(descricao) });
  }

  // Coluna única de valor: o sinal define a natureza. Em extratos, negativos = gastos;
  // em faturas de cartão (maioria positiva), positivos = compras e negativos = estornos/créditos.
  const semNat = brutos.filter((b) => !b.natureza);
  const negativos = semNat.filter((b) => b.valor < 0).length;
  // Se algum valor positivo parece receita (salário, Pix recebido…), é extrato — não fatura
  const ehFatura = semNat.length > 0 && negativos < semNat.length / 2
    && !semNat.some((b) => b.valor > 0 && PARECE_ENTRADA.test(b.descricao));
  for (const b of semNat) {
    if (ehFatura) b.natureza = b.valor < 0 || PARECE_ENTRADA.test(b.descricao) ? 'entrada' : 'saida';
    else b.natureza = b.valor < 0 ? 'saida' : 'entrada';
  }
  // É fatura quando não há colunas de entrada/saída e os valores são majoritariamente positivos,
  // ou quando há colunas típicas de cartão (parcela/categoria do banco)
  const fatura = !temColunasES && (ehFatura || col.parcela >= 0);
  // Pagamento da fatura: dentro da fatura é só o espelho do pagamento (ignora); no extrato é transferência interna
  const transacoes = brutos.filter((b) => !(fatura && b.pagFatura)).map((b) => ({
    data: b.data, descricao: b.descricao, valor: Math.round(Math.abs(b.valor) * 100) / 100,
    natureza: b.natureza, tipo: b.pagFatura ? INTERNA : categorizar(b.descricao, b.natureza, b.categoriaBanco),
  }));
  return { banco: '', tipoDocumento: fatura ? 'fatura_cartao' : 'extrato_bancario', vencimento: '', transacoes, metodo: 'local' };
}

// ----- Leitura de PDF -----
// Abre o PDF com o pdf.js (pedindo a senha, se houver) e reconstrói as linhas de cada página:
// - junta pedaços de texto "picotados" (ex.: extrato do app Santander: "P" "ix" "e" "nvi" "ad" "o");
// - separa páginas com DUAS COLUNAS de lançamentos (ex.: detalhamento da fatura Santander);
// - guarda a posição horizontal de cada caractere, para saber em qual coluna (Valor, Saldo, R$, US$…) está cada número.
const cacheExtracao = new WeakMap();
function extrairPdf(file) {
  if (!cacheExtracao.has(file)) cacheExtracao.set(file, extrairPdfSemCache(file).catch((e) => { cacheExtracao.delete(file); throw e; }));
  return cacheExtracao.get(file);
}

async function extrairPdfSemCache(file) {
  const pdfjs = await carregarPdfJs();
  const data = await file.arrayBuffer();
  let doc;
  let senha;
  for (let tentativa = 0; ; tentativa++) {
    try {
      doc = await pdfjs.getDocument({ data: data.slice(0), password: senha }).promise;
      break;
    } catch (e) {
      if (e?.name !== 'PasswordException' || tentativa >= 3) {
        throw new Error(e?.name === 'PasswordException' ? 'Senha do PDF incorreta.' : `Não foi possível abrir o PDF (${e?.message || e}).`);
      }
      senha = prompt(tentativa === 0
        ? 'Este PDF está protegido por senha. Digite a senha do arquivo (a mesma usada para abri-lo no computador):'
        : 'Senha incorreta. Tente novamente:');
      if (senha === null) throw new Error('Importação cancelada: o PDF precisa de senha.');
    }
  }
  const paginas = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const { items } = await page.getTextContent();
    const itens = items
      // Caracteres de controle/espaços especiais viram espaço (o extrato Santander usa \u0000 como separador de milhar)
      .map((it) => ({ s: it.str.replace(/[\u0000-\u001f\u007f\u00a0\u2000-\u200b\u202f\u205f\u3000]/g, ' ').replace(/\s+/g, ' ').trim(), x: it.transform[4], y: it.transform[5], w: it.width || 0 }))
      .filter((it) => it.s)
      .sort((a, b) => b.y - a.y || a.x - b.x);
    // Agrupa em linhas pela altura (tolerância de 2,5pt)
    const linhasBrutas = [];
    for (const it of itens) {
      const atual = linhasBrutas[linhasBrutas.length - 1];
      if (atual && Math.abs(atual.y - it.y) <= 2.5) atual.itens.push(it);
      else linhasBrutas.push({ y: it.y, itens: [it] });
    }
    linhasBrutas.forEach((l) => l.itens.sort((a, b) => a.x - b.x));

    // Duas colunas de lançamentos? Procura datas no início de lançamentos em duas posições x distintas
    const xsDatas = [];
    for (const l of linhasBrutas) {
      l.itens.forEach((it, i) => {
        // Data de lançamento = data seguida de descrição em texto (a parcela "03/10" vem seguida direto do valor)
        const dataComTexto = /^\d{2}\/\d{2}(\/\d{2,4})? +[a-zà-ú*]/i.test(it.s)
          || (/^\d{2}\/\d{2}(\/\d{2,4})?$/.test(it.s) && /[a-zà-ú]{2}/i.test(l.itens[i + 1]?.s || ''));
        if (dataComTexto && l.itens.slice(i + 1).some((o) => /\d,\d{2}$/.test(o.s))) xsDatas.push(it.x);
      });
    }
    let fronteira = null;
    if (xsDatas.length >= 4) {
      const ord = [...xsDatas].sort((a, b) => a - b);
      let maiorSalto = 0;
      let corte = 0;
      for (let i = 1; i < ord.length; i++) if (ord[i] - ord[i - 1] > maiorSalto) { maiorSalto = ord[i] - ord[i - 1]; corte = i; }
      if (maiorSalto > 150 && corte >= 2 && ord.length - corte >= 2) fronteira = ord[corte] - 30;
    }
    const montar = (lista, y) => {
      let texto = '';
      const pos = [];
      let fim = null;
      for (const it of lista) {
        if (texto && it.x - fim > 1.5) { texto += ' '; pos.push(it.x); }
        for (let k = 0; k < it.s.length; k++) { texto += it.s[k]; pos.push(it.x + (it.w * k) / it.s.length); }
        fim = it.x + it.w;
      }
      return { texto, pos, y, x0: lista[0].x };
    };
    // Cada coluna vira uma sequência de linhas, lida de cima para baixo (coluna esquerda antes da direita)
    const colunasTexto = fronteira === null
      ? [linhasBrutas.map((l) => montar(l.itens, l.y))]
      : [
        linhasBrutas.map((l) => l.itens.filter((it) => it.x < fronteira)).map((its, i) => (its.length ? montar(its, linhasBrutas[i].y) : null)).filter(Boolean),
        linhasBrutas.map((l) => l.itens.filter((it) => it.x >= fronteira)).map((its, i) => (its.length ? montar(its, linhasBrutas[i].y) : null)).filter(Boolean),
      ];

    // Cabeçalhos de tabela (linha sem números com 2+ nomes de coluna) → posição de cada coluna
    const cabecalhos = [];
    const TOKENS = [
      ['credito', /\b(creditos?|entradas?)\b/g], ['debito', /\b(debitos?|saidas?)\b/g], ['saldo', /\bsaldo\b/g],
      ['valor', /\bvalor\b/g], ['usd', /us\$/g], ['brl', /(^|\s)r\$(?=\s|$)/g],
    ];
    for (const col of colunasTexto) {
      for (const l of col) {
        const t = l.texto.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
        if (/\d/.test(t)) continue;
        const achados = [];
        for (const [nome, re] of TOKENS) for (const m of t.matchAll(re)) {
          const ini = m.index + (m[0].startsWith(' ') ? 1 : 0);
          achados.push({ nome, x: (l.pos[ini] + l.pos[Math.min(ini + m[0].trim().length - 1, l.pos.length - 1)]) / 2 });
        }
        if (achados.length + (/\bdata\b|\bdescri/.test(t) ? 1 : 0) >= 2) cabecalhos.push(...achados);
      }
    }
    paginas.push({ colunas: colunasTexto, cabecalhos });
  }
  const texto = paginas.flatMap((pg) => pg.colunas.flatMap((c) => c.map((l) => l.texto))).join('\n');
  return { paginas, texto };
}

// ----- Demonstrativo de pagamento (holerite / contracheque) -----
// Gera uma ENTRADA "Salário" com o valor LÍQUIDO na data de pagamento e lista os descontos em folha.
// Descontos de consumo (plano de saúde, odonto, seguro…) vêm marcados como gastos; impostos (INSS, IRRF)
// e adiantamentos vêm desmarcados — eles já estão fora do líquido.
const RE_HOLERITE = /demonstrativo de pagamento|recibo de pagamento|holerite|contracheque|folha de pagamento/i;

async function lerHoleriteLocal(file) {
  const { paginas, texto } = await extrairPdf(file);
  if (!RE_HOLERITE.test(texto) || !/l[ií]quido/i.test(texto)) return null;
  const linhas = paginas.flatMap((pg) => pg.colunas.flat());
  const norm = (t) => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const RE_DIN = /(?<![\d,])\d{1,3}(?:\.\d{3})*,\d{2}(?!\d)/g;
  const centro = (l, ini, len) => (l.pos[ini] + l.pos[Math.min(ini + len - 1, l.pos.length - 1)]) / 2;
  const din = (s) => Number(s.replace(/\./g, '').replace(',', '.'));

  // Início (x) de cada "célula" de uma linha: trechos separados por um espaço horizontal grande
  function inicioCelulas(l) {
    const xs = [l.pos[0]];
    for (let k = 1; k < l.pos.length; k++) if (l.pos[k] - l.pos[k - 1] > 15) xs.push(l.pos[k]);
    return xs;
  }

  // Valor logo abaixo (ou ao lado) de um rótulo. Em formulários com rótulos lado a lado
  // ("Total de proventos: Total de descontos: Total líquido:"), o valor de cada rótulo fica na faixa
  // que vai do início do rótulo até o início do rótulo seguinte (os valores costumam ser alinhados à direita).
  function valorDoRotulo(reRotulo, reValor) {
    for (let i = 0; i < linhas.length; i++) {
      const m = norm(linhas[i].texto).match(reRotulo);
      if (!m) continue;
      const resto = linhas[i].texto.slice(m.index + m[0].length).match(new RegExp(`^\\s*:?\\s*(${reValor.source})`));
      if (resto) return resto[1];
      const xRotulo = linhas[i].pos[m.index];
      const celulas = inicioCelulas(linhas[i]);
      const ini = Math.max(...celulas.filter((x) => x <= xRotulo + 1));
      const fim = Math.min(...celulas.filter((x) => x > xRotulo + 1), Infinity);
      const cx = centro(linhas[i], m.index, m[0].length);
      for (const l of linhas.slice(i + 1, i + 3)) {
        const achados = [...l.texto.matchAll(new RegExp(reValor.source, 'g'))].map((v) => ({ v: v[0], x: centro(l, v.index, v[0].length) }));
        const naFaixa = achados.filter((a) => a.x >= ini - 15 && a.x < fim - 2);
        const escolhido = naFaixa[0] || achados.filter((a) => Math.abs(a.x - cx) < 120).sort((a, b) => Math.abs(a.x - cx) - Math.abs(b.x - cx))[0];
        if (escolhido) return escolhido.v;
      }
    }
    return null;
  }

  const liquidoTxt = valorDoRotulo(/total liquido|liquido a receber|valor liquido|liquido do mes|liquido/, /\d{1,3}(?:\.\d{3})*,\d{2}/);
  if (!liquidoTxt) return null;
  const liquido = din(liquidoTxt);
  const ref = valorDoRotulo(/referencia|competencia|mes\/ano/, /\d{2}\/\d{4}/);
  let data = valorDoRotulo(/dt\.? ?pagt?o?\.?|data (de |do )?pagamento|data (de |do )?credito/, /\d{2}\/\d{2}\/\d{4}/);
  data = data ? data.split('/').reverse().join('-') : null;
  if (!data && ref) { const [m, a] = ref.split('/').map(Number); data = new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10); }
  if (!data) data = hoje();
  // Empresa: texto logo abaixo do rótulo "Nome da empresa" / "Empresa" / "Empregador"
  let empresa = '';
  const iEmp = linhas.findIndex((l) => /nome da empresa|empregador|^empresa/i.test(norm(l.texto)));
  if (iEmp >= 0 && linhas[iEmp + 1]) empresa = linhas[iEmp + 1].texto.replace(/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/, '').replace(/\s+/g, ' ').trim().slice(0, 50);

  // Colunas Provento / Desconto / Resultado (pelo cabeçalho da tabela de rubricas)
  const iCab = linhas.findIndex((l) => /provento|vencimento/.test(norm(l.texto)) && /desconto/.test(norm(l.texto)));
  const cols = [];
  if (iCab >= 0) {
    const l = linhas[iCab];
    for (const [nome, re] of [['provento', /proventos?|vencimentos?/g], ['desconto', /descontos?/g], ['resultado', /resultado|liquido|referencia|qtde|quantidade/g]]) {
      for (const m of norm(l.texto).matchAll(re)) cols.push({ nome, x: centro(l, m.index, m[0].length) });
    }
  }
  const descontos = [];
  if (iCab >= 0 && cols.some((c) => c.nome === 'desconto')) {
    for (const l of linhas.slice(iCab + 1)) {
      if (/total de proventos|total de descontos|totais|total liquido|base c/i.test(norm(l.texto))) break;
      const valores = [...l.texto.matchAll(RE_DIN)].map((v) => {
        const cx = centro(l, v.index, v[0].length);
        const col = cols.reduce((a, c) => (Math.abs(c.x - cx) < Math.abs(a.x - cx) ? c : a));
        return { valor: din(v[0]), col: col.nome };
      });
      const desc = valores.find((v) => v.col === 'desconto');
      if (!desc || !desc.valor) continue;
      const nome = l.texto.replace(/^\s*\d{3,6}\s+/, '').replace(RE_DIN, '').replace(/\s+\d{1,3}(?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim();
      descontos.push({ nome, valor: desc.valor });
    }
  }

  const titulo = (s) => s.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());
  const transacoes = [{
    data, valor: liquido, natureza: 'entrada', tipo: 'Salário', origem: 'folha',
    descricao: `Salário líquido${empresa ? ` - ${titulo(empresa)}` : ''}${ref ? ` (ref. ${ref})` : ''}`,
    nota: 'Valor líquido do demonstrativo',
  }];
  for (const d of descontos) {
    const n = norm(d.nome);
    const imposto = /\binss\b|irrf|\bir\b|imposto de renda|fgts/.test(n);
    const adiantamento = /adiant/.test(n);
    let tipo = categorizar(d.nome, 'saida');
    if (/medic|unimed|saude|odont|copartic|hospital|amil|hapvida|sulamerica|bradesco sa/.test(n)) tipo = 'Saúde';
    else if (/seguro/.test(n)) tipo = 'Seguros';
    else if (/contribui|sindic|negocial|associa|mensalidade sind/.test(n) || imposto) tipo = 'Impostos e taxas';
    else if (/vale.?transp|\bvt\b/.test(n)) tipo = 'Transporte';
    else if (/refei|alimenta|\bvr\b|\bva\b/.test(n)) tipo = 'Restaurante';
    else if (/consignad|emprest/.test(n)) tipo = 'Tarifas e juros';
    transacoes.push({
      data, valor: d.valor, natureza: 'saida', tipo, origem: 'folha',
      descricao: `${titulo(d.nome)} (desconto em folha)`,
      selPadrao: !(imposto || adiantamento),
      nota: imposto ? 'Imposto — desmarcado: já está fora do líquido' : adiantamento ? 'Adiantamento — desmarcado: já recebido antes' : 'Desconto em folha',
    });
  }
  const banco = empresa ? titulo(empresa) : 'Demonstrativo de pagamento';
  return { banco, tipoDocumento: 'holerite', vencimento: '', transacoes, metodo: 'local' };
}

async function lerPdfLocal(file) {
  const { paginas, texto } = await extrairPdf(file);
  const fatura = /fatura|limite (total|dispon)|pagamento m[ií]nimo|melhor data de compra/i.test(texto)
    && !/extrato (de )?conta|conta corrente|saldo anterior|saldo inicial/i.test(texto.slice(0, 1500));
  const mv = texto.match(/vencimento[\s\S]{0,160}?\b(\d{2})\/(\d{2})\/(\d{4})\b/i);
  const vencimento = fatura && mv ? `${mv[3]}-${mv[2]}-${mv[1]}` : '';
  // Ano de referência para datas sem ano: vencimento da fatura ou a data completa mais recente do documento
  const datasCompletas = [...texto.matchAll(/\b(\d{2})\/(\d{2})\/(20\d{2})\b/g)].map((m) => `${m[3]}-${m[2]}-${m[1]}`).sort();
  const ref = vencimento || datasCompletas.pop() || new Date().toISOString().slice(0, 10);
  const refAno = Number(ref.slice(0, 4));
  const refMes = Number(ref.slice(5, 7));

  // Datas "15/10", "15/10/2026", "15.10.26" ou "15 OUT" (Nubank); pode haver um número solto antes (marcador do Santander)
  const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  const RE_DATA = /^(?:\d\s+)?(\d{2})(?:[/.-](\d{2})(?:[/.-](\d{2,4}))?\b| (jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)[a-z]*\.?(?: (\d{4}))?\b)/i;
  // Valores: 1.234,56 · 1 234,56 · R$ 94,11 · - R$ 94,11 · 189,90- · 50,00 D
  // (milhar com espaço só é aceito depois de "R$", para não confundir com a parcela "08/10 192,96")
  const RE_VALOR = /(-\s?)?(?:R\s?\$\s?(\d{1,3}(?:[. ]?\d{3})*,\d{2})|(?<![\d,])(\d{1,3}(?:\.\d{3})*,\d{2}))(?!\d)(\s?-(?!\s?\d)|\s?[DC]\b)?/g;
  const FUTURO_INI = /pr[oó]xim[ao]s? faturas?|lan[cç]amentos futuros|parcelas? (a vencer|futuras)|compras parceladas.{0,25}pr[oó]xim|saldo (de|do) parcelamento|demonstrativo de parcelamento/i;
  const FUTURO_FIM = /detalhamento|lan[cç]amentos (nacionais|internacionais|do cart|da fatura)|despesas|x{4}|\*{4}|final \d{4}/i;
  const INFORMATIVO = /%|pagamento m[ií]nimo|total (a pagar|desta|da fatura|de compras|de cr[eé]ditos|dos lan|geral|de pagamentos|de encargos|despesas)|valor (total|m[ií]nimo|pago)|limite|\bcet\b|custo efetivo|melhor (data|dia)|vencimento|encargos|cota[cç][aã]o|^p[aá]gina|ag[eê]ncia|conta:|saldo (inicial|final|desta|anterior|total)/i;
  const CABECALHO_DIA = /^(segunda|ter[cç]a|quarta|quinta|sexta|s[aá]bado|domingo)\b.*\d{4}$|^(data|compra)\b.*\b(descri|valor|saldo|parcela)/i;
  const IGNORAR_PDF = (d) => (IGNORAR.test(d) && !/remunera|rendimento/i.test(d)) || (fatura && RE_PAG_FATURA.test(d));

  const candidatos = [];
  let ultimaData = null;
  for (const pg of paginas) {
    for (const coluna of pg.colunas) {
      let futuro = false;
      let linhasDesdeData = 99;
      const analisadas = [];
      for (const l of coluna) {
        const linha = l.texto;
        if (FUTURO_INI.test(linha)) { futuro = true; continue; }
        if (futuro && FUTURO_FIM.test(linha)) futuro = false;
        linhasDesdeData++;
        if (futuro || CABECALHO_DIA.test(linha)) continue;

        // Valores da linha, com a coluna em que estão (pela posição do cabeçalho mais próximo)
        const valores = [...linha.matchAll(RE_VALOR)].map((m) => {
          const ini = m.index;
          const cx = (l.pos[ini] + l.pos[Math.min(ini + m[0].length - 1, l.pos.length - 1)]) / 2;
          let coluna = null;
          let dist = 90;
          for (const c of pg.cabecalhos) if (Math.abs(c.x - cx) < dist) { dist = Math.abs(c.x - cx); coluna = c.nome; }
          return {
            valor: Number((m[2] || m[3]).replace(/[. ]/g, '').replace(',', '.')),
            negativo: Boolean(m[1] || /-|D/.test(m[4] || '')), credito: /C/.test(m[4] || ''), coluna,
          };
        }).filter((v) => v.coluna !== 'saldo' && v.coluna !== 'usd');

        const md = linha.match(RE_DATA);
        if (!valores.length) {
          // Linha só de texto: pode ser título ("Pix enviado") ou nome do favorecido de um lançamento do extrato
          if (!md && /[a-zà-ú]/i.test(linha) && linha.length >= 2 && !/%|\bsaldo\b|^p[aá]gina|^ag[eê]ncia\s*:|^per[ií]odo\s*:|^titular\s*:/i.test(linha)) {
            analisadas.push({ tipo: 'texto', y: l.y, texto: linha });
          }
          continue;
        }

        let descricao = linha.replace(RE_DATA, '').replace(RE_VALOR, ' ').replace(/\s+/g, ' ').trim();
        const mp = descricao.match(/\s(\d{2})\/(\d{2})$/);
        if (mp && Number(mp[1]) <= Number(mp[2])) descricao = `${descricao.slice(0, mp.index)} - Parcela ${Number(mp[1])}/${Number(mp[2])}`;
        descricao = descricao.replace(/\b\d{8,}\b/g, '').replace(/\s+/g, ' ').trim(); // nº de documento
        if (INFORMATIVO.test(linha)) continue;

        let dia;
        let mes;
        let ano;
        if (md) {
          dia = Number(md[1]);
          mes = md[2] ? Number(md[2]) : MESES.indexOf(md[4].toLowerCase().slice(0, 3)) + 1;
          if (dia < 1 || dia > 31 || mes < 1 || mes > 12) continue;
          const anoTxt = md[3] || md[5];
          ano = anoTxt ? Number(anoTxt.length === 2 ? `20${anoTxt}` : anoTxt) : (mes > refMes ? refAno - 1 : refAno);
          ultimaData = { dia, mes, ano };
          linhasDesdeData = 0;
        } else if (!fatura && ultimaData && linhasDesdeData <= 6 && /[a-zà-ú]{3}/i.test(descricao)) {
          ({ dia, mes, ano } = ultimaData); // extratos com a data só na primeira movimentação do dia
          linhasDesdeData = 0;
        } else continue;

        const v = valores[0];
        if (!v.valor) continue;
        let natureza = null;
        if (v.coluna === 'credito' || v.credito) natureza = 'entrada';
        else if (v.coluna === 'debito') natureza = 'saida';
        else if (fatura) natureza = v.negativo ? 'entrada' : null;
        analisadas.push({
          tipo: 'lanc', y: l.y, antes: [], depois: [], descricao,
          data: `${ano}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`,
          valor: v.valor, negativo: v.negativo, natureza,
        });
      }
      // Extratos com descrição em várias linhas: cada linha de texto vai para o lançamento mais próximo (até 14pt)
      if (!fatura) {
        const lancs = analisadas.filter((a) => a.tipo === 'lanc');
        for (const t of analisadas.filter((a) => a.tipo === 'texto')) {
          let alvo = null;
          let dist = 14;
          for (const a of lancs) if (Math.abs(a.y - t.y) <= dist) { dist = Math.abs(a.y - t.y); alvo = a; }
          if (alvo) (t.y > alvo.y ? alvo.antes : alvo.depois).push(t.texto.replace(/\s*per[ií]odo:.*$/i, ''));
        }
      }
      for (const a of analisadas.filter((x) => x.tipo === 'lanc')) {
        const descricao = [...a.antes, a.descricao, ...a.depois].map((s) => s.trim()).filter(Boolean).join(' - ');
        if (!/[a-zà-ú]{3}/i.test(descricao) || IGNORAR_PDF(descricao)) continue;
        candidatos.push({ ...a, descricao: descricao.slice(0, 150) });
      }
    }
  }
  // Natureza: faturas → negativos são créditos; extratos → se houver negativos, eles são os débitos
  const temNegativos = candidatos.some((c) => !c.natureza && c.negativo);
  const transacoes = candidatos.map((c) => {
    let natureza = c.natureza;
    if (!natureza && fatura) natureza = PARECE_ENTRADA.test(c.descricao) ? 'entrada' : 'saida';
    if (!natureza) natureza = temNegativos ? (c.negativo ? 'saida' : 'entrada') : (PARECE_ENTRADA.test(c.descricao) ? 'entrada' : 'saida');
    return { data: c.data, descricao: c.descricao, valor: c.valor, natureza, tipo: RE_PAG_FATURA.test(c.descricao) ? INTERNA : categorizar(c.descricao, natureza) };
  });
  const banco = (texto.match(/\b(santander|ita[uú]|bradesco|banco do brasil|caixa|nubank|inter|c6 bank|sicredi|sicoob|btg|xp)\b/i) || [])[1] || '';
  return { banco, tipoDocumento: fatura ? 'fatura_cartao' : 'extrato_bancario', vencimento, transacoes, metodo: 'local' };
}

// Texto do PDF (já aberto com a senha, pedaços juntados e colunas separadas) para enviar à IA
async function textoDoPdf(file) {
  const { paginas } = await extrairPdf(file);
  return paginas.map((pg, i) => `--- Página ${i + 1} ---\n${pg.colunas.map((c, j) => (pg.colunas.length > 1 ? `[coluna ${j + 1}]\n` : '') + c.map((l) => l.texto).join('\n')).join('\n')}`).join('\n');
}

// ---------- Eventos ----------
function ligarEventos() {
  $$('.nav button').forEach((b) => b.addEventListener('click', () => irPara(b.dataset.view)));
  $('#fab').addEventListener('click', () => abrirGasto());
  $('#btn-nova-entrada').addEventListener('click', () => abrirGasto(null, 'entrada'));
  $('#btn-analise-mes').addEventListener('click', () => analisarMes());
  $('#btn-analise-atualizar').addEventListener('click', () => analisarMes(true));
  $('#btn-analise-import').addEventListener('click', analisarImportacao);
  $('#btn-abrir-chat').addEventListener('click', () => abrirChat());
  $('#btn-chat-limpar').addEventListener('click', limparChat);
  $('#dlg-chat').addEventListener('close', () => { state.chatErro = null; });
  $('#form-chat').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const inp = $('#chat-inp');
    const t = inp.value;
    if (!t.trim() || state.chatEnviando) return;
    inp.value = '';
    inp.style.height = '';
    enviarChat(t);
  });
  $('#chat-inp').addEventListener('keydown', (ev) => {
    // Enter envia; Shift+Enter quebra a linha (no celular o teclado continua quebrando linha normalmente)
    if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing && matchMedia('(pointer: fine)').matches) { ev.preventDefault(); $('#form-chat').requestSubmit(); }
  });
  $('#chat-inp').addEventListener('input', (ev) => { const t = ev.target; t.style.height = ''; t.style.height = `${Math.min(120, t.scrollHeight)}px`; });
  $('#btn-sair').addEventListener('click', () => { if (confirm('Sair do aplicativo?')) sair(); });
  $$('[data-mes]').forEach((b) => b.addEventListener('click', () => { mudarMes(deslocarMes(state.mes, Number(b.dataset.mes))); atualizarView(); }));
  // Tocar no nome do mês abre um seletor para pular direto para qualquer mês
  $$('.mes-nav .mes-label').forEach((el) => el.addEventListener('click', () => {
    const inp = $('#inp-mes');
    inp.value = state.mes;
    try { inp.showPicker(); } catch {
      const m = prompt('Ir para o mês (AAAA-MM):', state.mes);
      if (m) { mudarMes(m.trim()); atualizarView(); }
    }
  }));
  $('#inp-mes').addEventListener('change', (e) => { if (e.target.value) { mudarMes(e.target.value); atualizarView(); } });
  $$('#filtro-visao button').forEach((b) => b.addEventListener('click', () => {
    state.visao = b.dataset.v;
    gravarLS('fc_visao', state.visao);
    $$('#filtro-visao button').forEach((x) => x.classList.toggle('on', x === b));
    renderInicio();
  }));
  $('#filtro-tipo').addEventListener('change', renderLista);
  $('#form-gasto').addEventListener('submit', salvarGasto);
  $('#btn-excluir-gasto').addEventListener('click', excluirGasto);
  $('#form-meta').addEventListener('submit', salvarMeta);
  $('#form-cofre').addEventListener('submit', salvarFormCofre);
  $$('[data-fechar]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));
  $$('dialog').forEach((d) => d.addEventListener('click', (e) => { if (e.target === d) d.close(); }));
  $('#input-pdf').addEventListener('change', (e) => importarPdf(e.target.files[0]));
  $('#import-lista').addEventListener('click', (e) => {
    const b = e.target.closest('[data-acao-parc]');
    if (b) abrirParcelamento(null, state.importados[Number(b.dataset.acaoParc)].acaoParc);
  });
  $('#form-parc').addEventListener('submit', salvarParcelamento);
  $('#form-parc').addEventListener('input', previaParcelamento);
  $('#btn-excluir-parc').addEventListener('click', excluirParcelamento);
  $('#import-lista').addEventListener('input', (e) => {
    const li = e.target.closest('li[data-i]');
    if (!li) return;
    const t = state.importados[Number(li.dataset.i)];
    const k = e.target.dataset.k;
    if (k === 'sel') t.sel = e.target.checked;
    else if (k === 'valor') t.valor = parseValor(e.target.value);
    else if (k === 'compartilhado') {
      t.compartilhado = e.target.value === 'SIM';
      t.compManual = true;
      li.classList.toggle('privado', !t.compartilhado);
    }
    else if (k === 'natureza') {
      t.natureza = e.target.value;
      t.tipo = categorizar(t.descricao, t.natureza);
      li.classList.toggle('entrada', t.natureza === 'entrada');
      $('select[data-k=tipo]', li).innerHTML = opcoes(catsDe(t.natureza), t.tipo);
    } else t[k] = e.target.value;
    atualizarResumoImport();
  });
  $('#import-todos').addEventListener('change', (e) => {
    state.importados.forEach((t) => { t.sel = e.target.checked; });
    $$('#import-lista input[data-k=sel]').forEach((c) => { c.checked = e.target.checked; });
    atualizarResumoImport();
  });
  $('#btn-salvar-import').addEventListener('click', salvarImportados);
  $('#btn-apagar-meus').addEventListener('click', abrirApagar);
  $('#btn-hist-mais').addEventListener('click', () => { historicoCompleto = true; renderHistorico(); });
  $('#form-apagar').addEventListener('change', (e) => (e.target.name === 'confirmacao' ? validarApagar() : previaApagar()));
  $('#form-apagar').addEventListener('input', validarApagar);
  $('#form-apagar').addEventListener('submit', confirmarApagar);
  $$('[data-vis-todos]').forEach((b) => b.addEventListener('click', () => {
    const comp = b.dataset.visTodos === 'SIM';
    gravarLS('fc_import_comp', b.dataset.visTodos);
    state.importados.filter((t) => t.sel).forEach((t) => { t.compartilhado = comp; t.compManual = true; });
    renderImportados();
    toast(comp ? 'Selecionados: visíveis para o casal 👫' : 'Selecionados: só para você 🔒');
  }));
  $$('#filtro-dono button').forEach((b) => b.addEventListener('click', () => {
    state.filtroDono = b.dataset.d;
    gravarLS('fc_filtro_dono', state.filtroDono);
    renderLista();
  }));
  const reavaliar = async () => { await avaliarImportados(); renderImportados(); };
  $('#import-usar-venc').addEventListener('change', reavaliar);
  $('#import-venc').addEventListener('change', () => { $('#import-venc-aviso').textContent = ''; reavaliar(); });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => state.view === 'inicio' && renderInicio());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.user) { state.cache = {}; state.metas = null; atualizarView(); }
  });
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}

ligarEventos();
iniciar();
