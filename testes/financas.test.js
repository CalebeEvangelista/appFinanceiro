// Rodar: node --test "H:/Meu Drive/APP FINANCEIRO/testes"
const test = require('node:test');
const assert = require('node:assert');
const F = require('../www/financas.js');

test('lerValor entende o jeito brasileiro', () => {
  assert.strictEqual(F.lerValor('42'), 4200);
  assert.strictEqual(F.lerValor('42,5'), 4250);
  assert.strictEqual(F.lerValor('R$ 1.234,56'), 123456);
  assert.strictEqual(F.lerValor('1.500'), 150000);
  assert.strictEqual(F.lerValor('12.5'), 1250);
  assert.strictEqual(F.lerValor('abc'), null);
});

test('formatar', () => {
  assert.strictEqual(F.formatar(123456), 'R$ 1.234,56');
});

test('empréstimo sem juros abate pagamentos', () => {
  const e = { valor: 80000, data: '2026-09-01', juros: { tipo: 'nenhum' }, pagamentos: [{ data: '2026-10-01', valor: 30000 }] };
  assert.deepStrictEqual(F.situacaoEmprestimo(e, '2026-12-06').saldo, 50000);
});

test('juros compostos: 2% a.m. por 3 meses comerciais', () => {
  const e = { valor: 100000, data: '2026-01-01', juros: { tipo: 'composto', taxa: 2, periodo: 'mes' } };
  // 90 dias = 3 meses de 30 dias -> 1000 * 1,02^3 = 1061,208
  assert.strictEqual(F.situacaoEmprestimo(e, '2026-04-01').saldo, 106121);
});

test('juros simples: pagamento abate primeiro os juros', () => {
  const e = { valor: 50000, data: '2026-01-01', juros: { tipo: 'simples', taxa: 1.5, periodo: 'mes' },
    pagamentos: [{ data: '2026-03-02', valor: 10000 }] };            // 60 dias: juros 1500
  const s = F.situacaoEmprestimo(e, '2026-03-02');
  assert.strictEqual(s.principal, 41500);                            // 10000 - 1500 de juros = 8500 no principal
  assert.strictEqual(s.saldo, 41500);
  const depois = F.situacaoEmprestimo(e, '2026-04-01');              // +30 dias sobre 415,00 a 1,5% = 6,225
  assert.strictEqual(depois.saldo, 42123);
});

test('composto com pagamento no meio', () => {
  const e = { valor: 100000, data: '2026-01-01', juros: { tipo: 'composto', taxa: 2, periodo: 'mes' },
    pagamentos: [{ data: '2026-01-31', valor: 52000 }] };            // 30 dias -> 1020, paga 520 -> 500
  assert.strictEqual(F.situacaoEmprestimo(e, '2026-01-31').saldo, 50000);
  assert.strictEqual(F.situacaoEmprestimo(e, '2026-03-02').saldo, 51000);
});

test('evolução tem um ponto por mês e termina no saldo de hoje', () => {
  const e = { valor: 100000, data: '2026-08-01', juros: { tipo: 'composto', taxa: 2, periodo: 'mes' } };
  const ev = F.evolucaoEmprestimo(e, '2026-12-06');
  assert.deepStrictEqual(ev.map((p) => p.mes), ['2026-08', '2026-09', '2026-10', '2026-11', '2026-12']);
  assert.strictEqual(ev[ev.length - 1].saldo, F.situacaoEmprestimo(e, '2026-12-06').saldo);
  assert.ok(ev.every((p, i) => i === 0 || p.saldo >= ev[i - 1].saldo));
});

test('contas do mês: status e dia 31 em fevereiro', () => {
  const contas = [
    { nome: 'Aluguel', valor: 150000, diaVencimento: 5, inicio: '2026-01', pagos: { '2026-12': { valor: 150000 } } },
    { nome: 'Luz', valor: 18640, diaVencimento: 9, inicio: '2026-01' },
    { nome: 'Streaming', valor: 3990, diaVencimento: 2, inicio: '2026-01' },
    { nome: 'Academia', valor: 9990, diaVencimento: 20, inicio: '2026-01' },
    { nome: 'Antiga', valor: 1000, diaVencimento: 1, inicio: '2025-01', fim: '2026-06' }
  ];
  const l = F.contasDoMes(contas, '2026-12', '2026-12-06');
  assert.deepStrictEqual(l.map((c) => [c.conta.nome, c.status]),
    [['Streaming', 'vencida'], ['Aluguel', 'paga'], ['Luz', 'vence-logo'], ['Academia', 'aberta']]);
  assert.strictEqual(F.vencimentoNoMes({ diaVencimento: 31 }, '2027-02'), '2027-02-28');
});

test('resumo do mês', () => {
  const r = F.resumoDoMes({
    mes: '2026-12', dataHoje: '2026-12-06', orcamento: 500000,
    lancamentos: [
      { tipo: 'despesa', valor: 4200, categoria: 'alimentacao', data: '2026-12-06' },
      { tipo: 'despesa', valor: 10000, categoria: 'transporte', data: '2026-12-03' },
      { tipo: 'receita', valor: 800000, categoria: 'salario', data: '2026-12-05' },
      { tipo: 'despesa', valor: 7100, categoria: 'alimentacao', data: '2026-11-20' }
    ],
    contas: [{ nome: 'Luz', valor: 18640, diaVencimento: 9, inicio: '2026-01' }],
    emprestimos: [{ valor: 80000, data: '2026-09-01', juros: { tipo: 'nenhum' }, status: 'aberto' },
                  { valor: 1000, data: '2026-01-01', juros: { tipo: 'nenhum' }, status: 'quitado' }]
  });
  assert.strictEqual(r.gasto, 14200);
  assert.strictEqual(r.recebido, 800000);
  assert.strictEqual(r.gastoAnterior, 7100);
  assert.strictEqual(r.categorias[0].categoria, 'transporte');
  assert.strictEqual(r.contas.proximas.length, 1);
  assert.deepStrictEqual(r.aReceber, { total: 80000, pessoas: 1 });
});

test('pagamento com data antes do empréstimo conta no dia do empréstimo', () => {
  const e = { valor: 100000, data: '2026-02-01', juros: { tipo: 'simples', taxa: 10, periodo: 'mes' },
    pagamentos: [{ data: '2026-01-01', valor: 0 }, { data: '2026-01-15', valor: 'x' }] };
  assert.strictEqual(F.situacaoEmprestimo(e, '2026-03-03').saldo, 110000);   // 30 dias a 10%: só R$ 100 de juros
});

test('composto: pagamento parcial abate juros primeiro e os juros continuam visíveis', () => {
  const e = { valor: 100000, data: '2026-01-01', juros: { tipo: 'composto', taxa: 10, periodo: 'mes' },
    pagamentos: [{ data: '2026-01-31', valor: 5000 }] };                     // saldo 1100, paga 50 dos 100 de juros
  const s = F.situacaoEmprestimo(e, '2026-01-31');
  assert.deepStrictEqual([s.saldo, s.principal, s.juros], [105000, 100000, 5000]);
});

test('item de pagamento inválido é ignorado (sem NaN)', () => {
  const e = { valor: 80000, data: '2026-09-01', juros: { tipo: 'nenhum' }, pagamentos: [{ data: '2026-10-01', valor: '300' }, null] };
  assert.strictEqual(F.situacaoEmprestimo(e, '2026-12-06').saldo, 80000);
});

test('interpretarTexto lê o jeito de falar', () => {
  const h = '2026-12-06';
  assert.deepStrictEqual(F.interpretarTexto('almoço 42 no cartão', null, h),
    { tipo: 'despesa', valor: 4200, data: h, descricao: 'Almoço', categoria: 'alimentacao', forma: 'cartao', confianca: 0.9 });
  const u = F.interpretarTexto('gastei 23,90 de uber ontem', null, h);
  assert.deepStrictEqual([u.valor, u.categoria, u.data, u.descricao], [2390, 'transporte', '2026-12-05', 'Uber']);
  const r = F.interpretarTexto('recebi 1.500 do cliente no pix', null, h);
  assert.deepStrictEqual([r.tipo, r.valor, r.categoria, r.forma], ['receita', 150000, 'renda', 'pix']);
  assert.strictEqual(F.interpretarTexto('mercado R$ 187,32 débito', null, h).descricao, 'Mercado');
  assert.strictEqual(F.interpretarTexto('comprei duas coisas 10 e 20', null, h), null);
  assert.strictEqual(F.interpretarTexto('oi', null, h), null);
});

test('conta de valor variável: total usa o valor pago', () => {
  const r = F.resumoDoMes({ mes: '2026-12', dataHoje: '2026-12-20',
    contas: [{ nome: 'Luz', valor: 18000, valorVariavel: true, diaVencimento: 9, inicio: '2026-01', pagos: { '2026-12': { valor: 21000 } } }] });
  assert.deepStrictEqual([r.contas.total, r.contas.pago], [21000, 21000]);
});
