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

test('parcela sugerida: sem juros, simples, composto, mensal e semanal', () => {
  const j = (tipo) => ({ tipo, taxa: 5, periodo: 'mes' });
  assert.strictEqual(F.parcelaSugerida(300000, j('nenhum'), 6), 50000);
  assert.strictEqual(F.parcelaSugerida(300000, j('simples'), 6), 65000);          // 3000 × 1,30 / 6
  assert.strictEqual(F.parcelaSugerida(300000, j('composto'), 6), 59106);         // Price 5% a.m.: 591,05… -> 591,06
  assert.strictEqual(F.parcelaSugerida(100000, j('nenhum'), 3), 33334);           // arredonda para cima
  assert.strictEqual(F.parcelaSugerida(300000, j('simples'), 6, 'semana'), Math.ceil(300000 * (1 + 0.05 * 7 / 30 * 6) / 6));
  assert.ok(F.parcelaSugerida(300000, j('composto'), 6, 'semana') < F.parcelaSugerida(300000, j('composto'), 6));
});

test('taxa equivalente da parcela escolhida', () => {
  const t = F.taxaEquivalente(300000, 59106, 6);
  assert.ok(Math.abs(t.composto - 5) < 0.01, t.composto);
  assert.ok(Math.abs(t.simples - (59106 * 6 / 300000 - 1) / 6 * 100) < 1e-9);
  assert.deepStrictEqual(F.taxaEquivalente(300000, 50000, 6), { composto: 0, simples: 0 });
});

test('parcelas: vencimentos, atrasadas, próxima e saldo pelo combinado', () => {
  assert.strictEqual(F.vencimentoParcela('2027-01-31', 1), '2027-02-28');
  assert.strictEqual(F.vencimentoParcela('2026-12-08', 2, 'semana'), '2026-12-22');
  const e = { valor: 300000, data: '2026-12-08', juros: { tipo: 'simples', taxa: 5 }, status: 'aberto',
    parcelas: { quantidade: 6, valor: 65000, inicio: '2027-01-08' }, pagamentos: [{ data: '2027-01-08', valor: 65000 }, { data: '2027-02-10', valor: 30000 }] };
  const s = F.situacaoParcelas(e, '2027-03-09');
  assert.deepStrictEqual([s.pagas, s.devidas, s.atrasadas, s.total], [1, 3, 2, 390000]);
  assert.deepStrictEqual(s.proxima, { numero: 2, data: '2027-02-08', valor: 35000 });   // resto da 2ª parcela
  assert.strictEqual(F.situacaoEmprestimo(e, '2027-03-09').saldo, 390000 - 95000);
  const sem = F.situacaoParcelas(Object.assign({}, e, { parcelas: Object.assign({}, e.parcelas, { frequencia: 'semana' }) }), '2027-01-20');
  assert.deepStrictEqual([sem.devidas, sem.ultima], [2, '2027-02-12']);
  assert.strictEqual(F.situacaoParcelas({ valor: 1, data: '2026-01-01' }, '2026-02-01'), null);
});

test('agenda: datas de item único, semanal e mensal', () => {
  assert.deepStrictEqual(F.datasDaAgenda({ data: '2026-12-10', repetir: 'nao' }, '2026-12-01', '2027-01-31'), ['2026-12-10']);
  assert.deepStrictEqual(F.datasDaAgenda({ data: '2026-12-01', repetir: 'semanal' }, '2026-12-05', '2026-12-20'), ['2026-12-08', '2026-12-15']);
  assert.deepStrictEqual(F.datasDaAgenda({ data: '2026-11-30', repetir: 'mensal' }, '2026-12-01', '2027-02-28'), ['2026-12-30', '2027-01-30', '2027-02-28']);
});

test('avisos juntam contas, parcelas e agenda na janela de aviso', () => {
  const contas = [{ id: 'luz', nome: 'Luz', valor: 18000, diaVencimento: 10, inicio: '2026-01', lembrarDiasAntes: 3, pagos: {} },
    { id: 'net', nome: 'Internet', valor: 12000, diaVencimento: 25, inicio: '2026-01', pagos: {} },
    { id: 'agua', nome: 'Água', valor: 9000, diaVencimento: 5, inicio: '2026-01', pagos: { '2026-12': { valor: 9000 } } }];
  const emprestimos = [{ id: 'e', pessoa: 'Ana', valor: 300000, data: '2026-11-01', status: 'aberto',
    parcelas: { quantidade: 3, valor: 100000, inicio: '2026-12-01' }, pagamentos: [] }];
  const agenda = [{ id: 's', titulo: 'Salário', tipo: 'receber', valor: 500000, data: '2026-11-08', repetir: 'mensal', avisarDiasAntes: 0, feitos: {} }];
  const a = F.avisos({ contas, emprestimos, agenda, dataHoje: '2026-12-08' });
  assert.deepStrictEqual(a.map((x) => [x.tipo, x.titulo, x.nivel, x.dias]), [
    ['agenda', 'Salário', 'atrasado', -30],
    ['parcela', 'Parcela 1/3 · Ana', 'atrasado', -7],
    ['agenda', 'Salário', 'hoje', 0],
    ['conta', 'Luz', 'logo', 2]
  ]);
});

test('conta de valor variável: total usa o valor pago', () => {
  const r = F.resumoDoMes({ mes: '2026-12', dataHoje: '2026-12-20',
    contas: [{ nome: 'Luz', valor: 18000, valorVariavel: true, diaVencimento: 9, inicio: '2026-01', pagos: { '2026-12': { valor: 21000 } } }] });
  assert.deepStrictEqual([r.contas.total, r.contas.pago], [21000, 21000]);
});
