// Testes das regras do Firestore no emulador. Rodar: bash testes/regras.sh
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const { doc, setDoc, getDoc, updateDoc, deleteDoc, serverTimestamp, writeBatch, Timestamp } = require('firebase/firestore');

const DONO = 'uDapZbcsw0MwG8k4pxwxr9XbMA03';
let env;
const db = (uid) => (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).firestore();
const semRegras = (fn) => env.withSecurityRulesDisabled((ctx) => fn(ctx.firestore()));
const lanc = { tipo: 'despesa', valor: 4200, data: '2026-12-06', categoria: 'alimentacao', descricao: 'Almoço' };

test.before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-financeiro',
    firestore: { rules: fs.readFileSync(path.join(__dirname, '../firebase/firestore.rules'), 'utf8'), host: '127.0.0.1', port: 8080 }
  });
});
test.after(() => env.cleanup());
test.beforeEach(() => env.clearFirestore());

test('só o dono entra; estranho logado e anônimo não', async () => {
  await assertSucceeds(setDoc(doc(db(DONO), `usuarios/${DONO}`), { nome: 'Calebe', orcamentoMensal: 500000 }));
  await assertFails(setDoc(doc(db('estranho'), 'usuarios/estranho'), { nome: 'x' }));
  await assertFails(getDoc(doc(db('estranho'), `usuarios/${DONO}`)));
  await assertFails(getDoc(doc(db(null), `usuarios/${DONO}`)));
  await assertFails(setDoc(doc(db('estranho'), 'usuarios/estranho/entradas/e1'), { canal: 'app', tipo: 'texto', texto: 'x', status: 'pendente' }));
});

test('perfil não aceita campo desconhecido nem vínculo forjado', async () => {
  await assertFails(setDoc(doc(db(DONO), `usuarios/${DONO}`), { nome: 'C', integracoes: { telegram: { chatId: 1 } } }));
  await assertFails(setDoc(doc(db(DONO), `usuarios/${DONO}/vinculos/telegram`), { chatId: 1 }));
  await semRegras((d) => setDoc(doc(d, `usuarios/${DONO}/vinculos/telegram`), { chatId: 1 }));
  await assertSucceeds(getDoc(doc(db(DONO), `usuarios/${DONO}/vinculos/telegram`)));
  await assertSucceeds(deleteDoc(doc(db(DONO), `usuarios/${DONO}/vinculos/telegram`)));   // desvincular
  await assertFails(getDoc(doc(db(DONO), `chats/telegram_1`)));
});

test('lançamento: centavos inteiros e data válida', async () => {
  const d = db(DONO);
  await assertSucceeds(setDoc(doc(d, `usuarios/${DONO}/lancamentos/l1`), { ...lanc, criadoEm: serverTimestamp() }));
  await assertFails(setDoc(doc(d, `usuarios/${DONO}/lancamentos/l2`), { ...lanc, valor: 42.5 }));
  await assertFails(setDoc(doc(d, `usuarios/${DONO}/lancamentos/l3`), { ...lanc, valor: 0 }));
  await assertFails(setDoc(doc(d, `usuarios/${DONO}/lancamentos/l4`), { ...lanc, data: '06/12/2026' }));
  await assertFails(setDoc(doc(d, `usuarios/${DONO}/lancamentos/l5`), { ...lanc, entradaId: 'outra' }));
});

test('entrada: criar, confirmar uma vez só, nunca voltar de confirmado', async () => {
  const d = db(DONO);
  const e = doc(d, `usuarios/${DONO}/entradas/e1`);
  await assertSucceeds(setDoc(e, { canal: 'app', tipo: 'texto', texto: 'almoço 42', status: 'pendente', criadoEm: serverTimestamp() }));
  await assertFails(setDoc(doc(d, `usuarios/${DONO}/entradas/e2`), { canal: 'telegram', tipo: 'texto', status: 'pendente' }));
  await assertFails(updateDoc(e, { status: 'confirmado', lancamentoId: 'e1' }));             // ainda pendente
  await semRegras((s) => updateDoc(doc(s, `usuarios/${DONO}/entradas/e1`), { status: 'interpretado', interpretacao: lanc }));
  // confirmar sem criar o lançamento junto: recusa
  await assertFails(updateDoc(e, { status: 'confirmado', lancamentoId: 'e1' }));
  // confirmar com o lançamento de mesmo id no mesmo lote: aceita
  const b = writeBatch(d);
  b.set(doc(d, `usuarios/${DONO}/lancamentos/e1`), { ...lanc, entradaId: 'e1' });
  b.update(e, { status: 'confirmado', lancamentoId: 'e1' });
  await assertSucceeds(b.commit());
  await assertFails(updateDoc(e, { status: 'pendente' }));                                   // não reprocessa
  await assertFails(updateDoc(e, { status: 'descartado' }));
});

test('entrada com erro pode voltar para a fila', async () => {
  await semRegras((s) => setDoc(doc(s, `usuarios/${DONO}/entradas/e3`), { canal: 'app', tipo: 'audio', status: 'erro' }));
  await assertSucceeds(updateDoc(doc(db(DONO), `usuarios/${DONO}/entradas/e3`), { status: 'pendente' }));
});

test('anexo no lugar do Storage: tipo e tamanho', async () => {
  const d = db(DONO);
  await assertSucceeds(setDoc(doc(d, `usuarios/${DONO}/anexos/e1`), { mime: 'image/jpeg', dados: 'QUJD' }));
  await assertSucceeds(setDoc(doc(d, `usuarios/${DONO}/anexos/e2`), { mime: 'application/pdf', dados: 'QUJD' }));
  await assertFails(setDoc(doc(d, `usuarios/${DONO}/anexos/e3`), { mime: 'text/html', dados: 'QUJD' }));
  await assertFails(setDoc(doc(d, `usuarios/${DONO}/anexos/e4`), { mime: 'image/jpeg', dados: 'A'.repeat(950001) }));
});

test('empréstimo e conta fixa', async () => {
  const d = db(DONO);
  await assertSucceeds(setDoc(doc(d, `usuarios/${DONO}/emprestimos/j`), { pessoa: 'João', valor: 100000, data: '2026-08-01',
    juros: { tipo: 'composto', taxa: 2, periodo: 'mes' }, status: 'aberto', pagamentos: [{ data: '2026-10-01', valor: 10000 }] }));
  await assertFails(setDoc(doc(d, `usuarios/${DONO}/emprestimos/x`), { pessoa: 'X', valor: 100, data: '2026-08-01',
    juros: { tipo: 'agiota', taxa: 2 }, status: 'aberto' }));
  await assertSucceeds(setDoc(doc(d, `usuarios/${DONO}/emprestimos/p`), { pessoa: 'Ana', valor: 300000, data: '2026-12-08',
    juros: { tipo: 'simples', taxa: 5, periodo: 'mes' }, status: 'aberto', pagamentos: [],
    parcelas: { quantidade: 6, valor: 65000, inicio: '2027-01-08', frequencia: 'semana' } }));
  await assertFails(setDoc(doc(d, `usuarios/${DONO}/emprestimos/q`), { pessoa: 'Bia', valor: 300000, data: '2026-12-08',
    juros: { tipo: 'nenhum' }, status: 'aberto', parcelas: { quantidade: 0, valor: 65000, inicio: '2027-01-08' } }));
  await assertFails(setDoc(doc(d, `usuarios/${DONO}/emprestimos/r`), { pessoa: 'Cid', valor: 300000, data: '2026-12-08',
    juros: { tipo: 'nenhum' }, status: 'aberto', parcelas: { quantidade: 6, valor: 65000, inicio: '2027-01-08', frequencia: 'diaria' } }));
  await assertSucceeds(setDoc(doc(d, `usuarios/${DONO}/contasFixas/luz`), { nome: 'Luz', valor: 18640, diaVencimento: 9,
    inicio: '2026-01', pagos: { '2026-11': { valor: 17900 } } }));
  await assertFails(setDoc(doc(d, `usuarios/${DONO}/contasFixas/y`), { nome: 'Y', valor: 100, diaVencimento: 32, inicio: '2026-01' }));
});

test('integração pode ser apagada; código de vínculo usa a hora do servidor', async () => {
  const d = db(DONO);
  await assertSucceeds(setDoc(doc(d, `usuarios/${DONO}/integracoes/ofx`), { ativa: true }));
  await assertSucceeds(deleteDoc(doc(d, `usuarios/${DONO}/integracoes/ofx`)));
  await assertSucceeds(setDoc(doc(d, 'codigos/482913'), { uid: DONO, canal: 'telegram', criadoEm: serverTimestamp() }));
  await assertFails(setDoc(doc(d, 'codigos/111111'), { uid: DONO, canal: 'telegram', criadoEm: Timestamp.fromMillis(Date.now() + 3600e3) }));
  await assertFails(setDoc(doc(d, 'codigos/222222'), { uid: 'outro', canal: 'telegram', criadoEm: serverTimestamp() }));
  await assertFails(setDoc(doc(db('estranho'), 'codigos/333333'), { uid: 'estranho', canal: 'telegram', criadoEm: serverTimestamp() }));
});

test('agenda: tipos e repetição válidos; campos desconhecidos não', async () => {
  const d = db(DONO), ag = { titulo: 'IPVA', tipo: 'pagar', valor: 142000, data: '2027-01-10', repetir: 'nao', avisarDiasAntes: 3, feitos: {}, ativa: true };
  await assertSucceeds(setDoc(doc(d, `usuarios/${DONO}/agenda/a1`), ag));
  await assertSucceeds(setDoc(doc(d, `usuarios/${DONO}/agenda/a2`), { ...ag, tipo: 'lembrete', valor: 0, repetir: 'mensal' }));
  await assertFails(setDoc(doc(d, `usuarios/${DONO}/agenda/a3`), { ...ag, tipo: 'transferir' }));
  await assertFails(setDoc(doc(d, `usuarios/${DONO}/agenda/a4`), { ...ag, repetir: 'diario' }));
  await assertFails(setDoc(doc(d, `usuarios/${DONO}/agenda/a5`), { ...ag, avisarDiasAntes: 90 }));
  await assertFails(setDoc(doc(d, `usuarios/${DONO}/agenda/a6`), { ...ag, hack: 1 }));
  await assertFails(setDoc(doc(db('estranho'), `usuarios/${DONO}/agenda/a7`), ag));
});

test('resumos: o app só pede; resultado só o servidor grava', async () => {
  const d = db(DONO);
  await assertSucceeds(setDoc(doc(d, `usuarios/${DONO}/resumos/2026-11`), { mes: '2026-11', status: 'pedido', criadoEm: serverTimestamp() }));
  await assertFails(setDoc(doc(d, `usuarios/${DONO}/resumos/2026-10`), { mes: '2026-10', status: 'pronto' }));
  await assertFails(setDoc(doc(d, `usuarios/${DONO}/resumos/2026-09`), { mes: '2026-09', status: 'pedido', resultado: { nota: 10 } }));
  await assertFails(setDoc(doc(d, `usuarios/${DONO}/resumos/2026-08`), { mes: '2026-07', status: 'pedido' }));
  await assertSucceeds(getDoc(doc(d, `usuarios/${DONO}/resumos/2026-11`)));
});

test('novos campos de lançamento e data restringem formato e tipo', async () => {
  const d = db(DONO);
  await assertSucceeds(setDoc(doc(d, `usuarios/${DONO}/lancamentos/tr`), { ...lanc, tipo: 'transferencia', ambito: 'empresa', de: 'banco', para: 'reserva', subtipo: 'reserva' }));
  await assertFails(setDoc(doc(d, `usuarios/${DONO}/lancamentos/bad`), { ...lanc, ambito: 'público' }));
  await assertFails(setDoc(doc(d, `usuarios/${DONO}/lancamentos/bad2`), { ...lanc, tipo: 'transferência' }));
  await assertFails(setDoc(doc(d, `usuarios/${DONO}/lancamentos/bad3`), { ...lanc, data: '2026-13-01' }));
});

test('patrimônio valida campos, tipos, saldo e dono', async () => {
  const p = `usuarios/${DONO}/patrimonio`;
  await assertSucceeds(setDoc(doc(db(DONO), `${p}/banco`), { nome: 'Banco', tipo: 'banco', saldo: 25000, meta: 50000 }));
  await assertFails(setDoc(doc(db(DONO), `${p}/estranho`), { nome: 'Banco', tipo: 'banco', saldo: 25000, x: true }));
  await assertFails(setDoc(doc(db(DONO), `${p}/tipo`), { nome: 'Banco', tipo: 'crypto', saldo: 25000 }));
  await assertFails(setDoc(doc(db(DONO), `${p}/saldo`), { nome: 'Banco', tipo: 'banco', saldo: -1 }));
  await assertFails(setDoc(doc(db('outro'), `${p}/fora`), { nome: 'Banco', tipo: 'banco', saldo: 25000 }));
});

test('histórico patrimonial valida mês e tipos', async () => {
  const p = `usuarios/${DONO}/patrimonioHist`;
  const h = { mes: '2026-12', ativos: 10000, dividas: 2000, aReceber: 500, liquido: 8500, contas: { banco: 10000 } };
  await assertSucceeds(setDoc(doc(db(DONO), `${p}/2026-12`), h));
  await assertFails(setDoc(doc(db(DONO), `${p}/2026-13`), { ...h, mes: '2026-13' }));
  await assertFails(setDoc(doc(db(DONO), `${p}/2026-11`), { ...h, mes: '2026-11', surpresa: 1 }));
  await assertFails(setDoc(doc(db(DONO), `${p}/2026-10`), { ...h, mes: '2026-10', ativos: '100' }));
  await assertFails(setDoc(doc(db('outro'), `${p}/2026-12`), h));
});

test('cartões validam ciclos, limites e dono', async () => {
  const p = `usuarios/${DONO}/cartoes`;
  const c = { nome: 'Visa', fechamentoDia: 10, vencimentoDia: 20, limite: 100000, pagas: {}, ativo: true };
  await assertSucceeds(setDoc(doc(db(DONO), `${p}/visa`), c));
  await assertFails(setDoc(doc(db(DONO), `${p}/estranho`), { ...c, extra: true }));
  await assertFails(setDoc(doc(db(DONO), `${p}/tipo`), { ...c, fechamentoDia: '10' }));
  await assertFails(setDoc(doc(db(DONO), `${p}/dia`), { ...c, vencimentoDia: 32 }));
  await assertFails(setDoc(doc(db('outro'), `${p}/fora`), c));
});
