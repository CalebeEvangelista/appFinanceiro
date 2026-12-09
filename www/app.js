/* App Financeiro · telas, navegação e gravação (HTML + JS puro, ES2019, sem framework).
 *
 * Ordem de carga: config.js (window.FIREBASE_CONFIG, UID_DONO) · vendor/firebase.js (window.FB) ·
 * financas.js (window.Financas: cálculos e leitor de texto) · app.js (este).
 *
 * Dados: tudo em usuarios/{uid}/... (veja LEIA-ME.md e firebase/firestore.rules). Dinheiro em centavos.
 * Gravações: writeBatch sem esperar o servidor (o Firestore guarda na fila offline e sobe depois). Nada de transação.
 *
 * Modo demonstração: abra com #demo na URL (ex.: index.html#demo, #demo/contas, #demo/lancar, #demo/vazio).
 * Pula o Firebase e usa dados fictícios em memória; nunca grava nada na nuvem.
 *
 * Android: window.FinApp.voltar() fecha o modal/folha aberto ou volta uma tela (true); na tela inicial devolve false.
 */
(function () {
  'use strict';

  const F = window.Financas;
  const FB = window.FB;
  const DEMO = /^#demo/.test(location.hash) || /[?&]demo\b/.test(location.search);
  const DEMO_TELA = DEMO ? (location.hash.split('/')[1] || '') : '';
  const LIMITE = 700 * 1024;          // tamanho máximo do anexo (foto comprimida, PDF, áudio)
  const ATIVAS = ['pendente', 'processando', 'interpretado', 'erro'];

  // ---------- utilidades ----------
  const $ = (s, r) => (r || document).querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ico = (id, w, h, cls) => '<svg' + (w ? ' width="' + w + '" height="' + (h || w) + '"' : '') + (cls ? ' class="' + cls + '"' : '') + ' aria-hidden="true"><use href="#' + id + '"/></svg>';
  const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const DIAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  const FORMAS = [['pix', 'Pix'], ['cartao', 'Cartão'], ['debito', 'Débito'], ['dinheiro', 'Dinheiro'], ['boleto', 'Boleto']];
  const ICONES = { garfo: 'i-food', carro: 'i-car', casa: 'i-home', coracao: 'i-heart', estrela: 'i-star', sacola: 'i-bag', livro: 'i-book', 'seta-entrada': 'i-in', ponto: 'i-dot' };

  const hoje = () => F.hoje();
  const mesAtual = () => F.mesDe(F.hoje());
  const fmt = (c) => F.formatar(c || 0);
  const semRS = (c) => F.formatar(c || 0).replace(/^R\$\s?/, '');
  const grande = (c) => '<small>R$</small>' + semRS(c);
  const valorInput = (c) => (c ? semRS(c) : '');
  const plural = (n, s, p) => n + ' ' + (n === 1 ? s : (p || s + 's'));
  const mesNome = (m) => MESES[+m.slice(5, 7) - 1];
  const mesTitulo = (m) => { const n = mesNome(m); return n.charAt(0).toUpperCase() + n.slice(1) + ' ' + m.slice(0, 4); };
  const dataBR = (d) => d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4);
  const diaSem = (d) => DIAS[new Date(F.paraDia(d) * 86400000).getUTCDay()];
  const diaMes = (d) => d.slice(8, 10) + ' ' + mesNome(d.slice(0, 7)).slice(0, 3);
  function dataRel(d) { const h = hoje(); if (d === h) return 'hoje'; if (F.diasEntre(d, h) === 1) return 'ontem'; return d.slice(8, 10) + '/' + d.slice(5, 7); }
  function dataLonga(d) { const r = dataRel(d); return (r === 'hoje' ? 'Hoje · ' : r === 'ontem' ? 'Ontem · ' : '') + dataBR(d); }
  function dataConf(d) { const r = dataRel(d); return (r === 'hoje' ? 'Hoje' : r === 'ontem' ? 'Ontem' : diaSem(d)) + ' · ' + diaMes(d); }
  function cabDia(d) { const r = dataRel(d), b = diaSem(d) + ', ' + diaMes(d); return r === 'hoje' ? 'Hoje · ' + b : r === 'ontem' ? 'Ontem · ' + b : b; }
  function tsMs(v) { if (!v) return 0; if (typeof v.toMillis === 'function') return v.toMillis(); if (v instanceof Date) return v.getTime(); return typeof v === 'number' ? v : 0; }
  function hora(v) { const ms = tsMs(v); if (!ms) return 'agora'; const t = new Date(ms); return t.getHours() + ':' + String(t.getMinutes()).padStart(2, '0'); }
  function dataDe(v) { const ms = tsMs(v); return ms ? F.hoje(new Date(ms)) : hoje(); }
  const taxaTxt = (n) => String(Math.round((+n || 0) * 100) / 100).replace('.', ',');
  const rotForma = (f) => { const x = FORMAS.find((p) => p[0] === f); return x ? x[1] : ''; };
  const semAcento = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const somar = (l, f) => l.reduce((s, x) => s + (f(x) || 0), 0);
  const okData = (d) => F.dataValida(d);
  function origemTxt(o) {
    if (!o) return '';
    const p = String(o).split('_');
    if (p[0] === 'telegram') return 'Telegram';
    return { texto: 'texto', audio: 'áudio', foto: 'foto', conta: 'conta fixa' }[p[1]] || '';
  }
  function ordenar(l) { return l.slice().sort((a, b) => (a.data < b.data ? 1 : a.data > b.data ? -1 : tsMs(b.criadoEm) - tsMs(a.criadoEm))); }

  // ---------- estado ----------
  const S = {
    fase: 'carregando',          // carregando | login | semAcesso | app
    uid: null, email: '', perfil: {}, manter: true,
    lanc: [], contas: [], emps: [], cats: [], entradas: [], vinculo: null, agenda: [], resumos: [], patrimonio: [], patrimonioHist: [], cartoes: [],
    pend: {}, carregou: false,
    mes: mesAtual(), desde: F.somarMeses(mesAtual(), -1) + '-01',
    aba: 'inicio', pilha: [{ t: 'inicio' }], modais: [],
    hist: { busca: '', filtro: 'todos', cat: null },
    codigo: null, arrastou: false, salvoConfirmado: false, filtroAmbito: localStorage.getItem('fin-ambito') || 'tudo',
    carregouEmprestimos: false, carregouPatrimonio: false, carregouPatrimonioHist: false, fotoPatrimonioSolicitada: ''
  };

  // ---------- categorias ----------
  function cats() {
    const l = S.cats.length ? S.cats.filter((c) => !c.arquivada) : F.CATEGORIAS_PADRAO;
    const o = (c, i) => (c.ordem == null ? 100 + i : c.ordem);
    return l.map((c, i) => [c, o(c, i)]).sort((a, b) => a[1] - b[1]).map((x) => x[0]);
  }
  function cat(id) {
    return cats().find((c) => c.id === id) || S.cats.find((c) => c.id === id) || F.CATEGORIAS_PADRAO.find((c) => c.id === id)
      || { id: id || 'outros', nome: id || 'Outros', icone: 'ponto' };
  }
  function catsDoTipo(tipo) { return cats().filter((c) => (tipo === 'receita' ? (c.tipo === 'receita' || c.id === 'outros') : c.tipo !== 'receita')); }
  function lancFiltrados(lista) {
    const l = lista || S.lanc;
    return l.filter((x) => S.filtroAmbito === 'tudo' || (x.ambito || 'pessoal') === S.filtroAmbito);
  }
  function icoLanc(l) {
    const c = cat(l.categoria);
    if (l.tipo === 'receita' && (!c.icone || c.icone === 'ponto')) return 'i-brief';
    return ICONES[c.icone] || 'i-dot';
  }

  // =====================================================================
  // Camada de dados: Firebase de verdade ou memória (#demo)
  // =====================================================================
  let auth = null, db = null, desLanc = null;
  const des = [];
  const DEL = { __apagar: true };
  function demoTs(ms) { return { toMillis: () => ms, toDate: () => new Date(ms) }; }
  const TS = () => (DEMO ? demoTs(Date.now()) : FB.serverTimestamp());
  const APAGA = () => (DEMO ? DEL : FB.deleteField());
  function novoId() {
    if (DEMO) return 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    return FB.doc(FB.collection(db, 'usuarios', S.uid, 'lancamentos')).id;
  }
  // 'lancamentos/abc' = dentro de usuarios/{uid}; '' = o próprio usuarios/{uid}; '/codigos/123' = raiz.
  function ref(p) { return p.charAt(0) === '/' ? FB.doc(db, p.slice(1)) : FB.doc(db, 'usuarios/' + S.uid + (p ? '/' + p : '')); }

  /** ops: [{op:'set'|'update'|'delete', p, d, merge}] num writeBatch. Não espera o servidor: offline fica na fila. */
  async function gravar(ops, opc) {
    const calado = !!(opc && opc.silencioso);
    if (DEMO) { ops.forEach(demoAplicar); demoPublicar(); return true; }
    try {
      const b = FB.writeBatch(db);
      ops.forEach((o) => {
        const r = ref(o.p);
        if (o.op === 'set') { if (o.merge) b.set(r, o.d, { merge: true }); else b.set(r, o.d); }
        else if (o.op === 'update') b.update(r, o.d);
        else b.delete(r);
      });
      const commit = b.commit();
      let timer;
      const result = await Promise.race([commit.then(() => 'salvo'), new Promise((resolve) => { timer = setTimeout(() => resolve('fila'), 2500); })]);
      clearTimeout(timer);
      if (result === 'fila') {
        commit.catch((e) => avisarAcao('Não foi salvo: ' + erroTxt(e), 'Tentar de novo', () => gravar(ops)));
        if (!calado) avisar("Salvo no aparelho, envia quando tiver internet");
      } else {
        if (!calado) S.salvoConfirmado = true;
        setTimeout(() => { if (S.salvoConfirmado) { S.salvoConfirmado = false; avisar('Salvo'); } }, 0);
      }
      return true;
    } catch (e) {
      console.error(e); avisarAcao('Não foi salvo: ' + erroTxt(e), 'Tentar de novo', () => gravar(ops)); return false;
    }
  }

  function erroTxt(e) {
    const c = (e && e.code) || '';
    const m = {
      'auth/invalid-credential': 'E-mail ou senha incorretos.', 'auth/wrong-password': 'E-mail ou senha incorretos.',
      'auth/user-not-found': 'E-mail ou senha incorretos.', 'auth/invalid-login-credentials': 'E-mail ou senha incorretos.',
      'auth/invalid-email': 'E-mail inválido.', 'auth/missing-email': 'Digite o e-mail.',
      'auth/too-many-requests': 'Muitas tentativas. Espere um pouco e tente de novo.',
      'auth/network-request-failed': 'Sem internet. O primeiro acesso precisa de conexão.',
      'auth/user-disabled': 'Esta conta foi desativada.',
      'permission-denied': 'sem permissão (regras do Firestore).', 'unavailable': 'servidor indisponível.'
    };
    return m[c] || (e && e.message) || String(e);
  }

  function iniciarFirebase() {
    if (!FB || !window.FIREBASE_CONFIG) { S.fase = 'login'; render(); erroLogin('O Firebase não carregou. Reabra o app.'); return; }
    const app = FB.initializeApp(window.FIREBASE_CONFIG);
    auth = FB.getAuth(app);
    try {
      db = FB.initializeFirestore(app, { localCache: FB.persistentLocalCache({ tabManager: FB.persistentSingleTabManager() }) });
    } catch (e) {
      console.warn('Cache offline indisponível; usando memória.', e);
      db = FB.initializeFirestore(app, { localCache: FB.memoryLocalCache() });
    }
    FB.onAuthStateChanged(auth, (u) => {
      pararOuvir();
      fecharTodos();
      if (!u) { S.uid = null; S.fase = 'login'; render(); return; }
      S.email = u.email || '';
      if (window.UID_DONO && u.uid !== window.UID_DONO) { S.fase = 'semAcesso'; render(); return; }
      S.uid = u.uid; S.fase = 'app';
      Object.assign(S, { perfil: {}, lanc: [], contas: [], emps: [], cats: [], entradas: [], vinculo: null, agenda: [], resumos: [], pend: {}, carregou: false,
        aba: 'inicio', pilha: [{ t: 'inicio' }], mes: mesAtual(), desde: F.somarMeses(mesAtual(), -1) + '-01', criouPerfil: false,
        patrimonio: [], patrimonioHist: [], cartoes: [], filtroAmbito: localStorage.getItem('fin-ambito') || 'tudo',
        carregouEmprestimos: false, carregouPatrimonio: false, carregouPatrimonioHist: false, fotoPatrimonioSolicitada: '' });
      ouvir(u);
      render();
    });
  }

  function pararOuvir() { while (des.length) { try { des.pop()(); } catch (e) { /* já parado */ } } if (desLanc) { desLanc(); desLanc = null; } }
  function erroOuvir(e) {
    console.warn('leitura recusada', e);
    if (e && e.code === 'permission-denied') { pararOuvir(); S.fase = 'semAcesso'; render(); }
  }
  const OPT = { includeMetadataChanges: true };
  const col = (n) => FB.collection(db, 'usuarios', S.uid, n);
  const docs = (snap) => snap.docs.map((d) => Object.assign({ id: d.id, _pend: d.metadata.hasPendingWrites }, d.data({ serverTimestamps: 'estimate' })));
  const contaPend = (k, snap) => { S.pend[k] = snap.docs.filter((d) => d.metadata.hasPendingWrites).length; };

  function ouvir(u) {
    des.push(FB.onSnapshot(ref(''), OPT, (snap) => {
      S.perfil = snap.exists() ? snap.data({ serverTimestamps: 'estimate' }) : {};
      S.pend.perfil = snap.metadata.hasPendingWrites ? 1 : 0;
      if (!snap.exists() && !snap.metadata.fromCache && !S.criouPerfil) {
        S.criouPerfil = true;   // 1º login: cria o perfil
        gravar([{ op: 'set', p: '', d: { nome: u.displayName || (u.email || '').split('@')[0], email: u.email || '', moeda: 'BRL', orcamentoMensal: 0, versaoEsquema: 1, criadoEm: TS() } }]);
      }
      mudou();
    }, erroOuvir));
    ouvirLanc();
    des.push(FB.onSnapshot(col('contasFixas'), OPT, (s) => { S.contas = docs(s); contaPend('contas', s); mudou(); }, erroOuvir));
    des.push(FB.onSnapshot(col('emprestimos'), OPT, (s) => { S.emps = docs(s); S.carregouEmprestimos = true; contaPend('emps', s); tentarFotoPatrimonio(); mudou(); }, erroOuvir));
    des.push(FB.onSnapshot(col('categorias'), OPT, (s) => { S.cats = docs(s); contaPend('cats', s); mudou(); }, erroOuvir));
    des.push(FB.onSnapshot(col('agenda'), OPT, (s) => { S.agenda = docs(s); contaPend('agenda', s); mudou(); }, erroOuvir));
    ['patrimonio', 'patrimonioHist', 'cartoes'].forEach((nome) => des.push(FB.onSnapshot(col(nome), OPT, (s) => {
      S[nome] = docs(s);
      // cartão: faturas fechadas antes do cadastro não viram cobrança atrasada
      if (nome === 'cartoes') S.cartoes.forEach((c) => { if (!c.desde) { const t = c.criadoEm && c.criadoEm.toDate ? c.criadoEm.toDate() : new Date(); c.desde = t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0'); } });
      mudou();
      if (nome === 'patrimonio') S.carregouPatrimonio = true;
      if (nome === 'patrimonioHist') S.carregouPatrimonioHist = true;
      tentarFotoPatrimonio();
    }, erroOuvir)));
    des.push(FB.onSnapshot(col('resumos'), OPT, (s) => { S.resumos = docs(s); mudou(); }, erroOuvir));
    des.push(FB.onSnapshot(FB.query(col('entradas'), FB.where('status', 'in', ATIVAS)), OPT, (s) => { S.entradas = docs(s); contaPend('entradas', s); mudou(); }, erroOuvir));
    des.push(FB.onSnapshot(ref('vinculos/telegram'), (s) => { S.vinculo = s.exists() ? s.data() : null; mudou(); }, erroOuvir));
  }
  function ouvirLanc() {
    if (DEMO) { demoPublicar(); return; }
    if (desLanc) desLanc();
    desLanc = FB.onSnapshot(FB.query(col('lancamentos'), FB.where('data', '>=', S.desde)), OPT,
      (s) => { S.lanc = docs(s); contaPend('lanc', s); S.carregou = true; mudou(); }, erroOuvir);
  }
  function garantirDesde(mes) { const d = F.somarMeses(mes, -1) + '-01'; if (d < S.desde) { S.desde = d; ouvirLanc(); } }
  const naFila = () => Object.keys(S.pend).reduce((s, k) => s + (S.pend[k] || 0), 0);

  // ---------- memória do modo demonstração ----------
  const D = { perfil: {}, lancamentos: {}, contasFixas: {}, emprestimos: {}, categorias: {}, entradas: {}, anexos: {}, vinculos: {}, codigos: {}, agenda: {} };
  function demoAplicar(o) {
    let colN = 'perfil', id = 'u';
    if (o.p) { const s = o.p.replace(/^\//, '').split('/'); colN = s[0]; id = s[1]; }
    const b = D[colN] || (D[colN] = {});
    if (o.op === 'delete') { delete b[id]; return; }
    if (o.op === 'set' && !o.merge) { b[id] = Object.assign({}, o.d); return; }
    if (o.op === 'update' && !b[id]) { console.warn('demo: update em documento inexistente', o.p); return; }
    const alvo = b[id] || (b[id] = {});
    Object.keys(o.d).forEach((k) => {
      const partes = k.split('.'); let x = alvo;
      for (let i = 0; i < partes.length - 1; i++) { if (!x[partes[i]] || typeof x[partes[i]] !== 'object') x[partes[i]] = {}; x = x[partes[i]]; }
      const ult = partes[partes.length - 1];
      if (o.d[k] === DEL) delete x[ult]; else x[ult] = o.d[k];
    });
  }
  const listaD = (o) => Object.keys(o).map((id) => Object.assign({ id: id }, o[id]));
  function demoPublicar() {
    S.perfil = D.perfil.u || {};
    S.lanc = listaD(D.lancamentos).filter((l) => l.data >= S.desde);
    S.contas = listaD(D.contasFixas); S.emps = listaD(D.emprestimos); S.cats = listaD(D.categorias); S.agenda = listaD(D.agenda);
    S.entradas = listaD(D.entradas).filter((e) => ATIVAS.indexOf(e.status) >= 0);
    S.vinculo = D.vinculos.telegram || null;
    S.carregou = true;
    mudou();
  }
  function simularIA(id) {   // só no #demo: finge o servidor lendo a entrada
    setTimeout(() => { const e = D.entradas[id]; if (e && e.status === 'pendente') { e.status = 'processando'; demoPublicar(); } }, 1200);
    setTimeout(() => {
      const e = D.entradas[id]; if (!e || e.status !== 'processando') return;
      delete D.anexos[id];
      if (e.tipo === 'audio') Object.assign(e, { status: 'interpretado', transcricao: 'gastei 42 reais no almoço', interpretacao: { tipo: 'despesa', valor: 4200, descricao: 'Almoço', categoria: 'alimentacao', data: hoje(), forma: 'cartao' } });
      else Object.assign(e, { status: 'interpretado', interpretacao: { tipo: 'despesa', valor: 21837, descricao: 'Mercado Extra', categoria: 'alimentacao', data: hoje(), forma: 'cartao' } });
      demoPublicar();
    }, 4000);
  }
  function demoSemear(vazio) {
    const h = hoje(), ma = F.mesDe(h), mp = F.somarMeses(ma, -1);
    const ini = ma + '-01';
    const dia = (n) => { const d = F.deDia(F.paraDia(h) - n); return d < ini ? ini : d; };
    const md = (m, d) => m + '-' + String(Math.min(d, F.diasNoMes(m))).padStart(2, '0');
    const ts = (d, hh) => demoTs(new Date(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10), hh || 12).getTime());
    D.perfil.u = { nome: 'Calebe', email: 'calebe@exemplo.com', moeda: 'BRL', orcamentoMensal: 500000, versaoEsquema: 1 };
    S.email = 'calebe@exemplo.com';
    if (vazio) return;
    const L = [
      ['l1', 'despesa', 'Almoço', 4200, 'alimentacao', dia(0), 'cartao', 'app_audio', 13],
      ['l2', 'despesa', 'Mercado Extra', 21837, 'alimentacao', dia(1), 'cartao', 'app_foto', 19],
      ['l3', 'despesa', 'Uber', 2390, 'transporte', dia(1), 'pix', 'telegram_texto', 18],
      ['l4', 'despesa', 'Aluguel', 180000, 'casa', dia(1), 'boleto', 'app_conta', 9],
      ['l5', 'despesa', 'Farmácia', 3780, 'saude', dia(2), 'pix', 'app_texto', 17],
      ['l6', 'receita', 'Freela design', 120000, 'renda', dia(2), 'pix', 'app_texto', 10],
      ['l7', 'despesa', 'Material de limpeza', 18640, 'casa', dia(3), 'cartao', 'app_texto', 11],
      ['l8', 'despesa', 'Padaria', 3123, 'alimentacao', dia(3), 'dinheiro', 'telegram_audio', 8],
      ['l9', 'despesa', 'iFood', 8900, 'alimentacao', dia(2), 'cartao', 'app_texto', 21],
      ['l10', 'despesa', 'Mercado', 36200, 'alimentacao', dia(5), 'debito', 'app_foto', 16],
      ['l11', 'despesa', 'Gasolina', 25000, 'transporte', dia(4), 'cartao', 'app_texto', 7],
      ['l12', 'despesa', 'Uber', 3210, 'transporte', dia(3), 'pix', 'telegram_texto', 22],
      ['l13', 'despesa', 'Estacionamento', 8000, 'transporte', dia(5), 'dinheiro', 'app_audio', 14],
      ['l14', 'despesa', 'Cinema', 15020, 'lazer', dia(4), 'cartao', 'app_texto', 20],
      ['l15', 'despesa', 'Presente', 6000, 'compras', dia(5), 'pix', 'app_texto', 15],
      ['l16', 'despesa', 'Internet', 11990, 'casa', dia(4), 'boleto', 'app_conta', 9],
      ['n1', 'despesa', 'Aluguel', 180000, 'casa', md(mp, 5), 'boleto', 'app_conta', 9],
      ['n2', 'despesa', 'Mercado do mês', 120000, 'alimentacao', md(mp, 8), 'cartao', 'app_foto', 10],
      ['n3', 'despesa', 'Internet', 11990, 'casa', md(mp, 2), 'boleto', 'app_conta', 9],
      ['n4', 'despesa', 'Luz', 19050, 'casa', md(mp, 9), 'pix', 'app_conta', 9],
      ['n5', 'despesa', 'Gasolina', 30000, 'transporte', md(mp, 12), 'cartao', 'app_texto', 9],
      ['n6', 'despesa', 'Show', 30000, 'lazer', md(mp, 20), 'cartao', 'app_texto', 9]
    ];
    L.forEach((x) => {
      D.lancamentos[x[0]] = { tipo: x[1], descricao: x[2], valor: x[3], categoria: x[4], data: x[5], forma: x[6], origem: x[7], criadoEm: ts(x[5], x[8]), atualizadoEm: ts(x[5], x[8]) };
    });
    D.lancamentos.l4.contaFixaId = 'c6'; D.lancamentos.l16.contaFixaId = 'c5';
    const ini6 = F.somarMeses(ma, -6);
    const C = [
      ['c1', 'Streaming', 5590, 1, 'lazer', false], ['c2', 'Luz', 18640, 9, 'casa', true], ['c3', 'Academia', 12990, 10, 'saude', false],
      ['c4', 'Celular', 5999, 15, 'casa', false], ['c5', 'Internet', 11990, 2, 'casa', false], ['c6', 'Aluguel', 180000, 5, 'casa', false]
    ];
    C.forEach((x) => { D.contasFixas[x[0]] = { nome: x[1], valor: x[2], diaVencimento: x[3], categoria: x[4], valorVariavel: x[5], ativa: true, inicio: ini6, lembrarDiasAntes: 3, pagos: {} }; });
    D.contasFixas.c5.pagos[ma] = { valor: 11990, pagoEm: ts(dia(4)), lancamentoId: 'l16' };
    D.contasFixas.c6.pagos[ma] = { valor: 180000, pagoEm: ts(dia(1)), lancamentoId: 'l4' };
    const m = (n) => F.somarMeses(ma, n);
    D.emprestimos.e1 = { pessoa: 'João', valor: 100000, data: md(m(-4), 1), juros: { tipo: 'composto', taxa: 2, periodo: 'mes' }, status: 'aberto',
      pagamentos: [{ data: md(m(-2), 1), valor: 10000, forma: 'dinheiro' }, { data: md(m(-1), 1), valor: 10000, forma: 'pix' }] };
    D.emprestimos.e2 = { pessoa: 'Maria', valor: 80000, data: md(m(-3), 15), juros: { tipo: 'nenhum', taxa: 0, periodo: 'mes' }, status: 'aberto',
      pagamentos: [{ data: md(m(-2), 15), valor: 15000, forma: 'pix' }, { data: md(m(-1), 15), valor: 15000, forma: 'pix' }] };
    D.emprestimos.e3 = { pessoa: 'Pedro', valor: 50000, data: md(m(-6), 1), juros: { tipo: 'simples', taxa: 1.5, periodo: 'mes' }, status: 'aberto', pagamentos: [] };
    D.agenda.a1 = { titulo: 'Salário', tipo: 'receber', valor: 650000, data: md(m(-1), 5), repetir: 'mensal', avisarDiasAntes: 1, feitos: {}, ativa: true };
    D.agenda.a2 = { titulo: 'IPVA', tipo: 'pagar', valor: 142000, data: F.deDia(F.paraDia(h) + 2), repetir: 'nao', avisarDiasAntes: 3, feitos: {}, ativa: true };
    const agora = Date.now();
    D.entradas.en1 = { canal: 'app', tipo: 'foto', anexo: { mime: 'image/jpeg', bytes: 412000 }, status: 'processando', criadoEm: demoTs(agora - 60000) };
    D.entradas.en2 = { canal: 'app', tipo: 'audio', anexo: { mime: 'audio/webm', bytes: 38000 }, status: 'erro', erro: 'Não entendi o áudio. Muito ruído; tente falar de novo ou escrever.', criadoEm: demoTs(agora - 9 * 60000) };
    D.entradas.en3 = { canal: 'telegram', tipo: 'audio', status: 'interpretado', transcricao: 'paguei 12 e 50 na padaria', criadoEm: demoTs(agora - 30 * 60000),
      interpretacao: { tipo: 'despesa', valor: 1250, descricao: 'Padaria', categoria: 'alimentacao', data: h, forma: 'dinheiro' } };
  }

  // =====================================================================
  // Navegação, modais e folhas
  // =====================================================================
  const atual = () => S.pilha[S.pilha.length - 1];
  function ir(t, extra) { S.pilha.push(Object.assign({ t: t }, extra || {})); render(); }
  function irAba(a) { fecharTodos(); S.aba = a; S.pilha = [{ t: a }]; if (a === 'inicio') S.mes = mesAtual(); render(); }
  function voltar() {
    if (S.modais.length) { fechar(); return true; }
    if (S.fase !== 'app') return false;
    if (S.pilha.length > 1) { S.pilha.pop(); render(); return true; }
    if (S.aba !== 'inicio') { irAba('inicio'); return true; }
    return false;
  }
  window.FinApp = { voltar: voltar, demo: DEMO };

  const topo = () => S.modais[S.modais.length - 1];
  const modalDe = (el) => { const c = el && el.closest && el.closest('.modal,.veu'); return c ? S.modais.find((m) => m.el === c) : null; };
  /** m: {folha, html(m), st, acoes, vivo, redesenha:[campos], aoDigitar, aoDesenhar, aoFechar} */
  function abrir(m) {
    const el = document.createElement('div');
    el.className = m.folha ? 'veu' : 'modal';
    m.el = el; S.modais.push(m);
    $('#camada').appendChild(el);
    desenhar(m);
    return m;
  }
  function desenhar(m) {
    trocar(m.el, m.folha ? '<div class="folha" role="dialog" aria-modal="true"><div class="pega"></div>' + m.html(m) + '</div>'
      : '<div class="tela' + (m.comTab ? ' com-tab' : '') + '" role="dialog" aria-modal="true">' + m.html(m) + '</div>');
    if (m.aoDesenhar) m.aoDesenhar(m);
  }
  function fechar(m) {
    m = m || topo(); if (!m) return;
    const i = S.modais.indexOf(m); if (i < 0) return;
    S.modais.splice(i, 1); m.el.remove();
    if (m.aoFechar) m.aoFechar(m);
  }
  function fecharTodos() { while (S.modais.length) fechar(); }

  /** Troca o HTML sem perder o campo em que a pessoa está digitando. */
  function trocar(el, html) {
    const ae = document.activeElement; let id = null, a = null, b = null;
    if (ae && ae.id && el.contains(ae)) { id = ae.id; try { a = ae.selectionStart; b = ae.selectionEnd; } catch (e) { a = null; } }
    el.innerHTML = html;
    if (id) {
      const n = document.getElementById(id);
      if (n) { n.focus({ preventScroll: true }); try { if (a != null) n.setSelectionRange(a, b); } catch (e) { /* campo sem seleção */ } }
    }
  }

  let tAviso = null;
  function avisar(txt, ms) {
    if (S.salvoConfirmado && txt !== 'Salvo') { txt = 'Salvo · ' + txt; S.salvoConfirmado = false; }
    const el = $('#aviso'); el.textContent = txt; el.hidden = false;
    clearTimeout(tAviso); tAviso = setTimeout(() => { el.hidden = true; }, ms || 2800);
  }
  function avisarAcao(txt, rotulo, acao) {
    const el = $('#aviso'); el.textContent = txt; el.hidden = false;
    const botao = document.createElement('button'); botao.type = 'button'; botao.className = 'lk'; botao.textContent = rotulo;
    botao.onclick = () => { el.hidden = true; acao(); }; el.appendChild(botao);
    clearTimeout(tAviso); tAviso = setTimeout(() => { el.hidden = true; }, 7000);
  }

  function perguntar(titulo, texto, botao, perigo) {
    return new Promise((res) => {
      let ok = false;
      abrir({ folha: true,
        html: () => '<div class="row"><h2>' + esc(titulo) + '</h2><button class="seta" data-a="fechar" aria-label="Fechar">' + ico('i-x', 18) + '</button></div>' +
          (texto ? '<div class="txt">' + texto + '</div>' : '') +
          '<button class="btn ' + (perigo ? 'perigo' : 'p') + '" data-a="sim">' + esc(botao) + '</button>',
        acoes: { sim: (el, m) => { ok = true; fechar(m); } },
        aoFechar: () => res(ok) });
    });
  }

  /** Folha com um valor em reais. Devolve centavos (ou null se cancelar). */
  function pedirValor(titulo, sub, inicial, aceitaZero) {
    return new Promise((res) => {
      let r = null;
      abrir({ folha: true, st: { v: valorInput(inicial) },
        html: (m) => '<div class="row"><div><h2>' + esc(titulo) + '</h2>' + (sub ? '<div class="m" style="font-size:13px;margin-top:2px">' + esc(sub) + '</div>' : '') + '</div>' +
          '<button class="seta" data-a="fechar" aria-label="Fechar">' + ico('i-x', 18) + '</button></div>' +
          '<label class="fld on"><div class="k"><div class="lab">Valor</div><div class="pre" style="margin-top:6px"><small>R$</small><input id="pv-v" class="in grande" data-st="v" inputmode="decimal" autocomplete="off" placeholder="0,00" value="' + esc(m.st.v) + '"></div></div></label>' +
          '<button class="btn p" data-a="ok">' + ico('i-check', 20) + 'Salvar</button>',
        aoDesenhar: (m) => { if (!m.focou) { m.focou = true; setTimeout(() => { const i = $('#pv-v'); if (i) { i.focus(); i.select(); } }, 60); } },
        acoes: { ok: (el, m) => {
          const v = String(m.st.v).trim() === '' ? (aceitaZero ? 0 : null) : F.lerValor(m.st.v);
          if (v == null || v < 0 || (!aceitaZero && v === 0)) { avisar('Digite um valor válido'); return; }
          r = v; fechar(m);
        } },
        aoFechar: () => res(r) });
    });
  }

  function salvarArquivo(texto, nome, mime) {
    if (window.AndroidPonte && window.AndroidPonte.salvar) { window.AndroidPonte.salvar(texto, nome, mime); return; }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([texto], { type: mime }));
    a.download = nome; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
  }

  // =====================================================================
  // Render
  // =====================================================================
  let agendado = false, ultimaChave = '';
  function mudou() {
    if (agendado) return; agendado = true;
    requestAnimationFrame(() => {
      agendado = false;
      if (S.vinculo && S.codigo) S.codigo = null;
      render();
      S.modais.forEach((m) => { if (m.vivo && !(document.activeElement && m.el.contains(document.activeElement))) desenhar(m); });
      agendarNotif();
    });
  }

  function render() {
    const tela = $('#tela'), tab = $('#tab');
    rede();
    if (S.fase !== 'app') {
      tab.hidden = true; tela.className = 'tela sem-tab'; document.body.classList.remove('pc'); if ($('#lado')) $('#lado').hidden = true;
      if (S.fase === 'login') { if (!$('#f-login')) { trocar(tela, telaLogin()); ultimaChave = 'login'; } return; }
      trocar(tela, S.fase === 'semAcesso' ? telaSemAcesso() : '<div class="splash"><div class="logo"><span class="big y" style="font-size:32px">R$</span></div></div>');
      ultimaChave = S.fase; return;
    }
    const at = atual(), pc = prepararPC(), fn = (pc && at.t === 'inicio') ? telaPainel : (TELAS[at.t] || telaInicio);
    tela.className = 'tela' + (pc ? ' tela-pc' : '');
    trocar(tela, fn(at));
    const chave = at.t + '|' + (at.id || '') + '|' + S.pilha.length;
    if (chave !== ultimaChave) { tela.scrollTop = 0; ultimaChave = chave; }
    tab.hidden = pc;
    if (!pc) tab.innerHTML = tabHTML();
  }

  function tabHTML() {
    const it = (k, i, n) => '<button data-a="aba" data-v="' + k + '" class="' + (S.aba === k ? 'on' : '') + '">' + ico(i) + n + '</button>';
    return it('inicio', 'i-home', 'Início') + it('contas', 'i-cal', 'Contas') +
      '<button class="mais-w" data-a="lancar" aria-label="Novo lançamento"><span class="mais">' + ico('i-plus') + '</span></button>' +
      it('emprestimos', 'i-hand', 'Empréstimos') + it('ajustes', 'i-gear', 'Ajustes');
  }

  function rede() {
    const el = $('#rede'), n = naFila();
    if (navigator.onLine) { el.hidden = true; return; }
    el.innerHTML = ico('i-cloudx', 14) + 'sem internet' + (n ? ' · ' + n + ' na fila' : '');
    el.hidden = false;
  }

  const topoVolta = (titulo, dir) => '<div class="top"><button class="seta" data-a="voltar" aria-label="Voltar">' + ico('i-back', 18) + '</button><h1 class="c">' + esc(titulo) + '</h1>' + (dir || '<span class="seta v"></span>') + '</div>';
  const spinner = '<svg class="gira" viewBox="0 0 28 28" aria-label="carregando"><circle cx="14" cy="14" r="11" fill="none" stroke="#25446e" stroke-width="3"/><path d="M14 3a11 11 0 0 1 11 11" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round"/></svg>';

  // ---------- Login ----------
  function telaLogin() {
    return '<div class="bem"><div class="logo"><span class="big y" style="font-size:32px;letter-spacing:-.04em">R$</span></div>' +
      '<div style="text-align:center"><div style="font-size:24px;font-weight:700">Bem-vindo de volta</div><div class="m" style="font-size:14px;margin-top:4px">Entre para ver suas finanças</div></div></div>' +
      '<form id="f-login" style="display:flex;flex-direction:column;gap:14px" novalidate>' +
      '<label class="fld">' + ico('i-mail', 20, 20, 'm') + '<div class="k"><div class="lab">E-mail</div><input class="in" id="l-email" type="email" autocomplete="username" inputmode="email" autocapitalize="off" spellcheck="false" placeholder="seu@email.com"></div></label>' +
      '<label class="fld">' + ico('i-lock', 20, 20, 'm') + '<div class="k"><div class="lab">Senha</div><input class="in" id="l-senha" type="password" autocomplete="current-password" placeholder="••••••••"></div>' +
      '<button type="button" data-a="olho" aria-label="Mostrar senha">' + ico('i-eye', 22, 22, 'm') + '</button></label>' +
      '<button type="button" data-a="manter" style="display:flex;align-items:center;gap:12px;padding:4px 2px"><span class="ck ' + (S.manter ? 'on' : '') + '" id="l-manter">' + (S.manter ? ico('i-check', 14) : '') + '</span><span style="font-size:15px">Manter conectado</span></button>' +
      '<div class="erro-txt" id="l-erro"></div>' +
      '<button class="btn p" type="submit" id="l-entrar">Entrar</button>' +
      '<div style="text-align:center;margin-top:6px"><button type="button" class="lk" style="font-size:15px" data-a="esqueci">Esqueci a senha</button></div>' +
      '</form><div class="nota-pe">' + ico('i-lock', 15) + 'App de uso pessoal · acesso só do dono</div>';
  }
  function erroLogin(t) { const e = $('#l-erro'); if (e) e.textContent = t || ''; }
  async function entrar() {
    const email = $('#l-email').value.trim(), senha = $('#l-senha').value, b = $('#l-entrar');
    if (!email || !senha) { erroLogin('Preencha e-mail e senha.'); return; }
    erroLogin(''); b.disabled = true; b.textContent = 'Entrando...';
    try {
      await FB.setPersistence(auth, S.manter ? FB.browserLocalPersistence : FB.browserSessionPersistence);
      await FB.signInWithEmailAndPassword(auth, email, senha);
    } catch (e) {
      erroLogin(erroTxt(e)); b.disabled = false; b.textContent = 'Entrar';
    }
  }
  function telaSemAcesso() {
    return '<div class="bem"><div class="logo">' + ico('i-lock', 36, 36, 'y') + '</div>' +
      '<div style="text-align:center"><div style="font-size:24px;font-weight:700">Conta sem acesso</div>' +
      '<div class="m" style="font-size:14px;margin-top:8px;line-height:1.45">' + esc(S.email || 'Esta conta') + ' não tem permissão para usar este app.<br>É um app de uso pessoal.</div></div></div>' +
      '<button class="btn s" data-a="sairJa">' + ico('i-out', 20) + 'Sair</button>';
  }

  // ---------- Início ----------
  function quando(x) {
    if (x.dias < 0) return 'vencida há ' + plural(-x.dias, 'dia');
    if (x.dias === 0) return 'vence hoje';
    if (x.dias === 1) return 'vence amanhã';
    return 'vence em ' + x.dias + ' dias';
  }
  function linhaLanc(l, comData) {
    const c = cat(l.categoria);
    const sub = esc(c.nome) + ' · ' + esc(comData ? dataRel(l.data) : (origemTxt(l.origem) || rotForma(l.forma) || dataRel(l.data)));
    const lado = comData ? '<span>' + esc(origemTxt(l.origem)) + (l._pend ? ' · na fila' : '') + '</span>' : '';
    const trans = l.tipo === 'transferencia';
    return '<div class="li' + (comData ? '' : ' fr') + '" ' + (comData ? 'style="padding:6px 0" ' : '') + 'data-a="editarLanc" data-id="' + esc(l.id) + '">' +
      '<div class="ic">' + (trans ? '↔' : ico(icoLanc(l))) + '</div><div class="tx"><b>' + esc(l.descricao || '(sem descrição)') + '</b><span>' + sub + '</span></div>' +
      '<div class="v"' + (trans ? ' style="color:var(--m)"' : '') + '>' + (l.tipo === 'receita' ? '+ ' : trans ? '↔ ' : '') + fmt(l.valor) + lado + '</div></div>';
  }
  function telaInicio() {
    const mes = S.mes, h = hoje(), ma = mesAtual(), orc = S.perfil.orcamentoMensal || 0;
    const r = F.resumoDoMes({ lancamentos: lancFiltrados(), contas: S.contas, emprestimos: S.emps, mes: mes, dataHoje: h, orcamento: orc });
    const ant = mesNome(F.somarMeses(mes, -1));
    let x = '<div class="top"><button class="seta" data-a="mes" data-v="-1" aria-label="Mês anterior">' + ico('i-back', 18) + '</button><h1>' + mesTitulo(mes) + '</h1>' +
      '<button class="seta" data-a="mes" data-v="1" aria-label="Próximo mês"' + (mes >= ma ? ' disabled' : '') + '>' + ico('i-next', 18) + '</button></div>';
    x += seletorAmbito();
    let comp = '';
    if (r.gastoAnterior) { const d = r.gasto - r.gastoAnterior; comp = d <= 0 ? '↓ ' + fmt(-d) + ' a menos que ' + ant : '↑ ' + fmt(d) + ' a mais que ' + ant; }
    else if (r.recebido) comp = fmt(r.recebido) + ' recebidos';
    x += '<div style="padding:0 2px"><div class="lab">Gasto em ' + mesNome(mes) + '</div><div class="big' + (r.gasto ? '' : ' m') + '" style="font-size:44px;margin:5px 0 5px">' + grande(r.gasto) + '</div>' +
      (comp ? '<div style="font-size:13px" class="m">' + comp + '</div>' : '') + '</div>';
    const pctGuardado = r.recebido ? Math.round((r.saldo / r.recebido) * 100) : 0;
    x += '<div class="card" style="padding:12px 16px"><div class="row"><b>Sobrou no mês</b><b>' + fmt(r.saldo) + '</b></div><div class="m">' + pctGuardado + '% guardado</div></div>';
    const previsao = F.previsaoMes({ lancamentos: lancFiltrados(), contas: S.contas, emprestimos: S.emps, agenda: S.agenda, cartoes: S.cartoes, dataHoje: h, mes });
    const projecao = F.projecaoMes({ lancamentos: lancFiltrados(), contas: S.contas, emprestimos: S.emps, agenda: S.agenda, cartoes: S.cartoes, dataHoje: h, mes });
    x += '<div class="card" style="padding:12px 16px"><div class="row"><b>Previsão do mês</b><b>' + fmt(previsao.saldo) + '</b></div><div class="m">inclui compromissos ainda por vencer</div></div>';
    x += '<button class="card" data-a="ir" data-v="patrimonio" style="padding:12px 16px;text-align:left"><div class="row"><b>Patrimônio</b><span>' + fmt(F.patrimonio({ contas: S.patrimonio, emprestimos: S.emps, dataHoje: h }).liquido) + '</span></div><div class="m">ver contas, metas e saldo líquido</div></button>';
    x += '<div class="card" style="padding:12px 16px"><div class="row"><b>Projeção do mês</b><b>≈ ' + fmt(projecao.projetado) + '</b></div><div class="m">gasto deve fechar entre ' + fmt(projecao.minimo).replace(/,\d\d$/, '') + ' e ' + fmt(projecao.maximo).replace(/,\d\d$/, '') + '</div></div>';
    // avisos: contas a vencer/vencidas, parcelas a receber, agenda
    const av = avisosHoje(), atras = av.filter((a) => a.nivel === 'atrasado').length;
    if (av.length && mes === ma) {
      x += '<button class="pend" data-a="ir" data-v="avisos"><span style="display:flex;' + (atras ? 'color:var(--y)' : '') + '">' + ico('i-bell', 18) + '</span>' +
        '<span style="flex:1"><b>' + plural(av.length, 'aviso') + '</b> <span class="m">· ' + (atras ? '<span class="y">' + plural(atras, 'atrasado') + '</span>' : esc(av[0].titulo) + ' ' + quandoAviso(av[0])) + '</span></span>' + ico('i-next', 16, 16, 'm') + '</button>';
    }
    // resumo do mês com IA (painel de lentes no servidor)
    const rs = S.resumos.find((z) => z.id === mes);
    if (r.gasto || rs) {
      const st = !rs ? 'onde economizar e quanto guardar' : rs.status === 'pronto' ? 'nota ' + ((rs.resultado && rs.resultado.parecer && rs.resultado.parecer.nota) || '?') + '/10 · ver parecer'
        : rs.status === 'erro' ? 'deu erro · tentar de novo' : 'analisando...';
      x += '<button class="pend" data-a="ir" data-v="resumo"><span style="display:flex;color:var(--y)">' + ico('i-star', 18) + '</span>' +
        '<span style="flex:1"><b>Resumo de ' + mesNome(mes) + ' com IA</b> <span class="m">· ' + st + '</span></span>' + ico('i-next', 16, 16, 'm') + '</button>';
    }
    // entradas esperando: revisar (interpretado/erro) ou sendo lidas
    const revisar =S.entradas.filter((e) => e.status === 'interpretado' || e.status === 'erro').length;
    if (S.entradas.length) {
      x += '<button class="pend" data-a="ir" data-v="pendentes">' + (revisar ? '<span class="bolinha"></span>' : spinner.replace('class="gira"', 'class="gira" style="width:16px;height:16px"')) +
        '<span style="flex:1">' + (revisar ? '<b>' + plural(revisar, 'pendente') + '</b> <span class="m">· revisar e confirmar</span>' : '<b>' + plural(S.entradas.length, 'entrada') + '</b> <span class="m">· a IA está lendo</span>') +
        '</span>' + ico('i-next', 16, 16, 'm') + '</button>';
    }
    const limiteCats = cats().filter((c) => c.orcamento > 0).map((c) => ({ cat: c,
      valor: somar(despesas(doMes).filter((l) => l.categoria === c.id), (l) => l.valor), uso: somar(despesas(doMes).filter((l) => l.categoria === c.id), (l) => l.valor) / c.orcamento }))
      .sort((a, b) => b.uso - a.uso).slice(0, 3);
    if (limiteCats.length) x += '<div class="card" style="padding:12px 16px"><b>Orçamentos por categoria</b>' + limiteCats.map((c) => '<div class="row" style="margin-top:8px"><span>' + esc(c.cat.nome) + '</span><span>' + fmt(c.valor) + ' / ' + fmt(c.cat.orcamento) + '</span></div><div class="bar"><i style="width:' + Math.min(100, Math.round(c.uso * 100)) + '%"></i></div>').join('') + '</div>';
    if (orc) {
      const p = Math.round((r.usoOrcamento || 0) * 100);
      x += '<div class="card" data-a="orcamento" role="button" style="padding:12px 16px"><div class="row" style="font-size:14px;margin-bottom:8px"><span>Orçamento <b>' + p + '%</b></span><span class="m" style="font-size:13px">de ' + fmt(orc) + '</span></div><div class="bar"><i style="width:' + Math.min(100, p) + '%"></i></div></div>';
    }
    const doMes = lancFiltrados().filter((l) => F.mesDe(l.data) === mes);
    const temContas = S.contas.length || S.emps.some((e) => e.status === 'aberto');
    if (!S.carregou) return x + '<div class="vazio">' + spinner + '</div>';
    if (!doMes.length) {
      if (temContas) x += gradeContas(r);
      x += '<div class="vazio"><div class="ilu">' + ico('i-receipt', 44) + '</div><div style="font-size:21px;font-weight:700">Nenhum gasto em ' + mesNome(mes) + '</div>' +
        '<div class="m" style="font-size:15px;line-height:1.45">Toque no <b style="color:var(--t)">+</b> ou mande <b style="color:var(--t)">“almoço 42”</b> para o bot no Telegram.</div>' +
        (S.vinculo ? '' : '<button class="pill" data-a="aba" data-v="ajustes">' + ico('i-tg', 17) + 'Ligar o bot</button>') + '</div>';
      if (mes === ma) x += '<svg width="60" height="70" viewBox="0 0 60 70" style="align-self:center;margin:-4px 0 -14px;flex:none" fill="none" stroke="#A9B4C6" stroke-width="2" stroke-linecap="round" stroke-dasharray="4 6"><path d="M30 4v56"/><path d="M22 52l8 10 8-10" stroke-dasharray="0"/></svg>';
      return x;
    }
    if (r.categorias.length) {
      const top = r.categorias.slice(0, 3), max = top[0].valor || 1;
      x += '<div class="card" style="padding:11px 16px;display:flex;flex-direction:column;gap:7px"><div class="row"><span class="tit">Por categoria</span><button class="lk" data-a="todasCats">ver todas</button></div>' +
        top.map((c) => '<div><div class="row" style="font-size:14px;margin-bottom:4px"><span>' + esc(cat(c.categoria).nome) + '</span><b>' + fmt(c.valor) + '</b></div><div class="bar" style="height:5px"><i style="width:' + Math.max(2, Math.round(c.valor / max * 100)) + '%"></i></div></div>').join('') + '</div>';
    }
    x += gradeContas(r);
    const ult = ordenar(doMes).slice(0, 3);
    x += '<div><div class="row" style="margin-bottom:2px"><span class="tit">Últimos lançamentos</span><button class="lk" data-a="ir" data-v="historico">Ver todos</button></div>' + ult.map((l) => linhaLanc(l, true)).join('') + '</div>';
    return x;
  }
  function gradeContas(r) {
    const prox = r.contas.proximas.slice(0, 2);
    let pc = prox.map((p, i) => {
      const c = p.conta, v = fmt(c.valor);
      if (p.status === 'vencida' && i === 0) {
        return '<div class="alerta" style="padding:6px 8px"><div class="row y" style="font-size:14px;font-weight:700"><span style="display:flex;align-items:center;gap:5px;min-width:0">' + ico('i-alert', 15) + '<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(c.nome) + '</span></span><span style="white-space:nowrap">' + v + '</span></div><div class="y" style="font-size:13px;font-weight:600">' + quando(p) + '</div></div>';
      }
      return '<div style="padding:6px 8px 0 11px"><div class="row" style="font-size:14px"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(c.nome) + '</span><b style="white-space:nowrap">' + v + '</b></div><div style="font-size:13px"' + (p.status === 'vencida' ? ' class="y"' : '') + '>' + quando(p) + '</div></div>';
    }).join('');
    if (!prox.length) pc = '<div class="m" style="font-size:13px;padding:6px 2px">' + (S.contas.length ? 'Tudo pago neste mês.' : 'Nenhuma conta fixa.') + '</div>';
    const n = r.aReceber.pessoas;
    return '<div style="display:grid;grid-template-columns:1.45fr 1fr;gap:10px;flex:none">' +
      '<div class="card" data-a="aba" data-v="contas" role="button" style="padding:11px 12px;min-width:0"><div class="tit" style="margin:0 2px 7px">Próximas contas</div>' + pc + '</div>' +
      '<div class="card" data-a="aba" data-v="emprestimos" role="button" style="padding:11px 14px;display:flex;flex-direction:column;min-width:0"><div class="tit" style="margin-bottom:auto">A receber</div>' +
      '<div class="big" style="font-size:22px;margin-top:10px">' + grande(r.aReceber.total) + '</div><div class="m" style="font-size:13px;margin:6px 0 auto">' + (n ? 'de ' + plural(n, 'pessoa') : 'ninguém deve') + '</div></div></div>';
  }

  // ---------- Pendentes ----------
  function telaPendentes() {
    let x = topoVolta('Pendentes') + '<div class="m" style="font-size:14px;padding:0 2px">Lançamentos que ainda não viraram registro.</div>';
    const es = S.entradas.slice().sort((a, b) => tsMs(b.criadoEm) - tsMs(a.criadoEm));
    const fila = es.filter((e) => e._pend && e.status === 'pendente');
    const resto = es.filter((e) => fila.indexOf(e) < 0);
    const lancFila = S.lanc.filter((l) => l._pend);
    let alertou = false;
    const tipoTxt = (e) => (e.tipo === 'audio' ? 'áudio' : e.tipo === 'foto' ? (e.anexo && e.anexo.mime === 'application/pdf' ? 'PDF' : 'foto') : 'texto') + (e.canal === 'telegram' ? ' · Telegram' : '');
    const icoE = (e) => (e.tipo === 'audio' ? 'i-mic' : e.tipo === 'foto' ? 'i-receipt' : 'i-edit');
    resto.forEach((e) => {
      const id = esc(e.id);
      if (e.status === 'interpretado') {
        const i = e.interpretacao || {};
        x += '<div class="card pc" data-a="confirmarEntrada" data-id="' + id + '" role="button"><div class="ic">' + ico(icoLanc({ categoria: i.categoria, tipo: i.tipo })) + '</div>' +
          '<div class="t"><b>' + esc(i.descricao || 'Lançamento') + '</b><span>' + esc(cat(i.categoria).nome) + ' · ' + tipoTxt(e) + ' · toque para confirmar</span></div>' +
          '<div style="font-size:15px;font-weight:700;white-space:nowrap">' + (i.tipo === 'receita' ? '+ ' : '') + fmt(i.valor) + '</div></div>';
      } else if (e.status === 'erro') {
        const amarelo = !alertou; alertou = true;
        const oque = e.tipo === 'audio' ? 'o áudio' : e.tipo === 'foto' ? 'a nota' : 'o texto';
        x += '<div class="card"' + (amarelo ? ' style="border-left:3px solid var(--y)"' : '') + '><div class="pc"><div class="ic"' + (amarelo ? ' style="background:var(--yb);color:var(--y)"' : '') + '>' + ico('i-alert') + '</div>' +
          '<div class="t"><b>Não entendi ' + oque + '</b><span>' + tipoTxt(e) + ' · ' + hora(e.criadoEm) + (e.erro ? ' · ' + esc(e.erro) : '') + '</span></div></div>' +
          '<div style="display:flex;gap:10px;margin-top:12px;align-items:center"><button class="btn o" style="flex:1" data-a="tentarDeNovo" data-id="' + id + '">' + ico('i-retry', 18) + 'Tentar de novo</button>' +
          '<button class="lk" style="padding:0 10px" data-a="apagarEntrada" data-id="' + id + '">Apagar</button></div></div>';
      } else {
        const titulo = e.status === 'processando' ? (e.tipo === 'audio' ? 'Ouvindo o áudio...' : e.tipo === 'foto' ? 'Lendo a nota...' : 'Lendo o texto...') : 'Na fila da IA';
        x += '<div class="card pc"><div class="ic">' + ico(icoE(e)) + '</div><div class="t"><b>' + titulo + '</b><span>' + tipoTxt(e) + ' · enviada às ' + hora(e.criadoEm) + '</span></div>' + spinner + '</div>';
      }
    });
    if (fila.length || lancFila.length) {
      const n = fila.length + lancFila.length;
      x += '<div class="card"><div class="pc"><div class="ic">' + ico(navigator.onLine ? 'i-clock' : 'i-cloudx') + '</div><div class="t"><b>' + (navigator.onLine ? 'Enviando...' : 'Sem internet') + '</b>' +
        '<span>' + plural(n, 'lançamento') + ' na fila, ' + (n === 1 ? 'sobe' : 'sobem') + ' quando conectar</span></div></div><div style="margin-top:10px;border-top:1px solid var(--l)">' +
        lancFila.map((l) => '<div class="lr" style="padding:10px 0">' + ico('i-clock', 17, 17, 'm') + '<span class="f">' + esc(l.descricao || 'Lançamento') + ' <span class="m" style="font-size:13px">· ' + esc(origemTxt(l.origem) || 'app') + '</span></span><b>' + fmt(l.valor) + '</b></div>').join('') +
        fila.map((e) => '<div class="lr" style="padding:10px 0">' + ico('i-clock', 17, 17, 'm') + '<span class="f">' + (e.tipo === 'audio' ? 'Áudio' : 'Foto') + ' <span class="m" style="font-size:13px">· ' + tipoTxt(e) + '</span></span><b class="m">' + Math.round(((e.anexo && e.anexo.bytes) || 0) / 1024) + ' KB</b></div>').join('') +
        '</div></div>';
    }
    if (!es.length && !lancFila.length) x += '<div class="vazio"><div class="ilu">' + ico('i-check', 40) + '</div><div style="font-size:19px;font-weight:700">Nada pendente</div><div class="m" style="font-size:15px">Fotos e áudios aparecem aqui enquanto a IA lê.</div></div>';
    return x;
  }

  // ---------- Histórico ----------
  function telaHistorico() {
    const H = S.hist;
    let x = topoVolta('Lançamentos');
    x += '<label class="busca">' + ico('i-search', 19, 19, 'm') + '<input id="h-busca" data-h="busca" type="search" autocomplete="off" placeholder="Buscar lançamento" value="' + esc(H.busca) + '"></label>';
    const ch = (v, n) => '<button class="chip' + (H.filtro === v ? ' on' : '') + '" data-a="filtro" data-v="' + v + '">' + n + '</button>';
    x += '<div class="chips rola" style="flex:none">' + ch('todos', 'Todos') + ch('despesa', 'Gastos') + ch('receita', 'Receitas') +
      '<button class="chip' + (H.cat ? ' on' : '') + '" data-a="filtroCat" style="gap:6px">' + (H.cat ? esc(cat(H.cat).nome) : 'Categoria') + ico('i-down', 15) + '</button></div>';
    const b = semAcento(H.busca.trim());
    const lista = ordenar(lancFiltrados().filter((l) => (H.filtro === 'todos' || l.tipo === H.filtro) && (!H.cat || l.categoria === H.cat) &&
      (!b || semAcento(l.descricao + ' ' + cat(l.categoria).nome + ' ' + semRS(l.valor)).indexOf(b) >= 0)));
    const grupos = [];
    lista.forEach((l) => { const g = grupos[grupos.length - 1]; if (g && g.data === l.data) g.itens.push(l); else grupos.push({ data: l.data, itens: [l] }); });
    grupos.forEach((g) => {
      const liq = somar(g.itens, (l) => (l.tipo === 'receita' ? l.valor : l.tipo === 'despesa' ? -l.valor : 0));
      x += '<div><div class="dia"><span class="st" style="margin:0">' + cabDia(g.data) + '</span><span class="m" style="font-size:13px">' + (liq < 0 ? '− ' : '+ ') + fmt(Math.abs(liq)) + '</span></div>' +
        g.itens.map((l) => '<div class="swr" data-id="' + esc(l.id) + '"><button class="atras" data-a="apagarLanc" data-id="' + esc(l.id) + '">' + ico('i-trash', 20) + 'Apagar</button>' + linhaLanc(l, false) + '</div>').join('') + '</div>';
    });
    if (!lista.length) x += '<div class="m" style="text-align:center;padding:30px 0;font-size:15px">' + (S.lanc.length ? 'Nada encontrado.' : 'Nenhum lançamento ainda.') + '</div>';
    const prev = F.somarMeses(F.mesDe(S.desde), -1);
    x += '<button class="btn s mais-meses" data-a="maisMeses">Carregar ' + mesNome(prev) + (prev.slice(0, 4) !== hoje().slice(0, 4) ? ' de ' + prev.slice(0, 4) : '') + '</button>';
    return x;
  }

  // ---------- Empréstimos ----------
  function jurosTag(e) {
    const j = e.juros || {};
    if (!j.tipo || j.tipo === 'nenhum' || !j.taxa) return 'sem juros';
    return taxaTxt(j.taxa) + '% ' + ({ dia: 'a.d.', mes: 'a.m.', ano: 'a.a.' }[j.periodo || 'mes']) + ' ' + j.tipo;
  }
  function telaEmprestimos() {
    const h = hoje(), sit = (e) => F.situacaoEmprestimo(e, h);
    const abertos = S.emps.filter((e) => !e.status || e.status === 'aberto').map((e) => [e, sit(e)]).sort((a, b) => b[1].saldo - a[1].saldo);
    const outros = S.emps.filter((e) => e.status === 'quitado' || e.status === 'perdido').map((e) => [e, sit(e)]);
    const total = somar(abertos, (x) => x[1].saldo), recebido = somar(abertos, (x) => x[1].pago);
    let x = '<div class="top"><h1>Empréstimos</h1><button class="seta" data-a="novoEmp" aria-label="Novo empréstimo">' + ico('i-plus', 18) + '</button></div>';
    x += '<div style="padding:2px 2px 6px"><div class="lab">Total a receber hoje</div><div class="big' + (total ? '' : ' m') + '" style="font-size:44px;margin:6px 0">' + grande(total) + '</div>' +
      '<div class="m" style="font-size:13px">' + plural(abertos.length, 'pessoa') + (recebido ? ' · ' + fmt(recebido) + ' já recebidos' : '') + '</div></div>';
    const card = (e, s) => {
      const pct = s.pago + s.saldo ? Math.round(s.pago / (s.pago + s.saldo) * 100) : 0;
      const st = e.status || 'aberto', sp = F.situacaoParcelas(e, h);
      return '<div class="card emp' + (st !== 'aberto' ? ' fim' : '') + '" role="button" data-a="ir" data-v="emprestimo" data-id="' + esc(e.id) + '">' +
        '<div class="row"><b style="font-size:17px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(e.pessoa) + '</b><b style="font-size:17px">' + fmt(s.saldo) + '</b></div>' +
        '<div class="row m" style="font-size:13px;margin:3px 0 10px"><span>' + fmt(e.valor) + ' em ' + e.data.slice(8, 10) + '/' + e.data.slice(5, 7) + '</span><span>' + (st === 'aberto' ? 'saldo hoje' : st) + '</span></div>' +
        '<div class="bar" style="height:6px"><i style="width:' + pct + '%"></i></div>' +
        '<div class="row" style="margin-top:10px"><span class="tag">' + (sp ? sp.quantidade + '× ' + fmt(sp.valor) : jurosTag(e)) + '</span>' +
        (sp && sp.atrasadas && st === 'aberto' ? '<span class="y" style="font-size:13px;font-weight:700">' + plural(sp.atrasadas, 'parcela atrasada', 'parcelas atrasadas') + '</span>'
          : '<span class="m" style="font-size:13px">' + (sp ? sp.pagas + ' de ' + sp.quantidade + ' pagas' : s.pago ? 'pagou ' + fmt(s.pago) : 'nada pago ainda') + '</span>') + '</div></div>';
    };
    x += abertos.map((p) => card(p[0], p[1])).join('');
    if (outros.length) x += '<div class="st" style="margin-top:6px">Encerrados</div>' + outros.map((p) => card(p[0], p[1])).join('');
    if (!S.emps.length) x += '<div class="vazio"><div class="ilu">' + ico('i-hand', 44) + '</div><div style="font-size:19px;font-weight:700">Nenhum empréstimo</div><div class="m" style="font-size:15px;line-height:1.45">Toque no <b style="color:var(--t)">+</b> lá em cima para anotar quanto você emprestou e para quem.</div></div>';
    return x;
  }

  function grafico(e, h) {
    const pts = F.evolucaoEmprestimo(e, h).slice(-5);
    const vals = pts.map((p) => p.saldo);
    let mx = Math.max.apply(null, vals), mn = Math.min.apply(null, vals);
    if (mx === mn) { mx += 10000; mn = Math.max(0, mn - 10000); }
    const pad = (mx - mn) * 0.12; mx += pad; mn = Math.max(0, mn - pad);
    const X = (i) => (pts.length === 1 ? 182 : 64 + i * (236 / (pts.length - 1)));
    const Y = (v) => 20 + (mx - v) / (mx - mn) * 90;
    const rot = (v) => Math.round(v / 100).toLocaleString('pt-BR');
    let s = '<svg class="graf" viewBox="0 0 330 140" height="140" role="img" aria-label="Evolução do saldo">' +
      '<g stroke="#1d3a60" stroke-width="1"><line x1="44" y1="20" x2="320" y2="20"/><line x1="44" y1="65" x2="320" y2="65"/><line x1="44" y1="110" x2="320" y2="110"/></g>' +
      '<g fill="#A9B4C6" font-size="12" text-anchor="end"><text x="38" y="24">' + rot(mx) + '</text><text x="38" y="69">' + rot((mx + mn) / 2) + '</text><text x="38" y="114">' + rot(mn) + '</text></g>';
    if (pts.length > 1) s += '<polyline points="' + pts.map((p, i) => X(i).toFixed(1) + ',' + Y(p.saldo).toFixed(1)).join(' ') + '" fill="none" stroke="#FFFFFF" stroke-width="2.5" stroke-linejoin="round"/>';
    pts.forEach((p, i) => {
      const ult = i === pts.length - 1;
      s += ult ? '<circle cx="' + X(i).toFixed(1) + '" cy="' + Y(p.saldo).toFixed(1) + '" r="6" fill="#FFFFFF"/>' : '<circle cx="' + X(i).toFixed(1) + '" cy="' + Y(p.saldo).toFixed(1) + '" r="4" fill="#0B1F3A" stroke="#FFFFFF" stroke-width="2"/>';
      s += '<text x="' + X(i).toFixed(1) + '" y="134" font-size="13" text-anchor="middle" fill="' + (ult ? '#FFFFFF' : '#A9B4C6') + '"' + (ult ? ' font-weight="700"' : '') + '>' + MESES[+p.mes.slice(5, 7) - 1].slice(0, 3) + '</text>';
    });
    return s + '</svg>';
  }
  function pagValidos(e) { return (e.pagamentos || []).map((p, i) => Object.assign({ _i: i }, p)).filter((p) => p && okData(p.data) && Number.isInteger(p.valor) && p.valor > 0); }
  function jurosDoMes(e, h) {
    const ma = F.mesDe(h), mp = F.somarMeses(ma, -1);
    const fimAnt = mp + '-' + String(F.diasNoMes(mp)).padStart(2, '0');
    const agora = F.situacaoEmprestimo(e, h).saldo, antes = F.situacaoEmprestimo(e, fimAnt).saldo;
    const pagosMes = somar(pagValidos(e).filter((p) => p.data > fimAnt && p.data <= h), (p) => p.valor);
    return Math.max(0, agora - antes + pagosMes);
  }
  function telaEmprestimo(at) {
    const e = S.emps.find((x) => x.id === at.id);
    if (!e) return topoVolta('Empréstimo') + '<div class="m" style="padding:20px 2px">Este empréstimo não existe mais.</div>';
    const h = hoje(), s = F.situacaoEmprestimo(e, h), st = e.status || 'aberto', j = e.juros || {}, sp = F.situacaoParcelas(e, h);
    const semJuros = !j.tipo || j.tipo === 'nenhum' || !j.taxa;
    let x = topoVolta(e.pessoa, '<button class="seta" data-a="empMenu" data-id="' + esc(e.id) + '" aria-label="Mais opções">' + ico('i-more', 18) + '</button>');
    x += '<div style="padding:0 2px"><div class="lab">' + (st === 'aberto' ? 'Saldo hoje' : st === 'quitado' ? 'Quitado' : 'Marcado como perdido · saldo') + '</div>' +
      '<div class="big" style="font-size:44px;margin:6px 0">' + grande(s.saldo) + '</div>' +
      (sp ? '<div style="font-size:14px">' + sp.quantidade + '× ' + fmt(sp.valor) + ' ' + porFreq(sp.frequencia) + ' · total ' + fmt(sp.total) + '</div>'
        : '<div style="font-size:14px"' + (semJuros ? ' class="m"' : '') + '>' + (semJuros ? 'sem juros' : '+ ' + fmt(jurosDoMes(e, h)) + ' de juros este mês') + '</div>') + '</div>';
    if (sp) {
      x += '<div class="card" style="padding:12px 16px"><div class="row"><span class="tit">Parcelas</span><b>' + sp.pagas + ' de ' + sp.quantidade + ' pagas</b></div>' +
        '<div class="bar" style="height:6px;margin:10px 0"><i style="width:' + Math.round(sp.pagas / sp.quantidade * 100) + '%"></i></div>' +
        (sp.atrasadas && st === 'aberto' ? '<div class="y" style="font-size:14px;font-weight:700;display:flex;align-items:center;gap:6px">' + ico('i-alert', 15) + plural(sp.atrasadas, 'parcela atrasada', 'parcelas atrasadas') + '</div>' : '') +
        (sp.proxima && st === 'aberto' ? '<div style="font-size:14px;margin-top:4px">Próxima: <b>' + sp.proxima.numero + 'ª</b> em ' + dataBR(sp.proxima.data) + ' · <b>' + fmt(sp.proxima.valor) + '</b></div>'
          : '<div class="m" style="font-size:14px">Todas as parcelas pagas.</div>') + '</div>';
    }
    x += '<div class="card" style="padding:12px 12px 8px">' + grafico(e, h) + '</div>';
    x += '<div class="card dados4"><div><div class="lab">Valor inicial</div><div class="vl">' + fmt(e.valor) + '</div></div><div><div class="lab">Data</div><div class="vl">' + dataBR(e.data) + '</div></div>' +
      '<div><div class="lab">Taxa</div><div class="vl">' + (semJuros ? '—' : taxaTxt(j.taxa) + '% ao ' + ({ dia: 'dia', mes: 'mês', ano: 'ano' }[j.periodo || 'mes'])) + '</div></div>' +
      '<div><div class="lab">Juros</div><div class="vl">' + (semJuros ? 'Sem juros' : j.tipo === 'composto' ? 'Composto' : 'Simples') + '</div></div></div>';
    const pags = pagValidos(e).sort((a, b) => (a.data < b.data ? 1 : -1));
    x += '<div><div class="tit" style="margin:0 2px 2px">Pagamentos recebidos</div>' +
      (pags.length ? pags.map((p) => '<div class="li" style="padding:7px 0" data-a="apagarPag" data-id="' + esc(e.id) + '" data-i="' + p._i + '" role="button"><div class="ic">' + ico('i-check') + '</div><div class="tx"><b>' + dataBR(p.data) + '</b><span>' + esc(rotForma(p.forma) || '—') + '</span></div><div class="v">' + fmt(p.valor) + '</div></div>').join('')
        : '<div class="m" style="font-size:14px;padding:8px 2px">Nenhum pagamento ainda.</div>') + '</div>';
    if (st === 'aberto') x += '<button class="btn p" style="margin-top:auto" data-a="registrarPag" data-id="' + esc(e.id) + '">Registrar pagamento</button>';
    return x;
  }

  // ---------- Contas fixas ----------
  function telaContas() {
    const ma = mesAtual(), h = hoje();
    const ordem = { vencida: 0, 'vence-logo': 1, aberta: 2, paga: 3 };
    const lista = F.contasDoMes(S.contas, ma, h).sort((a, b) => ordem[a.status] - ordem[b.status] || (a.vencimento < b.vencimento ? -1 : 1));
    const valorDe = (p) => (p.pago ? (p.pago.valor || p.conta.valor) : p.conta.valor);
    const total = somar(lista, valorDe), pago = somar(lista.filter((p) => p.pago), valorDe);
    const nAv = avisosHoje().length;
    let x = '<div class="top"><h1>Contas de ' + mesNome(ma) + '</h1><span style="display:flex;gap:8px"><button class="seta" data-a="ir" data-v="avisos" aria-label="Avisos e agenda" style="position:relative">' + ico('i-bell', 18) +
      (nAv ? '<span class="bolinha" style="position:absolute;top:6px;right:6px"></span>' : '') + '</button><button class="seta" data-a="novaConta" aria-label="Nova conta fixa">' + ico('i-plus', 18) + '</button></span></div>';
    x += '<div style="padding:0 2px"><div class="lab">Falta pagar</div><div class="big' + (total - pago ? '' : ' m') + '" style="font-size:44px;margin:6px 0">' + grande(total - pago) + '</div>' +
      '<div class="m" style="font-size:13px">' + fmt(pago) + ' pagos de ' + fmt(total) + '</div>' +
      '<div class="bar" style="height:6px;margin-top:10px"><i style="width:' + (total ? Math.round(pago / total * 100) : 0) + '%"></i></div></div>';
    if (!lista.length) {
      return x + '<div class="vazio"><div class="ilu">' + ico('i-cal', 44) + '</div><div style="font-size:19px;font-weight:700">Nenhuma conta fixa</div><div class="m" style="font-size:15px;line-height:1.45">Aluguel, luz, internet... Toque no <b style="color:var(--t)">+</b> lá em cima para cadastrar e marcar quando pagar.</div></div>';
    }
    let alertou = false;
    x += '<div class="card" style="padding:8px 12px">' + lista.map((p) => {
      const c = p.conta, id = esc(c.id), dia = String(c.diaVencimento).padStart(2, '0');
      const alerta = p.status === 'vencida' && !alertou; if (alerta) alertou = true;
      let sub = '', subCls = '';
      if (p.status === 'vencida') { sub = 'Vencida há ' + plural(-p.dias, 'dia'); subCls = alerta ? ' class="y" style="font-weight:700"' : ' class="y"'; }
      else if (p.status === 'vence-logo') { sub = p.dias === 0 ? 'vence hoje' : p.dias === 1 ? 'vence amanhã' : 'vence em ' + p.dias + ' dias'; subCls = ' style="color:var(--t);font-weight:600"'; }
      else if (p.status === 'aberta') sub = 'em ' + plural(p.dias, 'dia');
      else sub = 'paga';
      const v = (c.valorVariavel && !p.pago ? '~' : '') + fmt(valorDe(p));
      const on = p.status === 'paga';
      return '<div class="li cf' + (alerta ? ' alerta' : '') + (on ? ' paga' : '') + '" style="padding:11px 4px">' +
        '<div class="ic" data-a="editarConta" data-id="' + id + '"><b' + (alerta ? ' class="y"' : '') + '>' + dia + '</b></div>' +
        '<div class="tx" data-a="editarConta" data-id="' + id + '"><b' + (alerta ? ' class="y" style="display:flex;align-items:center;gap:6px;font-weight:800"' : '') + '>' + esc(c.nome) + (alerta ? ' ' + ico('i-alert', 16) : '') + '</b><span' + subCls + '>' + sub + '</span></div>' +
        '<div class="v' + (alerta ? ' y' : '') + '" data-a="editarConta" data-id="' + id + '"' + (alerta ? ' style="font-weight:800"' : '') + '>' + v + '</div>' +
        '<button class="ck' + (on ? ' on' : '') + '" data-a="pagarConta" data-id="' + id + '" aria-label="' + (on ? 'Pago: ' : 'Marcar como paga: ') + esc(c.nome) + '"' + (on ? ' disabled' : '') + (alerta ? ' style="border-color:var(--y)"' : '') + '>' + (on ? 'Pago' : '') + '</button></div>';
    }).join('') + '</div>';
    return x;
  }

  // ---------- Ajustes ----------
  function telaAjustes() {
    const orc = S.perfil.orcamentoMensal || 0, cs = cats();
    let x = '<div class="top"><h1>Ajustes</h1></div><div class="st">Conta</div>' +
      '<div class="card" style="padding:0 16px"><div class="lr">' + ico('i-mail', 19, 19, 'm') + '<span class="f" style="overflow:hidden;text-overflow:ellipsis">' + esc(S.email || S.perfil.email || '') + '</span></div>' +
      '<button class="lr" data-a="sair">' + ico('i-out', 19, 19, 'm') + '<span class="f">Sair</span>' + ico('i-next', 16, 16, 'm') + '</button></div>' +
      '<div class="card" data-a="orcamento" role="button" style="padding:12px 16px"><div class="row"><div><div class="lab">Orçamento do mês</div><div style="font-size:18px;font-weight:700;margin-top:2px">' + (orc ? fmt(orc) : 'Sem orçamento') + '</div></div><svg class="pen"><use href="#i-edit"/></svg></div></div>' +
      '<div class="card" style="padding:0 16px"><button class="lr" data-a="ir" data-v="patrimonio"><span class="f">Patrimônio</span>' + ico('i-next', 16, 16, 'm') + '</button><button class="lr" data-a="ir" data-v="cartoes"><span class="f">Cartões</span>' + ico('i-next', 16, 16, 'm') + '</button></div>' +
      '<div class="row" style="margin-top:2px"><span class="st">Categorias</span><button class="lk" data-a="categorias">editar</button></div>' +
      '<div class="card" data-a="categorias" role="button" style="padding:11px 12px;display:flex;flex-wrap:wrap;gap:6px">' + cs.slice(0, 3).map((c) => '<span class="cs">' + esc(c.nome) + '</span>').join('') +
      (cs.length > 3 ? '<span class="cs mais">+' + (cs.length - 3) + '</span>' : '') + '</div>' +
      '<div class="st" style="margin-top:2px">Telegram</div>' + cardTelegram() +
      '<div class="st" style="margin-top:2px">Avisos</div><div class="card" style="padding:0 16px"><button class="lr" data-a="ir" data-v="avisos">' + ico('i-bell', 19, 19, 'm') + '<span class="f">Avisos e agenda</span>' +
      '<span class="m">' + (avisosHoje().length || '') + '</span>' + ico('i-next', 16, 16, 'm') + '</button>' +
      '<div class="m" style="font-size:13px;padding:0 0 12px;line-height:1.45">' + notifStatusTxt() + '</div></div>' +
      '<div class="card" style="padding:0 16px"><button class="lr" data-a="tema">' + ico('i-moon', 19, 19, 'm') + '<span class="f">Tema</span><span class="m">Escuro</span>' + ico('i-next', 16, 16, 'm') + '</button>' +
      '<button class="lr" data-a="backup">' + ico('i-dl', 19, 19, 'm') + '<span class="f">Backup completo</span><span class="m">JSON</span>' + ico('i-next', 16, 16, 'm') + '</button>' +
      '<button class="lr" data-a="restaurarBackup">' + ico('i-retry', 19, 19, 'm') + '<span class="f">Restaurar backup</span>' + ico('i-next', 16, 16, 'm') + '</button>' +
      '<button class="lr" data-a="exportar">' + ico('i-dl', 19, 19, 'm') + '<span class="f">Exportar dados</span><span class="m">CSV</span>' + ico('i-next', 16, 16, 'm') + '</button></div>' +
      '<div class="versao">Financeiro' + (DEMO ? ' · modo demonstração (nada é gravado)' : '') + '</div>';
    return x;
  }
  function seletorAmbito() {
    return '<div class="chips" aria-label="Filtrar âmbito">' + [['pessoal','Pessoal'],['empresa','Empresa'],['tudo','Tudo']].map((x) => '<button class="chip' + (S.filtroAmbito === x[0] ? ' on' : '') + '" data-a="ambitoFiltro" data-v="' + x[0] + '">' + x[1] + '</button>').join('') + '</div>';
  }
  function telaPatrimonio() {
    const p = F.patrimonio({ contas: S.patrimonio, emprestimos: S.emps, dataHoje: hoje() });
    const contas = S.patrimonio.filter((c) => c.arquivada !== true).sort((a, b) => (a.ordem || 0) - (b.ordem || 0));
    const tipos = { banco: 'Banco', dinheiro: 'Dinheiro', reserva: 'Reserva', investimento: 'Investimento', bem: 'Bem', divida: 'Dívida', outro: 'Outro' };
    const hist = S.patrimonioHist.slice().sort((a, b) => a.mes.localeCompare(b.mes)).slice(-12), largura = largGrafico();
    const graf = hist.length > 1 ? '<svg class="graf" viewBox="0 0 ' + largura + ' 120" role="img" aria-label="Patrimônio líquido por mês"><polyline fill="none" stroke="var(--azul)" stroke-width="3" points="' + hist.map((z, i) => (i * (largura - 40) / (hist.length - 1) + 20) + ',' + (100 - (z.liquido - Math.min(...hist.map((q) => q.liquido))) / Math.max(1, Math.max(...hist.map((q) => q.liquido)) - Math.min(...hist.map((q) => q.liquido))) * 80)).join(' ') + '"/></svg>' : '<div class="m">O histórico mensal aparece conforme os saldos forem atualizados.</div>';
    return topoVolta('Patrimônio', '<button class="seta" data-a="novoPatrimonio" aria-label="Nova conta">' + ico('i-plus', 18) + '</button>') + seletorAmbito() +
      '<div class="card gr"><div class="lab">Patrimônio líquido</div><div class="big" style="font-size:38px;margin:4px 0">' + fmt(p.liquido) + '</div><div class="row m"><span>Ativos ' + fmt(p.ativos) + '</span><span>Dívidas ' + fmt(p.dividas) + '</span></div><div class="m" style="margin-top:6px">' + fmt(p.aReceber) + ' a receber, com risco</div></div>' +
      '<div class="card gr"><b>Evolução mensal</b>' + graf + '<div class="m">' + hist.map((z) => z.mes + ': ' + fmt(z.liquido)).join(' · ') + '</div></div>' +
      '<div class="card gr" style="padding:4px 14px">' + (contas.length ? contas.map((c) => '<div class="lr"><span class="f"><b>' + esc(c.nome) + '</b><br><span class="m">' + (tipos[c.tipo] || 'Outro') + (c.meta ? ' · meta ' + fmt(c.meta) : '') + '</span>' + (c.meta ? '<div class="bar"><i style="width:' + Math.min(100, Math.round(c.saldo / c.meta * 100)) + '%"></i></div>' : '') + '</span><b>' + fmt(c.saldo) + '</b><button class="chip" data-a="saldoPatrimonio" data-id="' + esc(c.id) + '">Atualizar saldo</button></div>').join('') : '<div class="m" style="padding:16px">Cadastre uma conta para começar.</div>') + '</div>';
  }
  function telaCartoes() {
    const fs = F.faturas({ cartoes: S.cartoes, lancamentos: S.lanc, dataHoje: hoje() });
    return topoVolta('Cartões', '<button class="seta" data-a="novoCartao" aria-label="Novo cartão">' + ico('i-plus', 18) + '</button>') +
      (fs.length ? fs.map((f) => '<div class="card gr"><div class="row"><b>' + esc(f.cartao.nome) + '</b><button class="lk" data-a="editarCartao" data-id="' + esc(f.cartao.id) + '">Editar</button></div>' +
        (f.aberta ? '<div class="m">Fatura aberta · fecha em ' + dataBR(f.aberta.fechamento) + '</div><b>' + fmt(f.aberta.total) + '</b>' : '') +
        (f.fechada ? '<div class="alerta" style="padding:10px;margin-top:8px">Fatura fechada · vence ' + dataBR(f.fechada.vencimento) + '<div class="row"><b>' + fmt(f.fechada.total) + '</b><button class="chip" data-a="pagarFatura" data-id="' + esc(f.cartao.id) + '" data-ref="' + f.fechada.ref + '">Paguei</button></div></div>' : '') +
        (f.usoLimite != null ? '<div class="bar"><i style="width:' + Math.min(100, Math.round(f.usoLimite * 100)) + '%"></i></div><span class="m">Uso do limite ' + Math.round(f.usoLimite * 100) + '%</span>' : '') +
        '<div class="m" style="margin-top:8px">' + (f.aberta ? f.aberta.compras.map((l) => esc(l.descricao) + ' · ' + fmt(l.valor)).join('<br>') : 'Sem compras na fatura aberta') + '</div></div>').join('') : '<div class="vazio">Nenhum cartão cadastrado.</div>');
  }
  function restaTxt() { const s = Math.max(0, Math.round((S.codigo.ate - Date.now()) / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }
  function cardTelegram() {
    const cab = (tag) => '<div class="row"><span style="font-size:15px;display:flex;align-items:center;gap:8px">' + ico('i-tg', 18) + (S.codigo ? 'Código de vínculo' : 'Bot do Telegram') + '</span><span class="tag">' + tag + '</span></div>';
    if (S.vinculo) {
      return '<div class="card" style="padding:12px 16px">' + cab('vinculado') + '<div style="font-size:15px;margin-top:10px">Vinculado a <b>' + esc(S.vinculo.nome || S.vinculo.chatId || 'seu Telegram') + '</b></div>' +
        '<div class="m" style="font-size:13px;margin-top:4px">Mande texto, áudio ou foto da nota ao bot.</div><div style="margin-top:10px"><button class="lk" data-a="desvincular">Desvincular</button></div></div>';
    }
    if (S.codigo && S.codigo.ate > Date.now()) {
      const n = S.codigo.num;
      return '<div class="card" style="padding:12px 16px">' + cab('não vinculado') + '<div class="big codigo">' + n.slice(0, 3) + ' ' + n.slice(3) + '</div>' +
        '<div class="m" style="font-size:13px;text-align:center">vale <span id="tg-resta">' + restaTxt() + '</span> · mande <b style="color:var(--t)">/vincular ' + n + '</b> ao bot</div></div>';
    }
    return '<div class="card" style="padding:12px 16px">' + cab('não vinculado') + '<div class="m" style="font-size:13px;margin:8px 0 12px;line-height:1.45">Lance gastos pelo Telegram: gere um código e mande ao bot.</div>' +
      '<button class="btn o" data-a="gerarCodigo">' + ico('i-tg', 18) + 'Gerar código</button></div>';
  }

  // ---------- Avisos e agenda ----------
  const avisosHoje = () => F.avisos({ contas: S.contas, emprestimos: S.emps, agenda: S.agenda, cartoes: S.cartoes,
    lancamentos: lancFiltrados(), categorias: cats(), dataHoje: hoje() });
  function quandoAviso(a) {
    if (a.dias < 0) return (a.sentido === 'receber' ? 'atrasada há ' : 'vencida há ') + plural(-a.dias, 'dia');
    if (a.dias === 0) return 'hoje';
    if (a.dias === 1) return 'amanhã';
    return 'em ' + a.dias + ' dias';
  }
  const SENTIDO = { pagar: 'a pagar', receber: 'a receber', lembrete: 'lembrete' };
  function linhaAviso(a) {
    const acao = a.tipo === 'conta' ? ['pagarConta', 'Paguei'] : a.tipo === 'fatura' ? ['pagarFatura', 'Paguei'] : a.tipo === 'parcela' ? ['registrarPag', 'Recebi'] : ['feitoAgenda', a.sentido === 'lembrete' ? 'Feito' : a.sentido === 'receber' ? 'Recebi' : 'Paguei'];
    const icone = a.tipo === 'conta' || a.tipo === 'fatura' ? 'i-cal' : a.tipo === 'parcela' ? 'i-hand' : a.sentido === 'receber' ? 'i-in' : 'i-bell';
    const atras = a.nivel === 'atrasado';
    return '<div class="li" style="padding:9px 2px">' +
      '<div class="ic"' + (atras ? ' style="background:var(--yb);color:var(--y)"' : '') + '>' + ico(icone) + '</div>' +
      '<div class="tx"' + (a.tipo === 'agenda' ? ' data-a="editarAgenda" data-id="' + esc(a.id) + '" role="button"' : '') + '><b>' + esc(a.titulo) + '</b><span' + (atras ? ' class="y"' : '') + '>' +
      SENTIDO[a.sentido] + ' · ' + quandoAviso(a) + ' · ' + dataBR(a.data).slice(0, 5) + '</span></div>' +
      '<div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px">' + (a.valor ? '<b style="font-size:15px;white-space:nowrap">' + (a.sentido === 'receber' ? '+ ' : '') + fmt(a.valor) + '</b>' : '') +
      '<button class="chip" style="padding:4px 12px;font-size:13px" data-a="' + acao[0] + '" data-id="' + esc(a.id) + '" data-ref="' + esc(a.ref || '') + '" data-d="' + a.data + '">' + acao[1] + '</button></div></div>';
  }
  function telaAvisos() {
    const av = avisosHoje(), h = hoje();
    let x = topoVolta('Avisos e agenda', '<button class="seta" data-a="novaAgenda" aria-label="Novo agendamento">' + ico('i-plus', 18) + '</button>');
    const grupo = (tit, l) => (l.length ? '<div><div class="st">' + tit + '</div><div class="card" style="padding:2px 12px">' + l.map(linhaAviso).join('') + '</div></div>' : '');
    x += grupo('Atrasados', av.filter((a) => a.nivel === 'atrasado')) + grupo('Hoje', av.filter((a) => a.nivel === 'hoje')) + grupo('Nos próximos dias', av.filter((a) => a.nivel === 'logo'));
    if (!av.length) x += '<div class="card" style="padding:14px 16px;display:flex;gap:12px;align-items:center">' + ico('i-check', 22, 22, 'y') + '<span>Nada vencendo agora.</span></div>';
    // próximos 30 dias: tudo que vem por aí
    const prox = F.compromissos({ contas: S.contas, emprestimos: S.emps, agenda: S.agenda, cartoes: S.cartoes, lancamentos: S.lanc, de: h, ate: F.deDia(F.paraDia(h) + 30), dataHoje: h })
      .filter((c) => !c.feito && !av.some((a) => a.tipo === c.tipo && a.id === c.id && a.data === c.data));
    if (prox.length) {
      const ent = somar(prox.filter((c) => c.sentido === 'receber'), (c) => c.valor), sai = somar(prox.filter((c) => c.sentido === 'pagar'), (c) => c.valor);
      x += '<div><div class="row"><span class="st">Próximos 30 dias</span><span class="m" style="font-size:13px">' + (ent ? '+ ' + fmt(ent) + ' · ' : '') + '− ' + fmt(sai) + '</span></div>' +
        '<div class="card" style="padding:4px 14px">' + prox.slice(0, 25).map((c) => '<div class="lr" style="padding:9px 0"><b style="width:44px;font-size:13px">' + dataBR(c.data).slice(0, 5) + '</b><span class="f" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(c.titulo) + '</span>' +
          '<b style="white-space:nowrap' + (c.sentido === 'receber' ? ';color:var(--t)' : '') + '">' + (c.valor ? (c.sentido === 'receber' ? '+ ' : '') + fmt(c.valor) : '') + '</b></div>').join('') + '</div></div>';
    }
    const ag = S.agenda.slice().sort((a, b) => (a.data < b.data ? -1 : 1));
    x += '<div><div class="row"><span class="st">Agendamentos</span><button class="lk" data-a="novaAgenda">novo</button></div>' +
      (ag.length ? '<div class="card" style="padding:2px 14px">' + ag.map((a) => '<button class="lr" style="padding:10px 0;width:100%;text-align:left" data-a="editarAgenda" data-id="' + esc(a.id) + '">' +
        ico(a.tipo === 'receber' ? 'i-in' : a.tipo === 'pagar' ? 'i-cal' : 'i-bell', 18, 18, 'm') + '<span class="f"><b style="font-size:15px">' + esc(a.titulo) + '</b><br><span class="m" style="font-size:13px">' +
        ({ nao: 'em ' + dataBR(a.data), semanal: 'toda semana desde ' + dataBR(a.data), mensal: 'todo dia ' + a.data.slice(8, 10) }[a.repetir] || '') + (a.ativa === false ? ' · pausado' : '') + '</span></span>' +
        (a.valor ? '<b>' + fmt(a.valor) + '</b>' : '') + '</button>').join('') + '</div>'
        : '<div class="m" style="font-size:14px;padding:6px 2px;line-height:1.45">Salário, IPVA, fatura, dia de cobrar alguém... Toque em <b style="color:var(--t)">novo</b> para o app te avisar.</div>') + '</div>';
    x += '<div class="m" style="font-size:13px;text-align:center;padding:4px 0 8px">' + notifStatusTxt() + '</div>';
    return x;
  }
  function formAgenda(a) {
    abrir({ redesenha: ['data'],
      st: a ? { titulo: a.titulo, tipo: a.tipo, valor: valorInput(a.valor), data: a.data, repetir: a.repetir, aviso: a.avisarDiasAntes == null ? 1 : a.avisarDiasAntes, ativa: a.ativa !== false }
        : { titulo: '', tipo: 'pagar', valor: '', data: hoje(), repetir: 'nao', aviso: 1, ativa: true },
      html: (m) => {
        const s = m.st, seg = (k, v, n) => '<button class="' + (s[k] === v ? 'on' : '') + '" data-a="seg" data-k="' + k + '" data-v="' + v + '">' + n + '</button>';
        return '<div class="top"><h1>' + (a ? 'Editar agendamento' : 'Novo agendamento') + '</h1><button class="seta" data-a="fechar" aria-label="Fechar">' + ico('i-x', 18) + '</button></div>' +
          '<div class="seg s3">' + seg('tipo', 'pagar', 'Pagar') + seg('tipo', 'receber', 'Receber') + seg('tipo', 'lembrete', 'Lembrete') + '</div>' +
          '<button class="lk" data-a="receitaRecorrente">Receita recorrente</button>' +
          '<label class="fld"><div class="k"><div class="lab">O quê</div><input id="ag-tit" class="in" data-st="titulo" maxlength="80" autocomplete="off" placeholder="' + (s.tipo === 'receber' ? 'Ex.: Salário' : s.tipo === 'pagar' ? 'Ex.: IPVA' : 'Ex.: Cobrar o João') + '" value="' + esc(s.titulo) + '"></div></label>' +
          (s.tipo === 'lembrete' ? '' : '<label class="fld"><div class="k"><div class="lab">Valor (opcional)</div><div class="pre" style="margin-top:6px"><small>R$</small><input id="ag-val" class="in grande" style="font-size:28px" data-st="valor" inputmode="decimal" autocomplete="off" placeholder="0,00" value="' + esc(s.valor) + '"></div></div></label>') +
          '<div class="fld">' + ico('i-cal', 20, 20, 'm') + '<div class="k"><div class="lab">' + (s.repetir === 'nao' ? 'Data' : 'Primeira vez') + '</div><div class="vl">' + dataLonga(s.data) + '</div></div><svg class="pen"><use href="#i-edit"/></svg><input type="date" class="sobre" data-st="data" aria-label="Data" value="' + s.data + '"></div>' +
          '<div><div class="lab" style="margin:0 2px 8px">Repetir</div><div class="seg s3">' + seg('repetir', 'nao', 'Uma vez') + seg('repetir', 'semanal', 'Toda semana') + seg('repetir', 'mensal', 'Todo mês') + '</div></div>' +
          '<div class="fld">' + ico('i-bell', 20, 20, 'm') + '<div class="k"><div class="lab">Avisar</div><div class="vl">' + (s.aviso ? plural(s.aviso, 'dia') + ' antes' : 'no dia') + '</div></div>' +
          '<div class="mm"><button class="seta" data-a="aviso" data-v="-1" aria-label="Menos dias">' + ico('i-minus', 18) + '</button><button class="seta" data-a="aviso" data-v="1" aria-label="Mais dias">' + ico('i-plus', 18) + '</button></div></div>' +
          '<button class="btn p" style="margin-top:auto" data-a="salvar">Salvar</button>' +
          (a ? '<div style="display:flex;justify-content:center;gap:24px"><button class="lk" data-a="pausar">' + (s.ativa ? 'Pausar' : 'Reativar') + '</button><button class="lk" data-a="apagar">Apagar</button></div>' : '');
      },
      acoes: {
        seg: (el, m) => { m.st[el.dataset.k] = el.dataset.v; desenhar(m); },
        receitaRecorrente: (el, m) => { m.st.tipo = 'receber'; m.st.repetir = 'mensal'; if (!m.st.titulo) m.st.titulo = 'Salário'; desenhar(m); },
        aviso: (el, m) => { m.st.aviso = Math.max(0, Math.min(30, m.st.aviso + (+el.dataset.v))); desenhar(m); },
        salvar: async (el, m) => {
          const s = m.st, titulo = String(s.titulo || '').trim();
          const v = s.tipo !== 'lembrete' && String(s.valor || '').trim() ? F.lerValor(s.valor) : 0;
          if (!titulo) { avisar('Diga o que é'); return; }
          if (v == null || v < 0) { avisar('Valor inválido'); return; }
          if (!okData(s.data)) { avisar('Data inválida'); return; }
          const d = { titulo: titulo.slice(0, 80), tipo: s.tipo, data: s.data, repetir: s.repetir, avisarDiasAntes: s.aviso, ativa: !!s.ativa, atualizadoEm: TS() };
          d.valor = v || 0;
          const ok = await (a ? gravar([{ op: 'update', p: 'agenda/' + a.id, d: d }])
            : gravar([{ op: 'set', p: 'agenda/' + novoId(), d: Object.assign(d, { feitos: {}, criadoEm: TS() }) }]));
          if (ok) { fechar(m); avisar(a ? 'Agendamento atualizado' : 'Agendado · aviso ' + (s.aviso ? plural(s.aviso, 'dia') + ' antes' : 'no dia')); pedirNotif(true); }
        },
        pausar: async (el, m) => { if (await gravar([{ op: 'update', p: 'agenda/' + a.id, d: { ativa: !m.st.ativa, atualizadoEm: TS() } }])) { fechar(m); avisar(m.st.ativa ? 'Pausado' : 'Reativado'); } },
        apagar: async (el, m) => {
          if (await perguntar('Apagar agendamento?', esc(a.titulo) + ' para de avisar.', 'Apagar', true) && await gravar([{ op: 'delete', p: 'agenda/' + a.id }])) { fechar(m); avisar('Agendamento apagado'); }
        }
      }
    });
  }
  /** Marca a ocorrência como feita; se tem valor e é pagar/receber, pergunta se lança também. */
  async function feitoAgenda(id, data) {
    const a = S.agenda.find((x) => x.id === id); if (!a) return;
    const ops = [{ op: 'update', p: 'agenda/' + id, d: { ['feitos.' + data]: true, atualizadoEm: TS() } }];
    if (a.valor && a.tipo !== 'lembrete') {
      const lancar = await perguntar(a.titulo + ' · ' + fmt(a.valor), 'Quer lançar como ' + (a.tipo === 'receber' ? 'receita' : 'gasto') + ' de hoje?', 'Lançar e marcar feito');
      if (lancar) ops.push({ op: 'set', p: 'lancamentos/' + novoId(), d: { tipo: a.tipo === 'receber' ? 'receita' : 'despesa', valor: a.valor, descricao: String(a.titulo).slice(0, 200),
        categoria: a.tipo === 'receber' ? 'renda' : (a.categoria || 'outros'), data: hoje(), origem: 'app_agenda', criadoEm: TS(), atualizadoEm: TS() } });
    }
    if (await gravar(ops)) avisar('Feito · ' + a.titulo);
  }

  // ---------- Resumo mensal com IA ----------
  async function pedirResumo(mes) {
    if (DEMO) { avisar('No modo demonstração o resumo não roda'); return; }
    if (await gravar([{ op: 'set', p: 'resumos/' + mes, d: { mes: mes, status: 'pedido', criadoEm: TS(), atualizadoEm: TS() } }])) avisar('Pedido enviado · as lentes começam a analisar');
  }
  function telaResumo() {
    const mes = S.mes, rs = S.resumos.find((z) => z.id === mes);
    let x = topoVolta('Resumo de ' + mesNome(mes));
    const reais = (v) => fmt(Math.round((+v || 0) * 100));
    const lista = (tit, itens, fn) => (itens && itens.length ? '<div><div class="st">' + tit + '</div><div class="card" style="padding:6px 14px">' +
      itens.map((i) => '<div style="padding:9px 0;border-bottom:1px solid var(--l);line-height:1.45">' + fn(i) + '</div>').join('').replace(/border-bottom:1px solid var\(--l\);(?!.*border-bottom)/, '') + '</div></div>' : '');
    if (!rs || rs.status === 'erro') {
      x += '<div class="card" style="padding:16px;line-height:1.5">' + ico('i-star', 22, 22, 'y') +
        '<p style="margin:8px 0 0">Quatro lentes de IA olham o seu mês: <b>economia</b>, <b>patrimônio</b>, <b>padrões</b> e uma <b>cética</b> que desconfia dos números. Um juiz final junta tudo num parecer: onde cortar, quanto guardar e a meta do próximo mês.</p>' +
        '<p class="m" style="font-size:13px;margin:8px 0 0">Os valores são calculados pelo app; a IA só interpreta. Leva alguns minutos e também chega no Telegram.</p>' +
        (rs ? '<p class="y" style="font-size:14px;margin:8px 0 0">Da última vez deu erro: ' + esc(rs.erro || 'sem detalhe') + '</p>' : '') + '</div>' +
        '<button class="btn p" data-a="pedirResumo">' + (rs ? 'Tentar de novo' : 'Gerar resumo de ' + mesNome(mes)) + '</button>';
      return x;
    }
    if (rs.status !== 'pronto') {
      return x + '<div class="card" style="padding:22px 16px;text-align:center;line-height:1.5"><div style="display:flex;justify-content:center;margin-bottom:10px">' + spinner + '</div><b>Analisando ' + mesNome(mes) + '...</b>' +
        '<div class="m" style="font-size:14px;margin-top:6px">As lentes estão lendo seus números. Pode sair desta tela; o parecer aparece aqui e no Telegram.</div></div>';
    }
    const res = rs.resultado || {}, p = res.parecer || {}, n = res.numeros || {};
    x += '<div class="card" style="padding:16px"><div class="row"><span class="lab">Nota do mês</span><b style="font-size:28px;color:var(--y)">' + esc(String(p.nota == null ? '?' : p.nota)) + '<span class="m" style="font-size:15px">/10</span></b></div>' +
      '<div style="font-size:17px;font-weight:700;margin:6px 0">' + esc(p.titulo || '') + '</div><div style="line-height:1.5">' + esc(p.veredito || '') + '</div></div>';
    x += '<div class="card" style="padding:4px 14px">' + [['Gasto', n.gasto], ['Receita', n.receita], ['Sobra', n.sobra]].map((k) => '<div class="lr" style="padding:9px 0"><span class="f m">' + k[0] + '</span><b>' + reais(k[1]) + '</b></div>').join('') +
      (n.mediaGastoAnteriores ? '<div class="lr" style="padding:9px 0"><span class="f m">Média de gasto antes</span><b>' + reais(n.mediaGastoAnteriores) + '</b></div>' : '') +
      (n.taxaPoupanca != null ? '<div class="lr" style="padding:9px 0"><span class="f m">Guardou da receita</span><b>' + Math.round(n.taxaPoupanca * 100) + '%</b></div>' : '') + '</div>';
    x += lista('Onde economizar', p.economizar, (e) => '<b>' + esc(e.acao) + '</b>' + (e.economiaMes ? ' <span class="y">~' + reais(e.economiaMes) + '/mês</span>' : '') + (e.porque ? '<div class="m" style="font-size:13px">' + esc(e.porque) + '</div>' : ''));
    x += lista('Patrimônio', p.patrimonio, (e) => '<b>' + esc(e.acao) + '</b>' + (e.valorMes ? ' <span class="y">' + reais(e.valorMes) + '/mês</span>' : '') + (e.porque ? '<div class="m" style="font-size:13px">' + esc(e.porque) + '</div>' : ''));
    x += lista('Destaques', p.destaques, (d) => esc(d));
    x += lista('Atenção', p.alertas, (d) => '<span class="y">' + esc(d) + '</span>');
    const meta = p.metaProximoMes;
    if (meta) x += '<div class="card" style="padding:14px 16px;line-height:1.5"><div class="lab">Meta do próximo mês</div>Gastar até <b>' + reais(meta.gastoMax) + '</b> e guardar <b>' + reais(meta.guardar) + '</b>' + (meta.foco ? '<div class="m" style="font-size:14px">' + esc(meta.foco) + '</div>' : '') + '</div>';
    const lentes = res.lentes || {};
    if (Object.keys(lentes).length) x += '<div class="m" style="font-size:13px;text-align:center">Lentes: ' + Object.keys(lentes).map((k) => esc(k) + ' ' + esc(String(lentes[k].nota == null ? '?' : lentes[k].nota))).join(' · ') + '</div>';
    x += '<button class="lk" style="align-self:center" data-a="pedirResumo">Refazer com os dados de agora</button>';
    return x;
  }

  // ---------- Notificações (Android: alarmes locais; web: aviso do dia com a aba aberta) ----------
  const notifAndroid = () => !!(window.AndroidPonte && window.AndroidPonte.agendarAvisos);
  function notifStatusTxt() {
    if (notifAndroid()) return 'Notificações no celular às 9h do dia do aviso e do vencimento.';
    if (!('Notification' in window)) return 'Este navegador não mostra notificações; os avisos ficam aqui e no Alfred.';
    if (Notification.permission === 'granted') return 'Notificações do navegador ligadas (com o app aberto). O Alfred avisa no Telegram toda manhã.';
    return '<button class="lk" data-a="ligarNotif">Ligar notificações do navegador</button> · o Alfred avisa no Telegram toda manhã.';
  }
  function pedirNotif(silencioso) {
    if (notifAndroid()) { if (window.AndroidPonte.pedirNotificacoes) window.AndroidPonte.pedirNotificacoes(); return; }
    if (!('Notification' in window) || Notification.permission !== 'default') { if (!silencioso) avisar(notifStatusTxt().replace(/<[^>]+>/g, '')); return; }
    Notification.requestPermission().then(() => { notifUltimo = ''; agendarNotif(); mudou(); });
  }
  let notifUltimo = '', tNotif = null;
  function agendarNotif() {
    if (DEMO || S.fase !== 'app' || !S.carregou) return;
    clearTimeout(tNotif);
    tNotif = setTimeout(() => {
      const h = hoje(), agora = Date.now();
      const em9h = (d) => new Date(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10), 9, 0, 0).getTime();
      if (notifAndroid()) {
        const lista = [];
        F.compromissos({ contas: S.contas, emprestimos: S.emps, agenda: S.agenda, de: h, ate: F.deDia(F.paraDia(h) + 35) }).filter((c) => !c.feito).forEach((c) => {
          const txt = (c.valor ? fmt(c.valor) + ' · ' : '') + SENTIDO[c.sentido];
          const antes = F.deDia(F.paraDia(c.data) - c.avisarDiasAntes);
          if (c.avisarDiasAntes > 0 && em9h(antes) > agora) lista.push({ id: c.tipo + c.id + c.data + 'a', titulo: c.titulo + ' ' + (c.avisarDiasAntes === 1 ? 'amanhã' : 'em ' + c.avisarDiasAntes + ' dias'), texto: txt, quando: em9h(antes) });
          if (em9h(c.data) > agora) lista.push({ id: c.tipo + c.id + c.data, titulo: c.titulo + ' hoje', texto: txt, quando: em9h(c.data) });
        });
        // o que já está atrasado ou vence hoje: um lembrete daqui a pouco, uma vez por dia
        const av = avisosHoje().filter((a) => a.dias <= 0);
        if (av.length && localStorage.getItem('fin-notif-dia') !== h) {
          lista.push({ id: 'resumo' + h, titulo: plural(av.length, 'aviso') + ' hoje', texto: av.slice(0, 3).map((a) => a.titulo).join(' · '), quando: agora + 5000 });
          localStorage.setItem('fin-notif-dia', h);
        }
        const json = JSON.stringify(lista.sort((a, b) => a.quando - b.quando).slice(0, 60));
        if (json !== notifUltimo) { notifUltimo = json; try { window.AndroidPonte.agendarAvisos(json); } catch (e) { console.warn('alarmes', e); } }
      } else if ('Notification' in window && Notification.permission === 'granted' && localStorage.getItem('fin-notif-dia') !== h) {
        const av = avisosHoje().filter((a) => a.dias <= 1);
        if (av.length) {
          try { new Notification('Financeiro · ' + plural(av.length, 'aviso'), { body: av.slice(0, 4).map((a) => a.titulo + ' ' + quandoAviso(a)).join('\n'), tag: 'fin-' + h }); } catch (e) { /* navegador sem suporte */ }
        }
        localStorage.setItem('fin-notif-dia', h);
      }
    }, 1500);
  }

  // =====================================================================================
  // ---------- Versão PC (tela larga): menu lateral, painel com gráficos, tabela, relatórios ----------
  // Mesmo app, mesmos dados e ações; só muda o desenho quando a janela tem 1100px ou mais.
  const ACOES_PC = {};
  const PC = window.matchMedia ? window.matchMedia('(min-width: 900px)') : { matches: false };
  const ehPC = () => !!PC.matches;
  if (PC.addEventListener) PC.addEventListener('change', () => { if (S.fase === 'app') render(); });
  // gráficos desenhados na largura real: ao redimensionar a janela, redesenha (com folga para não piscar)
  let tRedim = null, largVista = 0;
  window.addEventListener('resize', () => { clearTimeout(tRedim); tRedim = setTimeout(() => { if (S.fase === 'app' && ehPC() && Math.abs(innerWidth - largVista) > 24) render(); }, 180); });
  const duasColunas = () => innerWidth >= 1200;
  function largGrafico(lateral) {   // largura útil de um gráfico (px), igual à do cartão onde ele cai
    largVista = innerWidth;
    const t = $('#tela'), w = (t && t.clientWidth) || innerWidth - 240;
    const pad = innerWidth >= 1600 ? 80 : innerWidth >= 1200 ? 56 : 36, util = w - pad;
    const fr = innerWidth >= 2200 ? 0.75 : 2 / 3, col = duasColunas() ? (lateral ? (util - 16) * (1 - fr) : (util - 16) * fr) : util;
    return Math.max(300, Math.round(col - 36));
  }
  // paleta validada (dataviz) contra o cartão navy #0B1F3A: identidade das séries, em ordem fixa
  const CORES = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef'], COR_OUTROS = '#5b6b82';
  const COR_REC = '#338ced', COR_GASTO = '#e76624';
  const ABAS_PC = [['inicio', 'i-home', 'Painel'], ['patrimonio', 'i-brief', 'Patrimônio'], ['cartoes', 'i-cal', 'Cartões'], ['lancamentos', 'i-receipt', 'Lançamentos'], ['relatorios', 'i-book', 'Relatórios'],
    ['contas', 'i-cal', 'Contas'], ['emprestimos', 'i-hand', 'Empréstimos'], ['avisos', 'i-bell', 'Avisos e agenda'], ['resumo', 'i-star', 'Resumo com IA'], ['ajustes', 'i-gear', 'Ajustes']];
  function ladoHTML() {
    const nAv = avisosHoje().length;
    return '<div class="lado-logo"><span class="big y">R$</span><span>Financeiro</span></div>' +
      '<button class="btn p lado-novo" data-a="lancar">' + ico('i-plus', 18) + 'Novo lançamento</button>' +
      ABAS_PC.map((a) => '<button class="lado-it' + (S.aba === a[0] ? ' on' : '') + '" data-a="aba" data-v="' + a[0] + '" title="' + a[2] + '" aria-label="' + a[2] + '">' + ico(a[1], 19) + '<span>' + a[2] + '</span>' +
        (a[0] === 'avisos' && nAv ? '<span class="lado-n">' + nAv + '</span>' : '') + '</button>').join('') +
      '<div class="lado-pe m">' + esc((S.perfil && S.perfil.nome) || '') + (naFila() ? ' · ' + naFila() + ' na fila' : '') + '</div>';
  }
  let pc12 = false;
  function prepararPC() {
    document.body.classList.toggle('pc', ehPC());
    let lado = $('#lado');
    if (!ehPC()) { if (lado) lado.hidden = true; return false; }
    if (!lado) { lado = document.createElement('nav'); lado.id = 'lado'; lado.className = 'lado'; lado.setAttribute('aria-label', 'Menu'); $('#app').insertBefore(lado, $('#tela')); }
    lado.hidden = false; lado.innerHTML = ladoHTML();
    if (!pc12 && S.carregou && !DEMO) { pc12 = true; garantirDesde(F.somarMeses(mesAtual(), -10)); }   // 12 meses para gráficos e relatórios
    return true;
  }

  // ---- dica ao passar o mouse (um balão só, lido de data-dica) ----
  document.addEventListener('mousemove', (ev) => {
    const d = $('#dica') || (() => { const n = document.createElement('div'); n.id = 'dica'; n.className = 'dica'; n.hidden = true; document.body.appendChild(n); return n; })();
    const alvo = ev.target.closest && ev.target.closest('[data-dica]');
    if (!alvo) { d.hidden = true; return; }
    d.innerHTML = alvo.getAttribute('data-dica'); d.hidden = false;
    const x = Math.min(ev.clientX + 14, window.innerWidth - d.offsetWidth - 8), y = Math.max(8, ev.clientY - d.offsetHeight - 12);
    d.style.left = x + 'px'; d.style.top = y + 'px';
  });

  // ---- dados de apoio ----
  const despesas = (l) => l.filter((x) => x.tipo === 'despesa');
  function doMes(m) { return lancFiltrados().filter((l) => (l.data || '').slice(0, 7) === m); }
  function totaisMes(m) {
    const l = doMes(m);
    return { gasto: somar(despesas(l), (x) => x.valor), receita: somar(l.filter((x) => x.tipo === 'receita'), (x) => x.valor), n: l.filter((x) => x.tipo !== 'transferencia').length };
  }
  function porCategoria(lista) {
    const m = {}; despesas(lista).forEach((l) => { const k = l.categoria || 'outros'; m[k] = (m[k] || 0) + (l.valor || 0); });
    return Object.keys(m).map((k) => ({ id: k, nome: cat(k).nome, valor: m[k] })).sort((a, b) => b.valor - a.valor);
  }
  // cor segue a categoria (ordem do maior gasto dos 12 meses), nunca a posição no gráfico do mês
  function coresCategorias() {
    const ini = F.somarMeses(mesAtual(), -11);
    const ord = porCategoria(S.lanc.filter((l) => (l.data || '').slice(0, 7) >= ini)).map((c) => c.id);
    const mapa = {}; ord.forEach((id, i) => { mapa[id] = i < CORES.length ? CORES[i] : COR_OUTROS; }); return mapa;
  }
  const curto = (c) => { const r = (c || 0) / 100; return r >= 1000 ? (r / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' mil' : r.toLocaleString('pt-BR', { maximumFractionDigits: 0 }); };
  const MESES_C = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  const mesCurto = (m) => MESES_C[+m.slice(5, 7) - 1] + (m.slice(5, 7) === '01' ? '/' + m.slice(2, 4) : '');
  function escala(max) {   // topo "redondo" e 4 linhas de grade
    if (max <= 0) return { topo: 100, passo: 25 };
    const bruto = max / 4, p10 = Math.pow(10, Math.floor(Math.log10(bruto))), passo = [1, 2, 2.5, 5, 10].map((k) => k * p10).find((k) => k >= bruto);
    return { topo: passo * 4, passo: passo };
  }
  const legenda = (itens) => '<div class="leg">' + itens.map((i) => '<span><i style="background:' + i[1] + (i[2] ? ';background:none;border-top:2px dashed ' + i[1] + ';height:0;border-radius:0' : '') + '"></i>' + esc(i[0]) + '</span>').join('') + '</div>';

  // ---- gráfico 1: receita x gasto, 12 meses (barras agrupadas; clique escolhe o mês) ----
  function graficoMeses() {
    const ms = []; for (let k = 11; k >= 0; k--) ms.push(F.somarMeses(mesAtual(), -k));
    const t = ms.map(totaisMes), es = escala(Math.max.apply(null, t.map((x) => Math.max(x.gasto, x.receita)).concat(1)));
    const W = largGrafico(), H = Math.round(Math.min(300, Math.max(210, W * 0.28))), E = 44, B = 24, T = 8, larg = (W - E) / 12, bw = Math.min(26, (larg - 10) / 2);
    const y = (v) => T + (H - T - B) * (1 - v / es.topo);
    let g = '';
    for (let i = 0; i <= 4; i++) { const v = es.passo * i; g += '<line x1="' + E + '" x2="' + W + '" y1="' + y(v) + '" y2="' + y(v) + '" class="grade"/><text x="' + (E - 8) + '" y="' + (y(v) + 4) + '" class="eixo" text-anchor="end">' + curto(v) + '</text>'; }
    const barra = (x, v, cor) => { const h = Math.max(0, y(0) - y(v)); if (!h) return ''; const r = Math.min(4, h, bw / 2);
      return '<path d="M' + x + ',' + y(0) + 'v' + (-(h - r)) + 'q0,' + (-r) + ' ' + r + ',' + (-r) + 'h' + (bw - 2 * r) + 'q' + r + ',0 ' + r + ',' + r + 'v' + (h - r) + 'z" fill="' + cor + '"/>'; };
    ms.forEach((m, i) => {
      const cx = E + larg * i + larg / 2, s = t[i], sel = m === S.mes;
      g += '<g class="alvo" data-a="pcMes" data-v="' + m + '" data-dica="<b>' + mesTitulo(m) + '</b><br>Receita ' + fmt(s.receita) + '<br>Gasto ' + fmt(s.gasto) + '<br>Sobra ' + fmt(s.receita - s.gasto) + '">' +
        '<rect x="' + (E + larg * i + 2) + '" y="' + T + '" width="' + (larg - 4) + '" height="' + (H - T - B + 20) + '" class="' + (sel ? 'sel' : 'fundo') + '" rx="8"/>' +
        barra(cx - bw - 1, s.receita, COR_REC) + barra(cx + 1, s.gasto, COR_GASTO) +
        '<text x="' + cx + '" y="' + (H - 6) + '" class="eixo' + (sel ? ' forte' : '') + '" text-anchor="middle">' + mesCurto(m) + '</text></g>';
    });
    return '<div class="card gr"><div class="gr-top"><b>Receita x gasto · 12 meses</b>' + legenda([['Receita', COR_REC], ['Gasto', COR_GASTO]]) + '</div>' +
      '<svg viewBox="0 0 ' + W + ' ' + H + '" class="svg" role="img" aria-label="Receita e gasto por mês nos últimos 12 meses">' + g + '<line x1="' + E + '" x2="' + W + '" y1="' + y(0) + '" y2="' + y(0) + '" class="base"/></svg>' +
      '<div class="m gr-nota">Clique num mês para ver o painel dele.</div></div>';
  }

  // ---- gráfico 2: rosca por categoria (mês escolhido) ----
  function graficoRosca(lista, cores) {
    const cs = porCategoria(lista), total = somar(cs, (c) => c.valor);
    if (!total) return '<div class="card gr"><b>Por categoria</b><div class="m" style="padding:30px 0;text-align:center">Nenhum gasto neste mês.</div></div>';
    const top = cs.slice(0, 6), resto = cs.slice(6), itens = top.concat(resto.length ? [{ id: '_outros', nome: 'Outras (' + resto.length + ')', valor: somar(resto, (c) => c.valor) }] : []);
    const R = 80, r = 52, C = 100; let ang = -Math.PI / 2, g = '';
    const pt = (a, rr) => (C + rr * Math.cos(a)).toFixed(2) + ',' + (C + rr * Math.sin(a)).toFixed(2);
    itens.forEach((c) => {
      const fr = c.valor / total, a2 = ang + fr * Math.PI * 2, cor = c.id === '_outros' ? COR_OUTROS : (cores[c.id] || COR_OUTROS), big = fr > 0.5 ? 1 : 0;
      const d = fr >= 0.9999 ? 'M' + pt(-Math.PI / 2, R) + 'A' + R + ',' + R + ' 0 1 1 ' + pt(Math.PI * 1.5 - 0.0001, R) + 'L' + pt(Math.PI * 1.5 - 0.0001, r) + 'A' + r + ',' + r + ' 0 1 0 ' + pt(-Math.PI / 2, r) + 'Z'
        : 'M' + pt(ang, R) + 'A' + R + ',' + R + ' 0 ' + big + ' 1 ' + pt(a2, R) + 'L' + pt(a2, r) + 'A' + r + ',' + r + ' 0 ' + big + ' 0 ' + pt(ang, r) + 'Z';
      g += '<path d="' + d + '" fill="' + cor + '" class="fatia" data-dica="<b>' + esc(c.nome) + '</b><br>' + fmt(c.valor) + ' · ' + Math.round(fr * 100) + '%"/>';
      ang = a2;
    });
    return '<div class="card gr"><div class="gr-top"><b>Por categoria · ' + mesNome(S.mes) + '</b><button class="lk" data-a="aba" data-v="relatorios">relatórios</button></div><div class="rosca">' +
      '<svg viewBox="0 0 200 200" class="svg" style="max-width:200px" role="img" aria-label="Gasto por categoria">' + g +
      '<text x="100" y="96" text-anchor="middle" class="eixo">gasto</text><text x="100" y="116" text-anchor="middle" class="rosca-v">' + curto(total) + '</text></svg>' +
      '<div class="rosca-l">' + itens.map((c) => '<div class="lr"><i class="pt" style="background:' + (c.id === '_outros' ? COR_OUTROS : (cores[c.id] || COR_OUTROS)) + '"></i><span class="f">' + esc(c.nome) + '</span>' +
        '<span class="m">' + Math.round(c.valor / total * 100) + '%</span><b>' + fmt(c.valor) + '</b></div>').join('') + '</div></div></div>';
  }

  // ---- gráfico 3: gasto acumulado no mês x mês anterior x orçamento ----
  function graficoAcumulado() {
    const mes = S.mes, ant = F.somarMeses(mes, -1), orc = S.perfil.orcamentoMensal || 0;
    const dias = F.diasNoMes ? F.diasNoMes(mes) : new Date(+mes.slice(0, 4), +mes.slice(5, 7), 0).getDate();
    const ultimo = mes === mesAtual() ? +hoje().slice(8, 10) : dias;
    const acum = (m, n) => { const pd = new Array(32).fill(0); despesas(doMes(m)).forEach((l) => { pd[+l.data.slice(8, 10)] += l.valor || 0; }); const o = []; let s = 0; for (let d = 1; d <= n; d++) { s += pd[d]; o.push(s); } return o; };
    const a = acum(mes, ultimo), b = acum(ant, dias), es = escala(Math.max.apply(null, a.concat(b, [orc, 1])));
    const W = largGrafico(), H = Math.round(Math.min(290, Math.max(200, W * 0.26))), E = 44, B = 22, T = 10, x = (d) => E + (W - E - 10) * ((d - 1) / (dias - 1)), y = (v) => T + (H - T - B) * (1 - v / es.topo);
    const linha = (arr) => arr.map((v, i) => (i ? 'L' : 'M') + x(i + 1).toFixed(1) + ',' + y(v).toFixed(1)).join('');
    let g = '';
    for (let i = 0; i <= 4; i++) { const v = es.passo * i; g += '<line x1="' + E + '" x2="' + W + '" y1="' + y(v) + '" y2="' + y(v) + '" class="grade"/><text x="' + (E - 8) + '" y="' + (y(v) + 4) + '" class="eixo" text-anchor="end">' + curto(v) + '</text>'; }
    [1, 5, 10, 15, 20, 25, dias].forEach((d) => { g += '<text x="' + x(d) + '" y="' + (H - 4) + '" class="eixo" text-anchor="middle">' + d + '</text>'; });
    if (orc) g += '<line x1="' + E + '" x2="' + W + '" y1="' + y(orc) + '" y2="' + y(orc) + '" class="orc"/><text x="' + (W - 4) + '" y="' + (y(orc) - 6) + '" class="eixo" text-anchor="end">orçamento ' + curto(orc) + '</text>';
    g += '<path d="' + linha(b) + '" class="ln" stroke="' + COR_OUTROS + '" stroke-dasharray="5 4"/><path d="' + linha(a) + '" class="ln" stroke="' + COR_GASTO + '"/>';
    if (a.length) g += '<circle cx="' + x(a.length) + '" cy="' + y(a[a.length - 1]) + '" r="5" fill="' + COR_GASTO + '" stroke="#0B1F3A" stroke-width="2"/>';
    for (let d = 1; d <= dias; d++) {   // faixas invisíveis: o mouse lê o dia
      g += '<rect x="' + (x(d) - (W - E) / dias / 2) + '" y="' + T + '" width="' + ((W - E) / dias) + '" height="' + (H - T - B) + '" class="faixa" data-dica="<b>Dia ' + d + '</b>' +
        (d <= a.length ? '<br>' + mesNome(mes) + ': ' + fmt(a[d - 1]) : '') + '<br>' + mesNome(ant) + ': ' + fmt(b[d - 1] || 0) + (orc ? '<br>Orçamento: ' + fmt(orc) : '') + '"/>';
    }
    const projecao = F.projecaoMes({ lancamentos: lancFiltrados(), contas: S.contas, emprestimos: S.emps, agenda: S.agenda, cartoes: S.cartoes, dataHoje: hoje(), mes });
    return '<div class="card gr"><div class="gr-top"><b>Gasto acumulado no mês</b>' + legenda([[mesNome(mes), COR_GASTO], [mesNome(ant), COR_OUTROS, true]]) + '</div>' +
      '<svg viewBox="0 0 ' + W + ' ' + H + '" class="svg" role="img" aria-label="Gasto acumulado por dia">' + g + '</svg>' +
      (mes === mesAtual() ? '<div class="m gr-nota">Projeção com compromissos: entre <b style="color:var(--t)">' + fmt(projecao.minimo) + '</b> e <b style="color:var(--t)">' + fmt(projecao.maximo) + '</b>.</div>' : '') + '</div>';
  }

  // ---- gráfico 4: por forma de pagamento (barras horizontais, uma série) ----
  function graficoFormas(lista) {
    const m = {}; despesas(lista).forEach((l) => { const k = l.forma || '_'; m[k] = (m[k] || 0) + (l.valor || 0); });
    const ks = Object.keys(m).sort((a, b) => m[b] - m[a]), max = Math.max.apply(null, ks.map((k) => m[k]).concat(1)), total = somar(ks, (k) => m[k]);
    const nome = (k) => (k === '_' ? 'Não informado' : (FORMAS.find((f) => f[0] === k) || [k, k])[1]);
    return '<div class="card gr"><b>Forma de pagamento</b><div style="display:flex;flex-direction:column;gap:10px;margin-top:12px">' +
      (ks.length ? ks.map((k) => '<div data-dica="<b>' + esc(nome(k)) + '</b><br>' + fmt(m[k]) + ' · ' + Math.round(m[k] / total * 100) + '%"><div class="lr" style="padding:0 0 4px"><span class="f">' + esc(nome(k)) + '</span><b>' + fmt(m[k]) + '</b></div>' +
        '<div class="hbar"><span style="width:' + Math.max(1, m[k] / max * 100) + '%"></span></div></div>').join('') : '<div class="m">Sem gastos.</div>') + '</div></div>';
  }

  // ---- Painel ----
  function telaPainel() {
    const mes = S.mes, ma = mesAtual(), h = hoje(), orc = S.perfil.orcamentoMensal || 0;
    const r = F.resumoDoMes({ lancamentos: lancFiltrados(), contas: S.contas, emprestimos: S.emps, mes: mes, dataHoje: h, orcamento: orc });
    const tm = totaisMes(mes), ta = totaisMes(F.somarMeses(mes, -1)), lista = doMes(mes), cores = coresCategorias();
    const sobra = tm.receita - tm.gasto, dif = tm.gasto - ta.gasto;
    const kpi = (rot, val, sub, cls) => '<div class="card kpi"><div class="lab">' + rot + '</div><div class="kpi-v' + (cls || '') + '">' + val + '</div><div class="m kpi-s">' + (sub || '&nbsp;') + '</div></div>';
    const abertas = r.contas.proximas || [], vencidas = abertas.filter((c) => c.status === 'vencida').length;
    let x = '<div class="pc-top"><div><div class="m" style="font-size:13px">Painel</div><h1>' + mesTitulo(mes) + '</h1></div><div class="pc-acoes">' +
      '<button class="seta" data-a="mes" data-v="-1" aria-label="Mês anterior">' + ico('i-back', 18) + '</button>' +
      '<button class="seta" data-a="mes" data-v="1" aria-label="Próximo mês"' + (mes >= ma ? ' disabled' : '') + '>' + ico('i-next', 18) + '</button>' +
      (mes !== ma ? '<button class="chip" data-a="pcMes" data-v="' + ma + '">Mês atual</button>' : '') +
      seletorAmbito() + '<button class="chip" data-a="exportar">' + ico('i-dl', 15) + ' CSV</button></div></div>';
    x += '<div class="kpis">' +
      kpi('Gasto', fmt(tm.gasto), ta.gasto ? (dif <= 0 ? '↓ ' + fmt(-dif) : '↑ ' + fmt(dif)) + ' vs ' + mesNome(F.somarMeses(mes, -1)) : plural(tm.n, 'lançamento')) +
      kpi('Receita', fmt(tm.receita), tm.receita ? '' : 'lance as entradas para ver a sobra') +
      kpi('Sobra', fmt(sobra), tm.receita ? 'guardou ' + Math.round(sobra / tm.receita * 100) + '% da receita' : '', sobra < 0 ? ' y' : '') +
      kpi('Orçamento', orc ? Math.round(tm.gasto / orc * 100) + '%' : '-', orc ? 'de ' + fmt(orc) + (tm.gasto > orc ? ' · <span class="y">estourou ' + fmt(tm.gasto - orc) + '</span>' : ' · resta ' + fmt(orc - tm.gasto)) : '<button class="lk" data-a="aba" data-v="ajustes">definir orçamento</button>', orc && tm.gasto > orc ? ' y' : '') +
      kpi('A receber', fmt(r.aReceber.total), r.aReceber.pessoas ? 'de ' + plural(r.aReceber.pessoas, 'pessoa') : 'ninguém deve') +
      kpi('Contas do mês', String(abertas.length), vencidas ? '<span class="y">' + plural(vencidas, 'vencida') + '</span>' : abertas.length ? 'em aberto' : 'tudo pago') + '</div>';
    const proj = F.projecaoMes({ lancamentos: lancFiltrados(), contas: S.contas, emprestimos: S.emps, agenda: S.agenda, cartoes: S.cartoes, dataHoje: h, mes });
    const prev = F.previsaoMes({ lancamentos: lancFiltrados(), contas: S.contas, emprestimos: S.emps, agenda: S.agenda, cartoes: S.cartoes, dataHoje: h, mes });
    const patrimonioAtual = F.patrimonio({ contas: S.patrimonio, emprestimos: S.emps, dataHoje: h });
    const patrimonioAnterior = S.patrimonioHist.find((x) => x.id === F.somarMeses(ma, -1));
    const variacaoPatrimonio = patrimonioAnterior ? patrimonioAtual.liquido - patrimonioAnterior.liquido : null;
    x += '<div class="kpis"><div class="card kpi"><div class="lab">Projeção do mês</div><div class="kpi-v">≈ R$ ' + curto(proj.projetado) + '</div><div class="m kpi-s">entre ' + curto(proj.minimo) + ' e ' + curto(proj.maximo) + ' · ritmo + contas a vencer</div></div>' +
      '<div class="card kpi"><div class="lab">Previsão do mês</div><div class="kpi-v">' + fmt(prev.saldo) + '</div><div class="m kpi-s">inclui valores esperados e a pagar</div></div>' +
      '<div class="card kpi"><div class="lab">Patrimônio líquido</div><div class="kpi-v">' + fmt(patrimonioAtual.liquido) + '</div><div class="m kpi-s">' + (variacaoPatrimonio == null ? '' : 'variação ' + (variacaoPatrimonio >= 0 ? '+' : '') + fmt(variacaoPatrimonio) + ' vs mês passado · ') + plural(S.patrimonio.length, 'conta') + ' · ' + plural(S.patrimonio.filter((c) => c.meta > 0).length, 'meta') + ' · <button class="lk" data-a="aba" data-v="patrimonio">ver patrimônio</button></div></div></div>';
    const orcs = cats().filter((c) => c.orcamento > 0).map((c) => ({ c, gasto: somar(despesas(lista).filter((l) => l.categoria === c.id), (l) => l.valor) })).filter((x) => x.gasto || x.c.orcamento);
    if (orcs.length) x += '<div class="card gr"><b>Orçamentos</b>' + orcs.map((x) => '<div class="row" style="margin-top:8px"><span>' + esc(x.c.nome) + '</span><span>' + fmt(x.gasto) + ' / ' + fmt(x.c.orcamento) + '</span></div><div class="bar"><i style="width:' + Math.min(100, Math.round(x.gasto / x.c.orcamento * 100)) + '%"></i></div>').join('') + '</div>';
    // coluna lateral: avisos, resumo IA, maiores gastos
    const av = avisosHoje().slice(0, 6), rs = S.resumos.find((z) => z.id === mes);
    const maiores = {}; despesas(lista).forEach((l) => { const k = (l.descricao || '-').trim().toLowerCase(); maiores[k] = maiores[k] || { n: 0, v: 0, d: l.descricao || '-' }; maiores[k].n++; maiores[k].v += l.valor || 0; });
    const top = Object.keys(maiores).map((k) => maiores[k]).sort((a, b) => b.v - a.v).slice(0, 7);
    const lado = '<div class="card gr"><div class="gr-top"><b>Avisos</b><button class="lk" data-a="aba" data-v="avisos">agenda</button></div>' +
      (av.length ? av.map(linhaAviso).join('') : '<div class="m" style="padding:8px 0">Nada vencendo agora.</div>') + '</div>' +
      '<button class="card gr pc-ia" data-a="aba" data-v="resumo"><span style="display:flex;color:var(--y)">' + ico('i-star', 22) + '</span><span style="flex:1;text-align:left"><b>Resumo de ' + mesNome(mes) + ' com IA</b><br><span class="m" style="font-size:13px">' +
      (!rs ? 'Onde economizar e quanto guardar' : rs.status === 'pronto' ? 'Nota ' + ((rs.resultado && rs.resultado.parecer && rs.resultado.parecer.nota) || '?') + '/10 · ver parecer' : rs.status === 'erro' ? 'Deu erro · tentar de novo' : 'Analisando...') + '</span></span>' + ico('i-next', 16, 16, 'm') + '</button>' +
      '<div class="card gr"><b>Onde o dinheiro foi</b>' + (top.length ? top.map((t) => '<div class="lr" style="padding:8px 0"><span class="f" style="text-transform:capitalize">' + esc(t.d) + '</span><span class="m">' + t.n + '×</span><b>' + fmt(t.v) + '</b></div>').join('') : '<div class="m" style="padding:8px 0">Sem gastos.</div>') + '</div>';
    x += '<div class="g2"><div class="col">' + graficoMeses() + graficoAcumulado() + '</div><div class="col">' + lado + '</div></div>';
    x += '<div class="g2"><div class="col">' + graficoRosca(lista, cores) + '</div><div class="col">' + graficoFormas(lista) + '</div></div>';
    const ult = ordenar(lista).slice(0, 8);
    x += '<div class="card gr"><div class="gr-top"><b>Últimos lançamentos</b><button class="lk" data-a="aba" data-v="lancamentos">ver todos</button></div>' +
      (ult.length ? tabelaLanc(ult, false) : '<div class="m" style="padding:8px 0">Nenhum lançamento em ' + mesNome(mes) + '.</div>') + '</div>';
    return x;
  }

  // ---- Lançamentos: tabela com filtros, ordenação e ações em lote ----
  S.tb = { q: '', periodo: 'mes', tipo: 'todos', cat: '', forma: '', ord: 'data', dir: -1, sel: {}, lim: 200 };
  function filtrados() {
    const t = S.tb, ma = S.mes, q = t.q.trim().toLowerCase();
    const de = t.periodo === 'mes' ? ma + '-01' : t.periodo === '3m' ? F.somarMeses(ma, -2) + '-01' : t.periodo === '12m' ? F.somarMeses(ma, -11) + '-01' : '0000';
    const ate = t.periodo === 'tudo' ? '9999' : ma + '-31';
    let l = lancFiltrados().filter((x) => x.data >= de && x.data <= ate &&
      (t.tipo === 'todos' || (t.tipo === 'receita' ? x.tipo === 'receita' : x.tipo === 'despesa')) &&
      (!t.cat || (x.categoria || 'outros') === t.cat) && (!t.forma || (x.forma || '_') === t.forma) &&
      (!q || ((x.descricao || '') + ' ' + cat(x.categoria).nome + ' ' + (x.valor / 100).toFixed(2).replace('.', ',')).toLowerCase().indexOf(q) >= 0));
    const k = t.ord, d = t.dir;
    const val = (x) => (k === 'valor' ? x.valor || 0 : k === 'cat' ? cat(x.categoria).nome : k === 'desc' ? (x.descricao || '').toLowerCase() : k === 'forma' ? x.forma || '' : x.data + tsMs(x.criadoEm));
    return l.sort((a, b) => { const va = val(a), vb = val(b); return (va < vb ? -1 : va > vb ? 1 : 0) * d; });
  }
  function tabelaLanc(l, comSel) {
    const t = S.tb, col = (k, n, cls) => (comSel ? '<th class="' + (cls || '') + '"><button data-a="tbOrd" data-v="' + k + '">' + n + (t.ord === k ? (t.dir < 0 ? ' ↓' : ' ↑') : '') + '</button></th>' : '<th class="' + (cls || '') + '">' + n + '</th>');
    return '<div class="tb-w"><table class="tb"><thead><tr>' + (comSel ? '<th class="ck"><button data-a="tbTodos" class="cx' + (l.length && l.every((x) => t.sel[x.id]) ? ' on' : '') + '" aria-label="Selecionar todos"></button></th>' : '') +
      col('data', 'Data') + col('desc', 'Descrição') + col('cat', 'Categoria') + col('forma', 'Forma') + '<th>Origem</th>' + col('valor', 'Valor', 'num') + '</tr></thead><tbody>' +
      l.map((x) => '<tr data-a="editarLanc" data-id="' + esc(x.id) + '" class="' + (t.sel[x.id] && comSel ? 'sel ' : '') + (x.tipo === 'transferencia' ? 'trans' : '') + '">' +
        (comSel ? '<td class="ck"><button data-a="tbSel" data-id="' + esc(x.id) + '" class="cx' + (t.sel[x.id] ? ' on' : '') + '" aria-label="Selecionar"></button></td>' : '') +
        '<td>' + dataBR(x.data).slice(0, 5) + '<span class="m">/' + x.data.slice(2, 4) + '</span></td><td class="desc">' + esc(x.descricao || '(sem descrição)') + (x._pend ? ' <span class="m">· na fila</span>' : '') + '</td>' +
        '<td>' + esc(cat(x.categoria).nome) + '</td><td class="m">' + esc(rotForma(x.forma) || '-') + '</td><td class="m">' + esc(origemTxt(x.origem) || 'app') + '</td>' +
        '<td class="num' + (x.tipo === 'receita' ? ' rec' : x.tipo === 'transferencia' ? ' m' : '') + '">' + (x.tipo === 'receita' ? '+ ' : x.tipo === 'transferencia' ? '↔ ' : '') + fmt(x.valor) + '</td></tr>').join('') + '</tbody></table></div>';
  }
  function telaTabela() {
    const t = S.tb, l = filtrados(), sel = l.filter((x) => t.sel[x.id]);
    const opt = (v, n, atual) => '<option value="' + esc(v) + '"' + (v === atual ? ' selected' : '') + '>' + esc(n) + '</option>';
    const g = somar(despesas(l), (x) => x.valor), rc = somar(l.filter((x) => x.tipo === 'receita'), (x) => x.valor);
    let x = '<div class="pc-top"><div><div class="m" style="font-size:13px">Lançamentos</div><h1>' + (t.periodo === 'mes' ? mesTitulo(S.mes) : t.periodo === 'tudo' ? 'Tudo carregado' : t.periodo === '3m' ? '3 meses até ' + mesNome(S.mes) : '12 meses até ' + mesNome(S.mes)) + '</h1></div>' +
      '<div class="pc-acoes"><button class="seta" data-a="mes" data-v="-1" aria-label="Mês anterior">' + ico('i-back', 18) + '</button><button class="seta" data-a="mes" data-v="1" aria-label="Próximo mês"' + (S.mes >= mesAtual() ? ' disabled' : '') + '>' + ico('i-next', 18) + '</button>' +
      '<button class="chip" data-a="tbCsv">' + ico('i-dl', 15) + ' CSV do filtro</button><button class="btn p" style="padding:10px 18px;width:auto" data-a="lancar">' + ico('i-plus', 16) + ' Novo</button></div></div>';
    x += '<div class="filtros"><input id="tb-q" class="in fi" data-tb="q" placeholder="Buscar descrição, categoria ou valor" value="' + esc(t.q) + '" autocomplete="off">' +
      '<select class="fi" data-tb="periodo">' + opt('mes', 'Mês', t.periodo) + opt('3m', '3 meses', t.periodo) + opt('12m', '12 meses', t.periodo) + opt('tudo', 'Tudo carregado', t.periodo) + '</select>' +
      '<select class="fi" data-tb="tipo">' + opt('todos', 'Gastos e receitas', t.tipo) + opt('despesa', 'Só gastos', t.tipo) + opt('receita', 'Só receitas', t.tipo) + '</select>' +
      '<select class="fi" data-tb="cat">' + opt('', 'Todas as categorias', t.cat) + cats().map((c) => opt(c.id, c.nome, t.cat)).join('') + '</select>' +
      '<select class="fi" data-tb="forma">' + opt('', 'Toda forma', t.forma) + FORMAS.map((f) => opt(f[0], f[1], t.forma)).join('') + opt('_', 'Não informada', t.forma) + '</select>' + seletorAmbito() +
      (t.q || t.cat || t.forma || t.tipo !== 'todos' ? '<button class="lk" data-a="tbLimpar">limpar filtros</button>' : '') + '</div>';
    x += '<div class="tb-tot"><span>' + plural(l.length, 'lançamento') + '</span><span>Gastos <b>' + fmt(g) + '</b></span><span>Receitas <b style="color:' + COR_REC + '">' + fmt(rc) + '</b></span><span>Saldo <b>' + fmt(rc - g) + '</b></span>' +
      (S.desde > '0000' && t.periodo !== 'mes' ? '<button class="lk" data-a="maisMeses">carregar mês mais antigo</button>' : '') + '</div>';
    if (sel.length) {
      x += '<div class="lote"><b>' + plural(sel.length, 'selecionado') + '</b><span class="m">· ' + fmt(somar(sel, (z) => z.valor)) + '</span>' +
        '<select class="fi" id="tb-mover" data-tb="mover"><option value="">Mudar categoria para...</option>' + cats().map((c) => opt(c.id, c.nome, '')).join('') + '</select>' +
        '<button class="chip" data-a="tbApagar">' + ico('i-trash', 15) + ' Apagar</button><button class="lk" data-a="tbNada">desmarcar</button></div>';
    }
    x += '<div class="card gr" style="padding:6px 0">' + (l.length ? tabelaLanc(l.slice(0, t.lim), true) +
      (l.length > t.lim ? '<div style="text-align:center;padding:10px"><button class="lk" data-a="tbMais">mostrar mais ' + Math.min(200, l.length - t.lim) + '</button></div>' : '')
      : '<div class="m" style="padding:28px;text-align:center">Nada com esses filtros.</div>') + '</div>';
    return x;
  }

  // ---- Relatórios: categoria x mês, maiores despesas recorrentes ----
  function telaRelatorios() {
    const mesParcial = S.mes === mesAtual(), mesFim = S.mes;
    const ms = []; for (let k = 5; k >= 0; k--) ms.push(F.somarMeses(mesFim, -k));
    const cores = coresCategorias(), mapa = {}, tot = ms.map(() => 0), rec = ms.map((m) => totaisMes(m).receita);
    ms.forEach((m, i) => porCategoria(doMes(m)).forEach((c) => { mapa[c.id] = mapa[c.id] || ms.map(() => 0); mapa[c.id][i] = c.valor; tot[i] += c.valor; }));
    const indiceCompleto = ms.length - (mesParcial ? 2 : 1);
    const nm = Math.max(1, ms.slice(0, indiceCompleto + 1).filter((m, i) => tot[i] || rec[i]).length);   // média de meses completos
    const linhas = Object.keys(mapa).map((id) => ({ id: id, v: mapa[id], soma: somar(mapa[id], (z) => z) })).sort((a, b) => b.soma - a.soma);
    const maxCel = Math.max.apply(null, linhas.map((l) => Math.max.apply(null, l.v)).concat(1));
    const varTxt = (v) => { const ult = v[indiceCompleto], ant = v.slice(0, indiceCompleto).filter((z) => z), media = ant.length ? somar(ant, (z) => z) / ant.length : 0;
      if (!media) return '<span class="m">-</span>'; const p = Math.round((ult - media) / media * 100);
      return p > 10 ? '<span class="y">▲ ' + p + '%</span>' : p < -10 ? '<span style="color:var(--m)">▲ ' + (-p) + '%</span>' : '<span class="m">Éˆ</span>'; };
    let x = '<div class="pc-top"><div><div class="m" style="font-size:13px">Relatórios</div><h1>6 meses até ' + mesTitulo(mesFim) + (mesParcial ? ' · mês atual parcial' : '') + '</h1></div><div class="pc-acoes">' +
      '<button class="seta" data-a="mes" data-v="-1" aria-label="Mês anterior">' + ico('i-back', 18) + '</button><button class="seta" data-a="mes" data-v="1" aria-label="Próximo mês"' + (S.mes >= mesAtual() ? ' disabled' : '') + '>' + ico('i-next', 18) + '</button>' + seletorAmbito() + '</div></div>';
    x += '<div class="card gr" style="padding:6px 0"><div class="tb-w"><table class="tb rel"><thead><tr><th>Categoria</th><th class="num">Limite</th>' + ms.map((m) => '<th class="num">' + mesCurto(m) + (mesParcial && m === S.mes ? ' parcial' : '') + '</th>').join('') + '<th class="num">Média</th><th class="num">Último x média</th></tr></thead><tbody>' +
      linhas.map((l) => '<tr data-a="pcCat" data-v="' + esc(l.id) + '"><td><i class="pt" style="background:' + (cores[l.id] || COR_OUTROS) + '"></i>' + esc(cat(l.id).nome) + '</td>' +
        '<td class="num">' + (cat(l.id).orcamento ? fmt(cat(l.id).orcamento) : '<span class="m">-</span>') + '</td>' +
        l.v.map((v, i) => '<td class="num" data-dica="<b>' + esc(cat(l.id).nome) + '</b> · ' + mesTitulo(ms[i]) + '<br>' + fmt(v) + '"><span class="calor" style="background:rgba(231,102,36,' + (v ? (0.08 + 0.42 * v / maxCel).toFixed(2) : 0) + ')">' + (v ? fmt(v) : '<span class="m">-</span>') + '</span></td>').join('') +
        '<td class="num m">' + fmt(Math.round(somar(l.v.slice(0, indiceCompleto + 1), (z) => z) / nm)) + '</td><td class="num">' + varTxt(l.v) + '</td></tr>').join('') +
      '<tr class="tot"><td>Total gasto</td><td></td>' + tot.map((v) => '<td class="num">' + fmt(v) + '</td>').join('') + '<td class="num">' + fmt(Math.round(somar(tot.slice(0, indiceCompleto + 1), (z) => z) / nm)) + '</td><td class="num">' + varTxt(tot) + '</td></tr>' +
      '<tr class="tot"><td>Receita</td><td></td>' + rec.map((v) => '<td class="num" style="color:' + COR_REC + '">' + fmt(v) + '</td>').join('') + '<td class="num">' + fmt(Math.round(somar(rec.slice(0, indiceCompleto + 1), (z) => z) / nm)) + '</td><td></td></tr>' +
      '<tr class="tot"><td>Sobra</td><td></td>' + rec.map((v, i) => '<td class="num' + (v - tot[i] < 0 ? ' y' : '') + '">' + fmt(v - tot[i]) + '</td>').join('') + '<td class="num">' + fmt(Math.round((somar(rec.slice(0, indiceCompleto + 1), (z) => z) - somar(tot.slice(0, indiceCompleto + 1), (z) => z)) / nm)) + '</td><td></td></tr>' +
      '</tbody></table></div><div class="m gr-nota" style="padding:8px 16px">Clique numa categoria para ver os lançamentos dela. A cor de fundo mostra o tamanho do gasto.</div></div>';
    // gastos recorrentes: mesma descrição em vários meses (assinaturas, hábitos)
    const rep = {}; lancFiltrados().filter((l) => l.tipo === 'despesa' && l.data >= ms[0] + '-01' && l.data <= mesFim + '-31').forEach((l) => {
      const k = (l.descricao || '').trim().toLowerCase(); if (!k) return; rep[k] = rep[k] || { d: l.descricao, n: 0, v: 0, meses: {} }; rep[k].n++; rep[k].v += l.valor || 0; rep[k].meses[l.data.slice(0, 7)] = 1; });
    const recorr = Object.keys(rep).map((k) => rep[k]).filter((r) => Object.keys(r.meses).length >= 3).sort((a, b) => b.v - a.v).slice(0, 15);
    x += '<div class="card gr"><div class="gr-top"><b>Gastos que se repetem</b><span class="m" style="font-size:13px">mesma descrição em 3 meses ou mais: assinaturas e hábitos</span></div>' +
      (recorr.length ? '<div class="tb-w"><table class="tb"><thead><tr><th>Descrição</th><th class="num">Vezes</th><th class="num">Meses</th><th class="num">Média por vez</th><th class="num">Por mês</th><th class="num">Total no período</th></tr></thead><tbody>' +
        recorr.map((r) => '<tr data-a="pcBusca" data-v="' + esc(r.d) + '"><td class="desc" style="text-transform:capitalize">' + esc(r.d) + '</td><td class="num">' + r.n + '</td><td class="num">' + Object.keys(r.meses).length + '</td><td class="num">' + fmt(Math.round(r.v / r.n)) + '</td><td class="num">' + fmt(Math.round(r.v / nm)) + '</td><td class="num"><b>' + fmt(r.v) + '</b></td></tr>').join('') + '</tbody></table></div>'
        : '<div class="m" style="padding:10px 0">Ainda não há gastos repetidos em 3 meses.</div>') + '</div>';
    return x;
  }
  function filtrarTabela(muda) { Object.assign(S.tb, { sel: {}, lim: 200 }, muda); irAba('lancamentos'); }
  // filtros da tabela: digitar/mudar redesenha (o trocar() mantém o foco no campo)
  document.addEventListener('input', (ev) => { const el = ev.target; if (el.dataset && el.dataset.tb === 'q') { S.tb.q = el.value; S.tb.lim = 200; render(); } });
  document.addEventListener('change', (ev) => {
    const el = ev.target, k = el.dataset && el.dataset.tb; if (!k || k === 'q') return;
    if (k === 'mover') {
      const ids = Object.keys(S.tb.sel).filter((id) => S.tb.sel[id]); if (!el.value || !ids.length) return;
      gravar(ids.map((id) => ({ op: 'update', p: 'lancamentos/' + id, d: { categoria: el.value, atualizadoEm: TS() } })));
      avisar(plural(ids.length, 'lançamento') + ' em ' + cat(el.value).nome); S.tb.sel = {}; render(); return;
    }
    S.tb[k] = el.value; S.tb.sel = {}; S.tb.lim = 200; render();
  });
  Object.assign(ACOES_PC, {
    pcMes: (el) => { S.mes = el.dataset.v; garantirDesde(S.mes); render(); },
    pcCat: (el) => filtrarTabela({ cat: el.dataset.v, periodo: 'mes', q: '', forma: '', tipo: 'todos' }),
    pcBusca: (el) => filtrarTabela({ q: el.dataset.v, periodo: '12m', cat: '', forma: '', tipo: 'todos' }),
    tbOrd: (el) => { const k = el.dataset.v; S.tb.dir = S.tb.ord === k ? -S.tb.dir : (k === 'data' || k === 'valor' ? -1 : 1); S.tb.ord = k; render(); },
    tbSel: (el, m, ev) => { if (ev) ev.stopPropagation(); const id = el.dataset.id; S.tb.sel[id] = !S.tb.sel[id]; render(); },
    tbTodos: () => { const l = filtrados().slice(0, S.tb.lim), todos = l.every((x) => S.tb.sel[x.id]); S.tb.sel = {}; if (!todos) l.forEach((x) => { S.tb.sel[x.id] = true; }); render(); },
    tbNada: () => { S.tb.sel = {}; render(); },
    tbLimpar: () => { Object.assign(S.tb, { q: '', tipo: 'todos', cat: '', forma: '', sel: {} }); render(); },
    tbMais: () => { S.tb.lim += 200; render(); },
    tbApagar: async () => {
      const ids = Object.keys(S.tb.sel).filter((id) => S.tb.sel[id]); if (!ids.length) return;
      const tot = somar(S.lanc.filter((l) => S.tb.sel[l.id]), (l) => l.valor);
      if (!(await perguntar('Apagar ' + plural(ids.length, 'lançamento') + '?', 'Somam ' + fmt(tot) + '. Não dá para desfazer.', 'Apagar', true))) return;
      for (let i = 0; i < ids.length; i += 400) if (!await gravar(ids.slice(i, i + 400).map((id) => ({ op: 'delete', p: 'lancamentos/' + id })))) return;
      S.tb.sel = {}; avisar(plural(ids.length, 'lançamento') + ' apagado' + (ids.length === 1 ? '' : 's'));
    },
    tbCsv: () => {
      const l = filtrados(), cel = (v) => { const s = String(v == null ? '' : v); return /[;"\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
      salvarArquivo('﻿' + ['data;tipo;descricao;categoria;forma;valor'].concat(l.map((z) => [z.data, z.tipo, z.descricao || '', cat(z.categoria).nome, z.forma || '', ((z.valor || 0) / 100).toFixed(2).replace('.', ',')].map(cel).join(';'))).join('\r\n'),
        'lancamentos-' + hoje() + '.csv', 'text/csv');
      avisar(plural(l.length, 'lançamento') + ' no CSV');
    }
  });
  // =====================================================================================

  const TELAS = { lancamentos: telaTabela, relatorios: telaRelatorios, resumo: telaResumo, avisos: telaAvisos, inicio: telaInicio, pendentes: telaPendentes, historico: telaHistorico, emprestimos: telaEmprestimos, emprestimo: telaEmprestimo, contas: telaContas, ajustes: telaAjustes, patrimonio: telaPatrimonio, cartoes: telaCartoes };

  // =====================================================================
  // Modais
  // =====================================================================

  // ---------- Lançar ----------
  function modalLancar() {
    abrir({ tipo: 'lancar', st: { tipo: 'despesa', texto: '', erro: '' },
      html: (m) => {
        const st = m.st;
        return '<div class="top"><h1>Novo lançamento</h1><button class="seta" data-a="fechar" aria-label="Fechar">' + ico('i-x', 18) + '</button></div>' +
          '<div class="seg s3"><button class="' + (st.tipo === 'despesa' ? 'on' : '') + '" data-a="tipo" data-v="despesa">Gasto</button><button class="' + (st.tipo === 'receita' ? 'on' : '') + '" data-a="tipo" data-v="receita">Receita</button><button class="' + (st.tipo === 'transferencia' ? 'on' : '') + '" data-a="tipo" data-v="transferencia">Transferência</button></div>' +
          '<div class="caixa"><textarea id="lz-texto" data-st="texto" rows="2" enterkeyhint="send" autocomplete="off" placeholder="' + (st.tipo === 'receita' ? 'recebi 1200 do cliente' : 'almoço 42 no cartão') + '">' + esc(st.texto) + '</textarea>' +
          '<div class="row"><span class="' + (st.erro ? 'y' : 'm') + '" style="font-size:13px' + (st.erro ? ';font-weight:600' : '') + '">' + esc(st.erro || 'Escreva do seu jeito. O app separa valor e categoria.') + '</span>' +
          '<button class="enviar" data-a="enviarTexto" aria-label="Enviar">' + ico('i-send', 22) + '</button></div></div>' +
          '<div class="lab" style="text-align:center;margin-top:auto">ou fale ou fotografe</div>' +
          '<div class="capt"><div class="card" data-a="camera" role="button"><div class="cam">' + ico('i-cam', 32) + '</div><div><div class="nome">Câmera</div><div class="sub">foto da nota</div></div>' +
          '<div class="pdf"><button class="lk" data-a="arquivo">PDF ou galeria</button></div></div>' +
          '<div class="card mic" id="mic" role="button" aria-label="Segure para gravar"><div class="micb">' + ico('i-mic', 44) + '</div><div><div class="nome" id="mic-nome">Microfone</div><div class="sub" id="mic-sub">segure para gravar</div></div></div></div>' +
          '<div class="m" style="display:flex;align-items:center;justify-content:center;gap:10px;font-size:14px;margin-top:6px">' + ico('i-tg', 18) + ' Também funciona pelo Telegram</div>';
      },
      acoes: {
        tipo: (el, m) => { m.st.tipo = el.dataset.v; desenhar(m); },
        enviarTexto: (el, m) => enviarTexto(m),
        camera: () => $('#inp-cam').click(),
        arquivo: () => $('#inp-arq').click()
      },
      aoFechar: () => { if (G.ativo) pararGravacao(true); }
    });
  }
  function enviarTexto(m) {
    const st = m.st, txt = String(st.texto || '').trim();
    if (!txt) { st.erro = 'Escreva algo como: almoço 42 no cartão'; desenhar(m); return; }
    const r = F.interpretarTexto(txt, cats(), hoje());
    if (!r) { st.erro = 'Não achei um valor. Ex.: almoço 42 no cartão'; desenhar(m); return; }
    if (r.tipo !== st.tipo) { r.tipo = st.tipo; if (r.confianca < 0.9) r.categoria = st.tipo === 'receita' ? 'renda' : 'outros'; }
    if (st.erro) { st.erro = ''; desenhar(m); }
    if (st.tipo === 'transferencia') r.tipo = 'transferencia';
    modalConfirmar(Object.assign(r, { modo: 'texto', frase: txt, fraseRot: 'Você escreveu', origemTxt: 'Texto', depois: () => fechar(m) }));
  }

  // ---------- Confirmar / editar lançamento ----------
  function modalConfirmar(o) {
    abrir({ tipo: 'confirmar', o: o, redesenha: ['categoria', 'data', 'forma'],
      st: { tipo: o.tipo || 'despesa', valor: valorInput(o.valor), descricao: o.descricao || '', categoria: o.categoria || 'outros', data: okData(o.data) ? o.data : hoje(), forma: o.forma || '', ambito: o.ambito || localStorage.getItem('fin-ambito-ultimo') || 'pessoal', de: o.de || '', para: o.para || '', subtipo: o.subtipo || 'entre_contas', cartaoId: o.cartaoId || (S.cartoes.length === 1 ? S.cartoes[0].id : '') },
      html: (m) => {
        const st = m.st, ed = o.modo === 'editar';
        const opcCat = cats().concat(cats().some((c) => c.id === st.categoria) ? [] : [cat(st.categoria)])
          .map((c) => '<option value="' + esc(c.id) + '"' + (c.id === st.categoria ? ' selected' : '') + '>' + esc(c.nome) + '</option>').join('');
        const opcForma = '<option value="">—</option>' + FORMAS.map((f) => '<option value="' + f[0] + '"' + (f[0] === st.forma ? ' selected' : '') + '>' + f[1] + '</option>').join('');
        const pen = '<svg class="pen"><use href="#i-edit"/></svg>';
        const chips = catsDoTipo(st.tipo);
        if (!chips.some((c) => c.id === st.categoria)) chips.unshift(cat(st.categoria));
        return '<div class="top"><button class="seta" data-a="fechar" aria-label="Voltar">' + ico('i-back', 18) + '</button><h1 class="c">' + (ed ? 'Editar' : 'Confirmar') + '</h1><span class="seta v"></span></div>' +
          (o.frase ? '<div class="frase">' + ico(o.fraseIco || (o.tipoEntrada === 'audio' ? 'i-mic' : o.tipoEntrada === 'foto' ? 'i-receipt' : 'i-edit'), 16, 16, 'm') + '<span>' + esc(o.fraseRot || 'Você disse') + ': <i>“' + esc(o.frase) + '”</i></span></div>' : '') +
          '<div class="card" style="padding:6px 18px 10px">' +
          '<div class="cel" style="padding:14px 0 12px"><div class="k"><div class="lab">Valor · <button class="tipo-t lk" data-a="tipoT">' + (st.tipo === 'receita' ? 'receita' : 'gasto') + '</button></div>' +
          '<label class="pre" style="margin-top:6px"><small style="font-size:24px">R$</small><input id="cf-valor" class="in grande" style="font-size:48px" data-st="valor" inputmode="decimal" autocomplete="off" placeholder="0,00" value="' + esc(st.valor) + '"></label></div>' + pen + '</div>' +
          '<label class="cel"><div class="k"><div class="lab">Descrição</div><input id="cf-desc" class="in" style="font-size:19px" data-st="descricao" maxlength="200" autocomplete="off" placeholder="O que foi?" value="' + esc(st.descricao) + '"></div>' + pen + '</label>' +
          '<div class="grade2">' +
          '<div class="cel"><div class="k"><div class="lab">Categoria</div><div class="vl">' + esc(cat(st.categoria).nome) + '</div></div>' + pen + '<select class="sobre" data-st="categoria" aria-label="Categoria">' + opcCat + '</select></div>' +
          '<div class="cel"><div class="k"><div class="lab">Data</div><div class="vl">' + dataConf(st.data) + '</div></div>' + pen + '<input type="date" class="sobre" data-st="data" aria-label="Data" value="' + st.data + '"></div>' +
          '<div class="cel"><div class="k"><div class="lab">Pagamento</div><div class="vl">' + (rotForma(st.forma) || '—') + '</div></div>' + pen + '<select class="sobre" data-st="forma" aria-label="Pagamento">' + opcForma + '</select></div>' +
          '<div class="cel"><div class="k"><div class="lab">Âmbito</div><select class="in" data-st="ambito"><option value="pessoal"' + (st.ambito === 'pessoal' ? ' selected' : '') + '>Pessoal</option><option value="empresa"' + (st.ambito === 'empresa' ? ' selected' : '') + '>Empresa</option></select></div></div>' +
          (st.tipo === 'transferencia' ? '<div class="cel"><div class="k"><div class="lab">De</div><select class="in" data-st="de"><option value="">Não informada</option>' + S.patrimonio.map((c) => '<option value="' + esc(c.id) + '"' + (st.de === c.id ? ' selected' : '') + '>' + esc(c.nome) + '</option>').join('') + '</select></div></div><div class="cel"><div class="k"><div class="lab">Para</div><select class="in" data-st="para"><option value="">Não informada</option>' + S.patrimonio.map((c) => '<option value="' + esc(c.id) + '"' + (st.para === c.id ? ' selected' : '') + '>' + esc(c.nome) + '</option>').join('') + '</select></div></div><div class="cel"><div class="k"><div class="lab">Subtipo</div><select class="in" data-st="subtipo">' + ['reserva','investimento','fatura','emprestimo','entre_contas','outro'].map((v) => '<option value="' + v + '"' + (st.subtipo === v ? ' selected' : '') + '>' + v.replace('_',' ') + '</option>').join('') + '</select></div></div>' : '') +
          (st.forma === 'cartao' && S.cartoes.length > 1 ? '<div class="cel"><div class="k"><div class="lab">Cartão</div><select class="in" data-st="cartaoId"><option value=""' + (!st.cartaoId ? ' selected' : '') + '>Escolha</option>' + S.cartoes.map((c) => '<option value="' + esc(c.id) + '"' + (st.cartaoId === c.id ? ' selected' : '') + '>' + esc(c.nome) + '</option>').join('') + '</select></div></div>' : '') +
          '<div class="cel"><div class="k"><div class="lab">Origem</div><div class="vl">' + esc(o.origemTxt || 'App') + '</div></div></div>' +
          '</div></div>' +
          '<div><div class="lab" style="margin:0 2px 8px">Trocar categoria</div><div class="chips">' +
          chips.map((c) => '<button class="chip' + (c.id === st.categoria ? ' on' : '') + '" data-a="cat" data-v="' + esc(c.id) + '">' + esc(c.nome) + '</button>').join('') + '</div></div>' +
          '<div style="margin-top:auto;display:flex;flex-direction:column;gap:6px;padding-top:10px"><button class="btn p" data-a="confirmar">' + ico('i-check', 20) + (ed ? 'Salvar' : 'Confirmar') + '</button>' +
          '<div style="height:40px;display:flex;align-items:center;justify-content:center"><button class="lk" style="font-size:15px" data-a="' + (ed ? 'apagar' : 'descartar') + '">' + (ed ? 'Apagar' : 'Descartar') + '</button></div></div>';
      },
      acoes: {
        tipoT: (el, m) => {
          m.st.tipo = m.st.tipo === 'receita' ? 'despesa' : 'receita';
          if (!catsDoTipo(m.st.tipo).some((c) => c.id === m.st.categoria)) m.st.categoria = m.st.tipo === 'receita' ? 'renda' : 'outros';
          desenhar(m);
        },
        cat: (el, m) => { m.st.categoria = el.dataset.v; desenhar(m); },
        confirmar: (el, m) => confirmarLanc(m),
        descartar: async (el, m) => {
          if (o.modo === 'entrada' && !await gravar([{ op: 'update', p: 'entradas/' + o.entradaId, d: { status: 'descartado', atualizadoEm: TS() } }])) return;
          if (o.modo === 'entrada') avisar('Descartado');
          fechar(m); if (o.depois) o.depois();
        },
        apagar: (el, m) => { apagarLanc(o.id).then((ok) => { if (ok) fechar(m); }); }
      }
    });
  }
  async function confirmarLanc(m) {
    const st = m.st, o = m.o;
    const v = F.lerValor(st.valor);
    if (!v || v <= 0) { avisar('Digite um valor maior que zero'); return; }
    if (!okData(st.data)) { avisar('Data inválida'); return; }
    const desc = String(st.descricao || '').trim() || (st.tipo === 'receita' ? 'Receita' : 'Gasto');
    const d = { tipo: st.tipo, valor: v, descricao: desc.slice(0, 200), categoria: String(st.categoria || 'outros').slice(0, 60), data: st.data, ambito: st.ambito || 'pessoal', atualizadoEm: TS() };
    if (st.tipo === 'transferencia') { d.subtipo = st.subtipo || 'entre_contas'; if (st.de) d.de = st.de; if (st.para) d.para = st.para; delete d.categoria; }
    if (st.forma === 'cartao' && S.cartoes.length > 1 && !st.cartaoId) { avisar('Escolha o cartão'); return; }
    if (st.forma) d.forma = st.forma;
    if (st.forma === 'cartao' && S.cartoes.length === 1) d.cartaoId = S.cartoes[0].id;
    else if (st.forma === 'cartao' && st.cartaoId) d.cartaoId = st.cartaoId;
    let ok;
    if (o.modo === 'texto') {
      ok = gravar([{ op: 'set', p: 'lancamentos/' + novoId(), d: Object.assign(d, { origem: 'app_texto', criadoEm: TS() }) }]);
    } else if (o.modo === 'entrada') {
      const id = o.entradaId;
      ok = gravar([
        { op: 'set', p: 'lancamentos/' + id, d: Object.assign(d, { origem: (o.canal || 'app') + '_' + (o.tipoEntrada || 'texto'), entradaId: id, criadoEm: TS() }) },
        { op: 'update', p: 'entradas/' + id, d: { status: 'confirmado', lancamentoId: id, atualizadoEm: TS() } }
      ]);
    } else {
      if (!st.forma) d.forma = APAGA();
      ok = gravar([{ op: 'update', p: 'lancamentos/' + o.id, d: d }]);
    }
    ok = await ok;
    if (!ok) return;
    localStorage.setItem('fin-ambito-ultimo', st.ambito || 'pessoal');
    fechar(m); if (o.depois) o.depois();
    if (st.tipo === 'transferencia' && (st.de || st.para)) {
      const conta = S.patrimonio.find((c) => c.id === st.de || c.id === st.para);
      if (conta && await perguntar('Atualizar saldo de ' + conta.nome + '?', 'Transferências não alteram o saldo automaticamente.', 'Atualizar saldo')) await atualizarSaldoPatrimonio(conta.id);
    }
    if (o.modo === 'entrada' && atual().t === 'pendentes' && !S.entradas.some((e) => e.id !== o.entradaId && (e.status === 'interpretado' || e.status === 'erro'))) { /* fica na tela de pendentes */ }
    avisar((o.modo === 'editar' ? 'Salvo · ' : (st.tipo === 'receita' ? 'Receita lançada · ' : 'Gasto lançado · ')) + fmt(v));
  }
  async function apagarLanc(id) {
    const l = S.lanc.find((x) => x.id === id);
    if (!l) return false;
    const ok = await perguntar('Apagar lançamento?', esc(l.descricao || '') + ' · ' + fmt(l.valor) + ' · ' + dataBR(l.data), 'Apagar', true);
    if (!ok) return false;
    const ops = [{ op: 'delete', p: 'lancamentos/' + id }];
    if (l.contaFixaId) {   // era o pagamento de uma conta fixa: desmarca o mês
      const c = S.contas.find((x) => x.id === l.contaFixaId), mes = F.mesDe(l.data);
      if (c && c.pagos && c.pagos[mes] && c.pagos[mes].lancamentoId === id) ops.push({ op: 'update', p: 'contasFixas/' + c.id, d: { ['pagos.' + mes]: APAGA(), atualizadoEm: TS() } });
    }
    if (await gravar(ops)) { avisar('Lancamento apagado'); return true; }
    return false;
  }
  function editarLanc(id) {
    const l = S.lanc.find((x) => x.id === id); if (!l) return;
    const ot = origemTxt(l.origem);
    modalConfirmar({ modo: 'editar', id: l.id, tipo: l.tipo, valor: l.valor, descricao: l.descricao, categoria: l.categoria, data: l.data, forma: l.forma,
      origemTxt: ot ? ot.charAt(0).toUpperCase() + ot.slice(1) : 'App' });
  }
  function confirmarEntrada(id) {
    const e = S.entradas.find((x) => x.id === id); if (!e || e.status !== 'interpretado') return;
    const i = e.interpretacao || {};
    const ot = { audio: 'Áudio', foto: 'Foto', texto: 'Texto' }[e.tipo] || 'App';
    modalConfirmar({ modo: 'entrada', entradaId: e.id, canal: e.canal, tipoEntrada: e.tipo, tipo: i.tipo === 'transferencia' ? 'transferencia' : i.tipo === 'receita' ? 'receita' : 'despesa',
      valor: Number.isInteger(i.valor) ? i.valor : F.lerValor(i.valor), descricao: i.descricao, categoria: i.categoria || 'outros',
      data: okData(i.data) ? i.data : dataDe(e.criadoEm), forma: i.forma || '', ambito: i.ambito, de: i.de, para: i.para, subtipo: i.subtipo,
      frase: e.transcricao || e.texto || i.resumo || '', fraseRot: e.tipo === 'audio' ? 'Você disse' : e.tipo === 'foto' ? 'A nota dizia' : 'Você escreveu',
      origemTxt: e.canal === 'telegram' ? 'Telegram · ' + ot.toLowerCase() : ot });
  }

  // ---------- Empréstimo: novo/editar ----------
  // ---------- Empréstimo: parcelas ----------
  const nParc = (st) => Math.max(1, Math.min(120, parseInt(st.n, 10) || 1));
  const taxaDe = (st) => (+String(st.taxa).replace(',', '.') || 0);
  const freqDe = (st) => (st.freq === 'semana' ? 'semana' : 'mes');
  const porFreq = (f) => (f === 'semana' ? 'por semana' : 'por mês');
  const inicioParc = (st) => (okData(st.inicio) ? st.inicio : F.vencimentoParcela(okData(st.data) ? st.data : hoje(), 1, freqDe(st)));
  function sugParc(st, tipo) {
    const v = F.lerValor(st.valor) || 0, t = tipo || st.tipo;
    return F.parcelaSugerida(v, { tipo: t, taxa: t === 'nenhum' ? 0 : taxaDe(st), periodo: 'mes' }, nParc(st), freqDe(st));
  }
  function previaParcelas(st, v) {
    const n = nParc(st), f = freqDe(st), sug = sugParc(st), pv = String(st.pv || '').trim() ? F.lerValor(st.pv) : null;
    const parcela = pv && pv > 0 ? pv : sug, total = parcela * n, dif = total - v;
    let h = '<div class="lab">Prévia · ' + (pv ? 'parcela que você escolheu' : 'parcela sugerida') + '</div>' +
      '<div style="font-size:15px;margin-top:4px">' + n + '× <b class="big" style="font-size:24px">' + fmt(parcela) + '</b> ' + porFreq(f) + '</div>' +
      '<div style="font-size:14px;margin-top:4px">Total: <b>' + fmt(total) + '</b> · ' +
      (dif > 0 ? fmt(dif) + ' de juros' : dif < 0 ? '<span class="y">' + fmt(-dif) + ' a menos que o emprestado</span>' : 'sem juros') + '</div>' +
      '<div class="m" style="font-size:13px;margin-top:4px">1ª parcela em ' + dataBR(inicioParc(st)) + ', última em ' + dataBR(F.vencimentoParcela(inicioParc(st), n - 1, f)) + '</div>';
    if (pv && dif > 0) {
      const t = F.taxaEquivalente(v, parcela, n, f);
      h += '<div class="m" style="font-size:13px;margin-top:4px">Equivale a ' + taxaTxt(t.composto) + '% ao mês composto · ' + taxaTxt(t.simples) + '% ao mês simples</div>';
    }
    // dica: quanto fica a parcela em cada tipo de juros, com a taxa digitada (toque para usar)
    const tx = taxaDe(st) || 2, dica = (tipo, nome) => {
      const val = F.parcelaSugerida(v, { tipo: tipo, taxa: tipo === 'nenhum' ? 0 : tx, periodo: 'mes' }, n, f);
      const on = !pv && st.tipo === tipo;
      return '<button class="chip' + (on ? ' on' : '') + '" data-a="usarSug" data-v="' + tipo + '" style="flex-direction:column;align-items:flex-start;justify-content:center;gap:2px;height:auto;min-height:48px;padding:7px 12px;line-height:1.25;flex:1 1 0;min-width:0;border-radius:14px">' +
        '<span style="font-size:12px">' + nome + ' · ' + n + '×</span><b style="font-size:14px;overflow-wrap:anywhere">' + fmt(val) + '</b></button>';
    };
    h += '<div class="lab" style="margin-top:10px">Dica com ' + taxaTxt(tx) + '% ao mês · toque para usar</div>' +
      '<div class="chips" style="margin-top:6px">' + dica('nenhum', 'Sem juros') + dica('simples', 'Simples') + dica('composto', 'Composto') + '</div>';
    return h;
  }
  function previa(st) {
    const v = F.lerValor(st.valor);
    if (!v) return '<div class="lab">Prévia</div><div class="m" style="font-size:15px;margin-top:4px">Digite o valor para ver quanto fica.</div>';
    if (st.parc === 'sim') return previaParcelas(st, v);
    const taxa = st.tipo === 'nenhum' ? 0 : (+String(st.taxa).replace(',', '.') || 0);
    const data = okData(st.data) ? st.data : hoje();
    const s = F.situacaoEmprestimo({ valor: v, data: data, juros: { tipo: st.tipo, taxa: taxa, periodo: 'mes' }, pagamentos: [] }, F.deDia(F.paraDia(data) + 180));
    return '<div class="lab">Prévia</div><div style="font-size:15px;margin-top:4px">Em 6 meses: <b class="big" style="font-size:24px">' + fmt(s.saldo) + '</b></div>' +
      '<div class="m" style="font-size:13px;margin-top:4px">' + (s.saldo > v ? fmt(s.saldo - v) + ' de juros · ' + taxaTxt(taxa) + '% ao mês ' + st.tipo : 'sem juros') + '</div>';
  }
  function formEmprestimo(e) {
    const j = (e && e.juros) || {}, pe = e && e.parcelas;
    const st0 = e ? { pessoa: e.pessoa, valor: valorInput(e.valor), data: e.data, tipo: j.tipo || 'nenhum', taxa: taxaTxt(j.taxa || 2),
      parc: pe ? 'sim' : 'nao', n: pe ? String(pe.quantidade) : '6', pv: '', inicio: pe && okData(pe.inicio) ? pe.inicio : '', freq: pe && pe.frequencia === 'semana' ? 'semana' : 'mes' }
      : { pessoa: '', valor: '', data: hoje(), tipo: 'nenhum', taxa: '2', parc: 'sim', n: '6', pv: '', inicio: '', freq: 'mes' };
    if (pe && pe.valor !== sugParc(st0)) st0.pv = valorInput(pe.valor);   // parcela combinada fora da sugestão
    abrir({ redesenha: ['data', 'inicio'],
      st: st0,
      html: (m) => {
        const st = m.st, seg = (v, n) => '<button class="' + (st.tipo === v ? 'on' : '') + '" data-a="juros" data-v="' + v + '">' + n + '</button>';
        return '<div class="top"><h1>' + (e ? 'Editar empréstimo' : 'Novo empréstimo') + '</h1><button class="seta" data-a="fechar" aria-label="Fechar">' + ico('i-x', 18) + '</button></div>' +
          '<label class="fld">' + ico('i-user', 20, 20, 'm') + '<div class="k"><div class="lab">Pessoa</div><input id="em-pessoa" class="in" data-st="pessoa" maxlength="80" autocomplete="off" placeholder="Nome" value="' + esc(st.pessoa) + '"></div></label>' +
          '<label class="fld"><div class="k"><div class="lab">Valor emprestado</div><div class="pre" style="margin-top:6px"><small>R$</small><input id="em-valor" class="in grande" data-st="valor" inputmode="decimal" autocomplete="off" placeholder="0,00" value="' + esc(st.valor) + '"></div></div></label>' +
          '<div class="fld">' + ico('i-cal', 20, 20, 'm') + '<div class="k"><div class="lab">Data</div><div class="vl">' + dataLonga(st.data) + '</div></div><svg class="pen"><use href="#i-edit"/></svg><input type="date" class="sobre" data-st="data" aria-label="Data do empréstimo" value="' + st.data + '"></div>' +
          '<div><div class="lab" style="margin:2px 2px 8px">Juros</div><div class="seg s3">' + seg('nenhum', 'Sem juros') + seg('simples', 'Simples') + seg('composto', 'Composto') + '</div></div>' +
          (st.tipo === 'nenhum' ? '' : '<div class="fld"><div class="k"><div class="lab">Taxa</div><div class="vl" style="display:flex;align-items:baseline;gap:6px"><input id="em-taxa" class="in" style="width:64px;margin:0" data-st="taxa" inputmode="decimal" autocomplete="off" value="' + esc(st.taxa) + '"><span class="m" style="font-weight:400">% ao mês</span></div></div>' +
            '<div class="mm"><button class="seta" data-a="taxa" data-v="-1" aria-label="Diminuir taxa">' + ico('i-minus', 18) + '</button><button class="seta" data-a="taxa" data-v="1" aria-label="Aumentar taxa">' + ico('i-plus', 18) + '</button></div></div>') +
          '<div><div class="lab" style="margin:2px 2px 8px">Pagamento</div><div class="seg"><button class="' + (st.parc !== 'sim' ? 'on' : '') + '" data-a="parc" data-v="nao">De uma vez</button><button class="' + (st.parc === 'sim' ? 'on' : '') + '" data-a="parc" data-v="sim">Parcelado</button></div></div>' +
          (st.parc !== 'sim' ? '' :
            '<div class="seg"><button class="' + (freqDe(st) === 'mes' ? 'on' : '') + '" data-a="freq" data-v="mes">Mensal</button><button class="' + (freqDe(st) === 'semana' ? 'on' : '') + '" data-a="freq" data-v="semana">Semanal</button></div>' +
            '<div class="fld"><div class="k"><div class="lab">Parcelas</div><div class="vl" style="display:flex;align-items:baseline;gap:6px"><input id="em-n" class="in" style="width:56px;margin:0" data-st="n" inputmode="numeric" autocomplete="off" value="' + esc(st.n) + '"><span class="m" style="font-weight:400">vezes, uma ' + porFreq(freqDe(st)) + '</span></div></div>' +
            '<div class="mm"><button class="seta" data-a="nparc" data-v="-1" aria-label="Menos parcelas">' + ico('i-minus', 18) + '</button><button class="seta" data-a="nparc" data-v="1" aria-label="Mais parcelas">' + ico('i-plus', 18) + '</button></div></div>' +
            '<label class="fld"><div class="k"><div class="lab">Valor da parcela · vazio usa a sugerida</div><div class="pre" style="margin-top:6px"><small>R$</small><input id="em-pv" class="in" style="font-size:22px;font-weight:700" data-st="pv" inputmode="decimal" autocomplete="off" placeholder="' + esc(valorInput(sugParc(st)) || '0,00') + '" value="' + esc(st.pv) + '"></div></div></label>' +
            '<div class="fld">' + ico('i-cal', 20, 20, 'm') + '<div class="k"><div class="lab">1ª parcela</div><div class="vl">' + dataLonga(inicioParc(st)) + '</div></div><svg class="pen"><use href="#i-edit"/></svg><input type="date" class="sobre" data-st="inicio" aria-label="Data da primeira parcela" value="' + inicioParc(st) + '"></div>') +
          '<div class="prev" id="em-prev">' + previa(st) + '</div>' +
          '<button class="btn p" style="margin-top:auto" data-a="salvar">Salvar empréstimo</button>';
      },
      aoDigitar: (m) => {
        const p = $('#em-prev', m.el); if (p) p.innerHTML = previa(m.st);
        const pv = $('#em-pv', m.el); if (pv) pv.placeholder = valorInput(sugParc(m.st)) || '0,00';
      },
      acoes: {
        juros: (el, m) => { m.st.tipo = el.dataset.v; desenhar(m); },
        parc: (el, m) => { m.st.parc = el.dataset.v; desenhar(m); },
        freq: (el, m) => { m.st.freq = el.dataset.v; desenhar(m); },
        nparc: (el, m) => { m.st.n = String(Math.max(1, Math.min(120, nParc(m.st) + (+el.dataset.v)))); desenhar(m); },
        usarSug: (el, m) => { m.st.tipo = el.dataset.v; m.st.pv = ''; desenhar(m); },
        taxa: (el, m) => { const t = (+String(m.st.taxa).replace(',', '.') || 0) + (+el.dataset.v) * 0.5; m.st.taxa = taxaTxt(Math.max(0, Math.min(100, t))); desenhar(m); },
        salvar: async (el, m) => {
          const st = m.st, v = F.lerValor(st.valor), pessoa = String(st.pessoa || '').trim();
          const taxa = st.tipo === 'nenhum' ? 0 : (+String(st.taxa).replace(',', '.') || 0);
          if (!pessoa) { avisar('Digite o nome da pessoa'); return; }
          if (!v || v <= 0) { avisar('Digite o valor emprestado'); return; }
          if (taxa < 0 || taxa > 100) { avisar('Taxa entre 0 e 100%'); return; }
          if (!okData(st.data)) { avisar('Data inválida'); return; }
          const d = { pessoa: pessoa.slice(0, 80), valor: v, data: st.data, juros: { tipo: st.tipo, taxa: taxa, periodo: 'mes' }, atualizadoEm: TS() };
          if (st.parc === 'sim') {
            const n = parseInt(st.n, 10), pv = String(st.pv || '').trim() ? F.lerValor(st.pv) : sugParc(st);
            if (!(n >= 1 && n <= 120)) { avisar('Parcelas: de 1 a 120'); return; }
            if (!pv || pv <= 0) { avisar('Valor da parcela inválido'); return; }
            if (!okData(inicioParc(st))) { avisar('Data da 1ª parcela inválida'); return; }
            d.parcelas = { quantidade: n, valor: pv, inicio: inicioParc(st), frequencia: freqDe(st) };
          } else if (e && e.parcelas) d.parcelas = APAGA();
          const ok = await (e ? gravar([{ op: 'update', p: 'emprestimos/' + e.id, d: d }])
            : gravar([{ op: 'set', p: 'emprestimos/' + novoId(), d: Object.assign(d, { status: 'aberto', pagamentos: [], criadoEm: TS() }) }]));
          if (ok) { await salvarFotoPatrimonio(); fechar(m); avisar(e ? 'Empréstimo atualizado' : 'Empréstimo salvo'); }
        }
      }
    });
  }

  // ---------- Empréstimo: registrar pagamento (folha) ----------
  function folhaPagamento(e) {
    const s = F.situacaoEmprestimo(e, hoje());
    const ult = pagValidos(e).sort((a, b) => (a.data < b.data ? 1 : -1))[0];
    const px = (F.situacaoParcelas(e, hoje()) || {}).proxima;
    abrir({ folha: true, redesenha: ['data'], st: { valor: px ? valorInput(px.valor) : ult ? valorInput(ult.valor) : '', data: hoje(), forma: 'pix' },
      html: (m) => {
        const st = m.st, vAtual = F.lerValor(st.valor);
        return '<div class="row"><div><h2>Registrar pagamento</h2><div class="m" style="font-size:13px;margin-top:2px">' + esc(e.pessoa) + ' · saldo ' + fmt(s.saldo) + '</div></div>' +
          '<button class="seta" data-a="fechar" aria-label="Fechar">' + ico('i-x', 18) + '</button></div>' +
          '<label class="fld on"><div class="k"><div class="lab">Valor recebido</div><div class="pre" style="margin-top:6px"><small>R$</small><input id="pg-valor" class="in grande" style="font-size:34px" data-st="valor" inputmode="decimal" autocomplete="off" placeholder="0,00" value="' + esc(st.valor) + '"></div></div></label>' +
          '<div class="chips rola">' + (px && px.valor !== s.saldo ? '<button class="chip' + (vAtual === px.valor ? ' on' : '') + '" data-a="sug" data-v="' + px.valor + '">' + px.numero + 'ª parcela ' + fmt(px.valor) + '</button>' : '') + (s.saldo ?'<button class="chip' + (vAtual === s.saldo ? ' on' : '') + '" data-a="sug" data-v="' + s.saldo + '">Quitar ' + fmt(s.saldo) + '</button>' : '') +
          (ult && ult.valor !== s.saldo && !(px && ult.valor === px.valor) ? '<button class="chip' + (vAtual === ult.valor ? ' on' : '') + '" data-a="sug" data-v="' + ult.valor + '">' + fmt(ult.valor) + '</button>' : '') + '</div>' +
          '<div class="fld">' + ico('i-cal', 20, 20, 'm') + '<div class="k"><div class="lab">Data</div><div class="vl">' + dataLonga(st.data) + '</div></div><svg class="pen"><use href="#i-edit"/></svg><input type="date" class="sobre" data-st="data" aria-label="Data do pagamento" value="' + st.data + '"></div>' +
          '<div><div class="lab" style="margin:0 2px 8px">Forma</div><div class="seg"><button class="' + (st.forma === 'pix' ? 'on' : '') + '" data-a="forma" data-v="pix">Pix</button><button class="' + (st.forma === 'dinheiro' ? 'on' : '') + '" data-a="forma" data-v="dinheiro">Dinheiro</button></div></div>' +
          '<button class="btn p" style="margin-top:4px" data-a="ok">' + ico('i-check', 20) + 'Confirmar</button>';
      },
      acoes: {
        sug: (el, m) => { m.st.valor = valorInput(+el.dataset.v); desenhar(m); },
        forma: (el, m) => { m.st.forma = el.dataset.v; desenhar(m); },
        ok: async (el, m) => {
          const v = F.lerValor(m.st.valor);
          if (!v || v <= 0) { avisar('Digite o valor recebido'); return; }
          if (!okData(m.st.data)) { avisar('Data inválida'); return; }
          const pagamentos = (e.pagamentos || []).concat([{ data: m.st.data, valor: v, forma: m.st.forma }]);
          const saldo = F.situacaoEmprestimo(Object.assign({}, e, { pagamentos: pagamentos }), hoje()).saldo;
          const antes = F.situacaoEmprestimo(e, m.st.data), jurosPagos = Math.min(v, antes.juros || 0), principalPago = Math.max(0, v - jurosPagos);
          const d = { pagamentos: pagamentos, atualizadoEm: TS() };
          if (saldo === 0) d.status = 'quitado';
          const ops = [{ op: 'update', p: 'emprestimos/' + e.id, d: d }];
          if (principalPago) ops.push({ op: 'set', p: 'lancamentos/' + novoId(), d: { tipo: 'transferencia', valor: principalPago, descricao: 'Parcela recebida de ' + e.pessoa,
            data: m.st.data, ambito: 'pessoal', subtipo: 'emprestimo', emprestimoId: e.id, origem: 'app_emprestimo', criadoEm: TS(), atualizadoEm: TS() } });
          if (jurosPagos) ops.push({ op: 'set', p: 'lancamentos/' + novoId(), d: { tipo: 'receita', valor: jurosPagos, descricao: 'Juros de ' + e.pessoa,
            categoria: 'renda', data: m.st.data, ambito: 'pessoal', emprestimoId: e.id, origem: 'app_emprestimo', criadoEm: TS(), atualizadoEm: TS() } });
          if (await gravar(ops)) { await salvarFotoPatrimonio(); fechar(m); avisar(saldo === 0 ? 'Recebido · empréstimo quitado!' : 'Pagamento registrado · falta ' + fmt(saldo)); }
        }
      }
    });
  }
  function menuEmprestimo(e) {
    const st = e.status || 'aberto';
    abrir({ folha: true,
      html: () => '<div class="row"><h2>' + esc(e.pessoa) + '</h2><button class="seta" data-a="fechar" aria-label="Fechar">' + ico('i-x', 18) + '</button></div><div>' +
        '<button class="op" data-a="editar">' + ico('i-edit', 20) + 'Editar</button>' +
        (st === 'aberto' ? '<button class="op" data-a="status" data-v="perdido">' + ico('i-cloudx', 20) + 'Marcar como perdido</button>' : '<button class="op" data-a="status" data-v="aberto">' + ico('i-retry', 20) + 'Reabrir</button>') +
        '<button class="op perigo" data-a="apagar">' + ico('i-trash', 20) + 'Apagar empréstimo</button></div>',
      acoes: {
        editar: (el, m) => { fechar(m); formEmprestimo(e); },
        status: async (el, m) => { if (await gravar([{ op: 'update', p: 'emprestimos/' + e.id, d: { status: el.dataset.v, atualizadoEm: TS() } }])) { fechar(m); avisar(el.dataset.v === 'perdido' ? 'Marcado como perdido' : 'Reaberto'); } },
        apagar: async (el, m) => {
          fechar(m);
          if (await perguntar('Apagar empréstimo?', 'O empréstimo de ' + esc(e.pessoa) + ' e todos os pagamentos somem. Não dá para desfazer.', 'Apagar', true)) {
            if (await gravar([{ op: 'delete', p: 'emprestimos/' + e.id }])) { if (atual().t === 'emprestimo') { S.pilha.pop(); render(); } avisar('Empréstimo apagado'); }
          }
        }
      }
    });
  }

  // ---------- Conta fixa: nova/editar ----------
  function formConta(c) {
    const st = c ? { nome: c.nome, valor: valorInput(c.valor), variavel: !!c.valorVariavel, dia: c.diaVencimento, categoria: c.categoria || 'casa', aviso: c.lembrarDiasAntes == null ? 3 : c.lembrarDiasAntes }
      : { nome: '', valor: '', variavel: false, dia: Math.min(28, +hoje().slice(8, 10)), categoria: 'casa', aviso: 3 };
    abrir({ st: st,
      html: (m) => {
        const s = m.st, dias = [];
        for (let i = 1; i <= 31; i++) dias.push('<button class="' + (i === s.dia ? 'on' : '') + '" data-a="dia" data-v="' + i + '">' + i + '</button>');
        const chips = catsDoTipo('despesa'); if (!chips.some((x) => x.id === s.categoria)) chips.unshift(cat(s.categoria));
        return '<div class="top"><h1>' + (c ? 'Editar conta' : 'Nova conta fixa') + '</h1><button class="seta" data-a="fechar" aria-label="Fechar">' + ico('i-x', 18) + '</button></div>' +
          '<label class="fld"><div class="k"><div class="lab">Nome</div><input id="cf-nome" class="in" data-st="nome" maxlength="60" autocomplete="off" placeholder="Ex.: Água" value="' + esc(s.nome) + '"></div></label>' +
          '<label class="fld"><div class="k"><div class="lab">' + (s.variavel ? 'Valor estimado' : 'Valor') + '</div><div class="pre" style="margin-top:6px"><small>R$</small><input id="cf-valorc" class="in grande" style="font-size:28px" data-st="valor" inputmode="decimal" autocomplete="off" placeholder="0,00" value="' + esc(s.valor) + '"></div></div></label>' +
          '<button class="row" style="padding:2px 4px;text-align:left;width:100%" data-a="variavel"><div><div style="font-size:15px;font-weight:600">Valor muda todo mês</div><div class="m" style="font-size:13px;margin-top:2px">o app pede o valor quando a conta chegar</div></div><span class="sw' + (s.variavel ? ' on' : '') + '"></span></button>' +
          '<div><div class="row" style="margin:2px 2px 8px"><span class="lab">Dia do vencimento</span><span style="font-size:13px">todo dia <b>' + s.dia + '</b></span></div>' +
          '<div class="dias" id="cf-dias">' + dias.join('') + '</div><div class="m" style="font-size:13px;text-align:center;margin-top:6px">arraste · 1 a 31</div></div>' +
          '<div><div class="lab" style="margin:0 2px 8px">Categoria</div><div class="chips">' + chips.map((x) => '<button class="chip' + (x.id === s.categoria ? ' on' : '') + '" data-a="cat" data-v="' + esc(x.id) + '">' + esc(x.nome) + '</button>').join('') + '</div></div>' +
          '<div class="fld">' + ico('i-bell', 20, 20, 'm') + '<div class="k"><div class="lab">Avisar</div><div class="vl">' + (s.aviso ? plural(s.aviso, 'dia') + ' antes' : 'no dia') + '</div></div>' +
          '<div class="mm"><button class="seta" data-a="aviso" data-v="-1" aria-label="Menos dias">' + ico('i-minus', 18) + '</button><button class="seta" data-a="aviso" data-v="1" aria-label="Mais dias">' + ico('i-plus', 18) + '</button></div></div>' +
          '<button class="btn p" style="margin-top:auto" data-a="salvar">Salvar conta</button>' +
          (c ? '<div style="text-align:center"><button class="lk" style="font-size:15px" data-a="apagar">Apagar conta</button></div>' : '');
      },
      aoDesenhar: (m) => { const on = $('#cf-dias .on', m.el), box = $('#cf-dias', m.el); if (on && box) box.scrollLeft = on.offsetLeft - box.clientWidth / 2 + on.offsetWidth / 2; },
      acoes: {
        variavel: (el, m) => { m.st.variavel = !m.st.variavel; desenhar(m); },
        dia: (el, m) => { m.st.dia = +el.dataset.v; desenhar(m); },
        cat: (el, m) => { m.st.categoria = el.dataset.v; desenhar(m); },
        aviso: (el, m) => { m.st.aviso = Math.max(0, Math.min(15, m.st.aviso + (+el.dataset.v))); desenhar(m); },
        salvar: async (el, m) => {
          const s = m.st, nome = String(s.nome || '').trim();
          const v = String(s.valor).trim() ? F.lerValor(s.valor) : 0;
          if (!nome) { avisar('Digite o nome da conta'); return; }
          if (v == null || v < 0) { avisar('Valor inválido'); return; }
          if (!v && !s.variavel) { avisar('Digite o valor (ou marque “valor muda todo mês”)'); return; }
          const d = { nome: nome.slice(0, 60), valor: v, valorVariavel: !!s.variavel, diaVencimento: s.dia, categoria: s.categoria, lembrarDiasAntes: s.aviso, ativa: true, atualizadoEm: TS() };
          const ok = await (c ? gravar([{ op: 'update', p: 'contasFixas/' + c.id, d: d }])
            : gravar([{ op: 'set', p: 'contasFixas/' + novoId(), d: Object.assign(d, { inicio: mesAtual(), pagos: {}, criadoEm: TS() }) }]));
          if (ok) { fechar(m); avisar(c ? 'Conta atualizada' : 'Conta salva'); }
        },
        apagar: async (el, m) => {
          if (await perguntar('Apagar conta fixa?', esc(c.nome) + ' sai da lista. Os lançamentos já pagos continuam no histórico.', 'Apagar', true) && await gravar([{ op: 'delete', p: 'contasFixas/' + c.id }])) {
            fechar(m); avisar('Conta apagada');
          }
        }
      }
    });
  }
  async function pagarConta(id) {
    const c = S.contas.find((x) => x.id === id); if (!c) return;
    const ma = mesAtual(), pago = c.pagos && c.pagos[ma];
    if (pago) { avisar(c.nome + ' já está paga neste mês'); return; }
    let valor = c.valor;
    if (c.valorVariavel || !valor) {
      valor = await pedirValor('Quanto veio ' + c.nome + '?', 'Valor deste mês' + (c.valor ? ' · estimado ' + fmt(c.valor) : ''), c.valor);
      if (!valor) return;
    }
    const lid = 'cf_' + id + '_' + ma;
    const l = { tipo: 'despesa', valor: valor, descricao: String(c.nome).slice(0, 200), categoria: c.categoria || 'casa', data: hoje(), contaFixaId: id, ambito: c.ambito || 'pessoal', origem: 'app_conta', criadoEm: TS(), atualizadoEm: TS() };
    if (c.forma) l.forma = c.forma;
    if (!await gravar([{ op: 'set', p: 'lancamentos/' + lid, d: l },
      { op: 'update', p: 'contasFixas/' + id, d: { ['pagos.' + ma]: { valor: valor, pagoEm: TS(), lancamentoId: lid }, atualizadoEm: TS() } }])) return;
    avisar(c.nome + ' paga · ' + fmt(valor));
  }
  async function pagarFatura(cartaoId, refFatura) {
    const cartao = S.cartoes.find((c) => c.id === cartaoId); if (!cartao) return;
    if (cartao.pagas && cartao.pagas[refFatura]) { avisar('Esta fatura já está paga'); return; }
    const f = F.faturas({ cartoes: [cartao], lancamentos: S.lanc, dataHoje: hoje() }).flatMap((x) => [x.aberta, x.fechada].filter(Boolean)).find((x) => x.ref === refFatura);
    if (!f || !f.fechada) { avisar('A fatura ainda não fechou'); return; }
    const id = 'fat_' + cartaoId + '_' + refFatura;
    const lancamentoId = id;
    const ops = [{ op: 'set', p: 'lancamentos/' + lancamentoId, d: { tipo: 'transferencia', valor: f.total, descricao: 'Pagamento da fatura ' + cartao.nome,
      data: hoje(), ambito: cartao.ambito || 'pessoal', subtipo: 'fatura', cartaoId, origem: 'app_fatura', criadoEm: TS(), atualizadoEm: TS() } },
      { op: 'update', p: 'cartoes/' + cartaoId, d: { ['pagas.' + refFatura]: { valor: f.total, pagoEm: TS(), lancamentoId }, atualizadoEm: TS() } }];
    if (await gravar(ops)) avisar('Fatura paga · ' + fmt(f.total));
  }

  // ---------- Categorias ----------
  function docCat(c, i) {
    const d = { nome: String(c.nome).slice(0, 40), icone: c.icone || 'ponto', palavras: (c.palavras || []).slice(0, 100), ordem: c.ordem == null ? i : c.ordem };
    if (c.tipo === 'receita') d.tipo = 'receita';
    if (c.cor) d.cor = c.cor;
    if (Number.isInteger(c.orcamento)) d.orcamento = c.orcamento;
    if (c.arquivada) d.arquivada = true;
    return d;
  }
  /** Grava categorias. Se o usuário ainda usa as padrão (coleção vazia), grava todas as padrão junto. */
  function gravarCats(mudancas) {
    const base = {};
    if (!S.cats.length) F.CATEGORIAS_PADRAO.forEach((c, i) => { base[c.id] = docCat(c, i); });
    Object.keys(mudancas).forEach((id) => { base[id] = mudancas[id]; });
    return gravar(Object.keys(base).map((id) => ({ op: 'set', p: 'categorias/' + id, d: base[id] })));
  }
  function modalCategorias() {
    abrir({ vivo: true,
      html: () => '<div class="top"><button class="seta" data-a="fechar" aria-label="Voltar">' + ico('i-back', 18) + '</button><h1 class="c">Categorias</h1><span class="seta v"></span></div>' +
        '<div class="m" style="font-size:14px;padding:0 2px">As palavras-chave fazem o app reconhecer a categoria quando você escreve. Ex.: “uber” vira Transporte.</div>' +
        '<div class="card" style="padding:0 16px">' + cats().map((c) => '<button class="cat-li" data-a="editarCat" data-id="' + esc(c.id) + '"><div class="ic">' + ico(ICONES[c.icone] || 'i-dot') + '</div>' +
          '<div style="flex:1;min-width:0"><div style="font-size:15px;font-weight:600">' + esc(c.nome) + (c.tipo === 'receita' ? ' <span class="tag" style="font-size:11px">receita</span>' : '') + '</div>' +
          '<div class="m" style="font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + ((c.palavras || []).length ? esc((c.palavras || []).slice(0, 6).join(', ')) : 'sem palavras-chave') + '</div></div>' + ico('i-edit', 16, 16, 'pen') + '</button>').join('') + '</div>' +
        '<button class="btn s" data-a="novaCat">' + ico('i-plus', 20) + 'Adicionar categoria</button>',
      acoes: {
        editarCat: (el) => folhaCategoria(cat(el.dataset.id)),
        novaCat: () => folhaCategoria(null)
      }
    });
  }
  function folhaCategoria(c) {
    abrir({ folha: true, st: { nome: c ? c.nome : '', palavras: c ? (c.palavras || []).join(', ') : '', tipo: c && c.tipo === 'receita' ? 'receita' : 'despesa', orcamento: c && c.orcamento ? valorInput(c.orcamento) : '' },
      html: (m) => '<div class="row"><h2>' + (c ? 'Editar categoria' : 'Nova categoria') + '</h2><button class="seta" data-a="fechar" aria-label="Fechar">' + ico('i-x', 18) + '</button></div>' +
        '<label class="fld"><div class="k"><div class="lab">Nome</div><input id="ct-nome" class="in" data-st="nome" maxlength="40" autocomplete="off" value="' + esc(m.st.nome) + '"></div></label>' +
        '<label class="fld"><div class="k"><div class="lab">Palavras-chave (separadas por vírgula)</div><input id="ct-pal" class="in" style="font-size:15px" data-st="palavras" autocomplete="off" placeholder="uber, gasolina, posto" value="' + esc(m.st.palavras) + '"></div></label>' +
        '<label class="fld"><div class="k"><div class="lab">Limite por mês</div><input class="in" data-st="orcamento" inputmode="decimal" placeholder="Sem limite" value="' + esc(m.st.orcamento) + '"></div></label>' +
        '<div class="seg"><button class="' + (m.st.tipo === 'despesa' ? 'on' : '') + '" data-a="tipo" data-v="despesa">Gasto</button><button class="' + (m.st.tipo === 'receita' ? 'on' : '') + '" data-a="tipo" data-v="receita">Receita</button></div>' +
        '<button class="btn p" data-a="ok">' + ico('i-check', 20) + 'Salvar</button>' +
        (c && c.id !== 'outros' ? '<div style="text-align:center"><button class="lk" data-a="arquivar">Remover categoria</button></div>' : ''),
      acoes: {
        tipo: (el, m) => { m.st.tipo = el.dataset.v; desenhar(m); },
        ok: (el, m) => {
          const nome = String(m.st.nome || '').trim();
          if (!nome) { avisar('Digite o nome'); return; }
          const palavras = String(m.st.palavras || '').split(',').map((p) => p.trim().toLowerCase()).filter(Boolean).slice(0, 100);
          let id = c && c.id;
          if (!id) {
            id = semAcento(nome).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || novoId();
            if (cats().some((x) => x.id === id) || S.cats.some((x) => x.id === id)) id = id + '-' + Math.random().toString(36).slice(2, 6);
          }
          const doc = docCat(Object.assign({}, c || { icone: 'ponto', ordem: cats().length }, { nome: nome, palavras: palavras, tipo: m.st.tipo }), cats().length);
          const limite = String(m.st.orcamento || '').trim() ? F.lerValor(m.st.orcamento) : null;
          if (limite != null && limite < 0) { avisar('Limite inválido'); return; }
          if (limite > 0) doc.orcamento = limite; else delete doc.orcamento;
          gravarCats({ [id]: doc }).then((ok) => { if (ok) { fechar(m); avisar('Categoria salva'); } });
        },
        arquivar: async (el, m) => {
          if (!(await perguntar('Remover ' + c.nome + '?', 'Ela some das listas. Lançamentos antigos continuam com ela.', 'Remover', true))) return;
          if (await gravarCats({ [c.id]: docCat(Object.assign({}, c, { arquivada: true }), 0) })) { fechar(m); avisar('Categoria removida'); }
        }
      }
    });
  }

  // ---------- Exportar ----------
  async function exportar() {
    let lista = DEMO ? listaD(D.lancamentos) : S.lanc;
    if (!DEMO) {
      try { const s = await FB.getDocs(col('lancamentos')); lista = s.docs.map((d) => Object.assign({ id: d.id }, d.data())); }
      catch (e) { console.warn('exportando só o que está carregado', e); }
    }
    const cel = (v) => { const s = String(v == null ? '' : v); return /[;"\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const linhas = ['data;tipo;descricao;categoria;forma;valor'].concat(ordenar(lista).reverse().map((l) =>
      [l.data, l.tipo, l.descricao || '', cat(l.categoria).nome, l.forma || '', ((l.valor || 0) / 100).toFixed(2).replace('.', ',')].map(cel).join(';')));
    salvarArquivo('﻿' + linhas.join('\r\n'), 'financeiro-' + hoje() + '.csv', 'text/csv');
    avisar(plural(lista.length, 'lançamento') + ' exportado' + (lista.length === 1 ? '' : 's'));
  }

  async function exportarBackup() {
    if (DEMO) { avisar('Backup completo indisponível no modo demonstração'); return; }
    const nomes = ['perfil', 'categorias', 'lancamentos', 'contasFixas', 'emprestimos', 'agenda', 'patrimonio', 'patrimonioHist', 'cartoes', 'resumos'];
    try {
      const colecoes = {};
      await Promise.all(nomes.map(async (nome) => {
        if (nome === 'perfil') { const s = await FB.getDoc(ref('')); colecoes.perfil = s.exists() ? [{ id: S.uid, ...s.data() }] : []; }
        else { const s = await FB.getDocs(col(nome)); colecoes[nome] = s.docs.map((d) => ({ id: d.id, ...d.data() })); }
      }));
      // Busca o histórico completo, sem depender do limite da escuta em tempo real.
      const arquivo = { versao: 1, geradoEm: new Date().toISOString(), colecoes };
      const serializar = (valor) => {
        if (valor && typeof valor.toMillis === 'function') return { __timestampMs: valor.toMillis() };
        if (Array.isArray(valor)) return valor.map(serializar);
        if (valor && typeof valor === 'object') return Object.keys(valor).reduce((o, k) => { o[k] = serializar(valor[k]); return o; }, {});
        return valor;
      };
      salvarArquivo(JSON.stringify(serializar(arquivo), null, 2), 'backup-financeiro-' + hoje() + '.json', 'application/json');
      avisar('Backup completo salvo');
    } catch (e) { avisar('Não foi possível criar o backup: ' + erroTxt(e)); }
  }
  function restaurarBackup() {
    if (DEMO) { avisar('Restauração indisponível no modo demonstração'); return; }
    const input = document.createElement('input'); input.type = 'file'; input.accept = 'application/json,.json';
    input.onchange = async () => {
      const arquivo = input.files && input.files[0]; if (!arquivo) return;
      try {
        const dados = JSON.parse(await arquivo.text(), (chave, valor) => valor && Number.isFinite(valor.__timestampMs) ? FB.Timestamp.fromMillis(valor.__timestampMs) : valor), permitidas = ['perfil', 'categorias', 'lancamentos', 'contasFixas', 'emprestimos', 'agenda', 'patrimonio', 'patrimonioHist', 'cartoes', 'resumos'];
        if (!dados || dados.versao !== 1 || !dados.colecoes || typeof dados.colecoes !== 'object') throw new Error('Formato de backup inválido');
        const itens = [];
        permitidas.forEach((nome) => {
          if (dados.colecoes[nome] != null && !Array.isArray(dados.colecoes[nome])) throw new Error('Coleção inválida: ' + nome);
          (dados.colecoes[nome] || []).forEach((doc) => {
          if (!doc || typeof doc.id !== 'string' || !doc.id || doc.id.includes('/')) throw new Error('ID inválido em ' + nome);
          const corpo = Object.assign({}, doc); delete corpo.id; itens.push({ p: nome === 'perfil' ? '' : nome + '/' + doc.id, d: corpo });
          });
        });
        const resumo = permitidas.map((n) => n + ': ' + ((dados.colecoes[n] || []).length || 0)).join('\n');
        const existentes = await Promise.all(itens.map(async (x) => (await FB.getDoc(ref(x.p))).exists()));
        const sobrescritos = existentes.filter(Boolean).length;
        if (!(await perguntar('Restaurar backup?', 'Merge por ID; ' + sobrescritos + ' documento(s) existente(s) serão mesclados. Documentos fora do arquivo permanecem.\n' + esc(resumo), 'Restaurar', true))) return;
        for (let i = 0; i < itens.length; i += 400) {
          const lote = FB.writeBatch(db);
          itens.slice(i, i + 400).forEach((x) => lote.set(ref(x.p), x.d, { merge: true }));
          await lote.commit();
        }
        avisar('Backup restaurado: ' + itens.length + ' documentos');
      } catch (e) { avisar('Backup inválido ou não restaurado: ' + erroTxt(e)); }
    };
    input.click();
  }
  function tentarFotoPatrimonio() {
    if (!S.uid || !S.carregouEmprestimos || !S.carregouPatrimonio || !S.carregouPatrimonioHist) return;
    const mes = mesAtual();
    if (S.patrimonioHist.some((h) => h.id === mes || h.mes === mes) || S.fotoPatrimonioSolicitada === mes) return;
    S.fotoPatrimonioSolicitada = mes;
    setTimeout(async () => {
      if (mes !== mesAtual()) { if (S.fotoPatrimonioSolicitada === mes) S.fotoPatrimonioSolicitada = ''; tentarFotoPatrimonio(); return; }
      if (S.patrimonioHist.some((h) => h.id === mes || h.mes === mes)) return;
      const ok = await salvarFotoPatrimonio();
      if (!ok && S.fotoPatrimonioSolicitada === mes) S.fotoPatrimonioSolicitada = '';
    }, 400);
  }
  async function salvarFotoPatrimonio() {
    const p = F.patrimonio({ contas: S.patrimonio, emprestimos: S.emps, dataHoje: hoje() }), mes = F.mesDe(hoje());
    return await gravar([{ op: 'set', p: 'patrimonioHist/' + mes, merge: true, d: { mes, ativos: p.ativos, dividas: p.dividas, aReceber: p.aReceber,
      liquido: p.liquido, contas: Object.fromEntries(S.patrimonio.map((c) => [c.id, c.saldo || 0])), atualizadoEm: TS() } }], { silencioso: true });
  }
  function novoPatrimonio() {
    abrir({ folha: true, st: { nome: '', tipo: 'banco', saldo: '', meta: '' }, html: (m) => '<div class="row"><h2>Nova conta</h2><button class="seta" data-a="fechar">' + ico('i-x', 18) + '</button></div>' +
      '<label class="fld"><div class="k"><div class="lab">Nome</div><input class="in" data-st="nome" value="' + esc(m.st.nome) + '"></div></label>' +
      '<label class="fld"><div class="k"><div class="lab">Tipo</div><select class="in" data-st="tipo">' + ['banco','dinheiro','reserva','investimento','bem','divida','outro'].map((t) => '<option' + (t === m.st.tipo ? ' selected' : '') + '>' + t + '</option>').join('') + '</select></div></label>' +
      '<label class="fld"><div class="k"><div class="lab">Saldo (R$)</div><input class="in" inputmode="decimal" data-st="saldo" value="' + esc(m.st.saldo) + '"></div></label>' +
      '<label class="fld"><div class="k"><div class="lab">Meta (opcional, R$)</div><input class="in" inputmode="decimal" data-st="meta" value="' + esc(m.st.meta) + '"></div></label><button class="btn p" data-a="salvar">Salvar</button>',
      acoes: { salvar: async (el, m) => { const saldo = F.lerValor(m.st.saldo), meta = F.lerValor(m.st.meta); if (!m.st.nome.trim() || saldo == null || saldo < 0) { avisar('Confira nome e saldo'); return; }
        const id = novoId(); const d = { nome: m.st.nome.trim().slice(0, 60), tipo: m.st.tipo, saldo, atualizadoEm: TS(), criadoEm: TS() }; if (meta > 0) d.meta = meta;
        if (await gravar([{ op: 'set', p: 'patrimonio/' + id, d }])) { fechar(m); await salvarFotoPatrimonio(); } } } });
  }
  async function atualizarSaldoPatrimonio(id) {
    const c = S.patrimonio.find((x) => x.id === id); if (!c) return;
    const saldo = await pedirValor('Atualizar saldo de ' + c.nome + '?', 'O saldo não muda automaticamente com transferências.', c.saldo, true); if (saldo == null) return;
    if (await gravar([{ op: 'update', p: 'patrimonio/' + id, d: { saldo, atualizadoEm: TS() } }])) { await salvarFotoPatrimonio(); avisar('Saldo atualizado'); }
  }
  function editarCartao(cartao) {
    abrir({ folha: true, st: { nome: cartao ? cartao.nome : '', fechamento: String(cartao ? cartao.fechamentoDia : 10), vencimento: String(cartao ? cartao.vencimentoDia : 17), limite: cartao && cartao.limite ? valorInput(cartao.limite) : '' },
      html: (m) => '<div class="row"><h2>' + (cartao ? 'Editar cartão' : 'Novo cartão') + '</h2><button class="seta" data-a="fechar">' + ico('i-x', 18) + '</button></div>' +
      '<label class="fld"><div class="k"><div class="lab">Nome</div><input class="in" maxlength="40" data-st="nome" value="' + esc(m.st.nome) + '"></div></label>' +
      '<div class="grade2"><label class="fld"><div class="k"><div class="lab">Fechamento (dia)</div><input class="in" type="number" min="1" max="31" data-st="fechamento" value="' + esc(m.st.fechamento) + '"></div></label>' +
      '<label class="fld"><div class="k"><div class="lab">Vencimento (dia)</div><input class="in" type="number" min="1" max="31" data-st="vencimento" value="' + esc(m.st.vencimento) + '"></div></label></div>' +
      '<label class="fld"><div class="k"><div class="lab">Limite (opcional)</div><input class="in" inputmode="decimal" data-st="limite" value="' + esc(m.st.limite) + '"></div></label><button class="btn p" data-a="salvar">Salvar cartão</button>',
      acoes: { salvar: async (el, m) => { const fechamentoDia = +m.st.fechamento, vencimentoDia = +m.st.vencimento, limite = F.lerValor(m.st.limite);
        if (!m.st.nome.trim() || fechamentoDia < 1 || fechamentoDia > 31 || vencimentoDia < 1 || vencimentoDia > 31 || (m.st.limite && (limite == null || limite < 0))) { avisar('Confira os dados do cartão'); return; }
        const d = { nome: m.st.nome.trim().slice(0, 40), fechamentoDia, vencimentoDia, ativo: true, atualizadoEm: TS() }; if (limite > 0) d.limite = limite;
        const id = cartao ? cartao.id : novoId(); if (!cartao) d.criadoEm = TS(); if (await gravar([{ op: cartao ? 'update' : 'set', p: 'cartoes/' + id, d }])) fechar(m);
      } } });
  }

  // ---------- Telegram ----------
  let tCodigo = null;
  async function gerarCodigo() {
    const a = new Uint32Array(1); (window.crypto || window.msCrypto).getRandomValues(a);
    const num = String(100000 + (a[0] % 900000));
    if (!await gravar([{ op: 'set', p: '/codigos/' + num, d: { uid: S.uid || 'demo', canal: 'telegram', criadoEm: TS() } }])) return;
    S.codigo = { num: num, ate: Date.now() + 10 * 60000 };
    clearInterval(tCodigo);
    tCodigo = setInterval(() => {
      if (!S.codigo || S.codigo.ate <= Date.now()) { clearInterval(tCodigo); if (S.codigo) { S.codigo = null; mudou(); } return; }
      const el = $('#tg-resta'); if (el) el.textContent = restaTxt();
    }, 1000);
    render();
  }

  // =====================================================================
  // Captura: foto, PDF e áudio
  // =====================================================================
  function paraBase64(blob) {
    return new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result).replace(/^data:[^,]*,/, ''));
      r.onerror = () => rej(r.error || new Error('não li o arquivo'));
      r.readAsDataURL(blob);
    });
  }
  function carregarImg(f) {
    return new Promise((res, rej) => {
      const u = URL.createObjectURL(f), i = new Image();
      i.onload = () => { URL.revokeObjectURL(u); res(i); };
      i.onerror = () => { URL.revokeObjectURL(u); rej(new Error('imagem inválida')); };
      i.src = u;
    });
  }
  async function comprimir(f) {
    const img = await carregarImg(f);
    let lado = 1600, q = 0.72, blob = null;
    for (let i = 0; i < 7; i++) {
      const k = Math.min(1, lado / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
      const w = Math.max(1, Math.round((img.naturalWidth || img.width) * k)), h = Math.max(1, Math.round((img.naturalHeight || img.height) * k));
      const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
      const cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, w, h); cx.drawImage(img, 0, 0, w, h);
      blob = await new Promise((r) => cv.toBlob(r, 'image/jpeg', q));
      if (blob && blob.size <= LIMITE) return blob;
      q = Math.max(0.45, q - 0.08); lado = Math.round(lado * 0.82);
    }
    throw new Error('a foto ficou grande demais mesmo comprimida');
  }
  async function enviarAnexo(tipo, blob, mime) {
    const dados = await paraBase64(blob);
    if (dados.length > 950000) { avisar('Arquivo grande demais (máx. 700 KB)'); return; }
    const id = novoId();
    const ok = await gravar([
      { op: 'set', p: 'entradas/' + id, d: { canal: 'app', tipo: tipo, anexo: { mime: mime, bytes: blob.size }, status: 'pendente', criadoEm: TS() } },
      { op: 'set', p: 'anexos/' + id, d: { mime: mime, dados: dados, criadoEm: TS() } }
    ]);
    if (!ok) return;
    const m = S.modais.find((x) => x.tipo === 'lancar'); if (m) fechar(m);
    avisar(navigator.onLine ? 'Enviado · aparece em Pendentes quando a IA ler' : 'Sem internet · fica na fila e sobe quando conectar', 3600);
    if (DEMO) simularIA(id);
  }
  async function tratarArquivo(inp) {
    const f = inp.files && inp.files[0]; inp.value = '';
    if (!f) return;
    try {
      if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) {
        if (f.size > LIMITE) { avisar('PDF grande demais (máx. 700 KB). Mande uma foto da nota.', 4000); return; }
        await enviarAnexo('foto', f, 'application/pdf');
      } else if (/^image\//.test(f.type) || !f.type) {
        avisar('Preparando a foto...', 8000);
        await enviarAnexo('foto', await comprimir(f), 'image/jpeg');
      } else avisar('Formato não suportado. Use foto ou PDF.');
    } catch (e) { console.error(e); avisar('Não deu para enviar: ' + erroTxt(e), 4000); }
  }

  // Microfone: segurar para gravar, soltar envia, arrastar para fora cancela. Máx. 60 s.
  let G = { ativo: false };
  function setMic(nome, sub) { const a = $('#mic-nome'), b = $('#mic-sub'); if (a) a.textContent = nome; if (b) b.textContent = sub; }
  function limparMic() { const mic = $('#mic'); if (mic) mic.classList.remove('grav', 'fora'); setMic('Microfone', 'segure para gravar'); }
  async function iniciarGravacao(mic, ev) {
    if (G.ativo) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) { avisar('Gravação de áudio indisponível neste aparelho'); return; }
    G = { ativo: true, solto: false, fora: false, cancelado: false, mic: mic, pid: ev.pointerId, partes: [], rec: null, stream: null };
    try { mic.setPointerCapture(ev.pointerId); } catch (e) { /* sem captura */ }
    mic.classList.add('grav'); setMic('0:00', 'solte para enviar · arraste para fora para cancelar');
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch (e) { G.ativo = false; limparMic(); avisar('Sem acesso ao microfone. Libere a permissão do app.', 4000); return; }
    if (G.solto) { stream.getTracks().forEach((t) => t.stop()); G.ativo = false; limparMic(); if (!G.cancelado) avisar('Segure o botão enquanto fala'); return; }
    const tipos = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/aac'];
    const mime = tipos.find((t) => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) || '';
    let rec;
    try { rec = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 32000 } : undefined); }
    catch (e) { stream.getTracks().forEach((t) => t.stop()); G.ativo = false; limparMic(); avisar('Não deu para gravar: ' + erroTxt(e)); return; }
    G.rec = rec; G.stream = stream; G.t0 = Date.now();
    rec.ondataavailable = (e) => { if (e.data && e.data.size) G.partes.push(e.data); };
    rec.onstop = finalizarGravacao;
    rec.start(250);
    G.timer = setInterval(() => {
      const s = Math.floor((Date.now() - G.t0) / 1000);
      if (!G.fora) setMic('0:' + String(s).padStart(2, '0'), 'solte para enviar · arraste para fora para cancelar');
      if (s >= 60) pararGravacao(false);
    }, 250);
  }
  function pararGravacao(cancelar) {
    if (!G.ativo) return;
    G.solto = true; G.cancelado = G.cancelado || cancelar;
    clearInterval(G.timer);
    if (G.rec && G.rec.state !== 'inactive') G.rec.stop();
  }
  async function finalizarGravacao() {
    const g = G;
    if (g.stream) g.stream.getTracks().forEach((t) => t.stop());
    g.ativo = false; limparMic();
    const dur = Date.now() - g.t0;
    if (g.cancelado) { avisar('Gravação cancelada'); return; }
    if (dur < 800) { avisar('Muito curto. Segure enquanto fala.'); return; }
    let mime = String(g.rec.mimeType || 'audio/webm').split(';')[0];
    if (!/^audio\/(webm|ogg|mp4|mpeg|aac)$/.test(mime)) mime = 'audio/webm';
    const blob = new Blob(g.partes, { type: mime });
    if (blob.size > LIMITE) { avisar('Áudio grande demais'); return; }
    try { await enviarAnexo('audio', blob, mime); } catch (e) { avisar('Não deu para enviar o áudio: ' + erroTxt(e)); }
  }
  function micMove(ev) {
    if (!G.ativo || ev.pointerId !== G.pid) return;
    const r = G.mic.getBoundingClientRect(), m = 24;
    const fora = ev.clientX < r.left - m || ev.clientX > r.right + m || ev.clientY < r.top - m || ev.clientY > r.bottom + m;
    if (fora !== G.fora) { G.fora = fora; G.mic.classList.toggle('fora', fora); if (fora) setMic('Cancelar', 'solte para cancelar'); }
  }
  function micSolta(ev) {
    if (!G.ativo || ev.pointerId !== G.pid) return;
    pararGravacao(G.fora || ev.type === 'pointercancel');
    if (!G.rec) { G.solto = true; }
  }

  // =====================================================================
  // Arrastar para apagar (histórico)
  // =====================================================================
  let SW = null;
  function fecharSwipes(excepto) { document.querySelectorAll('.swr.aberto').forEach((r) => { if (r !== excepto) r.classList.remove('aberto'); }); }
  function swDown(ev) {
    const fr = ev.target.closest('.swr .fr'); if (!fr) return;
    const row = fr.parentNode;
    SW = { row: row, fr: fr, x0: ev.clientX, y0: ev.clientY, base: row.classList.contains('aberto') ? -92 : 0, ativo: false, dx: 0, pid: ev.pointerId };
  }
  function swMove(ev) {
    if (!SW || ev.pointerId !== SW.pid) return;
    const dx = ev.clientX - SW.x0, dy = ev.clientY - SW.y0;
    if (!SW.ativo) {
      if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.2) { SW.ativo = true; fecharSwipes(SW.row); SW.row.classList.remove('aberto'); SW.row.classList.add('mexendo'); try { SW.fr.setPointerCapture(ev.pointerId); } catch (e) { /* ok */ } }
      else if (Math.abs(dy) > 10) { SW = null; return; }
    }
    if (SW.ativo) { SW.dx = Math.max(-110, Math.min(0, SW.base + dx)); SW.fr.style.transform = 'translateX(' + SW.dx + 'px)'; }
  }
  function swUp(ev) {
    if (!SW || ev.pointerId !== SW.pid) return;
    if (SW.ativo) {
      SW.row.classList.remove('mexendo'); SW.fr.style.transform = '';
      SW.row.classList.toggle('aberto', SW.dx < -46);
      S.arrastou = true; setTimeout(() => { S.arrastou = false; }, 350);
    }
    SW = null;
  }

  // =====================================================================
  // Ações (data-a)
  // =====================================================================
  const ACOES = {
    aba: (el) => irAba(el.dataset.v),
    lancar: () => modalLancar(),
    ir: (el) => ir(el.dataset.v, { id: el.dataset.id }),
    ambitoFiltro: (el) => { S.filtroAmbito = el.dataset.v; localStorage.setItem('fin-ambito', S.filtroAmbito); render(); },
    novoPatrimonio: () => novoPatrimonio(),
    saldoPatrimonio: (el) => atualizarSaldoPatrimonio(el.dataset.id),
    novoCartao: () => editarCartao(null),
    editarCartao: (el) => editarCartao(S.cartoes.find((c) => c.id === el.dataset.id)),
    pagarFatura: (el) => pagarFatura(el.dataset.id, el.dataset.ref),
    voltar: () => voltar(),
    fechar: (el, m) => fechar(m),
    mes: (el) => { const n = F.somarMeses(S.mes, +el.dataset.v); if (n > mesAtual()) return; S.mes = n; garantirDesde(n); render(); },
    orcamento: async () => {
      const v = await pedirValor('Orçamento do mês', 'Quanto você quer gastar por mês. Deixe vazio para tirar.', S.perfil.orcamentoMensal || 0, true);
      if (v == null) return;
      if (await gravar([{ op: 'set', p: '', merge: true, d: { orcamentoMensal: v, atualizadoEm: TS() } }])) avisar(v ? 'Orcamento: ' + fmt(v) : 'Orcamento removido');
    },
    todasCats: () => {
      const r = F.resumoDoMes({ lancamentos: S.lanc, mes: S.mes, dataHoje: hoje() });
      abrir({ folha: true, html: () => '<div class="row"><h2>Gastos de ' + mesNome(S.mes) + '</h2><button class="seta" data-a="fechar" aria-label="Fechar">' + ico('i-x', 18) + '</button></div><div>' +
        r.categorias.map((c) => '<div class="li"><div class="ic">' + ico(ICONES[cat(c.categoria).icone] || 'i-dot') + '</div><div class="tx"><b>' + esc(cat(c.categoria).nome) + '</b><span>' + Math.round(c.parte * 100) + '% do mês</span></div><div class="v">' + fmt(c.valor) + '</div></div>').join('') +
        '</div><div class="row" style="padding:4px 2px"><span class="m">Total</span><b>' + fmt(r.gasto) + '</b></div>' });
    },
    editarLanc: (el) => editarLanc(el.dataset.id),
    apagarLanc: (el) => apagarLanc(el.dataset.id),
    filtro: (el) => { S.hist.filtro = el.dataset.v; render(); },
    filtroCat: () => {
      abrir({ folha: true, html: () => '<div class="row"><h2>Categoria</h2><button class="seta" data-a="fechar" aria-label="Fechar">' + ico('i-x', 18) + '</button></div><div class="chips">' +
        '<button class="chip' + (!S.hist.cat ? ' on' : '') + '" data-a="esc" data-v="">Todas</button>' +
        cats().map((c) => '<button class="chip' + (S.hist.cat === c.id ? ' on' : '') + '" data-a="esc" data-v="' + esc(c.id) + '">' + esc(c.nome) + '</button>').join('') + '</div>',
      acoes: { esc: (el, m) => { S.hist.cat = el.dataset.v || null; fechar(m); render(); } } });
    },
    maisMeses: () => { S.desde = F.somarMeses(F.mesDe(S.desde), -1) + '-01'; ouvirLanc(); render(); },
    confirmarEntrada: (el) => confirmarEntrada(el.dataset.id),
    tentarDeNovo: async (el) => { if (await gravar([{ op: 'update', p: 'entradas/' + el.dataset.id, d: { status: 'pendente', atualizadoEm: TS() } }])) { avisar('Mandei de novo para a IA'); if (DEMO) simularIA(el.dataset.id); } },
    apagarEntrada: async (el) => {
      const id = el.dataset.id;
      if (await perguntar('Apagar esta entrada?', 'A foto ou o áudio é descartado e não vira lançamento.', 'Apagar', true)) {
        if (await gravar([{ op: 'delete', p: 'entradas/' + id }, { op: 'delete', p: 'anexos/' + id }])) avisar('Entrada apagada');
      }
    },
    novoEmp: () => formEmprestimo(null),
    empMenu: (el) => { const e = S.emps.find((x) => x.id === el.dataset.id); if (e) menuEmprestimo(e); },
    registrarPag: (el) => { const e = S.emps.find((x) => x.id === el.dataset.id); if (e) folhaPagamento(e); },
    apagarPag: async (el) => {
      const e = S.emps.find((x) => x.id === el.dataset.id), i = +el.dataset.i; if (!e) return;
      const p = (e.pagamentos || [])[i]; if (!p) return;
      if (!(await perguntar('Apagar pagamento?', fmt(p.valor) + ' de ' + dataBR(p.data) + '. O saldo volta a contar esse valor.', 'Apagar', true))) return;
      const pagamentos = (e.pagamentos || []).filter((x, j) => j !== i);
      const d = { pagamentos: pagamentos, atualizadoEm: TS() };
      if (e.status === 'quitado' && F.situacaoEmprestimo(Object.assign({}, e, { pagamentos: pagamentos }), hoje()).saldo > 0) d.status = 'aberto';
      if (await gravar([{ op: 'update', p: 'emprestimos/' + e.id, d: d }])) avisar('Pagamento apagado');
    },
    pedirResumo: () => pedirResumo(S.mes),
    novaAgenda: () => formAgenda(null),
    editarAgenda: (el) => { const a = S.agenda.find((x) => x.id === el.dataset.id); if (a) formAgenda(a); },
    feitoAgenda: (el) => feitoAgenda(el.dataset.id, el.dataset.d),
    ligarNotif: () => pedirNotif(false),
    novaConta: () => formConta(null),
    editarConta: (el) => { const c = S.contas.find((x) => x.id === el.dataset.id); if (c) formConta(c); },
    pagarConta: (el) => pagarConta(el.dataset.id),
    sair: async () => {
      if (DEMO) { avisar('Modo demonstração: não há conta para sair'); return; }
      if (await perguntar('Sair da conta?', 'Os dados ficam guardados na nuvem. Para voltar, é só entrar de novo.', 'Sair')) FB.signOut(auth);
    },
    sairJa: () => { if (auth) FB.signOut(auth); },
    categorias: () => modalCategorias(),
    gerarCodigo: () => gerarCodigo(),
    desvincular: async () => {
      if (await perguntar('Desvincular o Telegram?', 'O bot para de aceitar mensagens deste chat até você vincular de novo.', 'Desvincular', true)) {
        if (await gravar([{ op: 'delete', p: 'vinculos/telegram' }])) avisar('Telegram desvinculado');
      }
    },
    tema: () => avisar('Por enquanto só existe o tema escuro'),
    exportar: () => exportar(),
    backup: () => exportarBackup(),
    restaurarBackup: () => restaurarBackup(),
    olho: () => { const i = $('#l-senha'); if (i) i.type = i.type === 'password' ? 'text' : 'password'; },
    manter: () => { S.manter = !S.manter; const c = $('#l-manter'); if (c) { c.classList.toggle('on', S.manter); c.innerHTML = S.manter ? ico('i-check', 14) : ''; } },
    esqueci: async () => {
      const email = ($('#l-email') || {}).value;
      if (!email || !email.trim()) { erroLogin('Digite seu e-mail acima e toque em “Esqueci a senha” de novo.'); return; }
      try { await FB.sendPasswordResetEmail(auth, email.trim()); erroLogin(''); avisar('Enviamos um link para ' + email.trim(), 4000); }
      catch (e) { erroLogin(erroTxt(e)); }
    }
  };
  Object.assign(ACOES, ACOES_PC);   // ações da versão PC (tabela, painel)

  // =====================================================================
  // Eventos globais
  // =====================================================================
  document.addEventListener('click', (ev) => {
    if (S.arrastou) { S.arrastou = false; ev.preventDefault(); return; }
    const t = ev.target;
    if (t.classList && t.classList.contains('veu')) { const m = modalDe(t); if (m) fechar(m); return; }
    if (t.matches && t.matches('input[type=date].sobre') && typeof t.showPicker === 'function') { try { t.showPicker(); } catch (e) { /* o navegador abre sozinho */ } }
    const sw = t.closest && t.closest('.swr');
    if (sw && sw.classList.contains('aberto') && !t.closest('.atras')) { sw.classList.remove('aberto'); return; }
    fecharSwipes(sw);
    const el = t.closest && t.closest('[data-a]'); if (!el) return;
    if (el.closest('#mic')) return;
    const a = el.dataset.a, m = modalDe(el);
    if (m && m.acoes && m.acoes[a]) { ev.preventDefault(); m.acoes[a](el, m, ev); return; }
    if (ACOES[a]) { ev.preventDefault(); ACOES[a](el, m, ev); }
  });
  function aoDigitar(ev) {
    const el = ev.target;
    if (el.dataset && el.dataset.st) {
      const m = modalDe(el); if (!m) return;
      const v = el.type === 'checkbox' ? el.checked : el.value;
      if (el.type === 'date' && !v) return;
      m.st[el.dataset.st] = v;
      if (ev.type === 'change' && m.redesenha && m.redesenha.indexOf(el.dataset.st) >= 0) desenhar(m);
      else if (ev.type === 'input' && m.aoDigitar) m.aoDigitar(m, el.dataset.st);
    } else if (el.dataset && el.dataset.h && ev.type === 'input') { S.hist[el.dataset.h] = el.value; render(); }
  }
  document.addEventListener('input', aoDigitar);
  document.addEventListener('change', aoDigitar);
  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' || ev.shiftKey) return;
    const t = ev.target;
    if (t.id === 'lz-texto') { ev.preventDefault(); const m = modalDe(t); if (m) enviarTexto(m); }
    else if (t.classList && t.classList.contains('in') && t.tagName === 'INPUT' && !t.closest('form')) { ev.preventDefault(); t.blur(); }
  });
  document.addEventListener('submit', (ev) => { if (ev.target.id === 'f-login') { ev.preventDefault(); entrar(); } });
  document.addEventListener('pointerdown', (ev) => {
    const mic = ev.target.closest && ev.target.closest('#mic');
    if (mic) { ev.preventDefault(); iniciarGravacao(mic, ev); return; }
    swDown(ev);
  });
  document.addEventListener('pointermove', (ev) => { micMove(ev); swMove(ev); });
  document.addEventListener('pointerup', (ev) => { micSolta(ev); swUp(ev); });
  document.addEventListener('pointercancel', (ev) => { micSolta(ev); swUp(ev); });
  document.addEventListener('contextmenu', (ev) => { if (ev.target.closest && ev.target.closest('#mic')) ev.preventDefault(); });
  $('#inp-cam').addEventListener('change', (ev) => tratarArquivo(ev.target));
  $('#inp-arq').addEventListener('change', (ev) => tratarArquivo(ev.target));
  window.addEventListener('online', () => { rede(); if (S.fase === 'app') mudou(); });
  window.addEventListener('offline', () => { rede(); if (S.fase === 'app') mudou(); });
  // Virada do dia com o app aberto: recalcula "hoje", vencimentos e juros.
  let diaVisto = hoje();
  setInterval(() => { if (hoje() !== diaVisto) { diaVisto = hoje(); if (S.fase === 'app') { mudou(); tentarFotoPatrimonio(); } } }, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && hoje() !== diaVisto) { diaVisto = hoje(); if (S.fase === 'app') { mudou(); tentarFotoPatrimonio(); } } });

  if ('serviceWorker' in navigator && /^https?:/.test(location.protocol) && !DEMO) {
    window.addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(() => {}); });
  }

  // =====================================================================
  // Início
  // =====================================================================
  if (DEMO) {
    if (DEMO_TELA === 'login') { S.fase = 'login'; render(); return; }
    demoSemear(DEMO_TELA === 'vazio');
    S.fase = 'app';
    demoPublicar();
    const abas = { contas: 'contas', emprestimos: 'emprestimos', ajustes: 'ajustes' };
    if (abas[DEMO_TELA]) { S.aba = abas[DEMO_TELA]; S.pilha = [{ t: S.aba }]; }
    else if (DEMO_TELA === 'historico' || DEMO_TELA === 'pendentes') S.pilha.push({ t: DEMO_TELA });
    else if (DEMO_TELA === 'emprestimo' || DEMO_TELA === 'pagamento') { S.aba = 'emprestimos'; S.pilha = [{ t: 'emprestimos' }, { t: 'emprestimo', id: 'e1' }]; }
    render();
    if (DEMO_TELA === 'lancar') modalLancar();
    else if (DEMO_TELA === 'confirmar') confirmarEntrada('en3');
    else if (DEMO_TELA === 'novoemp') formEmprestimo(null);
    else if (DEMO_TELA === 'novaconta') formConta(null);
    else if (DEMO_TELA === 'pagamento') folhaPagamento(D.emprestimos.e1 && Object.assign({ id: 'e1' }, D.emprestimos.e1));
    else if (DEMO_TELA === 'categorias') { S.aba = 'ajustes'; S.pilha = [{ t: 'ajustes' }]; render(); modalCategorias(); }
    else if (DEMO_TELA === 'codigo') { S.aba = 'ajustes'; S.pilha = [{ t: 'ajustes' }]; gerarCodigo(); }
  } else {
    iniciarFirebase();
  }
})();
