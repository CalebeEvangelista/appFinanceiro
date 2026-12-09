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
  function dataValida(data) {
    if (typeof data !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(data)) return false;
    const [a, m, d] = data.split('-').map(Number);
    return m >= 1 && m <= 12 && d >= 1 && d <= diasNoMes(data.slice(0, 7));
  }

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

  // ---------- parcelas combinadas ----------
  // Empréstimo parcelado: emp.parcelas = {quantidade, valor (centavos), inicio 'AAAA-MM-DD' da 1ª parcela}.
  // Com parcelas, o combinado manda: a pessoa deve quantidade × valor; o saldo é esse total menos o que já pagou.
  function parcelasValidas(emp) {
    const p = emp && emp.parcelas;
    return !!(p && Number.isInteger(p.quantidade) && p.quantidade >= 1 && Number.isInteger(p.valor) && p.valor > 0);
  }
  /** Taxa ao mês em fração (2% a.m. = 0.02). Sem juros = 0. */
  function taxaMensal(juros) {
    if (!juros || juros.tipo === 'nenhum' || !juros.taxa) return 0;
    const i = juros.taxa / 100, p = juros.periodo || 'mes';
    return p === 'mes' ? i : p === 'ano' ? i / 12 : i * 30;
  }
  /** Taxa por parcela: mensal = a do mês; semanal = 7/30 do mês (simples) ou (1+i)^(7/30) - 1 (composto). */
  function taxaPorParcela(juros, freq) {
    const i = taxaMensal(juros);
    if (freq !== 'semana' || !i) return i;
    return (juros && juros.tipo) === 'composto' ? Math.pow(1 + i, 7 / 30) - 1 : i * 7 / 30;
  }
  /**
   * Parcela sugerida (centavos, arredondada para cima) para quitar 'valor' em n parcelas (freq 'mes' ou 'semana').
   * sem juros: valor / n · simples: valor × (1 + i·n) / n · composto: tabela Price.
   */
  function parcelaSugerida(valor, juros, n, freq) {
    n = Math.max(1, Math.floor(n) || 1);
    const i = taxaPorParcela(juros, freq), tipo = (juros && juros.tipo) || 'nenhum';
    let p;
    if (!i || tipo === 'nenhum') p = valor / n;
    else if (tipo === 'simples') p = valor * (1 + i * n) / n;
    else p = valor * i / (1 - Math.pow(1 + i, -n));
    return Math.ceil(Math.round(p * 1000) / 1000);
  }
  /** Juros AO MÊS (%) que uma parcela escolhida representa: composto (Price) e simples. 0 se não passa do valor. */
  function taxaEquivalente(valor, parcela, n, freq) {
    const t = taxaEquivalentePeriodo(valor, parcela, n);
    if (freq !== 'semana') return t;
    return { composto: (Math.pow(1 + t.composto / 100, 30 / 7) - 1) * 100, simples: t.simples * 30 / 7 };
  }
  function taxaEquivalentePeriodo(valor, parcela, n) {
    n = Math.max(1, Math.floor(n) || 1);
    if (!valor || parcela * n <= valor) return { composto: 0, simples: 0 };
    let lo = 0, hi = 1;
    while (valor * hi / (1 - Math.pow(1 + hi, -n)) < parcela && hi < 1e6) hi *= 2;
    for (let k = 0; k < 80; k++) {
      const mid = (lo + hi) / 2;
      if (valor * mid / (1 - Math.pow(1 + mid, -n)) > parcela) hi = mid; else lo = mid;
    }
    return { composto: lo * 100, simples: (parcela * n / valor - 1) / n * 100 };
  }
  /** Data da parcela k (0 = primeira). Mensal: mesmo dia do mês (31 vira o último dia). Semanal: a cada 7 dias. */
  function vencimentoParcela(inicio, k, freq) {
    if (freq === 'semana') return deDia(paraDia(inicio) + 7 * k);
    const mes = somarMeses(mesDe(inicio), k);
    return mes + '-' + String(Math.min(+inicio.slice(8, 10), diasNoMes(mes))).padStart(2, '0');
  }
  /** Andamento do parcelamento numa data: pagas, vencidas até hoje, atrasadas e a próxima. null se não for parcelado. */
  function situacaoParcelas(emp, ate) {
    if (!parcelasValidas(emp)) return null;
    const p = emp.parcelas, q = p.quantidade, v = p.valor, total = q * v, f = p.frequencia === 'semana' ? 'semana' : 'mes';
    const inicio = typeof p.inicio === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.inicio) ? p.inicio : vencimentoParcela(emp.data, 1, f);
    const pago = pagamentosValidos(emp, '9999-12-31').reduce((s, x) => s + x.valor, 0);
    const pagas = Math.min(q, Math.floor(pago / v));
    let devidas = 0;
    while (devidas < q && vencimentoParcela(inicio, devidas, f) <= ate) devidas++;
    const quitado = pago >= total;
    const prox = quitado ? null : Math.min(pagas, q - 1);
    return {
      quantidade: q, valor: v, total, pago, inicio, frequencia: f, pagas, devidas,
      ultima: vencimentoParcela(inicio, q - 1, f),
      atrasadas: Math.max(0, devidas - pagas),
      proxima: prox == null ? null : { numero: prox + 1, data: vencimentoParcela(inicio, prox, f), valor: Math.min((prox + 1) * v, total) - pago }
    };
  }

  function situacaoEmprestimo(emp, ate) {
    const tipo = (emp.juros && emp.juros.tipo) || 'nenhum';
    if (ate < emp.data) ate = emp.data;
    if (parcelasValidas(emp)) {   // parcelado: vale o combinado
      const total = emp.parcelas.quantidade * emp.parcelas.valor;
      const pago = pagamentosValidos(emp, ate).reduce((s, x) => s + x.valor, 0);
      const saldo = Math.max(0, total - pago), principal = total ? Math.round(saldo * Math.min(emp.valor, total) / total) : 0;
      return { saldo, principal, juros: saldo - principal, pago, jurosTotal: Math.max(0, total - emp.valor) };
    }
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

  // ---------- compromissos e avisos (contas, parcelas a receber, agenda) ----------
  // agenda/{id}: {titulo, tipo 'pagar'|'receber'|'lembrete', valor?, data 'AAAA-MM-DD', repetir 'nao'|'semanal'|'mensal',
  //               avisarDiasAntes, feitos: {'AAAA-MM-DD': true}, ativa}
  /** Datas de um item da agenda entre 'de' e 'ate' (inclusive). */
  function datasDaAgenda(a, de, ate) {
    if (!a || typeof a.data !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(a.data)) return [];
    const out = [];
    for (let k = 0; k < 600; k++) {
      const d = a.repetir === 'semanal' ? vencimentoParcela(a.data, k, 'semana') : a.repetir === 'mensal' ? vencimentoParcela(a.data, k) : (k ? null : a.data);
      if (!d || d > ate) break;
      if (d >= de) out.push(d);
    }
    return out;
  }
  /**
   * Tudo que vence entre 'de' e 'ate': [{tipo 'conta'|'parcela'|'agenda', id, titulo, valor, data, sentido 'pagar'|'receber'|'lembrete',
   *   avisarDiasAntes, feito}] em ordem de data.
   */
  function compromissos({ contas = [], emprestimos = [], agenda = [], cartoes = [], lancamentos = [], de, ate, dataHoje }) {
    const out = [];
    for (let m = mesDe(de); m <= mesDe(ate); m = somarMeses(m, 1)) {
      contas.filter((c) => contaVale(c, m)).forEach((c) => {
        const data = vencimentoNoMes(c, m);
        if (data < de || data > ate) return;
        out.push({ tipo: 'conta', id: c.id, mes: m, titulo: c.nome, valor: c.valor || 0, data, sentido: 'pagar',
          avisarDiasAntes: c.lembrarDiasAntes == null ? 3 : c.lembrarDiasAntes, feito: !!(c.pagos && c.pagos[m]) });
      });
    }
    emprestimos.filter((e) => (e.status || 'aberto') === 'aberto' && parcelasValidas(e)).forEach((e) => {
      const s = situacaoParcelas(e, de);
      for (let k = 0; k < s.quantidade; k++) {
        const data = vencimentoParcela(s.inicio, k, s.frequencia);
        if (data > ate) break;
        if (data < de) continue;
        const valor = k === s.pagas && s.proxima ? s.proxima.valor : s.valor;
        out.push({ tipo: 'parcela', id: e.id, numero: k + 1, titulo: 'Parcela ' + (k + 1) + '/' + s.quantidade + ' · ' + e.pessoa,
          valor, data, sentido: 'receber', avisarDiasAntes: 1, feito: k < s.pagas });
      }
    });
    agenda.filter((a) => a.ativa !== false).forEach((a) => {
      datasDaAgenda(a, de, ate).forEach((data) => out.push({ tipo: 'agenda', id: a.id, titulo: a.titulo, valor: a.valor || 0, data,
        sentido: a.tipo === 'receber' ? 'receber' : a.tipo === 'pagar' ? 'pagar' : 'lembrete',
        avisarDiasAntes: a.avisarDiasAntes == null ? 1 : a.avisarDiasAntes, feito: !!(a.feitos && a.feitos[data]) }));
    });
    faturas({ cartoes, lancamentos, dataHoje: dataHoje || hoje() }).forEach((f) => {
      if (f.fechada && !f.paga && f.vencimento >= de && f.vencimento <= ate)
        out.push({ tipo: 'fatura', id: f.cartao.id, ref: f.ref, titulo: 'Fatura · ' + f.cartao.nome, valor: f.total,
          data: f.vencimento, sentido: 'pagar', avisarDiasAntes: 3, feito: false });
    });
    return out.sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0));
  }
  /**
   * Avisos de hoje: o que não foi feito e está vencido (até 60 dias atrás) ou dentro da janela de aviso.
   * Cada item ganha 'dias' (negativo = atrasado) e 'nivel' 'atrasado'|'hoje'|'logo'.
   */
  function avisos({ contas = [], emprestimos = [], agenda = [], cartoes = [], lancamentos = [], categorias = [], dataHoje }) {
    const de = deDia(paraDia(dataHoje) - 60), ate = deDia(paraDia(dataHoje) + 31);
    const avisosAgenda = compromissos({ contas, emprestimos, agenda, cartoes, lancamentos, de, ate, dataHoje })
      // conta fixa só se paga no mês corrente (o app marca o mês atual): meses passados não viram aviso
      .filter((c) => !c.feito && !(c.tipo === 'conta' && c.mes < mesDe(dataHoje)))
      .map((c) => Object.assign(c, { dias: diasEntre(dataHoje, c.data) }))
      .filter((c) => c.dias <= c.avisarDiasAntes)
      .map((c) => Object.assign(c, { nivel: c.dias < 0 ? 'atrasado' : c.dias === 0 ? 'hoje' : 'logo' }));
    // Conta fixa atrasada: somente o mês anterior, se ela já existia nele.
    const anterior = somarMeses(mesDe(dataHoje), -1);
    contasDoMes(contas.filter((c) => c.inicio <= anterior), anterior, dataHoje)
      .filter((x) => !x.pago && x.vencimento < dataHoje)
      .forEach((x) => avisosAgenda.push({ tipo: 'conta', id: x.conta.id, mes: anterior, titulo: x.conta.nome,
        valor: x.conta.valor || 0, data: x.vencimento, sentido: 'pagar', dias: diasEntre(dataHoje, x.vencimento),
        nivel: 'atrasado', atrasadaMesAnterior: true }));
    const doMes = lancamentos.filter((l) => l.tipo === 'despesa' && l.data && mesDe(l.data) === mesDe(dataHoje));
    categorias.filter((c) => Number.isInteger(c.orcamento) && c.orcamento > 0).forEach((c) => {
      const gasto = doMes.filter((l) => l.categoria === c.id).reduce((s, l) => s + l.valor, 0);
      const uso = gasto / c.orcamento;
      if (uso >= 0.8) avisosAgenda.push({ tipo: 'orcamento', id: c.id, titulo: c.nome + ': ' + Math.round(uso * 100) + '% do limite',
        valor: gasto, limite: c.orcamento, nivel: uso >= 1 ? 'atrasado' : 'logo', dias: 0 });
    });
    return avisosAgenda;
  }

  function patrimonio({ contas = [], emprestimos = [], dataHoje }) {
    const ativas = contas.filter((c) => c.arquivada !== true);
    const porTipo = {};
    ativas.forEach((c) => { porTipo[c.tipo || 'outro'] = (porTipo[c.tipo || 'outro'] || 0) + (Number.isInteger(c.saldo) ? c.saldo : 0); });
    const ativos = ativas.filter((c) => c.tipo !== 'divida').reduce((s, c) => s + (c.saldo || 0), 0);
    const dividas = ativas.filter((c) => c.tipo === 'divida').reduce((s, c) => s + (c.saldo || 0), 0);
    const aReceber = emprestimos.filter((e) => !['quitado', 'perdido'].includes(e.status))
      .reduce((s, e) => s + situacaoEmprestimo(e, dataHoje || hoje()).saldo, 0);
    return { ativos, dividas, aReceber, liquido: ativos - dividas + aReceber, porTipo };
  }
  function faturaRef(cartao, data) {
    const [a, m, d] = data.split('-').map(Number), fechamento = Math.max(1, Math.min(31, cartao.fechamentoDia || 1));
    const ref = d <= Math.min(fechamento, diasNoMes(data.slice(0, 7))) ? data.slice(0, 7) : somarMeses(data.slice(0, 7), 1);
    return ref;
  }
  function dataFatura(cartao, ref) { return vencimentoNoMes({ diaVencimento: cartao.fechamentoDia || 1 }, ref); }
  function vencimentoFatura(cartao, ref) {
    const fecha = cartao.fechamentoDia || 1;
    const mes = (cartao.vencimentoDia || 1) > fecha ? ref : somarMeses(ref, 1);
    return vencimentoNoMes({ diaVencimento: cartao.vencimentoDia || 1 }, mes);
  }
  function faturas({ cartoes = [], lancamentos = [], dataHoje }) {
    const hojeData = dataHoje || hoje(), refHoje = mesDe(hojeData);
    return cartoes.filter((c) => c.ativo !== false).map((cartao) => {
      const refs = new Set([refHoje, somarMeses(refHoje, -1)]);
      lancamentos.filter((l) => l.forma === 'cartao' && (!l.cartaoId || l.cartaoId === cartao.id) && l.tipo === 'despesa')
        .forEach((l) => refs.add(faturaRef(cartao, l.data)));
      const lista = Array.from(refs).sort().map((ref) => {
        const compras = lancamentos.filter((l) => l.forma === 'cartao' && (!l.cartaoId || l.cartaoId === cartao.id)
          && l.tipo === 'despesa' && faturaRef(cartao, l.data) === ref);
        const total = compras.reduce((s, l) => s + l.valor, 0), paga = cartao.pagas && cartao.pagas[ref];
        const fechamento = dataFatura(cartao, ref);
        return { cartao, ref, compras, total, fechamento, vencimento: vencimentoFatura(cartao, ref), paga: !!paga,
          fechada: fechamento <= hojeData, aberta: fechamento > hojeData };
      });
      // fatura que fechou antes do cartão ser cadastrado no app conta como já resolvida (não vira atraso)
      const desde = typeof cartao.desde === 'string' ? cartao.desde : null;
      lista.forEach((f) => { if (desde && f.fechada && f.fechamento < desde) f.paga = true; });
      const aberta = lista.filter((f) => f.aberta).slice(-1)[0] || null;
      const fechada = lista.filter((f) => f.fechada && !f.paga && f.total > 0).slice(-1)[0] || null;
      const emAberto = lista.filter((f) => !f.paga).reduce((s, f) => s + f.total, 0);   // limite usado = faturas não pagas
      return { cartao, aberta, fechada, emAberto, usoLimite: cartao.limite ? emAberto / cartao.limite : null };
    });
  }
  function previsaoMes({ lancamentos = [], contas = [], emprestimos = [], agenda = [], cartoes = [], dataHoje, mes }) {
    const m = mes || mesDe(dataHoje || hoje()), hojeData = dataHoje || hoje();
    const ls = lancamentos.filter((l) => mesDe(l.data) === m && l.tipo !== 'transferencia');
    const realizado = ls.reduce((s, l) => s + (l.tipo === 'receita' ? l.valor : -l.valor), 0);
    let receber = 0, pagar = 0;
    compromissos({ contas, emprestimos, agenda, cartoes, lancamentos, de: m + '-01', ate: m + '-' + diasNoMes(m), dataHoje: hojeData })
      .filter((c) => !c.feito && c.data >= hojeData).forEach((c) => { if (c.sentido === 'receber') receber += c.valor; else if (c.sentido === 'pagar') pagar += c.valor; });
    return { realizado, receber, pagar, saldo: realizado + receber - pagar };
  }
  function projecaoMes({ lancamentos = [], contas = [], emprestimos = [], agenda = [], cartoes = [], dataHoje, mes }) {
    const hojeData = dataHoje || hoje(), m = mes || mesDe(hojeData), dia = +hojeData.slice(8, 10), dias = diasNoMes(m);
    const gastoMes = lancamentos.filter((l) => l.tipo === 'despesa' && mesDe(l.data) === m);
    const limpo = gastoMes.filter((l) => !l.contaFixaId && !(l.valor > 0 && l.valor > 3 * (function () {
      const vs = gastoMes.map((x) => x.valor).sort((a, b) => a - b); return vs.length ? vs[Math.floor((vs.length - 1) / 2)] : 0;
    })()));
    // ritmo do mês misturado com o dos 3 meses anteriores: no começo do mês pesa o histórico, no fim pesa o mês
    const variavel = (mm) => {
      const vs = lancamentos.filter((l) => l.tipo === 'despesa' && !l.contaFixaId && mesDe(l.data) === mm).map((l) => l.valor).sort((a, b) => a - b);
      const med = vs.length ? vs[Math.floor((vs.length - 1) / 2)] : 0;
      return { total: vs.filter((v) => v <= 3 * med).reduce((s, v) => s + v, 0), n: vs.length };
    };
    const hist = [1, 2, 3].map((k) => somarMeses(m, -k)).map((mm) => ({ mm, v: variavel(mm) })).filter((x) => x.v.n > 0);
    const ritmoHist = hist.length ? hist.reduce((s, x) => s + x.v.total / diasNoMes(x.mm), 0) / hist.length : null;
    const decorrido = Math.max(1, dia), ritmoAtual = limpo.reduce((s, l) => s + l.valor, 0) / decorrido, peso = Math.min(1, decorrido / dias);
    const ritmo = ritmoHist === null ? ritmoAtual : peso * ritmoAtual + (1 - peso) * ritmoHist;
    const realizado = gastoMes.reduce((s, l) => s + l.valor, 0);
    const futuro = compromissos({ contas, emprestimos, agenda, cartoes, lancamentos, de: hojeData, ate: m + '-' + dias, dataHoje: hojeData })
      .filter((c) => !c.feito && c.sentido === 'pagar').reduce((s, c) => s + c.valor, 0);
    const centro = realizado + ritmo * Math.max(0, dias - dia) + futuro;
    return { realizado, ritmo, compromissos: futuro, minimo: Math.round(centro * 0.85), maximo: Math.round(centro * 1.15), projetado: Math.round(centro) };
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
    const doMes = lancamentos.filter((l) => l.tipo !== 'transferencia' && mesDe(l.data) === mes);
    const anterior = somarMeses(mes, -1);
    const soma = (lista, tipo) => lista.filter((l) => l.tipo === tipo).reduce((s, l) => s + l.valor, 0);
    const gasto = soma(doMes, 'despesa'), recebido = soma(doMes, 'receita');
    const gastoAnterior = soma(lancamentos.filter((l) => l.tipo !== 'transferencia' && mesDe(l.data) === anterior), 'despesa');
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
    paraDia, deDia, diasEntre, hoje, mesDe, diasNoMes, somarMeses, dataValida,
    formatar, lerValor,
    situacaoEmprestimo, evolucaoEmprestimo,
    taxaMensal, parcelaSugerida, taxaEquivalente, vencimentoParcela, situacaoParcelas,
    vencimentoNoMes, contasDoMes, resumoDoMes, compromissos, avisos, datasDaAgenda,
    patrimonio, faturaRef, faturas, previsaoMes, projecaoMes,
    CATEGORIAS_PADRAO, interpretarTexto
  };
});
