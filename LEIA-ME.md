# App Financeiro

App pessoal de finanças: Android (APK, mesmo esquema do Treino do Bruce) + Telegram. Criado em 06/12/2026.
Firebase: projeto `meu-app-financeiro-437db`. Dono: uid `uDapZbcsw0MwG8k4pxwxr9XbMA03`.

## Estado
- [x] Design: **versão escura (v2)** escolhida pelo Calebe em 06/12/2026. `layouts/v2-app.png` (6 telas principais)
      e `layouts/v2-telas2.png` (login, ajustes/Telegram, histórico, formulários, pendentes, primeiro uso). v1 clara fica só de referência.
- [x] Regras do Firestore (`firebase/firestore.rules`), travadas no uid do dono. **Sem Firebase Storage** (decisão de 06/12/2026).
- [x] Cálculos e leitor de texto (`www/financas.js`): mesma regra no app (offline) e no servidor.
- [x] Servidor (`servidor/`): fila única de entradas, canal Telegram, consultas, contratos de canais e integrações.
- [ ] App (`www/` telas + `android/` envelope) a partir da v2.

## Como tudo se liga
```
 App: texto ──────────────> lido no próprio celular (financas.js) -> Confirmar -> lancamentos/{id}   (funciona offline)
 App: foto/áudio ─> entradas/{id} + anexos/{id} (base64, até ~700 KB) ─┐
 Telegram: texto/áudio/foto/PDF (arquivo só em pasta temporária) ──────┼─> processador (fila) ─> interpretado
 (futuro) WhatsApp, OFX, Open Finance ─> entradas/{id} ───────────────┘   (Whisper, IA)          │
 Confirmar (app ou botão no Telegram) ─> lancamentos/{mesmo id da entrada}  <──────────────────────┘
```
- Sem Storage: o anexo do app vai num documento `anexos/{id}` e é **apagado** depois de lido; o do Telegram nunca sai do servidor.
  Notas e áudios não ficam guardados, só o lançamento.
- Confirmar duas vezes não duplica: o lançamento usa o id da entrada e é criado numa transação.
- Entrada presa em "processando" (servidor caiu) volta para a fila quando o servidor sobe.
- Privacidade: foto de nota e texto difícil vão para a IA (Claude, na sua assinatura); a IA é instruída a não copiar CPF,
  endereço ou cartão. Texto simples ("almoço 42") nunca sai do celular/servidor.

## Dados (Firestore) — tudo em `usuarios/{uid}/...`
Dinheiro sempre em **centavos (inteiro)**; datas `AAAA-MM-DD`; meses `AAAA-MM`.

| Coleção | Campos principais |
|---|---|
| `usuarios/{uid}` | nome, email, moeda, orcamentoMensal, diaInicioMes |
| `lancamentos/{id}` | tipo despesa/receita, valor, descricao, categoria, data, forma, origem (app_foto, telegram_audio…), entradaId |
| `entradas/{id}` | canal, tipo texto/audio/foto, texto, anexo{mime, bytes}, status pendente→processando→interpretado/erro→confirmado/descartado, interpretacao, transcricao |
| `anexos/{id}` | mime, dados (base64) — mesmo id da entrada; apagado após a leitura |
| `categorias/{id}` | nome, icone, cor, orcamento, palavras (para reconhecer sem IA) |
| `contasFixas/{id}` | nome, valor, diaVencimento, inicio, fim, ativa, lembrarDiasAntes, pagos{'2026-12': {valor, pagoEm, lancamentoId}} |
| `emprestimos/{id}` | pessoa, valor, data, juros{tipo nenhum/simples/composto, taxa %, periodo dia/mes/ano}, status, pagamentos[{data, valor}] |
| `vinculos/{canal}` | chatId, nome — gravado só pelo servidor; o app lê e pode apagar (desvincular) |
| `integracoes/{nome}` | ativa, opcoes (segredos nunca aqui) |
| `codigos/{6 dígitos}` (raiz) | uid, canal, criadoEm (hora do servidor) — vale 10 min, uma tentativa |
| `chats/{canal}_{chatId}` (raiz) | uid — índice só do servidor |

Juros: mês comercial de 30 dias. Simples = só sobre o principal em aberto, pagamento abate primeiro os juros.
Composto = saldo cresce (1+i)^(dias/30); pagamento abate o saldo.

## Publicar as regras
Console do Firebase → Firestore → Regras → colar `firebase/firestore.rules` → Publicar.
Ou: `cd firebase && firebase deploy --only firestore`. Para liberar outra pessoa: uid na lista `permitido()` das regras e em
`UIDS_PERMITIDOS` no `.env` do servidor. No Firebase Auth, deixe o cadastro de novas contas **desligado**.

## Subir o bot
1. Crie o bot no @BotFather e ponha o token em `servidor/.env` (a partir de `.env.exemplo`).
2. Mande qualquer mensagem ao bot: ele responde com o seu chat id. Ponha em `TELEGRAM_PERMITIDOS`.
3. Conta de serviço do Firebase em `segredos/firebase-admin.json`; `casaos/docker-compose.yml` no CasaOS (igual ao Alfred).
4. No app (ou, até o app existir, criando `codigos/123456` à mão no console), gere o código e mande `/vincular 123456`.

## Abrir caminho para algo novo
- **Canal novo** (WhatsApp, e-mail…): `servidor/canais/base.py` explica. Ele só cria entradas; consultas prontas em `nucleo/consultas.py`.
- **Integração de dados** (Open Finance, OFX/CSV, planilha): `servidor/integracoes/base.py`. Cria entradas, nunca lançamentos direto.
- **Outra IA**: `servidor/nucleo/ia.py`, classe com `pedir_json` registrada em `PROVEDORES`.

## Testes
- Cálculos e leitor de texto: `node --test "H:/Meu Drive/APP FINANCEIRO/testes/financas.test.js"` (14 testes).
- Regras no emulador: `bash testes/regras.sh` (8 testes; precisa de Java e Firebase CLI).
- Servidor de ponta a ponta no emulador: `bash testes/servidor.sh` (6 testes; Telegram e IA ficam de fora).
