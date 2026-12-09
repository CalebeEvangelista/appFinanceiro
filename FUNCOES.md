# App Financeiro · inventário de funções (08/12/2026)

Três frentes que usam os mesmos dados (Firestore `usuarios/{uid}/...`, dinheiro em centavos):
**App** (Android APK e web, mesmo código `www/`), **Alfred** (Telegram) e **servidor** (fila de IA dentro do Alfred).

## 1. Acesso e conta
- Login por e-mail e senha (Firebase Auth), "manter conectado", "esqueci a senha" (e-mail de redefinição).
- Só o dono entra: uid fixo no app (`UID_DONO`) e nas regras do Firestore; outra conta vê "Conta sem acesso".
- Primeiro acesso cria o perfil (nome, e-mail, moeda, orçamento 0).
- Sair (com confirmação).

## 2. Início (resumo do mês)
- Gasto do mês em destaque, navegação entre meses (← →, não passa do mês atual).
- Comparação com o mês anterior ("R$ X a menos/a mais que novembro").
- Orçamento mensal: barra de uso em % (toque para definir/tirar).
- Por categoria: 3 maiores com barras; "ver todas" abre a lista com % do mês.
- Próximas contas (2 mais urgentes, vencida em destaque amarelo) e "A receber" (saldo dos empréstimos).
- Últimos 3 lançamentos; "Ver todos" abre o histórico.
- Aviso de pendentes (fotos/áudios sendo lidos pela IA ou esperando confirmação).
- Estado vazio com convite para lançar ou ligar o bot.

## 3. Lançar (botão +)
- Gasto ou Receita.
- **Texto livre** ("almoço 42 no cartão"): lido no próprio aparelho, sem internet e sem IA
  (valor, descrição, categoria por palavra-chave, forma de pagamento, "ontem").
- **Foto da nota** (câmera) ou **PDF/galeria**: comprimida até 700 KB, vai para a fila da IA.
- **Áudio** (segurar para gravar, arrastar para cancelar, até 60 s): vai para a fila (Whisper + IA).
- Tela de confirmação: valor, descrição, categoria (chips), data, forma de pagamento, origem; confirmar ou descartar.
- Offline: tudo fica na fila e sobe quando conectar (indicador "sem internet · N na fila").

## 4. Pendentes
- Entradas em processamento (com spinner), interpretadas (toque para confirmar) e com erro
  (tentar de novo ou apagar). Fila offline listada.

## 5. Histórico de lançamentos
- Busca por texto, filtro Todos/Gastos/Receitas e por categoria, agrupado por dia com saldo do dia.
- Tocar edita (valor, descrição, categoria, data, forma, tipo); arrastar para o lado apaga.
- "Carregar mês anterior" (paginação por mês).

## 6. Contas fixas
- Cadastro: nome, valor (ou "valor muda todo mês"), dia do vencimento, categoria, avisar N dias antes.
- Lista do mês com status: vencida, vence logo, aberta, paga; "falta pagar" e barra de progresso.
- Marcar paga cria o lançamento (pede o valor se for variável); desmarcar apaga o lançamento.
- Editar e apagar conta.

## 7. Empréstimos (que o Calebe fez)
- Cadastro: pessoa, valor, data, juros (sem juros, simples ou composto, % ao mês) com prévia de 6 meses.
- Lista com saldo de hoje, total a receber, % já pago; encerrados à parte.
- Detalhe: saldo, juros do mês, gráfico de evolução, dados, pagamentos recebidos.
- Registrar pagamento (sugere quitar ou repetir o último), quita sozinho no zero; apagar pagamento reabre.
- Marcar como perdido, reabrir, editar, apagar.

## 8. Ajustes
- Orçamento do mês.
- Categorias: criar, renomear, palavras-chave, tipo (gasto/receita), remover (arquivar).
- Telegram: gerar código de 6 dígitos (10 min), status vinculado, desvincular.
- Exportar CSV (todos os lançamentos).
- Tema (só escuro).

## 9. Alfred (Telegram)
- `/vincular 123456` liga o chat à conta do app.
- Gasto por texto ("almoço 42 no cartão", "paguei 120 de luz"), áudio, foto ou PDF da nota:
  vira um cartão com valor, descrição, categoria e data, mais botões de categoria, ✓ Lançar, Descartar e 💬 Era conversa.
- Filtro que separa "assunto de dinheiro" de conversa normal (lembretes, horários e treino não viram gasto).
- Consultas: "quanto gastei esse mês?" / `/gastos` (total, top 3 categorias, contas, a receber),
  "quais contas faltam?" / `/contas`, "quem me deve?" / `/emprestimos`.
- Confirmar duas vezes não duplica (lançamento com o id da entrada, em transação).

## 10. Servidor (dentro do Alfred)
- Ouve as entradas do app (foto, áudio) e processa: Whisper para áudio, Claude (haiku para texto, sonnet para foto/PDF).
- Texto simples é lido pela mesma regra do app (`financas.js` rodando no Node), sem IA.
- Anexo do app é apagado depois de lido; arquivo do Telegram nunca sai do servidor.
- Entrada presa em "processando" volta para a fila quando o servidor sobe.
- A IA é instruída a não copiar CPF, endereço ou cartão.

## 11. Segurança e dados
- Regras do Firestore: só o uid do dono, validação de tipos e tamanhos, ciclo de vida das entradas,
  vínculos só pelo servidor, códigos de vínculo com hora do servidor.
- Sem Firebase Storage (anexos em base64 temporário).
- Cache offline do Firestore no aparelho.

## 12. Infra e testes
- APK Android sem Gradle (`android/build.sh`), web no GitHub Pages, Alfred no CasaOS.
- Testes: cálculos e leitor (14), regras no emulador (8), servidor (6), Alfred (6),
  teste geral no navegador com Firebase simulado (`testes/navegador/rodar.sh`).

## 13. Novidades de 08/12/2026
- **Empréstimo parcelado**: mensal ou semanal, 1 a 120 parcelas, parcela sugerida (sem juros, simples, composto) ou valor livre com taxa equivalente; "X de N pagas", próxima parcela e atrasadas.
- **Avisos e agenda** (Contas > sino, ou Ajustes > Avisos): contas fixas a vencer/vencidas, parcelas a receber, agendamentos avulsos ou repetidos (pagar, receber, lembrete) com "avisar N dias antes". "Paguei/Recebi" marca e pode lançar.
- **Notificações**: no Android, notificação local às 9h do dia do aviso e do vencimento; no navegador, aviso do dia com o app aberto; no Telegram, o Alfred manda os avisos às 8h30.
- **Alfred analisa os gastos**: perguntas livres ("onde eu mais gasto?", "dá pra guardar 1000?") viram resposta do Claude sobre um retrato de 6 meses dos dados.
- **Resumo mensal com IA** (Início > "Resumo do mês com IA", `/resumo` no Telegram, automático todo dia 1): 4 lentes (economia, patrimônio, padrões, cética) + síntese num parecer com nota, onde economizar, quanto guardar, alertas e meta do próximo mês. Números calculados pelo app; a IA só interpreta.
- **Versão PC** (janela ≥ 1100px): menu lateral, painel com 6 indicadores e 4 gráficos (12 meses, acumulado x orçamento, categorias, forma de pagamento), tabela de lançamentos com filtros, ordenação, lote e CSV, relatórios (categoria x 6 meses, gastos que se repetem).

## 14. Novidades de 09/12/2026
- Transferências, filtro pessoal/empresa/tudo e totais sem dupla contagem.
- Patrimônio com metas, histórico de saldo, previsão e projeção mensal.
- Backup JSON restaurável, limites por categoria e avisos de uso.
- Cartões com fechamento, vencimento, faturas e pagamento por transferência.
- Validação real de datas, gravação com retorno e proteção contra pagamento duplicado.

## Estado das novidades
- Os itens novos são descritos na seção 14 e estão disponíveis no código do app.
