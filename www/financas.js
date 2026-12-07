/* App Financeiro · cálculos (sem Firebase, sem tela). Usado pelo app (window.Financas) e testado no Node.
 *
 * Convenções
 *   - Dinheiro em centavos (inteiro). R$ 42,00 = 4200. Só a tela formata.
 *   - Datas de calendário em 'AAAA-MM-DD' (sem fuso). Meses em 'AAAA-MM'.
 *   - Juros de empréstimo: taxa em % por período ('dia' | 'mes' | 'ano'). Mês comercial = 30 dias, ano = 360.
 *     simples:  juros só sobre o principal em aberto; o pagamento abate primeiro os juros acumulados.
 *     composto: o saldo inteiro cresce (1 + i)^(dias/período) entre um evento e outro; o pagamento abate o saldo.
 */
(function (raiz, fabrica) {
  if (typeof module === 'object' && module.exports) module.exports = fabrica();
  else raiz.Financas = fabrica();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DIAS_PERIODO = { dia: 1, mes: 30, ano: 360 };

  // ---------- datas ----------
  function paraDia(s) { const [a, m, d] = s.split('-').map(Number); return Date.UTC(a, m - 1, d) / 86400000; }
  function deDia(n) { const t = new Date(n * 86400000); return t.toISOString().slice(0, 10); }
  function diasEntre(a, b) { return paraDia(b) - paraDia(a); }
  function hoje(agora) { const t = agora || new Date(); return new Date(t.getTime() - t.getTimezoneOffset() * 60000).toISOString().slice(0, 10); }
  function mesDe(data) { return data.slice(0, 7); }
  function diasNoMes(mes) { const [a, m] = mes.split('-').map(Number); return new Date(Date.UTC(a, m, 0)).getUTCDate(); }
  function somarMeses(mes, n) { const [a, m] = mes.split('-').map(Number); const t = new Date(Date.UTC(a, m - 1 + n, 1)); return t.toISOString().slice(0, 7); }

  // ---------- dinheiro ----------
  const moeda = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  function formatar(centavos) { return moeda.format((centavos || 0) / 100).replace(/\u00a0/g, ' '); }
  /** "42" "42,5" "1.234,56" "R$ 12" "12.5" -> centavos. Devolve null se não for número. */
  function lerValor(txt) {
    if (txt == null) return null;
    let s = String(txt).replace(/[^\d.,-]/g, '');
    if (!s) return null;
    if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
    else if ((s.match(/\./g) || []).length > 1 || /\.\d{3}$/.test(s)) s = s.replace(/\./g, '');
    const v = Math.round(parseFloat(s) * 100);
    return Number.isFinite(v) ? v : null;
  }

  // ---------- empréstimos ----------
  function fator(juros, dias) {
    if (!juros || juros.tipo === 'nenhum' || !juros.taxa || dias <= 0) return { simples: 0, composto: 1 };
    const i = juros.taxa / 100, n = dias / DIAS_PERIODO[juros.periodo || 'mes'];
    return { simples: i * n, composto: Math.pow(1 + i, n) };
  }

  /**
   * Situação de um empréstimo numa data.
   * emp = { valor, data, juros: {tipo, taxa, periodo}, pagamentos: [{data, valor}] }
   * -> { saldo, principal, juros, pago, jurosTotal } (centavos; saldo nunca negativo)
   */
  /** Pagamentos válidos e em ordem. Item sem data/valor válido é ignorado; data antes do empréstimo conta no dia dele. */
  function pagamentosValidos(emp, ate) {
    return (emp.pagamentos || [])
      .filter((p) => p && typeof p.data === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.data)
        && Number.isInteger(p.valor) && p.valor > 0)
      .map((p) => (p.data < emp.data ? Object.assign({}, p, { data: emp.data }) : p))
      .filter((p) => p.data <= ate)
      .sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0));
  }

  function situacaoEmprestimo(emp, ate) {
    const tipo = (emp.juros && emp.juros.tipo) || 'nenhum';
    if (ate < emp.data) ate = emp.data;
    // 'principal' = quanto do valor emprestado ainda está em aberto; 'saldo' = principal + juros em aberto.
    // Em qualquer tipo, o pagamento abate primeiro os juros em aberto e depois o principal.
    let principal = emp.valor, saldo = emp.valor, pago = 0, jurosTotal = 0, dataRef = emp.data;
    const avancar = (ate2) => {
      const f = fator(emp.juros, diasEntre(dataRef, ate2));
      const novo = tipo === 'simples' ? saldo + principal * f.simples
        : tipo === 'composto' ? saldo * f.composto : saldo;
      jurosTotal += novo - saldo; saldo = novo; dataRef = ate2;
    };
    for (const p of pagamentosValidos(emp, ate)) {
      avancar(p.data);
      pago += p.valor;
      const nosJuros = Math.min(p.valor, saldo - principal);
      principal = Math.max(0, principal - (p.valor - nosJuros));
      saldo = Math.max(0, saldo - p.valor);
    }
    avancar(ate);
    const r = (v) => Math.max(0, Math.round(v));
    return { saldo: r(saldo), principal: r(principal), juros: r(saldo - principal), pago: r(pago), jurosTotal: r(jurosTotal) };
  }

  /** Saldo no fim de cada mês, do mês do empréstimo até 'ate' (para o gráfico de evolução). */
  function evolucaoEmprestimo(emp, ate) {
    const pontos = [];
    let m = mesDe(emp.data);
    const fim = mesDe(ate);
    while (m <= fim) {
      const ultimo = m === fim ? ate : m + '-' + String(diasNoMes(m)).padStart(2, '0');
      pontos.push({ mes: m, data: ultimo, saldo: situacaoEmprestimo(emp, ultimo).saldo });
      m = somarMeses(m, 1);
    }
    return pontos;
  }

  // ---------- contas fixas ----------
  /** Vencimento da conta num mês (dia 31 em fevereiro vira o último dia). */
  function vencimentoNoMes(conta, mes) {
    const d = Math.min(conta.diaVencimento, diasNoMes(mes));
    return mes + '-' + String(d).padStart(2, '0');
  }
  function contaVale(conta, mes) {
    return conta.ativa !== false && conta.inicio <= mes && (!conta.fim || conta.fim >= mes);
  }
  /** Lista do mês: [{conta, vencimento, pago, status: 'paga'|'vencida'|'vence-logo'|'aberta', dias}] */
  function contasDoMes(contas, mes, dataHoje, diasAviso) {
    const aviso = diasAviso == null ? 3 : diasAviso;
    return contas.filter((c) => contaVale(c, mes)).map((c) => {
      const vencimento = vencimentoNoMes(c, mes), pago = c.pagos && c.pagos[mes];
      const dias = diasEntre(dataHoje, vencimento);
      let status = 'aberta';
      if (pago) status = 'paga';
      else if (dias < 0) status = 'vencida';
      else if (dias <= (c.lembrarDiasAntes == null ? aviso : c.lembrarDiasAntes)) status = 'vence-logo';
      return { conta: c, vencimento, pago: pago || null, status, dias };
    }).sort((a, b) => (a.vencimento < b.vencimento ? -1 : 1));
  }

  // ---------- ler um lançamento escrito ----------
  // A MESMA regra roda no app (offline, sem servidor) e no servidor (Telegram), via Node.
  const CATEGORIAS_PADRAO = [
    { id: 'alimentacao', nome: 'Alimentação', icone: 'garfo', palavras: ['almoço', 'almoco', 'janta', 'jantar', 'lanche', 'restaurante', 'ifood', 'padaria', 'café', 'cafe', 'mercado', 'supermercado', 'açougue', 'feira', 'pizza'] },
    { id: 'transporte', nome: 'Transporte', icone: 'carro', palavras: ['uber', '99', 'gasolina', 'combustível', 'combustivel', 'posto', 'ônibus', 'onibus', 'estacionamento', 'pedágio', 'pedagio', 'mecânico', 'oficina'] },
    { id: 'casa', nome: 'Casa', icone: 'casa', palavras: ['aluguel', 'luz', 'energia', 'água', 'agua', 'internet', 'gás', 'gas', 'condomínio', 'condominio', 'iptu'] },
    { id: 'saude', nome: 'Saúde', icone: 'coracao', palavras: ['farmácia', 'farmacia', 'remédio', 'remedio', 'consulta', 'médico', 'medico', 'dentista', 'exame', 'academia', 'plano de saúde'] },
    { id: 'lazer', nome: 'Lazer', icone: 'estrela', palavras: ['cinema', 'bar', 'show', 'viagem', 'netflix', 'spotify', 'streaming', 'cerveja', 'festa', 'jogo'] },
    { id: 'compras', nome: 'Compras', icone: 'sacola', palavras: ['roupa', 'loja', 'amazon', 'shopee', 'mercado livre', 'presente', 'tênis', 'tenis'] },
    { id: 'educacao', nome: 'Educação', icone: 'livro', palavras: ['curso', 'livro', 'faculdade', 'escola', 'mensalidade'] },
    { id: 'renda', nome: 'Renda', icone: 'seta-entrada', tipo: 'receita', palavras: ['salário', 'salario', 'cliente', 'freela', 'venda', 'pix recebido'] },
    { id: 'outros', nome: 'Outros', icone: 'ponto', palavras: [] }
  ];
  const FORMAS = { pix: 'pix', 'cartão': 'cartao', cartao: 'cartao', 'crédito': 'cartao', credito: 'cartao',
    'débito': 'debito', debito: 'debito', dinheiro: 'dinheiro', 'espécie': 'dinheiro', especie: 'dinheiro', boleto: 'boleto' };
  const RECEITA = ['recebi', 'ganhei', 'entrou', 'salário', 'salario', 'me pagou', 'me pagaram', 'vendi'];
  const RUIDO = new Set(['gastei', 'paguei', 'comprei', 'recebi', 'ganhei', 'entrou', 'r', 'no', 'na', 'de', 'do', 'da', 'com', 'em',
    'reais', 'real', 'conto', 'contos', 'o', 'a', 'um', 'uma', 'hoje', 'ontem', 'pelo', 'pela', 'pro', 'pra', 'e', 'me']);
  const VALOR_RE = /(?:r\$\s*)?(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)/gi;
  const semAcento = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const temPalavra = (t, p) => new RegExp('(^|[^a-z0-9])' + semAcento(p).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([^a-z0-9]|$)').test(t);

  /**
   * "almoço 42 no cartão" -> {tipo, valor, descricao, categoria, data, forma, confianca} ou null (sem valor ou 2+ valores).
   * confianca 0.9 = achou categoria; 0.6 = valor ok mas categoria 'outros' (o servidor pode perguntar à IA).
   */
  function interpretarTexto(txt, categorias, dataHoje) {
    if (!txt) return null;
    const cats = (categorias && categorias.length) ? categorias : CATEGORIAS_PADRAO;
    const achados = String(txt).match(VALOR_RE) || [];
    if (achados.length !== 1) return null;
    const valor = lerValor(achados[0]);
    if (!valor) return null;
    const t = semAcento(String(txt));
    const tipo = RECEITA.some((p) => temPalavra(t, p)) ? 'receita' : 'despesa';
    const forma = Object.keys(FORMAS).find((k) => temPalavra(t, k));
    const data = temPalavra(t, 'ontem') ? deDia(paraDia(dataHoje) - 1) : dataHoje;
    const cat = cats.find((c) => (c.palavras || []).some((p) => temPalavra(t, p)));
    const formasSemAcento = new Set(Object.keys(FORMAS).map(semAcento));
    const palavras = String(txt).toLowerCase().replace(VALOR_RE, ' ').match(/[a-zà-ú0-9]+/g) || [];
    const desc = palavras.filter((w) => !RUIDO.has(semAcento(w)) && !formasSemAcento.has(semAcento(w)) && !/^\d+$/.test(w)).slice(0, 4).join(' ');
    return {
      tipo, valor, data,
      descricao: desc ? desc.charAt(0).toUpperCase() + desc.slice(1) : (tipo === 'receita' ? 'Receita' : 'Gasto'),
      categoria: cat ? cat.id : (tipo === 'receita' ? 'renda' : 'outros'),
      forma: forma ? FORMAS[forma] : null,
      confianca: cat ? 0.9 : 0.6
    };
  }

  // ---------- resumo do mês ----------
  /**
   * lancamentos: [{tipo, valor, categoria, data}] · contas: contasFixas · emprestimos: emprestimos abertos
   * -> números da tela Início
   */
  function resumoDoMes({ lancamentos = [], contas = [], emprestimos = [], mes, dataHoje, orcamento = 0 }) {
    const doMes = lancamentos.filter((l) => mesDe(l.data) === mes);
    const anterior = somarMeses(mes, -1);
    const soma = (lista, tipo) => lista.filter((l) => l.tipo === tipo).reduce((s, l) => s + l.valor, 0);
    const gasto = soma(doMes, 'despesa'), recebido = soma(doMes, 'receita');
    const gastoAnterior = soma(lancamentos.filter((l) => mesDe(l.data) === anterior), 'despesa');
    const porCategoria = {};
    doMes.filter((l) => l.tipo === 'despesa').forEach((l) => { const k = l.categoria || 'outros'; porCategoria[k] = (porCategoria[k] || 0) + l.valor; });
    const categorias = Object.entries(porCategoria).map(([categoria, valor]) => ({ categoria, valor, parte: gasto ? valor / gasto : 0 }))
      .sort((a, b) => b.valor - a.valor);
    const lista = contasDoMes(contas, mes, dataHoje);
    const abertos = emprestimos.filter((e) => e.status !== 'quitado' && e.status !== 'perdido');
    const aReceber = abertos.reduce((s, e) => s + situacaoEmprestimo(e, dataHoje).saldo, 0);
    return {
      mes, gasto, recebido, saldo: recebido - gasto,
      gastoAnterior, variacao: gastoAnterior ? (gasto - gastoAnterior) / gastoAnterior : null,
      orcamento, usoOrcamento: orcamento ? gasto / orcamento : null,
      categorias,
      contas: {
        total: lista.reduce((s, c) => s + ((c.pago && c.pago.valor) || c.conta.valor), 0),   // conta variável: vale o que foi pago
        pago: lista.filter((c) => c.pago).reduce((s, c) => s + (c.pago.valor || c.conta.valor), 0),
        proximas: lista.filter((c) => c.status !== 'paga').slice(0, 3)
      },
      aReceber: { total: aReceber, pessoas: abertos.length }
    };
  }

  return {
    paraDia, deDia, diasEntre, hoje, mesDe, diasNoMes, somarMeses,
    formatar, lerValor,
    situacaoEmprestimo, evolucaoEmprestimo,
    vencimentoNoMes, contasDoMes, resumoDoMes,
    CATEGORIAS_PADRAO, interpretarTexto
  };
});
